// Wires the pieces together inside a worker. Everything that touches the outside world comes in
// through `MonitorDeps`, so tests run the real wiring with a fake CLI and a fake clock.
import type { OrcaWorkerApi } from 'orca/worker'
import { MemoryAlerts, type AlertNotice } from './alerts.ts'
import { BEACON_INTERVAL_MS, encodeBeacon } from './beacon.ts'
import { gpusWithin, PanelBridge } from './bridge.ts'
import { localAnswer, remoteAnswer, unavailableAnswer } from './process-answer.ts'
import { encodeProcessLine, PROCESS_INTERVAL_MS } from './process-line.ts'
import type { ProcessTable } from './processes.ts'
import type { CliResolution, CommandRunner } from './cli.ts'
import { DailyTraffic, SAVE_MS } from './daily-traffic.ts'
import type { Adapter, CliInfo, DiskReading, LocalSample, Showing, SshTo } from './model.ts'
import { DiskAlerts, type DiskNotice } from './disk-alerts.ts'
import { openOwnPanel, SHOW_COMMAND_ID } from './open-panel.ts'
import { adaptersToShow } from './addresses.ts'
import { readOrcaVersion } from './orca-version.ts'
import { record } from './parse.ts'
import { FleetPoller, LOCAL_ID, type MachineEntry } from './poller.ts'
import { readSettings, type FleetSettings } from './settings.ts'
import { isTime, oneLine } from './bounds.ts'
import { thresholdsOf } from './limits.ts'
import type { Watched } from './sampler.ts'
import { SshHosts, type SshDeps } from './ssh-hosts.ts'
import { sshToHere } from './ssh.ts'
import { WorkerLanguage } from './language.ts'
import { barOf, barWrites, joinedHost, saysNothing, STATUS_BAR, withoutHost, type BarHost } from './status-bar-shows.ts'
import { StatusBar, STATUS_BAR_ID, type StatusBarView } from './status-bar.ts'
// src/protocol.ts types `fleet.*` requests and posts; tsconfig includes it, nothing imports it.

export const PLUGIN_ID = 'fleetstats'
/** The plugins whose readings are read on paired machines, the one preferred first: this one, and
 *  Fleet Monitor, which it started from and which writes the same lines to its log. */
export const READ_PLUGIN_IDS = [PLUGIN_ID, 'fleet-monitor'] as const
/** "FleetStats: Send a test alert": a labelled test notification, through the alerts' own path. */
export const TEST_ALERT_COMMAND_ID = 'fleet.testAlert'
const TICK_MS = 1_000
/** The beat reads are started on while a panel sets their pace. */
const VIEW_TICK_MS = 50
/** Two readings of this computer are never closer than this. */
const SAMPLE_MIN_GAP_MS = 80
/** One beacon of every so many says also what is not in each one (encodeBeacon): what this computer is, how worn
 *  its battery is and what it has moved each day. That is once a minute. */
const TOLD_EVERY = 12
const STATUS_BAR_DEBOUNCE_MS = 1_000
/** `statusBar.update` failing with `unavailable` for this long, without a success in between,
 *  means this Orca has no status bar. Orca's own desktop and `orca serve` both construct the
 *  status bar service at start-up (src/main/startup/main-process-plugins.ts), so this is a guard
 *  for hosts without one rather than an expected path. */
const HEADLESS_AFTER_MS = 2 * 60_000
/** While judged headless, the status bar is still tried this often. */
const HEADLESS_RETRY_MS = 60_000
const LOG_REPEAT_MS = 10 * 60_000
/** Longest wait for the sampler's own reads (a Mac's memory) before a sample is taken anyway. */
const PREPARE_WAIT_MS = 3_000
/** After memory pressure was last critical, process reads wait this long (one slow `top` beat). */
export const CRITICAL_HOLD_MS = 120_000

export type WorkerOrca = Pick<OrcaWorkerApi, 'settings' | 'storage' | 'panels' | 'host' | 'log' | 'commands'>

