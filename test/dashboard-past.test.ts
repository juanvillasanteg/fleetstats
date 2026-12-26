// A time longer than the half hour every snapshot has: what is asked for, how it goes together with what is
// read, and what is said while it is on its way or there is none.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { CORE_STEP_MS, LongCoreRing } from '../src/core-history.ts'
import { HistoryRing, MINUTE_MS as MIN, toColumns } from '../src/history.ts'
import type { HistoryPoint, Minutes } from '../src/model.ts'
import { frameOf, slotsOf, type Series } from '../dashboard/src/charts/slots.ts'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { CORE_MINUTES, MINUTES, pastKeeper, type Asked, type CoreMinutes } from '../dashboard/src/data/past.ts'
import { seriesOf, recentOf, type Machine, type SeriesName } from '../dashboard/src/model/fleet.ts'
import { divideAll, holeOf, hoursOf, plainSpec, readAt } from '../dashboard/src/model/graph.ts'
import { coveredOf, summaryOf, totalOf } from '../dashboard/src/model/history.ts'
import { chartOf } from '../dashboard/src/model/view.ts'
import { SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'

const SEC = 1_000
const HOUR = 60 * MIN
/** In the middle of a minute, for there to be one that is not over. */
const NOW = Date.UTC(2027, 0, 15, 12, 0, 30)

/** Lets what has been answered be taken. */
const answered = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** A keeper whose questions are answered by hand, in any order. */
function asking() {
  const asked: { id: string; input: Asked; answer(minutes: Minutes | null): Promise<void>; fail(): Promise<void> }[] = []
  let changes = 0
  const keeper = pastKeeper<Minutes, Minutes>(
    {
      ...MINUTES,
      ask: (id, input) =>
        new Promise((resolve, reject) => {
          asked.push({ id, input, answer: (minutes) => (resolve(minutes), answered()), fail: () => (reject(new Error('unknown_method')), answered()) })
        })
    },
    () => (changes += 1)
  )
  return { keeper, asked, changes: () => changes }
}
/** Some minutes in a row, the first one starting at `from`, each with its number as the CPU. */
const minutesFrom = (from: number, count: number, rev = 0): Minutes => {
  const t = Array.from({ length: count }, (_, i) => from + (i + 0.5) * MIN)
  const cpu = t.map((at) => (at / MIN) % 100)
  return { rev, t, mean: { cpu }, high: { cpu: cpu.map((value) => value + 5) }, low: { cpu } }
}

describe('asking for what there was before', () => {
  test('all of the period the first time, and each minute only what is new', async () => {
    const { keeper, asked, changes } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    assert.deepEqual(asked.map(({ id, input }) => [id, input]), [['one', { since: NOW - HOUR - MIN }]])
    assert.deepEqual(keeper.of('one', NOW - HOUR, NOW), { kept: null, awaited: true })
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    assert.equal(changes(), 1)
    assert.equal(keeper.of('one', NOW - HOUR, NOW).awaited, false)
    for (const later of [2, 30, 59]) keeper.look('a', ['one'], NOW - HOUR + later * SEC, NOW + later * SEC)
    assert.equal(asked.length, 1, 'not before a minute goes by')
    keeper.look('a', ['one'], NOW - HOUR + MIN, NOW + MIN)
    assert.deepEqual(asked[1]!.input, { since: NOW - MIN, rev: 0 })
    await asked[1]!.answer(minutesFrom(NOW - MIN, 1))
    const { kept } = keeper.of('one', NOW - HOUR + MIN, NOW + MIN)
    assert.deepEqual(kept, { ...minutesFrom(NOW - HOUR, 60) })
    // Nothing new is not that there is nothing.
    keeper.look('a', ['one'], NOW - HOUR + 2 * MIN, NOW + 2 * MIN)
    await asked[2]!.answer(null)
    assert.equal(keeper.of('one', NOW - HOUR + 2 * MIN, NOW + 2 * MIN).kept, kept)
  })

  test('a minute left out between two answers had nothing read, and a figure can come later', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 2))
    keeper.look('a', ['one'], NOW - HOUR + MIN, NOW + MIN)
    const late = minutesFrom(NOW, 1)
    await asked[1]!.answer({ ...late, mean: { cpu: [7], gpu: [50] }, high: { cpu: [7], gpu: [60] }, low: { gpu: [40] } })
    const { kept } = keeper.of('one', NOW - HOUR, NOW + MIN)
    assert.deepEqual([kept!.t.length, kept!.mean.gpu, kept!.high.gpu, kept!.low.cpu], [3, [null, null, 50], [null, null, 60], [(NOW - HOUR + 0.5 * MIN) / MIN % 100, (NOW - HOUR + 1.5 * MIN) / MIN % 100, null]])
  })

  test('another `rev` brings all of them again, which take the place of the ones there were', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    keeper.look('a', ['one'], NOW - HOUR + MIN, NOW + MIN)
    await asked[1]!.answer(minutesFrom(NOW - 3 * HOUR, 180, 1))
    assert.deepEqual(keeper.of('one', NOW - HOUR, NOW + MIN).kept, minutesFrom(NOW - 3 * HOUR, 180, 1))
  })

  test('a longer period asks for all of it at once, though something shorter is on its way, whose answer does not count any more', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    keeper.look('a', ['one'], NOW - 6 * HOUR, NOW + SEC)
    assert.deepEqual(asked.map(({ input }) => input.since), [NOW - HOUR - MIN, NOW - 6 * HOUR - MIN])
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    assert.deepEqual(keeper.of('one', NOW - 6 * HOUR, NOW + SEC), { kept: null, awaited: true })
    await asked[1]!.answer(minutesFrom(NOW - 6 * HOUR, 359))
    assert.equal(keeper.of('one', NOW - 6 * HOUR, NOW + SEC).awaited, false)
    // And going back to the shorter one asks for nothing.
    keeper.look('a', ['one'], NOW - HOUR, NOW + 2 * SEC)
    assert.equal(asked.length, 2)
  })

  test('with only the shorter one there, the longer is awaited, and is asked for again if it fails', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    keeper.look('a', ['one'], NOW - 6 * HOUR, NOW + SEC)
    assert.equal(keeper.of('one', NOW - 6 * HOUR, NOW + SEC).awaited, true)
    assert.equal(keeper.of('one', NOW - HOUR, NOW + SEC).awaited, false)
    await asked[1]!.fail()
    const { kept, awaited } = keeper.of('one', NOW - 6 * HOUR, NOW + SEC)
    assert.deepEqual([kept!.t.length, awaited], [59, false], 'there is what there was')
    keeper.look('a', ['one'], NOW - 6 * HOUR, NOW + 2 * SEC)
    assert.equal(asked.length, 2, 'not at once')
    keeper.look('a', ['one'], NOW - 6 * HOUR + MIN, NOW + MIN + SEC)
    assert.deepEqual(asked[2]!.input, { since: NOW - 6 * HOUR }, 'all of it, and not only what is new')
  })

  test('a worker that does not know the question leaves what every snapshot has, and nothing awaited', async () => {
    const { keeper, asked, changes } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.fail()
    assert.deepEqual([keeper.of('one', NOW - HOUR, NOW), changes()], [{ kept: null, awaited: false }, 1])
  })

  test('each host is asked for on its own, never twice at once, and only while it is looked at', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one', 'two'], NOW - HOUR, NOW)
    keeper.look('a', ['one', 'two'], NOW - HOUR + 9 * MIN, NOW + 9 * MIN)
    assert.deepEqual(asked.map(({ id }) => id), ['one', 'two'])
    await asked[1]!.answer(minutesFrom(NOW - HOUR, 59))
    keeper.look('a', ['two'], NOW - HOUR + 20 * MIN, NOW + 20 * MIN)
    assert.deepEqual(asked.map(({ id }) => id), ['one', 'two', 'two'])
  })

  test('what is too old to reach the half hour there always is, is awaited again', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    assert.equal(keeper.of('one', NOW - HOUR + 24 * MIN, NOW + 24 * MIN).awaited, false)
    assert.equal(keeper.of('one', NOW + HOUR, NOW + 2 * HOUR).awaited, true)
    keeper.look('a', ['one'], NOW + HOUR, NOW + 2 * HOUR)
    assert.deepEqual(asked[1]!.input, { since: NOW - MIN, rev: 0 }, 'from where it was left')
    await asked[1]!.answer(minutesFrom(NOW - MIN, 120))
    assert.deepEqual([keeper.of('one', NOW + HOUR, NOW + 2 * HOUR).awaited, keeper.of('one', NOW + HOUR, NOW + 2 * HOUR).kept!.t.length], [false, 179])
  })

  test('another run of the worker starts over, and what the last one had not answered is let go', async () => {
    const { keeper, asked, changes } = asking()
    keeper.look('a', ['one', 'two'], NOW - HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - HOUR, 59))
    keeper.look('b', ['one'], NOW - HOUR, NOW + SEC)
    assert.deepEqual([keeper.of('one', NOW - HOUR, NOW + SEC).kept, asked.length], [null, 3])
    await asked[1]!.answer(minutesFrom(NOW - HOUR, 59))
    assert.deepEqual([keeper.of('two', NOW - HOUR, NOW + SEC).kept, changes()], [null, 1])
  })

  test('no more than six hours are kept, however long somebody looks', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - 6 * HOUR, NOW)
    await asked[0]!.answer(minutesFrom(NOW - 6 * HOUR, 360))
    keeper.look('a', ['one'], NOW - 4 * HOUR, NOW + 2 * HOUR)
    await asked[1]!.answer(minutesFrom(NOW, 120))
    const { kept } = keeper.of('one', NOW - 4 * HOUR, NOW + 2 * HOUR)
    assert.ok(kept!.t.length <= 361 && kept!.t[0]! < NOW - 4 * HOUR + MIN, String(kept!.t.length))
    assert.ok(Object.values(kept!.mean).every((column) => column!.length === kept!.t.length))
  })
})

