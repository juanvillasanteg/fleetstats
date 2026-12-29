// The peaks over the bars of the panel (dashboard/src/model/graph.ts and charts/plan.ts): for who asks for them, how
// high each bar got. Every value is invented.
import { assert, describe, test } from 'orca/testing'
import { shapesOf, type Shape, type Spec } from '../dashboard/src/charts/plan.ts'
import { NOTHING, type Series } from '../dashboard/src/charts/slots.ts'
import type { Fleet } from '../dashboard/src/model/fleet.ts'
import { divideAll, layersOf, plainSpec, withPeaks, type Divided } from '../dashboard/src/model/graph.ts'
import { chart, graph, highestIn, peaksOf, type Chart } from '../dashboard/src/model/view.ts'
import { MINUTE_MS } from '../src/history.ts'

const SEC = 1_000
const MIN = 60 * SEC
/** A round moment, at which every stretch of any period ends. */
const HOUR = 1_800_000_000_000
const WIDTH = 150
const SIZE = { width: WIDTH, height: 100 }

/** One reading every 5 s of the half hour up to `end`: `value(i)`, the last one with i = 0. */
function readings(value: (i: number) => number | null, end = HOUR): Series {
  const t = Array.from({ length: 360 }, (_, i) => end - (359 - i) * 5 * SEC)
  return { t, v: t.map((_, i) => value(359 - i)) }
}
const divide = (specs: readonly Spec[], period = 30 * MIN, now = HOUR): Divided[] => divideAll(specs, 'bars', WIDTH, period, now)
const highsOf = ({ slots }: Divided): (number | null)[] => slots.map((slot) => slot?.high ?? null)
/** How high each bar of a series got, in the 15 there are. */
const highs = (series: Series, period?: number, now?: number, of: Partial<Spec> = {}): (number | null)[] => {
  const specs = [plainSpec(series, of)]
  return highsOf(withPeaks(specs, divide(specs, period, now))[0]!)
}
const none = new Array(15).fill(null)

describe('how high a bar got', () => {
  test('is the highest reading of its time, and nothing where that is what the bar is at', () => {
    // A bar is of 24 readings: one of them stands out in every third.
    const spiky = readings((i) => (i % 72 === 30 ? 90 : 20))
    assert.deepEqual(highs(spiky), Array.from({ length: 15 }, (_, k) => ((14 - k) % 3 === 1 ? 90 : null)))
    assert.deepEqual(highs(readings(() => 20)), none)
  })

  test('over a longer time is the highest of each minute that is kept, and not of their averages', () => {
    const minutes = 60
    const t = Array.from({ length: minutes }, (_, i) => HOUR - (minutes - i - 0.5) * MINUTE_MS)
    const kept: Series = { t, v: t.map(() => 20), minutes, high: t.map((_, i) => 40 + i), low: t.map(() => 1) }
    // Each bar is of four of them.
    assert.deepEqual(highs(kept, 60 * MIN), Array.from({ length: 15 }, (_, k) => 43 + k * 4))
    // Of a minute of which the highest is not known, its average would pass for that.
    const { high: _, ...unknown } = { ...kept, v: t.map((_, i) => (i % 4 ? 20 : 30)) }
    assert.deepEqual(highs(unknown, 60 * MIN), none)
    assert.deepEqual(highs({ ...unknown, high: t.map((_, i) => (i === 5 ? 70 : null)) }, 60 * MIN), none.map((_, k) => (k === 1 ? 70 : null)))
  })

  test('is not made up where nothing was read, nor in what is drawn between two readings', () => {
    // From 5 to 15 minutes ago there is nothing.
    const slept = highs(readings((i) => (i > 60 && i < 180 ? null : i % 2 ? 60 : 20)))
    assert.deepEqual(slept.map((high) => high !== null), Array.from({ length: 15 }, (_, k) => k < 8 || k > 11))
    // Read every two minutes, a graph of narrower bars has some with nothing of their own.
    const t = [90, 0].map((ago) => HOUR - ago * SEC)
    const slow = divide([plainSpec({ t, v: [80, 20] })], 5 * MIN)[0]!
    const drawn = withPeaks([plainSpec({ t, v: [80, 20] })], [slow])[0]!
    assert.ok(slow.slots.filter(Boolean).length > 2)
    assert.deepEqual(highsOf(drawn), none)
  })

  test('is over the newest reading too, if there has been more in the time of the last bar', () => {
    const now = HOUR + 50 * SEC
    // Ten readings of the last bar so far, and the fourth from the end stands out.
    const at = (newest: number): number | null => highs(readings((i) => (i === 3 ? 70 : i ? 20 : newest), now), 30 * MIN, now).at(-1)!
    assert.deepEqual([at(20), at(69), at(70), at(95)], [70, 70, null, null])
    // One that has just begun has nothing of its own, and is still at what was read last.
    const begun = [plainSpec(readings((i) => (i % 2 ? 90 : 20)))]
    const last = withPeaks(begun, divide(begun, 30 * MIN, HOUR + SEC))[0]!.slots.at(-1)!
    assert.deepEqual([last.mean, last.high], [20, undefined])
  })

  test('there is none of what fills up, of a battery nor of what goes both ways', () => {
    const spiky = readings((i) => (i % 24 === 5 ? 90 : 20))
    const count = (of: Partial<Spec>): number => highs(spiky, undefined, undefined, of).filter(Boolean).length
    assert.deepEqual([count({}), count({ boundless: true }), count({ fills: true }), count({ charging: [] }), count({ bothWays: true })], [15, 15, 0, 0, 0])
  })

  test('nor while what there was before is on its way: the top of the graph may be under it', () => {
    const spiky = readings((i) => (i % 24 === 5 ? 90 : 20))
    assert.deepEqual(highs({ ...spiky, awaited: true }), none)
  })
})

