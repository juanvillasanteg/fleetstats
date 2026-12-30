// Which machines there are, in what order and under what name, and their readings as series
// (dashboard/src/model/fleet.ts and history.ts). Every value is invented.
import { assert, describe, test } from 'orca/testing'
import { beginsOf, computersOf, foldsOf, isGuest, isInLine, label, modelName, parentOf, reordered, seriesOf, turnedAll, turnedOne } from '../dashboard/src/model/fleet.ts'
import { paceOf } from '../dashboard/src/model/history.ts'
import type { HistoryColumns, MachineView } from '../src/model.ts'

function machine(id: string, hostname: string | null, platform: string, over: object = {}): MachineView {
  return { id, name: id, kind: 'remote', host: { hostname, platform }, memory: null, history: { t: [], cpu: [], mem: [] }, ...over } as unknown as MachineView
}
const windows = machine('win', 'DESK-4', 'win32', { kind: 'local' })
const wsl = machine('wsl', 'desk-4', 'linux')
const box = machine('box', 'BOX', 'linux')
const ids = (machines: MachineView[]): string => machines.map(({ id }) => id).join(' ')
const arrange = (machines: MachineView[], order?: string[]): MachineView[] => computersOf(machines, order).flat()

describe('a WSL and its Windows computer', () => {
  test('go by the same name, whatever its case', () => {
    assert.equal(parentOf(wsl, [windows, box, wsl]), windows)
    assert.equal(parentOf(windows, [windows, wsl]), null)
    assert.equal(parentOf(wsl, [wsl]), null, 'its Windows is not in the fleet')
    assert.equal(parentOf(wsl, [wsl, machine('b', 'desk-4', 'linux')]), null, 'another Linux machine of that name')
    assert.equal(parentOf(machine('c', null, 'linux'), [windows]), null, 'no name to go by')
  })
  test('are one computer, whatever the order that the person gave them: the WSL goes where its Windows is', () => {
    assert.equal(ids(arrange([windows, box, wsl])), 'win wsl box')
    assert.equal(ids(arrange([windows, box, wsl], ['wsl', 'box', 'win'])), 'box win wsl')
    assert.equal(ids(arrange([windows, box, wsl], ['wsl', 'win', 'box'])), 'win wsl box')
    assert.deepEqual(computersOf([windows, box, wsl], ['box']).map(ids), ['win wsl', 'box'])
  })
  test('with several of them, they go under it as the person had them', () => {
    const debian = machine('debian', 'desk-4', 'linux')
    assert.deepEqual(computersOf([windows, wsl, box, debian]).map(ids), ['win wsl debian', 'box'])
    assert.deepEqual(computersOf([windows, wsl, box, debian], ['debian', 'box', 'wsl', 'win']).map(ids), ['box', 'win debian wsl'])
  })
  test('a Windows that is only read through its WSL goes after it, and shows none of the hardware in its place', () => {
    const own = machine('own', 'my-wsl', 'linux', { ssh: { problem: null, retryAt: null, windows: 'its' } })
    const its = machine('its', 'TOWER', 'win32', { ssh: { problem: null, retryAt: null, only: true, wsl: 'own' } })
    assert.equal(parentOf(own, [its, own]), its, 'whatever each of them calls itself')
    assert.deepEqual(computersOf([box, its, own]).map(ids), ['box', 'own its'])
    assert.deepEqual(computersOf([box, its, own], ['its', 'box', 'own']).map(ids), ['box', 'own its'])
    assert.deepEqual([isGuest(own, [its, own]), isGuest(its, [its, own]), isGuest(wsl, [windows, wsl])], [false, false, true])
  })
  test('a WSL whose Windows turned out to be another host goes with that one', () => {
    const own = machine('own', 'my-wsl', 'linux', { ssh: { problem: null, retryAt: null, windows: 'win' } })
    assert.deepEqual(computersOf([own, windows, box]).map(ids), ['win own', 'box'])
    assert.equal(isGuest(own, [own, windows]), true)
  })
})