export type MonitorDeps = {
  /** How a host is read over SSH; absent where none can be. */
  ssh?: SshDeps
  now: () => number
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (handle: unknown) => void
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
  /** `prepare`, when there is one, reads what a sample needs that takes a child process (a Mac's
   *  memory) and is awaited before each `sample()`. */
  sampler: { sample(): LocalSample; latest(): LocalSample | null; prepare?(watched?: Watched): Promise<void> }
  resolveCli: (override: string | null) => CliResolution
  createRunner: (cliPath: () => string | null) => { run: CommandRunner; stop(): void }
  localName: () => string
  runId: () => string
  /** The worker's own file, from which "Show FleetStats" works out this copy's plugin key. */
  workerFile?: string | null
  /** Worker commands the manifest declares; only those are registered. */
  declaredCommands?: readonly string[]
  /** This copy's version (its manifest's), which goes with each beacon. */
  version?: string | null
  /** This computer's platform; process.platform when not given. */
  platform?: string
  /** This computer's processes (src/processes.ts on a Mac, src/linux-processes.ts,
   *  src/win-processes.ts); absent where there are none to list. */
  processes?: ProcessSource | null
  /** This computer's addresses now (src/addresses.ts); absent where there is no telling. */
  adapters?: () => Adapter[]
  /** Ends whatever the readers keep running that nothing else stops (Windows' PowerShell process). */
  dispose?: () => void
  /** Wall clock, epoch ms (process tables carry wall times); Date.now when not given. */
  wall?: () => number
  /** Has this process see that the computer is in another time zone, if it is. */
  followZone?: () => void
  /** The operating system's locales, most preferred first, for when no panel has said Orca's
   *  (src/language.ts osLocales). */
  osLocales?: () => readonly string[]
}

/** What the monitor needs of src/processes.ts's ProcessSampler. */
export type ProcessSource = {
  readonly supported: boolean
  setPublishing(on: boolean): void
  /** `every`: how often a panel wants this computer read, ms. */
  localTable(every?: number): Promise<ProcessTable | null>
  publishTable(): Promise<ProcessTable | null>
  stop(): void
  /** True while the list cannot be read on this computer at all (Windows, when PowerShell cannot
   *  run the reader); nothing is published then, and the panel says why. */
  unavailable?(): boolean
}

export type Monitor = {
  poller: FleetPoller
  bridge: PanelBridge
  settings: () => FleetSettings
  /** The status bar fields last sent, or null. */
  statusBar: () => StatusBarView | null
  /** True once the status bar has been unavailable for a while: slow polling then stops. */
  headless: () => boolean
  /** True while slow-mode polling is off: background monitoring turned off, or no status bar. */
  idleWhenSlow: () => boolean
  /** Runs the sampler and beacon once, as the 5 s timer does; with a sampler that prepares, the
   *  promise settles once the beacon is written, or at once if a reading is under way, which carries it. */
  sampleNow: () => void | Promise<void>
  alerts: MemoryAlerts
  stop: () => Promise<void>
}

/** What the disk moved, and for how long that was measured, ms. */
type MeasuredDisk = { disk: DiskReading; ms: number }

/** What a beacon says of a reading. With a panel open the disk has been read more than once since the last one, each time
 *  of a moment: it says what they all come to, or a paired host would take the last one for what there was in 5 s. */
function sinceLast(sample: LocalSample, disks: readonly MeasuredDisk[]): LocalSample {
  const { system } = sample
  if (!system?.disk || disks.length < 2) return sample
  const mean = (way: 'readBytesPerSec' | 'writeBytesPerSec'): number | null => {
    const known = disks.flatMap(({ disk: { [way]: rate }, ms }) => (rate === null ? [] : [{ rate, ms }]))
    return known.length > 0 ? known.reduce((sum, { rate, ms }) => sum + rate * ms, 0) / known.reduce((sum, { ms }) => sum + ms, 0) : null
  }
  return { ...sample, system: { ...system, disk: { ...system.disk, readBytesPerSec: mean('readBytesPerSec'), writeBytesPerSec: mean('writeBytesPerSec') } } }
}

