// The hosts of the status bar in the settings of the panel (dashboard/src/model/bar.ts): their rows, those that can be
// added and the sample, which has to be what the item says (src/status-bar.ts). Every host is invented.
import { assert, describe, test } from 'orca/testing'
import { host, KINDS } from '../dashboard/dev/samples.ts'
import { addableTo, changed, rowsIn, sampleOf, withHost } from '../dashboard/src/model/bar.ts'
import { BETWEEN } from '../src/bar-text.ts'
import type { MachineView } from '../src/model.ts'
import { BUSIEST, type BarHost } from '../src/status-bar-shows.ts'
import { StatusBar, statusBarView } from '../src/status-bar.ts'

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
const busy: BarHost = { id: BUSIEST }
const saysOf = (hosts: BarHost[], machines: MachineView[], busiest: string | null = null): string => {
  const item = statusBarView(machines, { bar: { on: true, hosts, others: true }, busiest, listed: true, now: NOW })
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

  test('has no GPU of a host that does not tell it, whose room is kept all the same, as in the item', () => {
    const machines = [at('local', FIRST), at('env-a', SECOND, { system: null })]
    assert.deepEqual(sampleOf([here, { id: 'env-a', gpu: true }], machines), ['34% · 61%', 'env-a 64% · 48%'])
    const both = [{ id: 'env-a', gpu: true as const }, { id: 'env-b', gpu: true as const }]
    for (const told of [[false, true], [true, false], [false, false]]) {
      const [one, other] = told.map((is, i) => at(`env-${'ab'[i]}`, i ? SECOND : FIRST, { name: i ? 'render-box-no-02' : 'studio-of-attic1', ...(!is && { system: null }) }))
      assert.equal(sampleOf(both, [one!, other!]).join(BETWEEN), saysOf(both, [one!, other!]), told.join())
    }
  })

  test('has nothing of one that is not there, nor anything at all with none', () => {
    const machines = [at('local', FIRST), at('env-a', SECOND)]
    assert.deepEqual([sampleOf([here, { id: 'gone', was: 'nas' }], machines), sampleOf([{ id: 'gone' }], machines), sampleOf([], machines)], [['34% · 61%'], ['FleetStats'], []])
  })

  test('has another host for the busiest, by its name, and nothing in its place where there is none', () => {
    const machines = [at('local', FIRST), at('env-a', SECOND, { name: 'studio.lan' }), at('env-b', SECOND)]
    for (const [chosen, busiest, all] of [[[here, busy], 'env-a', machines], [[here, busy], null, machines.slice(0, 1)], [[{ id: 'env-a' }, busy], 'env-b', [machines[0]!, at('env-a', FIRST), machines[2]!]]] as const) {
      assert.equal(sampleOf(chosen, all).join(BETWEEN), saysOf([...chosen], [...all], busiest))
    }
    assert.deepEqual([sampleOf([busy], machines), sampleOf([busy], machines.slice(0, 1)), sampleOf([busy], [])], [['studio 34% · 61%'], ['Windows 34% · 61%'], ['FleetStats']])
    assert.deepEqual(sampleOf([{ id: 'env-a' }, busy], machines.slice(0, 2)), ['studio 34% · 61%', 'Windows 64% · 48%'], 'this computer, when there is no other')
  })
})