describe('a host that has not said yet what it calls itself', () => {
  const last = (...computers: string[]) => computers.map((hosts) => hosts.split(' ').map((id) => ({ id })))
  const nameless = (one: MachineView): MachineView => ({ ...one, host: { ...one.host, hostname: null, platform: null } }) as MachineView
  const arranged = (machines: MachineView[], were: ReturnType<typeof last>, order: string[] = []): string[] => computersOf(machines, order, were).map(ids)
  test('is where it was the last time: a WSL with its Windows, whichever of the two is still to say it', () => {
    const were = last('win wsl', 'box')
    assert.deepEqual(arranged([windows, box, nameless(wsl)], were), ['win wsl', 'box'])
    const paired = { ...windows, kind: 'remote' } as MachineView
    for (const there of [[nameless(paired), box, wsl], [paired, box, nameless(wsl)], [paired, box, wsl].map(nameless)]) assert.deepEqual(arranged(there, were, ['box', 'wsl', 'win']), ['box', 'win wsl'])
  })
  test('with several, all of them', () => {
    const debian = machine('debian', 'desk-4', 'linux')
    assert.deepEqual(arranged([windows, box, nameless(wsl), nameless(debian)], last('win debian wsl', 'box')), ['win wsl debian', 'box'])
  })
  test('goes by that name once it is known, and not by where it was', () => {
    const renamed = machine('wsl', 'other', 'linux')
    assert.deepEqual(arranged([windows, box, renamed], last('win wsl', 'box')), ['win', 'box', 'wsl'])
    assert.deepEqual(arranged([windows, nameless(box), renamed], last('win wsl box')), ['win box', 'wsl'], 'though another there has not')
  })
  test('and by itself where it was so, or was not there', () => {
    assert.deepEqual([arranged([windows, nameless(wsl)], last('win', 'wsl')), arranged([windows, nameless(wsl)], last('win')), arranged([windows, nameless(wsl)], [])], [['win', 'wsl'], ['win', 'wsl'], ['win', 'wsl']])
    assert.deepEqual(arranged([nameless(wsl)], last('win wsl')), ['wsl'], 'its Windows is not there')
  })
  test('a WSL whose Windows turned out to be another host stays with that one until its own says that again, and there is no other', () => {
    const own = nameless(machine('own', 'my-wsl', 'linux', { ssh: { problem: null, retryAt: null, windows: 'its' } }))
    const its = nameless(machine('its', 'DESK-4', 'win32', { ssh: { problem: null, retryAt: null, only: true, wsl: 'own' } }))
    assert.deepEqual(arranged([windows, box, own, its], last('win own', 'box')), ['win own', 'box'])
    assert.deepEqual(arranged([windows, box, { ...own, host: { ...own.host, hostname: 'my-wsl' } }, its], last('win own', 'box')), ['win own', 'box'], 'also once the WSL has said it')
    // It is another one after all, or the one that it was is not there.
    const other = { ...its, host: { ...its.host, hostname: 'TOWER' } }
    assert.deepEqual([arranged([windows, box, own, other], last('win own', 'box')), arranged([box, own, its], last('win own', 'box'))], [['win', 'box', 'own its'], ['box', 'own its']])
  })
  test('and one that is read through its WSL is with that one, wherever they were', () => {
    const own = nameless(machine('own', 'my-wsl', 'linux', { ssh: { problem: null, retryAt: null, windows: 'its' } }))
    const its = nameless(machine('its', 'TOWER', 'win32', { ssh: { problem: null, retryAt: null, only: true, wsl: 'own' } }))
    assert.deepEqual([arranged([box, own, its], last('own its', 'box')), arranged([box, own, its], last('box own', 'its'))], [['box', 'own its'], ['box', 'own its']])
  })
})

