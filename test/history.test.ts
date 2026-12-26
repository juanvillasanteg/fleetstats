import { assert, describe, test } from 'orca/testing'
import { downsample, HistoryRing, toColumns } from '../src/history.ts'
import type { HistoryPoint, Minutes } from '../src/model.ts'
import { dice, gaps } from './helpers.ts'

const p = (t: number, cpu: number | null = 10, mem: number | null = 20) => ({ t, cpu, mem })

test('appends in order and replaces a point that comes too soon after the newest', () => {
  const ring = new HistoryRing(60_000)
  assert.equal(ring.add(p(1_000), 1_000), true)
  assert.equal(ring.add(p(6_000), 6_000), true)
  assert.equal(ring.add(p(6_400, 99), 6_400), true)
  assert.deepEqual(ring.all().map((x) => [x.t, x.cpu]), [[1_000, 10], [6_400, 99]])
})

test('keeps only the window, and never more than the cap', () => {
  const ring = new HistoryRing(10_000, 3)
  for (let t = 0; t <= 20_000; t += 2_000) ring.add(p(t), t)
  assert.deepEqual(ring.all().map((x) => x.t), [16_000, 18_000, 20_000])
  const wide = new HistoryRing(60_000)
  for (let t = 0; t <= 20_000; t += 2_000) wide.add(p(t), t)
  wide.trim(75_000)
  assert.deepEqual(wide.all().map((x) => x.t), [16_000, 18_000, 20_000])
})

test('backfill inserts older points in time order and skips ones that crowd a neighbour', () => {
  const ring = new HistoryRing(60_000)
  ring.add(p(30_000), 30_000)
  ring.add(p(35_000), 35_000)
  assert.equal(ring.add(p(10_000), 35_000), true)
  assert.equal(ring.add(p(20_000), 35_000), true)
  assert.equal(ring.add(p(20_500), 35_000), false)
  assert.equal(ring.add(p(29_800), 35_000), false)
  assert.equal(ring.add(p(-40_000), 35_000), false) // outside the window
  assert.deepEqual(ring.all().map((x) => x.t), [10_000, 20_000, 30_000, 35_000])
  assert.deepEqual(ring.since(20_000).map((x) => x.t), [30_000, 35_000])
})

test('refuses points far in the future or not a number', () => {
  const ring = new HistoryRing(60_000)
  assert.equal(ring.add(p(1_000_000), 0), false)
  assert.equal(ring.add(p(Number.NaN), 0), false)
})

test('columns round to one decimal and keep nulls', () => {
  assert.deepEqual(toColumns([p(1, 12.345, null), p(2, null, 50)]), { t: [1, 2], cpu: [12.3, null], mem: [null, 50] })
})

test('a CPU estimate is marked in its own column, only when some point is one', () => {
  const columns = toColumns([{ ...p(1, 80), cpuEst: true }, p(2, 30)])
  assert.deepEqual(columns.ce, [1, null])
  assert.equal('ce' in toColumns([p(1), p(2)]), false, 'a measured machine sends what it always did')
  assert.deepEqual(downsample({ ...columns, t: [1, 2, 3], cpu: [80, 30, 31], mem: [20, 20, 20], ce: [1, null, null] }, 2).ce, [1, null])
})

test('downsample keeps the newest point', () => {
  const cols = toColumns([p(1), p(2), p(3), p(4), p(5)])
  assert.deepEqual(downsample(cols, 2).t, [1, 3, 5])
  assert.deepEqual(downsample(cols, 4).t, [1, 5])
  assert.deepEqual(downsample(cols, 1), cols)
})

test('insertMissing fills gaps only: it never replaces or crowds a point already there', () => {
  const ring = new HistoryRing(60_000)
  ring.add(p(10_000, 10, 50), 30_000)
  ring.add(p(20_000, 20, 60), 30_000)
  assert.equal(ring.insertMissing(p(20_000, 99, null), 30_000, 2_500), false, 'same time')
  assert.equal(ring.insertMissing(p(21_000, 99, null), 30_000, 2_500), false, 'too close to the newest: not replaced')
  assert.equal(ring.insertMissing(p(9_000, 99, null), 30_000, 2_500), false, 'too close to the oldest')
  assert.equal(ring.insertMissing(p(15_000, 15, null), 30_000, 2_500), true)
  assert.equal(ring.insertMissing(p(25_000, 25, null), 30_000, 2_500), true, 'after the newest, as a new point')
  assert.equal(ring.insertMissing(p(-40_000), 30_000, 2_500), false, 'outside the window')
  assert.deepEqual(ring.all().map((x) => [x.t, x.cpu, x.mem]), [
    [10_000, 10, 50],
    [15_000, 15, null],
    [20_000, 20, 60],
    [25_000, 25, null]
  ])
})

