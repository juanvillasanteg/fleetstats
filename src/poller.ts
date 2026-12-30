// The fleet poller: finds paired Orca servers, reads each one through the Orca CLI, and keeps
// one merged state and a history ring per machine.
//
// Rules:
// - At most one CLI call per machine at a time, and every call has a timeout. The one there can be
//   besides is what a person asks for as they test a host over SSH (`sizeOf`).
// - Calls run in two lanes. This computer's own calls and those to machines that answer share
//   `maxConcurrent` slots. A machine moves to `maxProbes` slots of its own (the probe lane) as
//   soon as a call to it fails or times out, and stays there while it is connecting, offline or
//   failing; a plugin list or log read that keeps failing stays there until it works. So a
//   machine that stops answering holds a shared slot for at most one call, until the timeout.
// - An unreachable machine is retried with growing back-off, and so is a remote whose plugin
//   list or log cannot be read.
// - One that is read over SSH and cannot be is tried less and less often too, and opening the panel
//   does not hurry it: a host may shut out who keeps being refused. Only the person can (`retry`).
// - Reads keep their own beat: a 10 s interval reads every 10 s, however long each call takes.
// - A paired host with the plugin writes a line every 5 s. Where a panel wants it that often or more,
//   it is asked when its next line should be there, and not in between (`nextLineAt`).
// - Where a panel wants what it shows more seldom, as it does to save energy, all that is read of it is
//   posted once each time (`postAt`), but for what somebody is waiting for (`hurry`).
// - A beacon is judged as each read of its log comes back. Between reads it stays as current as
//   this desktop's own schedule allows (`beaconAllowance`), and no longer once a call fails.
// - The Windows of a WSL that is read over SSH (src/ssh-windows.ts) is one more host, which is there while its WSL is. One
//   that is in the fleet by itself too, or is this computer, is there once: it is not read through the WSL, nor
//   shown, for as long as the other is (`twin`).
// - So is a WSL of this Windows (src/wsl-reader.ts) that is paired too, or read over SSH. One that is off, or that nobody is
//   using, has nothing wrong (`rests`): it is only said to be off, tells no alert, and is looked at as often as any other.
// - `now` is the worker's steady clock (src/worker.ts), which a wall-clock step never moves back.
//
// Memory readings, for alerts (src/alerts.ts), are handed on one by one as they are taken, never
// once per read of the machine: each sample of this computer, each beacon in a remote's log that
// has not been judged yet (a read returns every beacon since the last), and each diagnostics answer
// that a machine's memory comes from. A machine whose memory is elevated is read about every 15 s
// with no panel open (watch mode); one that stops answering while it is elevated is marked `lost`.
// So is one that the status bar tells of (`inBar`), for its figures there to be of now, which does not make it be taken for
// off any sooner (`missed`); and one that it only compares with that, every minute.
import type { LostEvent, MemoryReading } from './alerts.ts'
import {
  assessBeacon,
  BEACON_INTERVAL_MS,
  BEACON_STALE_INTERVALS,
  emptyTracker,
  readBeaconLog,
  withTold,
  type BeaconTracker
} from './beacon.ts'
import { clipText, isPluginKey, TEXT_LIMITS } from './bounds.ts'
import { PACES, type Pace } from './busiest.ts'
import type { CommandResult, CommandRunner } from './cli.ts'
import type { DailyTraffic } from './daily-traffic.ts'
import type { DisksRead } from './disk-alerts.ts'
import { disksOf } from './disk-room.ts'
import type { Watched } from './sampler.ts'
import { problemOf, type RemoteReader } from './ssh.ts'
import { hasNoPlugin, isSameHost, isSameName, isSameWsl, isSureHost, type Known } from './same-host.ts'
import { isAdded, type Chosen } from './ssh-hosts.ts'
import { MAC_FIGURES_MAX_AGE_MS, memoryElevated, memoryReasons, memorySummary } from './health.ts'
import type { HealthSettings, MemoryRules } from './limits.ts'
import { LongCoreRing, MAX_CORES_KEPT } from './core-history.ts'
import { GpuRuns } from './gpu-runs.ts'
import { GAP_MS, HistoryRing, LONG_WINDOW_MS } from './history.ts'
import { beaconMemoryOf, beaconPoint, historyPointOf, mergeMachine } from './merge.ts'
import { PROCESS_INTERVAL_MS, readProcessLog, type ProcessRecord } from './process-line.ts'
import { t } from './i18n.ts'
import type { BeaconRecord, Counted, DayTotals, DiagnosticsSample, FleetMode, GpuMinutes, GpusUse, HistoryPoint, LocalSample, LostReading, MacMemory, MachineState, Minutes, PackedCoreMinutes, PackedCores, Showing, SshProblem, SshSize, SshState, WslProblem, WslState } from './model.ts'
import {
  findPluginKeys,
  parseDiagnostics,
  parseEnvelope,
  parseEnvironments,
  parseLocalHostName,
  parseLogs,
  parseSize,
  type EnvironmentEntry,
  type Envelope,
  type RemotePluginInfo
} from './parse.ts'
import { WslFailure } from './wsl.ts'
import { restBy } from './wsl-rest.ts'

export const LOCAL_ID = 'local'
/** Fast polling continues this long after the last panel heartbeat. */
export const FAST_LINGER_MS = 15_000
/** How long after a panel asked for an SSH machine's processes each of its reads still brings
 *  them: longer than the slowest a panel asks again. */
export const PROCESSES_WANTED_MS = 15_000
/** How often a panel may ask for what it shows to be read (setView). */
export const VIEW_INTERVAL_MIN_MS = 100
export const VIEW_INTERVAL_MAX_MS = 60_000
/** The fastest a machine is read through Orca's CLI, which starts a process for every read: the
 *  fast interval's own minimum. Only a host over SSH and this computer's sampler go faster, and a line that is
 *  late (LINE_RETRY_MS). */
export const CLI_INTERVAL_MIN_MS = 2_000
/** A line that is not there yet is asked for again after this long, and then after as long as it is late, up to
 *  the pace that the panel asks for. */
const LINE_RETRY_MS = 500
/** How far from BEACON_INTERVAL_MS two lines of a host may be for the next one to be awaited: any further, its
 *  clock was set, it slept, it has skipped some or it writes at another pace. */
const LINE_UNEVEN_MS = 1_000
/** When a line is written is looked for until it is known to within LINE_NEAR_MS. Each line adds LINE_DRIFT_MS to
 *  that, because clocks drift. */
const LINE_NEAR_MS = 500
const LINE_DRIFT_MS = 10
/** For how long what comes is posted at once after a panel opens, or the person does something: as long as a
 *  read takes that is not slow. */
const HURRY_MS = 5_000
/** How much sooner than a slow pace a post may go, if everything on screen has been read again, and how much later it
 *  goes without what has not. With more than this, this computer's own readings would each have one. */
const ROUND_SLACK_MS = 4_000
/** History keeps at most one reading per this long, so its 30 minutes fit at any pace
 *  (HISTORY_MAX_POINTS). A panel's figures still follow every reading. */
export const HISTORY_MIN_STEP_MS = 500
export const MAX_BACKOFF_MS = 5 * 60_000
/** How long a host that cannot be read over SSH is left alone, doubling from the first to the most:
 *  when it may come back by itself, and when somebody has to do something. Those of the second kind
 *  are few enough for a host that bans who is refused five times in ten minutes, as many do. */
export const SSH_RETRY = {
  itself: { first: 10_000, most: MAX_BACKOFF_MS },
  somebody: { first: 5 * 60_000, most: 60 * 60_000 }
}
/** Why a host with a reader here is not read. */
type Problem = SshProblem | WslProblem
/** The ones that may go away by themselves. With any other nobody tries it for minutes. */
const BY_ITSELF: ReadonlySet<Problem> = new Set<Problem>(['no-answer', 'refused', 'no-alias', 'broken', 'unclear'])
export const PLUGIN_LIST_INTERVAL_MS = 5 * 60_000
/** While a panel is open, a machine without a live beacon has its plugin list re-read this often,
 *  so installing the plugin there shows up within about half a minute. */
export const BASIC_PLUGIN_RECHECK_MS = 30_000
/** How often the name Orca shows for this computer (`orca host list`) is re-read. */
export const LOCAL_NAME_INTERVAL_MS = 30 * 60_000
const LOCAL_NAME_RETRY_MS = 5 * 60_000
/** With a fresh beacon, diagnostics (memory, workspaces) are read at most this often while fast. */
export const FULL_TIER_DIAG_MIN_MS = 15_000
/** CLI calls at once for this computer and for machines that answer. */
export const DEFAULT_MAX_CONCURRENT = 2
/** CLI calls at once for machines that are connecting, offline or failing. */
export const DEFAULT_MAX_PROBES = 2
export const DEFAULT_CALL_TIMEOUT_MS = 15_000
/** With several copies of the plugin on a machine (or FleetStats and Fleet Monitor), this many
 *  reads in a row without a fresh
 *  beacon move on to the next copy. */
export const QUIET_READS_BEFORE_NEXT_COPY = 3
/** Longest wait between tries of a `plugin logs` read that keeps failing. */
const LOG_RETRY_MAX_MS = 60_000
/** A beacon this close to a point already in history is taken for the same reading. */
const BEACON_POINT_SPACING_MS = 2_500
/** Points older than this are outside what each post repeats; adding one needs a re-fetch. */
const POSTED_WINDOW_MS = 20_000
/** The disk of this computer is read every 20 s while a panel shows only others, and at times after 25. That goes with the
 *  next post, a second later, which repeats 30. */
const DISK_POSTED_WINDOW_MS = 26_000
/** This computer's diagnostics older than this, or than about two slow intervals when that is
 *  longer, no longer stand for its memory. They stop when nobody is looking and background
 *  monitoring is off. */
const LOCAL_DIAG_MAX_AGE_MS = 5 * 60_000
/** A beacon read that has waited this long for a free slot no longer keeps the beacon current. */
const MAX_QUEUE_WAIT_MS = 60_000
/** A remote's clock offset that moves by more than a beacon's staleness limit means its clock was
 *  set: its log is read again at once, so its beacon is judged on the new clock. */
const CLOCK_STEP_MS = BEACON_INTERVAL_MS * BEACON_STALE_INTERVALS
/** While no panel is open, a machine whose memory is elevated (src/health.ts `memoryElevated`) has
 *  the read that carries its memory (its beacon, or its diagnostics) made about this often, and a
 *  failed one retried from this often, so an alert, or "stopped answering", comes without waiting
 *  for the slow interval (watch mode). So is one that the status bar tells of (`hurryBar`). */
export const ALERT_READ_MS = 15_000
/** A machine that has failed is not taken for off sooner than this, however often it is tried, unless a panel shows it or it
 *  is short of memory: a cut of half a minute is nothing. */
const OFF_AFTER_MS = 60_000
/** On the first read of a machine's log, only beacons this recent are judged for alerts; the rest
 *  are older than anything this desktop could have told. */
export const FIRST_JUDGE_MS = 30_000
/** Beacons older than this when read are not judged (this desktop slept, say). */
export const JUDGE_BACKLOG_MS = 5 * 60_000
/** A process line's time is moved onto the local clock and bounded to this long ago. */
const PROCESS_LINE_MAX_AGE_MS = 24 * 60 * 60_000
/** Runs whose judged sequence is remembered per machine. */
const JUDGED_RUNS = 16
/** A machine that reports its own Mac readings, marked `lost`, stays marked while only Orca's
 *  figure arrives for this long; one without stays marked until Orca's figure arrives again. */
export const LOST_HOLD_MS = 10 * 60_000
/** Ticks further apart than this mean this desktop slept (or its timers stalled). */
const TICK_GAP_MS = 10_000
/** For this long after that, no machine is marked lost: the network may not be back yet, and every
 *  beacon looks old until it is read again. */
export const RESUME_QUIET_MS = 60_000

/** The host that the Windows of a WSL is too goes on being it for this long without being read: that long can one that
 *  answers again be left alone (MAX_BACKOFF_MS), and neither of the two comes and goes for a reading that is missed. */
export const TWIN_HOLD_MS = MAX_BACKOFF_MS
/** For this long nothing is told of the Windows of a WSL, for the others to say what they are: it would be told twice. */
export const TWIN_LOOK_MS = 30_000

export type PollerSettings = { fastIntervalMs: number; slowIntervalMs: number; health: HealthSettings; memoryRules?: MemoryRules }