describe('how high two parts got', () => {
  // The first stands out when the second falls, so both together never get to the highest of each.
  const first = readings((i) => (i % 24 === 5 ? 70 : 20))
  const second = readings((i) => (i % 24 === 5 ? 1 : i % 24 === 9 ? 40 : 10))
  const both = (one: Series, other: Series): Spec[] => [one, other, { t: one.t, v: one.v.map((value, i) => (value == null || other.v[i] == null ? null : value + other.v[i]!)) }].map((series) => plainSpec(series))

  test('is what the two came to at once, over the whole and over neither of them', () => {
    const specs = both(first, second)
    const [a, b, whole] = withPeaks(specs, divide(specs)) as [Divided, Divided, Divided]
    assert.deepEqual([highsOf(a), highsOf(b), highsOf(whole)], [none, none, none.map(() => 71)])
    // It is behind both of them.
    const { behind, front } = layersOf([a, b, whole], 'bars')
    assert.deepEqual([highsOf(behind), highsOf(front)], [none.map(() => 71), none])
  })

  test('is that of the only one that is known, where the whole is not', () => {
    const asleep = { ...second, v: second.v.map((value, i) => (i < 120 ? null : value)) }
    const specs = both(first, asleep)
    const { behind, front } = layersOf(withPeaks(specs, divide(specs)), 'bars')
    assert.deepEqual([highsOf(front), highsOf(behind)], [none.map((_, k) => (k < 5 ? 70 : null)), none.map((_, k) => (k < 5 ? null : 71))])
  })
})

const steady = readings(() => 20)
/** Not in the last 10 minutes. */
const before = readings((i) => (i < 120 ? null : 20))
const of = (id: string, series: Series, minutes = 30, fills = false): Chart => chart(id, series, { period: minutes * MIN, now: HOUR } as Fleet, { title: '', now: null, fills })

test('what the peaks are is told where any of some graphs was read in this time, though it has none, and has its room while that is on its way', () => {
  const told = (all: readonly Series[], { peaks = true, minutes = 30, fills = false } = {}) =>
    peaksOf({ style: 'bars', heat: false, peaks }, all.map((series, i) => of(`${i}`, series, minutes, fills)))
  assert.deepEqual([told([steady]), told([NOTHING]), told([NOTHING, steady]), told([steady, NOTHING]), told([])], ['named', null, 'named', 'named', null])
  assert.deepEqual([told([{ ...steady, awaited: true }]), told([{ ...steady, awaited: true }, NOTHING])], ['awaited', 'awaited'])
  // It was read, but longer ago than what is looked at.
  assert.equal(told([before], { minutes: 5 }), null)
  assert.deepEqual([told([steady], { peaks: false }), told([steady], { fills: true })], [null, null])
})

