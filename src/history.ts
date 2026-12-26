// What is kept of each machine over time: every reading of the last half hour (HistoryRing) and, of the
// last six hours, each minute (MinuteRing). The panel has the first as it is, and asks for the second
// when somebody wants to see a longer time (`fleet.minutes`).
import type { HistoryColumns, HistoryPoint, MinuteFigure, Minutes } from './model.ts'

export const MINUTE_MS = 60_000
export const HISTORY_WINDOW_MS = 30 * MINUTE_MS
export const LONG_WINDOW_MS = 6 * 60 * MINUTE_MS
/** A reading is what there was since the one before, so it stands for the time between them too; further
 *  apart than this there is a gap. The panel's graphs join readings up to the same time. */
export const GAP_MS = 150_000
/** Hard cap so a tiny fast interval cannot grow the ring without bound: the window at one point
 *  every 500 ms, the closest the poller keeps them (HISTORY_MIN_STEP_MS in src/poller.ts). */
export const HISTORY_MAX_POINTS = 3_600

export class HistoryRing {
  private points: HistoryPoint[] = []
  /** What has left the half hour. Nothing older than it is ever added, so each goes there in its turn. */
  private readonly past = new MinuteRing()
  private readonly windowMs: number
  private readonly maxPoints: number

  constructor(windowMs = HISTORY_WINDOW_MS, maxPoints = HISTORY_MAX_POINTS) {
    this.windowMs = windowMs
    this.maxPoints = maxPoints
  }

  get size(): number {
    return this.points.length
  }

  all(): HistoryPoint[] {
    return this.points.slice()
  }

  last(): HistoryPoint | null {
    return this.points[this.points.length - 1] ?? null
  }

  /**
   * Adds a point. One closer than `minSpacingMs` to the newest replaces it; one older than the
   * newest is inserted in time order (backfill), unless it lands within `minSpacingMs` of a
   * neighbour. Returns whether the ring changed.
   */
  add(point: HistoryPoint, now: number, minSpacingMs = 1_000): boolean {
    if (!Number.isFinite(point.t) || point.t < now - this.windowMs || point.t > now + 60_000) {
      return false
    }
    const newest = this.last()
    if (!newest || point.t > newest.t) {
      if (newest && point.t - newest.t < minSpacingMs) {
        this.points[this.points.length - 1] = point
      } else {
        this.points.push(point)
      }
    } else {
      let index = this.points.findIndex((p) => p.t > point.t)
      if (index === -1) index = this.points.length
      const before = this.points[index - 1]
      const after = this.points[index]
      if (
        (before && point.t - before.t < minSpacingMs) ||
        (after && after.t - point.t < minSpacingMs)
      ) {
        return false
      }
      this.points.splice(index, 0, point)
    }
    this.trim(now)
    return true
  }

  trim(now: number): void {
    const cutoff = now - this.windowMs
    let drop = 0
    while (drop < this.points.length && this.points[drop]!.t < cutoff) drop += 1
    if (this.points.length - drop > this.maxPoints) drop = this.points.length - this.maxPoints
    if (drop > 0) for (const point of this.points.splice(0, drop)) this.past.add(point)
  }

  /**
   * Adds a point only where the ring has none within `spacingMs` of it, in time order; never
   * replaces or moves one. For filling gaps (a back-fill from older beacons), which must not
   * overwrite readings already taken. Returns whether it was added.
   */
  insertMissing(point: HistoryPoint, now: number, spacingMs: number): boolean {
    if (!Number.isFinite(point.t) || point.t < now - this.windowMs || point.t > now + 60_000) {
      return false
    }
    let index = this.points.findIndex((p) => p.t > point.t)
    if (index === -1) index = this.points.length
    const before = this.points[index - 1]
    const after = this.points[index]
    if ((before && point.t - before.t < spacingMs) || (after && after.t - point.t < spacingMs)) {
      return false
    }
    this.points.splice(index, 0, point)
    this.trim(now)
    return true
  }

  /** Points newer than `t` (exclusive). */
  since(t: number): HistoryPoint[] {
    return this.points.filter((p) => p.t > t)
  }

  /** The minutes of the last six hours that are over, the half hour included: those that began at `since`
   *  or later. Null when there is nothing in them. */
  minutes(now: number, since = 0): Minutes | null {
    const all = this.past.copy()
    for (const point of this.points) all.add(point)
    return all.columns(now, since)
  }
}

/** The optional history keys (HistoryPoint in src/model.ts says what each one is). Each is in a machine's
 *  columns only when some point has it. */
