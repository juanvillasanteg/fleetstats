// What is kept of each machine over time: every reading of the last half hour (HistoryRing) and, of the
// last six hours, each minute (MinuteRing). The panel has the first as it is, and asks for the second
// when somebody wants to see a longer time (`fleet.minutes`).
//
// A reading of the CPU, the network, the disk or the watts is what there was since the one before, so it
// stands for the time between them. One of the memory, the battery (its watts too), a temperature or the watts
// of a Mac is what there is at its moment: nobody knows what there was in between, and it is taken for that too, as the
// panel's graphs do when they join two readings.
//
// Of the GPUs of a computer, the first is told of as the rest of it is, and of the others there is how busy they were
// and how much of their memory was in use. Each is told by its number: when another is the first, what there was of both
// goes with each.
import { GPUS_MAX } from './bounds.ts'
import type { ExtraHistoryKey, GpuMinutes, GpuReading, GpusUse, GpuUse, HistoryColumns, HistoryPoint, MinuteFigure, Minutes } from './model.ts'

export const MINUTE_MS = 60_000
export const HISTORY_WINDOW_MS = 30 * MINUTE_MS
export const LONG_WINDOW_MS = 6 * 60 * MINUTE_MS
/** Readings further apart than this have a gap between them, unless the host is read more seldom
 *  (HistoryPoint `gap`). The panel's graphs join readings up to the same time. */
export const GAP_MS = 150_000
/** What a reading stands for when there is a gap before it: as much as in the map of the cores. */
export const ALONE_MS = 5_000
/** Hard cap so a tiny fast interval cannot grow the ring without bound: the window at one point
 *  every 500 ms, the closest the poller keeps them (HISTORY_MIN_STEP_MS in src/poller.ts). */
export const HISTORY_MAX_POINTS = 3_600

export class HistoryRing {
  private points: HistoryPoint[] = []
  /** When the oldest reading that is not what it was since the last one came is of: that one, or one that it has
   *  filled in (fillBefore, measured). */
  changedFrom = Number.POSITIVE_INFINITY
  /** What has left the half hour. Nothing older than it is ever added, so each goes there in its turn. */
  private readonly past = new MinuteRing()
  private readonly told = new Told()
  /** Which GPU is the first in all the readings; null until one says it. */
  private gpu: number | null = null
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
   * Adds a point. One that comes less than `minSpacingMs` after the newest replaces it; one older than
   * the newest is inserted in time order (backfill), unless a neighbour as close as that has its place
   * (isTaken). Returns whether the ring changed.
   */
  add(point: HistoryPoint, now: number, minSpacingMs = 1_000): boolean {
    if (!Number.isFinite(point.t) || point.t < now - this.windowMs || point.t > now + 60_000) {
      return false
    }
    const newest = this.last()
    if (!newest || point.t >= newest.t) {
      if (newest && point.t - newest.t < minSpacingMs) {
        this.points.pop()
        this.put(newest.gap === undefined ? point : { ...point, gap: newest.gap }, this.points.length)
      } else {
        this.put(point, this.points.length)
      }
    } else {
      let index = this.points.findIndex((p) => p.t > point.t)
      if (index === -1) index = this.points.length
      const before = this.points[index - 1]
      const after = this.points[index]
      if (isTaken(point, before, minSpacingMs) || isTaken(point, after, minSpacingMs)) return false
      this.put(point, index)
    }
    this.trim(now)
    return true
  }

  /** Puts one in its place. */
  private put(read: HistoryPoint, index: number): void {
    const isAnother = index === this.points.length && this.follow(read)
    const point = this.own(read)
    // Between two reads of the GPUs they are all as they were: what is kept of them is the same, and not a copy.
    const before = this.points[index - 1]?.gpus
    const shares = point.gpus && before && isSameUse(point.gpus, before)
    this.points.splice(index, 0, shares ? { ...point, gpus: before } : point)
    this.changedSince(this.fillBefore(index))
    if (isAnother) this.changedFrom = Number.NEGATIVE_INFINITY
  }