export type PollerDeps = {
  /** Without their addresses, which are for the panel alone. */
  ssh?: ReadonlyMap<string, Pick<RemoteReader, 'read' | 'close' | 'hurry'>>
  /** A host over SSH as it was chosen. One that the person added (`only`) is there whether Orca has it or
   *  not, and then goes by what it is connected to: that is shown here, and never logged. */
  kept?: (id: string) => Chosen | undefined
  /** What this computer and each host over SSH have moved each day. */
  traffic?: Pick<DailyTraffic, 'see' | 'of'>
  run: CommandRunner
  now: () => number
  /** The shared local sampler's newest reading. */
  localSample: () => LocalSample | null
  localName: () => string
  /** This computer's platform, known before the sampler's first reading. */
  localPlatform?: string
  /** The plugins whose beacons are read on other machines, the one preferred first. */
  pluginIds: readonly string[]
  maxConcurrent?: number
  maxProbes?: number
  timeoutMs?: number
  /** True while slow-mode results would go unused, with no status bar: no CLI calls then until a panel heartbeats. */
  idleWhenSlow?: () => boolean
  /** How soon the status bar needs machine `id` read; null when it does not. */
  inBar?: (id: string) => Pace | null
  onChange?: () => void
  /** One new reading of a machine's memory: a sample of this computer, a beacon not judged
   *  before, or a diagnostics answer that its memory comes from. Each is handed on once; re-merges
   *  that bring no new reading do not call it. */
  onMemoryReading?: (reading: MemoryReading) => void
  /** The reading that carries a machine's memory stopped arriving while that memory was elevated. */
  onMemoryLost?: (event: LostEvent) => void
  /** The disks of a machine in each new reading of it that has any. */
  onDisksRead?: (reading: DisksRead) => void
  /** When this computer's newest process list was taken (worker clock); null before the first. */
  localProcessesAt?: () => number | null
  log?: (message: string) => void
}

/** A remote's newest process line, as the poller holds it. */
export type RemoteProcessLine = {
  record: ProcessRecord
  /** When it was taken (the remote's time moved onto the local clock), and when it was read. */
  takenAt: number
  readAt: number
}

type Feed = 'diag' | 'keys' | 'beacon'
type Lane = 'main' | 'probe' | 'ssh'

/** When a host writes its next line, counted from the time that its last one says and BEACON_INTERVAL_MS more: the
 *  earliest that it was `there` when it was asked for, and the latest that it was `not`. The clocks of the two
 *  computers are both in it, so by itself it says nothing: it is only added to a time that the host says. */
type Awaited = { there: number; not: number }

/** The memory reading each lost reading was summed up from, so its summary can be said again
 *  in another language. */
const LOST_MEMORY = new WeakMap<LostReading, NonNullable<MachineState['memory']>>()

type Slot = {
  id: string
  name: string
  kind: 'local' | 'remote'
  runtimeId: string | null
  busy: boolean
  /** When the call it is busy with started. */
  callStartedAt: number | null
  /** The last call to this machine failed or timed out. Until one works it is read in the probe
   *  lane, and the beacon it holds gets no allowance. */
  callFailed: boolean
  due: Record<Feed, number>
  failures: number
  /** When the first of them was. */
  failingSince: number | null
  status: MachineState['status']
  lastSeenAt: number | null
  latencyMs: number | null
  error: string | null
  diag: DiagnosticsSample | null
  /** How much of it there is, as Orca last said. */
  size: SshSize | null
  /** When the last good diagnostics arrived. */
  diagAt: number | null
  /** Remote clock minus local clock, from diagnostics `collectedAt`. */
  offsetMs: number | null
  plugin: RemotePluginInfo | null
  /** When the plugin list was last read; null before the first read. */
  keysReadAt: number | null
  /** Plugin list reads in a row that failed, for their back-off. */
  keyFailures: number
  keyIndex: number
  /** Beacon reads in a row without a fresh beacon, of all the copies there are. */
  quietReads: number
  /** `plugin logs` reads in a row that failed or timed out, for their back-off. */
  logFailures: number
  /** Why it cannot be read over SSH, or as a WSL of this Windows, and how many times that was for each of the two kinds
   *  there are since it was last read. */
  ssh: { problem: Problem; times: Record<keyof typeof SSH_RETRY, number> } | null
  /** When it last answered over SSH to the person (`sshTried`), who then expects to see it. */
  answeredAt: number | null
  /** The paired host that it looks the same as, when Orca does not have it. */
  like: string | null
  /** Of the Windows of a WSL, or of a WSL of this one: the host that it is too, and when that was last seen to be there. */
  twin: string | null
  twinSeenAt: number
  /** Since when it is being read over SSH; null while it is not. */
  readSince: number | null
  /** When the last good `plugin logs` read finished, and when the next one was then due by the interval. */
  logReadAt: number | null
  logPlannedAt: number | null
  /** What is known of when it writes (nextLineAt); null when that has to be looked for. */
  awaited: Awaited | null
  latest: BeaconRecord | null
  /** The plugin key `latest` was read from: the copy that wrote it, which the key being read
   *  now need not be (the plugin list changed and the next copy's log is not read yet). */
  latestKey: string | null
  tracker: BeaconTracker
  beaconFresh: boolean
  beaconAge: number | null
  /** The newest beacon already in history, so the next read records only newer ones. */
  pointRun: string | null
  pointSeq: number
  history: HistoryRing
  /** Whether its GPUs are those there were. */
  gpuRuns: GpuRuns
  /** How long after its last reading the next may come with nothing missing between them. */
  gapMs: number
  /** What each core has done; null until it gives them. */
  cores: LongCoreRing | null
  state: MachineState
  lastLocalT: number | null
  /** Per worker run in its log, the highest beacon sequence already judged for alerts. */
  judged: Map<string, number>
  /** Its log has been read once since this copy was chosen: later reads judge every new beacon. */
  beaconSeen: boolean
  /** It reports its own Mac readings (a beacon of run `ownRun` with `mm`, or this Mac's sampler):
   *  a reading without one, or Orca's calm figure, then says nothing. */
  ownReadings: boolean
  ownRun: string | null
  /** The last beacon with a Mac reading, which stands in (display only) for up to two that lack it. */
  lastMac: { mac: MacMemory; t: number; run: string } | null
  carriedMac: MacMemory | null
  /** Its memory reading stopped arriving while elevated; and since when Orca's figure alone came. */
  lost: LostReading | null
  lostDiagSince: number | null
  /** Its beacon went stale while a call to it was out: the state with its last reading, until
   *  that call ends (settleLost). */
  lostPending: MachineState | null
  /** Its memory is elevated (as of its last reading): watch mode. */
  watch: boolean
  /** The last diagnostics handed on as a memory reading. */
  diagFed: number | null
  /** The newest process line from the worker run its beacons come from. */
  processes: RemoteProcessLine | null
  /** When a panel last asked for its processes, and when an SSH read last asked the machine. */
  processesWantedAt: number
  processesAskedAt: number
}

export type MachineEntry = { state: MachineState; history: HistoryRing }

/** Whether a machine has come or gone, there is more of it or less, or it is powered by something else: a panel says
 *  so at once. And by what powers this computer it goes itself, to save energy. */
const isNews = (before: MachineState | null, now: MachineState): boolean =>
  before?.online !== now.online || before.tier !== now.tier || before.system?.battery?.source !== now.system?.battery?.source

/** The next read on the schedule's own beat (`dueAt` plus the interval), so neither the call's
 *  length nor the tick it started on adds up; but never sooner than half an interval after this
 *  read finished, so a call slower than its interval does not run back to back. */
function nextDue(dueAt: number, interval: number, done: number): number {
  return Math.max(dueAt + interval, done + interval / 2)
}

export class FleetPoller {
  private readonly deps: PollerDeps
  private settings: PollerSettings
  private readonly slots = new Map<string, Slot>()
  /** Whether Orca has said which hosts it has. */
  listed = false
  /** Those, by the last list it gave. */
  private paired = new Map<string, EnvironmentEntry>()
  private readonly running: Record<Lane, number> = { main: 0, probe: 0, ssh: 0 }
  private envBusy = false
  private envDue = 0
  private envError: string | null = null
  private nameBusy = false
  private nameDue = 0
  private historyRev = 0
  /** When the last reading was that had a new read of this computer's disk. */
  private diskReadAt: number | null = null
  private heartbeatAt = Number.NEGATIVE_INFINITY
  /** What an open panel says it is showing; null when no panel says. */
  private view: Showing | null = null
  /** Until when somebody waits for what comes (HURRY_MS). */
  private hurriedUntil = Number.NEGATIVE_INFINITY
  private localRuntimeId: string | null = null
  private stopped = false
  /** When the poller's 1 s tick last ran, and when it last came after a long gap (sleep). */
  private lastTickAt: number | null = null
  private resumedAt: number | null = null
  /** When its tick last read the machines, and when it last did again after a long gap: this desktop was asleep,
   *  or no panel was open and it reads nothing then. */
  private readingAt: number | null = null
  private startedOverAt = -Infinity
  private idleWaiters: (() => void)[] = []

  constructor(deps: PollerDeps, settings: PollerSettings) {
    this.deps = deps
    this.settings = settings
    const local = this.newSlot(LOCAL_ID, deps.localName(), 'local', null)
    this.slots.set(LOCAL_ID, local)
    for (const id of deps.ssh?.keys() ?? []) this.settle(id)
  }

  // --- public surface -------------------------------------------------------------------------

  mode(now = this.deps.now()): FleetMode {
    return now - this.heartbeatAt <= FAST_LINGER_MS ? 'fast' : 'slow'
  }

  intervalMs(now = this.deps.now()): number {
    return this.mode(now) === 'fast' ? this.settings.fastIntervalMs : this.settings.slowIntervalMs
  }

  /**
   * What an open panel is showing, and how often it wants it read: one machine (`id`), or every
   * machine (a null `id`, the overview). What is on screen is read at that pace, between
   * VIEW_INTERVAL_MIN_MS and VIEW_INTERVAL_MAX_MS. While one machine is shown alone, the others,
   * which nobody is looking at, are read as while no panel is open: at the slow interval, their
   * memory still watched. A null view is a panel that does not say: every machine at the fast
   * interval. What just came on screen is read at once.
   */
  setView(view: Showing | null): void {
    const before = this.view
    const slot = view && view.id !== null ? this.slots.get(view.id) : undefined
    const next =
      view && Number.isFinite(view.intervalMs)
        ? { ...view, id: slot ? slot.id : null, intervalMs: Math.min(VIEW_INTERVAL_MAX_MS, Math.max(VIEW_INTERVAL_MIN_MS, view.intervalMs)) }
        : null
    this.view = next
    if (next?.id === before?.id && next?.intervalMs === before?.intervalMs && (next === null) === (before === null)) return
    const now = this.deps.now()
    this.hurry(now)
    const opened = (next?.id ?? null) !== (before?.id ?? null)
    for (const shown of this.slots.values()) {
      if (shown.failures > 0 || !this.watches(shown.id, now)) continue // keep the back-off
      // Another pace: no read waits longer than one interval of the new one.
      const ceiling = opened ? now : now + this.cliIntervalOf(shown, now)
      this.sooner(shown, 'diag', ceiling)
      this.sooner(shown, 'beacon', opened ? now : now + this.intervalOf(shown, now))
    }
    this.tick()
  }

  /** How often a panel wants machine `id` read, while it shows it; null when none says, or it is
   *  showing another machine alone. */
  viewIntervalOf(id: string, now = this.deps.now()): number | null {
    return this.watches(id, now) ? this.paceNow(now) : null
  }

  /** Whether a panel is showing machine `id`: one is open, on the overview or on that machine. */
  watches(id: string, now = this.deps.now()): boolean {
    return this.mode(now) === 'fast' && (this.view === null || this.view.id === null || this.view.id === id)
  }

  /** The same for who reads machine `id`: as the fast interval has it when the panel does not say. */
  watchedAs(id: string, now = this.deps.now()): Watched {
    return { every: this.watches(id, now) ? (this.paceNow(now) ?? this.settings.fastIntervalMs) : undefined, power: id === LOCAL_ID && this.mode(now) === 'fast' && this.view?.power === true }
  }

  /** The pace that a panel sets; null when none does. */
  private paceNow(now: number): number | null {
    return this.view && this.mode(now) === 'fast' ? this.view.intervalMs : null
  }

