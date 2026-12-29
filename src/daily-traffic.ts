// How much a computer has received and sent each day: this one, and each host read over SSH, which has
// nothing installed to do it. A paired host counts its own, and says it in a beacon now and then (`td` in
// src/beacon.ts).
//
// What is added up is how far the counters of the adapter in use have gone since the reading before, never a
// speed by a time. They go back to zero when the computer starts, and can when it sleeps or the network does;
// some say anything for a moment; and what goes through a VPN goes through the adapter under it too. So:
//   - a reading is only compared with the one before it, and with another of the same computer and adapter:
//     what an adapter did while another was in use was counted there, and coming back to it begins again from
//     where it is; and an alias or an address of SSH can take to another computer from one reading to the next
//   - counters that have gone back begin again from where they are; if the computer has started again, all that
//     they say is new. Where they are past what they were, only the difference is counted, also if it has
//     started: what says so is for how long it has been on, and some computers take that from their clock
//   - it is added once the reading after it goes on from there, so that one that jumps is left out
//   - if the clock was put back since the one before, nobody knows when that was
// Each of these can count less than there was, mostly that of some seconds, and none counts anything twice. The
// adapter in use is not looked for with every reading: when it is another one, what that one has moved since is
// missing.
//
// While Orca is closed the counters go on. Opened again on the same day, what they have gone up is of that
// day. With a midnight on the way nobody knows how much was before it, and it is left out.
//
// A day is one of the calendar of whoever counts, where it is when it reads: this computer for the hosts over
// SSH, which do not say theirs, and each paired host its own. It is kept by its date, and what was counted on
// one stays there whatever the clock does later, or wherever the computer goes.
//
// What is kept is that pair of figures for each day (DAYS_KEPT) and the last reading, to go on from it, in the
// store Orca gives each plugin. No program, no address and no name: of the adapter, and of who a host over SSH
// is, a mark that only tells one from another. Orca writes all of a plugin's store each time, so that is every
// SAVE_MS and when the worker stops. A computer that is cut off loses what it moved since the last time; if
// only Orca is, nothing, because the counters have it. Orca writes it whole or not at all. If it cannot
// understand it any more it is empty, and the days begin again; if it only does not answer, nothing is written
// until it has. A host is taken out when the person takes it out, and never for not being known just now.
import { lastEntries } from './bounds.ts'
import { DAYS_TOLD, dayOf } from './days.ts'
import { GAP_MS } from './history.ts'
import { Kept, markOf, type Store } from './kept.ts'
import type { Counted, DayTotals } from './model.ts'
import { record } from './parse.ts'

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

/** What the counters said, `when` by this computer's clock, and for how long theirs had been on. `who` and `of`
 *  are the marks of the computer, when it is read over SSH, and of its adapter. */
type Seen = { who: string; of: string; rx: number; tx: number; when: number; up: number }
type Moved = { day: number; rx: number; tx: number }

/** What was moved from a reading to a later one, and on which day; null when that cannot be known. */
function between(from: Seen, to: Seen): Moved | null {
  if (from.who !== to.who) return null
  const started = to.up < from.up - STARTED_MARGIN_S
  const goesOn = from.of === to.of && to.rx >= from.rx && to.tx >= from.tx
  if (!goesOn && !started) return null
  const [rx, tx] = goesOn ? [to.rx - from.rx, to.tx - from.tx] : [to.rx, to.tx]
  const since = started ? to.when - to.up * 1_000 : from.when
  const lasted = to.when - since
  if (lasted < 0 || Math.max(rx, tx) > (FASTEST / 1_000) * Math.max(LEAST_MS, lasted)) return null
  const day = dayOf(to.when)
  // Of some seconds around midnight it is not worth asking.
  return dayOf(since) === day || lasted <= GAP_MS ? { day, rx, tx } : null
}

const isAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0

/** The days in what was kept, leaving out only what is not one. */
function daysIn(value: unknown): Map<number, [rx: number, tx: number]> {
  const days = new Map<number, [rx: number, tx: number]>()
  for (const row of lastEntries(value, DAYS_KEPT)) {
    const [day, rx, tx] = lastEntries(row, 3)
    if (isAmount(day) && isAmount(rx) && isAmount(tx)) days.set(day, [rx, tx])
  }
  return days
}

function seenIn(value: unknown): Seen | null {
  const { who, of, rx, tx, when, up } = record(value)
  return typeof who === 'string' && typeof of === 'string' && isAmount(rx) && isAmount(tx) && isAmount(when) && isAmount(up) ? { who, of, rx, tx, when, up } : null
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

export type DailyTrafficDeps = {
  storage: Store
  /** The clock of this computer, whose days they are. */
  now: () => number
  log: (message: string) => void
}

export class DailyTraffic {
  private readonly deps: DailyTrafficDeps
  private readonly counts = new Map<string, Count>()
  private readonly kept: Kept

  constructor(deps: DailyTrafficDeps) {
    this.deps = deps
    this.kept = new Kept({
      storage: deps.storage,
      key: KEY,
      take: (id, count) => {
        const { days, from } = record(count)
        this.countOf(id).resume(daysIn(days), seenIn(from))
      },
      give: () => [...this.counts].map(([id, { days, from }]) => [id, { days: [...days].map(([day, [rx, tx]]) => [day, rx, tx]), from }]),
      failed: () => deps.log('the traffic of each day could not be read or written')
    })
  }

  today(): number {
    return dayOf(this.deps.now())
  }

  /** Adds a reading of host `id`. */
  see(id: string, { who = '', netCount, uptimeSec }: Counted): void {
    if (!netCount) return
    const { of, rx, tx, at } = netCount
    this.countOf(id).see({ who: who && markOf(who), of: markOf(of), rx, tx, when: this.deps.now(), up: uptimeSec }, at)
    this.kept.touch()
  }

  /** What it has moved each day; null while nothing has been counted. */
  of(id: string): DayTotals | null {
    return this.counts.get(id)?.told(this.today()) ?? null
  }

  /** Host `id` is `to` from now on, and what it had is of that one, unless it has a count of its own: they are
   *  the same computer, and what was moved would be there twice. */
  move(id: string, to: string): void {
    const count = this.counts.get(id)
    if (!count) return
    this.counts.delete(id)
    if (!this.counts.has(to)) this.counts.set(to, count)
    this.kept.touch()
  }

  /** The person does not want host `id` read any more: what it had goes, here and in the store. */
  forget(id: string): Promise<void> {
    this.counts.delete(id)
    return this.kept.forget(id)
  }

  load(): Promise<void> {
    return this.kept.load()
  }

  save(): Promise<void> {
    return this.kept.save()
  }

  private countOf(id: string): Count {
    let count = this.counts.get(id)
    if (!count) this.counts.set(id, (count = new Count()))
    return count
  }
}
