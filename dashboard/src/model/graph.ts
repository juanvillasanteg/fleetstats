// A graph at the size it has on screen: its stretches of time, and what one of them says when it
// is read with the pointer or the keys.
import { GAP_MS, HISTORY_WINDOW_MS, PARTS_KNOWN } from '../../../src/history.ts'
import { DOT, slotsFor, type Look, type Spec, type Style } from '../charts/plan.ts'
import { endsAt, frameOf, highestIn, known, newestIn, slotsOf, type Frame, type Series, type Slot, type Span } from '../charts/slots.ts'
import type { Cores } from '../data/cores.ts'
import { clock } from '../text/figures.ts'
import { say } from '../text/index.ts'
import type { Part } from './host.ts'

const MINUTE = 60_000

/** A series to draw, and the component it has the colour of, unless it is that of where it is. */
export type Toned = Spec & { tone?: Part }

/** A series with nothing to warn of, out of a hundred. */
export const plainSpec = (series: Series, of: Partial<Spec> = {}): Spec => ({ series, top: 100, limit: null, alarm: false, fills: false, ...of })

export type Divided = { frame: Frame; slots: (Slot | null)[] }

/** The newest reading of a series: when it was taken, what it is and whether that is what the figure says. */
type Newest = { at: number; value: number; said: boolean }

/** Null for one from too long ago to be how it is now, and where there is only the average of its minute. */
function newestOf({ series, now: figure }: Spec, now: number): Newest | null {
  const { v, minutes = 0, last } = series
  const i = newestIn(v)
  if (i < 0) return null
  // One at the very end of a minute is in it.
  const at = last ?? endsAt(series, i)
  // What the history leaves out, as a memory that cannot be trusted, is not of that moment.
  const said = i === v.length - 1 ? (figure ?? null) : null
  const value = said ?? (i < minutes ? null : v[i]!)
  return value === null || now - at > GAP_MS ? null : { at, value, said: said !== null }
}

const endWith = ({ frame, slots }: Divided, slot: Slot | null, newest: number): Divided => ({ frame: { ...frame, newest }, slots: [...slots.slice(0, -1), slot] })

/** With its last stretch, which has not ended, as the newest reading: it says how it is now, and changes with
 *  each one, even before there is any in it. */
const endAtNewest = (divided: Divided, newest: Newest | null): Divided =>
  newest ? endWith(divided, { mean: newest.value, pick: newest.value, at: newest.at }, newest.at) : divided

/** The same with nothing to tell of how high it got. */
const level = (slots: readonly (Slot | null)[]): (Slot | null)[] => slots.map((slot) => slot && { ...slot, peak: undefined })

/** Whether there is anything to tell of how high it got in a stretch. What fills up has no peaks to speak of, and
 *  neither has a battery. Of what goes both ways, the highest is not the furthest from the middle. */
export const hasPeaks = ({ fills, charging, bothWays }: Spec): boolean => !(fills || charging || bothWays)

/** Whether what is over the bars of a graph is told: where they can have that, and something was read. */
export const namesPeaks = ({ peaks }: Look, specs: readonly Spec[]): boolean => peaks === true && specs.some((spec) => hasPeaks(spec) && spec.series.t.length > 0)

/** A series in as many stretches as its style draws in `width`. Bars and columns of pixels end with the newest
 *  reading, and a line gets to it by itself. */
export function divide(spec: Spec, style: Style, width: number, period: number, now: number): Divided {
  const frame = frameOf(period, slotsFor(style, width), now)
  const slots = slotsOf(spec.series, frame)
  const divided = { frame, slots: hasPeaks(spec) ? slots : level(slots) }
  return style === 'lines' ? divided : endAtNewest(divided, newestOf(spec, now))
}

const ALWAYS: readonly Span[] = [{ from: Number.NEGATIVE_INFINITY, to: Number.POSITIVE_INFINITY }]

/** The two halves of a graph of what goes both ways, each a graph of its own that begins in the middle: what
 *  goes in, in the green of a battery that charges, and what goes out, to be turned over. Where nothing does,
 *  that is said in the second one. `lit`, the stretch that is being read, has its mark in only one. */
