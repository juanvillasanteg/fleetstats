// A time longer than the half hour every snapshot has: what is asked for, how it goes together with what is
// read, and what is said while it is on its way or there is none.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { CORE_STEP_MS, LongCoreRing } from '../src/core-history.ts'
import { HistoryRing, MINUTE_MS as MIN, toColumns } from '../src/history.ts'
import type { HistoryPoint, Minutes } from '../src/model.ts'
import { frameOf, slotsOf, type Series } from '../dashboard/src/charts/slots.ts'
import { createFleetBinding } from '../dashboard/src/data/binding.ts'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { CORE_MINUTES, GPU_MINUTES, MINUTES, pastKeeper, type Asked, type CoreMinutes } from '../dashboard/src/data/past.ts'
import { MINUTES as CHOICES, STYLES } from '../dashboard/src/data/prefs.ts'
import { seriesOf, recentOf, type Machine, type SeriesName } from '../dashboard/src/model/fleet.ts'
import { divideAll, hoursOf, labelOf, plainSpec, readAt } from '../dashboard/src/model/graph.ts'
import { coveredOf, summaryOf } from '../dashboard/src/model/history.ts'
import { howOf } from '../dashboard/src/model/story.ts'
import { chartOf } from '../dashboard/src/model/view.ts'
import { clock } from '../dashboard/src/text/figures.ts'
import { healthOf, SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'
import { flush } from './helpers.ts'

/** All that is sent, however late it is of. */
const ANY = Number.POSITIVE_INFINITY

const SEC = 1_000
const HOUR = 60 * MIN
/** In the middle of a minute, for there to be one that is not over. */
const NOW = Date.UTC(2027, 0, 15, 12, 0, 30)

/** A keeper whose questions are answered by hand, in any order. */
function asking() {
  const asked: { id: string; input: Asked; answer(minutes: Minutes | null): Promise<void>; fail(): Promise<void> }[] = []
  let changes = 0
  const past = pastKeeper<Minutes, Minutes>(
    {
      ...MINUTES,
      ask: (id, input) =>
        new Promise((resolve, reject) => {
          asked.push({ id, input, answer: (minutes) => (resolve(minutes), flush()), fail: () => (reject(new Error('unknown_method')), flush()) })
        })
    },
    () => (changes += 1)
  )
  /** The newest reading of each host is of now, unless it is said. */
  const look = (run: string, ids: readonly string[], from: number, now: number, last = now): void => past.look(run, ids.map((id) => ({ id, last })), from, now)
  return { keeper: { ...past, look }, asked, changes: () => changes }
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

  test('for how long a minute was read is kept when more comes, and when what is new says nothing of it', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW, NOW - MIN)
    await asked[0]!.answer({ ...minutesFrom(NOW - 3 * MIN, 3), read: { cpu: [20_000, null, 5_000] } })
    assert.deepEqual(keeper.of('one', NOW - HOUR, NOW).kept!.read, { cpu: [20_000, null] }, 'and is left out with its minute')
    keeper.look('a', ['one'], NOW - HOUR + MIN, NOW + MIN)
    await asked[1]!.answer(minutesFrom(NOW - MIN, 1))
    keeper.look('a', ['one'], NOW - HOUR + 2 * MIN, NOW + 2 * MIN)
    await asked[2]!.answer({ ...minutesFrom(NOW, 1), read: { gpu: [7_000] } })
    assert.deepEqual(keeper.of('one', NOW - HOUR, NOW + 2 * MIN).kept!.read, { cpu: [20_000, null, null, null], gpu: [null, null, null, 7_000] })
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
    assert.deepEqual([kept!.t.length, awaited], [59, true], 'there is what there was, and nobody has said that it is all')
    assert.equal(keeper.of('one', NOW - HOUR, NOW + SEC).awaited, false, 'nor is what was there before in doubt')
    keeper.look('a', ['one'], NOW - 6 * HOUR, NOW + 2 * SEC)
    assert.equal(asked.length, 2, 'not at once')
    keeper.look('a', ['one'], NOW - 6 * HOUR + MIN, NOW + MIN + SEC)
    assert.deepEqual(asked[2]!.input, { since: NOW - 6 * HOUR }, 'all of it, and not only what is new')
    await asked[2]!.answer(minutesFrom(NOW - 6 * HOUR, 360))
    assert.equal(keeper.of('one', NOW - 6 * HOUR + MIN, NOW + MIN + SEC).awaited, false)
  })

  test('nobody answering is not that there is nothing: it is awaited, and asked for each minute, until somebody does', async () => {
    const { keeper, asked, changes } = asking()
    for (let minute = 0; minute < 3; minute += 1) {
      const now = NOW + minute * MIN
      keeper.look('a', ['one'], now - HOUR, now)
      await asked[minute]!.fail()
      keeper.look('a', ['one'], now - HOUR + SEC, now + SEC)
      assert.deepEqual([keeper.of('one', now - HOUR, now), changes(), asked.length], [{ kept: null, awaited: true }, 0, minute + 1])
    }
    keeper.look('a', ['one'], NOW - HOUR + 3 * MIN, NOW + 3 * MIN)
    await asked[3]!.answer(null)
    assert.deepEqual([keeper.of('one', NOW - HOUR + 3 * MIN, NOW + 3 * MIN), changes()], [{ kept: null, awaited: false }, 1], 'an answer with nothing is one')
  })

  test('only a worker that does not know the question has nothing, and any other failure is one', async () => {
    const failing = (error: unknown) => createFleetBinding({ plugin: { request: () => Promise.reject(error), on: () => ({ dispose() {} }) } }, { isVisible: () => false, onVisibilityChange: () => () => {}, setInterval: () => 0, clearInterval: () => {} })
    for (const ask of ['minutes', 'coreMinutes'] as const) {
      assert.equal(await failing(Object.assign(new Error('no'), { code: 'unknown_method' }))[ask]('one', { since: 0 }), null)
      for (const code of ['timeout', 'unavailable', 'rate_limited', undefined]) await assert.rejects(failing(Object.assign(new Error('no'), { code }))[ask]('one', { since: 0 }))
      await assert.rejects(failing(undefined)[ask]('one', { since: 0 }))
    }
  })

  test('what was over after it was asked for is left out, for a panel that is paused, and comes when it goes on', async () => {
    const { keeper, asked } = asking()
    // Paused twenty minutes ago, and a longer period is chosen only now.
    const paused = NOW - 20 * MIN
    keeper.look('a', ['one'], paused - HOUR, paused)
    await asked[0]!.answer({ ...minutesFrom(NOW - 90 * MIN, 90), ce: Array.from({ length: 90 }, () => null) })
    const { kept } = keeper.of('one', paused - HOUR, paused)
    assert.equal(kept!.t.at(-1), paused - MIN / 2)
    assert.ok([kept!.ce, kept!.mean.cpu, kept!.high.cpu, kept!.low.cpu].every((column) => column!.length === kept!.t.length))
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    assert.deepEqual(asked[1]!.input, { since: paused, rev: 0 })
    // Nor does one count that was over since, by the clock, but whose end no reading has told of: the next one is from after the pause.
    const slow = asking()
    slow.keeper.look('a', ['one'], NOW - HOUR, NOW, NOW - 50 * SEC)
    await slow.asked[0]!.answer(minutesFrom(NOW - 30 * SEC - 5 * MIN, 5))
    assert.equal(slow.keeper.of('one', NOW - HOUR, NOW).kept!.t.length, 4)
    // All of it can be from after.
    const other = asking()
    other.keeper.look('a', ['one'], paused - HOUR, paused)
    await other.asked[0]!.answer(minutesFrom(NOW - 10 * MIN, 10))
    assert.deepEqual(other.keeper.of('one', paused - HOUR, paused), { kept: null, awaited: false })
  })

  test('that the processor was only estimated is kept when more comes', async () => {
    const { keeper, asked } = asking()
    keeper.look('a', ['one'], NOW - HOUR, NOW)
    await asked[0]!.answer({ ...minutesFrom(NOW - 3 * MIN, 2), ce: [1, null] })
    for (const [minute, ce, all] of [[1, undefined, [1, null, null]], [2, [1], [1, null, null, 1]]] as const) {
      keeper.look('a', ['one'], NOW - HOUR + minute * MIN, NOW + minute * MIN)
      await asked[minute]!.answer({ ...minutesFrom(NOW + (minute - 2) * MIN, 1), ...(ce && { ce: [...ce] }) })
      assert.deepEqual(keeper.of('one', NOW - HOUR, NOW + minute * MIN).kept!.ce, all)
    }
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

/** What a host has done for `hours`, read every `every` ms. */
function pointsOf(hours: number, pointAt: (ago: number) => Partial<HistoryPoint> | null, every: number): HistoryPoint[] {
  const all: HistoryPoint[] = []
  for (let at = NOW - hours * HOUR; at <= NOW; at += every) {
    const point = pointAt(NOW - at)
    if (point) all.push({ t: at, cpu: null, mem: null, ...point })
  }
  return all
}
/** A host of the samples that has done this, and what the worker tells of it. */
function past(hours: number, pointAt: (ago: number) => Partial<HistoryPoint> | null, every = 20 * SEC): Machine {
  const ring = new HistoryRing()
  for (const point of pointsOf(hours, pointAt, every)) ring.add(point, point.t)
  const [machine] = SCENES.three(NOW)
  const history = toColumns(ring.all().filter(({ t }) => t > NOW - 30 * MIN))
  return { ...machine!, history, past: { kept: ring.minutes(NOW), awaited: false } }
}
const series = (machine: Machine, name: SeriesName = 'tot'): Series => seriesOf(machine, name)!
/** Since when a screen reader is told that there is anything of a series, or nothing if it is not told. */
const saidOf = ({ since }: Series, hours: number): string => labelOf('', since, hours * HOUR, NOW)
/** Each period there is to choose from, in hours. */
const PERIODS = CHOICES.map((minutes) => minutes / 60)
/** A host as it is with that period: what there was before the half hour is asked for only with a longer one. */
const inPeriod = (machine: Machine, hours: number): Machine => (hours > 0.5 ? machine : { ...machine, past: undefined })
/** Why it is as it is, in a sentence. */
const whyOf = (machine: Machine, hours: number): string => howOf(inPeriod(machine, hours), fleetOf(inPeriod(machine, hours), hours).fleet).why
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
    const { mean, high, low, sum } = summaryOf(all, 3 * HOUR, NOW)!
    assert.ok(Math.abs(mean - 30) < 0.5, String(mean))
    assert.deepEqual([high, low], [70, 10])
    // And so in one stretch of a graph, and in what it comes to.
    const [slot] = slotsOf(all, { n: 1, step: 3 * HOUR, start: NOW - 3 * HOUR, end: NOW })
    assert.ok(Math.abs(slot!.mean - 30) < 0.5, String(slot!.mean))
    assert.ok(Math.abs(sum / (3 * HOUR / SEC) - 30) < 0.5, String(sum))
    // Nor do they among readings alone: one a minute, and then thirty in a minute.
    const plain: Series = { t: [NOW - 2 * MIN, NOW - MIN, ...Array.from({ length: 30 }, (_, i) => NOW - (29 - i) * 2 * SEC)], v: [0, 0, ...Array.from({ length: 30 }, () => 90)] }
    assert.ok(Math.abs(summaryOf(plain, 5 * MIN, NOW)!.mean - 30) < 1, String(summaryOf(plain, 5 * MIN, NOW)!.mean))
  })

  test('the highest and the lowest are those that were read, though a minute is told by its average', () => {
    const machine = past(6, (ago) => ({ cpu: ago === 3 * HOUR ? 99 : ago === 4 * HOUR ? 1 : 40 }))
    const { high, highAt, low, lowAt } = summaryOf(series(machine), 6 * HOUR, NOW)!
    assert.deepEqual([high, low], [99, 1])
    assert.ok(Math.abs(highAt - (NOW - 3 * HOUR)) <= MIN && Math.abs(lowAt - (NOW - 4 * HOUR)) <= MIN)
    // A bar says it, and a line goes through it.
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

  test('a reading of the processor without its two parts takes them away from no bar, of an hour nor of six', () => {
    // It was at the most now and then, without saying of what: a reading, some in a row, and four minutes.
    const isSilent = (ago: number): boolean => ago === 300 * MIN || ago === 30 * SEC || (ago > 200 * MIN && ago <= 200 * MIN + 10 * SEC) || (ago > 100 * MIN && ago <= 104 * MIN)
    const machine = past(6, (ago) => (isSilent(ago) ? { cpu: 100 } : { cpu: 40, cs: 10 }))
    for (const [hours, whole] of [[1, 0], [6, 1]] as const) for (const style of ['bars', 'lines', 'pixels'] as const) {
      const [user, system, sum] = divideAll((['user', 'sys', 'tot'] as const).map((name) => plainSpec(series(machine, name))), style, 300, hours * HOUR, NOW)
      const told = sum!.slots.map((slot, k) => {
        const [a, b] = [user!.slots[k], system!.slots[k]]
        if (!a || !b) return false
        assert.ok(Math.abs(a.mean + b.mean - slot!.mean) < 0.11 && Math.abs(b.mean / slot!.mean - 0.25) < 0.01, `${style} ${hours} ${k}: ${a.mean} and ${b.mean} of ${slot!.mean}`)
        return true
      })
      if (style === 'bars') assert.equal(told.filter((is) => !is).length, whole, `${hours} h: only four of the twelve minutes of a bar are too many`)
      else assert.ok(told.filter((is) => !is).length <= 4, `${style}, ${hours} h`)
    }
  })

  test('watts are both chips\' while both are known, and those of the only one that is', () => {
    const half = past(6, (ago) => ({ cw: 20, gw: ago > 2 * HOUR ? 100 : null }))
    const both = series(half, 'power')
    assert.deepEqual([both.v[0], both.v[both.minutes! - 1], both.v.at(-1)], [120, null, null], 'and it does not drop')
    assert.equal(series(past(6, () => ({ cw: 20 })), 'power').v.at(-1), 20)
  })

  test('those of the watts add up too where one of the chips was read for less of some minutes than the other', () => {
    // Each minute both draw the same all the time, and in one of each two the GPU is asleep for most of it.
    const minuteOf = (ago: number): number => Math.floor((NOW - ago - 1) / MIN) % 2
    const machine = past(6, (ago) => (minuteOf(ago) ? { cw: 20, gw: 100 } : { cw: 60, gw: (NOW - ago) % MIN > 0 && (NOW - ago) % MIN <= 20 * SEC ? 40 : null }), 5 * SEC)
    const [cpu, gpu, both] = divideAll((['cpuw', 'gpuw', 'power'] as const).map((name) => plainSpec(series(machine, name))), 'bars', 300, 6 * HOUR, NOW)
    const told = both!.slots.map((whole, k) => [cpu!.slots[k], gpu!.slots[k], whole] as const).slice(0, -1).filter(([one, other, whole]) => one && other && whole)
    assert.ok(told.length > 25, String(told.length))
    for (const [one, other, whole] of told) assert.ok(Math.abs(one!.mean + other!.mean - whole!.mean) < 1e-6, `${one!.mean} + ${other!.mean} = ${whole!.mean}`)
  })

  test('those of the processor add up too where some of a minute was not read', () => {
    // A computer that sleeps for most of some minutes, and does not always say how much is of the system.
    const machine = past(6, (ago) => (ago % (20 * MIN) < 4 * MIN && ago % MIN > 20 * SEC ? null : { cpu: 20 + (ago / SEC) % 37, ...(ago % (7 * MIN) >= 10 * SEC && { cs: 5 + (ago / SEC) % 11 }) }), 5 * SEC)
    for (const hours of [1, 6]) {
      const [user, system, sum] = divideAll((['user', 'sys', 'tot'] as const).map((name) => plainSpec(series(machine, name))), 'bars', 300, hours * HOUR, NOW)
      const apart = sum!.slots.map((whole, k) => [user!.slots[k], system!.slots[k], whole] as const).filter(([first]) => first)
      assert.ok(apart.length > 25, `${hours} h: ${apart.length}`)
      for (const [first, second, whole] of apart) assert.ok(Math.abs(first!.mean + second!.mean - whole!.mean) < 1e-9, `${hours} h: ${first!.mean} + ${second!.mean} = ${whole!.mean}`)
    }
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
    assert.equal(saidOf(chart.series, 6), '', 'it is not that there is nothing before')
  })
})

