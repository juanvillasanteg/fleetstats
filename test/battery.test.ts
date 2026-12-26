// Which figures of a battery are worth telling (src/battery.ts), whichever system they come from. Every
// one here is invented.
import { assert, describe, test } from 'orca/testing'
import { BatteryMeter, FIXED_MS, FLOW_MAX_W, LEFT_EVERY_MS, wearOf, withWatts } from '../src/battery.ts'
import type { BatteryReading } from '../src/model.ts'

const at = (state: BatteryReading['state'], source: BatteryReading['source'], over: Partial<BatteryReading> = {}): BatteryReading => ({ present: true, percent: 62, state, source, minutesRemaining: null, ...over })
const MIN = 60_000

describe('the watts of a battery', () => {
  const told = (reading: BatteryReading, watts: number | null): [watts: number | undefined, state: BatteryReading['state']] => {
    const { watts: out, state } = withWatts(reading, watts)
    return [out, state]
  }

  test('go into it while it charges and out of it while it is in use, and nothing is told the other way', () => {
    assert.deepEqual(told(at('charging', 'ac'), 42.25), [42.25, 'charging'])
    assert.deepEqual(told(at('discharging', 'battery'), -14.1), [-14.1, 'discharging'])
    for (const watts of [0, -42, 0.04]) assert.deepEqual(told(at('charging', 'ac'), watts), [undefined, 'charging'], `${watts}`)
    for (const watts of [0, 14, -0.04]) assert.deepEqual(told(at('discharging', 'battery'), watts), [undefined, 'discharging'], `${watts}`)
  })

  test('are none for one that is held where it is, and what cannot be is not told', () => {
    for (const state of ['charged', 'not-charging'] as const) {
      for (const watts of [0, 0.6, -0.6]) assert.deepEqual(told(at(state, 'ac'), watts), [0, state], `${state}, ${watts}`)
      assert.deepEqual(told(at(state, 'ac'), 12), [undefined, state], 'it takes what it does not need')
      assert.deepEqual(told(at(state, null), -12), [undefined, state], 'nobody knows whether it is plugged in')
    }
    assert.deepEqual(told(at(null, 'ac'), 0), [undefined, null], 'nor what it does')
  })

  test('can go out of one that is plugged in', () => {
    for (const state of ['not-charging', 'charged', 'discharging'] as const) assert.deepEqual(told(at(state, 'ac'), -8), [-8, state])
  })

  test('of no computer, of a battery that is not there or that says none, are not told', () => {
    for (const watts of [FLOW_MAX_W + 1, 65_535 * 12, Number.NaN, Number.POSITIVE_INFINITY, null]) assert.deepEqual(told(at('charging', 'ac'), watts), [undefined, 'charging'], `${watts}`)
    assert.deepEqual(told({ ...at(null, 'ac'), present: false }, 20), [undefined, null])
    assert.equal('watts' in withWatts(at('charging', 'ac'), null), false)
  })
})

describe('how worn a battery is', () => {
  const holds = (now: number, first: number, unit: 'Wh' | 'mAh' = 'Wh') => wearOf({ now, new: first, unit }, [])?.capacity

  test('what it holds and what it held, and how many times it has been charged', () => {
    assert.deepEqual(wearOf({ now: 46.234, new: 57.02, unit: 'Wh' }, [193]), { capacity: { now: 46.2, new: 57, unit: 'Wh' }, cycles: [193] })
    assert.deepEqual(wearOf({ now: 4_100.4, new: 5_000, unit: 'mAh' }, [193, 45]), { capacity: { now: 4_100, new: 5_000, unit: 'mAh' }, cycles: [193, 45] })
    assert.deepEqual(wearOf(null, [193]), { cycles: [193] })
  })

  test('a count of none is of one that does not count, and so are those that cannot be', () => {
    for (const cycles of [[0], [-1], [65_535], [1.5], ['193'], [null], [193, 0], []]) assert.equal(wearOf(null, cycles), undefined, JSON.stringify(cycles))
    assert.deepEqual(wearOf({ now: 46, new: 57, unit: 'Wh' }, [0]), { capacity: { now: 46, new: 57, unit: 'Wh' } })
  })

  test('a new battery can hold more than what is written on it, and one of another size says nothing', () => {
    assert.deepEqual(holds(58.6, 57), { now: 58.6, new: 57, unit: 'Wh' })
    assert.deepEqual([holds(80, 57), holds(4.62, 57), holds(0, 57), holds(46, 0)], [undefined, undefined, undefined, undefined])
    assert.deepEqual([holds(0.9, 1), holds(46_200, 57_000), holds(46, 57, 'mAh')], [undefined, undefined, undefined], 'nor what no battery holds')
  })
})

