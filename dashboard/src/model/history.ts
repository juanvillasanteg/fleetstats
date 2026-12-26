// What a stretch of a host's readings says: its average, since when it is over a limit, and
// whether it jumped. Pure functions over columns of readings (charts/slots.ts).
import { GAP_MS } from '../../../src/history.ts'
import { endsAt, frameOf, isIn, known, lastsOf, newestIn, slotsOf, type Series, type Span } from '../charts/slots.ts'

const MINUTE = 60_000
/** A dip under a limit shorter than this does not end the time over it. */
const FORGIVEN_MS = MINUTE

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length

/** `sum` is what a rate comes to, per second: bytes of bytes a second, watt-seconds (joules) of watts. */
export type Summary = { mean: number; sum: number; high: number; highAt: number; low: number; lowAt: number }

/** Average, highest and lowest over the last `period` ms, and when; null with no readings there, or while
 *  there are more of them to come. What a reading says of before that time does not count. */
export function summaryOf(series: Series, period: number, now: number): Summary | null {
  const { t, v, high = v, low = v } = series
  if (series.awaited) return null
  const from = now - period
  let sum = 0
  let ms = 0
  const out: Summary = { mean: 0, sum: 0, high: Number.NEGATIVE_INFINITY, highAt: 0, low: Number.POSITIVE_INFINITY, lowAt: 0 }
  for (let i = t.length - 1; i >= 0 && endsAt(series, i) > from; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    const lasts = Math.min(lastsOf(series, i), endsAt(series, i) - from)
    sum += value * lasts
    ms += lasts
    const [top, bottom] = [high[i] ?? value, low[i] ?? value]
    if (top > out.high) [out.high, out.highAt] = [top, t[i]!]
    if (bottom < out.low) [out.low, out.lowAt] = [bottom, t[i]!]
  }
  return ms ? { ...out, mean: sum / ms, sum: sum / 1_000 } : null
}

const PACE_MS = 5 * MINUTE

/** How fast a battery's charge moves, in % an hour (negative while it empties), from when it got to one
 *  point to when it got to another: since it last turned round, was not read for a while or began to move,
 *  for it may have been full and plugged in until then. Null while that is not clear: before there are
 *  five minutes of it and a whole point, or once it has stayed where it is for twice what a point takes. */
export function paceOf({ t, v }: Series): number | null {
  let last = -1
  let way = 0
  /** The first reading, so far, at the level it goes back to. */
  let first = -1
  /** The readings with which it got to its first point and to the one it is at. */
  let began = -1
  let got = -1
  for (let i = t.length - 1; i >= 0; i -= 1) {
    if (!known(v[i])) continue
    if (last < 0) last = i
    else {
      // A computer that slept has lost or gained some meanwhile, at another pace.
      if (t[first]! - t[i]! > GAP_MS) break
      const step = Math.sign(v[first]! - v[i]!)
      if (step && way && step !== way) break
      if (step) {
        way = step
        began = first
        if (got < 0) got = first
      }
    }
    first = i
  }
  if (began === got || t[last]! - t[began]! < PACE_MS) return null
  const point = (t[got]! - t[began]!) / Math.abs(v[got]! - v[began]!)
  return t[last]! - t[got]! > Math.max(PACE_MS, 2 * point) ? null : (way * 60 * MINUTE) / point
}

/** Where a series is heading: the moment it gets to `limit`. */
export type Forecast = { at: number; limit: number }

/** Before its first point a battery is told to have been charging for this long at most: nobody knows
 *  when it was plugged in. */
const POINT_MS = 5 * MINUTE
/** Points further apart than this, which is 4% an hour, are of the same charge only if it goes that slowly: if
 *  those beside them are as far apart, or there are no others. */
const CHARGE_MS = 15 * MINUTE
/** And further than this, never: 1% an hour. */
const SLOWEST_MS = 60 * MINUTE

