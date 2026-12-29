// The hosts of the status bar in the settings of the panel (dashboard/src/model/bar.ts): their rows, those that can be
// added and the sample, which has to be what the item says (src/status-bar.ts). Every host is invented.
import { assert, describe, test } from 'orca/testing'
import { host, KINDS } from '../dashboard/dev/samples.ts'
import { addableTo, changed, rowsIn, sampleOf, sampleOfAll, withHost } from '../dashboard/src/model/bar.ts'
import { BETWEEN } from '../src/bar-text.ts'
import type { MachineView } from '../src/model.ts'
import type { BarHost } from '../src/status-bar-shows.ts'
import { statusBarView } from '../src/status-bar.ts'

const NOW = 1_800_000_000_000
/** One that is at this, and well. */
function at(id: string, [cpu, memory, gpu]: readonly [number, number, number | null], over: Partial<MachineView> = {}): MachineView {
  const machine = host({ ...KINDS.gamer, id, name: id, ...(id === 'local' && { local: true }) }, NOW)
  const system = machine.system!
  return {
    ...machine,
    cpu: { ...machine.cpu, percent: cpu },
    memory: { ...machine.memory!, percent: memory },
    health: { level: 'ok', reasons: [], cpu: 'ok', memory: 'ok' },
    system: { ...system, gpu: gpu === null ? null : { ...system.gpu!, percent: gpu } },
    history: { t: [], cpu: [], mem: [] },
    ...over
  }
}
/** As the sample has them. */
const FIRST = [34, 61, 12] as const
const SECOND = [64, 48, 97] as const
const here: BarHost = { id: 'local' }
const saysOf = (chosen: BarHost[], machines: MachineView[]): string => {
  const item = statusBarView(machines, { shows: 'local', chosen, listed: true, now: NOW })
  return item.visible ? item.text : ''
}

describe('the sample', () => {
  test('is what the item says of the same hosts, whatever is chosen of them', () => {
    const LONG = 'render-farm-second-floor-02'
    const names = ['nas', LONG, 'render-farm-second-floor-03', 'studio.example.com', '192.0.2.30', '工作站工作站工作站工作站工作站', 'خادم', '👩‍💻'.repeat(12)]
    for (const name of names) {
      for (const called of [undefined, 'Attic']) {
        for (const gpu of [false, true]) {
          for (const short of ['', 'box', LONG]) {
            const other = { id: 'env-a', ...(gpu && { gpu }), ...(short && { name: short }) }
            const machines = (one: typeof FIRST | typeof SECOND, two: typeof FIRST | typeof SECOND): MachineView[] => [at('local', one), at('env-a', two, { name, ...(called && { called }) }), at('env-b', two, { name: LONG })]
            for (const [chosen, one, two] of [[[here], FIRST, SECOND], [[here, other], FIRST, SECOND], [[other, here], SECOND, FIRST], [[{ ...here, gpu: true, name: 'me' }, other], FIRST, SECOND], [[other], SECOND, FIRST]] as const) {
              assert.equal(sampleOf(chosen, machines(one, two)).join(BETWEEN), saysOf([...chosen], machines(one, two)))
            }
            const both = [{ ...other }, { id: 'env-b', gpu: true as const }]
            const fleet = [at('local', FIRST), at('env-a', FIRST, { name, ...(called && { called }) }), at('env-b', SECOND, { name: LONG })]
            assert.equal(sampleOf(both, fleet).join(BETWEEN), saysOf(both, fleet))
          }
        }
      }
    }
  })

  test('has no GPU of a host that does not tell it, nor a host that is not there, and is nothing with none', () => {
    const machines = [at('local', FIRST), at('env-a', SECOND, { system: null })]
    assert.deepEqual(sampleOf([here, { id: 'env-a', gpu: true }], machines), ['34% · 61%', 'env-a 64% · 48%'])
    assert.deepEqual([sampleOf([here, { id: 'gone', was: 'nas' }], machines), sampleOf([{ id: 'gone' }], machines), sampleOf([], machines)], [['34% · 61%'], ['FleetStats'], []])
  })

  test('of all of them has how many there are, and one that works', () => {
    const machines = [at('local', FIRST), at('env-a', SECOND, { name: 'studio.lan' }), at('env-b', FIRST)]
    const item = statusBarView(machines, { shows: 'all', chosen: [], busiest: 'env-a', listed: true, now: NOW })
    assert.deepEqual(sampleOfAll([], machines), [item.visible && item.text])
    assert.deepEqual([sampleOfAll([{ id: 'env-a', name: 'box' }], machines), sampleOfAll([], machines.slice(0, 1)), sampleOfAll([], [])], [['3 hosts · box CPU 64%'], ['1 host · Windows CPU 64%'], []])
  })
})

