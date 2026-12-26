// How much a computer has received and sent each day: this one, and each host read over SSH, which has
// nothing installed to do it. A paired host counts its own, and says it in a beacon now and then (`td` in
// src/beacon.ts).
//
// What is added up is how far the counters of the adapter in use have gone since the reading before, never a
// speed by a time. They go back to zero when the computer starts, and can when it sleeps or the network does;
// some say anything for a moment; and what goes through a VPN goes through the adapter under it too. So:
//   - a reading is only compared with the one before it, and with another of the same adapter: what one did
//     while another was in use was counted there, and coming back to it begins again from where it is
//   - counters that have gone back begin again from where they are; after the computer has started again, all
//     that they say is new
//   - it is added once the reading after it goes on from there, so that one that jumps is left out
// Each of these can miss what there was between two readings, some seconds. None counts anything twice.
//
// While Orca is closed the counters go on. Opened again on the same day, what they have gone up is of that
// day. With a midnight on the way nobody knows how much was before it, and it is left out.
//
// A day is one of the calendar of whoever counts, where it is when it reads: this computer for the hosts over
// SSH, which do not say theirs, and each paired host its own. It is kept by its date, and what was counted on
// one stays there whatever the clock does later, or wherever the computer goes.
//
// What is kept is that pair of figures for each day (DAYS_KEPT) and the last reading, to go on from it, in the
// store Orca gives each plugin. No program, no address and no name: of the adapter, a mark that only tells it
// from another. Orca writes all of a plugin's store each time, so that is every SAVE_MS and when the worker
// stops. A computer that is cut off loses what it moved since the last time; if only Orca is, nothing, because
// the counters have it. Orca writes it whole or not at all, but takes one it cannot understand for an empty
// one. So the days that are over have a second copy in the plugin's settings, as the hosts over SSH do
// (src/ssh-hosts.ts), which is written once a day: that file has what the person chose, and is better left
// alone.
import { createHash } from 'node:crypto'
import { isEnvironmentId } from './bounds.ts'
import { DAYS_TOLD, GAP_MS } from './history.ts'
import type { DayTotals, LocalSample } from './model.ts'
import { record } from './parse.ts'
import type { SshStore } from './ssh-hosts.ts'

/** The days with something that are kept. More than are told, for a clock that was wrong for some days not to
 *  take their place. */
export const DAYS_KEPT = 40
export const SAVE_MS = 5 * 60_000
/** Faster than any adapter there is, in bytes a second (400 Gbit/s): counters that go further have jumped. */
const FASTEST = 5e10
/** The most there can be of a day, at that speed. */
export const DAY_MAX_BYTES = FASTEST * 86_400
/** For how long at that speed they can have gone, at the least: readings can come very close together. */
const LEAST_MS = 5_000
/** A computer has started again when it has been on for less than it had, by more than this: some work it out
 *  from a clock that is set right now and then. */
const STARTED_MARGIN_S = 60

const KEY = 'traffic'
const COPY_KEY = 'trafficCopy'

/** The day it is at `at` where this computer is, by its number since 1970. Those of a calendar, whatever they
 *  last: one is of 23 hours and another of 25 where the clock changes. */
export const dayOf = (at: number): number => Math.floor((at - new Date(at).getTimezoneOffset() * 60_000) / 86_400_000)

/** What the counters said, `when` by this computer's clock, and for how long theirs had been on. */
type Seen = { of: string; rx: number; tx: number; when: number; up: number }
type Moved = { day: number; rx: number; tx: number }

/** What was moved from a reading to a later one, and on which day; null when that cannot be known. */
function between(from: Seen, to: Seen): Moved | null {
  const started = to.up < from.up - STARTED_MARGIN_S
  const goesOn = from.of === to.of && to.rx >= from.rx && to.tx >= from.tx
  if (!goesOn && !started) return null
  const [rx, tx] = goesOn ? [to.rx - from.rx, to.tx - from.tx] : [to.rx, to.tx]
  const since = started ? to.when - to.up * 1_000 : from.when
  const most = (FASTEST / 1_000) * Math.max(LEAST_MS, to.when - since)
  if (rx > most || tx > most) return null
  const day = dayOf(to.when)
  // Of some seconds around midnight it is not worth asking.
  return dayOf(since) === day || to.when - since <= GAP_MS ? { day, rx, tx } : null
}

/** What tells an adapter from another, without its name. */
const markOf = (adapter: string): string => createHash('sha256').update(adapter).digest('hex').slice(0, 8)

const isAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

/** The days in what was kept, leaving out only what is not one. */
function daysIn(value: unknown): Map<number, [rx: number, tx: number]> {
  const rows = Array.isArray(value) ? value.slice(-DAYS_KEPT) : []
  return new Map(rows.flatMap((row) => (Array.isArray(row) && row.slice(0, 3).every(isAmount) && row.length >= 3 ? [[row[0], [row[1], row[2]]] as [number, [number, number]]] : [])))
}

function seenIn(value: unknown): Seen | null {
  const { of, rx, tx, when, up } = record(value)
  return typeof of === 'string' && isAmount(rx) && isAmount(tx) && isAmount(when) && isAmount(up) ? { of, rx, tx, when, up } : null
}

/** What one computer has moved. */
class Count {
  /** In the order they came, so that the first is the one that has been here the longest, right or wrong. */
  days = new Map<number, [rx: number, tx: number]>()
  /** The last reading whose amount is in `days`, and the one after it, which is not yet. */
  from: Seen | null = null
  private last: Seen | null = null
  /** When its adapter was last read, by the clock of its reader. */
  private readAt = Number.NaN