  /** From when on a reading says what there was. */
  private startAt(index: number): number {
    return startOf(this.points[index]!, this.points[index - 1]?.t ?? this.past.last)
  }

  /** This reading, and maybe those after it, are not what they were. */
  private changedSince(index: number): void {
    this.changedFrom = this.points[index]!.t
    this.told.changed(this.startAt(index))
  }

  /** Tells every reading with the first GPU of the newest one. Whether that is another. */
  private follow(newest: HistoryPoint): boolean {
    const [was, is] = [this.gpu, firstGpuOf(newest)]
    if (is === null || is === was) return false
    this.gpu = is
    if (was === null) return false
    this.points = this.points.map((point) => withFirstGpu(point, was, is))
    this.past.changeGpu(was, is)
    this.told.changed(Number.NEGATIVE_INFINITY)
    return true
  }

  /** A reading as those here are: with the same GPU first, which goes without saying. */
  private own(read: HistoryPoint): HistoryPoint {
    if (read.gpuId === undefined && !this.gpu) return read
    const was = firstGpuOf(read)
    const { gpuId: _gpuId, ...point } = read
    return was === null || this.gpu === null || was === this.gpu ? point : withFirstGpu(point, was, this.gpu)
  }

  /** What there was of these is not known to be of the same GPUs as what is to come. Without that of the others
   *  (`gpus`), their numbers are of another count from now on. Whether there was any. */
  forget(figures: readonly OfGpus[]): boolean {
    if (figures.length === 0) return false
    if (figures.includes('gpus')) this.gpu = null
    const isHere = this.points.some((point) => figures.some((figure) => point[figure] !== undefined))
    if (isHere) this.points = this.points.map((point) => ({ ...point, ...Object.fromEntries(figures.map((figure) => [figure, undefined])) }))
    const wasAny = this.past.forget(figures) || isHere
    if (wasAny) this.told.changed(Number.NEGATIVE_INFINITY)
    return wasAny
  }

  /** What there is of each GPU but the first at each reading; null with no other. Those that repeat the one before are
   *  here too, as in what is told of the first: a reading stands for the time since the one before it. They are no more
   *  than a computer has, the last that were read: of one that names others each time there may be many more. */
  use(): GpusUse | null {
    const ids = new Set(this.all().reverse().flatMap(({ gpus }) => [...(gpus?.keys() ?? [])]))
    if (ids.size === 0) return null
    const gpus = [...ids].slice(0, GPUS_MAX - 1).map((id) => ({ id, gpu: [], ...columnsOf(this.points.map(({ gpus }) => gpus?.get(id) ?? {}), GPU_USE_KEYS) }))
    return { t: this.points.map(({ t }) => t), gpus }
  }

  /** What a counter says is of all the time since it was last read, and so of the readings on the way that did not
   *  have it: they are given it, back to the one that did, or to where the counter began. Not over a gap, of which
   *  nothing is told. Returns the first that it has changed, or the one it is of. */
  private fillBefore(index: number): number {
    const point = this.points[index]!
    let first = index
    for (const figure of COUNTED) {
      if (!isRead(point[figure]) || point.begins?.includes(figure)) continue
      let last = index - 1
      const isMissing = ({ begins, [figure]: value }: HistoryPoint): boolean => !isRead(value) && !begins?.includes(figure)
      while (last >= 0 && isMissing(this.points[last]!)) last -= 1
      if (last < 0 || point.t - this.points[last]!.t > GAP_MS) continue
      for (let i = last + 1; i < index; i += 1) this.points[i] = { ...this.points[i]!, [figure]: point[figure] }
      first = Math.min(first, last + 1)
    }
    return first
  }

  /** What this says of the disk was measured since `from`: it is of all the readings since then, and not what they had from
   *  before. One that stands for some time before that too has its part of each. */
  measured(read: Pick<HistoryPoint, 'dr' | 'dw'>, from: number): void {
    let first: number | null = null
    for (let i = this.points.length - 1; i >= 0 && this.points[i]!.t > from; i -= 1) {
      const point = this.points[i]!
      const start = this.startAt(i)
      const before = Math.max(0, from - start) / (point.t - start)
      const both = (was: number | null | undefined, is: number | null | undefined) => (isRead(was) && isRead(is) ? was * before + is * (1 - before) : (is ?? was))
      const [dr, dw] = [both(point.dr, read.dr), both(point.dw, read.dw)]
      if (dr === point.dr && dw === point.dw) continue
      this.points[i] = { ...point, dr, dw }
      first = i
    }
    if (first !== null) this.changedSince(first)
  }