export const EXTRA_HISTORY_KEYS = ['cs', 'rx', 'tx', 'dr', 'dw', 'gpu', 'vram', 'bat', 'cw', 'gw', 'ct', 'gt'] as const
/** Bytes per second are sent whole; percentages, watts and temperatures to one decimal. */
const WHOLE_KEYS: ReadonlySet<MinuteFigure> = new Set(['rx', 'tx', 'dr', 'dw'])
const isRead = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)
const fit = (key: MinuteFigure, value: number | null | undefined): number | null => {
  if (!isRead(value)) return null
  return WHOLE_KEYS.has(key) ? Math.round(value) : Math.round(value * 10) / 10
}

/** Columns of the points. `ram` (RAM in use, from a Mac's own reading) and the optional columns are
 *  there only when some point has them, so a machine without them sends what it always did. */
export function toColumns(points: readonly HistoryPoint[]): HistoryColumns {
  const columns: HistoryColumns = {
    t: points.map((p) => p.t),
    cpu: points.map((p) => fit('cpu', p.cpu)),
    mem: points.map((p) => fit('mem', p.mem))
  }
  if (points.some((p) => typeof p.ram === 'number')) columns.ram = points.map((p) => fit('ram', p.ram))
  if (points.some((p) => p.cpuEst === true)) columns.ce = points.map((p) => (p.cpuEst === true ? 1 : null))
  for (const key of EXTRA_HISTORY_KEYS) {
    if (points.some((p) => typeof p[key] === 'number')) columns[key] = points.map((p) => fit(key, p[key]))
  }
  return columns
}

/** Every `step`-th point, newest kept, to shrink a snapshot that would be too large. */
export function downsample(columns: HistoryColumns, step: number): HistoryColumns {
  if (step <= 1) return columns
  const keep = (_: unknown, i: number, arr: readonly unknown[]): boolean => (arr.length - 1 - i) % step === 0
  const out: HistoryColumns = { t: columns.t.filter(keep), cpu: columns.cpu.filter(keep), mem: columns.mem.filter(keep) }
  if (columns.ram) out.ram = columns.ram.filter(keep)
  if (columns.ce) out.ce = columns.ce.filter(keep)
  for (const key of EXTRA_HISTORY_KEYS) {
    const column = columns[key]
    if (column) out[key] = column.filter(keep)
  }
  return out
}

/** The columns without the optional ones: what a snapshot that is too large sheds first. */
export function coreColumns(columns: HistoryColumns): HistoryColumns {
  const out: HistoryColumns = { t: columns.t, cpu: columns.cpu, mem: columns.mem }
  if (columns.ram) out.ram = columns.ram
  if (columns.ce) out.ce = columns.ce
  return out
}

const POINT_FIGURES = ['cpu', 'mem', 'ram', ...EXTRA_HISTORY_KEYS] as const
/** The minutes there are places for: those of six hours, and the one that is not over yet. */
export const MINUTES_KEPT = LONG_WINDOW_MS / MINUTE_MS + 1
/** Which stretch of `step` ms has the reading taken at `at`, by its number since the epoch: one goes from
 *  just after its start to its end. */
export const stretchOf = (at: number, step: number): number => Math.ceil(at / step) - 1
/** The first and the last of the minutes that are over at `now`, of those that began in the last six hours
 *  and not before `since`. */
export const minutesOver = (now: number, since: number): { first: number; last: number } => ({ first: Math.ceil(Math.max(since, now - LONG_WINDOW_MS) / MINUTE_MS), last: Math.floor(now / MINUTE_MS) - 1 })

/** One figure, in the place of each minute, or NaN where it was not read; and of the newest one, its
 *  readings added up and how many they are. */
type Track = { mean: Float32Array; high: Float32Array; low: Float32Array; sum: number; read: number }

/** Each minute of the last six hours: of each figure, the average of the readings there were in it, the
 *  highest and the lowest. It takes the same whatever the pace they are read at: some 4 kB a figure. */
class MinuteRing {
  private readonly tracks = new Map<MinuteFigure, Track>()
  /** 1 where the CPU of a minute is only an estimate from the load. */
  private readonly estimated = new Uint8Array(MINUTES_KEPT)
  /** The newest minute; -1 before the first. */
  private newest = -1
  private last = Number.NEGATIVE_INFINITY

