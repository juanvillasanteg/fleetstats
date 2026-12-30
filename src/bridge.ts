// Worker side of the panel bridge: answers `fleet.snapshot` and posts `fleet.update`.
//
// Orca's limits (docs/reference/plugin-authoring.md, "Panels, workers and data"): a request
// answer up to 1 MiB, a post up to 256 KiB and 200 posts per 10 s per plugin. Orca sizes them as
// a structured clone, not as JSON (`estimateCloneBytes` below follows the same counting), and
// refuses one with more than 10,000 objects in it. History travels as columns of numbers, not as
// one object per point, to stay far below that. Posts are
// coalesced to one a second, or as often as the panel wants (`postAt`), and only sent while one is heartbeating.
// Each post repeats the last `recentWindowMs` of history, so a panel merges points by time and a
// missed post costs nothing; a gap in `seq` longer than that window means it should re-fetch.
//
// Everything that leaves goes through `plainJson` (src/bounds.ts) first, machine by machine, so
// only plain data can reach a panel whatever a remote sent. The snapshot then always fits its
// cap: first by thinning history, then by dropping it, then by leaving out each machine's bulky
// detail, and last by leaving out machines (counted in `omitted`). What there is of before that half
// hour is asked for apart (`fleet.minutes`), one machine at a time.
import { clipText, plainJson } from './bounds.ts'
import { t } from './i18n.ts'
import { DEFAULT_HEALTH } from './limits.ts'
import { coreColumns, downsample, oneIn, only, toColumns, HISTORY_WINDOW_MS } from './history.ts'
import type {
  CliInfo,
  FleetMode,
  FleetSnapshot,
  FleetThresholds,
  FleetUpdate,
  GpusUse,
  HistoryColumns,
  MachineState,
  MachineView
} from './model.ts'
import type { MachineEntry } from './poller.ts'

export const SNAPSHOT_MAX_BYTES = 960 * 1024
export const POST_MAX_BYTES = 240 * 1024
const MAX_OBJECTS = 9_000
/** How many readings of the half hour are sent of each machine, at the most: all, if they fit; and if
 *  not, one in so many of the ones that have more than this. That leaves one every 4 to 8 s of a machine
 *  that is read faster than every 4; and then, every 8 to 16 of one that is faster than every 8. A graph
 *  has no use for many more. */
const MOST_READINGS = [Number.POSITIVE_INFINITY, 450, 225]
const EMPTY_HISTORY: HistoryColumns = { t: [], cpu: [], mem: [] }

/** What there is of the GPUs of a machine but the first: every reading, if that fits in an answer, and if not, one in so
 *  many. */
export function gpusWithin(use: GpusUse, max = SNAPSHOT_MAX_BYTES): GpusUse {
  let within = use
  for (let step = 2; estimateCloneBytes(within) > max && step <= use.t.length; step += 1) {
    const isKept = oneIn(step, use.t.length)
    within = { ...only({ t: use.t }, isKept), gpus: use.gpus.map(({ id, ...columns }) => ({ id, ...only(columns, isKept) })) }
  }
  return within
}

/** One machine's state as plain data. Something that is not (a function where a string should
 *  be, say) cannot survive the copy, and a state that lost its identity becomes a stub. */
export function plainMachine(state: MachineState): MachineState {
  const copy = plainJson(state) as unknown as MachineState | undefined
  if (copy && typeof copy === 'object' && typeof copy.id === 'string' && typeof copy.name === 'string') return copy
  return stubMachine(state)
}

/** The least a panel needs to list a machine: who it is, and that its readings did not come. */
function stubMachine(state: Pick<MachineState, 'id' | 'name' | 'called' | 'kind'>): MachineState {
  const id = typeof state.id === 'string' ? clipText(state.id, 128) : 'unknown'
  return {
    id,
    name: typeof state.name === 'string' ? clipText(state.name, 128) : id,
    ...(typeof state.called === 'string' && { called: clipText(state.called, 128) }),
    kind: state.kind === 'local' ? 'local' : 'remote',
    tier: 'basic',
    status: 'offline',
    online: false,
    lastSeenAt: null,
    latencyMs: null,
    error: t('cli.notSent'),
    host: { hostname: null, platform: null, arch: null, cpuModel: null, cores: null, uptimeSec: null },
    cpu: { percent: null, source: null, perCore: null, groups: null },
    memory: null,
    load: null,
    health: { level: 'unknown', reasons: [], cpu: null, memory: null },
    beacon: { state: 'absent', ageMs: null, seq: null, pluginKey: null, remotePlugin: 'unknown' },
    updatedAt: 0
  }
}

/** A machine without its bulky detail: no per-core values, a short error. Its health reasons stay
 *  (a few short lines the worker writes itself). It is marked `lean`, so a panel
 *  keeps the detail it already holds for it instead of dropping it. */
