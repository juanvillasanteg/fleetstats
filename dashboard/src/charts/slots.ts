// Readings by time, put into the equal stretches of time a graph draws. No drawing and no DOM.
import { ALONE_MS, GAP_MS, MINUTE_MS } from '../../../src/history.ts'

type Values = readonly (number | null | undefined)[]
/** Readings in columns: when each was taken (oldest first) and its value, missing where it was not read. */
export type Series = {
  readonly t: readonly number[]
  readonly v: Values
  /** How many of them, the first ones, are each the average of a minute, at the middle of it. */
  readonly minutes?: number
  /** The highest and the lowest there was in each of those. */
  readonly high?: Values
  readonly low?: Values
  /** For how long each of those was read, ms, where that was not all of it. */
  readonly read?: Values
  /** Which of all of them are only estimated, if some are: where there is any that was measured, they are drawn
   *  and not counted. */
  readonly estimated?: Values
  /** When the newest reading was, where `t` does not say it: each is the average of some seconds. */
  readonly last?: number
  /** Since when anything is kept of its host, when that is known to be all there is. */
  readonly since?: number
  /** What there was before is on its way: nothing can be said yet of all that time. */
  readonly awaited?: boolean
}

export const NOTHING: Series = { t: [], v: [] }

/** The stretches a graph is divided into: `n` of them, `step` ms long, from `start` to `end`. `newest`: when the
 *  newest reading was, if the last one is of it alone and not of all there was in it. */
export type Frame = { n: number; step: number; start: number; end: number; newest?: number }

/** A stretch of time: from just after `from`, when what is read is still of before, to `to`. */
export type Span = { from: number; to: number }
export const isIn = (spans: readonly Span[], at: number): boolean => spans.some(({ from, to }) => at > from && at <= to)

/** What was read in one stretch. `mean` is its bar; `pick`, read at `at`, is the reading that stands out
 *  most, which a line goes through so that no spike is lost. The last bar has the newest reading in both
 *  (model/graph.ts). */
export type Slot = {
  mean: number
  /** How high it got, where that is told on reading it. */
  peak?: number
  /** The same where it is drawn over its bar: only for who asks for that, and where it is more than the bar is at. */
  high?: number
  pick: number
  at: number
  /** Of a part, the average of all that it is a part of: a bar has the colour of that. */
  whole?: number
}

/** For how long a reading counts, ms: what was read of its minute, or the time since the one before it, as the
 *  worker counts them. The first one after a gap counts for as long as the next one does. */
export function lastsOf({ t, minutes = 0, read }: Series, i: number): number {
  if (i < minutes) return read?.[i] ?? MINUTE_MS
  const before = t[i]! - (t[i - 1] ?? Number.NEGATIVE_INFINITY) - (i && i === minutes ? MINUTE_MS / 2 : 0)
  if (before <= GAP_MS) return before
  const next = (t[i + 1] ?? Number.POSITIVE_INFINITY) - t[i]!
  return next <= GAP_MS ? next : ALONE_MS
}

/** The end of what a reading says: a minute is told by its middle. */
export const endsAt = ({ t, minutes = 0 }: Series, i: number): number => t[i]! + (i < minutes ? MINUTE_MS / 2 : 0)

/** Whether something was read: a reading that is missing is null, or not there at all. */
export const known = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** The place of the newest one that was read, from `from` back; -1 for none. */
export function newestIn(values: Values, from = values.length - 1): number {
  let i = from
  while (i >= 0 && !known(values[i])) i -= 1
  return i
}

/** `n` stretches over the last `period` ms, aligned with the clock and not with now: a new reading
 *  then changes the last one only, until it is over and all of them move on by one. */
export function frameOf(period: number, n: number, now: number): Frame {
  const step = period / n
  const end = Math.ceil(now / step) * step
  return { n, step, end, start: end - n * step }
}

/** Which stretch of `frame` has what was read at `at`; negative for what is from before it. */
export const placeIn = ({ n, start, step }: Frame, at: number): number => Math.min(n - 1, Math.ceil((at - start) / step) - 1)

/** The series in the stretches of `frame`. One with no reading of its own takes the value between
 *  its neighbours', or is null where they are too far apart to know. */
