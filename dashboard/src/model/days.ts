// What a host has received and sent each day, as the panel of its network shows it: today, yesterday and the
// last days added up, and a bar for each day. They are the days of whoever counts (src/daily-traffic.ts), by
// their number (src/days.ts): what day it is here has nothing to do with them.
import { DAYS_TOLD } from '../../../src/days.ts'
import type { DayTotals } from '../../../src/model.ts'
import type { Style } from '../charts/plan.ts'
import { NOTHING, placesOf, type Frame, type Slot, type Span } from '../charts/slots.ts'
import { amount, date } from '../text/figures.ts'
import { say } from '../text/index.ts'
import { hangingMarks, plainSpec, type Divided, type Toned } from './graph.ts'
import { noteOf, roundUp, type Chart, type Note, type Pair } from './view.ts'

/** What was received and sent, or null where nobody counted it. */
type Moved = readonly [received: number, sent: number] | null
export type Days = {
  title: Note
  /** Since when it is counted, when that is not all of the time there is a place for. */
  note: Note
  /** Both, with what tells one from the other: as in the graph of the traffic. */
  pair: Pair
  /** Each day, the oldest first; the last one is today, there. */
  days: { day: number; moved: Moved }[]
  /** Added up. */
  totals: Total[]
}
type Total = { name: string; moved: Moved }

/** How many days the totals are of, today among them. */
const WEEK = 7

/** `far`: they are counted from this computer. */
export function daysOf({ today, since, days: told }: DayTotals, pair: Pair, far: boolean): Days {
  const moved = new Map(told.map(([day, received, sent]) => [day, [received, sent] as const]))
  const days = Array.from({ length: DAYS_TOLD }, (_, i) => today - DAYS_TOLD + 1 + i).map((day) => ({ day, moved: moved.get(day) ?? null }))
  /** For how many days it has been counted, with those that are missing: no total goes further back. */
  const count = Math.min(DAYS_TOLD, today - since + 1)
  // Of one or two, today and yesterday say it all.
  const lasting = [...new Set([Math.min(WEEK, count), count])].filter((last) => last > 2)
  return {
    title: noteOf([say('block.byDay'), say(far ? 'why.byDay.ssh' : 'why.byDay')]),
    note: noteOf(count < DAYS_TOLD && say('days.since', { day: date(since) })),
    pair,
    days,
    totals: [
      { name: say('days.today'), moved: days.at(-1)!.moved },
      ...(count > 1 ? [{ name: say('days.yesterday'), moved: days.at(-2)!.moved }] : []),
      ...lasting.map((last) => addedUp(days.slice(-last)))
    ]
  }
}

/** Some days added up. A total is not said to be of more than those that were counted. */
function addedUp(days: Days['days']): Total {
  const all = days.flatMap(({ moved }) => (moved ? [moved] : []))
  const [counted, count] = [all.length, days.length]
  return {
    name: counted < count ? say('days.part', { counted, count }) : say('days.last', { count }),
    moved: counted > 0 ? all.reduce(([received, sent], one) => [received + one[0], sent + one[1]]) : null
  }
}

/** The days of a stretch that somebody has chosen in their graph: which they are, and what they come to; null for none, and
 *  once they are too long ago to be there. */
export type ChosenDays = { hours: string; time: Note; total: Total; heard: string }
export function chosenDays(all: Days, stretch: Span | null): ChosenDays | null {
  const { days } = all
  const places = stretch && placesOf(stretch, frameOf(days))
  if (!places) return null
  const chosen = days.slice(places[0], places[1] + 1)
  const [first, last] = [chosen[0]!, chosen.at(-1)!].map(({ day }) => date(day))
  const hours = first === last ? first! : `${first}-${last}`
  const total = addedUp(chosen)
  return { hours, time: noteOf(total.name), total, heard: wordsOf(all, { ...total, name: `${hours}, ${total.name}` }) }
}

/** The totals, with the day that is being read, by its place, instead of today; or while none is, the stretch that is
 *  chosen. */
export function totalsOf({ days, totals }: Days, at: number | null, chosen: ChosenDays | null = null): Days['totals'] {
  if (at === null && chosen) return [chosen.total, ...totals.slice(1)]
  const read = at === null || at === days.length - 1 ? null : days[at]!
  return read ? [{ name: date(read.day, true), moved: read.moved }, ...totals.slice(1)] : totals
}

/** One of both as text: "3.2 GB". */
export const movedOf = (moved: Moved, which: number): string => (moved ? amount(moved[which]!) : '–')

/** A day in words, for a screen reader. */
export function wordsOf({ pair }: Days, { name, moved }: Total): string {
  return say('graph.then', { span: name, value: moved ? pair.halves.map(({ title }, i) => `${title.text} ${amount(moved[i]!)}`).join(', ') : say('days.none') })
}

/** The least the top of a graph of what was moved in a day stands for, in bytes. */
const LEAST = 1e6
const frameOf = (days: Days['days']): Frame => ({ n: days.length, step: 1, start: days[0]!.day, end: days.at(-1)!.day + 1 })
/** The two graphs, the second hanging from the first, each in its own scale; and what is beside them. They are
 *  bars in every style: a day is an amount, and there is nothing between it and the next one. */
export function drawnOf({ days, pair }: Days): { specs: Toned[]; divided: Divided[]; marks: Chart['marks']; style: Style } {
  const tops = pair.halves.map((_, i) => roundUp(Math.max(LEAST, ...days.map(({ moved }) => moved?.[i] ?? 0))))
  const frame = frameOf(days)
  const slotOf = (value: number, at: number): Slot => ({ mean: value, pick: value, at })
  return {
    specs: pair.halves.map(({ tone }, i) => ({ ...plainSpec(NOTHING, { top: tops[i]!, boundless: true }), tone })),
    divided: pair.halves.map((_, i) => ({ frame, slots: days.map(({ day, moved }) => moved && slotOf(moved[i]!, day)) })),
    marks: hangingMarks(amount(tops[0]!), amount(tops[1]!)),
    style: 'bars'
  }
}

/** What a date takes, with the line before it, in px. */
const DATE_PX = 42
/** The dates under a graph `width` wide: those of its Mondays, or of one in so many where there is no room for
 *  them all, each where its day begins, in % of the width. */
export function datesOf({ days }: Days, width: number): { at: number; text: string }[] {
  if (width <= 0) return []
  const dayPx = width / days.length
  const every = WEEK * Math.ceil(DATE_PX / (WEEK * dayPx))
  // The 1st of January of 1970 was a Thursday.
  const last = days.length - 1 - ((days.at(-1)!.day + 3) % WEEK)
  return days.flatMap(({ day }, i) => ((last - i) % every === 0 && (days.length - i) * dayPx >= DATE_PX ? [{ at: (i / days.length) * 100, text: date(day) }] : []))
}