/** A host of the samples that has done this for `hours`, read every `every` ms, and what the worker tells of it. */
function past(hours: number, pointAt: (ago: number) => Partial<HistoryPoint> | null, every = 20 * SEC): Machine {
  const ring = new HistoryRing()
  for (let at = NOW - hours * HOUR; at <= NOW; at += every) {
    const point = pointAt(NOW - at)
    if (point) ring.add({ t: at, cpu: null, mem: null, ...point }, at)
  }
  const [machine] = SCENES.three(NOW)
  const history = toColumns(ring.all().filter(({ t }) => t > NOW - 30 * MIN))
  return { ...machine!, history, past: { kept: ring.minutes(NOW), awaited: false } }
}
const series = (machine: Machine, name: SeriesName = 'tot'): Series => seriesOf(machine, name)!
const fleetOf = (machine: Machine, hours: number) => ({ machine, fleet: { machines: [machine], now: NOW, period: hours * HOUR, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false } })

describe('the minutes and the readings as one', () => {
  test('the minutes that are over go first and then the readings since, with no moment twice', () => {
    const all = series(past(6, () => ({ cpu: 30 })))
    assert.equal(all.minutes, 359)
    assert.ok(all.t.every((t, i) => i === 0 || t > all.t[i - 1]!))
    assert.deepEqual(all.t.slice(-3), [NOW - MIN, NOW - 20 * SEC, NOW], 'the middle of the last minute, and what has been read since its end')
    assert.equal(all.t.length, all.v.length)
  })

  test('each counts for the time it lasts: the last minutes, read more often, do not weigh more', () => {
    // 10% for two hours read each minute, and 70% for one more, half of it read each 2 s.
    const ring = new HistoryRing()
    for (let ago = 3 * HOUR; ago >= 0; ago -= ago > 2 * MIN ? MIN : 2 * SEC) ring.add({ t: NOW - ago, cpu: ago >= HOUR ? 10 : 70, mem: null }, NOW - ago)
    const [machine] = SCENES.three(NOW)
    const all = series({ ...machine!, history: toColumns(ring.all()), past: { kept: ring.minutes(NOW), awaited: false } })
    const { mean, high, low } = summaryOf(all, 3 * HOUR, NOW)!
    assert.ok(Math.abs(mean - 30) < 0.5, String(mean))
    assert.deepEqual([high, low], [70, 10])
    // And so in one stretch of a graph, and in what it comes to.
    const [slot] = slotsOf(all, { n: 1, step: 3 * HOUR, start: NOW - 3 * HOUR, end: NOW })
    assert.ok(Math.abs(slot!.mean - 30) < 0.5, String(slot!.mean))
    assert.ok(Math.abs(totalOf(all, 3 * HOUR, NOW) / (3 * HOUR / SEC) - 30) < 0.5)
    // Nor do they among readings alone: one a minute, and then thirty in a minute.
    const plain: Series = { t: [NOW - 2 * MIN, NOW - MIN, ...Array.from({ length: 30 }, (_, i) => NOW - (29 - i) * 2 * SEC)], v: [0, 0, ...Array.from({ length: 30 }, () => 90)] }
    assert.ok(Math.abs(summaryOf(plain, 5 * MIN, NOW)!.mean - 30) < 1, String(summaryOf(plain, 5 * MIN, NOW)!.mean))
  })

  test('the highest and the lowest are those that were read, though a minute is told by its average', () => {
    const machine = past(6, (ago) => ({ cpu: ago === 3 * HOUR ? 99 : ago === 4 * HOUR ? 1 : 40 }))
    const { high, highAt, low, lowAt } = summaryOf(series(machine), 6 * HOUR, NOW)!
    assert.deepEqual([high, low], [99, 1])
    assert.ok(Math.abs(highAt - (NOW - 3 * HOUR)) <= MIN && Math.abs(lowAt - (NOW - 4 * HOUR)) <= MIN)
    // A bar goes up to it, and a line through it.
    const spike = slotsOf(series(machine), frameOf(6 * HOUR, 30, NOW)).filter((slot) => slot!.peak === 99)
    assert.deepEqual([spike.length, spike[0]!.pick], [1, 99])
  })

  test('the two parts of the processor and the watts add up at any moment, in every style', () => {
    const machine = past(6, (ago) => ({ cpu: 40 + 30 * Math.sin(ago / 3e6), cs: 10 + 5 * Math.sin(ago / 1e5), cw: 50 + 20 * Math.sin(ago / 2e5), gw: 100 + 90 * Math.sin(ago / 7e5) }))
    for (const names of [['user', 'sys', 'tot'], ['cpuw', 'gpuw', 'power']] as const) for (const style of ['bars', 'lines', 'pixels'] as const) for (const hours of [1, 6]) {
      const all = divideAll(names.map((name) => plainSpec(series(machine, name))), style, 300, hours * HOUR, NOW)
      const count = all[0]!.slots.length
      for (let k = 0; k < count; k += 1) {
        const [first, second, whole] = all.map((one) => readAt(one, style, k).value)
        assert.ok(Math.abs(first! + second! - whole!) < 0.21, `${names} ${style} ${hours} ${k}: ${first} + ${second} = ${whole}`)
      }
    }
  })

  test('watts are both chips\' while both are known, and those of the only one that is', () => {
    const half = past(6, (ago) => ({ cw: 20, gw: ago > 2 * HOUR ? 100 : null }))
    const both = series(half, 'power')
    assert.deepEqual([both.v[0], both.v[both.minutes! - 1], both.v.at(-1)], [120, null, null], 'and it does not drop')
    assert.equal(series(past(6, () => ({ cw: 20 })), 'power').v.at(-1), 20)
  })

  test('a battery goes by whole points, and how fast it goes is told by the same readings whatever the period', () => {
    const machine = past(6, (ago) => ({ bat: Math.round(20 + ago / (6 * MIN)) }))
    assert.ok(series(machine, 'bat').v.every((level) => Number.isInteger(level)))
    assert.deepEqual(recentOf(machine, 'bat'), seriesOf({ ...machine, past: undefined }, 'bat'))
  })

  test('something that was only read before the half hour is there, and what nobody read is not', () => {
    const machine = past(6, (ago) => ({ cpu: 5, gt: ago > 2 * HOUR ? 60 : null }))
    assert.deepEqual([series(machine, 'gput').v[0], series(machine, 'gput').v.at(-1)], [60, null])
    assert.equal(seriesOf(machine, 'gpu'), null)
    assert.equal(recentOf(machine, 'gput'), null)
  })

  test('a host that slept has a hole, and no average of a time it was not there for', () => {
    const slept = past(6, (ago) => (ago > 1 * HOUR && ago < 4 * HOUR ? null : { cpu: 30 }))
    const slots = slotsOf(series(slept), frameOf(6 * HOUR, 30, NOW))
    assert.deepEqual([slots.filter((slot) => slot === null).length, slots[0]!.mean, slots.at(-1)!.mean], [14, 30, 30])
    const { chart } = { chart: chartOf(fleetOf(slept, 6), 'tot', { title: 'Usage', now: 30 })! }
    assert.deepEqual([chart.told, chart.range!.mean, chart.range!.high], [0, null, '30%'])
    assert.equal(holeOf(chart.series, 6 * HOUR, NOW), 0, 'it is not that there is nothing before')
  })
})

