// Whether the GPUs of a paired host are those there were, once its worker has started again (src/gpu-runs.ts).
import { assert, describe, test } from 'orca/testing'
import { GpuRuns } from '../src/gpu-runs.ts'
import type { MacSystem } from '../src/model.ts'

const NONE: MacSystem = { net: null, disk: null, gpu: null, battery: null }
/** What a host says of its GPUs, the first one first, by the names that are known. */
const says = (...names: (string | undefined)[]): MacSystem => {
  const [gpu, ...gpus] = names.map((name, id) => ({ percent: 5, ...(id && { id }), ...(name !== undefined && { name }) }))
  return { ...NONE, gpu: gpu ?? null, ...(gpus.length && { gpus: gpus as MacSystem['gpus'] }) }
}
const FIRST = ['gpu', 'vram', 'gt']

/** What is lost of what there was after one run, with each thing that the next says, `every` ms apart. */
function after(before: MacSystem, next: readonly MacSystem[], every = 5_000): string[][] {
  const runs = new GpuRuns()
  assert.deepEqual([...runs.see({ run: 'a', t: 0, system: before })], [], 'there was nothing before')
  return next.map((system, i) => [...runs.see({ run: 'b', t: 10_000 + i * every, system })])
}

describe('the GPUs of a host whose worker has started again', () => {
  test('what there is of the others goes at once, and only once', () => {
    assert.deepEqual(after(says('One', 'Two'), [says('One', 'Two'), says('One', 'Two')]), [['gpus'], []])
    const runs = new GpuRuns()
    for (const t of [0, 5_000]) assert.deepEqual([...runs.see({ run: 'a', t, system: says('One', 'Two') })], [], 'and not while it goes on')
  })

  test('the only one there was is the only one there is', () => {
    for (const [was, ...is] of [['One', 'One'], ['One', undefined, 'One'], ['One', 'Other', 'Other'], [undefined, 'One', 'One'], [undefined, undefined, undefined], ['One', undefined, 'Other']]) {
      for (const every of [5_000, 200_000]) assert.deepEqual(after(says(was), is.map((name) => says(name)), every), is.map((_, i) => (i ? [] : ['gpus'])), `${was}: ${is.join()}`)
    }
  })

  test('of several, the first is the same only if it is called the same, and no other is', () => {
    assert.deepEqual(after(says('One', 'Two'), [says('One')]), [['gpus']], 'the other has gone')
    assert.deepEqual(after(says('One', 'Two'), [says('Two')]), [['gpus', ...FIRST]])
    assert.deepEqual(after(says('One', 'One'), [says('One', 'One')]), [['gpus', ...FIRST]], 'it may be the other')
    assert.deepEqual(after(says('One', 'Two'), [NONE, says(undefined, 'Two'), says('One', 'Two')]), [['gpus'], [], []])
    assert.deepEqual(after(says('One', 'Two'), [NONE, says(undefined, 'Two'), says('Three', 'Two')]), [['gpus'], [], FIRST])
    // Nobody ever says it.
    assert.deepEqual(after(says('One', 'Two'), Array(4).fill(says(undefined, 'Two')), 60_000), [['gpus'], [], FIRST, []])
  })

  test('one that seemed to be the first, until another was read, keeps nothing of what that one did', () => {
    const both: MacSystem = { ...NONE, gpu: { percent: 5, name: 'Big', id: 1 }, gpus: [{ id: 0, percent: 5, name: 'Small' }] }
    assert.deepEqual(after(says('Big'), [says('Small'), both, both]), [['gpus'], [...FIRST, 'gw'], []])
  })

  test('the watts of one are not those of all: they go when more are told of than there were', () => {
    assert.deepEqual(after(says('One'), [says('One', 'Two')]), [['gpus', 'gw']])
    assert.deepEqual(after(says('One', 'Two'), [says('One', 'Two', 'Three')]), [['gpus']], 'it told of all of them already')
  })

  test('one that starts again before that is known is compared with what there was at first', () => {
    const runs = new GpuRuns()
    const see = (run: string, t: number, system: MacSystem) => [...runs.see({ run, t, system })]
    see('a', 0, says('One', 'Two'))
    assert.deepEqual([see('b', 1, says(undefined, 'Two')), see('c', 2, says(undefined, 'Two')), see('c', 3, says('One', 'Two'))], [['gpus'], ['gpus'], []])
  })
})