function leanMachine<T extends MachineState>(state: T): T {
  return {
    ...state,
    error: state.error === null ? null : clipText(state.error, 120),
    cpu: { ...state.cpu, perCore: null, groups: null },
    lean: true
  }
}

/**
 * Leaves the detail out of the bulkiest machines first, one at a time, until `size` (the clone
 * size of everything they travel in) is within `cap`, so a few huge machines (or a hostile one)
 * cost the others nothing. Sizes add up element by element as `estimateCloneBytes` counts them.
 */
function shedDetail<T extends MachineState>(machines: readonly T[], size: number, cap: number): { machines: T[]; leaned: boolean } {
  const out = [...machines]
  const order = machines
    .map((machine, i) => ({ i, saving: estimateCloneBytes(machine) - estimateCloneBytes(leanMachine(machine)) }))
    .sort((a, b) => b.saving - a.saving)
  let leaned = false
  for (const { i, saving } of order) {
    if (size <= cap) break
    out[i] = leanMachine(machines[i]!)
    size -= saving
    leaned = true
  }
  return { machines: out, leaned }
}

const encoder = new TextEncoder()

/**
 * Size of a JSON-like value as Orca counts a structured clone: strings by UTF-8 bytes, numbers 8,
 * booleans and null 1, arrays 8 plus 4 per element, objects 4 plus the key's bytes per property.
 * Returns Infinity past `MAX_OBJECTS` objects or 100 levels deep, which Orca also refuses.
 */
export function estimateCloneBytes(value: unknown): number {
  let objects = 0
  const walk = (v: unknown, depth: number): number => {
    if (v === null || v === undefined || typeof v === 'boolean') return 1
    if (typeof v === 'number') return 8
    if (typeof v === 'string') return encoder.encode(v).length
    if (typeof v !== 'object') return Number.POSITIVE_INFINITY
    objects += 1
    if (objects > MAX_OBJECTS || depth > 100) return Number.POSITIVE_INFINITY
    if (Array.isArray(v)) {
      let total = 8
      for (const item of v) total += 4 + walk(item, depth + 1)
      return total
    }
    let total = 0
    for (const [key, item] of Object.entries(v as Record<string, unknown>)) {
      total += 4 + encoder.encode(key).length + walk(item, depth + 1)
    }
    return total
  }
  return walk(value, 0)
}

export type BridgeSource = {
  entries(): MachineEntry[]
  mode(): FleetMode
  intervalMs(): number
  /** See FleetPoller.historyRevision; 0 when the source never rewrites older history. */
  historyRevision?(): number
  /** See FleetPoller.postAt: when a post may go, after one at `last`; a second later when absent. */
  postAt?(last: number): number
}

export type BridgeDeps = {
  source: BridgeSource
  post: (payload: FleetUpdate) => void
  now: () => number
  cli: () => CliInfo
  /** The person's CPU and memory thresholds, and RAM in use's; the defaults when not given. */
  thresholds?: () => FleetThresholds
  /** Whether the person reads temperatures in °F; °C when not given. */
  fahrenheit?: () => boolean
  /** This worker run's id, so a panel can tell a restart (seq starting over) from old posts. */
  run?: string
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
  snapshotMaxBytes?: number
  postMaxBytes?: number
  recentWindowMs?: number
}

export class PanelBridge {
  private readonly deps: BridgeDeps
  private seq = 0
  private lastPostAt = Number.NEGATIVE_INFINITY
  private timer: unknown = null
  /** When that is for. */
  private timerAt = 0

  constructor(deps: BridgeDeps) {
    this.deps = deps
  }

  get currentSeq(): number {
    return this.seq
  }

