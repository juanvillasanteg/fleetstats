// What a stretch of a host's readings says: its average, since when it is over a limit, and
// whether it jumped. Pure functions over columns of readings (charts/slots.ts).
import { frameOf, GAP_MS, known, slotsOf, type Series, type Span } from '../charts/slots.ts'

const MINUTE = 60_000
/** A dip under a limit shorter than this does not end the time over it. */
const FORGIVEN_MS = MINUTE

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length

export type Summary = { mean: number; high: number; highAt: number; low: number; lowAt: number }

/** Average, highest and lowest over the last `period` ms, and when; null with no readings there. */
export function summaryOf({ t, v }: Series, period: number, now: number): Summary | null {
  let sum = 0
  let count = 0
  let high = -1
  let low = -1
  for (let i = t.length - 1; i >= 0 && t[i]! > now - period; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    sum += value
    count += 1
    if (high < 0 || value > v[high]!) high = i
    if (low < 0 || value < v[low]!) low = i
  }
  return count ? { mean: sum / count, high: v[high]!, highAt: t[high]!, low: v[low]!, lowAt: t[low]! } : null
}

/** A rate added up over the last `period` ms, per second: bytes of bytes a second, watt-seconds
 *  (joules) of watts. Each reading stands for the time until the next one, unless they are too far
 *  apart to know. */
export function totalOf({ t, v }: Series, period: number, now: number): number {
  let total = 0
  let next = now
  for (let i = t.length - 1; i >= 0 && next > now - period; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    const from = Math.max(t[i]!, now - period)
    if (next - from <= GAP_MS) total += (value * (next - from)) / 1_000
    next = t[i]!
  }
  return total
}

const PACE_MS = 5 * MINUTE

/** How fast a battery's charge moves, in % an hour (negative while it empties), since it last
 *  turned round; null before there are five minutes of that. */
export function paceOf({ t, v }: Series): number | null {
  let last = -1
  let first = -1
  let way = 0
  for (let i = t.length - 1; i >= 0; i -= 1) {
    if (!known(v[i])) continue
    if (last < 0) {
      last = first = i
      continue
    }
    const step = Math.sign(v[first]! - v[i]!)
    if (step && way && step !== way) break
    way ||= step
    first = i
  }
  if (last < 0 || t[last]! - t[first]! < PACE_MS) return null
  return ((v[last]! - v[first]!) * 60 * MINUTE) / (t[last]! - t[first]!)
}

/** Where a series is heading: the moment it gets to `limit`. */
export type Forecast = { at: number; limit: number }

/** A battery goes up by a point at least this often while it charges: 12% an hour. */
const POINT_MS = 5 * MINUTE
/** One that has gone up by less than this may be only a reading that shakes. */
const CLIMB = 1

/** When a battery was charging, which nobody keeps: while its level went up. It is read in whole points,
 *  so that it stays the same for some minutes on its way: what is told of one is the time it took to get
 *  to the next, unless that is too long. One that stays where it is was not charging, plugged in or not.
 *  `still`: the system says that it is charging now, and the last point is not over yet. */
export function climbsOf({ t, v }: Series, still: boolean): Span[] {
  const climbs: (Span & { by: number })[] = []
  let last = -1
  /** Since when it has been at the level it is at. */
  let since = 0
  for (let i = 0; i < t.length; i += 1) {
    if (!known(v[i])) continue
    // Of the first reading there is, it is not known what it was before.
    if (last < 0 || t[i]! - t[last]! > GAP_MS) since = t[i]! - 1
    else if (v[i] !== v[last]) {
      const by = v[i]! - v[last]!
      const from = Math.max(since, t[i]! - POINT_MS)
      const climb = climbs.at(-1)
      if (by > 0 && climb && climb.to >= from) Object.assign(climb, { to: t[i]!, by: climb.by + by })
      else if (by > 0) climbs.push({ from, to: t[i]!, by })
      since = t[i]!
    }
    last = i
  }
  const newest = climbs.at(-1)
  if (still && newest && t[last]! - newest.to <= POINT_MS) newest.to = Number.POSITIVE_INFINITY
  return climbs.filter(({ by }) => by >= CLIMB).map(({ from, to }) => ({ from, to }))
}

const LATELY_MS = 5 * MINUTE
/** Fewer readings than this, or in less time, are no trend. */
const TREND_READINGS = 8
const TREND_MS = 4 * MINUTE

/** When a series gets to `limit` if it goes on as in the last 5 minutes: only when it rises
 *  clearly, along a line, and gets there within the hour. */
