// A graph at the size it has on screen: its stretches of time, and what one of them says when it
// is read with the pointer or the keys.
import { slotsFor, type Spec, type Style } from '../charts/plan.ts'
import { frameOf, slotsOf, type Frame, type Series, type Slot } from '../charts/slots.ts'
import { clock } from '../text/figures.ts'
import type { Part } from './host.ts'

const MINUTE = 60_000

/** A series to draw, and the component it has the colour of, unless it is that of where it is. */
export type Toned = Spec & { tone?: Part }

/** A series with nothing to warn of, out of a hundred. */
export const plainSpec = (series: Series, of: Partial<Spec> = {}): Spec => ({ series, top: 100, limit: null, alarm: false, fills: false, ...of })

export type Divided = { frame: Frame; slots: (Slot | null)[] }

/** What fills up has no peaks to speak of, and neither has a battery: beside what is only estimated, a
 *  faint one would pass for more of that. */
export function divide(spec: Spec, style: Style, width: number, period: number, now: number): Divided {
  const frame = frameOf(period, slotsFor(style, width), now)
  const slots = slotsOf(spec.series, frame)
  return { frame, slots: spec.fills || spec.charging ? slots.map((slot) => slot && { ...slot, peak: slot.mean }) : slots }
}

/** How much of the height is for the first of two series, the other one hanging from it: what comes in
 *  has more room than what goes out. */
export const HANGS_AT = 0.6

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

/** Each series of a graph at the size it has on screen. A third one is what the first two add up to:
 *  then each is its average alone, with no peak, and a line goes through all of them where it does
 *  through the whole. What stands out in one does not in the others, and a part could come to more than
 *  the whole. */
export function divideAll(specs: readonly Spec[], style: Style, width: number, period: number, now: number): Divided[] {
  const all = specs.map((spec) => divide(spec, style, width, period, now))
  const whole = all[2]?.slots
  if (!whole) return all
  return all.map(({ frame, slots }, i) => {
    const picks = readAtOf(specs[i]!.series, whole)
    return { frame, slots: slots.map((slot, k) => (slot && whole[k] ? { mean: slot.mean, peak: slot.mean, pick: picks[k] ?? slot.mean, at: whole[k].at } : null)) }
  })
}

/** `value` is null where nothing was read. `when` is the stretch a bar stands for ("13:44-13:46"),
 *  or the moment of the reading a line goes through; `peak`, the highest in a bar's stretch. */
export type Read = { value: number | null; peak: number | null; when: string }

export function readAt({ frame, slots }: Divided, style: Style, k: number): Read {
  const slot = slots[k] ?? null
  if (style !== 'bars' && slot) return { value: slot.pick, peak: null, when: clock(slot.at, frame.step < MINUTE) }
  return { value: slot?.mean ?? null, peak: slot?.peak ?? null, when: spanOf(frame, k) }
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

/** The hours under a graph `width` wide: where each one is, in % of the width. */
export function hoursOf(style: Style, width: number, period: number, now: number): { at: number; text: string }[] {
  const { start, end } = frameOf(period, slotsFor(style, width), now)
  const every = period <= 5 * MINUTE ? MINUTE : period / 3
  const out: { at: number; text: string }[] = []
  for (let t = Math.ceil(start / every) * every; t < end; t += every) out.push({ at: ((t - start) / (end - start)) * 100, text: clock(t) })
  // The last one has no room for its text.
  const room = 100 - (34 / Math.max(1, width)) * 100
  return out.filter(({ at }) => at < room)
}

/** For the samples of the settings, enough of a host to tell one palette from another: a processor that
 *  ends over its limit, a memory that fills up, and what comes in and goes out of the network. */
const demo = (tone: Part, v: readonly number[], of?: Partial<Spec>): Toned => ({ tone, ...plainSpec({ t: v.map((_, k) => k + 0.5), v }, of) })
export const DEMO: readonly (readonly Toned[])[] = [
  [demo('cpu', [18, 34, 26, 47, 60, 54, 72, 94], { limit: 85 })],
  [demo('memory', [38, 38, 56, 74], { fills: true })],
  [demo('network', [52, 88, 64, 78], { boundless: true }), demo('network', [70, 46, 84, 58], { boundless: true })]
]

/** One of them in as many stretches as the style draws in `width`. */
export function divideDemo({ series: { t, v } }: Spec, style: Style, width: number): Divided {
  const frame = frameOf(t.length, style === 'pixels' ? slotsFor(style, width) : t.length, t.length)
  // With a reading from before, for there to be no gap at its start.
  const slots = slotsOf({ t: [0, ...t], v: [v[0], ...v] }, frame)
  return { frame, slots: slots.map((slot) => slot && { ...slot, peak: Math.min(100, slot.mean + 9) }) }
}