/** Whether the point at `i` of these times goes on with the charge of the one before it. */
function goesOn(points: readonly { to: number }[], i: number): boolean {
  const gapTo = (k: number): number => (points[k] && points[k - 1] ? points[k]!.to - points[k - 1]!.to : 0)
  const beside = Math.max(gapTo(i - 1), gapTo(i + 1))
  return gapTo(i) <= CHARGE_MS || (gapTo(i) <= SLOWEST_MS && (beside === 0 || gapTo(i) <= 2 * beside))
}

/** When a battery was charging, which nobody keeps: while its level went up. It is read in whole points,
 *  so that it stays the same for some minutes on its way to the next. One that stays where it is was not
 *  charging, plugged in or not, and neither was one that went up by a single point: a level that is read
 *  goes up and down again while it empties.
 *  `still`: the system says that it is charging now, and so it is since then if it has not gone down. */
export function climbsOf({ t, v }: Series, still: boolean): Span[] {
  /** Between two falls, or since there are readings: each time that it went up, and by how much in all. */
  const runs: { ups: Span[]; points: number }[] = []
  let last = -1
  /** Since when it has been at the level it is at. */
  let since = 0
  for (let i = 0; i < t.length; i += 1) {
    if (!known(v[i])) continue
    // Of the first reading there is, it is not known what it was before.
    if (last < 0 || t[i]! - t[last]! > GAP_MS) {
      since = t[i]! - 1
      runs.push({ ups: [], points: 0 })
    } else if (v[i] !== v[last]) {
      const run = runs.at(-1)!
      if (v[i]! < v[last]!) runs.push({ ups: [], points: 0 })
      else {
        run.points += v[i]! - v[last]!
        run.ups.push({ from: Math.max(since, t[i]! - POINT_MS), to: t[i]! })
      }
      since = t[i]!
    }
    last = i
  }
  return runs.flatMap(({ ups, points }, k) => {
    const isNow = still && k === runs.length - 1
    if (points <= 1 && !isNow) return []
    const climbs: Span[] = []
    ups.forEach(({ from, to }, i) => (i && goesOn(ups, i) ? (climbs.at(-1)!.to = to) : climbs.push({ from, to })))
    if (isNow && climbs.length) climbs.at(-1)!.to = Number.POSITIVE_INFINITY
    return climbs
  })
}

/** The same where it is known what went into it, which says it better: its level only goes up some minutes after
 *  it is plugged in. Where that is not known, by its level. */
export function chargesOf(level: Series, flow: Series | null, still: boolean): Span[] {
  const climbs = climbsOf(level, still)
  if (!flow) return climbs
  const out: Span[] = []
  // Both are of the same readings.
  level.t.forEach((t, i) => {
    const watts = flow.v[i]
    if (!(known(watts) ? watts > 0 : isIn(climbs, t))) return
    const from = level.t[i - 1] ?? t - 1
    if (out.at(-1)?.to === from) out.at(-1)!.to = t
    else out.push({ from, to: t })
  })
  if (still && out.at(-1)?.to === level.t.at(-1)) out.at(-1)!.to = Number.POSITIVE_INFINITY
  return out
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
 *  to speak of the period: a host found a moment ago has no half hour to tell of. So it is while what there
 *  was before is on its way. */
export function coveredOf({ t, v, awaited }: Series, period: number, now: number): number {
  if (awaited) return 0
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
export const lastOf = (series: Series | null): number | null => series?.v[newestIn(series.v)] ?? null

/** Since when a series has been at `limit` or over: null when its newest reading is under it.
 *  `whole` when it was already so at the first reading there is, or the first after a gap, so it is
 *  longer than is known. */
export function overSince({ t, v, minutes = 0 }: Series, limit: number): { at: number; whole: boolean } | null {
  let since: number | null = null
  for (let i = t.length - 1; i >= 0; i -= 1) {
    const value = v[i]
    if (!known(value)) continue
    // A minute was over it from its start.
    const at = t[i]! - (i < minutes ? MINUTE / 2 : 0)
    if (value >= limit) {
      if (since !== null && since - at > GAP_MS) return { at: since, whole: true }
      since = at
    } else if (since === null) return null
    else if (since - at > FORGIVEN_MS) return { at: since, whole: false }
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