  /** Adds a reading. One that is not newer than the last is left out. */
  add(point: HistoryPoint): void {
    if (point.t <= this.last) return
    const minute = stretchOf(point.t, MINUTE_MS)
    if (point.t - this.last <= GAP_MS) {
      while (this.newest < minute - 1) {
        this.moveTo(this.newest + 1)
        this.put(point)
      }
    }
    if (minute > this.newest) this.moveTo(minute)
    this.put(point)
    this.last = point.t
  }

  copy(): MinuteRing {
    return Object.assign(new MinuteRing(), structuredClone(this))
  }

  /** Those that are over (minutesOver), from the first one with something in it. */
  columns(now: number, since: number): Minutes | null {
    const over = minutesOver(now, since)
    const last = Math.min(this.newest, over.last)
    let first = Math.max(0, this.newest - MINUTES_KEPT + 1, over.first)
    const tracks = [...this.tracks]
    while (first <= last && tracks.every(([, { mean }]) => Number.isNaN(mean[first % MINUTES_KEPT]))) first += 1
    if (first > last) return null
    const minutes = Array.from({ length: last - first + 1 }, (_, i) => first + i)
    const out: Minutes = { t: minutes.map((n) => (n + 0.5) * MINUTE_MS), mean: {}, high: {}, low: {} }
    if (minutes.some((n) => this.estimated[n % MINUTES_KEPT])) out.ce = minutes.map((n) => (this.estimated[n % MINUTES_KEPT] ? 1 : null))
    for (const [figure, track] of tracks) {
      if (minutes.every((n) => Number.isNaN(track.mean[n % MINUTES_KEPT]))) continue
      const column = (values: Float32Array): (number | null)[] => minutes.map((n) => fit(figure, values[n % MINUTES_KEPT]))
      if (figure !== 'user') out.mean[figure] = column(track.mean)
      out.high[figure] = column(track.high)
      out.low[figure] = column(track.low)
    }
    return out
  }

  /** Makes `minute` the newest, with nothing read in it nor in those it skips. */
  private moveTo(minute: number): void {
    for (let n = Math.max(this.newest + 1, minute - MINUTES_KEPT + 1); n <= minute; n += 1) {
      this.estimated[n % MINUTES_KEPT] = 0
      for (const { mean, high, low } of this.tracks.values()) mean[n % MINUTES_KEPT] = high[n % MINUTES_KEPT] = low[n % MINUTES_KEPT] = Number.NaN
    }
    for (const track of this.tracks.values()) track.sum = track.read = 0
    this.newest = minute
  }

  /** Puts a reading in the newest minute. */
  private put(point: HistoryPoint): void {
    const { cs, cw, gw } = point
    const place = this.newest % MINUTES_KEPT
    // An estimate counts only while nothing has been measured, and is forgotten once it is: a host is
    // first told by its load, until what it writes is read.
    const before = this.tracks.get('cpu')
    const estimated = this.estimated[place] === 1
    const cpu = point.cpuEst && !estimated && this.readOf('cpu') > 0 ? null : point.cpu
    if (isRead(cpu)) {
      if (before && estimated && !point.cpuEst) before.sum = before.read = 0
      this.estimated[place] = point.cpuEst ? 1 : 0
    }
    for (const figure of POINT_FIGURES) this.follow(figure, figure === 'cpu' ? cpu : point[figure])
    if (isRead(cpu) && isRead(cs)) this.follow('user', cpu - cs)
    if (isRead(cw) && isRead(gw)) this.follow('watts', cw + gw)
    // An average of some of the readings is not a part of the average of them all.
    if (this.readOf('cs') === this.readOf('cpu')) return
    for (const figure of ['cs', 'user'] as const) {
      const track = this.tracks.get(figure)
      if (track) track.mean[place] = track.high[place] = track.low[place] = Number.NaN
    }
  }

  /** How many times it has been read in the newest minute. */
  private readOf(figure: MinuteFigure): number {
    return this.tracks.get(figure)?.read ?? 0
  }

  private follow(figure: MinuteFigure, value: number | null | undefined): void {
    if (!isRead(value)) return
    let track = this.tracks.get(figure)
    if (!track) {
      const none = (): Float32Array => new Float32Array(MINUTES_KEPT).fill(Number.NaN)
      track = { mean: none(), high: none(), low: none(), sum: 0, read: 0 }
      this.tracks.set(figure, track)
    }
    const place = this.newest % MINUTES_KEPT
    track.sum += value
    track.read += 1
    track.mean[place] = track.sum / track.read
    track.high[place] = track.read === 1 ? value : Math.max(track.high[place]!, value)
    track.low[place] = track.read === 1 ? value : Math.min(track.low[place]!, value)
  }
}