test('what the peaks are is told by the first graph of a panel that was read in this time, and stays there while more is on its way', () => {
  const at = (all: readonly Chart[], look = { peaks: true }) => highestIn({ style: 'bars', heat: false, ...look }, all.flatMap((one) => graph(one, 100)))
  const second = of('b', steady)
  assert.deepEqual([at([of('a', steady), second]), at([of('a', NOTHING), second]), at([of('a', steady, 30, true), second]), at([of('a', NOTHING)]), at([])], ['a', 'b', 'b', null, null])
  assert.equal(at([of('a', steady), second], { peaks: false }), null)
  // From half an hour to six, and once they are here.
  assert.deepEqual([at([of('a', before), second]), at([of('a', { ...before, awaited: true }, 360), of('b', { ...steady, awaited: true }, 360)]), at([of('a', before, 360), of('b', steady, 360)])], ['a', 'a', 'a'])
  assert.equal(at([of('a', before, 5), of('b', steady, 5)]), 'b', 'there is nothing under which to say it')
  const [first, also] = [of('a', NOTHING), of('b', steady)]
  assert.equal(highestIn({ style: 'bars', heat: false, peaks: true }, [{ kind: 'graph', chart: first, axes: true, height: 100, also }]), 'b')
})

describe('the peak over a bar', () => {
  const spiky = readings((i) => (i % 24 === 5 ? 90 : i % 48 < 24 ? 20 : 60))
  const draw = (of: Partial<Spec>, peaks: boolean, lit: number | null = null, heat = false): Shape[] => {
    const specs = [plainSpec(spiky, of)]
    const divided = divide(specs)
    const { slots, frame } = (peaks ? withPeaks(specs, divided) : divided)[0]!
    return shapesOf(specs[0]!, { style: 'bars', heat }, slots, frame, SIZE, lit)
  }

  const peaksOf = (shapes: Shape[]): Shape[] => shapes.filter(({ ink }) => ink.startsWith('peak'))

  test('leaves the bars as they were, and is of one ink whatever theirs is', () => {
    for (const [of, heat] of [[{}, false], [{ limit: 50 }, false], [{}, true], [{ boundless: true, top: 150 }, true]] as const) {
      const [without, all] = [draw(of, false, null, heat), draw(of, true, null, heat)]
      assert.deepEqual(all.filter(({ ink }) => !ink.startsWith('peak')), without)
      assert.deepEqual(peaksOf(all).map(({ ink }) => ink), ['peak', 'peak now'])
    }
  })

  test('goes from just over its bar to the highest reading, and no further', () => {
    const d = peaksOf(draw({ top: 100 }, true)).map(({ d }) => d).join('')
    const tops = [...d.matchAll(/M[\d.]+ ([\d.]+)V([\d.]+)q0 -([\d.]+)/g)].map(([, foot, shoulder, round]) => [Number(foot), Number(shoulder) - Number(round)])
    assert.equal(tops.length, 15)
    const { slots } = divide([plainSpec(spiky)])[0]!
    tops.forEach(([foot, top], k) => {
      assert.ok(Math.abs(top! - 10) < 0.02, `${k}: up to ${top}`)
      // Its foot is hollow, as the top of the bar is round.
      assert.ok(Math.abs(foot! - 2 + 1 - (100 - slots[k]!.mean)) < 0.02, `${k}: from ${foot}`)
    })
  })

  test('stays with its bar while that is read, as the others step back', () => {
    const [others, own] = peaksOf(draw({}, true, 4)) as [Shape, Shape]
    assert.deepEqual([others.ink, own.ink], ['peak', 'peak now'])
    assert.deepEqual([others, own].map(({ d }) => d.split('M').length - 1), [14, 1])
  })
})