  trim(now: number): void {
    const cutoff = now - this.windowMs
    let drop = 0
    while (drop < this.points.length && this.points[drop]!.t < cutoff) drop += 1
    if (this.points.length - drop > this.maxPoints) drop = this.points.length - this.maxPoints
    if (drop > 0) for (const point of this.points.splice(0, drop)) this.past.add(point)
  }

  /**
   * Adds a point only where the ring has none within `spacingMs` of it (isTaken), in time order; never
   * replaces or moves one. For filling gaps (a back-fill from older beacons), which must not
   * overwrite readings already taken. Returns whether it was added. One from before the half hour goes
   * to its minute, if there is nothing later there yet, and that is not said.
   */
  insertMissing(point: HistoryPoint, now: number, spacingMs: number): boolean {
    if (!Number.isFinite(point.t) || point.t < now - LONG_WINDOW_MS || point.t > now + 60_000) {
      return false
    }
    if (point.t < now - this.windowMs) {
      this.trim(now)
      const before = this.past.last
      if (this.past.add(this.own(point))) this.told.changed(startOf(point, before))
      return false
    }
    let index = this.points.findIndex((p) => p.t > point.t)
    if (index === -1) index = this.points.length
    const before = this.points[index - 1]
    const after = this.points[index]
    if (isTaken(point, before, spacingMs) || isTaken(point, after, spacingMs)) return false
    this.put(point, index)
    this.trim(now)
    return true
  }

  /** Points newer than `t` (exclusive). */
  since(t: number): HistoryPoint[] {
    return this.points.filter((p) => p.t > t)
  }

  /** The minutes of the last six hours that are over, the half hour included: those that began at `since`
   *  or later, or all of them when some that had been told have changed since `rev`. Null when there is
   *  nothing in them. */
  minutes(now: number, since = 0, rev = this.told.rev): Minutes | null {
    const { all, over } = this.over(now, since, rev)
    const columns = all.columns(over)
    return columns && { rev: this.told.rev, ...columns }
  }

  /** The same of each GPU but the first. */
  gpuMinutes(now: number, since = 0, rev = this.told.rev): GpuMinutes | null {
    const { all, over } = this.over(now, since, rev)
    const columns = all.gpuColumns(over)
    return columns && { rev: this.told.rev, ...columns }
  }

  private over(now: number, since: number, rev: number): { all: MinuteRing; over: { first: number; last: number } } {
    const all = this.past.copy()
    for (const point of this.points) all.add(point)
    const over = minutesOver(now, all.last, all.gap, rev === this.told.rev ? since : 0)
    this.told.upTo(over.last)
    return { all, over }
  }
}

/** What is told of the first GPU. Its watts are not here: `gw` has those of all the GPUs there were. */
export const GPU_FIGURES = ['gpu', 'vram', 'gt'] as const
/** What there is of the GPUs of a host: of the first, of the others (`gpus`), and what they draw (`gw`). */
export type OfGpus = 'gpus' | 'gw' | (typeof GPU_FIGURES)[number]
/** Which one that is in a reading; null when it says nothing of how busy it is. */
const firstGpuOf = ({ gpu, gpuId = 0 }: HistoryPoint): number | null => (isRead(gpu) ? gpuId : null)
/** What is kept of each GPU but the first. */
const GPU_USE_KEYS = ['gpu', 'vram'] as const satisfies readonly (keyof GpuUse)[]
const isSameUse = (one: ReadonlyMap<number, GpuUse>, other: ReadonlyMap<number, GpuUse>): boolean => one.size === other.size && [...one].every(([id, use]) => GPU_USE_KEYS.every((key) => other.get(id)?.[key] === use[key]))

