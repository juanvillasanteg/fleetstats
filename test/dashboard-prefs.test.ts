// What the panel remembers (dashboard/src/data/prefs.ts). Every value is invented.
import { assert, test } from 'orca/testing'
import { COLORS, DEFAULTS, loadPrefs, lookOf, savePrefs, storeOf, STYLES, type Prefs } from '../dashboard/src/data/prefs.ts'

function store(saved: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(saved).map(([key, value]) => [key, typeof value === 'string' ? value : JSON.stringify(value)]))
  return { getItem: (key: string) => items.get(key) ?? null, setItem: (key: string, value: string) => void items.set(key, value) }
}
const KEY = 'fleetstats:panel'

test('bars and blue to begin with and energy never saved, and what was chosen afterwards', () => {
  assert.deepEqual(loadPrefs(store()), DEFAULTS)
  assert.deepEqual([DEFAULTS.style, DEFAULTS.colors, DEFAULTS.saving], ['bars', 'blue', 'never'])
  const s = store()
  const chosen = { ...DEFAULTS, style: 'pixels', peaks: true, rate: 500, saving: 'always', cores: 'map', order: ['b', 'a'], turned: ['a'], line: 'both', signs: 'words', last: [[{ id: 'b' }, { id: 'a', hangs: true, shape: 'words' }]], page: 'b', panel: { host: 'b', part: 'gpu' } } satisfies Prefs as Prefs
  savePrefs(s, chosen)
  assert.deepEqual(loadPrefs(s), chosen)
})

test('what is not understood is the default, one by one', () => {
  const prefs = loadPrefs(store({ [KEY]: { style: 'pie', colors: 'vivid', rate: 3, saving: 'sometimes', minutes: '30', cores: 'list', order: [1, 'a'], page: 7, panel: { host: 'a', part: 'fan' } } }))
  assert.deepEqual(prefs, { ...DEFAULTS, colors: 'vivid', order: ['a'] })
  assert.deepEqual(loadPrefs(store({ [KEY]: 'not json' })), DEFAULTS)
  assert.deepEqual(loadPrefs(store({ [KEY]: 'null' })), DEFAULTS)
})

test('whoever chose a palette keeps it, or the nearest: the one by height went from green to amber', () => {
  const colorsOf = (colors: unknown) => loadPrefs(store({ [KEY]: { colors } })).colors
  assert.deepEqual(['cool', 'grey', 'heat', 'heatmap', 'traffic'].map(colorsOf), ['cool', 'grey', 'traffic', 'heatmap', 'traffic'])
  assert.deepEqual(['toString', null, undefined].map(colorsOf), ['blue', 'blue', 'blue'])
  assert.deepEqual(COLORS.filter((colors) => lookOf({ ...DEFAULTS, colors }).heat), ['traffic', 'heatmap'])
})

test('the peaks are off until somebody asks for them, and are of the bars alone', () => {
  const peaksOf = (peaks: unknown) => loadPrefs(store({ [KEY]: { peaks } })).peaks
  assert.deepEqual([undefined, null, 'true', 1, false, true].map(peaksOf), [false, false, false, false, false, true])
  assert.deepEqual(STYLES.filter((style) => lookOf({ ...DEFAULTS, style, peaks: true }).peaks), ['bars'])
  assert.deepEqual(STYLES.filter((style) => lookOf({ ...DEFAULTS, style }).peaks), [])
})

test('the panel that was open is still there after it has moved into another one', () => {
  const panelOf = (part: unknown) => loadPrefs(store({ [KEY]: { panel: { host: 'a', part } } })).panel
  assert.deepEqual([panelOf('vram'), panelOf('gpu')], [{ host: 'a', part: 'gpu' }, { host: 'a', part: 'gpu' }])
  assert.deepEqual([panelOf('toString'), panelOf(null), panelOf(undefined)], [null, null, null])
})

test('how the hosts were is what they were called here and which only came with another, and not more than anybody has', () => {
  const kept = (last: unknown) => loadPrefs(store({ [KEY]: { last } })).last
  assert.deepEqual(kept([[{ id: 'a', shape: 'short' }, { id: 'b', hangs: true, more: 1 }], [{ id: 'c', hangs: 'yes', shape: 'round' }]]), [[{ id: 'a', shape: 'short' }, { id: 'b', hangs: true }], [{ id: 'c' }]])
  assert.deepEqual([undefined, null, 'a', {}, [], [[]], [['a']], [[{ id: 3 }]], [null, { id: 'a' }]].map(kept), Array.from({ length: 9 }, () => DEFAULTS.last), 'and else there is this computer')
  assert.equal(kept(Array.from({ length: 300 }, (_, i) => [{ id: `${i}` }])).length, 200)
  assert.deepEqual(DEFAULTS.last, [[{ id: 'local' }]])
})

test('nobody who comes from an earlier version finds a host in a line, and each has bars with icons', () => {
  const before = loadPrefs(store({ [KEY]: { order: ['b', 'a'], hosts: 4 } }))
  assert.deepEqual([before.turned, before.line, before.signs], [[], 'bars', 'icons'])
  assert.deepEqual(loadPrefs(store({ [KEY]: { turned: ['a', 3, null, 'b'], line: 'pie', signs: 1 } })).turned, ['a', 'b'])
})

test('a frame with no storage works, and forgets', () => {
  const frame = { get localStorage(): never { throw new Error('SecurityError') } }
  assert.equal(storeOf(frame), null)
  assert.deepEqual(loadPrefs(null), DEFAULTS)
  savePrefs(null, DEFAULTS)
  savePrefs({ getItem: () => null, setItem: () => { throw new Error('QuotaExceededError') } }, DEFAULTS)
})