  /** Whether that is slower than a paired host writes and this computer reads itself. */
  private isSlow(now: number): boolean {
    return (this.paceNow(now) ?? 0) > BEACON_INTERVAL_MS
  }

  /** Whether a panel sets a pace that takes a finer beat than that of the ticks. */
  paced(now = this.deps.now()): boolean {
    return (this.paceNow(now) ?? Infinity) <= BEACON_INTERVAL_MS
  }

  /** Somebody is waiting for what comes now (HURRY_MS). */
  private hurry(now: number): void {
    this.hurriedUntil = now + HURRY_MS
  }

  /**
   * When what has changed may go to the panel, the last time being `last`: a second later, or the pace that a
   * panel asks for when that is shorter. At a slow one it is once for all that is on screen, as soon as it has all
   * been read again, or a while later without what does not answer: each time everything is drawn. What somebody
   * waits for goes as ever.
   */
  postAt(last: number, now = this.deps.now()): number {
    const pace = this.paceNow(now) ?? 1_000
    if (!this.isSlow(now) || now < this.hurriedUntil) return last + Math.min(1_000, pace)
    const isRead = [...this.slots.values()].every((slot) => {
      const readAt = slot.beaconFresh ? slot.logReadAt : slot.lastSeenAt
      return !this.watches(slot.id, now) || slot.twin !== null || this.rests(slot) || slot.callFailed || slot.failures > 0 || (readAt !== null && readAt > last)
    })
    return isRead && now >= last + pace - ROUND_SLACK_MS ? now : last + pace + ROUND_SLACK_MS
  }

  /** How often this machine is read: while a panel shows it, at the pace the panel asks for, or
   *  the fast interval when it does not say; else at the slow one. */
  private intervalOf(slot: Slot, now: number): number {
    return this.watchedAs(slot.id, now).every ?? this.settings.slowIntervalMs
  }

  /** The same for a read through Orca's CLI, which is never faster than CLI_INTERVAL_MIN_MS. When a line of a
   *  paired host is asked for goes by when it is written (nextLineAt). */
  private cliIntervalOf(slot: Slot, now: number): number {
    return Math.max(this.intervalOf(slot, now), CLI_INTERVAL_MIN_MS)
  }

  /** A panel is open. Switching from slow to fast pulls every due read forward. */
  heartbeat(): void {
    const now = this.deps.now()
    const wasFast = this.mode(now) === 'fast'
    this.heartbeatAt = now
    if (!wasFast) {
      // What the last panel was showing says nothing about this one, until it says so itself.
      this.view = null
      this.envDue = Math.min(this.envDue, now)
      for (const slot of this.slots.values()) {
        // Until now it was read seldom: a read that failed may not have been tried again yet.
        this.waitAgain(slot)
        if (slot.failures > 0) continue // keep the back-off
        this.sooner(slot, 'diag', now)
        this.sooner(slot, 'beacon', now)
        // A panel just opened: has the plugin been installed on a basic machine meanwhile?
        if (slot.kind === 'remote' && !slot.beaconFresh && slot.keyFailures === 0) this.sooner(slot, 'keys', now)
      }
    }
    this.tick()
  }

  /** "Retry connection": reads the machine now instead of waiting out its back-off. A failure
   *  still counts toward the back-off. False for an unknown or local id. */
  retry(id: string): boolean {
    const slot = this.slots.get(id)
    if (!slot || slot.kind !== 'remote') return false
    const wsl = this.waitsFor(slot)
    if (wsl) return this.retry(wsl.id)
    const now = this.deps.now()
    this.deps.ssh?.get(id)?.hurry?.()
    slot.due.diag = Math.min(slot.due.diag, now)
    slot.due.keys = Math.min(slot.due.keys, now)
    slot.due.beacon = Math.min(slot.due.beacon, now)
    this.remerge(slot, false)
    this.changed()
    this.tick()
    return true
  }

  /** The person has tried machine `id` over SSH, as it is read. If it answers it is read now. Else this is
   *  what is wrong with it, and its next read comes when it was going to. */
  sshTried(id: string, problem: SshProblem | null): void {
    const slot = this.slots.get(id)
    if (!slot) return
    if (problem === null) {
      slot.answeredAt = this.deps.now()
      this.retry(id)
      return
    }
    if (!slot.ssh) return
    slot.ssh = { ...slot.ssh, problem }
    this.remerge(slot, false)
    this.changed()
  }

  /** Machine `id` is read in another way from now on: over SSH, by another address, or not over SSH
   *  any more. */
  sshChanged(id: string): void {
    this.settle(id, true)
    this.remergeSsh()
    this.changed()
    this.tick()
  }

  /** Those over SSH say whether Orca has them, and a WSL which is its Windows. */
  private remergeSsh(): void {
    for (const slot of this.slots.values()) if (this.deps.ssh?.has(slot.id)) this.remerge(slot, false)
  }

  /** Whether Orca has machine `id`, as far as is known: until it has said which it has, any that the person did not
   *  add over SSH. */
  isPaired(id: string): boolean {
    return this.listed ? this.paired.has(id) : !isAdded(id)
  }

  /** Puts machine `id` where it has to be. It is there when Orca has it or the person added it over
   *  SSH, and goes by its name in Orca, or else by what it is connected to. Read in another way (`anew`), it begins
   *  again, with the history there was. */
  private settle(id: string, anew = false): void {
    const paired = this.paired.get(id)
    const kept = this.deps.kept?.(id)
    const isThere = kept?.wsl === undefined ? kept?.only : this.slots.has(kept.wsl)
    const name = paired?.name ?? (isThere ? kept!.address : undefined)
    const before = this.slots.get(id)
    if (name === undefined) {
      this.slots.delete(id)
      this.deps.ssh?.get(id)?.close()
      const twin = before && before.twin !== null ? this.slots.get(before.twin) : undefined
      if (twin) this.remerge(twin, false)
      // What was this one too is itself again.
      for (const other of this.slots.values()) if (other.twin === id) this.release(other)
    } else if (before && !anew) {
      Object.assign(before, { name, runtimeId: paired?.runtimeId ?? null })
      // Only what Orca does not have is hidden as another (findSame).
      if (paired && before.twin !== null) this.release(before)
    } else {
      const slot = this.newSlot(id, name, 'remote', paired?.runtimeId ?? null)
      if (before) Object.assign(slot, { history: before.history, cores: before.cores, size: before.size })
      this.slots.set(id, slot)
    }
    if (kept?.windows !== undefined) this.settle(kept.windows)
  }

  /** Whether SSH is all there is of a machine: Orca does not have it. */
  private isOnly(slot: Slot): boolean {
    return slot.kind === 'remote' && !this.paired.has(slot.id)
  }

  /** What an alert calls a machine. Orca hands alerts on to the phones paired with it, and `name` of a host that
   *  Orca does not have is how it is connected to: there it is what it calls itself. */
  private alertName(slot: Slot): string {
    return this.isOnly(slot) ? (slot.latest?.hostname ?? '') : slot.name
  }

  /** How much of machine `id` there is, by Orca, which is asked if it has not said yet; null when it
   *  does not say. */
  async sizeOf(id: string): Promise<SshSize | null> {
    return this.slots.get(id)?.size ?? parseSize((await this.callCli(['diagnostics', 'memory', '--json', '--environment', id])).envelope)
  }

  updateSettings(settings: PollerSettings): void {
    this.settings = settings
    const now = this.deps.now()
    const ceiling = now + this.intervalMs(now)
    for (const slot of this.slots.values()) {
      if (slot.failures === 0) {
        this.sooner(slot, 'diag', ceiling)
        this.sooner(slot, 'beacon', ceiling)
      }
      this.remerge(slot, false)
    }
    this.changed()
  }

  /** The shared sampler took a new reading. */
  onLocalSample(): void {
    const slot = this.slots.get(LOCAL_ID)
    if (slot) {
      this.remerge(slot, true)
      this.changed(true)
    }
  }