  /** Adds a reading. One that is told again, because the next one failed, is none. */
  see(seen: Seen, readAt: number): void {
    if (readAt === this.readAt) return
    this.readAt = readAt
    const { from, last } = this
    this.last = seen
    if (!last) return
    const moved = from && between(from, last)
    if (moved && between(last, seen)) this.add(moved)
    // This one goes on from the one before `last`, and not from it: that one was not true.
    else if (from && between(from, seen)) return
    this.from = last
  }

  private add({ day, rx, tx }: Moved): void {
    const [received, sent] = this.days.get(day) ?? [0, 0]
    this.days.set(day, [received + rx, sent + tx])
    if (this.days.size > DAYS_KEPT) this.days.delete(this.days.keys().next().value!)
  }

  /** Goes on from what was kept: before anything is counted or, if it could not be read until now, after. */
  resume(days: Count['days'], from: Seen | null): void {
    const own = this.days
    this.days = days
    for (const [day, [rx, tx]] of own) this.add({ day, rx, tx })
    this.from ??= from
  }

  told(today: number): DayTotals | null {
    const known = [...this.days].filter(([day]) => day <= today && day > today - DAYS_KEPT).sort(([a], [b]) => a - b)
    const days = known.filter(([day]) => day > today - DAYS_TOLD).map(([day, [rx, tx]]): DayTotals['days'][number] => [day, rx, tx])
    return days.length > 0 ? { today, since: known[0]![0], days } : null
  }
}

export type DailyTrafficDeps = SshStore & {
  /** The clock of this computer, whose days they are. */
  now: () => number
  /** Whether a host is still one to count. */
  isKept: (id: string) => boolean
  log: (message: string) => void
}

export class DailyTraffic {
  private readonly deps: DailyTrafficDeps
  private readonly counts = new Map<string, Count>()
  /** What was kept has been read. Until then nothing is written, which would take its place. */
  private read = false
  /** There is something that is not written. */
  private changed = false
  /** The newest day there is in the second copy. */
  private copied = -1
  /** One thing after another. */
  private turn: Promise<void> = Promise.resolve()

  constructor(deps: DailyTrafficDeps) {
    this.deps = deps
  }

  today(): number {
    return dayOf(this.deps.now())
  }

  /** Adds a reading of host `id`. */
  see(id: string, { netCount, uptimeSec }: Pick<LocalSample, 'netCount' | 'uptimeSec'>): void {
    if (!netCount) return
    const { of, rx, tx, at } = netCount
    this.countOf(id).see({ of: markOf(of), rx, tx, when: this.deps.now(), up: uptimeSec }, at)
    this.changed = true
  }

  /** What it has moved each day; null while nothing has been counted. */
  of(id: string): DayTotals | null {
    return this.counts.get(id)?.told(this.today()) ?? null
  }

  /** What host `id` had is of `to` from now on, unless that one has a count of its own: they are the same
   *  computer, and it would be there twice. Whether it is. */
  move(id: string, to: string): boolean {
    const count = this.counts.get(id)
    if (!count || this.counts.has(to)) return false
    this.counts.delete(id)
    this.counts.set(to, count)
    this.changed = true
    return true
  }

  /** Reads what was kept. What cannot be read now is read before anything is written. */
  load(): Promise<void> {
    return this.next(() => this.resume())
  }

  save(): Promise<void> {
    return this.next(() => this.write())
  }

  private next(job: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(job).catch(() => this.deps.log('the traffic of each day could not be read or written'))
    return this.turn
  }

  private countOf(id: string): Count {
    let count = this.counts.get(id)
    if (!count) this.counts.set(id, (count = new Count()))
    return count
  }

  private async resume(): Promise<void> {
    if (this.read) return
    const [kept, copy] = (await Promise.all([this.deps.storage.get(KEY), this.deps.settings.get(COPY_KEY)])).map(record) as [Record<string, unknown>, Record<string, unknown>]
    this.read = true
    for (const id of new Set([...Object.keys(copy), ...Object.keys(kept)])) {
      if (!isEnvironmentId(id)) continue
      const { days, from } = record(kept[id])
      const over = daysIn(copy[id])
      this.copied = Math.max(this.copied, ...over.keys())
      this.countOf(id).resume(new Map([...over, ...daysIn(days)]), seenIn(from))
    }
  }

  private async write(): Promise<void> {
    await this.resume()
    for (const id of this.counts.keys()) if (!this.deps.isKept(id)) this.changed = this.counts.delete(id)
    if (!this.changed) return
    this.changed = false
    const all = [...this.counts].map(([id, { days, from }]) => ({ id, days: [...days].map(([day, moved]) => [day, ...moved]), from }))
    try {
      await this.deps.storage.set(KEY, Object.fromEntries(all.map(({ id, days, from }) => [id, { days, from }])))
    } catch (error) {
      this.changed = true
      throw error
    }
    const today = this.today()
    const over = all.map(({ id, days }) => ({ id, days: days.filter(([day]) => day! < today) }))
    const newest = Math.max(-1, ...over.flatMap(({ days }) => days.map(([day]) => day!)))
    if (newest <= this.copied) return
    await this.deps.settings.set(COPY_KEY, Object.fromEntries(over.map(({ id, days }) => [id, days])))
    this.copied = newest
  }
}