export function slotsOf(series: Series, frame: Frame): (Slot | null)[] {
  const { t, v, minutes = 0, high = v, low = v } = series
  const { n, start } = frame
  const slots: (Slot | null)[] = new Array(n).fill(null)
  const from: number[] = new Array(n).fill(-1)
  const to: number[] = new Array(n).fill(-1)
  let i = t.length - 1
  for (; i >= 0 && t[i]! > start; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    const k = placeIn(frame, t[i]!)
    const slot = slots[k]
    if (to[k] === -1) to[k] = i
    from[k] = i
    // `mean` is a sum, and `at` for how long are the readings in it, until all of them are in.
    const ms = lastsOf(series, i)
    const top = high[i] ?? value
    if (slot) {
      slot.mean += value * ms
      slot.at += ms
      if (top > slot.peak!) slot.peak = top
    } else slots[k] = { mean: value * ms, peak: top, pick: value, at: ms }
  }
  for (const slot of slots) if (slot) slot.mean /= slot.at
  for (let k = 0; k < n; k += 1) {
    const slot = slots[k]
    if (!slot) continue
    // The last one goes on: what is read in it does not change what stands out in the one before.
    const next = k < n - 2 ? slots[k + 1] : null
    const around = (slot.mean + (slots[k - 1]?.mean ?? slot.mean) + (next?.mean ?? slot.mean)) / 3
    slot.pick = v[to[k]!]!
    slot.at = t[to[k]!]!
    const take = (value: number | null | undefined, j: number): void => {
      if (!known(value) || Math.abs(value - around) <= Math.abs(slot.pick - around)) return
      slot.pick = value
      slot.at = t[j]!
    }
    for (let j = from[k]!; j <= to[k]!; j += 1) {
      take(v[j], j)
      if (j >= minutes) continue
      take(high[j], j)
      take(low[j], j)
    }
  }
  i = newestIn(v, i)
  fill(slots, frame, i >= 0 ? { at: t[i]!, value: v[i]! } : null)
  return slots
}

/** The highest that was read in each stretch of `frame`, or less than anything where nothing was. Of a minute it is
 *  the one that is kept of it: where there is none, its average would pass for that. */
export function highestIn({ t, v, minutes = 0, high }: Series, frame: Frame): number[] {
  const out: number[] = new Array(frame.n).fill(Number.NEGATIVE_INFINITY)
  for (let i = t.length - 1; i >= 0 && t[i]! > frame.start; i -= 1) {
    const value = i < minutes ? high?.[i] : v[i]
    if (!known(value)) continue
    const k = placeIn(frame, t[i]!)
    if (value > out[k]!) out[k] = value
  }
  return out
}

/** Gives the stretches with no reading a value, where the ones on either side are near enough.
 *  `before` is the last reading ahead of the frame. */
function fill(slots: (Slot | null)[], frame: Frame, before: { at: number; value: number } | null): void {
  let last = before
  for (let k = 0; k < slots.length; k += 1) {
    const slot = slots[k]
    if (slot) {
      last = { at: slot.at, value: slot.pick }
      continue
    }
    if (!last) continue
    const next = slots.find((s, j) => j > k && s !== null)
    const at = frame.start + (k + 0.5) * frame.step
    if ((next ? next.at - last.at : at - last.at) > GAP_MS) continue
    const value = next ? last.value + ((next.pick - last.value) * (at - last.at)) / (next.at - last.at) : last.value
    slots[k] = { mean: value, pick: value, at }
  }
}

/** Which stretches of `frame` a span has, the first and the last one: those with their middle in it or, where it is
 *  shorter than that, the one that it is in. Of the last one there is only what goes up to `now`. Null for a span that is
 *  all from before them. */
export function placesOf({ from, to }: Span, frame: Frame, now = frame.end): readonly [first: number, last: number] | null {
  const { n, start, step, end } = frame
  if (to <= start) return null
  const first = Math.max(0, Math.floor((from - start) / step + 0.5))
  const last = to >= (end - step + Math.min(end, now)) / 2 ? n - 1 : Math.min(n - 2, Math.floor((to - start) / step - 0.5))
  if (first <= last) return [first, last]
  const only = Math.max(0, placeIn(frame, (Math.max(from, start) + to) / 2))
  return [only, only]
}

/** The span from one of the stretches of `frame` to another. The first one there is begins where what is looked at
 *  (`over`) does, and the last one ends there. */
export const spanOfPlaces = ({ n, start, step }: Frame, first: number, last: number, over: Span): Span => ({
  from: first === 0 ? over.from : start + first * step,
  to: last === n - 1 ? over.to : start + (last + 1) * step
})

/** The stretch that holds the horizontal position `x` of a graph `width` wide. */
export const slotAt = (x: number, width: number, n: number): number => Math.max(0, Math.min(n - 1, Math.floor((x / width) * n)))