export function forecastOf({ t, v }: Series, limit: number, now: number): Forecast | null {
  const points: { x: number; y: number }[] = []
  for (let i = t.length - 1; i >= 0 && t[i]! > now - LATELY_MS; i -= 1) {
    const value = v[i]
    if (known(value)) points.push({ x: (t[i]! - now) / MINUTE, y: value })
  }
  const last = points[0]
  if (!last || points.length < TREND_READINGS || (last.x - points.at(-1)!.x) * MINUTE < TREND_MS || last.y >= limit) return null
  const x = mean(points.map((point) => point.x))
  const y = mean(points.map((point) => point.y))
  let xy = 0
  let xx = 0
  let yy = 0
  for (const point of points) {
    xy += (point.x - x) * (point.y - y)
    xx += (point.x - x) ** 2
    yy += (point.y - y) ** 2
  }
  const perMinute = xy / xx
  const fits = yy > 0 && (xy * xy) / (xx * yy) > 0.7
  const minutes = (limit - last.y) / perMinute
  return fits && perMinute > 0.15 && minutes < 60 ? { at: now + minutes * MINUTE, limit } : null
}

/** With readings of less than this part of a period, nothing is said of it as a whole. */
const ENOUGH = 0.5

/** How much of the last `period` ms was read without a break, up to now. Zero when it is too little
 *  to speak of the period: a host found a moment ago has no half hour to tell of. */
export function coveredOf({ t, v }: Series, period: number, now: number): number {
  let first = now
  for (let i = t.length - 1; i >= 0 && first > now - period; i -= 1) {
    if (!known(v[i])) continue
    if (first - t[i]! > GAP_MS) break
    first = t[i]!
  }
  const covered = Math.min(period, now - first)
  if (covered < period * ENOUGH) return 0
  // Short of the whole period by less than a tenth is the whole of it.
  return covered > period * 0.9 ? period : covered
}

/** What can be said of a series over the last `period` ms: its average and extremes, and of how
 *  much time (`ms`). Null while there is too little: then only what it is now can be told. An
 *  average, "steady" or a length of time is always said of one of these. */
export function toldOf(series: Series | null, period: number, now: number): (Summary & { ms: number }) | null {
  const ms = series ? coveredOf(series, period, now) : 0
  const summary = ms ? summaryOf(series!, ms, now) : null
  return summary && { ...summary, ms }
}

/** The newest value that was read. */
export function lastOf(series: Series | null): number | null {
  for (let i = (series?.v.length ?? 0) - 1; i >= 0; i -= 1) {
    const value = series!.v[i]
    if (known(value)) return value
  }
  return null
}

/** Since when a series has been at `limit` or over: null when its newest reading is under it.
 *  `whole` when it was already so at the first reading there is, or the first after a gap, so it is
 *  longer than is known. */
export function overSince({ t, v }: Series, limit: number): { at: number; whole: boolean } | null {
  let since: number | null = null
  let newest: number | null = null
  for (let i = t.length - 1; i >= 0; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    if (newest === null) {
      if (value < limit) return null
      newest = t[i]!
    }
    if (value >= limit) {
      if (since !== null && since - t[i]! > GAP_MS) return { at: since, whole: true }
      since = t[i]!
    } else if (since! - t[i]! > FORGIVEN_MS) return { at: since!, whole: false }
  }
  return since === null ? null : { at: since, whole: true }
}

/** From one level to another: suddenly, `at` a moment, or little by little `over` a time. */
export type Change = { from: number; to: number } & ({ at: number } | { over: number })

const PARTS = 15

/** A change of this many points is worth telling. */
export const NOTABLE = 15

/** A change of `least` or more over the last `period` ms, if there is one worth telling. */
export function changeOf(series: Series, period: number, now: number, least: number): Change | null {
  const frame = frameOf(period, PARTS, now)
  const all = slotsOf(series, frame).map((slot) => slot?.mean ?? null)
  // Only what was read without a break up to now, and only when that is long enough to compare.
  const first = all.lastIndexOf(null) + 1
  const a = all.slice(first) as number[]
  if (a.length < 6) return null
  let best: { i: number; by: number } | null = null
  for (let i = 2; i < a.length - 1; i += 1) {
    const by = mean([a[i]!, a[i + 1]!]) - mean([a[i - 1]!, a[i - 2]!])
    // It is a jump when most of it is in one step, and not a slope.
    if (Math.abs(by) < least || Math.abs(a[i]! - a[i - 1]!) <= Math.abs(by) / 2) continue
    if (!best || Math.abs(by) > Math.abs(best.by) * 1.05) best = { i, by }
  }
  if (best) {
    // The parts on either side of the step can have some of it: they are left out of both levels.
    const from = mean(a.slice(Math.max(0, best.i - 4), best.i - 1))
    const to = mean(a.slice(best.i + 1, best.i + 5))
    const half = (from + to) / 2
    const start = frame.start + (first + best.i - 1) * frame.step
    const j = series.t.findIndex((t, k) => t > start && known(series.v[k]) && (series.v[k]! - half) * best.by > 0)
    return Math.abs(to - from) < least ? null : { from, to, at: j < 0 ? start + frame.step : series.t[j]! }
  }
  // Little by little is said with how long it took, so of enough of the period.
  if (a.length < PARTS * ENOUGH) return null
  const from = mean(a.slice(0, 3))
  const to = mean(a.slice(-3))
  return Math.abs(to - from) >= least ? { from, to, over: a.length * frame.step } : null
}