describe('the rows', () => {
  const machines = [at('local', FIRST), at('env-a', SECOND, { name: 'studio.lan', called: 'Attic' }), at('env-b', SECOND, { system: null })]

  test('are of the chosen ones in their order, each with what it goes by here and in the bar', () => {
    const [first, second] = rowsIn([{ id: 'env-a', gpu: true }, here], machines, true)
    assert.deepEqual(first, { id: 'env-a', name: 'Attic', system: 'windows', aside: '', gone: false, gpu: true, naming: { called: undefined, own: 'Attic' } })
    assert.deepEqual([second!.name, second!.naming], ['This computer', { called: undefined, own: '' }], 'this one is always said to be it, and has no name there')
    const wsl = { ...machines[1]!, host: { ...machines[1]!.host, wsl: true as const } }
    const asideOf = (one: BarHost): string[] => rowsIn([one], [machines[0]!, wsl], true).map(({ name, aside }) => `${name} (${aside})`)
    assert.deepEqual(asideOf({ id: 'env-a' }), ['Attic (WSL)'])
    assert.deepEqual([...asideOf({ id: 'env-a', name: 'box' }), ...asideOf({ ...here, name: 'laptop' })], ['box (Attic)', 'laptop (This computer)'], 'the one it has there first, and beside it the one it always has')
    assert.deepEqual(asideOf({ id: 'env-a', name: 'Attic' }), ['Attic (WSL)'], 'but not twice the same')
  })

  test('are of the busiest too, which has no name nor GPU to choose and says which ones it is of', () => {
    const rowOf = (chosen: BarHost[]) => rowsIn(chosen, machines, true).find(({ id }) => id === BUSIEST)!
    assert.deepEqual(rowOf([busy]), { id: BUSIEST, name: 'The busiest', aside: '', system: null, gone: false, gpu: null, naming: null })
    assert.deepEqual([rowOf([busy, here]).aside, rowOf([here, busy]).aside], ['of the others', 'of the others'])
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
    assert.deepEqual(rowsIn([{ ...one, name: 'box' }], machines, true).map(({ name, aside, naming }) => [name, aside, naming]), [['box', 'nas', { called: 'box', own: 'nas' }]])
    // The panel opens before it has read any, this computer neither.
    assert.deepEqual([true, false].flatMap((listed) => rowsIn([here], [], listed)).map(({ name, gone }) => [name, gone]), [['This computer', false], ['This computer', false]])
  })

  test('are two at the most, of this computer or not, and any can be added again; the busiest goes first, where there are others', () => {
    const names = (chosen: BarHost[], all = machines): string[] => addableTo(chosen, all).map(({ name }) => name)
    assert.deepEqual([names([here]), names([]), names([busy])], [['The busiest', 'Attic', 'env-b'], ['The busiest', 'This computer', 'Attic', 'env-b'], ['This computer', 'Attic', 'env-b']])
    assert.deepEqual([names([here, { id: 'gone' }]), names([busy, here])], [[], []])
    assert.deepEqual([names([], machines.slice(0, 1)), names([here], machines.slice(0, 1)), names([], [])], [['This computer'], [], []], 'not for who has only one')
    assert.ok(addableTo([here], machines).every(({ aside }) => aside === ''))
  })

  test('are kept with what the person has chosen of each and nothing else', () => {
    const [the, own, attic] = addableTo([], machines)
    assert.deepEqual(withHost([], the!), [busy])
    const added = withHost(withHost([], attic!), own!)
    assert.deepEqual(added, [{ id: 'env-a', was: 'Attic' }, here])
    const all = changed(changed(added, 'env-a', { gpu: true }), 'env-a', { name: 'box' })
    assert.deepEqual(all, [{ id: 'env-a', was: 'Attic', gpu: true, name: 'box' }, here])
    assert.deepEqual(changed(changed(all, 'env-a', { gpu: false }), 'env-a', { name: '' }), added)
  })
})

describe('a host that has turned out to be another', () => {
  const machines = [at('local', FIRST, { also: ['ssh-win'] }), at('env-a', SECOND, { name: 'attic', also: ['ssh-u'] }), at('env-b', SECOND)]
  const [wsl, windows]: [BarHost, BarHost] = [{ id: 'ssh-u', was: 'Ubuntu' }, { id: 'ssh-win', gpu: true }]

  test('is there as that one, and goes on being kept by its own id', () => {
    assert.deepEqual(rowsIn([wsl, windows], machines, true).map(({ id, name, gone, naming }) => [id, name, gone, naming]), [
      ['ssh-u', 'attic', false, { called: undefined, own: 'attic' }],
      ['ssh-win', 'This computer', false, { called: undefined, own: '' }]
    ])
    assert.deepEqual(changed([wsl], 'ssh-u', { gpu: true }), [{ ...wsl, gpu: true }])
    // While it is not, it is itself, or missing. For a moment the other one can go on saying that it was that.
    assert.deepEqual(rowsIn([wsl], [...machines, at('ssh-u', SECOND, { name: 'Ubuntu' })], true).map(({ name }) => name), ['Ubuntu'])
    assert.deepEqual(rowsIn([wsl], [at('local', FIRST), at('ssh-u', SECOND, { name: 'Ubuntu' })], true).map(({ id, name, gone }) => [id, name, gone]), [['ssh-u', 'Ubuntu', false]])
    assert.deepEqual(rowsIn([wsl], [at('local', FIRST)], true).map(({ name, gone }) => [name, gone]), [['Ubuntu', true]])
  })

  test('is there once with that one, whichever goes first, and leaves room for one more; that one cannot be added again', () => {
    for (const both of [[wsl, { id: 'env-a' }], [{ id: 'env-a' }, wsl]]) {
      assert.deepEqual([rowsIn(both, machines, true).map(({ id }) => id), addableTo(both, machines).map(({ id }) => id)], [[both[0]!.id], [BUSIEST, 'local', 'env-b']])
      assert.deepEqual(sampleOf(both, machines), ['attic 34% · 61%'])
    }
  })

  test('and the sample is what the item says of it, which is not the busiest of the others either', () => {
    const is = [at('local', FIRST, { also: ['ssh-win'] }), at('env-a', SECOND, { name: 'attic', also: ['ssh-u'] })]
    for (const chosen of [[windows, wsl], [windows], [{ ...windows, name: 'big' }, wsl], [here, windows, wsl]]) assert.equal(sampleOf(chosen, is).join(BETWEEN), saysOf(chosen, is))
    const bar = new StatusBar()
    const item = bar.see(is, { bar: { on: true, hosts: [wsl, busy], others: true }, listed: true, now: NOW })
    assert.equal(item.visible && item.text, `attic 64% · 48%${BETWEEN}Windows 34% · 61%`)
  })
})