test('RAM in use travels in its own column, only when some point has it, and thins with the rest', () => {
  assert.deepEqual(toColumns([{ t: 1, cpu: 1, mem: 50, ram: 91.26 }, { t: 2, cpu: 2, mem: 51 }]), {
    t: [1, 2],
    cpu: [1, 2],
    mem: [50, 51],
    ram: [91.3, null]
  })
  assert.equal('ram' in toColumns([{ t: 1, cpu: 1, mem: 50 }]), false)
  const cols = toColumns([1, 2, 3, 4, 5].map((t) => ({ t, cpu: t, mem: t, ram: t * 10 })))
  assert.deepEqual(downsample(cols, 2), { t: [1, 3, 5], cpu: [1, 3, 5], mem: [1, 3, 5], ram: [10, 30, 50] })
})

describe('the last six hours, minute by minute', () => {
  const SEC = 1_000
  const MIN = 60 * SEC
  const HOUR = 60 * MIN
  /** A moment at which a minute begins. */
  const NOW = 1_800_000_000_000
  /** A ring with these points, each with its time after NOW, as seen at `end`. */
  function ringOf(points: readonly (Partial<HistoryPoint> & { t: number })[], end = points.at(-1)!.t): { ring: HistoryRing; minutes: Minutes } {
    const ring = new HistoryRing()
    for (const point of points) ring.add({ cpu: null, mem: null, ...point, t: NOW + point.t }, NOW + point.t)
    ring.trim(NOW + end)
    return { ring, minutes: ring.minutes(NOW + end)! }
  }
  /** The figures of one of its columns by the minute after NOW, those that there are. */
  const byMinute = ({ t }: Minutes, column: (number | null)[] | undefined): Record<number, number> => Object.fromEntries(t.flatMap((at, i) => (typeof column?.[i] === 'number' ? [[(at - NOW - 30 * SEC) / MIN, column[i]]] : [])))
  const each = (from: number, to: number, step: number, at: (t: number) => Partial<HistoryPoint>) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => ({ t: from + i * step, ...at(from + i * step) }))

  test('has the average of each minute, and the highest and the lowest there was in it, whether it is in the half hour or before', () => {
    // 10, 20 ... 120 in the first minute, 1 in every other.
    const readings = each(5 * SEC, 50 * MIN, 5 * SEC, (t) => ({ cpu: t <= MIN ? t / 500 : 1, mem: 40 }))
    const { ring, minutes } = ringOf(readings)
    assert.equal(minutes.t.length, 50)
    assert.deepEqual([minutes.mean.cpu![0], minutes.high.cpu![0], minutes.low.cpu![0]], [65, 120, 10])
    assert.deepEqual(new Set(minutes.mean.cpu!.slice(1)), new Set([1]))
    assert.deepEqual(new Set(minutes.high.mem), new Set([40]))
    assert.deepEqual(Object.keys(minutes.mean), ['cpu', 'mem'], 'and nothing of what the host does not give')
    assert.equal(ring.all().length, 361, 'the half hour is as it was')
    assert.deepEqual(ring.minutes(NOW + 50 * MIN), minutes, 'asking changes nothing')
  })

  test('says of a minute what the readings there are in it say, and of one with none, nothing', () => {
    const at = (t: number, cpu: number | null, mem: number | null = null) => ({ t, cpu, mem })
    const { minutes } = ringOf([at(10 * SEC, 80), at(20 * SEC, null, 30), at(8 * MIN + SEC, 10), at(9 * MIN, null), at(9 * MIN + SEC, 0)], HOUR)
    assert.deepEqual(byMinute(minutes, minutes.mean.cpu), { 0: 80, 8: 10, 9: 0 })
    assert.deepEqual(byMinute(minutes, minutes.mean.mem), { 0: 30 })
    assert.deepEqual(minutes.t, Array.from({ length: 10 }, (_, i) => NOW + (i + 0.5) * MIN), 'every minute has its place')
    assert.deepEqual(minutes.mean.cpu, [80, null, null, null, null, null, null, null, 10, 0])
  })

  test('has no holes for a host read once a minute, give or take, and has one where it did not answer', () => {
    const times = [59, 121, 179, 241, 300, 1_000, 1_058].map((s) => s * SEC)
    const { minutes } = ringOf(times.map((t, i) => ({ t, cpu: i + 1 })), HOUR)
    // The reading at 2:01 is the load since the one at 0:59: that of the second minute too.
    assert.deepEqual(byMinute(minutes, minutes.mean.cpu), { 0: 1, 1: 2, 2: 2.5, 3: 4, 4: 4.5, 16: 6, 17: 7 })
    const { minutes: apart } = ringOf([{ t: MIN, cpu: 5 }, { t: MIN + 150 * SEC, cpu: 6 }, { t: MIN + 301 * SEC, cpu: 7 }], HOUR)
    assert.deepEqual(byMinute(apart, apart.mean.cpu), { 0: 5, 1: 6, 2: 6, 3: 6, 6: 7 })
  })

  test('of a figure that stops coming, the hole is only its own', () => {
    const { minutes } = ringOf(each(5 * SEC, 40 * MIN, 5 * SEC, (t) => ({ cpu: 10, ...(t > 10 * MIN && t <= 13 * MIN ? {} : { gt: 60 }) })))
    assert.equal(minutes.mean.cpu!.includes(null), false)
    assert.deepEqual(minutes.t.flatMap((_, i) => (minutes.mean.gt![i] === null ? [i] : [])), [10, 11, 12])
  })

  test('the time of the system is never more than all of it, and is left out of a minute where some reading does not tell them apart', () => {
    const { minutes } = ringOf(each(5 * SEC, 5 * MIN, 5 * SEC, (t) => (t === 3 * MIN ? { cpu: 5 } : t > 4 * MIN ? { cpu: 70, cpuEst: true } : { cpu: 10 + ((t / SEC) % 7) * 11.27, cs: 9.99 + ((t / SEC) % 7) * 3.31 })))
    const { mean, high, low } = minutes
    assert.deepEqual([mean.cs!.map((cs) => cs === null), high.user!.map((user) => user === null)], [[false, false, true, false, true], [false, false, true, false, true]])
    mean.cs!.forEach((cs, i) => assert.ok(cs === null || cs <= mean.cpu![i]!, `${cs} of ${mean.cpu![i]}`))
    assert.equal('user' in mean, false, 'its average is what is left')
    assert.deepEqual([high.cpu![0], high.cs![0], high.user![0], low.user![0]], [77.6, 29.9, 47.8, 0])
    assert.deepEqual(minutes.ce, [null, null, null, null, 1])
  })

  test('an estimate from the load is not mixed with what was measured in the same minute', () => {
    const estimate = { cpu: 90, cpuEst: true }
    const { minutes } = ringOf([{ t: 1 * SEC, ...estimate }, { t: 5 * SEC, cpu: 10, cs: 4 }, { t: 10 * SEC, cpu: 20, cs: 4 }, { t: 15 * SEC, ...estimate }, { t: 70 * SEC, ...estimate }, { t: 80 * SEC, cpu: 50, cpuEst: true }], HOUR)
    const { mean, high, ce } = minutes
    assert.deepEqual([mean.cpu, high.cpu, mean.cs, ce], [[15, 70], [20, 90], [4, null], [null, 1]])
  })

  test('the most that both chips drew is that of one moment, and not what each did at its own', () => {
    const { minutes } = ringOf(each(10 * SEC, MIN, 10 * SEC, (t) => (t === 10 * SEC ? { cw: 100, gw: 20 } : t === 20 * SEC ? { cw: 30, gw: 200 } : t === 30 * SEC ? { cw: 500 } : { cw: 20, gw: 20 })), HOUR)
    assert.deepEqual([minutes.high.cw, minutes.high.gw, minutes.high.watts, minutes.low.watts], [[500], [200], [230], [40]])
  })

  test('of what falls, how low it got is there too', () => {
    const { minutes } = ringOf(each(5 * SEC, 2 * MIN, 5 * SEC, (t) => ({ bat: t <= 30 * SEC ? 50 : t <= 90 * SEC ? 49 : 48 })), HOUR)
    assert.deepEqual([minutes.mean.bat, minutes.low.bat], [[49.5, 48.5], [49, 48]])
  })

  test('holds six hours and nothing older, also after a long silence', () => {
    const readings = each(5 * SEC, 9 * HOUR, 5 * SEC, (t) => ({ cpu: Math.ceil(t / MIN) % 100 }))
    const { ring, minutes } = ringOf(readings)
    assert.deepEqual([minutes.t.length, minutes.t[0], minutes.t.at(-1)], [360, NOW + 3 * HOUR + 30 * SEC, NOW + 9 * HOUR - 30 * SEC])
    minutes.t.forEach((t, i) => assert.equal(minutes.mean.cpu![i], Math.ceil((t - NOW) / MIN) % 100))
    // It went away, and nobody has read it for four hours; and then for a day.
    const later = ring.minutes(NOW + 13 * HOUR)!
    assert.deepEqual([later.t.length, later.t[0], later.t.at(-1)], [120, NOW + 7 * HOUR + 30 * SEC, NOW + 9 * HOUR - 30 * SEC])
    assert.equal(ring.minutes(NOW + 33 * HOUR), null)
    ring.add({ t: NOW + 33 * HOUR, cpu: 7, mem: null }, NOW + 33 * HOUR)
    ring.trim(NOW + 34 * HOUR)
    assert.deepEqual(ring.minutes(NOW + 34 * HOUR)!.mean.cpu, [7])
  })

  test('is only of the minutes that are over, and from when it is asked for', () => {
    const { ring } = ringOf(each(5 * SEC, 2 * HOUR, 5 * SEC, () => ({ cpu: 1 })))
    const last = (at: number) => ring.minutes(NOW + at)!.t.at(-1)! - NOW
    assert.deepEqual([last(HOUR + 59 * SEC), last(HOUR + MIN)], [59.5 * MIN, 60.5 * MIN])
    assert.deepEqual(ring.minutes(NOW + 2 * HOUR, NOW + HOUR)!.t.length, 60)
    assert.equal(ring.minutes(NOW + 2 * HOUR, NOW + 2 * HOUR), null)
    assert.equal(ring.minutes(NOW + 2 * HOUR, Number.NEGATIVE_INFINITY)!.t.length, 120)
    assert.equal(new HistoryRing().minutes(NOW), null)
  })

  test('readings that come late, or closer than they are kept, count once and in their minute', () => {
    const ring = new HistoryRing()
    const end = NOW + 20 * MIN
    for (let t = NOW + 10 * MIN; t <= end; t += 5 * SEC) ring.add({ t, cpu: 10, mem: null }, end)
    // What a host had in its log, found when the panel was opened; and one that replaces the newest.
    for (let t = NOW + 5 * SEC; t < NOW + 10 * MIN; t += 5 * SEC) ring.insertMissing({ t, cpu: 90, mem: null }, end, 2_500)
    ring.insertMissing({ t: NOW + 15 * MIN, cpu: 99, mem: null }, end, 2_500)
    ring.add({ t: end + 100, cpu: 40, mem: null }, end + 100)
    const now = end + 45 * MIN
    ring.trim(now)
    const { mean, high } = ring.minutes(now)!
    assert.deepEqual([mean.cpu!.slice(0, 9), mean.cpu!.slice(10, 19)], [new Array(9).fill(90), new Array(9).fill(10)])
    assert.deepEqual([high.cpu![14], high.cpu!.at(-1)], [10, 40])
  })

  test('is what comes of all the readings there have been, whatever their pace, their holes and when it is asked', () => {
    const roll = dice(11)
    const PACES = [500, 1_000, 5_000, 60_000]
    for (let run = 0; run < 6; run += 1) {
      const ring = new HistoryRing()
      const all: HistoryPoint[] = []
      let now = NOW + roll(MIN)
      let pace = 5_000
      while (now < NOW + 8 * HOUR) {
        if (roll(400) === 0) pace = PACES[roll(4)]!
        now += roll(700) === 0 ? roll(HOUR) : pace + roll(40)
        const point: HistoryPoint = { t: now, cpu: roll(10) ? roll(1_000) / 10 : null, mem: null, ...(roll(3) ? { gt: 30 + roll(60) } : {}) }
        ring.add(point, now, 400)
        all.push(point)
        ring.trim(now)
      }
      const { t, mean, high, low } = ring.minutes(now)!
      assert.ok(gaps(t).every((gap) => gap === MIN), 'none twice, missing or out of its place')
      for (const key of ['cpu', 'gt'] as const) {
        t.forEach((at, i) => {
          const read = all.filter((point) => point.t > at - 30 * SEC && point.t <= at + 30 * SEC)
          // With none in it, the next one stands for it when it is near enough to the one before.
          const next = all.findIndex((point) => point.t > at + 30 * SEC)
          const values = (read.length ? read : next > 0 && all[next]!.t - all[next - 1]!.t <= 150 * SEC ? [all[next]!] : []).flatMap((point) => (typeof point[key] === 'number' ? [point[key]] : []))
          const said = [mean[key]?.[i] ?? null, high[key]?.[i] ?? null, low[key]?.[i] ?? null]
          if (values.length === 0) return assert.deepEqual(said, [null, null, null], `${key} at ${at}`)
          assert.ok(Math.abs(said[0]! - values.reduce((a, b) => a + b) / values.length) < 0.051, `${key} at ${at}`)
          assert.deepEqual(said.slice(1), [Math.max(...values), Math.min(...values)])
        })
      }
    }
  })
})
