// A graph at the size it has on screen: its stretches of time, and what one of them says when it
// is read with the pointer or the keys.
import { HISTORY_WINDOW_MS } from '../../../src/history.ts'
import { DOT, slotsFor, type Spec, type Style } from '../charts/plan.ts'
import { frameOf, known, slotsOf, type Frame, type Series, type Slot } from '../charts/slots.ts'
import { clock } from '../text/figures.ts'
import type { Part } from './host.ts'

const MINUTE = 60_000

/** A series to draw, and the component it has the colour of, unless it is that of where it is. */
export type Toned = Spec & { tone?: Part }

/** A series with nothing to warn of, out of a hundred. */
export const plainSpec = (series: Series, of: Partial<Spec> = {}): Spec => ({ series, top: 100, limit: null, alarm: false, fills: false, ...of })

export type Divided = { frame: Frame; slots: (Slot | null)[] }

/** What fills up has no peaks to speak of, and neither has a battery, beside what is only estimated, nor a
 *  core, beside what is the system's: a faint one would pass for more of that. */
export function divide(spec: Spec, style: Style, width: number, period: number, now: number): Divided {
  const frame = frameOf(period, slotsFor(style, width), now)
  const slots = slotsOf(spec.series, frame)
  return { frame, slots: spec.fills || spec.charging || spec.even ? slots.map((slot) => slot && { ...slot, peak: slot.mean }) : slots }
}

/** How much of the height is for the first of two series, the other one hanging from it: what comes in
 *  has more room than what goes out. */
export const HANGS_AT = 0.6

const averages = ({ t, v, minutes }: Series): Series => ({ t, v, minutes })

/** The value that was read at each moment of `slots`, or null where there is none. */
function readAtOf({ t, v }: Series, slots: readonly (Slot | null)[]): (number | null)[] {
  const out: (number | null)[] = new Array(slots.length).fill(null)
  let i = t.length - 1
  for (let k = slots.length - 1; k >= 0; k -= 1) {
    const at = slots[k]?.at
    if (at === undefined) continue
    while (i >= 0 && t[i]! > at) i -= 1
    if (t[i] === at) out[k] = v[i] ?? null
  }
  return out
}

/** Each series of a graph at the size it has on screen. A third one is what the first two add up to,
 *  read at the same moments: then each is its average alone, with no peak, and a line goes through all of
 *  them where it does through the whole. What stands out in one does not in the others, and a part could
 *  come to more than the whole. Where the whole is not known, a part that is has its own. */
export function divideAll(specs: readonly Spec[], style: Style, width: number, period: number, now: number): Divided[] {
  const sum = specs[2]?.series
  // How high each got in a minute was at a moment of its own: they only add up in their averages.
  const all = specs.map((spec) => divide(sum ? { ...spec, series: averages(spec.series) } : spec, style, width, period, now))
  if (!sum) return all
  const whole = all[2]!.slots
  const isWhole = sum.v.every(known)
  return all.map(({ frame, slots }, i) => {
    const { t, v, minutes } = specs[i]!.series
    // Only of the moments that the whole is of.
    const along = isWhole ? slots : slotsOf({ t, v: v.map((value, k) => (known(sum.v[k]) ? value : null)), minutes }, frame)
    const picks = readAtOf(specs[i]!.series, whole)
    return {
      frame,
      slots: slots.map((own, k) => {
        const [slot, at] = [along[k], whole[k]?.at]
        if (slot && at !== undefined) return { mean: slot.mean, peak: slot.mean, pick: picks[k] ?? slot.mean, at, whole: whole[k]!.mean }
        return own && { ...own, peak: own.mean }
      })
    }
  })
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
 *  or the moment of the reading a line goes through; `peak`, the highest in a bar's stretch; `at`, when
 *  what is drawn there was read. */
export type Read = { value: number | null; peak: number | null; when: string; at: number | null }

export function readAt({ frame, slots }: Divided, style: Style, k: number): Read {
  const slot = slots[k] ?? null
  const at = slot?.at ?? null
  // Of a time longer than the half hour, there is no saying in which second of a minute it was.
  if (style !== 'bars' && slot) return { value: slot.pick, peak: null, when: clock(slot.at, frame.step < MINUTE && frame.end - frame.start <= HISTORY_WINDOW_MS), at }
  return { value: slot?.mean ?? null, peak: slot?.peak ?? null, when: spanOf(frame, k), at }
}

/** A stretch of time: "13:44-13:46", or when it starts, with its seconds, if it is short. */
export function spanOf({ start, step }: Frame, k: number): string {
  const from = start + k * step
  return step < MINUTE ? clock(from, true) : `${clock(from)}-${clock(from + step)}`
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

/** How much of the last `period` ms goes by before there is anything, `since` when it is kept, from 0 to 1: a
 *  hole at the start of its graph. Too little to be seen is none. */
export function holeOf(since: number | undefined, period: number, now: number): number {
  const hole = since === undefined ? 0 : (since - now) / period + 1
  return hole > 0.05 ? Math.min(1, hole) : 0
}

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
  // Of several hours, the even ones of where the person is.
  const zone = new Date(now).getTimezoneOffset() * MINUTE
  for (let t = Math.ceil((start - zone) / every) * every + zone; t < end; t += every) out.push({ at: ((t - start) / (end - start)) * 100, text: clock(t) })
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