  entries(): MachineEntry[] {
    const list = [...this.slots.values()].filter(({ twin }) => twin === null)
    list.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'local' ? -1 : 1))
    return list.map((slot) => ({ state: slot.state, history: slot.history }))
  }

  inFlight(): number {
    return this.running.main + this.running.probe + this.running.ssh
  }

  /** Why the last `orca environment list` failed, or null when it worked (or has not run). With
   *  it failing, no paired machine can be found, so the panel says so instead of "nothing paired". */
  environmentError(): string | null {
    return this.envError
  }

  /** Rises each time older history is rewritten (a back-fill), which posts alone cannot carry. */
  historyRevision(): number {
    return this.historyRev
  }

  /** The load of each core of a machine over the last half hour, or null where it is not known. */
  coresOf(id: string): PackedCores | null {
    return this.slots.get(id)?.cores?.pack() ?? null
  }

  /** What each GPU of a machine but the first has done in the last half hour, for a panel; null with one. */
  gpusOf(id: string): GpusUse | null {
    return this.slots.get(id)?.history.use() ?? null
  }

  gpuMinutesOf(id: string, since?: number, rev?: number): GpuMinutes | null {
    return this.slots.get(id)?.history.gpuMinutes(this.deps.now(), since, rev) ?? null
  }

  /** Each minute of a machine's last six hours, and of its cores', or since `since` for who has the
   *  others of `rev`; null with none. */
  minutesOf(id: string, since?: number, rev?: number): Minutes | null {
    return this.slots.get(id)?.history.minutes(this.deps.now(), since, rev) ?? null
  }

  coreMinutesOf(id: string, since?: number, rev?: number): PackedCoreMinutes | null {
    return this.slots.get(id)?.cores?.packMinutes(this.deps.now(), since, rev) ?? null
  }

  /** How much a machine has received and sent each day; null when it is not read now or does not say. A
   *  host that is read over SSH is counted here, whether it counts itself or not. */
  trafficOf(id: string): DayTotals | null {
    const slot = this.slots.get(id)
    if (slot?.kind === 'local') return this.deps.traffic?.of(id) ?? null
    if (!slot?.beaconFresh) return null
    return (this.deps.ssh?.has(id) ? this.deps.traffic?.of(id) : slot.latest?.traffic) ?? null
  }

  /** One machine's merged state, or null for an id the poller does not know. */
  stateOf(id: string): MachineState | null {
    return this.slots.get(id)?.state ?? null
  }

  /** A remote's newest process line, with the remote's clock offset (remote minus local) when
   *  known; null when none has been read from its current worker run. */
  processLineOf(id: string): RemoteProcessLine | null {
    const slot = this.slots.get(id)
    return slot && slot.kind === 'remote' ? slot.processes : null
  }

  /** A panel is showing machine `id`'s processes: its SSH reads bring them until it stops asking. */
  wantProcesses(id: string): void {
    const slot = this.slots.get(id)
    if (!slot) return
    const now = this.deps.now()
    const isNew = !this.isWanted(slot, now)
    slot.processesWantedAt = now
    // At a slow pace the next read of a host over SSH would be long in coming. One on its way is followed by another
    // (readBeacon).
    if (!isNew || !this.isSlow(now) || !this.watches(id, now) || !this.deps.ssh?.has(id)) return
    this.hurry(now)
    this.sooner(slot, 'beacon', now)
    this.tick()
  }

  /** Whether an SSH read brings the machine's processes too. Listing them costs the machine far
   *  more than the rest of a reading, so they come only while a panel asks for them, and
   *  otherwise every PROCESS_INTERVAL_MS, as a machine running the plugin publishes them (the
   *  process using the most memory, for the alerts). */
  private readsProcesses(slot: Slot, now: number): boolean {
    return this.isWanted(slot, now) || now < slot.processesAskedAt || now - slot.processesAskedAt >= PROCESS_INTERVAL_MS
  }

  private isWanted(slot: Slot, now: number): boolean {
    return now >= slot.processesWantedAt && now - slot.processesWantedAt <= PROCESSES_WANTED_MS
  }



  stop(): void {
    this.stopped = true
    this.deps.ssh?.forEach(reader => reader.close())
    this.resolveIdle()
  }

  /** Resolves once no CLI call is running and none is due. */
  whenIdle(): Promise<void> {
    if (this.inFlight() === 0) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  /** Reads every machine once as if a panel were open, then resolves. */
  async runOnce(): Promise<MachineEntry[]> {
    this.heartbeat()
    // Each finished call starts the next due one; wait until the chain runs dry.
    for (let i = 0; i < 20; i += 1) {
      await this.whenIdle()
      this.tick()
      if (this.inFlight() === 0) break
    }
    return this.entries()
  }

  /** Starts every read that is due, up to each lane's limit. Called by a timer and after each read
   *  finishes. A beacon that has stopped arriving is judged stale here too, on this clock, even
   *  while its log cannot be read. */
  tick(): void {
    if (this.stopped) return
    const now = this.deps.now()
    if (this.lastTickAt !== null && now - this.lastTickAt > TICK_GAP_MS) this.resumedAt = now
    this.lastTickAt = now
    for (const slot of [...this.slots.values()]) {
      this.reassessBeacon(slot, now)
      this.hurryBar(slot, now)
    }
    const fast = this.mode(now) === 'fast'
    if (!fast && this.deps.idleWhenSlow?.()) return
    if (this.readingAt !== null && now - this.readingAt > TICK_GAP_MS) this.startOver(now)
    this.readingAt = now
    if (!this.envBusy && now >= this.envDue && this.hasRoom('main')) {
      void this.refreshEnvironments()
    }
    const due: { slot: Slot; feed: Feed; at: number }[] = []
    for (const slot of this.slots.values()) {
      if (slot.busy) continue
      const feed = this.nextFeed(slot, now)
      if (feed) due.push({ slot, feed, at: this.dueOf(slot, feed, now) })
    }
    // The one that has waited longest first.
    due.sort((a, b) => a.at - b.at)
    for (const { slot, feed, at } of due) {
      const lane = this.laneOf(slot, feed)
      if (this.hasRoom(lane)) void this.startFeed(slot, feed, at, lane)
    }
    // Readings first; the display name can wait for a free slot.
    if (!this.nameBusy && now >= this.nameDue && this.hasRoom('main')) {
      void this.refreshLocalName()
    }
  }

  /** Nothing has been read for a while: what is known is from before that. */
  private startOver(now: number): void {
    this.startedOverAt = now
    for (const slot of this.slots.values()) {
      this.forgetNoPlugin(slot)
      this.waitAgain(slot)
    }
    this.changed()
  }

  /** One with only what Orca tells of it may be on its way to being read in full, as when it was reached. */
  private waitAgain(slot: Slot): void {
    if (slot.state.basicSince === undefined) return
    delete slot.state.basicSince
    this.remerge(slot, false)
  }

  /** That it had no plugin may not be so any more. The keys of one that has it are kept: its log is read by them. */
  private forgetNoPlugin(slot: Slot): void {
    if (hasNoPlugin(slot.plugin?.state)) slot.plugin = null
  }

  // --- scheduling -----------------------------------------------------------------------------

  /** Machines not known to answer get their own lane, so their timeouts cost the others nothing:
   *  one connecting or offline, one whose last call failed or timed out, and a plugin list or log
   *  read that keeps failing (a machine whose log hangs is read in the shared lane otherwise). */
  private laneOf(slot: Slot, feed: Feed): Lane {
    if (feed === 'beacon' && this.deps.ssh?.has(slot.id)) return 'ssh'
    if (slot.kind !== 'remote') return 'main'
    if (slot.status !== 'online' || slot.failures > 0 || slot.callFailed) return 'probe'
    if (feed === 'keys' && slot.keyFailures > 0) return 'probe'
    if (feed === 'beacon' && slot.logFailures > 0) return 'probe'
    return 'main'
  }

  private hasRoom(lane: Lane): boolean {
    // Each host over SSH has a connection of its own, so none waits for another. No process is
    // started for a reading, which is what the other lanes keep few of.
    if (lane === 'ssh') return true
    const limit =
      lane === 'main'
        ? (this.deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)
        : (this.deps.maxProbes ?? DEFAULT_MAX_PROBES)
    return this.running[lane] < Math.max(1, limit)
  }

  private nextFeed(slot: Slot, now: number): Feed | null {
    if ((slot.twin !== null && !this.looksAgain(slot, now)) || this.waitsFor(slot)) return null
    // A host over SSH is independent of the paired Orca runtime. Only fall back to
    // diagnostics if SSH fails; otherwise a slow CLI call can outlive the reading itself.
    if (slot.kind === 'remote' && this.deps.ssh?.has(slot.id)) {
      if (slot.due.beacon <= now) return 'beacon'
      return !this.isOnly(slot) && slot.logFailures && slot.due.diag <= now ? 'diag' : null
    }
    const candidates: Feed[] = ['diag']
    if (slot.kind === 'remote' && slot.status === 'online') {
      candidates.push('keys')
      if (slot.plugin && slot.plugin.keys.length > 0) candidates.push('beacon')
    }
    let best: Feed | null = null
    for (const feed of candidates) {
      const at = this.dueOf(slot, feed, now)
      if (at <= now && (best === null || at < this.dueOf(slot, best, now))) best = feed
    }
    return best
  }

  /** When a feed is next due. The plugin list of a machine without a live beacon is re-read
   *  every `BASIC_PLUGIN_RECHECK_MS` while a panel is open, whatever its slow schedule says,
   *  unless reading it keeps failing. */
  private dueOf(slot: Slot, feed: Feed, now: number): number {
    const at = slot.due[feed]
    if (feed !== 'keys' || slot.beaconFresh || slot.failures > 0 || slot.keyFailures > 0 || slot.keysReadAt === null) return at
    // An Orca with no plugins does not have one from one moment to the next.
    if (slot.plugin?.state === 'unsupported') return at
    if (this.mode(now) !== 'fast') return at
    return Math.min(at, slot.keysReadAt + BASIC_PLUGIN_RECHECK_MS)
  }

  private diagInterval(slot: Slot, now: number): number {
    const interval = this.cliIntervalOf(slot, now)
    if (!this.watches(slot.id, now)) return this.alertFeed(slot) === 'diag' ? Math.min(interval, ALERT_READ_MS) : interval
    const full = slot.kind === 'local' || slot.beaconFresh
    return full ? Math.max(3 * interval, FULL_TIER_DIAG_MIN_MS) : interval
  }

  private beaconInterval(slot: Slot, now: number): number {
    // A host over SSH answers over a connection already open; a log is read through the CLI.
    const interval = this.deps.ssh?.has(slot.id) ? this.intervalOf(slot, now) : this.cliIntervalOf(slot, now)
    return !this.watches(slot.id, now) && this.alertFeed(slot) === 'beacon' ? Math.min(interval, ALERT_READ_MS) : interval
  }

  /** The read that carries a machine's memory, while that memory is elevated (watch mode): its
   *  beacon (a Mac with the plugin) or its diagnostics. None for this computer's own
   *  sampler, which reads every 5 s anyway, or while memory is fine. */
  private alertFeed(slot: Slot): 'diag' | 'beacon' | null {
    const memory = slot.state?.memory
    if (!memory || !slot.watch || slot.kind !== 'remote') return null
    if (memory.source === 'beacon') return 'beacon'
    if (memory.source === 'orca') return 'diag'
    return null
  }

  /** Has a read come no later than `at`. Not that of a host that cannot be read over SSH, which is left
   *  alone until its turn (SSH_RETRY): only the person can hurry it (`retry`). */
  private sooner(slot: Slot, feed: Feed, at: number): void {
    if (feed === 'beacon' && slot.ssh && !this.rests(slot)) return
    slot.due[feed] = Math.min(slot.due[feed], at)
  }

  /** The wait before retrying a failing read: the interval, doubling with each failure. In watch
   *  mode with no panel open it starts from ALERT_READ_MS, so a machine that stopped answering
   *  while short of memory is tried again soon, and so is one that the status bar tells of. */
  private backoff(failures: number, now: number, slot?: Slot): number {
    const interval = slot ? this.cliIntervalOf(slot, now) : this.intervalMs(now)
    const isSoon = slot?.kind === 'remote' && (slot.watch || this.inBar(slot) === 'said') && !this.watches(slot.id, now)
    const base = isSoon ? Math.min(interval, ALERT_READ_MS) : interval
    return Math.min(MAX_BACKOFF_MS, base * 2 ** Math.max(0, failures - 1))
  }

  /** Whether a machine's memory, as merged, is elevated. */
  private elevated(state: MachineState): boolean {
    return state.online && memoryElevated(state.memory, this.settings.health, this.settings.memoryRules)
  }

  /** The memory level one reading gives, or null when it cannot be judged. */
  private levelOf(memory: MachineState['memory']): MemoryReading['level'] {
    return memoryReasons(memory, this.settings.health, this.settings.memoryRules).level
  }

  private async callCli(args: string[]): Promise<{ result: CommandResult; envelope: Envelope }> {
    const result = await this.deps.run(args, { timeoutMs: this.deps.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS })
    let envelope: Envelope
    if (result.spawnError) {
      envelope = { ok: false, code: 'spawn_failed', message: clipText(result.spawnError, TEXT_LIMITS.message) }
    } else if (result.timedOut) {
      envelope = { ok: false, code: 'timeout', message: t('cli.timedOut', { command: `orca ${args[0]} ${args[1] ?? ''}` }) }
    } else if (result.truncated) {
      envelope = { ok: false, code: 'too_large', message: t('cli.tooLarge') }
    } else {
      envelope = parseEnvelope(result.stdout, result.stderr)
    }
    return { result, envelope }
  }

  private async refreshEnvironments(): Promise<void> {
    this.envBusy = true
    this.running.main += 1
    try {
      const { envelope } = await this.callCli(['environment', 'list', '--json'])
      if (this.stopped) return
      const done = this.deps.now()
      if (!envelope.ok) {
        // Not what the system or the command say of it, which can have where that is: the panel says it.
        this.deps.log?.(`environment list failed: ${envelope.code}`)
        const changed = this.envError !== envelope.message
        this.envError = envelope.message
        this.envDue = done + this.intervalMs(done)
        if (changed) this.changed()
        return
      }
      const said = (): string => JSON.stringify([this.listed, this.envError, [...this.paired]])
      const last = said()
      this.envError = null
      this.listed = true
      const before = this.paired
      this.paired = new Map(parseEnvironments(envelope, this.localRuntimeId).map((entry) => [entry.id, entry]))
      for (const id of new Set([...before.keys(), ...this.paired.keys()])) this.settle(id)
      this.remergeSsh()
      this.envDue = done + (this.mode(done) === 'fast' ? 30_000 : Math.max(60_000, this.settings.slowIntervalMs))
      this.changed(said() === last)
    } finally {
      this.envBusy = false
      this.finishJob('main')
    }
  }

  /** The name Orca itself shows for this computer; the hostname stays until one arrives. */
  private async refreshLocalName(): Promise<void> {
    this.nameBusy = true
    this.running.main += 1
    try {
      const { envelope } = await this.callCli(['host', 'list', '--json'])
      if (this.stopped) return
      const done = this.deps.now()
      const name = parseLocalHostName(envelope)
      const local = this.slots.get(LOCAL_ID)
      if (name && local && local.name !== name) {
        local.name = name
        this.remerge(local, false)
        this.changed()
      }
      this.nameDue = done + (name ? LOCAL_NAME_INTERVAL_MS : LOCAL_NAME_RETRY_MS)
    } finally {
      this.nameBusy = false
      this.finishJob('main')
    }
  }

  private async startFeed(slot: Slot, feed: Feed, dueAt: number, lane: Lane): Promise<void> {
    slot.busy = true
    slot.callStartedAt = this.deps.now()
    this.running[lane] += 1
    try {
      if (feed === 'diag') await this.readDiagnostics(slot, dueAt)
      else if (feed === 'keys') await this.readPluginKeys(slot)
      else await this.readBeacon(slot, dueAt)
    } catch (error) {
      this.deps.log?.(`poll ${feed} failed: ${error instanceof Error ? error.message : String(error)}`)
      slot.due[feed] = this.deps.now() + this.cliIntervalOf(slot, this.deps.now())
    } finally {
      slot.busy = false
      slot.callStartedAt = null
      this.settleLost(slot, feed)
      this.finishJob(lane)
    }
  }

  /**
   * A machine's beacon went stale (or a call to it failed just after this desktop woke): whether
   * it stopped answering, or only its readings stopped, or nothing stopped and this desktop merely
   * had not asked, is decided by the next call to it that ends. A failed call: it stopped
   * answering. A log read that still finds the beacon stale: its readings stopped. A fresh beacon:
   * nothing stopped. Any other call that worked leaves it to the next log read. Until this desktop
   * has been awake for RESUME_QUIET_MS, nothing is decided.
   */
  private settleLost(slot: Slot, feed: Feed): void {
    const before = slot.lostPending
    if (!before) return
    if (slot.lost || slot.beaconFresh || this.slots.get(slot.id) !== slot || this.stopped) {
      slot.lostPending = null
      return
    }
    const now = this.deps.now()
    if (this.resuming(now)) return
    let how: LostReading['how'] | null = null
    if (slot.callFailed || slot.status !== 'online') how = 'unanswered'
    else if (feed === 'beacon') how = 'stale'
    if (!how) return
    slot.lostPending = null
    this.noteLost(slot, how, before, now)
    this.remerge(slot, false)
    this.changed()
  }

  /** This desktop has just woken (or its timers stalled): calls may fail and every beacon looks
   *  old for a while, through no fault of the machines. */
  private resuming(now: number): boolean {
    return this.resumedAt !== null && now - this.resumedAt < RESUME_QUIET_MS
  }

  private finishJob(lane: Lane): void {
    this.running[lane] -= 1
    if (this.stopped) {
      this.resolveIdle()
      return
    }
    this.tick()
    if (this.inFlight() === 0) this.resolveIdle()
  }

  private resolveIdle(): void {
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const resolve of waiters) resolve()
  }

  // --- reads ----------------------------------------------------------------------------------

  private async readDiagnostics(slot: Slot, dueAt: number): Promise<void> {
    const args = ['diagnostics', 'memory', '--json']
    if (slot.kind === 'remote') args.push('--environment', slot.id)
    const { result, envelope } = await this.callCli(args)
    if (this.stopped || this.slots.get(slot.id) !== slot) return
    const now = this.deps.now()
    const sample = parseDiagnostics(envelope)
    if (slot.kind === 'remote') slot.latencyMs = result.durationMs
    if (!sample) {
      slot.callFailed = true
      slot.error = envelope.ok ? t('cli.unexpectedAnswer') : envelope.message
      this.missed(slot, now)
      if (slot.kind === 'remote') {
        const retry = now + this.backoff(slot.failures, now, slot)
        slot.due.diag = retry
        slot.due.keys = Math.max(slot.due.keys, retry)
        if (!this.deps.ssh?.has(slot.id)) slot.due.beacon = Math.max(slot.due.beacon, retry)
      } else {
        slot.due.diag = now + this.backoff(slot.failures, now)
      }
      this.remerge(slot, false)
      this.changed()
      return
    }
    const wasOffline = slot.status !== 'online'
    slot.failures = 0
    slot.failingSince = null
    slot.callFailed = false
    slot.error = null
    slot.status = 'online'
    slot.lastSeenAt = now
    slot.diag = sample
    slot.size = parseSize(envelope) ?? slot.size
    slot.diagAt = now
    if (sample.collectedAt > 0) {
      const midpoint = now - result.durationMs / 2
      const offset = sample.collectedAt - midpoint
      const stepped = slot.offsetMs !== null && Math.abs(offset - slot.offsetMs) > CLOCK_STEP_MS
      slot.offsetMs = offset
      // Its clock was set: read its log again now, to judge the beacon on the new clock.
      if (stepped && slot.kind === 'remote' && slot.plugin?.keys.length) this.sooner(slot, 'beacon', now)
    }
    if (slot.kind === 'local' && sample.runtimeId && sample.runtimeId !== this.localRuntimeId) {
      this.localRuntimeId = sample.runtimeId
      for (const [id, { runtimeId }] of this.paired) {
        if (runtimeId !== sample.runtimeId) continue
        this.paired.delete(id)
        this.settle(id)
      }
    }
    if (wasOffline && slot.kind === 'remote' && !this.deps.ssh?.has(slot.id)) {
      this.sooner(slot, 'keys', now)
      this.sooner(slot, 'beacon', now)
    }
    slot.due.diag = nextDue(dueAt, this.diagInterval(slot, now), now)
    // A machine marked lost whose memory comes from Orca is back; one that reports its own Mac
    // readings stays marked until those come again, or Orca's figure has stood for LOST_HOLD_MS.
    if (slot.lost) {
      if (!slot.ownReadings) slot.lost = null
      else {
        slot.lostDiagSince ??= now
        if (now - slot.lostDiagSince >= LOST_HOLD_MS) slot.lost = null
      }
      if (!slot.lost) slot.lostDiagSince = null
    }
    // Without a fresh beacon, diagnostics are the only reading, so they make the history point.
    this.remerge(slot, slot.kind === 'remote' && !slot.beaconFresh)
    if (slot.kind === 'remote') this.diagReading(slot)
    this.findSame()
    this.changed(true)
  }

  /** The read that says whether a machine is there has failed. */
  private missed(slot: Slot, now: number): void {
    const before = slot.state
    slot.failingSince ??= now
    if (!this.isTooSoon(slot, now)) slot.failures += 1
    if (slot.kind !== 'remote') return
    // One missed read keeps the last data; a second, or never having connected, is offline. So is one that does not let this
    // computer in over SSH, which is all there is: nobody tries it again for minutes.
    const isShut = this.isOnly(slot) && slot.ssh !== null && !BY_ITSELF.has(slot.ssh.problem)
    if (slot.failures >= 2 || slot.status !== 'online' || isShut) {
      this.goOff(slot)
    }
    // Its memory came from Orca's diagnostics, or it is now offline: that reading stopped.
    if (before.memory?.source === 'orca' || slot.status === 'offline') {
      if (this.resuming(now)) slot.lostPending ??= before
      else this.noteLost(slot, 'unanswered', before, now)
    }
  }

  private goOff(slot: Slot): void {
    slot.status = 'offline'
    slot.readSince = null
    slot.beaconFresh = false
    this.forgetNoPlugin(slot)
  }

  /** Whether a machine that has failed already may only have been tried again too soon to be off. Counted to when this
   *  try began, as it may have hung. */
  private isTooSoon(slot: Slot, now: number): boolean {
    if (slot.failures !== 1 || slot.watch || this.watches(slot.id, now)) return false
    return (slot.callStartedAt ?? now) - slot.failingSince! < Math.min(this.cliIntervalOf(slot, now), OFF_AFTER_MS)
  }

  private async readPluginKeys(slot: Slot): Promise<void> {
    const askedAt = this.deps.now()
    const { envelope } = await this.callCli(['plugin', 'list', '--environment', slot.id, '--json'])
    if (this.stopped || this.slots.get(slot.id) !== slot) return
    const now = this.deps.now()
    const info = findPluginKeys(envelope, this.deps.pluginIds)
    if (askedAt < this.startedOverAt && hasNoPlugin(info?.state)) {
      // It may be from before this desktop slept.
      slot.due.keys = now
      return
    }
    slot.keysReadAt = now
    if (!info) {
      // An older Orca, plugins turned off there, or a failing call: ask less and less often.
      slot.keyFailures += 1
      slot.callFailed = true
      slot.due.keys = now + Math.min(PLUGIN_LIST_INTERVAL_MS, this.backoff(slot.keyFailures, now))
      return
    }
    slot.keyFailures = 0
    slot.callFailed = false
    const changed = JSON.stringify(info.keys) !== JSON.stringify(slot.plugin?.keys ?? [])
    // Installed meanwhile: its first readings are on their way.
    if (hasNoPlugin(slot.plugin?.state) && !hasNoPlugin(info.state)) delete slot.state.basicSince
    slot.plugin = info
    if (changed) {
      slot.keyIndex = 0
      slot.quietReads = 0
      slot.beaconSeen = false
      this.sooner(slot, 'beacon', now)
    }
    if (info.keys.length === 0) {
      slot.latest = null
      slot.latestKey = null
      slot.beaconFresh = false
      slot.beaconAge = null
      slot.processes = null
    }
    slot.due.keys = now + PLUGIN_LIST_INTERVAL_MS
    this.remerge(slot, false)
    this.changed(true)
  }

  private async readBeacon(slot: Slot, dueAt: number): Promise<void> {
    const ssh = this.deps.ssh?.get(slot.id)
    const keys = slot.plugin?.keys ?? []
    const index = keys.length ? slot.keyIndex % keys.length : 0
    const key = ssh ? null : keys[index]
    const started = this.deps.now()
    let lines: unknown[] | null = null
    let latencyMs: number
    let problem: Problem | null = null
    let counted: Counted | undefined
    if (ssh) {
      try {
        const processes = this.readsProcesses(slot, started)
        if (processes) slot.processesAskedAt = started
        const read = await ssh.read(processes, this.watchedAs(slot.id, started))
        lines = read
        counted = read.at(-1)?.counted
      } catch (error) {
        problem = error instanceof WslFailure ? error.problem : problemOf(error)
      }
      latencyMs = this.deps.now() - started
    } else if (isPluginKey(key, this.deps.pluginIds)) {
      const { result, envelope } = await this.callCli(['plugin', 'logs', key, '--environment', slot.id, '--json'])
      lines = parseLogs(envelope)?.lines ?? null
      latencyMs = result.durationMs
    } else {
      slot.due.beacon = this.deps.now() + PLUGIN_LIST_INTERVAL_MS
      return
    }
    if (this.stopped || this.slots.get(slot.id) !== slot) return
    const now = this.deps.now()
    slot.due.beacon = nextDue(dueAt, this.beaconInterval(slot, now), now)
    if (problem && restBy(problem)) return this.atRest(slot, problem)
    if (problem) return this.sshFailed(slot, problem, now, started)
    // Its Windows was not even tried meanwhile.
    const windows = slot.ssh && this.windowsOf(slot)
    if (windows) windows.due.beacon = now
    slot.ssh = null
    // Its processes were asked for after it began, and it did not bring them (wantProcesses).
    if (ssh && this.isSlow(now) && slot.processesAskedAt < started && slot.processesWantedAt >= started) slot.due.beacon = now
    if (counted) this.deps.traffic?.see(slot.id, counted)
    if (!lines) {
      // The log cannot be read just now: the last beacon must be within three intervals again
      // (no allowance), and the next try waits longer each time, in the probe lane, so a log read
      // that hangs leaves room for diagnostics and for the other machines.
      slot.logFailures += 1
      slot.callFailed = true
      slot.due.beacon = now + Math.min(LOG_RETRY_MAX_MS, this.backoff(slot.logFailures, now, slot))
      this.reassessBeacon(slot, now)
      return
    }
    slot.logFailures = 0
    slot.callFailed = false
    slot.logReadAt = now
    slot.logPlannedAt = slot.due.beacon
    slot.latencyMs = latencyMs
    const { records, latest: newest } = readBeaconLog(lines)
    const latest = withTold(newest, records, slot.latest)
    if (ssh && latest) {
      // This sample was produced on demand, not replayed from a log.
      slot.offsetMs = latest.t - now
      slot.lastSeenAt = now
      slot.status = 'online'
      slot.error = null
      slot.failures = 0
      slot.failingSince = null
      slot.diag = null
      slot.readSince ??= now
    }
    const remoteNow = slot.offsetMs === null ? null : now + slot.offsetMs
    // Judged strictly, as read: within three intervals on the remote clock, and still moving.
    const moved = latest !== null && slot.tracker.run === latest.run && slot.tracker.seq !== null && latest.seq > slot.tracker.seq
    const assessed = assessBeacon(latest, slot.tracker, { localNow: now, remoteNow })
    if (moved && assessed.clockStale) {
      // Its sequence moved on since the last read, yet its clock calls the beacon old: that clock
      // was set back. Measure the remote clock again now rather than at the next diagnostics.
      this.sooner(slot, 'diag', now)
    }
    if (!ssh) slot.due.beacon = this.nextLineAt(slot, records, latest, assessed.advanced, started, now)
    const wasFresh = slot.beaconFresh
    slot.tracker = assessed.tracker
    slot.latest = latest
    slot.latestKey = latest ? key : null
    slot.beaconFresh = assessed.fresh
    slot.beaconAge = assessed.ageMs
    if (assessed.fresh) {
      slot.quietReads = 0
    } else {
      slot.quietReads += 1
      if (slot.quietReads % QUIET_READS_BEFORE_NEXT_COPY === 0 && keys.length > 1) {
        // Several copies (a development folder and an install, say), and this one has nothing
        // current to say: its beacon may be off or its worker stopped. Try the next one.
        slot.keyIndex = (index + 1) % keys.length
        slot.tracker = emptyTracker()
        slot.beaconSeen = false
      }
    }
    // A beacon without a Mac reading (Fleet Monitor 1.1 drops it on a failed read) shows the one
    // from up to two beacons before, marked with its age. Display only: alerts judge each beacon.
    slot.carriedMac = null
    if (latest?.macMemory) {
      slot.lastMac = { mac: latest.macMemory, t: latest.t, run: latest.run }
    } else if (latest && slot.lastMac && slot.lastMac.run === latest.run) {
      const age = latest.t - slot.lastMac.t
      if (age >= 0 && age <= MAC_FIGURES_MAX_AGE_MS) {
        const mac = slot.lastMac.mac
        slot.carriedMac = { ...mac, ageMs: (mac.ageMs ?? 0) + age, pressureAgeMs: (mac.pressureAgeMs ?? 0) + age }
      }
    }
    if (assessed.fresh && !wasFresh) {
      // Promoted: the beacon now carries CPU, so memory and workspaces can be read less often.
      slot.due.diag = Math.max(slot.due.diag, (slot.lastSeenAt ?? now) + this.diagInterval(slot, now))
    } else if (!assessed.fresh && wasFresh) {
      this.demote(slot, now)
    }
    // Its own readings are arriving again.
    if (assessed.fresh && assessed.advanced && slot.lost && slot.ownReadings) {
      slot.lost = null
      slot.lostDiagSince = null
    }
    if (latest && assessed.fresh && slot.offsetMs !== null) this.recordBeacons(slot, records, latest, now)
    this.takeProcessLine(slot, lines, latest, now)
    this.remerge(slot, assessed.fresh && assessed.advanced)
    if (latest) this.judgeBeacons(slot, records, latest, now)
    this.findSame()
    this.changed(true)
  }

  /**
   * When to ask a paired host again, after a good read that was asked for at `asked` and brought a new line, or
   * not. Where a panel wants it as often as it writes, or more, it is asked when its next line should be there:
   * by the time that its last one says, and by when the ones before were there and were not (Awaited). While that
   * is not known well it is asked halfway between the two, which leaves half of it. It is never much more than
   * BEACON_INTERVAL_MS away, whatever the host says. One that is short of memory is asked as often as ever, for
   * whatever comes of it to be told as soon.
   *
   * What is known holds only while each new line comes right after the last one that was read (`slot.tracker`,
   * which has to be still that one here). After any that was read late, together with others, or in the log of
   * another copy, it is looked for anew: the clock of the host may have been set meanwhile, and nothing says so.
   */
  private nextLineAt(slot: Slot, records: readonly BeaconRecord[], latest: BeaconRecord | null, isNew: boolean, asked: number, now: number): number {
    const interval = this.beaconInterval(slot, now)
    const before = latest && records.find(({ run, seq }) => run === latest.run && seq === latest.seq - 1)
    const isEven = before && Math.abs(latest.t - before.t - BEACON_INTERVAL_MS) <= LINE_UNEVEN_MS
    const follows = !isNew || (slot.tracker.run === before?.run && slot.tracker.seq === before?.seq)
    if (!isEven || !follows) slot.awaited = null
    if (!isEven) return slot.due.beacon
    const next = latest.t + BEACON_INTERVAL_MS
    let { there, not } = slot.awaited ?? { there: Infinity, not: -Infinity }
    if (isNew) {
      const after = asked - before.t - BEACON_INTERVAL_MS
      there = not < there ? Math.min(there, after) : after
      not = not < there ? not - LINE_DRIFT_MS : -Infinity
    } else {
      there = Math.min(there, asked - latest.t)
      not = Math.max(not, asked - next)
    }
    slot.awaited = { there, not }
    if (interval > BEACON_INTERVAL_MS || slot.watch) return slot.due.beacon
    const expected = next + (there - not > LINE_NEAR_MS ? (there + not) / 2 : there)
    return Math.max(expected, isNew ? now + interval / 2 : Math.min(slot.due.beacon, now + Math.max(LINE_RETRY_MS, now - expected)))
  }

  /** A host over SSH gave no reading. */
  private notRead(slot: Slot, now: number): void {
    slot.logFailures += 1
    slot.callFailed = true
    if (this.isOnly(slot)) this.missed(slot, now)
    else if (slot.logFailures === 1) slot.due.diag = now
    this.reassessBeacon(slot, now)
    this.remerge(slot, false)
  }

  /** A WSL of this Windows is off, or nobody is using it. It has not failed, nor lost what it said last: nothing is told of
   *  it, and it is asked again when any other is. */
  private atRest(slot: Slot, problem: Problem): void {
    const isNew = slot.ssh?.problem !== problem || slot.status !== 'offline'
    this.goOff(slot)
    slot.ssh = { problem, times: { itself: 0, somebody: 0 } }
    slot.failures = slot.logFailures = 0
    slot.callFailed = slot.watch = false
    slot.failingSince = slot.lost = slot.lostDiagSince = slot.lostPending = null
    this.remerge(slot, false)
    this.changed(!isNew)
  }

  private rests(slot: Slot): boolean {
    return restBy(slot.ssh?.problem) !== null
  }

  /** A host could not be read over SSH: Orca's own figures stand in for a paired one, and the next try
   *  waits longer each time. Its id is what is logged: paired computers can read that, and the name
   *  of one that Orca has not paired can be how it is connected to. */
  private sshFailed(slot: Slot, problem: Problem, now: number, started: number): void {
    this.deps.log?.(`${this.isWslHere(slot) ? 'WSL' : 'SSH'} ${slot.id}: ${problem}`)
    const kind = BY_ITSELF.has(problem) ? 'itself' : 'somebody'
    const { first, most } = SSH_RETRY[kind]
    // Only a good reading forgets them: a host that refuses is no less strict for having been off.
    const times = { itself: 0, somebody: 0, ...slot.ssh?.times }
    times[kind] += 1
    slot.ssh = { problem, times }
    // It has answered since this began, so another will find it well.
    const answers = slot.answeredAt !== null && slot.answeredAt > started
    slot.due.beacon = answers ? now : now + Math.min(most, first * 2 ** Math.min(20, times[kind] - 1))
    this.notRead(slot, now)
    const windows = this.windowsOf(slot)
    if (windows && this.waitsFor(windows)) this.notRead(windows, now)
    this.changed()
  }

  /**
   * The newest process line in this read, when it comes from the worker run that wrote the newest
   * beacon (one from an earlier run describes processes of a plugin that has since restarted, and
   * is dropped). Only a line newer than the one held replaces it.
   */
  private takeProcessLine(slot: Slot, lines: readonly unknown[], latest: BeaconRecord | null, now: number): void {
    const record = latest ? readProcessLog(lines, this.deps.ssh?.has(slot.id)) : null
    if (!record || !latest || record.run !== latest.run) {
      if (slot.processes && (!latest || slot.processes.record.run !== latest.run)) slot.processes = null
      return
    }
    const held = slot.processes?.record
    if (held && held.run === record.run && held.seq >= record.seq) return
    // On the local clock, and never older than a day (whatever the remote's clock says).
    const takenAt = slot.offsetMs === null ? now : Math.max(now - PROCESS_LINE_MAX_AGE_MS, Math.min(now, record.t - slot.offsetMs))
    slot.processes = { record, takenAt, readAt: now }
  }

  /**
   * Hands on, for alerts, every beacon in this read that has not been judged yet, in log order,
   * whether or not the newest is fresh: a Mac short of memory answers slowly, and the beacons it
   * wrote meanwhile are what tells. Each run's highest judged sequence is kept, so a beacon is
   * judged once, and a run that started since (the plugin restarted) is judged from its start. On
   * the first read of a log only the last FIRST_JUDGE_MS are judged, and never anything older than
   * JUDGE_BACKLOG_MS.
   */
  private judgeBeacons(slot: Slot, records: readonly BeaconRecord[], latest: BeaconRecord, now: number): void {
    const offset = slot.offsetMs
    const remoteNow = offset === null ? null : now + offset
    const first = !slot.beaconSeen
    slot.beaconSeen = true
    const own = this.deps.ssh?.has(slot.id) || records.some((r) => r.run === latest.run && r.macMemory)
    if (slot.ownRun !== latest.run) {
      slot.ownRun = latest.run
      slot.ownReadings = own
    } else if (own) {
      slot.ownReadings = true
    }
    for (const r of records) {
      const judged = slot.judged.get(r.run)
      if (judged !== undefined && r.seq <= judged) continue
      slot.judged.delete(r.run)
      slot.judged.set(r.run, r.seq)
      if (slot.judged.size > JUDGED_RUNS) slot.judged.delete(slot.judged.keys().next().value!)
      if (first && remoteNow === null) continue // how old this log is cannot be told
      const age = remoteNow === null ? latest.t - r.t : remoteNow - r.t
      if (age > (first ? FIRST_JUDGE_MS : JUDGE_BACKLOG_MS)) continue
      const reading = this.beaconReading(slot, r, offset, now)
      if (reading && !this.mayBeTold(slot)) this.deps.onMemoryReading?.(reading)
    }
  }

  /** One beacon as a memory reading. Without a Mac reading it says nothing on a Mac that reports
   *  its own, and is no reading at all elsewhere (its memory comes from diagnostics). A kernel
   *  level carried over a failed read was judged when it was read, so it says nothing either. */
  private beaconReading(slot: Slot, r: BeaconRecord, offset: number | null, now: number): MemoryReading | null {
    const at = offset === null ? now : Math.min(now, r.t - offset)
    const base = { id: slot.id, name: this.alertName(slot), at }
    const memory = beaconMemoryOf(r, slot.diag, this.deps.ssh?.has(slot.id))
    if (!memory) return slot.ownReadings && r.run === slot.ownRun ? { ...base, level: null, memory: null } : null
    const carried = memory.mac?.pressureAgeMs !== undefined
    return { ...base, level: carried ? null : this.levelOf(memory), memory }
  }

  /** The newest diagnostics as a memory reading, once, when the machine's memory comes from them.
   *  On a machine that reports its own Mac readings, a calm figure from Orca says nothing (it is
   *  not the kernel's level); a strained or critical one counts. */
  private diagReading(slot: Slot): void {
    const state = slot.state
    if (!state.online || state.memory?.source !== 'orca' || slot.diagAt === null || slot.diagFed === slot.diagAt) return
    slot.diagFed = slot.diagAt
    let level = this.levelOf(state.memory)
    if (slot.ownReadings && level !== 'strained' && level !== 'critical') level = null
    this.deps.onMemoryReading?.({ id: slot.id, name: this.alertName(slot), level, at: slot.diagAt, memory: state.memory })
  }

  /** This computer's newest sample as a memory reading: its own Mac reading, or what stands in. */
  private localReading(slot: Slot, now: number): void {
    const memory = slot.state.memory
    if (memory?.source === 'sampler') {
      slot.ownReadings = true
      const carried = memory.mac?.pressureAgeMs !== undefined
      this.deps.onMemoryReading?.({ id: slot.id, name: slot.name, level: carried ? null : this.levelOf(memory), at: now, memory })
    } else if (memory?.source === 'orca') {
      this.diagReading(slot)
    } else if (memory) {
      this.deps.onMemoryReading?.({ id: slot.id, name: slot.name, level: slot.ownReadings ? null : this.levelOf(memory), at: now, memory })
    }
  }

  /**
   * The reading that carries a machine's memory stopped arriving (its beacon went stale, a call to
   * it failed, it went offline). If that memory was elevated as last read (`before`), the machine
   * is marked lost and `onMemoryLost` tells, once until it clears; a later, worse way of stopping
   * (offline after stale) only updates the mark.
   */
  private noteLost(slot: Slot, how: LostReading['how'], before: MachineState, now: number): void {
    if (slot.kind !== 'remote') return
    if (slot.lost) {
      // In place: LOST_MEMORY is keyed by this object, so a copy would stop following the language.
      if (how === 'unanswered' && slot.lost.how === 'stale') slot.lost.how = how
      return
    }
    if (!before.online || !before.memory) return
    // A Mac's own reading: the newest beacon's, which a late read may have brought after the
    // merged one.
    let memory: NonNullable<MachineState['memory']> = before.memory
    let level = before.health.memory
    const fromBeacon = memory.source === 'beacon' && slot.latest !== null
    if (fromBeacon && slot.latest!.macMemory) {
      const newest = beaconMemoryOf(slot.latest!, slot.diag, this.deps.ssh?.has(slot.id))
      if (newest) {
        memory = newest
        level = this.levelOf(newest)
      }
    }
    if (!memoryElevated(memory, this.settings.health, this.settings.memoryRules)) return
    const lastReadingAt = fromBeacon && slot.offsetMs !== null ? Math.min(now, slot.latest!.t - slot.offsetMs) : (slot.diagAt ?? before.lastSeenAt)
    level ??= 'ok'
    slot.lost = { how, since: now, lastReadingAt, level, summary: memorySummary(memory, level) }
    LOST_MEMORY.set(slot.lost, memory)
    slot.lostDiagSince = null
    this.deps.onMemoryLost?.({ id: slot.id, name: this.alertName(slot), ...slot.lost })
  }

  /**
   * History points for this run's beacons not recorded yet. On the first fresh read that is the
   * older ones still in the log (about the last 16 minutes): a back-fill. After that it is any
   * written between two reads, so none is lost to timing. The newest is left to `remerge`. Points
   * go in only where history has none: a back-fill never replaces a reading already taken.
   */
  private recordBeacons(slot: Slot, records: readonly BeaconRecord[], latest: BeaconRecord, now: number): void {
    const offset = slot.offsetMs ?? 0
    const after = slot.pointRun === latest.run ? slot.pointSeq : Number.NEGATIVE_INFINITY
    const memory = slot.state.memory?.reliable ? slot.state.memory : null
    // The pressure figure history's `mem` holds (for a Mac's own reading, not its RAM in use).
    const diagMemory = memory ? (memory.kind === 'used' ? (memory.pressurePercent ?? null) : memory.percent) : null
    let rewritten = false
    // What there is of GPUs that are not those that it tells of now goes, before what it tells comes.
    const see = (r: BeaconRecord): void => {
      if (slot.history.forget(slot.gpuRuns.see(r))) rewritten = true
    }
    // By the time each says: one that says a later one would leave out those logged after it.
    for (const r of [...records].sort((a, b) => a.t - b.t)) {
      if (r.run !== latest.run || r.seq <= after || r.seq >= latest.seq) continue
      see(r)
      if (r.cpu === null) continue
      const t = r.t - offset
      // Written before the remote's clock was set: it would land in the future here, or before all
      // that is kept. One from before the half hour still has its minute: a host that has slept has
      // them in its log.
      if (t > now || t < now - LONG_WINDOW_MS) continue
      // Memory: the beacon's own where it can be trusted (a Mac's own reading, or
      // os.freemem() on other systems); for a beacon just missed between two reads, the
      // diagnostics reading, which is at most that old; else none. RAM in use only from a Mac's.
      const point = beaconPoint(r, offset, now - t <= FULL_TIER_DIAG_MIN_MS ? diagMemory : null)
      this.keepCores(slot, r.perCore, t)
      if (slot.history.insertMissing(point, now, BEACON_POINT_SPACING_MS) && slot.history.changedFrom < now - POSTED_WINDOW_MS) {
        rewritten = true
      }
    }
    see(latest)
    slot.pointRun = latest.run
    slot.pointSeq = latest.seq
    if (rewritten) this.historyRev += 1
  }

  /** Back to the basic tier: diagnostics are the reading again, at their own cadence, and they
   *  make the history points. */
  private demote(slot: Slot, now: number): void {
    // `slot.state` is still merged from the fresh beacon: it holds the last own reading. Whether
    // the machine stopped answering, only its readings stopped, or this desktop merely has not
    // asked (it slept, or reads nothing with no panel open and no status bar) is
    // known once the next call to it ends: decided then (settleLost).
    if (slot.state.memory?.source === 'beacon' && !slot.lost) slot.lostPending ??= slot.state
    slot.beaconFresh = false
    this.sooner(slot, 'diag', (slot.lastSeenAt ?? now) + this.diagInterval(slot, now))
  }

  /** Is the beacon the machine is shown with still current? Asked on every tick, so it goes stale
   *  on time even while its log cannot be read or the read hangs. */
  private reassessBeacon(slot: Slot, now: number): void {
    if (slot.kind !== 'remote' || !slot.beaconFresh || !slot.latest) return
    const remoteNow = slot.offsetMs === null ? null : now + slot.offsetMs
    const assessed = assessBeacon(slot.latest, slot.tracker, {
      localNow: now,
      remoteNow,
      allowanceMs: this.beaconAllowance(slot, now)
    })
    slot.beaconAge = assessed.ageMs
    if (assessed.fresh) return
    this.demote(slot, now)
    this.remerge(slot, false)
    this.changed()
  }

  /**
   * How much older than three beacon intervals the beacon a machine is shown with may grow before
   * it is stale. Each read of the log judges the beacon strictly; between reads it is as current
   * as this desktop's own schedule allows, so the allowance is the time since the last good read
   * during which this desktop did not ask for a newer one:
   * - until the next read is due by the interval, fast or slow, however long that is: not for longer
   *   where the next line is awaited;
   * - while that read waits for a free slot, because a round of reads takes longer than the
   *   interval (up to `MAX_QUEUE_WAIT_MS`);
   * - but not while a call to that machine runs: from when it started, its time counts.
   * None after a failed or timed-out call to that machine, so readings that stopped arriving are
   * never shown as live: in fast mode at 5 s, a machine whose log fails or hangs, or whose beacon
   * stops moving, is back on the basic tier within about 20 s of its last good read.
   */
  private beaconAllowance(slot: Slot, now: number): number {
    if (slot.callFailed || slot.logFailures > 0 || slot.logReadAt === null || slot.logPlannedAt === null) return 0
    const due = slot.due.beacon
    const isIdle = this.mode(now) === 'slow' && this.deps.idleWhenSlow?.() // nothing is being read
    const until = slot.callStartedAt ?? (isIdle ? due : now)
    const waited = Math.min(MAX_QUEUE_WAIT_MS, Math.max(0, until - due))
    return Math.max(0, Math.min(due, slot.logPlannedAt) + waited - slot.logReadAt)
  }

  /** How long this computer's diagnostics stand for its memory: about two of the longest
   *  intervals they are read at (five minutes at least), or five minutes while nothing is read. */
  private localDiagMaxAge(now: number): number {
    if (this.mode(now) === 'slow' && this.deps.idleWhenSlow?.()) return LOCAL_DIAG_MAX_AGE_MS
    const longest = Math.max(this.settings.slowIntervalMs, 3 * this.settings.fastIntervalMs, FULL_TIER_DIAG_MIN_MS)
    return Math.max(LOCAL_DIAG_MAX_AGE_MS, 2 * longest + (this.deps.timeoutMs ?? DEFAULT_CALL_TIMEOUT_MS))
  }

  // --- state ----------------------------------------------------------------------------------

  private newSlot(id: string, name: string, kind: 'local' | 'remote', runtimeId: string | null): Slot {
    const now = this.deps.now()
    const slot: Slot = {
      id,
      name,
      kind,
      runtimeId,
      busy: false,
      callStartedAt: null,
      callFailed: false,
      due: { diag: now, keys: now, beacon: now },
      failures: 0,
      failingSince: null,
      status: kind === 'local' ? 'online' : 'connecting',
      lastSeenAt: null,
      latencyMs: null,
      error: null,
      diag: null,
      size: null,
      diagAt: null,
      offsetMs: null,
      plugin: null,
      keysReadAt: null,
      keyFailures: 0,
      keyIndex: 0,
      quietReads: 0,
      logFailures: 0,
      ssh: null,
      answeredAt: null,
      like: null,
      twin: null,
      twinSeenAt: 0,
      readSince: null,
      logReadAt: null,
      logPlannedAt: null,
      awaited: null,
      latest: null,
      latestKey: null,
      tracker: emptyTracker(),
      beaconFresh: false,
      beaconAge: null,
      pointRun: null,
      pointSeq: 0,
      history: new HistoryRing(),
      gpuRuns: new GpuRuns(),
      gapMs: GAP_MS,
      cores: null,
      state: null as unknown as MachineState,
      lastLocalT: null,
      judged: new Map(),
      beaconSeen: false,
      ownReadings: false,
      ownRun: null,
      lastMac: null,
      carriedMac: null,
      lost: null,
      lostDiagSince: null,
      lostPending: null,
      watch: false,
      diagFed: null,
      processes: null,
      processesWantedAt: Number.NEGATIVE_INFINITY,
      processesAskedAt: Number.NEGATIVE_INFINITY
    }
    this.remerge(slot, false)
    return slot
  }

  private remerge(slot: Slot, addPoint: boolean): void {
    const now = this.deps.now()
    // Its last reading in words, in the language now in use (the person may have changed it).
    const lostMemory = slot.lost ? LOST_MEMORY.get(slot.lost) : undefined
    if (slot.lost && lostMemory) slot.lost.summary = memorySummary(lostMemory, slot.lost.level)
    const local = slot.kind === 'local' ? this.deps.localSample() : null
    let pointAt: number | null = null
    if (slot.kind === 'local') {
      // A new sample: it was taken now, on this clock (its own `t` is wall time, for the beacon).
      if (local && local.t !== slot.lastLocalT) {
        slot.lastLocalT = local.t
        slot.lastSeenAt = now
        pointAt = now
      }
    } else if (addPoint) {
      pointAt = slot.beaconFresh && slot.latest && slot.offsetMs !== null ? Math.min(now, slot.latest.t - slot.offsetMs) : now
    }
    const staleLocalDiag = slot.kind === 'local' && slot.diagAt !== null && now - slot.diagAt > this.localDiagMaxAge(now)
    const wasWatched = slot.watch
    const before: MachineState | null = slot.state
    slot.state = mergeMachine({
      id: slot.id,
      name: slot.name,
      kind: slot.kind,
      now,
      status: slot.status,
      lastSeenAt: slot.lastSeenAt,
      latencyMs: slot.latencyMs,
      error: slot.error,
      local,
      diag: staleLocalDiag ? null : slot.diag,
      beacon:
        slot.kind === 'remote'
          ? {
              latest: slot.latest,
              ssh: this.deps.ssh?.has(slot.id),
              fresh: slot.beaconFresh,
              ageMs: slot.beaconAge,
              // The copy whose beacon this is (its version, the key an update must name); the one
              // being read now until a beacon has been read at all.
              pluginKey: slot.latest ? slot.latestKey : (slot.plugin?.keys[slot.keyIndex % Math.max(1, slot.plugin.keys.length)] ?? null),
              remotePlugin: slot.plugin?.state ?? 'unknown',
              logRead: slot.logReadAt !== null,
              carriedMac: slot.carriedMac
            }
          : null,
      lost: slot.lost,
      health: this.settings.health,
      memoryRules: this.settings.memoryRules,
      platform: slot.kind === 'local' ? (this.deps.localPlatform ?? null) : null,
      processesAt: (slot.kind === 'local' ? this.deps.localProcessesAt?.() : slot.processes?.takenAt) ?? null,
    })
    const also = [...this.slots.values()].filter(({ twin }) => twin === slot.id)
    if (this.isWslHere(slot)) slot.state.wsl = this.wslStateOf(slot)
    else {
      if (this.deps.ssh?.has(slot.id)) slot.state.ssh = this.sshStateOf(slot)
      const wsl = also.find((other) => this.isWslHere(other))
      if (wsl) slot.state.wsl = this.wslOf(wsl)
    }
    if (also.length > 0) slot.state.also = also.map((other) => other.id)
    if (this.paired.get(slot.id)?.idOnly) slot.state.idOnly = true
    if (slot.state.online && slot.state.tier === 'basic') slot.state.basicSince = before?.basicSince ?? now
    if (isNews(before, slot.state)) this.hurry(now)
    // Watch mode follows the last reading; offline, it keeps what it was.
    if (slot.state.online) slot.watch = this.elevated(slot.state)
    if (pointAt !== null) {
      const point = historyPointOf(slot.state, pointAt)
      const gap = this.gapOf(slot)
      if (point) this.keepPoint(slot, gap > GAP_MS ? { ...point, gap } : point, now)
      if (point && local?.diskOverMs) this.keepDisk(slot, point, now)
      this.keepCores(slot, slot.state.cpu.perCore, pointAt)
      slot.gapMs = this.gapAfter(slot, now)
      // This computer's memory reading arrives with each sample (a remote's, with each beacon and
      // diagnostics read: judgeBeacons, diagReading).
      if (slot.kind === 'local') this.localReading(slot, now)
      this.disksRead(slot)
    }
    if (!wasWatched && slot.watch) this.hurryAlertFeed(slot, now)
    slot.history.trim(now)
  }

  /** Hands on the disks of a machine as they are in a new reading of it, which is what the panel gets too: never of
   *  one that is old, nor of the lines that a paired one wrote before its newest. */
  private disksRead(slot: Slot): void {
    const { state } = slot
    if (!state.online || !state.system?.disk || this.mayBeTold(slot)) return
    this.deps.onDisksRead?.({ id: slot.id, name: this.alertName(slot), wsl: state.host.wsl, disks: disksOf(state) })
  }

  /** Adds a reading to a machine's history. One read faster than HISTORY_MIN_STEP_MS after the
   *  newest kept is left out, so the history holds its 30 minutes at any pace. This computer's others are all
   *  kept, also the one for its beacon, which comes 0.9 s after another at some paces: each is told of the time
   *  since the one before, and a panel that was sent it has it for good. */
  private keepPoint(slot: Slot, point: HistoryPoint, now: number): void {
    const spacing = Math.min(slot.kind === 'local' ? HISTORY_MIN_STEP_MS : 1_000, this.intervalOf(slot, now) / 2)
    const newest = slot.history.last()
    if (spacing < HISTORY_MIN_STEP_MS && newest && point.t >= newest.t && point.t - newest.t < HISTORY_MIN_STEP_MS) return
    if (slot.history.add(point, now, spacing) && slot.history.changedFrom < now - POSTED_WINDOW_MS) this.historyRev += 1
  }

  /** What a new read of the disk says is of the time since the last reading that had one, whether those two are kept or not. */
  private keepDisk(slot: Slot, point: HistoryPoint, now: number): void {
    if (this.diskReadAt !== null) slot.history.measured(point, this.diskReadAt)
    this.diskReadAt = point.t
    if (slot.history.changedFrom < now - DISK_POSTED_WINDOW_MS) this.historyRev += 1
  }

  /** How long after a reading taken now the next may come with nothing missing between them: GAP_MS,
   *  or as long as it takes for one to be missed when the person has hosts read more seldom. This
   *  computer reads itself at its own pace. */
  private gapAfter(slot: Slot, now: number): number {
    return slot.kind === 'local' ? GAP_MS : Math.max(GAP_MS, this.intervalOf(slot, now) * 2.5)
  }

  /** How long after the last reading the one there is now may come. One of a log has those from before it
   *  there, however seldom that is read: what is not in it was not kept, or the host slept. */
  private gapOf(slot: Slot): number {
    return slot.beaconFresh && !this.deps.ssh?.has(slot.id) ? GAP_MS : slot.gapMs
  }

  /** Adds a reading to what each core of a machine has done. One that is not newer than what there
   *  is does not say how many it has now either. */
  private keepCores(slot: Slot, loads: readonly number[] | null, at: number): void {
    if (!loads?.length || loads.length > MAX_CORES_KEPT) return
    if (slot.cores && at <= slot.cores.last) return
    if (slot.cores?.count !== loads.length) slot.cores = new LongCoreRing(loads.length, slot.cores)
    slot.cores.add(loads, at, this.gapOf(slot))
  }

  /** With no panel showing the machine, and while it answers, `feed` comes no later than `every` from its last read. One at
   *  rest was read so long ago that it would never stop. */
  private keepWithin(slot: Slot, feed: 'diag' | 'beacon', every: number, now: number): void {
    if (this.watches(slot.id, now) || this.rests(slot) || slot.failures > 0 || (feed === 'beacon' && slot.logFailures > 0)) return
    this.sooner(slot, feed, ((feed === 'diag' ? slot.diagAt : slot.logReadAt) ?? now) + every)
  }

  /** Memory just became elevated: the read that carries it comes about every ALERT_READ_MS from its last one, starting now
   *  rather than at the slow interval. */
  private hurryAlertFeed(slot: Slot, now: number): void {
    const feed = this.alertFeed(slot)
    if (feed) this.keepWithin(slot, feed, ALERT_READ_MS, now)
  }

  /** How soon the status bar needs it read. This computer reads itself often enough. */
  private inBar(slot: Slot): Pace | null {
    return slot.kind === 'remote' ? (this.deps.inBar?.(slot.id) ?? null) : null
  }

  /** The same of a machine that the status bar tells of, whenever it came there. Each read that is not over SSH starts a
   *  process here, so its diagnostics, which beside a live beacon say only its memory, if that, come less often; and its
   *  log, no more than any other once nothing is written there, by any copy of the plugin. Of one that is only compared
   *  with others, its CPU is all that matters. */
  private hurryBar(slot: Slot, now: number): void {
    const pace = this.inBar(slot)
    if (!pace) return
    if (slot.quietReads < QUIET_READS_BEFORE_NEXT_COPY * Math.max(1, slot.plugin?.keys.length ?? 1)) this.keepWithin(slot, 'beacon', PACES[pace], now)
    if (pace === 'said' && !(slot.beaconFresh && slot.state.memory?.source === 'beacon')) this.keepWithin(slot, 'diag', (slot.beaconFresh ? 3 : 1) * PACES.said, now)
  }

  /** This computer read its process list. */
  onLocalProcesses(): void {
    const slot = this.slots.get(LOCAL_ID)
    if (!slot) return
    this.remerge(slot, false)
    this.changed(true)
  }

  private sshStateOf(slot: Slot): SshState {
    const { like, state } = slot
    const { ssh, due } = this.waitsFor(slot) ?? slot
    const { name: was, wsl } = this.deps.kept?.(slot.id) ?? {}
    const now = state.host.hostname
    const windows = this.windowsOf(slot)
    return {
      ...(this.isPaired(slot.id) ? {} : { only: true }),
      problem: (ssh?.problem ?? null) as SshProblem | null,
      retryAt: ssh ? due.beacon : null,
      ...(like !== null ? { like } : {}),
      ...(was && now && !isSameName(was, now) ? { was } : {}),
      ...(windows && { windows: windows.twin ?? windows.id }),
      ...(wsl !== undefined && { wsl })
    }
  }

  /** Which WSL of this Windows it was chosen as. */
  private wslOf(slot: Slot): WslState {
    const { distro = '', address = '' } = this.deps.kept?.(slot.id) ?? {}
    return { windows: LOCAL_ID, distro, name: address }
  }
  private wslStateOf(slot: Slot): WslState {
    const { ssh, like, due } = slot
    return { ...this.wslOf(slot), ...(this.isPaired(slot.id) ? {} : { only: true }), problem: (ssh?.problem ?? null) as WslProblem | null, retryAt: ssh && !this.rests(slot) ? due.beacon : null, ...(like !== null && { like }) }
  }

  /** The Windows of a WSL, when that is read too. */
  private windowsOf(slot: Slot): Slot | undefined {
    const id = this.deps.kept?.(slot.id)?.windows
    return id === undefined ? undefined : this.slots.get(id)
  }

  /** The WSL of a Windows that waits for it: neither of the two can be read, or has been yet, and what does not let the
   *  person in is not tried twice each time. A Windows that is being read goes on, whatever its WSL does. */
  private waitsFor(slot: Slot): Slot | undefined {
    const id = this.deps.kept?.(slot.id)?.wsl
    const wsl = id === undefined ? undefined : this.slots.get(id)
    const isRead = (one: Slot): boolean => one.ssh === null && one.logReadAt !== null
    return wsl && !isRead(wsl) && !isRead(slot) ? wsl : undefined
  }

  /** Whether another host may still turn out to be this one, and tell the same. */
  private mayBeTold(slot: Slot): boolean {
    return (this.deps.kept?.(slot.id)?.by ?? 'ssh') !== 'ssh' && (slot.readSince === null || this.deps.now() - slot.readSince < TWIN_LOOK_MS)
  }

  /** Looks for the hosts over SSH that Orca did not have and now may. It is only said: two computers can
   *  be alike in all that is known of them, and one would be shown as the other. */
  private findSame(): void {
    const there = [...this.slots.values()].filter((slot) => slot.kind === 'remote' && slot.state.online)
    for (const added of there) {
      // Nor is one of Orca's own hidden as another, which it could be taken for until Orca has said its list.
      if (this.isPaired(added.id)) continue
      const { by = 'ssh', wsl } = this.deps.kept?.(added.id) ?? {}
      if (by !== 'ssh') this.findTwin(added, wsl)
      // With a doubt nothing is said of a Windows: nobody added it by itself, so it is not one that can be made another (`join`).
      if (by === 'windows' || added.twin !== null) continue
      const like = there.find((slot) => !this.isOnly(slot) && isSameHost(this.known(added), this.known(slot)))?.id ?? null
      if (like === added.like) continue
      added.like = like
      this.remerge(added, false)
    }
  }

  /** The id of the host that `id` turned out to be, which is shown in its place; null while it is shown itself. */
  twinOf(id: string): string | null {
    return this.slots.get(id)?.twin ?? null
  }

  /** Whether it is a WSL of this Windows, that is read from here. */
  private isWslHere({ id }: Slot): boolean {
    return this.deps.kept?.(id)?.by === 'wsl'
  }

  /** Whether a WSL of this Windows that is another host too is to be read: that one has not been for a while. When it is the
   *  WSL that is off, it is off for both, and goes on being there once. */
  private looksAgain(slot: Slot, now: number): boolean {
    return this.isWslHere(slot) && now - slot.twinSeenAt >= TWIN_HOLD_MS
  }

  private known({ kind, state, latest, offsetMs }: Slot): Known {
    const { uptimeSec } = state.host
    // By its own clock, once that is known, or by when it was read here.
    const at = kind === 'local' ? state.lastSeenAt : latest && offsetMs !== null ? latest.t - offsetMs : null
    return { state, startedAt: at !== null && uptimeSec !== null ? at - uptimeSec * 1_000 : null, ...(latest?.wslId && { wslId: latest.wslId }) }
  }

  /** Whether the Windows of a WSL (`wsl`) is in the fleet by itself too: this computer, a paired host that says all of
   *  itself, or the Windows of another WSL. Or whether a WSL of this Windows is, with no `wsl`: only by its mark, and never as
   *  another that is read from here, whatever it says, for Windows has them as two. Once it is found it goes on being that one
   *  while it is there, whatever a reading does not say, and for TWIN_HOLD_MS more. */
  private findTwin(slot: Slot, wsl?: string): void {
    const now = this.deps.now()
    const isRead = (other: Slot | undefined): boolean => other?.twin === null && other.state.online && other.state.tier === 'full'
    const had = slot.twin === null ? undefined : this.slots.get(slot.twin)
    if (isRead(had)) slot.twinSeenAt = now
    if (had && now - slot.twinSeenAt < TWIN_HOLD_MS) {
      // It was looked at again (`looksAgain`).
      if (slot.readSince !== null) this.deps.ssh?.get(slot.id)?.close()
      slot.readSince = null
      return
    }
    // Not before that has been done, and it was read.
    if (had && slot.readSince === null && wsl === undefined) return
    const own = this.known(slot)
    const isSame = (other: Slot): boolean => (wsl === undefined ? !this.isWslHere(other) && isSameWsl(own, this.known(other)) === true : isSureHost(own, this.known(other)))
    const twin = [...this.slots.values()].find((other) => other !== slot && isRead(other) && isSame(other))?.id ?? null
    if (twin === slot.twin) return
    if (slot.twin !== null) this.release(slot)
    if (twin !== null) {
      Object.assign(slot, { twin, twinSeenAt: now, readSince: null })
      this.deps.ssh?.get(slot.id)?.close()
      for (const other of this.slots.values()) if (other.twin === slot.id) other.twin = twin
    }
    // Its WSL says which it is, and the other one that it is this one too.
    for (const other of this.slots.values()) if (other.id === wsl || other.id === twin) this.remerge(other, false)
  }

  /** It is itself again, and read at once. The other one, if it is still there, says so. */
  private release(slot: Slot): void {
    const twin = this.slots.get(slot.twin!)
    Object.assign(slot, { twin: null, twinSeenAt: this.deps.now(), readSince: null })
    slot.due.beacon = this.deps.now()
    if (twin) this.remerge(twin, false)
  }

  /** `isRoutine`: it is one more reading, as the ones before. At a slow pace only that waits to go to the panel. */
  private changed(isRoutine = false): void {
    if (!isRoutine) this.hurry(this.deps.now())
    this.deps.onChange?.()
  }
}