export async function startMonitor(orca: WorkerOrca, deps: MonitorDeps): Promise<Monitor> {
  const lastLogged = new Map<string, number>()
  const logOnce = (key: string, message: string): void => {
    const now = deps.now()
    if ((lastLogged.get(key) ?? Number.NEGATIVE_INFINITY) + LOG_REPEAT_MS > now) return
    lastLogged.set(key, now)
    orca.log(`fleetstats: ${message}`)
  }

  /** The settings, or null when Orca does not say them. */
  const settingsNow = (): Promise<FleetSettings | null> => orca.settings.get().then(readSettings, () => null)
  const said = await settingsNow()
  /** Those there are are the ones that Orca has. Else it is asked again until it says them, and meanwhile this computer
   *  publishes nothing: that can be what somebody has turned off. */
  let areSaid = said !== null
  let settings = said ?? readSettings({})
  const isPublishing = (): boolean => areSaid && settings.beacon
  const ssh = deps.ssh ? new SshHosts(deps.ssh, orca, { isThere: (id) => id === LOCAL_ID || (poller?.isPaired(id) ?? true), onChange: (id) => poller?.sshChanged(id), onCalled: () => renamed(), onTried: (id, problem) => poller?.sshTried(id, problem), onJoined: (from, to) => { traffic.move(from, to); diskAlerts.move(from, to); editBar((hosts) => joinedHost(hosts, from, to)) }, onGone: (id) => gone(id), log: (message) => logOnce(message, message) }) : null
  // The status bar, alerts and health reasons are said in the panel's language: the setting, else
  // Orca's own language as a panel last reported it, else the operating system's.
  const language = new WorkerLanguage(deps.osLocales ?? (() => []))
  language.apply(settings.language)
  let cli = deps.resolveCli(settings.cliPath)
  /** What is wrong with the command of Orca, if anything is. Not where it is, when a person has written that: the computers
   *  that are paired read the log. The panel says it. */
  const noteCli = (): void => {
    if (cli.error) logOnce('cli', cli.source === 'setting' ? 'the command of Orca that is written in the settings cannot be run' : cli.error)
  }
  noteCli()
  const platform = deps.platform ?? process.platform
  let poller: FleetPoller | null = null
  const cliInfo = (): CliInfo => ({
    path: cli.path,
    source: cli.source,
    error: cli.error,
    runError: poller?.environmentError() ?? null,
    ...(poller?.listed ? { listed: true } : {})
  })
  const runner = deps.createRunner(() => cli.path)

  // Status bar: debounced, skipped when unchanged, and given up on where there is none.
  let statusTimer: unknown = null
  let lastStatus: StatusBarView | null = null
  let unavailableSince: number | null = null
  let nextStatusRetryAt = 0
  const bar = new StatusBar()
  const headless = (): boolean => unavailableSince !== null && deps.now() - unavailableSince >= HEADLESS_AFTER_MS
  // Slow-mode reads feed the status bar, the alerts and the history of paired hosts: they go on with the item
  // turned off. With background monitoring off, or on a server with no status bar and nobody to alert, they
  // would go unused.
  const idleWhenSlow = (): boolean => !settings.backgroundMonitoring || headless()
  /** Every host as a person sees it, here in the panel and in the status bar: with the name that they give it. The
   *  poller, which makes the alerts and writes in the log, does not know it (src/host-label.ts). */
  const shown = (): MachineEntry[] =>
    (poller?.entries() ?? []).map((entry) => {
      const called = ssh?.calledAs(entry.state.id)
      return called === undefined ? entry : { ...entry, state: { ...entry.state, called } }
    })
  const pushStatus = async (): Promise<void> => {
    if (statusTimer !== null) deps.clearTimeout(statusTimer)
    statusTimer = null
    if (!poller || (headless() && deps.now() < nextStatusRetryAt)) return
    // With a list that cannot be had, the hosts there are here are all that can be counted.
    const listed = poller.listed || poller.environmentError() !== null
    const view = bar.see(shown().map((e) => e.state), { bar: settings.bar, listed, now: deps.now(), remotesPaused: !settings.backgroundMonitoring && poller.mode() === 'slow' })
    if (lastStatus && JSON.stringify(lastStatus) === JSON.stringify(view)) return
    try {
      await orca.host.call('statusBar.update', { id: STATUS_BAR_ID, ...view })
      lastStatus = view
      unavailableSince = null
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === 'unavailable') {
        unavailableSince ??= deps.now()
        nextStatusRetryAt = deps.now() + HEADLESS_RETRY_MS
      } else {
        logOnce('status', `status bar update failed: ${String(code ?? error)}`)
      }
    }
  }
  /** Changes which hosts the person has chosen for the status bar, when one of them is another from now on or they have
   *  taken it out. What the panel has just kept is read first, and one change after another: a WSL goes with its Windows. */
  let barEdited = Promise.resolve()
  const editBar = (edit: (hosts: BarHost[]) => BarHost[]): void => {
    barEdited = barEdited.then(async () => {
      try {
        const said = await orca.settings.get()
        // The list as it is kept, also while it does not count because there is only the busiest.
        const kept = barOf(said).on ? { ...said, [STATUS_BAR]: 'local' } : said
        const before = barOf(kept)
        for (const [key, value] of barWrites(kept, { ...before, hosts: edit(before.hosts) })) await orca.settings.set(key, value)
      } catch {
        logOnce('bar', 'the hosts of the status bar could not be written')
      }
    })
  }
  /** Forgets a host that is not read over SSH any more. One that Orca has paired is still there, with the same disks, and in
   *  the status bar. */
  const gone = (id: string): void => {
    void traffic.forget(id)
    if (poller?.isPaired(id)) return
    void diskAlerts.forget(id)
    editBar((hosts) => withoutHost(hosts, id))
  }
  /** Somebody is looking at what comes of it. */
  const renamed = (): void => {
    bridge?.notify()
    void pushStatus()
  }
  const scheduleStatus = (): void => {
    // Once it is hidden there is nothing to say of any reading.
    if (saysNothing(settings.bar) && lastStatus?.visible === false) return
    if (statusTimer === null) statusTimer = deps.setTimeout(() => void pushStatus(), STATUS_BAR_DEBOUNCE_MS)
  }

  // Memory alerts, on every new memory reading of a machine.
  const alerts = new MemoryAlerts({
    now: deps.now,
    enabled: () => settings.memoryAlerts,
    health: () => settings.health,
    memoryRules: () => settings.memoryRules,
    log: (line) => orca.log(`fleetstats: ${oneLine(line)}`)
  })
  const diskAlerts = new DiskAlerts({
    now: deps.now,
    storage: orca.storage,
    enabled: () => settings.diskAlerts,
    log: (message) => logOnce(message, message)
  })
  /** Shows one alert, and writes one line for it to the plugin log with what Orca answered, so
   *  delivery can be checked (`delivered: true` means Orca handed it to the system; Focus or
   *  macOS's notification settings can still hide it). The line never starts like a beacon: the
   *  machine's name in it is on one line, after "fleetstats:". */
  const showAlert = async (notice: AlertNotice | DiskNotice): Promise<void> => {
    // What a host that Orca does not have calls itself can be its SSH alias or its address too, which are not
    // for the log.
    const about = !ssh?.keptAs(notice.id)?.only ? `"${notice.title}"` : `about ${notice.id}`
    const what = oneLine(`${notice.kind} alert ${about}`).slice(0, 200)
    try {
      // Only `title` and `body`: Orca refuses a field it does not know.
      const result = (await orca.host.call('notifications.show', { title: notice.title, body: notice.body })) as { delivered?: unknown } | null
      const delivered = result && typeof result === 'object' ? result.delivered : undefined
      orca.log(`fleetstats: ${what} sent; Orca answered delivered: ${delivered === true ? 'true' : delivered === false ? 'false' : 'unknown'}`)
    } catch (error) {
      const code = (error as { code?: unknown }).code
      orca.log(`fleetstats: ${what} not sent; Orca answered ${oneLine(String(code ?? (error instanceof Error ? error.message : error))).slice(0, 120)}`)
    }
  }

  // One id per worker run: the beacon carries it, and so do the panel posts.
  const runId = deps.runId()
  const wall = deps.wall ?? Date.now
  const processes = deps.processes?.supported ? deps.processes : null
  /** A table's wall time on the worker's clock. */
  const onWorkerClock = (wallAt: number): number => deps.now() - Math.max(0, wall() - wallAt)
  /** When this computer's newest process list was read (worker clock). The list is not kept. */
  let localListAt: number | null = null
  const noteTable = (table: ProcessTable | null): void => {
    if (table) localListAt = onWorkerClock(table.takenAt)
  }
  /** This computer publishes its top processes along with its readings (the beacon setting),
   *  where it can read them. */
  const publishingProcesses = (): boolean => processes !== null && isPublishing() && !processes.unavailable?.()
  /** The background process beat waits while macOS memory pressure is critical, and for
   *  CRITICAL_HOLD_MS after it was last seen critical: a Mac flipping between warning and critical
   *  would otherwise restart `top` (about 2 s of CPU each time) every few seconds, just when it
   *  can least afford it. A reading that says nothing about pressure (none came, or no level in
   *  it) keeps a hold going rather than ending it. A person asking for this computer's list is
   *  still answered (src/processes.ts localTable), critical or not: someone is looking. */
  let criticalUntil = Number.NEGATIVE_INFINITY
  const memoryCritical = (): boolean => {
    const now = deps.now()
    const pressure = deps.sampler.latest()?.macMemory?.pressure ?? null
    if (pressure === 'critical' || (pressure === null && now < criticalUntil)) criticalUntil = now + CRITICAL_HOLD_MS
    return now < criticalUntil
  }
  /** The process beat (one `ps` every PROCESS_INTERVAL_MS, with the slow `top` stream) runs while
   *  the list is published; not while memory is critical (memoryCritical). An open process list
   *  keeps the fast stream going regardless, until 20 s after its last request. */
  const processBeat = (): boolean => publishingProcesses() && !memoryCritical()
  const syncPublishing = (): void => {
    processes?.setPublishing(processBeat())
  }
  let processSeq = 0
  let processStopped = false
  /** One process beat: this Mac's processes read, and its top list logged for paired desktops
   *  while publishing. */
  const publishProcesses = async (): Promise<void> => {
    syncPublishing()
    if (processStopped || !processes || !processBeat()) return
    const table = await processes.publishTable()
    if (processStopped || !table) return
    noteTable(table)
    if (publishingProcesses()) {
      processSeq += 1
      const line = encodeProcessLine(table, { run: runId, seq: processSeq, intervalMs: PROCESS_INTERVAL_MS })
      if (line) orca.log(line)
    }
    poller?.onLocalProcesses()
  }
  let bridge: PanelBridge | null = null
  const traffic = new DailyTraffic({
    storage: orca.storage,
    now: wall,
    log: (message) => logOnce(message, message)
  })
  await Promise.all([ssh?.load(), traffic.load(), diskAlerts.load()])
  const activePoller = new FleetPoller(
    {
      run: runner.run,
      ssh: ssh?.readers,
      kept: (id) => ssh?.keptAs(id),
      traffic,
      now: deps.now,
      localSample: () => deps.sampler.latest(),
      localName: deps.localName,
      localPlatform: platform,
      pluginIds: READ_PLUGIN_IDS,
      localProcessesAt: () => localListAt,
      idleWhenSlow,
      inBar: (id) => bar.follows(id),
      onTwin: (id, twin) => editBar((hosts) => joinedHost(hosts, id, twin)),
      onChange: () => {
        bridge?.notify()
        scheduleStatus()
      },
      onMemoryReading: (reading) => {
        const notice = alerts.observe(reading)
        if (notice) void showAlert(notice)
      },
      onMemoryLost: (event) => {
        const notice = alerts.stopped(event)
        if (notice) void showAlert(notice)
      },
      onDisksRead: (reading) => {
        for (const notice of diskAlerts.see(reading)) void showAlert(notice)
      },
      log: (message) => logOnce(message.split(':')[0] ?? message, message)
    },
    settings
  )
  poller = activePoller
  bridge = new PanelBridge({
    source: { entries: shown, mode: () => activePoller.mode(), intervalMs: () => activePoller.intervalMs(), historyRevision: () => activePoller.historyRevision(), postAt: (last) => activePoller.postAt(last) },
    post: (payload) => orca.panels.post('fleet.update', payload),
    now: deps.now,
    cli: cliInfo,
    thresholds: () => thresholdsOf(settings),
    fahrenheit: () => settings.fahrenheit,
    run: runId,
    setTimeout: deps.setTimeout,
    clearTimeout: deps.clearTimeout
  })
  const activeBridge = bridge

  /** A language change says the status bar again at once; health reasons follow on the next
   *  reading of each machine. */
  const languageChanged = (): void => {
    // The CLI's problem, if any, is said in the new language too.
    cli = deps.resolveCli(settings.cliPath)
    // Every machine judged again, so its health reasons are in the new language at once.
    activePoller.updateSettings(settings)
    scheduleStatus()
  }
  /** Orca's language, as a panel reports it with its requests. */
  const noteLocale = (input: unknown): void => {
    const locale = input && typeof input === 'object' ? (input as { locale?: unknown }).locale : undefined
    if (language.noteOrca(locale, settings.language)) languageChanged()
  }
  /** What the panel says it is showing, with its first request and each heartbeat; null when it does
   *  not say. */
  const viewIn = (input: unknown): Showing | null => {
    const { id, intervalMs, power } = record(record(input).view)
    return typeof intervalMs === 'number' && (typeof id === 'string' || id === null) ? { id, intervalMs, power: power === true } : null
  }
  /** The machine a panel asks about. */
  const idAsked = (input: unknown): string => {
    const id = input && typeof input === 'object' ? (input as { id?: unknown }).id : undefined
    if (typeof id !== 'string' || !id) throw Object.assign(new Error('needs { id }'), { code: 'invalid_params' })
    return id
  }
  /** Since when, for who has the minutes before that, and which `rev` those are of. All of them when it
   *  does not say. */
  const minutesAsked = (input: unknown): [since: number, rev?: number] => {
    const { since, rev } = record(input)
    return [isTime(since) ? since : 0, typeof rev === 'number' ? rev : undefined]
  }
  /** What a panel asks about a host over SSH, taken as if anybody could have sent it: a host there is,
   *  or null for a new one, and what `ssh` can be given. Not which of them was wrong, nor what it
   *  was: Orca can write down why a request failed. */
  const sshAsked = (input: unknown): { id: string | null; to: SshTo } => {
    const { id } = record(input)
    const to = sshToHere(input)
    // The Windows of a WSL is read through that one, and in no other way.
    const known = id === null || (typeof id === 'string' && activePoller.stateOf(id)?.kind === 'remote' && ssh?.keptAs(id)?.wsl === undefined)
    if (!ssh || !known || !to) throw Object.assign(new Error('needs { id, alias } of a host that can be read over SSH'), { code: 'invalid_params' })
    return { id, to }
  }
  /** The question on its way, and then its answer: an Orca that is updated starts the worker again. One that
   *  failed is not kept, and the next panel that wants it asks again. */
  let orcaVersion: Promise<string | null> | null = null
  const disposables: { dispose(): void }[] = []
  disposables.push(
    orca.panels.handle('fleet.snapshot', (input) => {
      noteLocale(input)
      activePoller.heartbeat()
      // One that does not say changes nothing yet: another may be open that has said it.
      const view = viewIn(input)
      if (view) show(view)
      return activeBridge.snapshot()
    }),
    orca.panels.handle('fleet.heartbeat', (input) => {
      noteLocale(input)
      activePoller.heartbeat()
      show(viewIn(input))
      return { ok: true as const, mode: activePoller.mode(), seq: activeBridge.currentSeq }
    }),
    // This computer's whole process list (read only while asked), or a paired Mac's newest top
    // list with its age. Counts as a heartbeat: a panel is open.
    orca.panels.handle('fleet.processes', async (input) => {
      const id = idAsked(input)
      activePoller.heartbeat()
      activePoller.wantProcesses(id)
      if (id !== LOCAL_ID) return remoteAnswer(id, activePoller.stateOf(id), activePoller.processLineOf(id), deps.now())
      if (!processes) return unavailableAnswer(id, 'not-mac', 'full')
      if (processes.unavailable?.()) return unavailableAnswer(id, 'no-reader', 'full')
      const table = await processes.localTable(activePoller.watchedAs(LOCAL_ID).every)
      noteTable(table)
      activePoller.onLocalProcesses()
      return localAnswer(id, table, deps.now(), wall())
    }),
    // Asked for apart, when a panel shows the cores of one machine over time: for every machine and
    // in every snapshot it would be too much.
    orca.panels.handle('fleet.cores', (input) => {
      const id = idAsked(input)
      return { machineId: id, cores: activePoller.coresOf(id) }
    }),
    orca.panels.handle('fleet.gpus', (input) => {
      const id = idAsked(input)
      const use = activePoller.gpusOf(id)
      return { machineId: id, gpus: use && gpusWithin(use) }
    }),
    // Nor these, which are six hours: when a panel shows more than the half hour it always has.
    orca.panels.handle('fleet.minutes', (input) => {
      const id = idAsked(input)
      return { machineId: id, minutes: activePoller.minutesOf(id, ...minutesAsked(input)) }
    }),
    orca.panels.handle('fleet.coreMinutes', (input) => {
      const id = idAsked(input)
      return { machineId: id, minutes: activePoller.coreMinutesOf(id, ...minutesAsked(input)) }
    }),
    orca.panels.handle('fleet.gpuMinutes', (input) => {
      const id = idAsked(input)
      return { machineId: id, minutes: activePoller.gpuMinutesOf(id, ...minutesAsked(input)) }
    }),
    orca.panels.handle('fleet.traffic', (input) => {
      const id = idAsked(input)
      return { machineId: id, traffic: activePoller.trafficOf(id) }
    }),
    // Private, so in nothing else that a panel gets, and read each time. Those of a host over SSH are
    // asked of it; a paired one is not asked, and there are none.
    orca.panels.handle('fleet.addresses', async (input) => {
      const id = idAsked(input)
      const adapters = id === LOCAL_ID ? deps.adapters?.() : await ssh?.readers.get(id)?.adapters()
      return { machineId: id, adapters: adaptersToShow(adapters ?? [], activePoller.stateOf(id)?.system?.net?.iface) }
    }),
    orca.panels.handle('fleet.retry', (input) => {
      const id = idAsked(input)
      activePoller.heartbeat()
      return { ok: activePoller.retry(id) }
    }),
    orca.panels.handle('fleet.about', async () => {
      const asked = (orcaVersion ??= readOrcaVersion(runner.run).catch(() => null))
      const version = await asked
      if (version === null && orcaVersion === asked) orcaVersion = null
      return { orca: version }
    }),
    orca.panels.handle('fleet.ssh', () => ssh?.setup() ?? { chosen: [], aliases: [] }),
    // The one request that connects to something new: the panel sends it when its button is pressed.
    orca.panels.handle('fleet.testSsh', async (input) => {
      const { id, to } = sshAsked(input)
      activePoller.heartbeat()
      return ssh!.test(id, to, id === null || activePoller.stateOf(id)?.ssh?.only ? null : () => activePoller.sizeOf(id))
    }),
    orca.panels.handle('fleet.saveSsh', async (input) => {
      const { id, to } = sshAsked(input)
      const saved = await ssh!.save(id, to, input.anyway === true, typeof input.called === 'string' ? input.called : undefined, typeof input.windows === 'boolean' ? input.windows : undefined)
      if (saved === 'kept') return { ok: true }
      return saved === 'failed' ? { ok: false } : { ok: false, why: saved }
    }),
    orca.panels.handle('fleet.sshWindows', async (input) => {
      const id = idAsked(input)
      const on = record(input).on === true
      const isWsl = activePoller.stateOf(id)?.host.wsl === true
      return { ok: (!on || isWsl) && ((await ssh?.setWindows(id, on)) ?? false) }
    }),
    orca.panels.handle('fleet.joinSsh', async (input) => {
      const id = idAsked(input)
      const like = activePoller.stateOf(id)?.ssh?.like
      return like !== undefined && (await ssh?.join(id, like)) ? { ok: true, id: like } : { ok: false }
    }),
    orca.panels.handle('fleet.removeSsh', async (input) => {
      const id = idAsked(input)
      return { ok: (await ssh?.remove(id)) ?? false }
    }),
    // Of any host there is, on or off, and of one that Orca does not have any more: only what it is called changes.
    orca.panels.handle('fleet.rename', async (input) => {
      const id = idAsked(input)
      const { name } = record(input)
      if (typeof name !== 'string') throw Object.assign(new Error('needs { id, name }'), { code: 'invalid_params' })
      return { ok: (await ssh?.rename(id, name)) ?? false }
    })
  )

  let asked = 0
  let answered = 0
  const reloadSettings = async (): Promise<void> => {
    const own = (asked += 1)
    const next = await settingsNow()
    // What it says of before the last change can come after what it says of that.
    if (own < answered) return
    answered = own
    areSaid = next !== null
    if (!next) {
      syncPublishing()
      return logOnce('settings', 'Orca does not say the settings; they stay as they were, and nothing is published until it does')
    }
    if (next.cliPath !== settings.cliPath) {
      cli = deps.resolveCli(next.cliPath)
      noteCli()
      orcaVersion = null
    }
    const before = settings
    settings = next
    if (language.apply(next.language)) languageChanged()
    activePoller.updateSettings(next)
    syncPublishing()
    // Somebody is looking at what comes of it.
    if (JSON.stringify(next.bar) !== JSON.stringify(before.bar)) {
      lastStatus = null
      void pushStatus()
    }
  }
  disposables.push(orca.settings.onDidChange(() => void reloadSettings()))
  // "Show FleetStats", run by the status bar item. Orca stops a worker that registers a command
  // its manifest does not declare, so it is registered only when declared.
  if (deps.declaredCommands?.includes(SHOW_COMMAND_ID)) {
    disposables.push(
      orca.commands.register(SHOW_COMMAND_ID, async () => {
        await openOwnPanel(runner.run, PLUGIN_ID, deps.workerFile ?? null)
      })
    )
  }
  // "FleetStats: Send a test alert": so a person can check that this computer shows them.
  if (deps.declaredCommands?.includes(TEST_ALERT_COMMAND_ID)) {
    disposables.push(
      orca.commands.register(TEST_ALERT_COMMAND_ID, async () => {
        await showAlert(alerts.testNotice())
      })
    )
  }


  // The beacon has its own timer so a slow or hung CLI call never delays it.
  let seq = 0
  let stopped = false
  let preparing = false
  /** A beacon is due: the next reading that ends carries it, whichever it was taken for. */
  let due = false
  let sampledAt = Number.NEGATIVE_INFINITY
  let lastSample: LocalSample | null = null
  /** The sample that the last beacon had. */
  let told: LocalSample | null = null
  /** The last day that a beacon said what was moved on. */
  let toldDay: number | null = null
  /** The disk each time that it has been read since the last beacon. */
  let disks: MeasuredDisk[] = []
  /** With no beacon due it is for the panel only: a reading between two beacons, at the pace that a
   *  panel showing this computer asks for. A beacon due within SAMPLE_MIN_GAP_MS of such a reading
   *  carries it: CPU measured over a few milliseconds is no reading. */
  const takeSample = (): void => {
    if (stopped) return
    const beacon = due
    due = false
    const reuse = lastSample !== null && deps.now() - sampledAt < SAMPLE_MIN_GAP_MS && deps.now() >= sampledAt
    const sample = reuse ? lastSample! : deps.sampler.sample()
    if (!reuse) {
      if (sample.diskOverMs && sample.system?.disk) disks.push({ disk: sample.system.disk, ms: sample.diskOverMs })
      lastSample = sample
      sampledAt = deps.now()
      traffic.see(LOCAL_ID, sample)
    }
    syncPublishing()
    if (isPublishing() && beacon) {
      seq += 1
      const saysAll = seq % TOLD_EVERY === 0
      // A new day is told at once: until then, whoever reads this takes the one before for today.
      const totals = saysAll || traffic.today() !== toldDay ? traffic.of(LOCAL_ID) : null
      if (totals) toldDay = totals.today
      const line = encodeBeacon(sinceLast(sample, disks), {
        run: runId,
        seq,
        intervalMs: BEACON_INTERVAL_MS,
        processes: processes?.unavailable?.() ? 'unavailable' : publishingProcesses(),
        version: deps.version ?? null,
        told: saysAll ? null : told,
        traffic: totals
      })
      told = sample
      if (line) orca.log(line)
    }
    if (beacon) disks = []
    activePoller.onLocalSample()
  }
  const sampleNow = (beacon = true): void | Promise<void> => {
    if (beacon) due = true
    const prepare = deps.sampler.prepare
    if (!prepare) {
      takeSample()
      return
    }
    // One sample per read. A read still running (each command has a 2 s timeout) takes this
    // tick's sample when it ends; one that somehow never ends is not waited for past
    // PREPARE_WAIT_MS, so the beacon never stops.
    if (preparing) return
    preparing = true
    return new Promise<void>((resolve) => {
      let done = false
      const finish = (): void => {
        if (done) return
        done = true
        preparing = false
        deps.clearTimeout(timer)
        takeSample()
        resolve()
      }
      const timer = deps.setTimeout(finish, PREPARE_WAIT_MS)
      prepare.call(deps.sampler, activePoller.watchedAs(LOCAL_ID)).then(finish, finish)
    })
  }
  const sampleTimer = deps.setInterval(() => {
    if (!areSaid) void reloadSettings()
    void sampleNow()
  }, BEACON_INTERVAL_MS)
  const processTimer = deps.setInterval(() => void publishProcesses(), PROCESS_INTERVAL_MS)
  const saveTimer = deps.setInterval(() => {
    deps.followZone?.()
    void traffic.save()
    void diskAlerts.save()
  }, SAVE_MS)
  syncPublishing()
  const tickTimer = deps.setInterval(() => activePoller.tick(), TICK_MS)
  // While a panel says how often it wants what it shows read, reads are started on a finer beat
  // than TICK_MS, and this computer is also read between its beacons when that is asked for.
  let viewTimer: unknown = null
  const show = (view: Showing | null): void => {
    activePoller.setView(view)
    if (activePoller.paced()) viewTimer ??= deps.setInterval(onView, VIEW_TICK_MS)
  }
  const onView = (): void => {
    const every = activePoller.viewIntervalOf(LOCAL_ID)
    if (every !== null && every < BEACON_INTERVAL_MS && deps.now() - sampledAt >= every - VIEW_TICK_MS / 2) void sampleNow(false)
    activePoller.tick()
    if (activePoller.paced()) return
    deps.clearInterval(viewTimer)
    viewTimer = null
  }
  activePoller.tick()
  // The item is there from Orca's start, as the manifest has it.
  if (!settings.bar.on || !settings.bar.hosts.length) void pushStatus()
  else scheduleStatus()

  return {
    poller: activePoller,
    bridge: activeBridge,
    settings: () => settings,
    statusBar: () => lastStatus,
    headless,
    idleWhenSlow,
    sampleNow,
    alerts,
    stop: async () => {
      stopped = true
      deps.clearInterval(sampleTimer)
      deps.clearInterval(processTimer)
      deps.clearInterval(saveTimer)
      deps.clearInterval(tickTimer)
      deps.clearInterval(viewTimer)
      processStopped = true
      processes?.stop()
      deps.dispose?.()
      if (statusTimer !== null) deps.clearTimeout(statusTimer)
      activeBridge.dispose()
      ssh?.stop()
      activePoller.stop()
      runner.stop()
      for (const d of disposables) d.dispose()
      await Promise.all([traffic.save(), diskAlerts.save()])
    }
  }
}
