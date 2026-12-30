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

/** How the hosts were the last time: `ab c` is two computers, the first one with two. In capitals, those in a line. */
const lastOf = (text: string) => text.split(' ').filter(Boolean).map((ids) => [...ids].map((id) => ({ id: id.toLowerCase(), ...(id !== id.toLowerCase() && { line: true as const }) })))
const ids = (machines: number) => [desk, box].slice(0, machines).map(({ id }) => id)
const were = [...ids(2), 'c'].map((id) => [{ id }])

test('the hosts of the last time are on their way, until Orca says which ones it has', () => {
  assert.equal(comingOf(null, were), 3, 'before anything is known')
  assert.equal(comingOf({ ready: false, error: null, machines: [] }, were), 3)
  assert.equal(comingOf(seen(1), were), 2, 'this computer is there first')
  assert.equal(comingOf(seen(2), were.slice(0, 1)), 0, 'there are more than the last time')
  assert.equal(comingOf(seen(1, { listed: true }), were), 0, 'some are not there any more')
})

test('and none is when Orca does not answer, or cannot say which ones it has', () => {
  assert.equal(comingOf({ ready: false, error: 'timeout', machines: [] }, were), 0)
  assert.equal(comingOf(seen(1, {}, 'timeout'), were), 0)
  assert.equal(comingOf(seen(1, { error: 'no CLI' }), were), 0)
  assert.equal(comingOf(seen(1, { runError: 'spawn EACCES' }), were), 0)
})

test('there is room for each one where it was, in the card of its computer too, as tall as it was', () => {
  /** What there is and what it was, as above: `_` is room for a host, and `-` for one in a line. */
  const places = (there: string, last: string): string =>
    withRoom(lastOf(there).map((hosts) => ({ id: hosts[0]!.id, hosts })), lastOf(last), 'late').map(({ hosts }) => hosts.map((one) => ('room' in one ? (one.line ? '-' : '_') : one.id)).join('')).join(' ')
  assert.equal(places('', 'a b c'), '_ _ _')
  assert.equal(places('', 'aB C d'), '_- - _')
  assert.equal(places('a', 'ab C'), 'a_ -', 'its WSL is still to come')
  assert.equal(places('c', 'a b cD e'), '_ _ c- _', 'this computer keeps its place while the others come')
  assert.equal(places('b', 'ab c'), '_b _', 'the first one of a computer comes after the other')
  assert.equal(places('c', 'c'), 'c')
  assert.equal(places('n c', 'c d'), 'n c _', 'with a new one')
  assert.equal(places('a cn', 'a b cd'), 'a _ c_n', 'also in the card of one that was there')
  assert.equal(places('b', ''), 'b')
  assert.equal(places('a b', 'ab c'), 'a _ b', 'none for one that is in another card')
  const rooms = (there: string) => withRoom(lastOf(there).map((hosts) => ({ id: hosts[0]!.id, hosts })), lastOf('a bc'), 'late').at(-1)!
  assert.deepEqual(rooms('a'), rooms(''), 'the same ones as another of them comes')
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