describe('what is told of a time is the same whatever the period', () => {
  const whys = (machine: Machine): string[] => PERIODS.map((hours) => whyOf(machine, hours))
  /** One that is over the limit of its processor, its memory or its GPU: `metric` is at `value(ago)`. */
  const over = (metric: 'cpu' | 'mem' | 'gpu', hours: number, value: (ago: number) => number, every = 5 * SEC): Machine => {
    const machine = past(hours, (ago) => ({ cpu: 20, mem: 40, [metric]: value(ago) }), every)
    const { cpu, memory, system } = machine
    const now = value(0)
    return {
      ...machine,
      cpu: { ...cpu, percent: metric === 'cpu' ? now : 20 },
      memory: { ...memory!, percent: metric === 'mem' ? now : 40 },
      system: { ...system!, gpu: { ...system!.gpu!, percent: metric === 'gpu' ? now : 3 } },
      health: healthOf(metric === 'cpu' ? now : 20, metric === 'mem' ? now : 40, false)
    }
  }
  const LIMITS = { cpu: 'CPU has been above 85%', mem: 'Memory has been above 88%', gpu: 'GPU has been above 90%' } as const

  test('for how long it has been over a limit, to the second, wherever in a minute it began', () => {
    for (const metric of ['cpu', 'mem', 'gpu'] as const) for (const [seconds, said] of [[70, 'a minute'], [100, '2 minutes'], [150, '3 minutes'], [230, '4 minutes'], [600, '10 minutes'], [1_490, '25 minutes']] as const) {
      const all = whys(over(metric, 6, (ago) => (ago <= seconds * SEC ? 93 : 30)))
      assert.deepEqual(all, PERIODS.map(() => `${LIMITS[metric]} for ${said}.`), `${metric}, ${seconds} s`)
    }
    assert.deepEqual(whys(over('cpu', 6, (ago) => (ago <= 40 * SEC ? 93 : 30))), PERIODS.map(() => 'CPU is above 85%.'), 'and it has hardly begun')
  })

  test('nor does a short dip end it in some and not in others', () => {
    // Under it for 50 s and for 70 s, ten minutes ago.
    const dip = (seconds: number): string[] => whys(over('cpu', 6, (ago) => (ago > 20 * MIN || (ago >= 10 * MIN && ago < 10 * MIN + seconds * SEC) ? 30 : 93)))
    assert.deepEqual([new Set(dip(50)), new Set(dip(70))], [new Set(['CPU has been above 85% for 20 minutes.']), new Set(['CPU has been above 85% for 10 minutes.'])])
  })

  test('and of one that was already so when it was first read it is said from the same moment on', () => {
    const since = (minutes: number): Set<string> => new Set(whys(over('cpu', minutes / 60, () => 93)))
    assert.deepEqual(since(6), new Set(['CPU is above 85%.']), 'too little is known')
    for (const minutes of [15.6, 20, 27.2, 29.9]) assert.deepEqual(since(minutes), new Set([`CPU has been above 85% for at least ${Math.floor(minutes)} minutes.`]), 'and never of more than is known')
    for (const [minutes, said] of [[40.9, '40 minutes'], [44.6, '44 minutes'], [90, 'an hour'], [115, 'an hour'], [125, '2 hours']] as const) assert.equal(whyOf(over('cpu', minutes / 60, () => 93), 6), `CPU has been above 85% for at least ${said}.`)
    // Of the half hour as it is kept, however often it is read, and though each reading comes a moment early or late.
    for (const every of [SEC, 2 * SEC, 5 * SEC, 7 * SEC, 60 * SEC]) for (let shift = 0; shift < 12; shift += 1) {
      const machine = over('cpu', 0.5, () => 93)
      const all = Array.from({ length: 2 + (31 * MIN) / every }, (_, i) => NOW - i * every + (((i * 7 + shift) % 5) - 2) * 40).filter((t) => t <= NOW)
      const t = all.filter((at) => at >= all[0]! - 30 * MIN).reverse()
      const column = (value: number): number[] => t.map(() => value)
      assert.equal(whyOf({ ...machine, history: { t, cpu: column(93), mem: column(40) } }, 0.5), 'CPU has been above 85% for at least 30 minutes.', `every ${every} ms, ${shift}`)
    }
    // What was only estimated is never over a limit.
    const guessed = past(6, (ago) => ({ cpu: 93, mem: 40, ...(ago > 5 * MIN && { cpuEst: true }) }), 5 * SEC)
    assert.deepEqual(new Set(whys({ ...over('cpu', 6, () => 93), history: guessed.history, past: guessed.past })), new Set(['CPU is above 85%.']))
    // Also while what there was before the half hour is on its way.
    const machine = over('cpu', 6, () => 93)
    for (const kept of [null, machine.past!.kept]) assert.match(whys({ ...machine, past: { kept, awaited: true } }).at(-1)!, /^CPU has been above 85% for at least /)
  })

  test('with a longer one it is also known of before the half hour, and what is said of less is as true', () => {
    assert.deepEqual(whys(over('cpu', 6, (ago) => (ago <= 47 * MIN ? 93 : 30))).slice(1), ['CPU has been above 85% for at least 30 minutes.', 'CPU has been above 85% for at least 30 minutes.', 'CPU has been above 85% for 47 minutes.', 'CPU has been above 85% for 47 minutes.'])
  })

  /** What each figure of a host comes to and its average, and the same as if every one of its readings were there. */
  function both(name: SeriesName, hours: number, found: number, pointAt: (ago: number) => Partial<HistoryPoint> | null): { said: number[]; read: number[]; told: number[] } {
    const machine = past(found, pointAt, 5 * SEC)
    const [said, read] = [machine, { ...machine, history: toColumns(pointsOf(found, pointAt, 5 * SEC)), past: undefined }].map((one) => chartOf(fleetOf(one, hours), name, { title: '', now: 1, sum: String, show: String, least: 1 })!)
    const figures = ({ range, total }: typeof said): number[] => [Number(total), Number(range!.mean)]
    return { said: figures(said!), read: figures(read!), told: [said!.told, read!.told] }
  }
  const isClose = (one: readonly number[], other: readonly number[], by: number, what: string): void =>
    one.forEach((value, i) => assert.ok(Math.abs(value - other[i]!) <= Math.abs(other[i]!) * by, `${what}: ${one} and ${other}`))

  test('what the network, the disk and the watts come to is what was read, though a minute was read only in part', () => {
    /** At work for the first so many seconds of each so many, and not read in the rest. */
    const now = (seconds: number, every: number) => (ago: number): number | null => ((ago / SEC) % every < seconds ? 100 : null)
    for (const [seconds, every] of [[10, 60], [40, 60], [45, 100], [5, 10], [55, 60]] as const) for (const hours of [1, 6]) {
      const at = now(seconds, every)
      const { said, read } = both('gpuw', hours, 6, (ago) => ({ cpu: 5, gw: at(ago) }))
      // But for where in its first minute it was read, which nobody says.
      isClose(said, read, 0.02, `${seconds} of ${every} s, ${hours} h`)
      isClose(read, [100 * hours * 3_600 * (seconds / every), 100], 0.02, `${seconds} of ${every} s, ${hours} h`)
    }
  })

  test('and so for one that was found in the middle of a minute, slept, or moved a lot in one of them', () => {
    for (const [hours, found] of [[1, 57.3 / 60], [1, 40.9 / 60], [6, 5.51], [6, 3.4]] as const) {
      const { said, read, told } = both('down', hours, found, (ago) => ({ cpu: 5, rx: ago > (found * 60 - 1) * MIN && ago < found * HOUR ? 5e7 : 1e6 }))
      isClose(said, read, 0.02, `${hours} h, ${found}`)
      assert.ok(Math.abs(told[0]! - told[1]!) <= MIN, String(told))
    }
    // Asleep, but for some seconds of each quarter of an hour, and awake since four hours ago.
    const slept = both('down', 6, 6, (ago) => (ago > 4 * HOUR && ago % (15 * MIN) > 20 * SEC ? null : { cpu: 5, rx: ago > 4 * HOUR ? 9e6 : 1e6 }))
    isClose(slept.said, slept.read, 0.01, 'slept')
  })

  test('what there was before the period is of none: neither what it comes to nor how high it got', () => {
    // A rate that never changes: to the last second, wherever in a minute the period begins.
    const steady = past(6.1, () => ({ rx: 1e6 }), 5 * SEC)
    for (const later of [0, 5, 25, 29]) {
      const { sum } = summaryOf(series(steady, 'down'), HOUR, NOW + later * SEC)!
      assert.ok(Math.abs(sum - (3_600 - later) * 1e6) < 1, `${later} s later: ${sum}`)
    }
    // It was at the most a moment before, in the same minute in which the hour begins; or a moment after.
    const peak = (from: number, to: number): string => chartOf(fleetOf(past(6.1, (ago) => ({ cpu: ago >= from * SEC && ago <= to * SEC ? 99 : 30 }), 5 * SEC), 1), 'tot', { title: '', now: 30 })!.range!.high
    assert.deepEqual([peak(3_605, 3_625), peak(3_500, 3_520)], ['30%', '99%'])
    // A host that left in that same minute has nothing to tell of the hour.
    const gone = past(6.1, (ago) => (ago >= 3_585 * SEC ? { cpu: 30 } : null), 5 * SEC)
    assert.equal(summaryOf(series(gone), HOUR, NOW), null)
  })

  test('of the last bar of an hour no more than was read is counted either', () => {
    // It woke up twenty seconds ago, in a minute that is over, and has moved a lot since.
    const machine = past(1, (ago) => (ago > 40 * SEC && ago < 30 * MIN ? null : { rx: ago <= 40 * SEC ? 9e6 : 1e6 }), 5 * SEC)
    const all = seriesOf(machine, 'down')!
    const { mean } = summaryOf(all, HOUR, NOW)!
    assert.ok(Math.abs(mean - (30 * 60 * 1e6 + 45 * 9e6) / (30 * 60 + 45)) < 2e4, String(mean))
  })
})