describe('which hosts are in one line', () => {
  const own = machine('own', 'my-wsl', 'linux', { ssh: { problem: null, retryAt: null, windows: 'its' } })
  const its = machine('its', 'TOWER', 'win32', { ssh: { problem: null, retryAt: null, only: true, wsl: 'own' } })
  const all = [windows, wsl, own, its].map(beginsOf)
  const inLine = (turned: string[]): string => all.filter((one) => isInLine(one, turned)).map(({ id }) => id).join(' ')
  test('at first, only what comes with another; and each that the person has turned from that', () => {
    assert.deepEqual([inLine([]), inLine(['its', 'wsl']), inLine(turnedOne([], 'win')), turnedOne(['a', 'win'], 'win')], ['its', 'wsl', 'win its', ['a']])
    assert.equal(turnedOne(Array.from({ length: 200 }, (_, i) => `${i}`), 'win').length, 200, 'no more than there may be: some have left for good')
  })
  test('one button puts all of them so, and once there is none open it opens those that the person has added', () => {
    const folded = ['win', 'wsl', 'own']
    assert.deepEqual([[], ['win'], folded, [...folded, 'its']].map((turned) => foldsOf(all, turned)), ['close', 'close', 'open', 'close'])
    // What only comes with another too, and it is not opened with them. Of one that is not there now nothing changes.
    assert.deepEqual([turnedAll(all, ['gone', 'its', 'win']), turnedAll(all, [...folded, 'its']), turnedAll(all, ['gone', ...folded])], [['gone', ...folded], folded, ['gone']])
    assert.equal(foldsOf([own, its].map(beginsOf), []), null, 'there is only one')
    // Orca has up to 64, and as many can be read over SSH.
    const many = Array.from({ length: 128 }, (_, i) => ({ id: `${i}` }))
    const closed = turnedAll(many, [])
    assert.deepEqual([many.filter((one) => isInLine(one, closed)).length, foldsOf(many, closed), turnedAll(many, closed)], [128, 'open', []])
  })
})

test('a saved order keeps working when machines come and go', () => {
  assert.equal(ids(arrange([windows, box], ['box', 'gone', 'win'])), 'box win', 'one that left')
  assert.equal(ids(arrange([windows, box, wsl], ['box', 'win'])), 'box win wsl', 'a new one, after the one it follows by default')
  const more = machine('more', 'MORE', 'linux')
  assert.equal(ids(arrange([windows, box, more, wsl], ['more', 'wsl', 'box', 'win'])), 'more box win wsl', 'the rest stay as they were')
  assert.equal(ids(arrange([windows, box], ['box'])), 'win box', 'a new first one')
  assert.equal(ids(arrange([windows, box], ['box', 'box', 'win'])), 'box win', 'an id written twice')
})

test('the hosts that are not there keep their place in the order when the others are moved', () => {
  const moved = (order: string, before: string, after: string): string => reordered([...order], [...before], [...after]).join('')
  assert.equal(moved('aXbYc', 'abc', 'cab'), 'cXaYb')
  assert.equal(moved('XYab', 'ab', 'ba'), 'XYba', 'before all of them')
  assert.equal(moved('abXY', 'ab', 'ba'), 'baXY', 'after all of them')
  assert.equal(moved('aXb', 'nab', 'nba'), 'nbXa', 'with a new one that the order does not name')
  assert.equal(moved('', 'abc', 'bac'), 'bac', 'there was no order')
  assert.equal(moved('XaXb', 'ab', 'ba'), 'Xba', 'an id written twice')
  assert.equal(moved('aABCDEFGHIJKLMNOPQRSTUVWXYZb', 'ab', 'ba'), 'bABCDEFGHIJKLMNOPQRSTa', 'no more than there may be: some have left for good')
})

test('this computer is Windows where it is, and goes by its name elsewhere', () => {
  assert.deepEqual([label(windows), label({ ...windows, kind: 'remote' }), label(box)], ['Windows', 'win', 'box'])
})

test('a processor and a GPU are named without the marks and the clock', () => {
  assert.equal(modelName('12th Gen Intel(R) Core(TM) i7-1260P @ 2.10GHz'), 'Intel Core i7-1260P')
  assert.equal(modelName('Intel(R) Xeon(R) CPU E5-2680 v4 @ 2.40GHz'), 'Intel Xeon E5-2680 v4')
  assert.equal(modelName('AMD Ryzen 9 7950X 16-Core Processor'), 'AMD Ryzen 9 7950X')
  assert.equal(modelName('Intel(R) Iris(R) Xe Graphics'), 'Intel Iris Xe Graphics')
  assert.equal(modelName('NVIDIA GeForce RTX 4070 Ti SUPER'), 'NVIDIA GeForce RTX 4070 Ti SUPER')
  assert.equal(modelName('Apple M1 Max'), 'Apple M1 Max')
  assert.deepEqual([modelName(''), modelName(null), modelName(undefined)], [null, null, null])
})

