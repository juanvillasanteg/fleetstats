// Which host the status bar names as the one that works the most (src/busiest.ts): not the first of each reading, or its
// name would come and go. Every figure is invented.
import { assert, describe, test } from 'orca/testing'
import { Busiest, LEADS, OLD_MS } from '../src/busiest.ts'
import { dice } from './helpers.ts'

const SEC = 1_000
const EVERY = 5 * SEC
const [WELL, SOME] = LEADS
/** How busy each is; null, one that is there and is not measured now. */
type Loads = Record<string, number | null>
/** What is named with each reading, which come every 5 s. */
function named(readings: readonly Loads[], busiest = new Busiest()): (string | null)[] {
  return readings.map((loads, i) => busiest.see(Object.entries(loads).map(([id, cpu]) => ({ id, cpu, at: i * EVERY })), i * EVERY))
}
const times = <T>(count: number, make: (i: number) => T): T[] => Array.from({ length: count }, (_, i) => make(i))
/** How many times the name changes. */
const changes = (names: readonly (string | null)[]): number => names.filter((name, i) => i > 0 && name !== names[i - 1]).length
/** For how long the first one goes on being named. */
const lasts = (names: readonly (string | null)[]): number => names.findIndex((name) => name !== names[0]) * EVERY

describe('the host that works the most', () => {
  test('is the busiest of the first reading, and nobody while none is measured', () => {
    assert.deepEqual(named([{ a: 10, b: 30, c: 20 }, {}, { a: 5, b: 1 }]), ['b', null, 'a'])
  })

  test('gives its place to one that is well ahead for a while, or somewhat for longer, and not to one that hardly is, or not for long', () => {
    const from = { a: 20, b: 10 }
    const ahead = (points: number): (string | null)[] => named([from, ...times(1_000, () => ({ a: 20, b: 20 + points }))])
    assert.deepEqual([WELL.points, SOME.points].map((points) => lasts(ahead(points))), [EVERY + WELL.ms, EVERY + SOME.ms])
    assert.equal(lasts(ahead(WELL.points - 1)), EVERY + SOME.ms)
    assert.equal(changes(ahead(SOME.points - 1)), 0, 'a little ahead, for more than an hour')
    for (const { points, ms } of LEADS) {
      const short = ms / EVERY
      const bursts = times(40, (i) => [...times(short, () => ({ a: 20, b: 20 + points })), { a: 20, b: i % 2 ? 19 : 20 }]).flat()
      assert.equal(changes(named([from, ...bursts])), 0, `${points} points, never for long enough`)
    }
  })

  test('does not lose it for a reading that dips, as long as the other is still ahead', () => {
    const dips = named([{ a: 20, b: 10 }, ...times(40, (i) => ({ a: 20, b: i % 3 ? 40 : 24 }))])
    assert.ok(lasts(dips) <= EVERY + WELL.ms + 2 * EVERY, String(lasts(dips)))
  })

  test('is another at once when it is off, and one that comes back waits as any other', () => {
    assert.deepEqual(named([{ a: 90, b: 10, c: 40 }, { b: 10, c: 40 }]), ['a', 'c'])
    const names = named([{ a: 90, b: 10, c: 40 }, { b: 10, c: 40 }, ...times(5, () => ({ a: 90, b: 10, c: 40 }))])
    assert.equal(names.at(-1), 'c')
  })

  test('keeps its name while the last that was measured of it is of now, and so does the time that another has been ahead', () => {
    const lost = named([{ a: 30, b: 28 }, ...times(30, () => ({ a: null, b: 28 }))])
    assert.equal(lasts(lost), OLD_MS + EVERY)
    const one = named([{ a: 30, b: 28 }, { a: null, b: 28 }, ...times(200, () => ({ a: 30, b: 28 }))])
    assert.equal(changes(one), 0, 'a reading that goes wrong takes it from nobody')
    const chaser = named([{ a: 20, b: 10 }, ...times(40, (i) => ({ a: 20, b: i === 5 ? null : 60 }))])
    assert.equal(lasts(chaser), EVERY + WELL.ms)
  })

  test('hardly ever changes among hosts that are as busy as each other, and one that begins to work is seen soon', () => {
    const roll = dice(11)
    /** Goes up and down around `at`, each reading not far from the last one. */
    const load = (wide: number): ((at: number) => number) => {
      let by = 0
      return (at) => Math.max(0, Math.min(100, at + (by = 0.8 * by + (roll(2_001) / 1_000 - 1) * wide)))
    }
    const HOURS = 50
    const three = [load(8), load(8), load(8)]
    const alike = named(times((HOURS * 3_600 * SEC) / EVERY, () => ({ a: three[0]!(30), b: three[1]!(30), c: three[2]!(30) })))
    assert.ok(changes(alike) / HOURS < 6, `${changes(alike) / HOURS} an hour`)
    const late = (points: number): number[] => times(50, () => {
      const [a, b] = [load(8), load(8)]
      return lasts(named([{ a: 25, b: 5 }, ...times(1_000, () => ({ a: a(25), b: b(25 + points) }))])) / SEC
    }).sort((one, other) => one - other)
    const [work, some] = [late(45), late(10)]
    assert.ok(work[0]! >= WELL.ms / SEC && work.at(-1)! < 2 * (WELL.ms / SEC), `${work[0]} to ${work.at(-1)} s`)
    assert.ok(some[25]! < 1.5 * (SOME.ms / SEC), `half of them in ${some[25]} s`)
  })

  test('is read often, and so is the one that may take its place in a minute; the others are only compared', () => {
    const busiest = new Busiest()
    named([{ a: 20, b: 10, c: 25, e: null }, { a: 20, b: 60, c: 25, e: null }], busiest)
    assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => busiest.follows(id)), ['compared', 'said', 'said', null, null])
  })
})