describe('what was only estimated of the processor', () => {
  const ESTIMATE = { cpu: 96, cpuEst: true }
  const MEASURED = { cpu: 30, cs: 10 }
  /** A host that is at 30% now. */
  const at30 = (machine: Machine, source: Machine['cpu']['source'] = 'beacon'): Machine => ({ ...machine, cpu: { ...machine.cpu, percent: 30, source }, health: healthOf(30, 40, false) })
  const chart = (machine: Machine, hours: number) => chartOf(fleetOf(inPeriod(machine, hours), hours), 'tot', { title: 'Usage', now: machine.cpu.percent })!
  /** All that is drawn of it, from the lowest to the highest, in every style. */
  const drawn = (machine: Machine, hours: number): number[] => {
    const all = STYLES.flatMap((style) => divideAll([chart(machine, hours)], style, 300, hours * HOUR, NOW)[0]!.slots.flatMap((slot) => (slot ? [slot.mean, slot.peak ?? slot.mean, slot.pick] : [])))
    return [Math.min(...all), Math.max(...all)]
  }
  const extremes = (machine: Machine, hours: number): (string | null)[] => {
    const { low, mean, high } = chart(machine, hours).range!
    return [low, mean, high]
  }

  test('is not drawn as if it had been measured, nor counts in what is said, for as long as it takes to be measured', () => {
    // It was found so many minutes ago, and there was only its load for a moment, or for almost a minute.
    for (const hours of PERIODS) for (const seconds of [0, 20, 50]) {
      const found = Math.floor(hours * 54) * MIN + 40 * SEC
      const machine = at30(past(found / HOUR, (ago) => (ago >= found - seconds * SEC ? ESTIMATE : MEASURED), 5 * SEC))
      assert.deepEqual([extremes(machine, hours), drawn(machine, hours)], [['30%', '30%', '30%'], [30, 30]], `${hours} h, ${seconds} s`)
      assert.doesNotMatch(whyOf(machine, hours), /CPU went/, 'nor did it go from one to the other')
    }
  })

  test('nor is it where it comes for a moment between two times that it was measured, also in a line through how high each minute got', () => {
    // Nobody read it for five minutes, but for its load for a moment of the first of them, which has nothing else.
    const machine = at30(past(6, (ago) => {
      const since = (ago - 30 * SEC) % (20 * MIN)
      return since > 0 && since <= 5 * MIN ? (since > 4 * MIN + 10 * SEC && since <= 4 * MIN + 40 * SEC ? ESTIMATE : null) : MEASURED
    }, 5 * SEC))
    const { ce, high } = machine.past!.kept!
    assert.ok(ce!.filter((is, i) => is && high.cpu![i] === 96).length > 10, 'and there are such minutes')
    for (const hours of PERIODS) assert.deepEqual([drawn(machine, hours), extremes(machine, hours)[2]], [[30, 30], '30%'], `${hours} h`)
  })

  test('nor where it was told of a moment long before, with nothing since', () => {
    const isTold = (ago: number, minutes: number): boolean => ago > minutes * MIN && ago < minutes * MIN + 30 * SEC
    const machine = at30(past(6, (ago) => (isTold(ago, 25) || isTold(ago, 4) ? ESTIMATE : ago <= 4 * MIN ? MEASURED : null), 5 * SEC))
    for (const hours of PERIODS) assert.deepEqual(drawn(machine, hours), [30, 30], `${hours} h`)
  })

  test('leaves the last bar to the reading that has just been measured', () => {
    for (const before of [5 * SEC, 20 * SEC]) for (const hours of PERIODS) for (const style of ['bars', 'pixels'] as const) {
      const machine = at30(past(1, (ago) => (ago === before ? ESTIMATE : ago ? null : MEASURED), 5 * SEC))
      const { slots, frame } = divideAll([chart(machine, hours)], style, 300, hours * HOUR, NOW)[0]!
      assert.deepEqual([slots.at(-1), frame.newest, slots.filter(Boolean).length], [{ mean: 30, pick: 30, at: NOW }, NOW, 1], `${style}, ${hours} h`)
    }
  })

  test('is all there is of a host that nobody measures, and is drawn and said as it was', () => {
    const basic = at30(past(6, () => ({ cpu: 26, cpuEst: true })), 'load')
    for (const hours of PERIODS) assert.deepEqual([chart(basic, hours).range!.mean, drawn({ ...basic, cpu: { ...basic.cpu, percent: 26 } }, hours)], ['26%', [26, 26]], `${hours} h`)
    // Nor is it lost while the host does not answer.
    assert.equal(seriesOf({ ...basic, cpu: { ...basic.cpu, percent: null, source: null } }, 'tot')!.v.at(-1), 26)
  })

  test('stays in the graph where it is of a long time, as of a host that gets the plugin or whose plugin stops, but only what was measured is counted', () => {
    const ESTIMATED = { cpu: 60, cpuEst: true }
    /** How many of its thirty bars there are, and what each of the first and the last is at. */
    const bars = (machine: Machine, hours: number): number[] => {
      const slots = divideAll([chart(machine, hours)], 'bars', 300, hours * HOUR, NOW)[0]!.slots
      return [slots.filter(Boolean).length, Math.round(slots[0]!.mean), slots.at(-1)!.mean]
    }
    const got = at30(past(6.1, (ago) => (ago >= 20 * SEC ? ESTIMATED : MEASURED), 5 * SEC))
    for (const hours of PERIODS) {
      assert.deepEqual([bars(got, hours), extremes(got, hours)], [[30, 60, 30], ['30%', null, '30%']], `${hours} h: of twenty seconds there is no average`)
      assert.match(whyOf(got, hours), /^CPU is at 30%/, `${hours} h`)
    }
    // It stopped for ten minutes, a quarter of an hour ago.
    const back = at30(past(6.1, (ago) => (ago > 15 * MIN && ago <= 25 * MIN ? ESTIMATED : MEASURED), 5 * SEC))
    for (const hours of PERIODS.slice(2)) assert.deepEqual([bars(back, hours), extremes(back, hours).filter((_, i) => i !== 1), drawn(back, hours)[1]], [[30, 30, 30], ['30%', '30%'], 60], `${hours} h`)
    // And one that nobody measures now has its estimates up to now, however few they are yet.
    for (const minutes of [0.5, 10]) for (const hours of PERIODS) {
      const { v } = chart(at30(past(6.1, (ago) => (ago <= minutes * MIN ? ESTIMATED : MEASURED), 5 * SEC), 'load'), hours).series
      assert.equal(v.at(-1), 60, `${minutes} min, ${hours} h`)
    }
    // Where there is nothing measured in a period, the estimates are what counts.
    assert.deepEqual(extremes(at30(past(6.1, (ago) => (ago <= 50 * MIN ? ESTIMATED : MEASURED), 5 * SEC), 'load'), 0.5), ['60%', '60%', '60%'])
  })
})