export function waysOf(spec: Spec, { frame, slots }: Divided, style: Style, lit: number | null): { spec: Spec; divided: Divided; lit: number | null }[] {
  return [1, -1].map((way) => {
    const along = (value: number): number => Math.max(0, value * way)
    const isHere = (slot: Slot | null | undefined): boolean => Boolean(slot) && (style === 'bars' ? slot!.mean : slot!.pick) > 0 === way > 0
    // A line gets to the middle, where the other half goes on with it.
    const isBeside = (k: number): boolean => style === 'lines' && (isHere(slots[k - 1]) || isHere(slots[k + 1]))
    const { t, v } = spec.series
    return {
      spec: { ...spec, series: { t, v: v.map((value) => (known(value) ? along(value) : value)) }, ...(way > 0 && { charging: ALWAYS }) },
      lit: style === 'lines' && lit !== null && !isHere(slots[lit]) ? null : lit,
      divided: { frame, slots: slots.map((slot, k) => slot && (isHere(slot) || isBeside(k) ? { ...slot, mean: along(slot.mean), pick: along(slot.pick) } : null)) }
    }
  })
}

/** How much of the height is for the first of two series, the other one hanging from it: what comes in
 *  has more room than what goes out. */
export const HANGS_AT = 0.6
/** What is beside two such graphs: the top of each, and the zero they share. */
export const hangingMarks = (top: string, bottom: string): { at: number; text: string }[] => [{ at: 100, text: top }, { at: (1 - HANGS_AT) * 100, text: '0' }, { at: 0, text: bottom }]

const averages = ({ t, v, minutes, read }: Series): Series => ({ t, v, minutes, read })

/** The moments a series is drawn by: when the reading that stands out in each stretch was taken, by its place
 *  in the series, and the last one before all of them. */
function momentsOf({ t, v }: Series, slots: readonly (Slot | null)[], frame: Frame): number[] {
  const out: number[] = []
  let i = t.length - 1
  for (let k = slots.length - 1; k >= 0; k -= 1) {
    const at = slots[k]?.at
    if (at === undefined) continue
    while (i >= 0 && t[i]! > at) i -= 1
    if (t[i] === at && known(v[i])) out.unshift(i)
  }
  while (i >= 0 && !(t[i]! <= frame.start && known(v[i]))) i -= 1
  return i < 0 ? out : [i, ...out]
}

/** What there is of a part of `whole`. */
const partOf = (whole: number, part: number, at: number): Slot => ({ mean: part, pick: part, at, whole })

/** Two parts and their whole with the newest reading of the whole in their last stretch. The first part is what
 *  the second leaves of it, for its own figure is rounded. If they were not known in that reading, there is only
 *  the whole; and while there is no whole, each one has its own newest. */
function endTogether(divided: Divided[], newest: readonly (Newest | null)[]): Divided[] {
  const [first, second, whole] = newest
  if (!whole) return divided[2]!.slots.at(-1) ? divided : divided.map((one, k) => endAtNewest(one, newest[k]!))
  const { at, value, said } = whole
  const slotOf = (part: number): Slot => partOf(value, part, at)
  // The history may not have the reading of the figures yet: they are all of one or of the other.
  const isOfIt = (part: Newest | null | undefined): part is Newest => part?.at === at && part.said === said
  const parts = isOfIt(first) && isOfIt(second) ? [slotOf(value - second.value), slotOf(second.value)] : [null, null]
  return [...parts, slotOf(value)].map((slot, k) => endWith(divided[k]!, slot, at))
}

/** What two parts of `sum` were in the stretches of time where it was read, each by its place and that of the
 *  stretch: all that `whole` comes to in it, shared out as while they were known, or null where that is too
 *  little of it. */
