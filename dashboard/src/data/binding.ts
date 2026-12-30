// The panel's end of the line to the worker: it keeps the fleet as the worker last gave it, and
// hands it on after every change. No drawing and no DOM.
//
// What it asks and what it hears (src/protocol.ts):
//   request('fleet.snapshot')   the whole fleet with its history; counts as a heartbeat
//   request('fleet.heartbeat')  keeps the worker reading fast while the panel is visible
//   request('fleet.retry')      reads one machine now
//   request('fleet.rename')     calls one machine something else here
//   request('fleet.processes')  one machine's processes
//   request('fleet.cores')      what each core of one machine has done (src/core-history.ts)
//   request('fleet.gpus')       the same of each of its GPUs but the first
//   request('fleet.minutes')    what one machine did before the half hour of its history (data/past.ts)
//   request('fleet.coreMinutes') the same of its cores
//   request('fleet.gpuMinutes') and of those GPUs
//   request('fleet.traffic')    how much one machine has received and sent each day (src/daily-traffic.ts)
//   request('fleet.addresses')  the local addresses one machine has now (src/addresses.ts)
//   request('fleet.about')      which version of Orca this is (orcaVersion)
//   on('fleet.update')          every machine's state, and its last readings
import { EXTRA_HISTORY_KEYS } from '../../../src/history.ts'
import type { Adapter, CliInfo, DayTotals, FleetSnapshot, FleetThresholds, FleetUpdate, GpuMinutes, GpusUse, HistoryColumns, MachineState, MachineView, Minutes, PackedCoreMinutes, PackedCores, Showing } from '../../../src/model.ts'
import type { ProcessAnswer } from '../model/processes.ts'
import type { Asked } from './past.ts'
import { say } from '../text/index.ts'

const HEARTBEAT_MS = 5_000
const REQUEST_TIMEOUT_MS = 10_000
/** Older history rewritten (a back-fill) re-fetches the fleet at most this often. */
const REWRITE_REFRESH_MS = 15_000

export type FleetReadyView = {
  ready: true
  error: string | null
  cli: CliInfo | null
  thresholds: FleetThresholds
  /** Temperatures in °F, which is the person's setting. */
  fahrenheit: boolean
  /** Machines the worker left out to fit what Orca lets an answer weigh. */
  omitted: number
  /** The worker run its history is of, and how many times older history has been rewritten: when
   *  either changes, what was asked for apart (`cores`) is to be asked for again. */
  run: string | null
  historyRev: number | null
  /** The worker's clock minus this frame's, from the newest answer or post. */
  clockOffsetMs: number
  machines: MachineView[]
}
export type FleetView = { ready: false; error: string | null; machines: [] } | FleetReadyView

export type FleetBinding = {
  /** Settles once the first snapshot has arrived or failed. */
  ready: Promise<void>
  current(): FleetView
  /** "Try again now": true when the worker took the request. */
  retry(id: string): Promise<boolean>
  /** Calls a machine something else here, or with an empty `name` by its own; false when that was not kept. It is so
   *  at once, without waiting for the worker to say it with a reading. */
  rename(id: string, name: string): Promise<boolean>
  /** Changes the machines there are by something that the worker has done, for it to be so before the worker says it. */
  amend(change: Amend): void
  /** Null when it cannot be told, as with a worker of an earlier version. */
  orcaVersion(): Promise<string | null>
  /** Asks for one machine's processes now and every `intervalMs` while the panel is visible, and as soon as
   *  another machine has its first list from after that; returns what stops it. */
  watchProcesses(id: string, intervalMs: number, listener: (answer: ProcessAnswer) => void): () => void
  /** The same with what it has moved each day; null where that is not known. */
  watchTraffic(id: string, intervalMs: number, listener: (traffic: DayTotals | null) => void): () => void
  /** The same with its local addresses; none where they are not known. */
  watchAdapters(id: string, intervalMs: number, listener: (adapters: Adapter[]) => void): () => void
  /** The same with what `ask` asks. `isWanted`: when, if it is not only while the panel is visible. */
  watch<T>(ask: () => Promise<T>, intervalMs: number, listener: (answer: T) => void, isWanted?: () => boolean): () => void
  /** What each core of one machine has done in the last half hour; null where it is not kept. */
  cores(id: string): Promise<PackedCores | null>
  /** How busy each of its GPUs but the first has been in the same time; null where there is none. */
  gpus(id: string): Promise<GpusUse | null>
  /** Each minute of one machine that is over, of its cores and of those GPUs: what is asked for, or null with none, as with a
   *  worker from before it kept them. They fail when nothing answers. */
  minutes(id: string, asked: Asked): Promise<Minutes | null>
  coreMinutes(id: string, asked: Asked): Promise<PackedCoreMinutes | null>
  gpuMinutes(id: string, asked: Asked): Promise<GpuMinutes | null>
  /** Calls `listener` at once with the current view, then after every change. */
  subscribe(listener: (view: FleetView) => void): () => void
  /** Tells the worker what is on screen now, without waiting for the next heartbeat. */
  heartbeat(): void
  dispose(): void
}