describe('what is said of a longer period', () => {
  test('nothing of it as a whole while it is on its way: what there is has another name', () => {
    const machine = past(6, () => ({ cpu: 30, rx: 1e6 }))
    for (const kept of [null, machine.past!.kept]) {
      const chart = chartOf(fleetOf({ ...machine, past: { kept, awaited: true } }, 6), 'down', { title: 'Received', now: 1, sum: String })!
      assert.deepEqual([chart.range, chart.told, chart.total, saidOf(chart.series, 6)], [null, 0, null, ''])
      assert.ok(chart.series.t.length > 0, 'and it is drawn')
    }
  })

  test('since when there is anything of the host, which leaves a hole at the start', () => {
    const young = past(2, () => ({ cpu: 30 }))
    const { series } = chartOf(fleetOf(young, 6), 'tot', { title: 'Usage', now: 30 })!
    assert.ok(Math.abs(series.since! - (NOW - 2 * HOUR)) <= MIN)
    assert.deepEqual([saidOf(series, 6), saidOf(series, 1)], [`, since ${clock(NOW - 2 * HOUR)}`, ''])
    // It stays empty: it is not drawn as if it had been at nothing, nor does the rest take its place.
    for (const style of ['bars', 'lines', 'pixels'] as const) {
      const { slots } = divideAll([plainSpec(series)], style, 240, 6 * HOUR, NOW)[0]!
      assert.ok(slots.every((slot, k) => Math.abs(k - slots.length * (4 / 6)) <= 1 || Boolean(slot) === k > slots.length * (4 / 6)), style)
    }
    // Where the worker keeps none, since the half hour began.
    const none = chartOf(fleetOf({ ...young, past: { kept: null, awaited: false } }, 1), 'tot', { title: 'Usage', now: 30 })!
    assert.match(saidOf(none.series, 1), /^, since \d\d:\d\d$/)
    // And it is of the host, not of one figure that was read later.
    const late = past(6, (ago) => ({ cpu: 30, gpu: ago < HOUR ? 50 : null }))
    assert.equal(saidOf(chartOf(fleetOf(late, 6), 'gpu', { title: 'GPU', now: 50 })!.series, 6), '')
  })

  test('with the periods there were, what is drawn and said is what the readings say', () => {
    const { past: _, ...machine } = past(6, (ago) => ({ cpu: 20 + (ago / MIN) % 7 }))
    const short = seriesOf(machine, 'tot')!
    assert.deepEqual(Object.keys(short), ['t', 'v'])
    assert.equal(coveredOf(short, 30 * MIN, NOW), 30 * MIN)
  })

  test('the hours under it are even ones, and one with no room for its text is left out', () => {
    const texts = (hours: number): string[] => hoursOf('bars', 300, hours * HOUR, NOW).map(({ text }) => text)
    assert.ok(texts(6).length >= 2 && texts(6).every((text) => /^\d[02468]:00$/.test(text)), String(texts(6)))
    assert.ok(texts(1).length >= 2 && texts(1).every((text) => /:[024]0$/.test(text)), String(texts(1)))
  })

  test('so they are wherever the computer is, and on a day when its clocks change', () => {
    const WIDTH = 300
    const days = [
      ...['UTC', 'Europe/Madrid', 'America/Los_Angeles', 'Asia/Kolkata', 'Asia/Kathmandu', 'Pacific/Chatham'].map((zone) => [zone, '2027-01-15T12:00:30Z'] as const),
      // Put forward, and put back.
      ['Europe/Madrid', '2027-03-28T04:20:00Z'], ['America/Los_Angeles', '2027-03-14T13:20:00Z'], ['Pacific/Chatham', '2027-09-25T18:20:00Z'],
      ['Europe/Madrid', '2027-10-31T04:20:00Z'], ['Europe/Madrid', '2027-10-31T01:50:00Z'], ['Pacific/Chatham', '2027-04-03T17:20:00Z'], ['Australia/Lord_Howe', '2027-04-03T18:20:00Z']
    ] as const
    let left = 0
    const here = process.env.TZ
    try {
      for (const [zone, at] of days) for (const hours of [1, 6]) {
        // Only what tells the time by `Date` changes: the texts are still those of here.
        process.env.TZ = zone
        const now = Date.parse(at)
        const { start, end } = frameOf(hours * HOUR, 30, now)
        const said = (ahead: number): number[] => hoursOf('bars', WIDTH, hours * HOUR, now, ahead).map((one) => Math.round(start + (one.at / 100) * (end - start)))
        // Each minute of its clock, and one that comes twice only the first time.
        const seen = new Set<string>()
        const wanted: number[] = []
        for (let t = start; t < end; t += MIN) {
          const clock = new Date(t)
          const name = `${clock.getHours()}:${clock.getMinutes()}`
          if (seen.has(name) || (hours === 1 ? clock.getMinutes() % 20 : clock.getHours() % 2 || clock.getMinutes())) continue
          seen.add(name)
          wanted.push(t)
        }
        const within = (room: number): number[] => wanted.filter((t) => ((t - start) / (end - start)) * WIDTH + room < WIDTH)
        assert.deepEqual([said(0), said(2)], [within(34), within(70)], `${zone}, ${at}, ${hours} h`)
        assert.ok(said(0).length >= 2, `${zone}, ${at}, ${hours} h`)
        left += said(0).length - said(2).length
      }
    } finally {
      if (here === undefined) delete process.env.TZ
      else process.env.TZ = here
    }
    assert.ok(left > 0 && left < days.length * 2, `${left}`)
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
    const kept = CORE_MINUTES.add(null, ring.packMinutes(NOW)!, ANY)!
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
    assert.ok(Math.abs(NOW - of({ kept, awaited: false }).since! - 2 * HOUR) <= MIN)
    assert.equal(of({ kept, awaited: true }).since, null, 'there may be more')
    assert.deepEqual([false, true].map((awaited) => of({ kept, awaited }).each()[0]!.since), [of({ kept, awaited: false }).since, undefined])
    // What is new goes after what there was.
    ring.add([1, 2, 3, 4], NOW + MIN)
    ring.add([1, 2, 3, 4], NOW + 2 * MIN)
    const { since, rev } = CORE_MINUTES.next(kept)
    const more = CORE_MINUTES.add(kept, ring.packMinutes(NOW + 2 * MIN, since, rev)!, ANY)!
    assert.deepEqual([more.read.size, more.end - kept.end], [kept.read.size + 2, 2 * MIN])
  })

  test('minutes of another number of cores are of no use', () => {
    const { of, kept } = cores(2, () => 20)
    assert.equal(of({ kept: { ...kept, count: 8 }, awaited: false }).each()[0]!.minutes, undefined)
  })
})