describe('what is said of a longer period', () => {
  test('nothing of it as a whole while it is on its way: what there is has another name', () => {
    const machine = past(6, () => ({ cpu: 30, rx: 1e6 }))
    for (const kept of [null, machine.past!.kept]) {
      const chart = chartOf(fleetOf({ ...machine, past: { kept, awaited: true } }, 6), 'down', { title: 'Received', now: 1, sum: String })!
      assert.deepEqual([chart.range, chart.told, chart.total, holeOf(chart.series, 6 * HOUR, NOW)], [null, 0, null, 0])
      assert.ok(chart.series.t.length > 0, 'and it is drawn')
    }
  })

  test('since when there is anything of the host, which leaves a hole at the start', () => {
    const young = past(2, () => ({ cpu: 30 }))
    const { series } = chartOf(fleetOf(young, 6), 'tot', { title: 'Usage', now: 30 })!
    assert.ok(Math.abs(series.since! - (NOW - 2 * HOUR)) <= MIN)
    assert.ok(Math.abs(holeOf(series, 6 * HOUR, NOW) - 4 / 6) < 0.01)
    assert.equal(holeOf(series, HOUR, NOW), 0)
    // Where the worker keeps none, since the half hour began.
    const none = chartOf(fleetOf({ ...young, past: { kept: null, awaited: false } }, 1), 'tot', { title: 'Usage', now: 30 })!
    assert.ok(Math.abs(holeOf(none.series, HOUR, NOW) - 0.5) < 0.02)
    // And it is of the host, not of one figure that was read later.
    const late = past(6, (ago) => ({ cpu: 30, gpu: ago < HOUR ? 50 : null }))
    assert.equal(holeOf(chartOf(fleetOf(late, 6), 'gpu', { title: 'GPU', now: 50 })!.series, 6 * HOUR, NOW), 0)
  })

  test('with the periods there were, what is drawn and said is what the readings say', () => {
    const { past: _, ...machine } = past(6, (ago) => ({ cpu: 20 + (ago / MIN) % 7 }))
    const short = seriesOf(machine, 'tot')!
    assert.deepEqual(Object.keys(short), ['t', 'v'])
    assert.equal(coveredOf(short, 30 * MIN, NOW), 30 * MIN)
  })

  test('the hours under it are even ones, and one with no room for its text is left out', () => {
    const texts = (width: number, hours: number, ahead = 0): string[] => hoursOf('bars', width, hours * HOUR, NOW, ahead).map(({ text }) => text)
    assert.ok(texts(300, 6).length === 3 && texts(300, 6).every((text) => /^\d[02468]:00$/.test(text)), String(texts(300, 6)))
    assert.ok(texts(300, 1).length >= 2 && texts(300, 1).every((text) => /:[024]0$/.test(text)), String(texts(300, 1)))
    const [last] = hoursOf('bars', 300, 6 * HOUR, NOW).slice(-1)
    const room = 300 - (last!.at / 100) * 300 - 34
    assert.equal(texts(300, 6, 2).length, room < 36 ? 2 : 3)
  })

  test('in a line, a moment before the half hour is told without its seconds', () => {
    const machine = past(6, () => ({ cpu: 30 }))
    const [one] = divideAll([plainSpec(series(machine))], 'lines', 300, HOUR, NOW)
    assert.match(readAt(one!, 'lines', 10).when, /^\d\d:\d\d$/)
  })
})