/** What is kept of a GPU, of what it says: how busy it is, and how much of its memory is in use, in % of what there is.
 *  To a tenth, as it is told: one at rest is then the same from one reading to the next, and is kept once (put). */
export function useOf({ percent, vram }: Pick<GpuReading, 'percent' | 'vram'>): GpuUse {
  return { gpu: percent, vram: vram && vram.total > 0 ? fit('vram', Math.min(100, Math.max(0, (vram.used / vram.total) * 100))) : null }
}

/** A reading whose first GPU is `was`, with `is` in its place. Of that there is only what is kept of the others. */
function withFirstGpu({ gpu, vram, gt: _gt, gpus, ...point }: HistoryPoint, was: number, is: number): HistoryPoint {
  const others = new Map(gpus)
  if (isRead(gpu)) others.set(was, { gpu, vram })
  const own = others.get(is)
  others.delete(is)
  return { ...point, ...own, ...(others.size > 0 && { gpus: others }) }
}

/** Whether a point is too close to one that is there already. An estimate of the CPU takes no place from what was
 *  measured: it would leave a hole, for it is not told beside that. */
function isTaken(point: HistoryPoint, by: HistoryPoint | undefined, spacingMs: number): boolean {
  if (!by || Math.abs(point.t - by.t) >= spacingMs) return false
  return point.t === by.t || !by.cpuEst || point.cpuEst === true || !isRead(point.cpu)
}

/** The optional history keys (HistoryPoint in src/model.ts says what each one is). Each is in a machine's
 *  columns only when some point has it. */
export const EXTRA_HISTORY_KEYS = ['cs', 'rx', 'tx', 'dr', 'dw', 'gpu', 'vram', 'bat', 'bw', 'cw', 'gw', 'ct', 'gt'] as const
/** Those that come of how far a counter has gone since it was last read. The watts of a GPU do not: while it is
 *  asleep there are none, and what it draws once it is awake says nothing of that. */
const COUNTED = ['rx', 'tx', 'dr', 'dw', 'cw'] as const
/** Bytes per second and what a battery holds, which is read in whole points, are sent whole; other
 *  percentages, watts and temperatures to one decimal. */
const WHOLE_KEYS: ReadonlySet<MinuteFigure> = new Set(['rx', 'tx', 'dr', 'dw', 'bat'])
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
  return Object.assign(columns, columnsOf(points, EXTRA_HISTORY_KEYS))
}

/** These figures of the points, each only when some point has it. */
function columnsOf<K extends ExtraHistoryKey>(points: readonly { [key in K]?: number | null }[], keys: readonly K[]): { [key in K]?: (number | null)[] } {
  return Object.fromEntries(keys.flatMap((key) => (points.some((point) => typeof point[key] === 'number') ? [[key, points.map((point) => fit(key, point[key]))]] : []))) as { [key in K]?: (number | null)[] }
}

/** Some of the readings, by their place, in every column there is. */
export const only = <C extends object>(columns: C, isKept: (place: number) => boolean): C =>
  Object.fromEntries(Object.entries(columns).map(([key, values]) => [key, (values as unknown[]).filter((_, i) => isKept(i))])) as C

/** For `only`: one in so many of these, the newest among them. */
export const oneIn = (step: number, count: number) => (place: number): boolean => (count - 1 - place) % step === 0

/** Every `step`-th point, newest kept, to shrink a snapshot that would be too large. */
export const downsample = (columns: HistoryColumns, step: number): HistoryColumns => (step <= 1 ? columns : only(columns, oneIn(step, columns.t.length)))

/** The columns without the optional ones: what a snapshot that is too large sheds first. */
export function coreColumns(columns: HistoryColumns): HistoryColumns {
  const out: HistoryColumns = { t: columns.t, cpu: columns.cpu, mem: columns.mem }
  if (columns.ram) out.ram = columns.ram
  if (columns.ce) out.ce = columns.ce
  return out
}

