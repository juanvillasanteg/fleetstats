// The load of each core over the last half hour, in stretches of CORE_STEP_MS: one byte for each
// core and stretch, however often it is read (6 kB for 16 cores, 46 kB for 128). The worker keeps
// one for each machine that gives its cores, and hands it to a panel that asks (`fleet.cores`).
// The panel puts it in one of its own and goes on with the readings each post brings, so there is
// nothing of Node or of a browser here.
//
// Of what leaves the half hour the worker keeps each minute, up to six hours: twice as much again.
// They are asked for apart (`fleet.coreMinutes`), when somebody wants to see a longer time.
import { isTime } from './bounds.ts'
import { GAP_MS, HISTORY_WINDOW_MS, MINUTE_MS, MINUTES_KEPT, minutesOver, stretchOf, Told } from './history.ts'
import type { PackedCoreMinutes, PackedCores } from './model.ts'

/** As fine as the map of cores gets: each of its periods (5, 15 and 30 minutes) is 60 columns of a
 *  whole number of these. */
export const CORE_STEP_MS = 5_000
/** A machine that says it has more cores than this has no history of them kept. */
export const MAX_CORES_KEPT = 1_024
const NOT_READ = 255
const STRETCHES = HISTORY_WINDOW_MS / CORE_STEP_MS + 1

/** Bytes as text, to send them: Orca counts a byte a letter, and twelve a number. */
function textOf(bytes: Uint8Array): string {
  let text = ''
  for (const byte of bytes) text += String.fromCharCode(byte)
  return btoa(text)
}
const bytesOf = (text: string): Uint8Array => Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0))

/** A byte for each core in each of the last stretches of time, which go by their number since the
 *  epoch: as many as `places`. */
class Rows {
  /** The newest one; -1 before the first. */
  newest = -1
  private readonly count: number
  private readonly places: number
  private readonly bytes: Uint8Array
  /** The readings of the newest one so far, added up (average). */
  private readonly sum: Float64Array
  private readings = 0

  constructor(count: number, places: number) {
    this.count = count
    this.places = places
    this.bytes = new Uint8Array(places * count).fill(NOT_READ)
    this.sum = new Float64Array(count)
  }

  get oldest(): number {
    return Math.max(0, this.newest - this.places + 1)
  }

  at(n: number): Uint8Array {
    const from = (n % this.places) * this.count
    return this.bytes.subarray(from, from + this.count)
  }

  /** Null where nothing was read, or there is none by that number any more. */
  read(n: number): Uint8Array | null {
    if (n > this.newest || n < this.oldest) return null
    const row = this.at(n)
    return row[0] === NOT_READ ? null : row
  }

  /** The oldest from `from` on in which something was read. */
  firstFrom(from: number): number | null {
    for (let n = Math.max(from, this.oldest); n <= this.newest; n += 1) if (this.read(n)) return n
    return null
  }

  /** Makes `n` the newest, with nothing read in it nor in those it skips. */
  moveTo(n: number): void {
    for (let k = Math.max(this.newest + 1, n - this.places + 1); k <= n; k += 1) this.at(k).fill(NOT_READ)
    this.newest = n
    this.sum.fill(0)
    this.readings = 0
  }

  /** Leaves in the newest one the average of what has been put in it, this included. */
  average(loads: ArrayLike<number>): void {
    this.readings += 1
    const row = this.at(this.newest)
    for (let i = 0; i < this.count; i += 1) {
      this.sum[i]! += loads[i]!
      row[i] = Math.round(this.sum[i]! / this.readings)
    }
  }

  /** Goes on with the newest one from the average it has, as if that were one reading. */
  goOn(): void {
    this.sum.set(this.at(this.newest))
    this.readings = 1
  }

  copy(): Rows {
    return Object.assign(new Rows(this.count, this.places), structuredClone(this))
  }

  /** From one to another, both included, to send. */
  pack(from: number, to: number): string {
    const bytes = new Uint8Array((to - from + 1) * this.count)
    for (let n = from; n <= to; n += 1) bytes.set(this.at(n), (n - from) * this.count)
    return textOf(bytes)
  }
}

/** Of each core, the average and the highest of its stretches in each minute of the last six hours. */
class CoreMinutes {
  private readonly count: number
  private readonly mean: Rows
  private readonly high: Rows

  constructor(count: number, mean = new Rows(count, MINUTES_KEPT), high = new Rows(count, MINUTES_KEPT)) {
    this.count = count
    this.mean = mean
    this.high = high
  }

  /** Puts in the stretches there are up to the one with number `to`, which come after all it has. */
  take(loads: Rows, to: number): void {
    for (let n = loads.oldest; n <= Math.min(loads.newest, to); n += 1) {
      const row = loads.read(n)
      if (!row) continue
      const minute = Math.floor((n * CORE_STEP_MS) / MINUTE_MS)
      if (minute > this.mean.newest) for (const rows of [this.mean, this.high]) rows.moveTo(minute)
      this.mean.average(row)
      const high = this.high.at(minute)
      for (let i = 0; i < this.count; i += 1) if (high[i] === NOT_READ || row[i]! > high[i]!) high[i] = row[i]!
    }
  }

