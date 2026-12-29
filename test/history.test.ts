import { assert, describe, test } from 'orca/testing'
import { coreMinutes, LongCoreRing } from '../src/core-history.ts'
import { downsample, HistoryRing, toColumns } from '../src/history.ts'
import { systemPointOf } from '../src/merge.ts'
import type { HistoryPoint, MacSystem, Minutes } from '../src/model.ts'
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

test('an estimate of the CPU takes no place from what was measured, whichever way that comes, and stays with its memory', () => {
  const ring = new HistoryRing()
  const now = 101_000
  const estimate = { ...p(100_000, 96), cpuEst: true }
  ring.add(estimate, now)
  assert.equal(ring.add(p(99_500, 30), now), true)
  assert.equal(ring.insertMissing(p(97_600, 31), now, 1_500), true)
  assert.deepEqual(ring.all(), [p(97_600, 31), p(99_500, 30), estimate])
  // What was measured does keep its place, and so does an estimate from another, and from what says nothing of the CPU.
  for (const close of [p(99_000, 50), { ...estimate, t: 99_800 }, p(99_990, null)]) {
    assert.deepEqual([ring.add(close, now, 1_000), ring.insertMissing(close, now, 2_500)], [false, false], JSON.stringify(close))
  }
  // Two are never of the same moment.
  assert.equal(ring.insertMissing(p(100_000, 40), now, 2_500), false)
  ring.add(p(100_000, 40), now)
  assert.deepEqual(ring.all().map(({ t, cpu }) => [t, cpu]), [[97_600, 31], [99_500, 30], [100_000, 40]])
})

