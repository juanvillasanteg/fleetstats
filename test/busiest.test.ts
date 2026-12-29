// Which host the status bar names as the one that works the most (src/busiest.ts): not the first of each reading, or its
// name would come and go. Every figure is invented.
import { assert, describe, test } from 'orca/testing'
import { AHEAD_MS, AHEAD_POINTS, Busiest } from '../src/busiest.ts'
import { dice } from './helpers.ts'

const SEC = 1_000
const EVERY = 5 * SEC
type Loads = Record<string, number>
/** What is named with each reading, which come every 5 s. */
function named(readings: readonly Loads[], busiest = new Busiest()): (string | null)[] {
  return readings.map((loads, i) => busiest.see(Object.entries(loads).map(([id, cpu]) => ({ id, cpu })), i * EVERY))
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

  test('gives its place to one that is well ahead for a while, and not to one that is a little, or not for long', () => {
    const [enough, few] = [20 + AHEAD_POINTS, 20 + AHEAD_POINTS - 1]
    const from = { a: 20, b: 10 }
    assert.equal(lasts(named([from, ...times(100, () => ({ a: 20, b: enough }))])), EVERY + AHEAD_MS)
    assert.equal(changes(named([from, ...times(1_000, () => ({ a: 20, b: few }))])), 0, 'a little ahead, for more than an hour')
    const short = AHEAD_MS / EVERY
    assert.equal(changes(named([from, ...times(short, () => ({ a: 20, b: 95 })), ...times(20, () => from)])), 0, 'far ahead, and not for long enough')
  })

  test('does so too when the figures of both go up and down, as long as the other stays ahead', () => {
    const wave = times(100, (i) => ({ a: 20, b: i % 2 ? 60 : 25 }))
    assert.ok(lasts(named([{ a: 20, b: 10 }, ...wave])) <= AHEAD_MS + 3 * EVERY)
    const cut = times(100, (i) => ({ a: 20, b: i % 10 ? 60 : 5 }))
    assert.equal(changes(named([{ a: 20, b: 10 }, ...cut])), 0, 'one that stops now and then has to begin again')
  })

  test('is changed at once when it does not say its CPU any more, for the busiest there is', () => {
    assert.deepEqual(named([{ a: 90, b: 10, c: 40 }, { b: 10, c: 40 }]), ['a', 'c'])
    const names = named([{ a: 90, b: 10, c: 40 }, { b: 10, c: 40 }, ...times(5, () => ({ a: 90, b: 10, c: 40 }))])
    assert.equal(names.at(-1), 'c', 'and one that comes back waits as any other')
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
    const late = times(50, () => {
      const [a, b] = [load(8), load(8)]
      return lasts(named([{ a: 25, b: 5 }, ...times(200, () => ({ a: a(25), b: b(70) }))])) / SEC
    }).sort((one, other) => one - other)
    assert.ok(late[0]! >= AHEAD_MS / SEC && late.at(-1)! < 2 * (AHEAD_MS / SEC), `${late[0]} to ${late.at(-1)} s`)
  })

  test('is read often, and so is the one that may take its place, to tell', () => {
    const busiest = new Busiest()
    named([{ a: 20, b: 10, c: 25 }, { a: 20, b: 60, c: 25 }], busiest)
    assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => busiest.follows(id)), [false, true, true, false])
  })
})