  copy(): CoreMinutes {
    return new CoreMinutes(this.count, this.mean.copy(), this.high.copy())
  }

  pack(over: { first: number; last: number }): Omit<PackedCoreMinutes, 'rev'> | null {
    const first = this.mean.firstFrom(over.first)
    const last = Math.min(this.mean.newest, over.last)
    return first === null || first > last ? null : { count: this.count, start: first * MINUTE_MS, mean: this.mean.pack(first, last), high: this.high.pack(first, last) }
  }
}

/** What was sent of the minutes, to read it: the average and the highest of each core in each one that
 *  something was read in, by when it starts. */
export function coreMinutes({ count, start, mean, high }: PackedCoreMinutes): Map<number, { mean: Uint8Array; high: Uint8Array }> {
  const [means, highs] = [bytesOf(mean), bytesOf(high)]
  const out = new Map<number, { mean: Uint8Array; high: Uint8Array }>()
  for (let from = 0; from < means.length; from += count) {
    if (means[from] !== NOT_READ) out.set(start + (from / count) * MINUTE_MS, { mean: means.subarray(from, from + count), high: highs.subarray(from, from + count) })
  }
  return out
}

export class CoreRing {
  readonly count: number
  /** When the newest reading was. */
  last = Number.NEGATIVE_INFINITY
  /** How long after it the next may come with nothing missing. */
  protected gap = GAP_MS
  protected readonly loads: Rows

  constructor(count: number) {
    this.count = count
    this.loads = new Rows(count, STRETCHES)
  }

  /** Adds a reading, 0 to 100 for each core. One that is not newer than the last is left out, and so
   *  is one at no real time. `gap`: how long after the last it may come with nothing missing. */
  add(loads: readonly number[], at: number, gap = GAP_MS): void {
    if (at <= this.last || !isTime(at)) return
    const stretch = stretchOf(at, CORE_STEP_MS)
    if (stretch !== this.loads.newest) {
      // One at a time, for each to leave the half hour in its turn: there can be more of them than it has.
      const row = at - this.last <= gap ? loads.map(Math.round) : null
      while (row && this.loads.newest < stretch - 1) {
        this.moveTo(this.loads.newest + 1)
        this.loads.at(this.loads.newest).set(row)
      }
      this.moveTo(stretch)
    }
    this.last = at
    this.gap = gap
    this.loads.average(loads)
  }

  /** Each core's average in the stretch that starts at `start`, or null where nothing was read. */
  read(start: number): Uint8Array | null {
    return this.loads.read(start / CORE_STEP_MS)
  }

  /** The start of the oldest stretch that was read; null with none. */
  get since(): number | null {
    const first = this.loads.firstFrom(0)
    return first === null ? null : first * CORE_STEP_MS
  }

  /** All of the half hour, to send. */
  pack(): PackedCores | null {
    const start = this.since
    return start === null ? null : { count: this.count, start, last: this.last, loads: this.loads.pack(start / CORE_STEP_MS, this.loads.newest) }
  }

  /** Puts in what another one had, over what this one has of the same time. Nothing, if it does not
   *  end at the time it says. */
  take({ start, last, loads }: PackedCores): void {
    const bytes = bytesOf(loads)
    const first = start / CORE_STEP_MS
    const end = first + bytes.length / this.count - 1
    if (!isTime(last) || end !== stretchOf(last, CORE_STEP_MS)) return
    if (end > this.loads.newest) this.moveTo(end)
    for (let n = Math.max(first, this.loads.oldest); n <= end; n += 1) {
      const from = (n - first) * this.count
      if (bytes[from] !== NOT_READ) this.loads.at(n).set(bytes.subarray(from, from + this.count))
    }
    if (last <= this.last) return
    this.last = last
    this.loads.goOn()
  }

  protected moveTo(stretch: number): void {
    this.loads.moveTo(stretch)
  }
}

/** The same with the minutes of the last six hours, as the worker keeps it. */
export class LongCoreRing extends CoreRing {
  /** Those of what has left the half hour. */
  private readonly past = new CoreMinutes(this.count)
  private readonly told: Told

  /** `after`: the one it takes the place of, whose minutes are of another number of cores. */
  constructor(count: number, after?: LongCoreRing | null) {
    super(count)
    this.told = new Told(after ? after.told.rev + 1 : 0)
  }

  override add(loads: readonly number[], at: number, gap = GAP_MS): void {
    if (at > this.last) this.told.changed(at - this.last <= gap ? this.last : at)
    super.add(loads, at, gap)
  }

  /** The minutes that are over, the half hour included, to send: those that began at `since` or later,
   *  or all of them when some that had been told have changed since `rev`. Null when there is nothing in
   *  them. */
  packMinutes(now: number, since = 0, rev = this.told.rev): PackedCoreMinutes | null {
    const all = this.past.copy()
    all.take(this.loads, this.loads.newest)
    const over = minutesOver(now, this.last, this.gap, rev === this.told.rev ? since : 0)
    this.told.upTo(over.last)
    const packed = all.pack(over)
    return packed && { rev: this.told.rev, ...packed }
  }

  protected override moveTo(stretch: number): void {
    this.past.take(this.loads, stretch - STRETCHES)
    super.moveTo(stretch)
  }
}