function sharesOf(sum: Series, parts: readonly Series[], isApart: readonly boolean[], whole: readonly (Slot | null)[], frame: Frame): (part: number, k: number) => Slot | null {
  const averaged = (valueAt: (i: number) => number | null | undefined): (Slot | null)[] => slotsOf({ ...averages(sum), v: sum.v.map((_, i) => valueAt(i)) }, frame)
  // For how much of the time that the whole is known they are too, if not for all of it, and what it was then.
  const share = sum.v.some((value, i) => known(value) && !isApart[i]) ? averaged((i) => (known(sum.v[i]) ? Number(isApart[i]) : null)) : null
  const then = share ? averaged((i) => (isApart[i] ? sum.v[i] : null)) : whole
  const along = parts.map(({ v }) => averaged((i) => (isApart[i] ? v[i] : null)))
  return (part, k) => {
    const { mean, at } = whole[k]!
    if (share && share[k]!.mean < PARTS_KNOWN) return null
    const was = then[k]!.mean
    // Of one that did nothing but while they were not known, there is no saying how it is shared out.
    return was === 0 && mean > 0 ? null : partOf(mean, mean && mean * (along[part]![k]!.mean / was), at)
  }
}

/** Each series of a graph at the size it has on screen. A third one is what the first two add up to, read at the
 *  same moments: then each is its average alone, and a line goes through all of them where it does through the
 *  whole. What stands out in one does not in the others, and a part could come to more than the whole. Where the
 *  whole is not known, a part that is has its own. Where the parts are not known at some moment of it, a bar shares
 *  out all that it comes to as while they were, unless that is too little of it; and a line and a column of pixels,
 *  which are of a moment, have parts if they are known at that. */
export function divideAll(specs: readonly Spec[], style: Style, width: number, period: number, now: number): Divided[] {
  const sum = specs[2]?.series
  if (!sum) return specs.map((spec) => divide(spec, style, width, period, now))
  const frame = frameOf(period, slotsFor(style, width), now)
  const parts = specs.slice(0, 2).map(({ series }) => series)
  // How high each got in a minute was at a moment of its own: they only add up in their averages.
  const averaged = (series: Series): (Slot | null)[] => level(slotsOf(averages(series), frame))
  const whole = averaged(sum)
  const alone = whole.includes(null) ? parts.map(averaged) : []
  const isApart = sum.t.map((_, i) => known(sum.v[i]) && parts.every(({ v }) => known(v[i])))
  const moments = momentsOf(sum, whole, frame)
  const times = moments.map((i) => sum.t[i]!)
  const isRead = new Set(times)
  /** What something was at in the moments that the whole is drawn by, and from one to the next, as the whole. */
  const drawnBy = (valueAt: (i: number) => number | null | undefined): (Slot | null)[] => slotsOf({ t: times, v: moments.map(valueAt) }, frame)
  const picks = parts.map(({ v }) => drawnBy((i) => v[i]))
  const isTold = drawnBy((i) => Number(isApart[i])).map((slot) => slot?.pick === 1)
  const inBar = style === 'bars' ? sharesOf(sum, parts, isApart, whole, frame) : null
  const partIn = (i: number, k: number): Slot | null => {
    const slot = whole[k]
    if (!slot) return alone[i]![k]!
    // Of a stretch with no reading there is no more than what is drawn in it.
    if (inBar && isRead.has(slot.at)) return inBar(i, k)
    return isTold[k] ? partOf(slot.pick, picks[i]![k]!.pick, slot.at) : null
  }
  const divided = [...parts.map((_, i) => whole.map((_, k) => partIn(i, k))), whole].map((slots): Divided => ({ frame, slots }))
  return style === 'lines' ? divided : endTogether(divided, specs.map((spec) => newestOf(spec, now)))
}

/** The same with how high each of its bars got, to be drawn over it: also over the newest reading, if there has been
 *  more in its stretch. Of two parts it is of what they come to; where that is not known, of the one that is. There is
 *  none while what was before is on its way: nothing is told of all that time, and the top of the graph may be under it. */
export function withPeaks(specs: readonly Spec[], divided: readonly Divided[]): Divided[] {
  return divided.map((one, i) => {
    const spec = specs[i]!
    if (!hasPeaks(spec) || spec.series.awaited) return one
    const whole = i < 2 ? divided[2]?.slots : undefined
    const highs = highestIn(spec.series, one.frame)
    return { ...one, slots: one.slots.map((slot, k) => (slot && !whole?.[k] && highs[k]! > slot.mean ? { ...slot, high: highs[k]! } : slot)) }
  })
}

/** What is drawn of two parts and their whole, from the back to the front: the whole, or the second one
 *  alone where the first is not known; the first one over it; and `alone`, the whole where neither part is
 *  told from the other, if there is any such stretch. A line goes to that from the stretches at its sides. */