describe('what a counter says is of all the time since it was last read', () => {
  const at = (seconds: number, more: Partial<HistoryPoint> = {}): HistoryPoint => ({ ...p(seconds * 1_000), ...more })
  /** The network, the disk and the watts of what there is after these come. */
  const kept = (...points: HistoryPoint[]): (number | undefined)[][] => {
    const ring = new HistoryRing()
    for (const point of points) ring.add(point, 200_000)
    return ring.all().map(({ rx, dr, cw, gw }) => [rx, dr, cw, gw].map((value) => value ?? undefined))
  }
  const all = { rx: 7, dr: 8, cw: 9, gw: 10 }

  test('so the readings on the way that did not have it are given it, but the watts of a GPU, which may have been asleep', () => {
    const none = [undefined, undefined, undefined, undefined]
    assert.deepEqual(kept(at(0, { rx: 1, dr: 2, cw: 3, gw: 4 }), at(5), at(10, { cpuEst: true }), at(15, all)), [[1, 2, 3, 4], [7, 8, 9, undefined], [7, 8, 9, undefined], [7, 8, 9, 10]])
    assert.deepEqual(kept(at(0, { rx: 1 }), at(5, { dr: 5 }), at(10, all)), [[1, undefined, undefined, undefined], [7, 5, undefined, undefined], [7, 8, 9, 10]], 'each from when it was read')
    assert.deepEqual(kept(at(0), at(5), at(10, all)), [none, none, [7, 8, 9, 10]], 'of one that had not been, nobody knows since when')
    assert.deepEqual(kept(at(0, all), at(75), at(150, all)).length, 3)
    assert.deepEqual([kept(at(0, all), at(75), at(150, all))[1]![0], kept(at(0, all), at(75), at(151, all))[1]![0]], [7, undefined], 'nor over a gap')
  })

  test('but not from before it began again: those of the network with another adapter, or after there was none', () => {
    assert.deepEqual(kept(at(0, all), at(5), at(10, { begins: ['rx', 'tx'] }), at(15), at(20, all)).map(([rx, dr]) => [rx, dr]), [[7, 8], [undefined, 8], [undefined, 8], [7, 8], [7, 8]])
    const system = (net: object | null) => systemPointOf({ net, disk: null, gpu: null, battery: null } as MacSystem)
    assert.deepEqual([system({ iface: 'eth0', rxBytesPerSec: null, txBytesPerSec: null }), system({ iface: 'eth0', rxBytesPerSec: 0, txBytesPerSec: 0 }), system(null)], [{ begins: ['rx', 'tx'] }, { rx: 0, tx: 0 }, {}])
  })

  test('nor the watts of a Mac, which are what its processor draws at that moment', () => {
    assert.deepEqual(kept(at(0, all), at(5), at(10, { ...all, begins: ['cw'] })).map(([rx, , cw]) => [rx, cw]), [[7, 9], [7, undefined], [7, 9]])
    const system = { net: { iface: 'en0', rxBytesPerSec: null, txBytesPerSec: null }, disk: null, gpu: null, battery: null, power: { cpuW: 9, gpuW: null } } as MacSystem
    assert.deepEqual([systemPointOf(system, 'darwin'), systemPointOf({ ...system, power: null }, 'darwin')], [{ cw: 9, begins: ['rx', 'tx', 'cw'] }, { begins: ['rx', 'tx'] }])
  })

  test('nor what the readings on the way had from before, once it is known since when it was measured', () => {
    const measured = (from: number, points: HistoryPoint[], said: Partial<HistoryPoint> = { dr: 90, dw: 30 }) => {
      const ring = new HistoryRing()
      for (const point of points) ring.add(point, 200_000)
      ring.measured(said, from * 1_000)
      return { dr: ring.all().map(({ dr }) => dr), dw: ring.all().map(({ dw }) => dw), changedFrom: ring.changedFrom }
    }
    const was = { dr: 10, dw: 10, rx: 7 }
    assert.deepEqual(measured(5, [at(0, was), at(5, was), at(10, was), at(15, was)]), { dr: [10, 10, 90, 90], dw: [10, 10, 30, 30], changedFrom: 10_000 })
    // One of 5 s that began one second before: a fifth of what was known, and the rest of what was measured.
    assert.deepEqual(measured(6, [at(0, was), at(5, was), at(10, was), at(15, was)]).dr, [10, 10, 10 * 0.2 + 90 * 0.8, 90])
    assert.deepEqual(measured(5, [at(0), at(5), at(10), at(15, was)], { dr: 90 }), { dr: [undefined, undefined, 90, 90], dw: [undefined, undefined, undefined, 10], changedFrom: 10_000 }, 'only what is said')
    assert.deepEqual(measured(20, [at(0, was), at(15, was)]).dr, [10, 10])
    // A minute that had been told is told again.
    const ring = new HistoryRing()
    for (const seconds of [0, 30, 59, 61]) ring.add(at(seconds, was), 200_000)
    const { rev } = ring.minutes(61_000, 0)!
    ring.measured({ dr: 90 }, 60_500)
    assert.ok(ring.minutes(61_000, 0)!.rev > rev)
  })

  test('and a minute that had been told is told again, with who asked for the readings told how far back that goes', () => {
    const ring = new HistoryRing()
    const now = 200_000
    for (const point of [at(0, all), at(5, all), at(50), at(62), at(70)]) ring.add(point, now)
    const before = ring.minutes(now, 0)!
    assert.deepEqual([before.t.length, before.read!.rx, ring.changedFrom], [1, [5_000], 70_000])
    ring.add(at(75, all), now)
    const after = ring.minutes(now, now, before.rev)!
    assert.deepEqual([after.rev > before.rev, after.t.length, after.read?.rx, ring.changedFrom], [true, 1, undefined, 50_000])
    ring.add(at(80, all), now)
    assert.equal(ring.changedFrom, 80_000)
  })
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

  test('says for how long each figure was read in a minute, where that was not all of it', () => {
    const { minutes } = ringOf(each(5 * SEC, 4 * MIN, 5 * SEC, (t) => ({ cpu: 10, cs: 4, mem: 30, ...(t <= MIN + 20 * SEC ? { gw: 50 } : {}), ...(t > 2 * MIN && t % (10 * SEC) === 0 ? { gt: 50 } : {}) })))
    assert.deepEqual(minutes.read, { gw: [null, 20 * SEC, null, null], gt: [null, null, 30 * SEC, 30 * SEC] }, 'nor of one in which it was not read at all')
    // One found in the middle of a minute; and the parts of the processor are of all that it did, or not known.
    const found = ringOf([...each(MIN + 40 * SEC, 4 * MIN, 5 * SEC, (t) => ({ cpu: 10, ...(t === 100 * SEC || t > 3 * MIN + 10 * SEC ? {} : { cs: 4 }) }))]).minutes
    assert.deepEqual(found.read, { cpu: [25 * SEC, null, null], cs: [25 * SEC, null, null], user: [25 * SEC, null, null] })
    assert.deepEqual(found.mean.cs, [4, 4, null])
    assert.equal('read' in ringOf(each(5 * SEC, 4 * MIN, 5 * SEC, () => ({ cpu: 10 }))).minutes, false, 'one that has always been read sends what it did')
  })

  test('has no holes for a host read once a minute, give or take, and has one where it did not answer', () => {
    const times = [59, 121, 179, 241, 300, 1_000, 1_058].map((s) => s * SEC)
    const { minutes } = ringOf(times.map((t, i) => ({ t, cpu: i + 1 })), HOUR)
    // The reading at 2:01 is the load since the one at 0:59: all of the second minute, and a second of the
    // two beside it. One with nothing before it says so of 5 s.
    assert.deepEqual(byMinute(minutes, minutes.mean.cpu), { 0: 1.2, 1: 2, 2: 3, 3: 4, 4: 5, 16: 6.8, 17: 7 })
    const { minutes: apart } = ringOf([{ t: MIN, cpu: 5 }, { t: MIN + 150 * SEC, cpu: 6 }, { t: MIN + 301 * SEC, cpu: 7 }], HOUR)
    assert.deepEqual(byMinute(apart, apart.mean.cpu), { 0: 5, 1: 6, 2: 6, 3: 6, 6: 7 })
  })

  test('weighs each reading by the time it stands for, which is what the map of the cores does', () => {
    // At 5%, read once a minute. Half way through a minute a panel is opened, and it is at 80%.
    const readings = [...each(30 * SEC, 5.5 * MIN, MIN, () => ({ cpu: 5 })), ...each(5.5 * MIN + 5 * SEC, 8 * MIN, 5 * SEC, () => ({ cpu: 80 }))]
    const { minutes } = ringOf(readings)
    assert.deepEqual(minutes.mean.cpu, [5, 5, 5, 5, 5, 42.5, 80, 80])
    const cores = new LongCoreRing(1)
    for (const { t, cpu } of readings) cores.add([cpu!], NOW + t)
    const read = coreMinutes(cores.packMinutes(NOW + 8 * MIN)!)
    assert.deepEqual(minutes.t.map((at) => read.get(at - 30 * SEC)!.mean[0]), [5, 5, 5, 5, 5, 43, 80, 80])
  })

  test('has no holes for a host that a person has read more seldom, unless more than one reading in a row is missing', () => {
    const gap = 750 * SEC
    const readings = each(5 * MIN, 2 * HOUR, 5 * MIN, (t) => (t === 30 * MIN || (t > HOUR && t < 75 * MIN) ? {} : { cpu: t / MIN, gap })).filter(({ cpu }) => cpu)
    const { minutes } = ringOf(readings, 2 * HOUR)
    // One a moment after another takes its place, and what there was before it.
    const ring = new HistoryRing()
    for (const [t, more] of [[5 * MIN, {}], [10 * MIN, { gap }], [10 * MIN + 400, {}]] as const) ring.add({ t: NOW + t, cpu: 1, mem: null, ...more }, NOW + t)
    assert.equal(ring.size, 2)
    assert.deepEqual(ring.minutes(NOW + 10 * MIN + 400)!.mean.cpu, [1, 1, 1, 1, 1, 1])
    const said = byMinute(minutes, minutes.mean.cpu)
    assert.deepEqual([said[5], said[9], said[25], said[34], said[59]], [10, 10, 35, 35, 60])
    assert.deepEqual(minutes.t.flatMap((_, i) => (minutes.mean.cpu![i] === null ? [i + 4] : [])), Array.from({ length: 14 }, (_, i) => 60 + i))
  })

  test('of a figure that stops coming, the hole is only its own', () => {
    const { minutes } = ringOf(each(5 * SEC, 40 * MIN, 5 * SEC, (t) => ({ cpu: 10, ...(t > 10 * MIN && t <= 13 * MIN ? {} : { gt: 60 }) })))
    assert.equal(minutes.mean.cpu!.includes(null), false)
    assert.deepEqual(minutes.t.flatMap((_, i) => (minutes.mean.gt![i] === null ? [i] : [])), [10, 11, 12])
  })

  test('the time of the system is never more than all of it, and is left out of a minute where many of its readings do not tell them apart', () => {
    const { minutes } = ringOf(each(5 * SEC, 5 * MIN, 5 * SEC, (t) => (t > 2 * MIN && t <= 2 * MIN + 20 * SEC ? { cpu: 5 } : t > 4 * MIN ? { cpu: 70, cpuEst: true } : { cpu: 10 + ((t / SEC) % 7) * 11.27, cs: 9.99 + ((t / SEC) % 7) * 3.31 })))
    const { mean, high, low } = minutes
    assert.deepEqual([mean.cs!.map((cs) => cs === null), high.user!.map((user) => user === null)], [[false, false, true, false, true], [false, false, true, false, true]])
    mean.cs!.forEach((cs, i) => assert.ok(cs === null || cs <= mean.cpu![i]!, `${cs} of ${mean.cpu![i]}`))
    assert.equal('user' in mean, false, 'its average is what is left')
    assert.deepEqual([high.cpu![0], high.cs![0], high.user![0], low.user![0]], [77.6, 29.9, 47.8, 0])
    assert.deepEqual(minutes.ce, [null, null, null, null, 1])
  })

  test('of a minute in which only some readings do not tell them apart, all that it did is shared out as in the others', () => {
    /** Two minutes at 40%, with 10 for the system, but for these readings of the second one, at 100. */
    const minuteOf = (isMissing: (t: number) => boolean): Minutes => ringOf(each(5 * SEC, 2 * MIN, 5 * SEC, (t) => (isMissing(t - MIN) ? { cpu: 100 } : { cpu: 40, cs: 10 }))).minutes
    // The first of the readings of a minute, one in the middle, and a quarter of them.
    for (const [missing, mean] of [[[5], 45], [[35], 45], [[5, 10, 15], 55], [[20, 40, 60], 55]] as const) {
      const { mean: is, high, low } = minuteOf((t) => missing.some((s) => t === s * SEC))
      assert.deepEqual([is.cpu, is.cs], [[40, mean], [10, Math.round((mean / 4) * 10) / 10]], String(missing))
      assert.deepEqual([high.cpu, low.cs, low.user], [[40, 100], [10, 10], [30, 30]])
      assert.deepEqual([high.cs, high.user], [[10, is.cs![1]], [30, Math.round(mean * 7.5) / 10]], 'no lower than the average')
    }
    assert.deepEqual(minuteOf((t) => t > 0 && t <= 20 * SEC).mean.cs, [10, null])
    // Of one that did nothing but while nobody knows of what, there is no saying.
    assert.deepEqual(ringOf(each(5 * SEC, 2 * MIN, 5 * SEC, (t) => (t === 90 * SEC ? { cpu: 60 } : { cpu: 0, cs: 0 }))).minutes.mean.cs, [0, null])
  })

  test('a minute in which the processor was not read says nothing of its parts, between two that do', () => {
    const { mean, high } = ringOf(each(5 * SEC, 3 * MIN, 5 * SEC, (t) => (t > MIN && t <= 2 * MIN ? { mem: 50 } : { cpu: 40, cs: 10 }))).minutes
    assert.deepEqual([mean.cpu, mean.cs, high.cs, high.user], [[40, null, 40], [10, null, 10], [10, null, 10], [30, null, 30]])
  })

  test('an estimate from the load is not mixed with what was measured in the same minute', () => {
    const estimate = { cpu: 90, cpuEst: true }
    const { minutes } = ringOf([{ t: 1 * SEC, ...estimate }, { t: 5 * SEC, cpu: 10, cs: 4 }, { t: 10 * SEC, cpu: 20, cs: 4 }, { t: 15 * SEC, ...estimate }, { t: 70 * SEC, ...estimate }, { t: 80 * SEC, cpu: 50, cpuEst: true }], HOUR)
    const { mean, high, ce } = minutes
    assert.deepEqual([mean.cpu, high.cpu, mean.cs, ce], [[15.6, 70], [20, 90], [4, null], [null, 1]])
  })

  test('the most that both chips drew is that of one moment, and not what each did at its own', () => {
    const { minutes } = ringOf(each(10 * SEC, MIN, 10 * SEC, (t) => (t === 10 * SEC ? { cw: 100, gw: 20 } : t === 20 * SEC ? { cw: 30, gw: 200 } : t === 30 * SEC ? { cw: 500 } : { cw: 20, gw: 20 })), HOUR)
    assert.deepEqual([minutes.high.cw, minutes.high.gw, minutes.high.watts, minutes.low.watts], [[500], [200], [230], [40]])
  })

  test('of what falls, how low it got is there too, and a battery is told in whole points', () => {
    const { minutes } = ringOf(each(5 * SEC, 2 * MIN, 5 * SEC, (t) => ({ bat: t <= 30 * SEC ? 50 : t <= 90 * SEC ? 49 : 48 })), HOUR)
    assert.deepEqual([minutes.mean.bat, minutes.low.bat], [[50, 49], [49, 48]])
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
    const seen = (end: number) => ringOf(each(5 * SEC, end, 5 * SEC, () => ({ cpu: 1 })), end)
    const { ring } = seen(2 * HOUR)
    assert.deepEqual([HOUR + 59 * SEC, HOUR + MIN].map((end) => seen(end).minutes.t.at(-1)! - NOW), [59.5 * MIN, 60.5 * MIN])
    assert.deepEqual(ring.minutes(NOW + 2 * HOUR, NOW + HOUR)!.t.length, 60)
    assert.deepEqual([1, 59_999].map((ms) => ring.minutes(NOW + 2 * HOUR, NOW + HOUR + ms)!.t.length), [59, 59], 'one that had begun is not since then')
    assert.equal(ring.minutes(NOW + 2 * HOUR, NOW + 2 * HOUR), null)
    assert.equal(ring.minutes(NOW + 2 * HOUR, Number.NEGATIVE_INFINITY)!.t.length, 120)
    assert.equal(new HistoryRing().minutes(NOW), null)
  })

  test('a minute is over when there is a reading from after it, or it is too late for one', () => {
    const ring = new HistoryRing()
    const add = (t: number, cpu: number, gap?: number): boolean => ring.add({ t: NOW + t, cpu, mem: null, ...(gap && { gap }) }, NOW + t)
    const told = (at: number) => ring.minutes(NOW + at)?.mean.cpu ?? null
    for (let t = 5 * SEC; t <= 50 * SEC; t += 5 * SEC) add(t, 10)
    assert.equal(told(MIN + SEC), null, 'what a host has done since is still in its log')
    add(55 * SEC, 100)
    add(MIN, 100)
    assert.deepEqual(told(MIN + SEC), [25])
    add(MIN + 30 * SEC, 40)
    assert.deepEqual([told(4 * MIN), told(4 * MIN + SEC)], [[25], [25, 40]], 'it went away')
    add(20 * MIN + 30 * SEC, 7, 10 * MIN)
    assert.deepEqual([told(30 * MIN)!.length, told(30 * MIN + 31 * SEC)!.at(-1)], [20, 7], 'this one is read every few minutes')
  })

  test('one that had been told can change, and then all are told again; else, only what is new', () => {
    const roll = dice(7)
    const ring = new HistoryRing()
    /** What a panel has, by the time of each: it asks as src/protocol.ts says. */
    let panel = new Map<number, number | null>()
    let rev: number | undefined
    let again = 0
    const ask = (now: number): void => {
      const got = ring.minutes(now, Math.max(...panel.keys(), 0) + (panel.size ? 30 * SEC : 0), rev)
      if (got) {
        if (got.rev !== rev) {
          again += 1
          panel = new Map()
        }
        rev = got.rev
        got.t.forEach((t, i) => {
          assert.ok(!panel.has(t), 'none twice')
          panel.set(t, got.mean.cpu![i]!)
        })
      }
      const { t, mean } = ring.minutes(now)!
      assert.deepEqual(t.map((at) => panel.get(at) ?? null), mean.cpu)
    }
    let now = NOW
    let late = 0
    for (let turn = 0; turn < 3_000; turn += 1) {
      const before = now
      now += roll(200) === 0 ? 3 * MIN + roll(HOUR) : 5 * SEC
      // It has not answered, and is asked for meanwhile. Some of what it did comes only now, from its log.
      if (now - before > 5 * SEC && roll(2)) {
        late += 1
        ask(now - 3 * MIN)
        for (let t = Math.max(before, now - 16 * MIN) + 3 * SEC; t < now - 3 * SEC; t += 5 * SEC) ring.insertMissing({ t, cpu: roll(100), mem: null }, now, 2_500)
      }
      ring.add({ t: now, cpu: roll(100), mem: null }, now)
      if (roll(20) === 0) ask((now += roll(4) * MIN))
    }
    assert.ok(again > 5 && again <= late + 1, `${again} times all of them, for ${late} logs`)
  })

  test('has too what a host did before the half hour, as its log says, if nothing later has gone there', () => {
    const ring = new HistoryRing()
    const now = NOW + 7 * HOUR
    const recall = (t: number, cpu: number): boolean => ring.insertMissing({ t, cpu, mem: null }, now, 2_500)
    // It slept for three hours after that.
    for (let t = NOW + 3 * HOUR + 5 * SEC; t <= NOW + 3 * HOUR + 5 * MIN; t += 5 * SEC) assert.equal(recall(t, 30), false, 'the half hour is as it was')
    recall(NOW + 59 * MIN, 99)
    ring.add({ t: NOW + 6 * HOUR, cpu: 40, mem: null }, NOW + 6 * HOUR)
    recall(NOW + 6 * HOUR - 5 * SEC, 99)
    assert.equal(recall(now - 5 * SEC, 50), true)
    ring.add({ t: now, cpu: 50, mem: null }, now)
    assert.equal(ring.size, 2)
    recall(NOW + 3 * HOUR, 99)
    recall(now - 31 * MIN, 60)
    const minutes = ring.minutes(now)!
    assert.deepEqual(byMinute(minutes, minutes.mean.cpu), { 180: 30, 181: 30, 182: 30, 183: 30, 184: 30, 359: 40, 388: 60, 419: 50 })
    assert.equal(minutes.rev, 0, 'nobody had been told')
    recall(now - 30.5 * MIN, 60)
    assert.equal(ring.minutes(now, now, minutes.rev)!.t.length, minutes.t.length, 'all again')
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
    const PACES = [500, SEC, 5 * SEC, MIN, 5 * MIN]
    const seen = { paces: new Set<number>(), holes: 0 }
    for (let run = 0; run < 6; run += 1) {
      const ring = new HistoryRing()
      const all: HistoryPoint[] = []
      let now = NOW + roll(MIN)
      let pace = 5 * SEC
      while (now < NOW + 8 * HOUR) {
        if (roll(400) === 0 || (pace >= MIN && roll(20) === 0)) pace = PACES[roll(PACES.length)]!
        seen.paces.add(pace)
        now += roll(700) === 0 ? roll(HOUR) : pace + roll(40)
        const point: HistoryPoint = { t: now, cpu: roll(10) ? roll(1_000) / 10 : null, mem: null, ...(roll(3) ? { gt: 30 + roll(60) } : {}), ...(pace === 5 * MIN && { gap: 750 * SEC }) }
        ring.add(point, now, 400)
        all.push(point)
        ring.trim(now)
      }
      /** The readings that say something of each minute, by its number, and of how much of it. */
      const of = new Map<number, { point: HistoryPoint; ms: number }[]>()
      all.forEach((point, i) => {
        const before = all[i - 1]?.t ?? 0
        const minute = Math.ceil(point.t / MIN) * MIN - MIN
        let from = point.t - before <= (point.gap ?? 150 * SEC) ? before : Math.max(point.t - 5 * SEC, minute)
        if (from !== before) seen.holes += 1
        for (; from < point.t; from = Math.floor(from / MIN) * MIN + MIN) {
          const n = Math.floor(from / MIN)
          of.set(n, [...(of.get(n) ?? []), { point, ms: Math.min(point.t, n * MIN + MIN) - from }])
        }
      })
      const { t, mean, high, low, read: told } = ring.minutes(now)!
      assert.ok(gaps(t).every((gap) => gap === MIN), 'none twice, missing or out of its place')
      for (const key of ['cpu', 'gt'] as const) {
        t.forEach((at, i) => {
          const read = (of.get(Math.floor(at / MIN)) ?? []).flatMap(({ point, ms }) => (typeof point[key] === 'number' ? [{ value: point[key], ms }] : []))
          const said = [mean[key]?.[i] ?? null, high[key]?.[i] ?? null, low[key]?.[i] ?? null]
          if (read.length === 0) return assert.deepEqual([...said, told?.[key]?.[i] ?? null], [null, null, null, null], `${key} at ${at}`)
          const sum = (what: (one: (typeof read)[number]) => number): number => read.reduce((total, one) => total + what(one), 0)
          assert.equal(told?.[key]?.[i] ?? MIN, sum(({ ms }) => ms), `how long, ${key} at ${at}`)
          assert.ok(Math.abs(said[0]! - sum(({ value, ms }) => value * ms) / sum(({ ms }) => ms)) < 0.051, `${key} at ${at}`)
          const values = read.map(({ value }) => value)
          assert.deepEqual(said.slice(1), [Math.max(...values), Math.min(...values)])
        })
      }
    }
    assert.deepEqual([seen.paces.size, seen.holes > 10], [PACES.length, true], 'there has been some of everything')
  })
})
