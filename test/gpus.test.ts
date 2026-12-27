// How the GPUs of a computer are told apart while it is read (src/gpus.ts), whichever system it has.
import { assert, describe, test } from 'orca/testing'
import { GPU_NUMBERS } from '../src/bounds.ts'
import { HeldGpus, type GpuSays } from '../src/gpus.ts'
import { SYSTEM_MAX_AGE } from '../src/held.ts'

/** The numbers of those there are after each of these reads, the first one first. */
function numbersOf(reads: readonly (readonly string[])[], held = new HeldGpus()): number[][] {
  return reads.map((ids, at) => {
    held.there(ids)
    for (const id of ids) held.says({ id, percent: 50 }, at)
    held.first = ids[0] ?? null
    const { gpu, others } = held.told(at)
    return [...(gpu ? [gpu.value.id ?? 0] : []), ...others.map(({ id }) => id)]
  })
}

describe('which GPU is which', () => {
  test('one that is alone is the first there was, whatever its system calls it', () => {
    for (const reused of [false, true]) {
      const held = () => new HeldGpus({ reused })
      assert.deepEqual(numbersOf([['a'], ['b'], ['c']], held()), [[0], [0], [0]], 'its driver has started again')
      assert.deepEqual(numbersOf([['a'], [], ['b']], held()), [[0], [], [0]], 'with nothing in between')
      assert.deepEqual(numbersOf([[''], ['a'], ['a', 'b']], held()), [[0], [0], [0, 1]], 'it said nothing at first')
      assert.deepEqual(numbersOf([['a', 'b'], ['b'], ['c'], ['d', 'c']], held()), [[0, 1], [1], [1], [2, 1]], 'the one that is left is not the one that has gone')
    }
  })

  test('but nothing that it said by another name is carried', () => {
    const held = new HeldGpus()
    held.there(['a'])
    held.says({ id: 'a', percent: 50, tempC: 61, watts: 120 }, 0)
    held.first = 'a'
    held.there(['b'])
    held.says({ id: 'b', percent: 51 }, 5)
    held.first = 'b'
    const { gpu, temp, watts } = held.told(5)
    assert.deepEqual([gpu?.value, temp, watts], [{ percent: 51 }, null, null])
  })

  test('with several, one that its system calls otherwise begins again, and no other does', () => {
    assert.deepEqual(numbersOf([['a', 'b'], ['a', 'c'], ['d', 'c']]), [[0, 1], [0, 2], [3, 2]])
    // One that is known is itself, also when it is left alone and when it comes back.
    assert.deepEqual(numbersOf([['a', 'b'], ['b'], ['a', 'b'], ['a'], ['b']]), [[0, 1], [1], [0, 1], [0], [1]])
  })

  test('the numbers go round, and none is of two that are there: one that comes back after so many others is another', () => {
    const others = Array.from({ length: 200 }, (_, i) => ['a', '', `b${i}`])
    const numbers = numbersOf([['a', '', 'x'], ['a', ''], ['a', '', 'x'], ...others, ['a', '', 'x']])
    assert.deepEqual([numbers[0], numbers[2]], [[0, 1, 2], [0, 1, 2]])
    assert.ok(numbers.every(([a, b, last]) => a === 0 && b === 1 && (last === undefined || (last > 1 && last < GPU_NUMBERS))))
    assert.deepEqual(new Set(numbers.map(([, , last]) => last)).size, GPU_NUMBERS - 2 + 1, 'all of them are used')
    assert.notEqual(numbers.at(-1)![2], 2)
  })

  test('what was known of the only one is of another, but it goes on with its number', () => {
    const held = new HeldGpus({ reused: true })
    const says: GpuSays = { id: 'a', percent: 50, watts: 9 }
    held.there(['a'])
    held.says(says, 0)
    held.first = 'a'
    assert.equal(held.told(0).gpu?.value.id, undefined)
    held.forget('a')
    held.there(['a'])
    held.says({ id: 'a', percent: 7 }, 1)
    held.first = 'a'
    assert.deepEqual([held.told(1).gpu?.value, held.told(1).watts], [{ percent: 7 }, null])
  })
})

describe('what all of them draw', () => {
  /** What is told at `now` once each of these, by its id, has said this at that moment. The first is `a`. */
  function drawnBy(...says: (Omit<GpuSays, 'percent'> & { at?: number })[]) {
    const held = new HeldGpus()
    held.there([...new Set(says.map(({ id }) => id))])
    held.first = 'a'
    for (const { at = 0, ...one } of says) held.says({ percent: one.asleep ? 0 : 10, ...one }, at)
    return (now = 0) => held.told(now).drawn
  }

  test('is of every one that says it, as old as the oldest of that', () => {
    assert.deepEqual(drawnBy({ id: 'a', watts: 100 }, { id: 'b', watts: 30.5, at: 2 }, { id: 'c', watts: 9, at: 1 })(3), { value: 139.5, at: 0 })
    assert.deepEqual(drawnBy({ id: 'a' }, { id: 'b', watts: 30 })(), { value: 30, at: 0 }, 'the first does not')
    assert.deepEqual(drawnBy({ id: 'a', watts: 100 }, { id: 'b', watts: 0 })(), { value: 100, at: 0 }, 'none is a figure too')
  })

  test('is not told apart where only the first says it, as beside the one in the processor', () => {
    assert.equal(drawnBy({ id: 'a', watts: 100 })(), null)
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b' }, { id: 'c', watts: null })(), null)
    assert.equal(drawnBy({ id: 'a' }, { id: 'b' })(), null)
  })

  test('is not known while one that says it sleeps or does not answer: it would be a drop that never was', () => {
    const now = SYSTEM_MAX_AGE.powerMs + 1
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b', watts: 30 }, { id: 'a', watts: 100, at: now }, { id: 'b', watts: null, at: now })(now)?.value, null)
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b', watts: 30 }, { id: 'b', asleep: true })()?.value, null)
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b', asleep: true, watts: null })()?.value, null, 'it has slept since the start, and it is known that it would')
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b', asleep: true })(), null, 'one that never says it')
    // Once it is awake it turns out that it does not.
    assert.equal(drawnBy({ id: 'a', watts: 100 }, { id: 'b', asleep: true, watts: null }, { id: 'b', watts: null })(), null)
  })

  test('is of those there are: one that is unplugged goes, and one that is plugged in comes', () => {
    const held = new HeldGpus()
    const read = (...ids: string[]) => {
      held.there(ids)
      held.first = ids[0]!
      for (const id of ids) held.says({ id, percent: 1, watts: 50 }, 0)
      const { drawn, watts } = held.told(0)
      return [watts?.value, drawn?.value]
    }
    assert.deepEqual([read('a'), read('a', 'b'), read('a', 'b', 'c'), read('a')], [[50, undefined], [50, 100], [50, 150], [50, undefined]])
  })
})