  snapshot(): FleetSnapshot {
    const entries = this.deps.source.entries()
    const machines = entries.map((entry) => ({
      state: plainMachine(entry.state),
      history: plainJson(toColumns(entry.history.all())) as HistoryColumns
    }))
    const header = {
      v: 1 as const,
      seq: this.seq,
      generatedAt: this.deps.now(),
      mode: this.deps.source.mode(),
      intervalMs: this.deps.source.intervalMs(),
      historyWindowMs: HISTORY_WINDOW_MS,
      cli: plainJson(this.deps.cli()) as unknown as CliInfo,
      thresholds: plainJson(this.thresholds()) as unknown as FleetThresholds,
      fahrenheit: this.deps.fahrenheit?.() === true,
      historyRev: this.deps.source.historyRevision?.() ?? 0,
      run: this.deps.run ?? ''
    }
    const max = this.deps.snapshotMaxBytes ?? SNAPSHOT_MAX_BYTES
    const fits = (snapshot: FleetSnapshot): boolean => estimateCloneBytes(snapshot) <= max
    const build = (views: MachineView[], omitted = 0, lean = false): FleetSnapshot => ({
      ...header,
      machines: views,
      ...(omitted > 0 ? { omitted } : {}),
      ...(lean ? { lean: true as const } : {})
    })
    const thinned = (most: number): FleetSnapshot => build(machines.map((m) => ({ ...m.state, history: downsample(m.history, Math.ceil(m.history.t.length / most)) })))
    // 1. Everything, if it fits; else fewer readings of the machines that have the most; else without the
    //    optional history columns (all but the CPU and the memory), and with half the readings each time
    //    until it fits.
    for (const most of MOST_READINGS) {
      const snapshot = thinned(most)
      if (fits(snapshot)) return snapshot
    }
    for (const m of machines) m.history = coreColumns(m.history)
    for (let most = Math.max(...machines.map((m) => m.history.t.length)); most >= 1; most = Math.floor(most / 2)) {
      const snapshot = thinned(most)
      if (fits(snapshot)) return snapshot
    }
    // 2. No history, then no bulky detail, from the bulkiest machines first.
    const bareViews = machines.map((m) => ({ ...m.state, history: EMPTY_HISTORY }))
    const bare = build(bareViews)
    if (fits(bare)) return bare
    const shed = shedDetail(bareViews, estimateCloneBytes(bare), max)
    const shedSnapshot = build(shed.machines, 0, shed.leaned)
    if (fits(shedSnapshot)) return shedSnapshot
    const lean = machines.map((m) => ({ ...leanMachine(m.state), history: EMPTY_HISTORY }))
    // 3. As many machines as fit, this computer first; then stubs; never over the cap.
    const kept: MachineView[] = []
    for (const view of lean) {
      if (fits(build([...kept, view], lean.length - kept.length - 1, true))) kept.push(view)
      else if (fits(build([...kept, { ...stubMachine(view), history: EMPTY_HISTORY }], lean.length - kept.length - 1, true)))
        kept.push({ ...stubMachine(view), history: EMPTY_HISTORY })
    }
    const last = build(kept, lean.length - kept.length, true)
    return fits(last) ? last : build([], lean.length, true)
  }

  /** Something changed: post it as soon as `postAt` says, while a panel is open. */
  notify(): void {
    if (this.deps.source.mode() !== 'fast') return
    const now = this.deps.now()
    const at = Math.max(now, this.deps.source.postAt?.(this.lastPostAt) ?? this.lastPostAt + 1_000)
    if (this.timer !== null) {
      if (this.timerAt <= at) return
      this.deps.clearTimeout(this.timer)
    }
    this.timerAt = at
    this.timer = this.deps.setTimeout(() => {
      this.timer = null
      this.flush()
    }, at - now)
  }

  flush(): FleetUpdate | null {
    if (this.timer !== null) {
      this.deps.clearTimeout(this.timer)
      this.timer = null
    }
    if (this.deps.source.mode() !== 'fast') return null
    const now = this.deps.now()
    const entries = this.deps.source.entries()
    const since = now - this.recentWindowMs()
    const appended: Record<string, HistoryColumns> = {}
    for (const entry of entries) {
      const points = entry.history.since(since)
      if (points.length > 0) appended[entry.state.id] = toColumns(points)
    }
    this.seq += 1
    this.lastPostAt = now
    const states = entries.map((entry) => plainMachine(entry.state))
    const base = {
      v: 1 as const,
      seq: this.seq,
      generatedAt: this.lastPostAt,
      mode: this.deps.source.mode(),
      intervalMs: this.deps.source.intervalMs(),
      cli: plainJson(this.deps.cli()) as unknown as CliInfo,
      thresholds: plainJson(this.thresholds()) as unknown as FleetThresholds,
      fahrenheit: this.deps.fahrenheit?.() === true,
      historyRev: this.deps.source.historyRevision?.() ?? 0,
      run: this.deps.run ?? '',
      recentMs: this.recentWindowMs()
    }
    const cap = this.deps.postMaxBytes ?? POST_MAX_BYTES
    const recent = plainJson(appended) as Record<string, HistoryColumns>
    let update: FleetUpdate = { ...base, machines: states, appended: recent }
    const size = estimateCloneBytes(update)
    if (size > cap) {
      // Too much detail for one post: the bulkiest machines go without theirs (the panel keeps
      // what it has for them), the rest keep it; failing that, a resync.
      update = { ...base, machines: shedDetail(states, size, cap).machines, appended: recent, lean: true }
      if (estimateCloneBytes(update) > cap) update = { ...base, machines: [], appended: {}, resync: true }
    }
    this.deps.post(update)
    return update
  }

  private thresholds(): FleetThresholds {
    return this.deps.thresholds?.() ?? DEFAULT_HEALTH
  }

  /** How much recent history each post repeats. */
  recentWindowMs(): number {
    return Math.max(this.deps.recentWindowMs ?? 30_000, 6 * this.deps.source.intervalMs())
  }

  dispose(): void {
    if (this.timer !== null) this.deps.clearTimeout(this.timer)
    this.timer = null
  }
}