export type FleetBindingOptions = {
  isVisible: () => boolean
  onVisibilityChange: (handler: () => void) => () => void
  /** What the panel is showing, told to the worker with each heartbeat (FleetPoller.setView). */
  view?: () => Showing
  /** Orca's language, which only a panel can read (src/language.ts). */
  locale?: () => string | null | undefined
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  /** This frame's clock. */
  now?: () => number
}

export type FleetOrca = {
  plugin: {
    request(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<any>
    on(event: string, handler: (payload: any) => void): { dispose(): void }
  }
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const emptyColumns = (): HistoryColumns => ({ t: [], cpu: [], mem: [] })
/** The columns a machine has only when some reading of it had them. */
const OPTIONAL_KEYS = ['ram', 'ce', ...EXTRA_HISTORY_KEYS] as const

/** Merges `extra` history columns into `base` (which is in order) by time (same time: extra wins),
 *  oldest first, keeping only points within `windowMs` of the newest. An optional column is kept
 *  when either side has it, and left out when neither does. */
export function mergeColumns(base: HistoryColumns | null, extra: HistoryColumns | null | undefined, windowMs: number): HistoryColumns {
  const sides = [base, extra].filter((cols) => cols != null)
  const keys = ['cpu', 'mem', ...OPTIONAL_KEYS.filter((key) => sides.some((cols) => cols[key]))] as const
  // A post repeats the last seconds and adds to them. The rest of the half hour is copied as it is:
  // going over it point by point, for every machine and every reading, was most of the panel's work.
  const times = base?.t ?? []
  const start = extra ? Math.min(...extra.t) : Number.POSITIVE_INFINITY
  let cut = times.length
  while (cut > 0 && times[cut - 1]! >= start) cut -= 1
  const byTime = new Map<number, (number | null)[]>()
  for (const cols of sides) {
    for (let i = cols === base ? cut : 0; i < cols.t.length; i += 1) byTime.set(cols.t[i]!, keys.map((key) => cols[key]?.[i] ?? null))
  }
  const tail = [...byTime.keys()].sort((a, b) => a - b)
  const oldest = (tail.at(-1) ?? times[cut - 1] ?? 0) - windowMs
  let from = 0
  while (from < cut && times[from]! < oldest) from += 1
  const kept = tail.filter((t) => t >= oldest)
  const merged: HistoryColumns = { ...emptyColumns(), t: times.slice(from, cut).concat(kept) }
  keys.forEach((key, k) => {
    const head: (number | null)[] = base?.[key]?.slice(from, cut) ?? new Array<null>(cut - from).fill(null)
    // `ce` holds only ones and nulls, which is all it was given.
    merged[key] = head.concat(kept.map((t) => byTime.get(t)![k]!)) as never
  })
  return merged
}

/**
 * A machine's state as the panel keeps it. One the worker sent lean (without its cores, to fit
 * what Orca lets a post weigh) keeps the ones this panel already holds for it, while its CPU is
 * read the same way. Any other state is taken as it is.
 */
export function keepDetail<S extends MachineState>(state: S, previous: MachineState | undefined): S {
  if (!state.lean || !previous || !state.online || !previous.online) return state
  if (state.tier !== previous.tier || state.cpu.source !== previous.cpu.source || state.cpu.perCore) return state
  return { ...state, cpu: { ...state.cpu, perCore: previous.cpu.perCore, groups: previous.cpu.groups } }
}

export type Amend = (machines: readonly MachineView[]) => MachineView[]
/** The machines with another name for one of them, as `rename` takes it. */
export const renamed = (machines: readonly MachineView[], id: string, name: string): MachineView[] => machines.map((machine) => (machine.id === id ? { ...machine, called: name || undefined } : machine))

/** The machines once the Windows of the WSL `id` is asked for, or taken out. Of one that has just been asked for there is
 *  nothing yet, nor which it is. */
export const withWindows = (machines: readonly MachineView[], id: string, on: boolean): MachineView[] =>
  machines.filter(({ ssh }) => on || ssh?.wsl !== id).map((machine) => {
    if (machine.id !== id || !machine.ssh) return machine
    const { windows = '', ...ssh } = machine.ssh
    return { ...machine, ssh: on ? { ...ssh, windows } : ssh }
  })

/** The machines once a WSL of this Windows is taken out. One that is in the fleet in another way too goes on there. */
export const withoutWsl = (machines: readonly MachineView[], distro: string): MachineView[] =>
  machines.filter(({ wsl }) => !(wsl?.only && wsl.distro === distro)).map((machine) => {
    if (machine.wsl?.distro !== distro) return machine
    const { wsl: _, ...rest } = machine
    return rest
  })

/** What the panel keeps between a snapshot and the posts after it. */
type Kept = {
  seq: number
  generatedAt: number
  historyWindowMs: number
  cli: CliInfo | null
  thresholds: FleetThresholds
  fahrenheit: boolean
  historyRev: number | null
  run: string | null
  omitted: number
  machines: Map<string, MachineView>
}

export function createFleetBinding(orca: FleetOrca, options: FleetBindingOptions): FleetBinding {
  const { plugin } = orca
  const { isVisible, onVisibilityChange, now = Date.now } = options
  const startTimer = options.setInterval ?? ((fn: () => void, ms: number): unknown => setInterval(fn, ms))
  const stopTimer = options.clearInterval ?? ((handle: unknown): void => clearInterval(handle as number))
  const ask = (name: string, input?: unknown): Promise<any> => plugin.request(name, input, { timeoutMs: REQUEST_TIMEOUT_MS })

  /** What the worker is told with a snapshot or a heartbeat: Orca's language and what is on screen. */
  function told(): Record<string, unknown> | undefined {
    const locale = options.locale?.()
    const view = options.view?.()
    return locale || view ? { ...(locale ? { locale } : {}), ...(view ? { view } : {}) } : undefined
  }

  const listeners = new Set<(view: FleetView) => void>()
  let kept: Kept | null = null
  let error: string | null = null
  let fetching: Promise<void> | null = null
  /** The posts that came while a snapshot was on its way. */
  let buffered: FleetUpdate[] = []
  let wasVisible = isVisible()
  let disposed = false
  /** When older history being rewritten last made this panel re-fetch. */
  let rewriteRefreshAt = Number.NEGATIVE_INFINITY
  /** The worker keeps a steady clock of its own (src/worker.ts), which its readings are dated by. */
  let clockOffsetMs = 0
  function noteClock(generatedAt: unknown): void {
    if (finite(generatedAt)) clockOffsetMs = generatedAt - now()
  }

  function view(): FleetView {
    if (!kept) return { ready: false, error, machines: [] }
    const { cli, thresholds, fahrenheit, omitted, run, historyRev, machines } = kept
    return { ready: true, error, cli, thresholds, fahrenheit, omitted, run, historyRev, clockOffsetMs, machines: [...machines.values()] }
  }

  function emit(): void {
    const current = view()
    for (const listener of listeners) {
      try {
        listener(current)
      } catch (err) {
        console.error('the panel could not take a view', err)
      }
    }
  }

  function fromSnapshot(snapshot: FleetSnapshot, previous: Kept | null): Kept {
    const { seq, generatedAt, historyWindowMs, cli, thresholds, fahrenheit, historyRev, run, omitted = 0 } = snapshot
    const machines = new Map(snapshot.machines.map((machine) => [machine.id, { ...keepDetail(machine, previous?.machines.get(machine.id)), history: machine.history ?? emptyColumns() }]))
    return { seq, generatedAt, historyWindowMs, cli, thresholds, fahrenheit, historyRev, run, omitted, machines }
  }

  function apply(update: FleetUpdate, to: Kept): void {
    const machines = new Map<string, MachineView>()
    for (const state of update.machines) {
      const previous = to.machines.get(state.id)
      const history = mergeColumns(previous?.history ?? emptyColumns(), update.appended[state.id], to.historyWindowMs)
      machines.set(state.id, { ...keepDetail(state, previous), history })
    }
    const { seq, generatedAt, cli, thresholds, fahrenheit } = update
    kept = { ...to, seq, generatedAt, cli, thresholds, fahrenheit, machines }
  }

  function onUpdate(update: FleetUpdate): void {
    if (disposed || update?.v !== 1) return
    noteClock(update.generatedAt)
    if (fetching) buffered.push(update)
    if (update.resync) {
      void refresh()
      return
    }
    if (!kept) return
    // A restarted worker counts from 1 again and has its own history: start over from a snapshot.
    if (update.run !== kept.run) {
      void refresh()
      return
    }
    if (update.seq <= kept.seq) return
    // Missed posts only lose points when the gap is longer than what each post repeats.
    const missed = update.seq > kept.seq + 1 && update.generatedAt - kept.generatedAt > update.recentMs
    // Older history was rewritten (a machine's earlier beacons were read); posts only repeat recent
    // points, so fetch the whole history again.
    const rewritten = update.historyRev !== kept.historyRev
    apply(update, kept)
    emit()
    if (missed) void refresh()
    else if (rewritten && now() - rewriteRefreshAt >= REWRITE_REFRESH_MS) {
      // A long round of reads can back-fill a little with nearly every read; one re-fetch per
      // REWRITE_REFRESH_MS catches all of it without fetching the whole fleet every second.
      rewriteRefreshAt = now()
      void refresh()
    }
  }

  /**
   * Fetches the whole fleet again. Only a visible panel does: every snapshot request counts as a
   * heartbeat and keeps the worker reading fast, so a hidden panel that re-fetched on each resync
   * would keep it fast for ever. A hidden panel fetches as it comes back into view.
   */
  function refresh(): Promise<void> {
    if (disposed) return Promise.resolve()
    if (!isVisible()) return fetching ?? Promise.resolve()
    if (fetching) return fetching
    buffered = []
    fetching = ask('fleet.snapshot', told())
      .then((snapshot: FleetSnapshot) => {
        noteClock(snapshot.generatedAt)
        kept = fromSnapshot(snapshot, kept)
        error = null
        for (const update of buffered) {
          const sameHistory = update.run === kept.run && update.historyRev === kept.historyRev
          if (update.seq > kept.seq && !update.resync && sameHistory) apply(update, kept)
        }
      })
      .catch((err: unknown) => {
        error = why(err)
      })
      .finally(() => {
        fetching = null
        buffered = []
        if (!disposed) emit()
      })
    return fetching
  }

  function heartbeat(): void {
    if (disposed || !isVisible()) return
    // No snapshot yet (the first one failed): keep asking, which starts the worker.
    if (!kept) {
      void refresh()
      return
    }
    ask('fleet.heartbeat', told())
      .then((answer) => {
        // Posts can be dropped; a worker well ahead of us means a re-fetch.
        if (kept && finite(answer?.seq) && answer.seq > kept.seq + 2) void refresh()
      })
      .catch(() => {})
  }

  const subscription = plugin.on('fleet.update', onUpdate)
  const timer = startTimer(heartbeat, HEARTBEAT_MS)
  const stopWatchingVisibility = onVisibilityChange(() => {
    const visible = isVisible()
    // Coming back: the worker has slowed down and stopped posting, and anything a hidden panel
    // was told to re-fetch is still to do.
    if (visible && !wasVisible) void refresh()
    wasVisible = visible
  })

  function processes(id: string): Promise<ProcessAnswer> {
    return ask('fleet.processes', { id }).catch((err: unknown) => ({ state: 'error', error: why(err), machineId: id }))
  }

  /** Asks for something now and every so often. Never two at once, and not while hidden: it asks again as
   *  the panel comes back. Returns what stops it. */
  function again<T>(ask: () => Promise<T>, intervalMs: number, listener: (answer: T) => void, { isDue = () => false, isWanted = isVisible }: { isDue?: () => boolean; isWanted?: (() => boolean) | undefined } = {}): () => void {
    let stopped = false
    let inFlight = false
    function next(): void {
      if (stopped || disposed || inFlight || !isWanted()) return
      inFlight = true
      void ask().then((answer) => {
        inFlight = false
        if (!stopped && !disposed) listener(answer)
      })
    }
    const handle = startTimer(next, intervalMs)
    const stopWatching = onVisibilityChange(next)
    const onReading = (): void => void (isDue() && next())
    listeners.add(onReading)
    next()
    return () => {
      stopped = true
      listeners.delete(onReading)
      stopTimer(handle)
      stopWatching()
    }
  }

  function amend(change: Amend): void {
    if (!kept) return
    kept = { ...kept, machines: new Map(change([...kept.machines.values()]).map((machine) => [machine.id, machine])) }
    emit()
  }

  return {
    ready: refresh(),
    current: view,
    heartbeat,
    retry: (id) =>
      ask('fleet.retry', { id })
        .then((answer) => Boolean(answer?.ok))
        .catch(() => false),
    async rename(id, name) {
      const answer = await ask('fleet.rename', { id, name }).catch(() => null)
      if (answer?.ok !== true) return false
      amend((machines) => renamed(machines, id, name))
      return true
    },
    amend,
    orcaVersion: () => ask('fleet.about').then((answer) => answer?.orca ?? null, () => null),
    // A worker from before it kept them does not know the question.
    cores: (id) => ask('fleet.cores', { id }).then((answer) => answer?.cores ?? null, () => null),
    gpus: (id) => ask('fleet.gpus', { id }).then((answer) => answer?.gpus ?? null, () => null),
    minutes: (id, asked) => ask('fleet.minutes', { id, ...asked }).then((answer) => answer?.minutes ?? null, noneIfUnknown),
    coreMinutes: (id, asked) => ask('fleet.coreMinutes', { id, ...asked }).then((answer) => answer?.minutes ?? null, noneIfUnknown),
    gpuMinutes: (id, asked) => ask('fleet.gpuMinutes', { id, ...asked }).then((answer) => answer?.minutes ?? null, noneIfUnknown),
    watchProcesses(id, intervalMs, listener) {
      const since = now() + clockOffsetMs
      /** When the last list that came was taken, on the worker's clock. */
      let last = Number.NEGATIVE_INFINITY
      const isDue = (): boolean => {
        const { kind, processes: has } = kept?.machines.get(id) ?? {}
        return kind === 'remote' && last < since && (has?.takenAt ?? Number.NEGATIVE_INFINITY) > last
      }
      return again(() => processes(id), intervalMs, (answer) => {
        if (answer.state === 'ok') last = answer.takenAt ?? now() + clockOffsetMs
        listener(answer)
      }, { isDue })
    },
    // What was known is not left there when this time there is no answer: it may not be so any more.
    watchAdapters: (id, intervalMs, listener) =>
      again(
        () =>
          ask('fleet.addresses', { id })
            .then((answer) => answer?.adapters ?? [])
            .catch(() => []),
        intervalMs,
        listener
      ),
    // With no answer nobody knows how much it is by now, nor which day it is there.
    watchTraffic: (id, intervalMs, listener) =>
      again(
        () =>
          ask('fleet.traffic', { id })
            .then((answer) => answer?.traffic ?? null)
            .catch(() => null),
        intervalMs,
        listener
      ),
    watch: (ask, intervalMs, listener, isWanted) => again(ask, intervalMs, listener, { isWanted }),
    subscribe(listener) {
      listeners.add(listener)
      listener(view())
      return () => listeners.delete(listener)
    },
    dispose() {
      disposed = true
      stopTimer(timer)
      stopWatchingVisibility()
      subscription.dispose()
      listeners.clear()
    }
  }
}

/** A worker of an earlier version does not know the question, and so there is nothing to wait for. */
function noneIfUnknown(err: unknown): null {
  if ((err as { code?: string } | null)?.code === 'unknown_method') return null
  throw err
}

/** What went wrong with a request, in a word: Orca gives its errors a code. */
function why(err: unknown): string {
  const { code, message } = (err ?? {}) as { code?: string; message?: string }
  return code || message || say('fleet.requestFailed')
}
