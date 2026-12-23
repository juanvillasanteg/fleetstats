// Which machines there are, in what order and under what name, and their readings as series
// (dashboard/src/model/fleet.ts and history.ts). Every value is invented.
import { assert, describe, test } from 'orca/testing'
import { arrange, label, modelName, parentOf, seriesOf } from '../dashboard/src/model/fleet.ts'
import { paceOf } from '../dashboard/src/model/history.ts'
import type { HistoryColumns, MachineView } from '../src/model.ts'

function machine(id: string, hostname: string | null, platform: string, over: object = {}): MachineView {
  return { id, name: id, kind: 'remote', host: { hostname, platform }, memory: null, history: { t: [], cpu: [], mem: [] }, ...over } as unknown as MachineView
}
const windows = machine('win', 'DESK-4', 'win32', { kind: 'local' })
const wsl = machine('wsl', 'desk-4', 'linux')
const box = machine('box', 'BOX', 'linux')
const ids = (machines: MachineView[]): string => machines.map(({ id }) => id).join(' ')

describe('a WSL and its Windows computer', () => {
  test('go by the same name, whatever its case', () => {
    assert.equal(parentOf(wsl, [windows, box, wsl]), windows)
    assert.equal(parentOf(windows, [windows, wsl]), null)
    assert.equal(parentOf(wsl, [wsl]), null, 'its Windows is not in the fleet')
    assert.equal(parentOf(wsl, [wsl, machine('b', 'desk-4', 'linux')]), null, 'another Linux machine of that name')
    assert.equal(parentOf(machine('c', null, 'linux'), [windows]), null, 'no name to go by')
  })
  test('are listed together until the person puts them elsewhere', () => {
    assert.equal(ids(arrange([windows, box, wsl])), 'win wsl box')
    assert.equal(ids(arrange([windows, box, wsl], ['wsl', 'box', 'win'])), 'wsl box win')
  })
})

test('a saved order keeps working when machines come and go', () => {
  assert.equal(ids(arrange([windows, box], ['box', 'gone', 'win'])), 'box win', 'one that left')
  assert.equal(ids(arrange([windows, box, wsl], ['box', 'win'])), 'box win wsl', 'a new one, after the one it follows by default')
  assert.equal(ids(arrange([windows, box], ['box'])), 'win box', 'a new first one')
  assert.equal(ids(arrange([windows, box], ['box', 'box', 'win'])), 'box win', 'an id written twice')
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

test('a battery\'s pace is measured since it last began to charge or to empty', () => {
  const t = [0, 5, 10, 15, 20].map((minutes) => minutes * 60_000)
  assert.equal(paceOf({ t, v: [60, 59, 58, 57, 56] }), -12)
  assert.equal(paceOf({ t, v: [50, 60, 59, 58, 57] }), -12, 'it was charging before')
  assert.equal(paceOf({ t, v: [60, 60, 60, 60, 60] }), 0)
  assert.equal(paceOf({ t: [0, 120_000], v: [60, 59] }), null, 'too short to tell')
  assert.equal(paceOf({ t: [], v: [] }), null)
})