describe('the rows', () => {
  const machines = [at('local', FIRST), at('env-a', SECOND, { name: 'studio.lan', called: 'Attic' }), at('env-b', SECOND, { system: null })]

  test('are of the chosen ones in their order, each with what it goes by here and in the bar', () => {
    const [first, second] = rowsIn([{ id: 'env-a', gpu: true, name: 'box' }, here], machines, true)
    assert.deepEqual(first, { id: 'env-a', name: 'Attic', system: 'windows', tag: '', gone: false, gpu: true, called: 'box', own: 'Attic' })
    assert.deepEqual([second!.name, second!.own, second!.called], ['This computer', '', undefined], 'this one is always said to be it, and has no name there')
    const wsl = { ...machines[1]!, host: { ...machines[1]!.host, wsl: true as const } }
    assert.deepEqual(rowsIn([{ id: 'env-a' }], [wsl], true).map(({ tag }) => tag), ['WSL'])
  })

  test('have the GPU only where the host tells how busy it is, or it was chosen when it did', () => {
    const gpuOf = (one: BarHost, all = machines): boolean | null => rowsIn([one], all, true)[0]!.gpu
    assert.deepEqual([gpuOf(here), gpuOf({ ...here, gpu: true }), gpuOf({ id: 'env-b' })], [false, true, null])
    assert.equal(gpuOf({ id: 'env-b', gpu: true }), true, 'or nobody could turn it off')
    const read = { ...machines[2]!, history: { t: [NOW], cpu: [1], mem: [1], gpu: [40] } }
    assert.equal(gpuOf({ id: 'env-b' }, [read]), false, 'one that has not told it this time')
  })

  test('are there also of one that is not in the fleet, which is only missing once Orca has said which it has', () => {
    const one = { id: 'gone', was: 'nas' }
    assert.deepEqual([true, false].map((listed) => rowsIn([one], machines, listed).map(({ name, gone }) => [name, gone])), [[['nas', true]], [['nas', false]]])
    assert.equal(rowsIn([{ id: 'gone' }], machines, true)[0]!.name, 'Remote')
  })

  test('are two at the most, of this computer or not, and any can be added again', () => {
    assert.deepEqual(addableTo([here], machines).map(({ name }) => name), ['Attic', 'env-b'])
    assert.deepEqual(addableTo([], machines).map(({ name }) => name), ['This computer', 'Attic', 'env-b'])
    assert.deepEqual(addableTo([here, { id: 'gone' }], machines), [])
  })

  test('are kept with what the person has chosen of each and nothing else', () => {
    const added = withHost(withHost([], addableTo([], machines)[1]!), addableTo([], machines)[0]!)
    assert.deepEqual(added, [{ id: 'env-a', was: 'Attic' }, here])
    const all = changed(changed(added, 'env-a', { gpu: true }), 'env-a', { name: 'box' })
    assert.deepEqual(all, [{ id: 'env-a', was: 'Attic', gpu: true, name: 'box' }, here])
    assert.deepEqual(changed(changed(all, 'env-a', { gpu: false }), 'env-a', { name: '' }), added)
  })
})
