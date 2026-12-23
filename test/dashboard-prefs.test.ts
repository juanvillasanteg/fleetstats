// What the panel remembers (dashboard/src/data/prefs.ts). Every value is invented.
import { assert, test } from 'orca/testing'
import { DEFAULTS, loadPrefs, savePrefs, storeOf } from '../dashboard/src/data/prefs.ts'

function store(saved: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(saved).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) }
}
const KEY = 'fleetstats:panel'

test('bars and cool colours to begin with, and what was chosen afterwards', () => {
  assert.deepEqual(loadPrefs(store()), DEFAULTS)
  assert.deepEqual([DEFAULTS.style, DEFAULTS.colors], ['bars', 'cool'])
  const s = store()
  const chosen = { ...DEFAULTS, style: 'pixels', rate: 500, order: ['b', 'a'], page: 'b', panel: { host: 'b', part: 'gpu' } } as const
  savePrefs(s, { ...chosen, order: [...chosen.order] })
  assert.deepEqual(loadPrefs(s), chosen)
})

test('what is not understood is the default, one by one', () => {
  const prefs = loadPrefs(store({ [KEY]: { style: 'pie', colors: 'heat', rate: 3, minutes: '30', order: [1, 'a'], page: 7, panel: { host: 'a', part: 'fan' } } }))
  assert.deepEqual(prefs, { ...DEFAULTS, colors: 'heat', order: ['a'] })
  assert.deepEqual(loadPrefs(store({ [KEY]: 'not json' })), DEFAULTS)
  assert.deepEqual(loadPrefs(store({ [KEY]: 'null' })), DEFAULTS)
})

test('a frame with no storage works, and forgets', () => {
  const frame = { get localStorage(): never { throw new Error('SecurityError') } }
  assert.equal(storeOf(frame), null)
  assert.deepEqual(loadPrefs(null), DEFAULTS)
  savePrefs(null, DEFAULTS)
  savePrefs({ getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') } }, DEFAULTS)
})