export function layersOf([first, second, whole]: readonly Divided[], style: Style): { behind: Divided; front: Divided; alone: Divided | null } {
  const isApart = whole!.slots.map((_, k) => Boolean(first!.slots[k] ?? second!.slots[k]))
  const isAlone = whole!.slots.map((slot, k) => slot !== null && !isApart[k])
  const alone = whole!.slots.map((slot, k) => (isAlone[k] || (style === 'lines' && (isAlone[k - 1] || isAlone[k + 1])) ? slot : null))
  return {
    behind: { frame: whole!.frame, slots: whole!.slots.map((slot, k) => (isApart[k] ? (slot ?? (first!.slots[k] ? null : second!.slots[k]!)) : null)) },
    front: first!,
    alone: alone.some(Boolean) ? { frame: whole!.frame, slots: alone } : null
  }
}

/** The reads of two parts of a percentage, and of the whole, so that they add up as they are shown:
 *  rounding each on its own, they could come to another. */
export function addUp(reads: Read[]): Read[] {
  const [first, second, whole] = reads
  if (typeof first?.value !== 'number' || typeof second?.value !== 'number' || typeof whole?.value !== 'number') return reads
  return [{ ...first, value: Math.round(whole.value) - Math.round(second.value) }, second, whole]
}

/** `value` is null where nothing was read. `when` is the stretch a bar stands for ("13:44-13:46"),
 *  or the moment of the reading a line goes through or the last bar is of; `peak`, the highest in a bar's
 *  stretch; `at`, when what is drawn there was read. */
export type Read = { value: number | null; peak: number | null; when: string; at: number | null }

/** When what is read of a graph was: of the whole, whose moment its parts may not have, or of the first of two
 *  with none. */
export const whenOf = (reads: readonly Read[]): string => (reads[2] ?? reads[0]!).when

export function readAt({ frame, slots }: Divided, style: Style, k: number): Read {
  const slot = slots[k] ?? null
  const at = slot?.at ?? null
  const isNewest = isOfNewest(frame, k)
  // Of a time longer than the half hour, there is no saying in which second of a minute it was.
  if (style !== 'bars' && slot && !isNewest) return { value: slot.pick, peak: null, when: clock(slot.at, frame.step < MINUTE && frame.end - frame.start <= HISTORY_WINDOW_MS), at }
  return { value: slot?.mean ?? null, peak: slot?.peak ?? null, when: spanOf(frame, k), at }
}

const isOfNewest = ({ n, newest }: Frame, k: number): boolean => newest !== undefined && k === n - 1

/** Of when is what is drawn in a stretch of time: "13:44-13:46", or when it starts, with its seconds, if it is
 *  short; and of the newest reading, the moment it was taken. */
export function spanOf(frame: Frame, k: number): string {
  if (isOfNewest(frame, k)) return clock(frame.newest!, true)
  const { start, step } = frame
  const from = start + k * step
  return step < MINUTE ? clock(from, true) : `${clock(from)}-${clock(from + step)}`
}

/** What the map of the cores has in each of its `n` columns: how busy each one was, and in the last one how
 *  busy it is now (`loads`). */
export function divideCores(cores: Cores | null, loads: readonly number[], n: number, period: number, now: number): { frame: Frame; columns: (readonly number[] | null)[] } {
  const frame = frameOf(period, n, now)
  const columns = cores?.columns(frame) ?? []
  if (!cores || now - cores.last > GAP_MS) return { frame, columns }
  return { frame: { ...frame, newest: cores.last }, columns: [...columns.slice(0, -1), loads] }
}

/** What a battery will hold if it goes on as the system says: `level` now, and `to` when it gets there. */
export type Estimate = { level: number; to: number; at: number; charging: boolean }

/** An estimate as more of a graph whose `period` is `width` wide, in stretches of the same kind. It is
 *  drawn until it gets there, but in no more room than what has been. */
