// The load of each core over the last half hour, in stretches of CORE_STEP_MS: one byte for each
// core and stretch, however often it is read (6 kB for 16 cores, 46 kB for 128). The worker keeps
// one for each machine that gives its cores, and hands it to a panel that asks (`fleet.cores`).
// The panel puts it in one of its own and goes on with the readings each post brings, so there is
// nothing of Node or of a browser here.
import { isTime } from './bounds.ts'
import { HISTORY_WINDOW_MS } from './history.ts'
import type { PackedCores } from './model.ts'

/** As fine as the map of cores gets: each of its periods (5, 15 and 30 minutes) is 60 columns of a
 *  whole number of these. */
export const CORE_STEP_MS = 5_000
const STRETCHES = HISTORY_WINDOW_MS / CORE_STEP_MS + 1
/** A reading is the load since the one before, so it stands for the stretches between them too;
 *  further apart than this there is a gap. The panel's graphs join readings up to the same time. */
export const CORE_GAP_MS = 150_000
/** A machine that says it has more cores than this has no history of them kept. */
export const MAX_CORES_KEPT = 1_024
const NOT_READ = 255

/** The number of the stretch, since the epoch, that has the reading taken at `at`: one goes from
 *  just after its start to its end. */
const stretchOf = (at: number): number => Math.ceil(at / CORE_STEP_MS) - 1

export class CoreRing {
  readonly count: number
  /** When the newest reading was. */
  last = Number.NEGATIVE_INFINITY
  private readonly loads: Uint8Array
  /** The newest stretch (-1 before the first), and its readings so far added up. */
  private newest = -1
  private readonly sum: Float64Array
  private readings = 0

  constructor(count: number) {
    this.count = count
    this.loads = new Uint8Array(STRETCHES * count).fill(NOT_READ)
    this.sum = new Float64Array(count)
  }

  /** Adds a reading, 0 to 100 for each core. One that is not newer than the last is left out, and so
   *  is one at no real time. */
  add(loads: readonly number[], at: number): void {
    if (at <= this.last || !isTime(at)) return
    const stretch = stretchOf(at)
    const before = this.newest
    if (stretch !== before) {
      this.moveTo(stretch)
      if (at - this.last <= CORE_GAP_MS) for (let n = before + 1; n < stretch; n += 1) this.row(n).set(loads.map(Math.round))
    }
    this.last = at
    this.readings += 1
    const row = this.row(stretch)
    for (let i = 0; i < this.count; i += 1) {
      this.sum[i]! += loads[i]!
      row[i] = Math.round(this.sum[i]! / this.readings)
    }
  }

  /** Each core's average in the stretch that starts at `start`, or null where nothing was read. */
  read(start: number): Uint8Array | null {
    const stretch = start / CORE_STEP_MS
    if (stretch > this.newest || stretch < this.oldest) return null
    const row = this.row(stretch)
    return row[0] === NOT_READ ? null : row
  }

  /** The start of the oldest stretch that was read; null with none. */
  get since(): number | null {
    for (let n = this.oldest; n <= this.newest; n += 1) if (this.row(n)[0] !== NOT_READ) return n * CORE_STEP_MS
    return null
  }

  /** All of it, to send. As text, which Orca counts a byte a letter; it counts twelve a number. */
  pack(): PackedCores | null {
    const start = this.since
    if (start === null) return null
    let bytes = ''
    for (let n = start / CORE_STEP_MS; n <= this.newest; n += 1) for (const load of this.row(n)) bytes += String.fromCharCode(load)
    return { count: this.count, start, last: this.last, loads: btoa(bytes) }
  }

  /** Puts in what another one had, over what this one has of the same time. Nothing, if it does not
   *  end at the time it says. */
  take({ start, last, loads }: PackedCores): void {
    const bytes = atob(loads)
    const first = start / CORE_STEP_MS
    const end = first + bytes.length / this.count - 1
    if (!isTime(last) || end !== stretchOf(last)) return
    if (end > this.newest) this.moveTo(end)
    for (let n = Math.max(first, this.oldest); n <= end; n += 1) {
      const from = (n - first) * this.count
      if (bytes.charCodeAt(from) === NOT_READ) continue
      const row = this.row(n)
      for (let i = 0; i < this.count; i += 1) row[i] = bytes.charCodeAt(from + i)
    }
    if (last <= this.last) return
    // The stretch it was in goes on from its average, as one reading.
    this.last = last
    this.sum.set(this.row(end))
    this.readings = 1
  }

  private get oldest(): number {
    return Math.max(0, this.newest - STRETCHES + 1)
  }

  private row(stretch: number): Uint8Array {
    const from = (stretch % STRETCHES) * this.count
    return this.loads.subarray(from, from + this.count)
  }

  /** Makes `stretch` the newest, with nothing read in it nor in those it skips. */
  private moveTo(stretch: number): void {
    for (let n = Math.max(this.newest + 1, stretch - STRETCHES + 1); n <= stretch; n += 1) this.row(n).fill(NOT_READ)
    this.newest = stretch
    this.sum.fill(0)
    this.readings = 0
  }
}
