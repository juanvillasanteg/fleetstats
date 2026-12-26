// A graph at the size it has on screen: its stretches of time, and what one of them says when it
// is read with the pointer or the keys.
import { GAP_MS, HISTORY_WINDOW_MS } from '../../../src/history.ts'
import { DOT, slotsFor, type Spec, type Style } from '../charts/plan.ts'
import { frameOf, known, placeIn, slotsOf, type Frame, type Series, type Slot } from '../charts/slots.ts'
import type { Cores } from '../data/cores.ts'
import { clock } from '../text/figures.ts'
import { say } from '../text/index.ts'
import type { Part } from './host.ts'

const MINUTE = 60_000

/** A series to draw, and the component it has the colour of, unless it is that of where it is. */
export type Toned = Spec & { tone?: Part }

/** A series with nothing to warn of, out of a hundred. */
export const plainSpec = (series: Series, of: Partial<Spec> = {}): Spec => ({ series, top: 100, limit: null, alarm: false, fills: false, ...of })

/** `newest`: when the newest reading was, if the last stretch is of it alone and not of all there was in it. */
export type Divided = { frame: Frame; slots: (Slot | null)[]; newest?: number }

/** The newest reading of a series: its place, when it was taken and what it is. */
type Newest = { i: number; at: number; value: number }

/** Null for one from too long ago to be how it is now, and where there is only the average of its minute. */
function newestOf({ series: { t, v, minutes = 0, last }, now: figure }: Spec, now: number): Newest | null {
  let i = t.length - 1
  while (i >= 0 && !known(v[i])) i -= 1
  if (i < 0) return null
  // One at the very end of a minute is in it, and that is told by its middle.
  const at = last ?? (i < minutes ? t[i]! + MINUTE / 2 : t[i]!)
  const value = figure ?? (i < minutes ? null : v[i]!)
  return value === null || now - at > GAP_MS ? null : { i, at, value }
}

const endWith = ({ frame, slots }: Divided, slot: Slot | null, newest: number): Divided => ({ frame, slots: [...slots.slice(0, -1), slot], newest })

/** With its last stretch, which has not ended, as the newest reading: it says how it is now, and changes with
 *  each one. How high it got in it so far is still there. One in which nothing is drawn stays so. */
function endAtNewest(divided: Divided, newest: Newest | null): Divided {
  const last = divided.slots.at(-1)
  if (!last || !newest) return divided
  const { at, value } = newest
  const own = at > divided.frame.end - divided.frame.step
  return endWith(divided, { mean: value, peak: own ? Math.max(last.peak, value) : value, pick: value, at }, at)
}

/** With nothing over its averages. */
const level = (divided: Divided): Divided => ({ ...divided, slots: divided.slots.map((slot) => slot && { ...slot, peak: slot.mean }) })

/** A series in as many stretches as its style draws in `width`. Bars and columns of pixels end with the newest
 *  reading, and a line gets to it by itself. What fills up has no peaks to speak of, and neither has a
 *  battery, beside what is only estimated: a faint one would pass for more of that. */
export function divide(spec: Spec, style: Style, width: number, period: number, now: number): Divided {
  const frame = frameOf(period, slotsFor(style, width), now)
  const whole: Divided = { frame, slots: slotsOf(spec.series, frame) }
  const divided = style === 'lines' ? whole : endAtNewest(whole, newestOf(spec, now))
  return spec.fills || spec.charging ? level(divided) : divided
}

/** How much of the height is for the first of two series, the other one hanging from it: what comes in
 *  has more room than what goes out. */
export const HANGS_AT = 0.6

const averages = ({ t, v, minutes }: Series): Series => ({ t, v, minutes })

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

/** In which stretches both parts are known whenever the whole is: only there do they come to it. One with no
 *  reading of its own goes by those on either side, as what is drawn in it does. */
function splitIn([first, second, whole]: readonly Series[], frame: Frame): boolean[] {
  const split = new Array<boolean>(frame.n).fill(true)
  let before = { k: -1, known: true }
  whole!.t.forEach((t, i) => {
    if (!known(whole!.v[i])) return
    const own = known(first!.v[i]) && known(second!.v[i])
    const k = Math.max(-1, placeIn(frame, t))
    if (!own && k >= 0) split[k] = false
    if (k > before.k + 1 && !(own && before.known)) split.fill(false, before.k + 1, k)
    before = { k, known: own }
  })
  return before.known ? split : split.fill(false, before.k + 1)
}

/** Two parts and their whole with the newest reading of the whole in their last stretch. The first part is what
 *  the second leaves of it, for its own figure is rounded. If they were not known at that moment, there is only
 *  the whole; and while there is no whole, each one has its own newest. */
function endTogether(divided: readonly Divided[], [first, second, whole]: readonly (Newest | null)[]): Divided[] {
  if (!divided[2]!.slots.at(-1)) return divided.map((one, k) => level(endAtNewest(one, [first, second][k] ?? null)))
  if (!whole) return [...divided]
  const { i, at, value } = whole
  const slotOf = (mean: number): Slot => ({ mean, peak: mean, pick: mean, at, whole: value })
  const parts = first?.i === i && second?.i === i ? [slotOf(value - second.value), slotOf(second.value)] : [null, null]
  return [...parts, slotOf(value)].map((slot, k) => endWith(divided[k]!, slot, at))
}