const POINT_FIGURES = ['cpu', 'mem', 'ram', ...EXTRA_HISTORY_KEYS] as const
/** The two parts of the CPU, the programs' and the system's, are told of a stretch of time when they are known
 *  for this much of it at least. Then they are parts of all the CPU did in it, as they were of what it did
 *  while they were known: so they always come to it. */
export const PARTS_KNOWN = 0.75
/** The minutes there are places for: those of six hours, and the one that is not over yet. */
export const MINUTES_KEPT = LONG_WINDOW_MS / MINUTE_MS + 1
/** Which stretch of `step` ms has the reading taken at `at`, by its number since the epoch: one goes from
 *  just after its start to its end. */
export const stretchOf = (at: number, step: number): number => Math.ceil(at / step) - 1
/** From when on a reading says what there was, if the one before it was at `last`. */
const startOf = ({ t, gap = GAP_MS }: HistoryPoint, last: number): number => (t - last <= gap ? last : Math.max(t - ALONE_MS, stretchOf(t, MINUTE_MS) * MINUTE_MS))
/** The first and the last of the minutes that are over at `now`, of those that began in the last six hours
 *  and not before `since`. The one with the `last` reading is not over until there is one from after it,
 *  which says what there was in the rest of it, or it is too late for that: `gap` has gone by. */
export function minutesOver(now: number, last: number, gap: number, since: number): { first: number; last: number } {
  const known = now - last > gap ? now : last
  return { first: Math.ceil(Math.max(since, now - LONG_WINDOW_MS) / MINUTE_MS), last: Math.floor(known / MINUTE_MS) - 1 }
}

/** Whether a minute somebody has been told of has changed: what a host had in its log can come later. */
export class Told {
  /** Another each time that one does. */
  rev: number
  private end = Number.NEGATIVE_INFINITY

  constructor(rev = 0) {
    this.rev = rev
  }

  /** Somebody is told of the minutes up to this one. */
  upTo(minute: number): void {
    this.end = Math.max(this.end, (minute + 1) * MINUTE_MS)
  }

  /** What there was after `from` is not what it was. */
  changed(from: number): void {
    if (from >= this.end) return
    this.rev += 1
    this.end = Number.NEGATIVE_INFINITY
  }
}

/** One figure, in the place of each minute, or NaN where it was not read, and for how many ms it was; and of
 *  the newest one, how long its readings stand for, and each by how long it does, added up. */
type Track = { mean: Float32Array; high: Float32Array; low: Float32Array; read: Uint16Array; sum: number; ms: number }
type Tracks = Map<MinuteFigure, Track>

const middleOf = (minute: number): number => (minute + 0.5) * MINUTE_MS

/** Puts in `out` what there is of a figure in these minutes, if there is anything. */
function tell(out: Pick<Minutes, 'mean' | 'high' | 'low' | 'read'>, figure: MinuteFigure, track: Track, minutes: readonly number[]): void {
  if (minutes.every((n) => Number.isNaN(track.mean[n % MINUTES_KEPT]))) return
  const column = (values: Float32Array): (number | null)[] => minutes.map((n) => fit(figure, values[n % MINUTES_KEPT]))
  if (figure !== 'user') out.mean[figure] = column(track.mean)
  out.high[figure] = column(track.high)
  out.low[figure] = column(track.low)
  const read = minutes.map((n) => n % MINUTES_KEPT).map((place) => (track.read[place]! < MINUTE_MS && !Number.isNaN(track.mean[place]) ? track.read[place]! : null))
  if (read.some(isRead)) (out.read ??= {})[figure] = read
}

/** Each minute of the last six hours: of each figure, its average over the time it was read, how long that
 *  was, the highest reading and the lowest. One that stands for some of two minutes is in both, with what it
 *  has of each. It takes the same whatever the pace they are read at: some 5 kB a figure. */
class MinuteRing {
  private readonly tracks: Tracks = new Map()
  /** What is kept of each GPU but the first, by its number. */
  private readonly gpus = new Map<number, Tracks>()
  /** 1 where the CPU of a minute is only an estimate from the load. */
  private readonly estimated = new Uint8Array(MINUTES_KEPT)
  /** The newest minute; -1 before the first. */
  private newest = -1
  /** When the last reading was, and how long after it the next may come with nothing missing. */
  last = Number.NEGATIVE_INFINITY
  gap = GAP_MS

