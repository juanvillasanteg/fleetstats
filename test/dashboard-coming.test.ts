// The hosts that are on their way (dashboard/src/model/coming.ts). Every value is invented.
import { assert, test } from 'orca/testing'
import { KINDS, host, THRESHOLDS, unread } from '../dashboard/dev/samples.ts'
import type { FleetView } from '../dashboard/src/data/binding.ts'
import { comingOf, withRoom } from '../dashboard/src/model/coming.ts'
import { hostOf, panelOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import { isComing } from '../dashboard/src/model/status.ts'

const NOW = 1_800_000_000_000
const [desk, box] = [host(KINDS.windows, NOW), host(KINDS.linuxAmd, NOW)]
const seen = (machines: number, cli: object = {}, error: string | null = null): FleetView => ({ ready: true, error, cli: { path: '', source: null, error: null, ...cli }, machines: [desk, box].slice(0, machines) }) as unknown as FleetView

test('as many hosts as the last time are on their way, until Orca says which ones it has', () => {
  assert.equal(comingOf(null, 3), 3, 'before anything is known')
  assert.equal(comingOf({ ready: false, error: null, machines: [] }, 3), 3)
  assert.equal(comingOf(seen(1), 3), 2, 'this computer is there first')
  assert.equal(comingOf(seen(2), 1), 0, 'there are more than the last time')
  assert.equal(comingOf(seen(1, { listed: true }), 3), 0, 'some are not there any more')
})

test('and none is when Orca does not answer, or cannot say which ones it has', () => {
  assert.equal(comingOf({ ready: false, error: 'timeout', machines: [] }, 3), 0)
  assert.equal(comingOf(seen(1, {}, 'timeout'), 3), 0)
  assert.equal(comingOf(seen(1, { error: 'no CLI' }), 3), 0)
  assert.equal(comingOf(seen(1, { runError: 'spawn EACCES' }), 3), 0)
})

test('there is room for each where the order of the person says that one is missing, or after all of them', () => {
  const places = (ids: string[], order: string[], count: number): string =>
    withRoom(ids.map((id) => ({ id })), order, count, 'late').map((card) => ('room' in card ? '_' : card.id)).join('')
  assert.equal(places([], [], 3), '___')
  assert.equal(places(['a'], [], 2), 'a__')
  assert.equal(places(['c'], ['a', 'b', 'c', 'd'], 3), '__c_', 'this computer keeps its place while the others come')
  assert.equal(places(['c'], ['a', 'b', 'c'], 0), 'c')
  assert.equal(places(['c'], ['b', 'c'], 3), '_c__', 'more than those it names')
  assert.equal(places(['b', 'c'], ['x', 'b', 'c'], 0), 'bc', 'one that left has none')
  const rooms = withRoom([{ id: 'a' }], [], 2, 'late').slice(1).map(({ id }) => id)
  assert.deepEqual(rooms, withRoom([], [], 3, 'late').slice(1).map(({ id }) => id), 'the same ones as the first of them comes')
  assert.equal(new Set(rooms).size, 2)
})

test('the first readings of a host are on their way until something says otherwise', () => {
  assert.equal(isComing(unread(box)), true)
  assert.equal(isComing(unread(box, true)), true)
  assert.equal(isComing(box), false, 'it is read')
  assert.equal(isComing({ ...unread(box), status: 'offline', online: false }), false)
  assert.equal(isComing({ ...unread(box, true), ssh: { problem: 'denied', retryAt: null } }), false, 'what is wrong is said')
})

test('the panel of a component says that its host is on its way, and not that it cannot be read', () => {
  const said = (machine: typeof box) => panelOf('cpu', hostOf(machine, { machines: [machine], now: NOW, period: 1_800_000, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false }, null, processesOf(machine, null, 'machine'))).none
  assert.deepEqual([said(unread(box, true)), said(unread(box))], [{ text: 'Connecting', why: 'Reaching it for the first time.' }, { text: 'Waiting', why: 'Its first reading is on its way.' }])
  assert.deepEqual(said({ ...unread(box), status: 'offline', online: false }), { text: 'Not read now', why: 'It cannot be read just now.' })
})