describe('the readings of one thing over time', () => {
  const of = (history: Partial<HistoryColumns>, memory: object | null = null): MachineView => machine('a', 'a', 'linux', { memory, history: { t: [1, 2, 3], cpu: [30, 40, 50], mem: [55, 60, 65], ...history } })
  test('come from the worker\'s columns, and there are none of what was never read', () => {
    const metered = of({ rx: [1, 2, 3], cw: [14.4, 18, 20], gpu: [null, null, null] })
    assert.deepEqual(seriesOf(metered, 'tot'), { t: [1, 2, 3], v: [30, 40, 50] })
    assert.deepEqual(seriesOf(metered, 'down')?.v, [1, 2, 3])
    assert.deepEqual(seriesOf(metered, 'cpuw')?.v, [14.4, 18, 20])
    assert.deepEqual([seriesOf(metered, 'up'), seriesOf(metered, 'gpu')], [null, null])
  })
  test('memory is what is in use on a Mac that says it, and the worker\'s figure elsewhere', () => {
    assert.deepEqual(seriesOf(of({ ram: [80, 81, 82] }, { kind: 'used' }), 'mem')?.v, [80, 81, 82])
    assert.deepEqual(seriesOf(of({}, { kind: 'pressure' }), 'mem')?.v, [55, 60, 65])
  })
  test('power is both chips added up, or the one that gives it', () => {
    const power = (history: Partial<HistoryColumns>) => seriesOf(of(history), 'power')?.v
    assert.deepEqual(power({ cw: [10, 20, 30], gw: [1, 2, 3] }), [11, 22, 33])
    assert.deepEqual(power({ gw: [1, 2, 3] }), [1, 2, 3])
    assert.deepEqual(power({ cw: [10, null, 30], gw: [1, 2, null] }), [11, null, null], 'half a sum would be a drop that never was')
    assert.equal(power({}), undefined)
  })
})

describe('a battery\'s pace', () => {
  /** Read every minute, or every so many. */
  const pace = (v: readonly (number | null)[], every = 1): number | null => {
    const found = paceOf({ t: v.map((_, i) => i * every * 60_000), v })
    return found && Math.round(found * 10) / 10
  }
  const steps = (from: number, by: number, minutes: number, count: number): number[] => Array.from({ length: minutes * count + 1 }, (_, i) => from + by * Math.floor(i / minutes))
  test('is measured since it last began to charge or to empty', () => {
    assert.equal(pace(steps(60, -1, 5, 4)), -12)
    assert.equal(pace([50, ...steps(60, -1, 5, 4)]), -12, 'it was charging before')
    assert.equal(pace(steps(40, 2, 2, 6)), 60)
  })
  test('is not told before it is clear', () => {
    assert.equal(pace([60, 60, 59]), null, 'too short to tell')
    assert.equal(pace([...Array(9).fill(60), ...Array(9).fill(59)]), null, 'of one point it is not known when it began')
    assert.equal(pace(Array(20).fill(60)), null, 'it goes nowhere')
    assert.equal(pace([]), null)
  })
  test('nor once it has stopped, as one that is only charged up to 80%', () => {
    assert.equal(pace([...steps(70, 1, 1, 10), ...Array(4).fill(80)]), 60)
    assert.equal(pace([...steps(70, 1, 1, 10), ...Array(9).fill(80)]), null)
    assert.ok(pace([...steps(70, 1, 10, 3), ...Array(9).fill(73)]), 'a slow one stays longer at each point')
  })
  test('has nothing of the time it was full and plugged in, before it moved', () => {
    assert.equal(pace([...Array(25).fill(100), 99, 99, 98]), null)
    assert.equal(pace([...Array(25).fill(100), 99, 99, 99, 98, 98, 98, 97]), -20)
  })
  test('nor through a silence: a computer that slept lost less meanwhile', () => {
    assert.equal(pace([80, 80, 79, 61, 60], 20), null)
    const t = [0, 1, 2, 3, 63, 64, 65, 66, 67, 68, 69, 70].map((minute) => minute * 60_000)
    assert.equal(paceOf({ t, v: [90, 90, 89, 89, 70, 70, 69, 69, 68, 68, 67, 67] }), -30)
  })
})