  /** Adds a reading. One that is not newer than the last is left out: whether it was not. */
  add(point: HistoryPoint): boolean {
    const { t, gap = GAP_MS } = point
    if (t <= this.last) return false
    const minute = stretchOf(t, MINUTE_MS)
    let from = startOf(point, this.last)
    for (let n = Math.floor(from / MINUTE_MS); n <= minute; n += 1) {
      const to = Math.min(t, (n + 1) * MINUTE_MS)
      if (n > this.newest) this.moveTo(n)
      this.put(point, to - from)
      from = to
    }
    this.last = t
    this.gap = gap
    return true
  }

  copy(): MinuteRing {
    return Object.assign(new MinuteRing(), structuredClone(this))
  }

  /** Those that are over (minutesOver), from the first one with something in it. */
  columns(over: { first: number; last: number }): Omit<Minutes, 'rev'> | null {
    this.shareOut()
    const minutes = this.within(over, [...this.tracks.values()])
    if (!minutes) return null
    const out: Omit<Minutes, 'rev'> = { t: minutes.map(middleOf), mean: {}, high: {}, low: {} }
    if (minutes.some((n) => this.estimated[n % MINUTES_KEPT])) out.ce = minutes.map((n) => (this.estimated[n % MINUTES_KEPT] ? 1 : null))
    for (const [figure, track] of this.tracks) tell(out, figure, track, minutes)
    return out
  }

  /** The same of each GPU but the first, and of no more than a computer has: the last that were read. */
  gpuColumns(over: { first: number; last: number }): Omit<GpuMinutes, 'rev'> | null {
    const all = [...this.gpus].slice(1 - GPUS_MAX)
    const minutes = this.within(over, all.flatMap(([, tracks]) => [...tracks.values()]))
    if (!minutes) return null
    const told = all.map(([id, tracks]) => {
      const out: GpuMinutes['gpus'][number] = { id, mean: {}, high: {}, low: {} }
      for (const [figure, track] of tracks) tell(out, figure, track, minutes)
      return out
    })
    return { t: minutes.map(middleOf), gpus: told.filter(({ mean }) => mean.gpu) }
  }

  /** Those that are over, from the first one with something in one of these; null with none. */
  private within(over: { first: number; last: number }, tracks: readonly Track[]): number[] | null {
    const last = Math.min(this.newest, over.last)
    let first = Math.max(0, this.newest - MINUTES_KEPT + 1, over.first)
    while (first <= last && tracks.every(({ mean }) => Number.isNaN(mean[first % MINUTES_KEPT]))) first += 1
    return first > last ? null : Array.from({ length: last - first + 1 }, (_, i) => first + i)
  }

  /** The first GPU is not `was` any more, but `is`: what there is of each goes with it. */
  changeGpu(was: number, is: number): void {
    const before: Tracks = new Map([...this.tracks].filter(([figure]) => (GPU_USE_KEYS as readonly MinuteFigure[]).includes(figure)))
    const own = this.gpus.get(is)
    this.forget(GPU_FIGURES)
    this.gpus.delete(is)
    for (const [figure, track] of own ?? []) this.tracks.set(figure, track)
    if (before.size > 0) this.gpus.set(was, before)
  }

  /** As in HistoryRing. With what the GPUs draw goes what it came to with the processor. */
  forget(figures: readonly OfGpus[]): boolean {
    let wasAny = false
    for (const figure of figures) {
      if (figure !== 'gpus') wasAny = this.tracks.delete(figure) || wasAny
      else if (this.gpus.size > 0) {
        this.gpus.clear()
        wasAny = true
      }
      if (figure === 'gw') this.tracks.delete('watts')
    }
    return wasAny
  }