describe('what is only known from one reading to the next', () => {
  /** What is told of each reading, one every `every` ms: watts and minutes left. */
  const follow = (readings: readonly (readonly [state: BatteryReading['state'], watts: number, minutes: number | null])[], every: number, meter = new BatteryMeter(), from = 0): (readonly [number | undefined, number | null])[] =>
    readings.map(([state, watts, minutes], i) => {
      const { watts: out, minutesRemaining } = meter.read(withWatts(at(state, state === 'discharging' ? 'battery' : 'ac'), watts), from + i * every, () => minutes)
      return [out, minutesRemaining] as const
    })
  const same = (count: number, state: BatteryReading['state'], watts: number) => Array.from({ length: count }, () => [state, watts, 90] as const)

  test('one that always gives the same figure does not measure it: neither that nor the time that comes of it is told', () => {
    const steps = FIXED_MS / MIN
    const told = follow(same(steps + 3, 'discharging', -10), MIN)
    assert.deepEqual(told.slice(0, steps), Array(steps).fill([-10, 90]))
    assert.deepEqual(told.slice(steps), Array(3).fill([undefined, null]))
  })

  test('however often it is read', () => {
    const told = follow(same(FIXED_MS / 5_000 + 1, 'discharging', -10), 5_000)
    assert.deepEqual([told.at(-2), told.at(-1)], [[-10, 90], [undefined, null]])
  })

  test('nor is another figure that is always the same, until two of them differ while it does the same', () => {
    const meter = new BatteryMeter()
    follow(same(FIXED_MS / MIN + 1, 'discharging', -10), MIN, meter)
    const from = FIXED_MS + MIN
    assert.deepEqual(follow(same(2, 'charging', 45), MIN, meter, from), Array(2).fill([undefined, null]), 'plugged in')
    assert.deepEqual(follow([['charging', 44.8, 30]], MIN, meter, from + 2 * MIN), [[44.8, 30]])
  })

  test('one with nothing going in or out is held, however long that is', () => {
    assert.deepEqual(follow(same(FIXED_MS / MIN + 5, 'charged', 0), MIN).at(-1), [0, 90])
  })

  test('the time that comes of the watts does not jump with every reading', () => {
    const jumps = Array.from({ length: 14 }, (_, i) => ['discharging', -10 - (i % 2) * 20, i % 2 ? 60 : 180] as const)
    const told = follow(jumps, 5_000)
    assert.deepEqual(told.map(([watts]) => watts).slice(0, 3), [-10, -30, -10])
    assert.deepEqual(told.map(([, minutes]) => minutes), [...Array(LEFT_EVERY_MS / 5_000).fill(180), 180, 180])
    assert.deepEqual(follow([['discharging', -10, null], ['discharging', -12, 150], ['charging', 40, 31]], 5_000).map(([, minutes]) => minutes), [null, 150, 31], 'it is told as soon as there is one, and is another when it is plugged in')
  })

  test('what the system itself says comes before', () => {
    const meter = new BatteryMeter()
    assert.equal(meter.read(at('discharging', 'battery', { minutesRemaining: 75, watts: -10 }), 0, () => 200).minutesRemaining, 75)
  })

  test('one that gives while it is plugged in is in use, for as long as it measures what it gives', () => {
    for (const held of ['not-charging', 'charged'] as const) {
      const meter = new BatteryMeter()
      const read = (watts: number, now: number) => meter.read(withWatts(at(held, 'ac'), watts), now, (state) => (state === 'discharging' ? 90 : null))
      assert.deepEqual(read(-1.5, 0), at('discharging', 'ac', { watts: -1.5, minutesRemaining: 90 }))
      // The same one always: it is as the system says, and nothing is told that comes of it.
      assert.equal(read(-1.5, FIXED_MS - 1).state, 'discharging')
      assert.deepEqual([read(-1.5, FIXED_MS), read(-1.5, FIXED_MS + MIN)], [at(held, 'ac'), at(held, 'ac')])
      assert.deepEqual(read(-8, FIXED_MS + 2 * MIN), at('discharging', 'ac', { watts: -8, minutesRemaining: 90 }), 'it does measure them')
    }
  })
})