/** Each series of a graph at the size it has on screen. A third one is what the first two add up to,
 *  read at the same moments: then each is its average alone, with no peak, and a line goes through all of
 *  them where it does through the whole. What stands out in one does not in the others, and a part could
 *  come to more than the whole. Where the whole is not known, a part that is has its own; and where the whole
 *  is, and the parts are not at some moment of it, there are no parts. */
export function divideAll(specs: readonly Spec[], style: Style, width: number, period: number, now: number): Divided[] {
  const sum = specs[2]?.series
  if (!sum) return specs.map((spec) => divide(spec, style, width, period, now))
  const frame = frameOf(period, slotsFor(style, width), now)
  // How high each got in a minute was at a moment of its own: they only add up in their averages.
  const all = specs.map(({ series }) => slotsOf(averages(series), frame))
  const whole = all[2]!
  const isWhole = sum.v.every(known)
  const split = splitIn(specs.map(({ series }) => series), frame)
  const moments = momentsOf(sum, whole, frame)
  const times = moments.map((i) => sum.t[i]!)
  const isRead = new Set(times)
  const divided = all.map((slots, i): Divided => {
    if (i === 2) return level({ frame, slots })
    const { t, v, minutes } = specs[i]!.series
    // Only of the moments that the whole is of.
    const along = isWhole ? slots : slotsOf({ t, v: v.map((value, k) => (known(sum.v[k]) ? value : null)), minutes }, frame)
    // What it was at in the same moments that the whole is drawn by, and from one to the next, as the whole.
    const picks = slotsOf({ t: times, v: moments.map((i) => v[i]) }, frame)
    return {
      frame,
      slots: slots.map((own, k) => {
        if (!split[k]) return null
        const slot = whole[k]
        if (!slot) return own && { ...own, peak: own.mean }
        const at = picks[k]
        if (!at) return null
        // Of a stretch with no reading there is no more than that.
        const mean = isRead.has(slot.at) ? along[k]!.mean : at.pick
        return { mean, peak: mean, pick: at.pick, at: slot.at, whole: slot.mean }
      })
    }
  })
  return style === 'lines' ? divided : endTogether(divided, specs.map((spec) => newestOf(spec, now)))
}

/** What is drawn of two parts and their whole, from the back to the front: the whole, or the second one
 *  alone where the first is not known; the first one over it; and `alone`, the whole where neither part is
 *  told from the other, if there is any such stretch. */
export function layersOf([first, second, whole]: readonly Divided[]): { behind: Divided; front: Divided; alone: Divided | null } {
  const apart = (k: number): boolean => Boolean(first!.slots[k] ?? second!.slots[k])
  const alone = whole!.slots.map((slot, k) => (apart(k) ? null : slot))
  return {
    behind: { frame: whole!.frame, slots: whole!.slots.map((slot, k) => (apart(k) ? (slot ?? (first!.slots[k] ? null : second!.slots[k]!)) : null)) },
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

export function readAt(divided: Divided, style: Style, k: number): Read {
  const { frame, slots } = divided
  const slot = slots[k] ?? null
  const at = slot?.at ?? null
  const isNewest = isOfNewest(divided, k)
  // Of a time longer than the half hour, there is no saying in which second of a minute it was.
  if (style !== 'bars' && slot && !isNewest) return { value: slot.pick, peak: null, when: clock(slot.at, frame.step < MINUTE && frame.end - frame.start <= HISTORY_WINDOW_MS), at }
  return { value: slot?.mean ?? null, peak: isNewest ? null : (slot?.peak ?? null), when: whenOf(divided, k), at }
}

const isOfNewest = ({ frame, newest }: Pick<Divided, 'frame' | 'newest'>, k: number): boolean => newest !== undefined && k === frame.n - 1

/** Of when is what is drawn in a stretch: of all of it, or of the moment of the newest reading ("13:45:12"). */
export const whenOf = (divided: Pick<Divided, 'frame' | 'newest'>, k: number): string => (isOfNewest(divided, k) ? clock(divided.newest!, true) : spanOf(divided.frame, k))

/** A stretch of time: "13:44-13:46", or when it starts, with its seconds, if it is short. */
function spanOf({ start, step }: Frame, k: number): string {
  const from = start + k * step
  return step < MINUTE ? clock(from, true) : `${clock(from)}-${clock(from + step)}`
}

/** What the map of the cores has in each of its `n` columns: how busy each one was, and in the last one how
 *  busy it is now (`loads`). */
export function divideCores(cores: Cores | null, loads: readonly number[], n: number, period: number, now: number): { frame: Frame; columns: (readonly number[] | null)[]; newest?: number } {
  const frame = frameOf(period, n, now)
  const columns = cores?.columns(frame) ?? []
  if (!cores || !columns.at(-1) || now - cores.last > GAP_MS) return { frame, columns }
  return { frame, columns: [...columns.slice(0, -1), loads], newest: cores.last }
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
    return { mean: levelAt(t), peak: levelAt(t), pick: levelAt(t), at: t }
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

/** The sample in as many stretches as the style draws in `width`. */
export function divideDemo(style: Style, width: number): Divided {
  const { t, v } = DEMO.series
  const frame = frameOf(t.length, style === 'pixels' ? slotsFor(style, width) : t.length, t.length)
  // With a reading from before, for there to be no gap at its start.
  const slots = slotsOf({ t: [0, ...t], v: [v[0], ...v] }, frame)
  return { frame, slots: slots.map((slot) => slot && { ...slot, peak: Math.min(100, slot.mean + 9) }) }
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