  /** Makes `minute` the newest, with nothing read in it nor in those it skips. */
  private moveTo(minute: number): void {
    this.shareOut()
    for (let n = Math.max(this.newest + 1, minute - MINUTES_KEPT + 1); n <= minute; n += 1) {
      this.estimated[n % MINUTES_KEPT] = 0
      for (const { mean, high, low } of this.all()) mean[n % MINUTES_KEPT] = high[n % MINUTES_KEPT] = low[n % MINUTES_KEPT] = Number.NaN
    }
    for (const track of this.all()) track.sum = track.ms = 0
    for (const [id, tracks] of this.gpus) if ([...tracks.values()].every(({ mean }) => mean.every(Number.isNaN))) this.gpus.delete(id)
    this.newest = minute
  }

  private all(): Track[] {
    return [this.tracks, ...this.gpus.values()].flatMap((tracks) => [...tracks.values()])
  }

  /** Puts a reading in the newest minute, for `ms` of it. */
  private put(point: HistoryPoint, ms: number): void {
    const { cs, cw, gw } = point
    const place = this.newest % MINUTES_KEPT
    // An estimate counts only while nothing has been measured, and is forgotten once it is: a host is
    // first told by its load, until what it writes is read.
    const before = this.tracks.get('cpu')
    const estimated = this.estimated[place] === 1
    const cpu = point.cpuEst && !estimated && before?.ms ? null : point.cpu
    if (isRead(cpu)) {
      if (before && estimated && !point.cpuEst) before.sum = before.ms = 0
      this.estimated[place] = point.cpuEst ? 1 : 0
    }
    for (const figure of POINT_FIGURES) this.follow(this.tracks, figure, figure === 'cpu' ? cpu : point[figure], ms)
    if (isRead(cpu) && isRead(cs)) this.follow(this.tracks, 'user', cpu - cs, ms)
    if (isRead(cw) && isRead(gw)) this.follow(this.tracks, 'watts', cw + gw, ms)
    for (const [id, use] of point.gpus ?? []) {
      const tracks: Tracks = this.gpus.get(id) ?? new Map()
      // The last that was read goes last (gpuColumns).
      this.gpus.delete(id)
      this.gpus.set(id, tracks)
      for (const figure of GPU_USE_KEYS) this.follow(tracks, figure, use[figure], ms)
    }
  }

  /** Once nothing more is put in the newest minute: what it says of the two parts of the CPU, if they were
   *  not known in all of it (PARTS_KNOWN). */
  private shareOut(): void {
    const place = this.newest % MINUTES_KEPT
    const [cpu, system, user] = [this.tracks.get('cpu'), this.tracks.get('cs'), this.tracks.get('user')]
    if (!cpu?.ms || !system || !user || system.ms === cpu.ms) return
    const all = cpu.mean[place]!
    const known = system.sum + user.sum
    // Of one that did nothing while they were known, and something while they were not, there is no saying.
    const isKnown = system.ms >= cpu.ms * PARTS_KNOWN && (known > 0 || all === 0)
    system.read[place] = user.read[place] = cpu.read[place]!
    const part = isKnown ? all && all * (system.sum / known) : Number.NaN
    for (const [{ mean, high, low }, value] of [[system, part], [user, all - part]] as const) {
      mean[place] = value
      // It was at its average at least once, though maybe not in a reading that says so.
      high[place] = Math.max(high[place]!, value)
      low[place] = Math.min(low[place]!, value)
    }
  }

  private follow(tracks: Tracks, figure: MinuteFigure, value: number | null | undefined, ms: number): void {
    if (!isRead(value)) return
    let track = tracks.get(figure)
    if (!track) {
      const none = (): Float32Array => new Float32Array(MINUTES_KEPT).fill(Number.NaN)
      track = { mean: none(), high: none(), low: none(), read: new Uint16Array(MINUTES_KEPT), sum: 0, ms: 0 }
      tracks.set(figure, track)
    }
    const place = this.newest % MINUTES_KEPT
    const first = track.ms === 0
    track.sum += value * ms
    track.ms += ms
    track.mean[place] = track.sum / track.ms
    track.read[place] = Math.ceil(track.ms)
    track.high[place] = first ? value : Math.max(track.high[place]!, value)
    track.low[place] = first ? value : Math.min(track.low[place]!, value)
  }
}