describe('the cores of a longer period', () => {
  const COUNT = 4
  function cores(hours: number, loadAt: (ago: number, core: number) => number) {
    const ring = new LongCoreRing(COUNT)
    const history = coreHistory()
    const [machine] = SCENES.three(NOW)
    for (let ago = hours * HOUR; ago >= 0; ago -= 20 * SEC) ring.add(Array.from({ length: COUNT }, (_, core) => loadAt(ago, core)), NOW - ago)
    history.record([{ ...machine!, cpu: { ...machine!.cpu, perCore: Array.from({ length: COUNT }, (_, core) => loadAt(0, core)) }, history: { t: [NOW], cpu: [0], mem: [0] } }])
    history.recall(machine!.id, ring.pack())
    const kept = CORE_MINUTES.add(null, ring.packMinutes(NOW)!)
    return { of: (past?: { kept: CoreMinutes | null; awaited: boolean }) => history.of(machine!.id, past)!, kept, ring }
  }

  test('their columns are the average of their minutes, and of what was read since', () => {
    const { of, kept } = cores(6, (ago, core) => (ago > 3 * HOUR ? 10 : 50) + core)
    const columns = of({ kept, awaited: false }).columns(frameOf(6 * HOUR, 60, NOW))
    assert.deepEqual([columns[5], columns.at(-1)], [[10, 11, 12, 13], [50, 51, 52, 53]])
    assert.ok(columns.every(Boolean))
    // Of the half hour alone, as always.
    assert.equal(of().columns(frameOf(6 * HOUR, 60, NOW)).filter(Boolean).length, 6)
  })

  test('each has its own series, with how high it got in each minute', () => {
    const { of, kept, ring } = cores(2, (ago) => (ago === HOUR ? 90 : 20))
    const [first] = of({ kept, awaited: false }).each()
    assert.equal(first!.minutes, kept.read.size)
    assert.equal(Math.max(...(first!.high as number[])), 90)
    assert.ok(first!.t.every((t, i) => i === 0 || t > first!.t[i - 1]!))
    assert.ok(first!.t.at(-1)! > NOW - 2 * CORE_STEP_MS)
    assert.ok(Math.abs(NOW - of({ kept, awaited: false }).since - 2 * HOUR) <= MIN)
    assert.deepEqual([of({ kept, awaited: false }).asked, of({ kept, awaited: true }).asked], [true, false])
    // What is new goes after what there was.
    ring.add([1, 2, 3, 4], NOW + MIN)
    ring.add([1, 2, 3, 4], NOW + 2 * MIN)
    const { since, rev } = CORE_MINUTES.next(kept)
    const more = CORE_MINUTES.add(kept, ring.packMinutes(NOW + 2 * MIN, since, rev)!)
    assert.deepEqual([more.read.size, more.end - kept.end], [kept.read.size + 2, 2 * MIN])
  })

  test('minutes of another number of cores are of no use', () => {
    const { of, kept } = cores(2, () => 20)
    assert.equal(of({ kept: { ...kept, count: 8 }, awaited: false }).each()[0]!.minutes, undefined)
  })
})