export function divideEstimate({ level, to, at, charging }: Estimate, top: number, style: Style, width: number, period: number, now: number): { spec: Spec; divided: Divided } {
  const until = Math.min(at, now + period)
  const share = (until - now) / period
  const n = style === 'pixels' ? slotsFor(style, width * share) : Math.max(1, Math.round(slotsFor(style, width) * share))
  const levelAt = (t: number): number => level + ((to - level) * (t - now)) / (at - now)
  const frame = { n, step: (until - now) / n, start: now, end: until }
  const slots = Array.from({ length: n }, (_, k): Slot => {
    const t = now + (k + 0.5) * frame.step
    return { mean: levelAt(t), pick: levelAt(t), at: t }
  })
  const spec = plainSpec({ t: [until], v: [levelAt(until)] }, { top, charging: charging ? [{ from: now, to: until }] : [] })
  return { spec, divided: { frame, slots } }
}

/** A hole at the start of a graph smaller than this part of it is hardly seen. */
const LEAST_HOLE = 0.05
/** The name of a graph for a screen reader: with `since` when there is anything in it, if it is of less than its
 *  `period`. Whoever sees it has the hole. */
export const labelOf = (label: string, since: number | null | undefined, period: number, now: number): string =>
  since && now - since < period * (1 - LEAST_HOLE) ? say('graph.label.since', { label, at: clock(since) }) : label

/** What an hour takes, with the line before it. */
const HOUR_PX = 34

/** The hours under a graph `width` wide: where each one is, in % of the width. `ahead`: how much more there is
 *  after it, with an hour of its own at the end. */
export function hoursOf(style: Style, width: number, period: number, now: number, ahead = 0): { at: number; text: string }[] {
  const { start, end } = frameOf(period, slotsFor(style, width), now)
  const least = period <= 5 * MINUTE ? MINUTE : period / 3
  // As many as there is room for, one beside another.
  const every = least * Math.max(1, Math.ceil(HOUR_PX / ((least / (end - start)) * Math.max(1, width))))
  const out: { at: number; text: string }[] = []
  // By the clock of where the person is, whose hours can begin at any quarter of one here, and which can change
  // on the way: then an hour is not there, or comes twice and is said once.
  const said = new Set<number>()
  const step = Math.min(least, 5 * MINUTE)
  for (let t = Math.ceil(start / step) * step; t < end; t += step) {
    const local = t - new Date(t).getTimezoneOffset() * MINUTE
    if (local % every || said.has(local)) continue
    said.add(local)
    out.push({ at: ((t - start) / (end - start)) * 100, text: clock(t) })
  }
  // The last one may have no room for its text.
  const room = 100 - (HOUR_PX + (ahead && Math.max(0, HOUR_PX + 4 - ahead))) / Math.max(1, width) * 100
  return out.filter(({ at }) => at < room)
}

const RISING = [14, 22, 17, 33, 27, 44, 38, 56, 47, 62, 55, 71, 90, 94]
/** What the samples of the settings draw: something that ends over its limit. */
export const DEMO: Spec = plainSpec({ t: RISING.map((_, k) => k + 0.5), v: RISING }, { limit: 85 })

/** How high each of its bars got. */
const PEAKS = [21, 39, 25, 44, 36, 60, 49, 76, 56, 71, 82, 80, 97, 99]

/** The sample in as many stretches as the style draws in `width`. */
export function divideDemo(style: Style, width: number, peaks = false): Divided {
  const { t, v } = DEMO.series
  const frame = frameOf(t.length, style === 'pixels' ? slotsFor(style, width) : t.length, t.length)
  // With a reading from before, for there to be no gap at its start.
  const slots = slotsOf({ t: [0, ...t], v: [v[0], ...v] }, frame)
  return { frame, slots: peaks ? slots.map((slot, k) => slot && { ...slot, high: PEAKS[k]! }) : slots }
}

/** Where the sample goes from each of `count` colours to the next one, in px from its left: between two
 *  bars, or two columns of pixels, which start at its right. */
export function demoEdges(count: number, style: Style, width: number): number[] {
  return Array.from({ length: count - 1 }, (_, i) => {
    const bar = Math.round(((i + 1) / count) * RISING.length) / RISING.length
    if (style !== 'pixels') return Math.round(bar * width)
    const columns = slotsFor(style, width)
    return Math.round(width - (columns - Math.round(bar * columns)) * DOT - 0.5)
  })
}