test('the minutes of each GPU go after those it had, and all of them are told anew when another is the first', () => {
  const told = (rev: number, t: number[], gpus: [id: number, use: number][]) => ({ rev, t, gpus: gpus.map(([id, use]) => ({ id, mean: { gpu: t.map(() => use) }, high: { gpu: t.map(() => use) }, low: { gpu: t.map(() => use) } })) })
  const at = (n: number): number => NOW - 30 * SEC - (30 - n) * MIN + MIN / 2
  const { add, next } = GPU_MINUTES
  const first = add(null, told(1, [at(0), at(1)], [[1, 10], [2, 20]]), ANY)!
  assert.deepEqual(next(first), { since: at(1) + MIN / 2, rev: 1 })
  // One that is not there any more, and one that has come.
  const second = add(first, told(1, [at(2)], [[1, 11], [3, 30]]), ANY)!
  assert.deepEqual([1, 2, 3].map((id) => second.get(id)?.mean.gpu), [[10, 10, 11], [20, 20], [30]])
  assert.deepEqual(next(second), { since: at(2) + MIN / 2, rev: 1 })
  assert.deepEqual([...add(second, told(2, [at(0)], [[2, 5]]), ANY)!].map(([id, { mean }]) => [id, mean.gpu]), [[2, [5]]])
  assert.equal(add(null, told(1, [at(5)], [[1, 1]]), at(0)), null, 'none was over by then')
})
