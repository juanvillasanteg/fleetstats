// The quick view that the status bar item opens (dashboard/src/model/quick.ts, data/quick.ts): what there is of
// each host, and in what order. Every host is invented.
import { assert, describe, test } from 'orca/testing'
import { healthOf, host, KINDS, SCENES, THRESHOLDS, type Scene } from '../dashboard/dev/samples.ts'
import { onQuick } from '../dashboard/src/data/quick.ts'
import { label, type Fleet, type Machine } from '../dashboard/src/model/fleet.ts'
import { byTrouble, glanceOf } from '../dashboard/src/model/quick.ts'
import { statusBarView } from '../src/status-bar.ts'
import type { LostReading } from '../src/model.ts'
import { dice, flush } from './helpers.ts'

const NOW = 1_800_000_000_000
const fleetOf = (machines: readonly Machine[]): Fleet => ({ machines, now: NOW, period: 30 * 60_000, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false })
const glance = (machines: readonly Machine[], id: string) => {
  const one = glanceOf(machines.find((one) => one.id === id)!, fleetOf(machines))
  // The space between a figure and its unit does not break. Here it is written as any other.
  return { ...one, how: one.how.replaceAll('\u00a0', ' ') }
}
/** What it has, as it is read: "CPU 88%". */
const figures = (machines: readonly Machine[], id: string): string[] => glance(machines, id).bars.map(({ name, figure, red }) => `${name} ${figure}${red ? ' red' : ''}`)
/** A host that is this busy, and this short of memory. */
const as = (id: string, cpu: number, memory = 40, lost?: Partial<LostReading>): Machine => {
  const machine = host({ ...KINDS.server, id, name: id }, NOW)
  const now = { ...machine, cpu: { ...machine.cpu, percent: cpu }, memory: { ...machine.memory!, percent: memory }, health: healthOf(cpu, memory, false) }
  return lost ? { ...now, online: false, status: 'offline', lastSeenAt: NOW - 60_000, lost: { how: 'unanswered', since: NOW - 60_000, lastReadingAt: NOW - 70_000, level: 'strained', summary: '', ...lost } } : now
}
const ids = (machines: readonly Machine[]): string[] => machines.map(({ id }) => id)

describe('a host in the quick view', () => {
  test('has a bar for each thing it says now, and none for what it does not say', () => {
    const three = SCENES.three(NOW)
    assert.deepEqual(figures(three, 'local'), ['CPU 91% red', 'RAM 73%', 'GPU 7%'].map((text, i) => text.replace(/\d+/, String(Math.round([three[0]!.cpu.percent, three[0]!.memory!.percent, three[0]!.system!.gpu!.percent][i]!)))))
    assert.deepEqual(figures(three, 'wsl').map((text) => text.split(' ')[0]), ['CPU', 'RAM'], 'it has no GPU')
    const [windows] = three
    const silent = { ...windows!, cpu: { ...windows!.cpu, percent: null }, system: { ...windows!.system!, gpu: { ...windows!.system!.gpu!, percent: null as never } } }
    assert.deepEqual([figures([silent], 'local').length, glance([silent], 'local').load], [1, null], 'nor a pulse with no processor to go by')
    assert.deepEqual(figures([{ ...windows!, memory: null }], 'local').map((text) => text.split(' ')[0]), ['CPU', 'GPU'])
  })

  test('says that the CPU is an estimate, and that the memory of a Mac is its pressure, where they are', () => {
    const macs = SCENES.macs(NOW)
    assert.match(figures(macs, 'basic-mac').join(), /^CPU ~\d+%,Pressure \d+%$/)
    assert.match(figures(macs, 'local').join(), /^CPU \d+%,RAM \d+%,GPU \d+%$/)
  })

  test('that is not read has no bars, no zeros and no pulse, but how it is', () => {
    const sparse = SCENES.sparse(NOW)
    assert.deepEqual([glance(sparse, 'lab').how, glance(sparse, 'lab').bars, glance(sparse, 'lab').load], ['Offline · 2h 14m ago', [], null])
    assert.deepEqual([glance(sparse, 'new').how, glance(sparse, 'new').bars], ['Waiting', []])
  })

  test('is told by a word, or by the reason when that is a warning', () => {
    const three = SCENES.three(NOW)
    assert.deepEqual([glance(three, 'wsl').how, glance(three, 'wsl').alarm], ['Idle', false])
    assert.deepEqual([glance(three, 'linux-amd').how, glance(three, 'linux-amd').alarm], ['Memory has been above 88% for 4 minutes.', true])
    assert.equal(glance([as('gone', 10, 90, {})], 'gone').how, 'Offline · 1 min ago, short of memory')
    const ssh = SCENES.ssh(NOW)
    assert.match(glance(ssh, 'server').how, /^\w+ · /, 'and what is wrong with how it is read, as in the overview')
  })
})

describe('the order of the quick view', () => {
  test('as it opens is that of the overview, with those in trouble first and the worst before', () => {
    const all = [as('a', 20), as('b', 86), as('c', 99), as('d', 30, 90), as('e', 40), as('f', 1, 1, {})]
    assert.deepEqual(ids(byTrouble(all, [])), ['c', 'f', 'b', 'd', 'a', 'e'])
  })

  test('begins with the host that the status bar names, whatever is wrong with the others', () => {
    const roll = dice(7)
    let named = 0
    for (let i = 0; i < 300; i += 1) {
      const level = () => (['strained', 'critical', 'busy'] as const)[roll(3)]
      const all = Array.from({ length: 1 + roll(6) }, (_, k) => ({ ...as(`host-${k}`, 60 + roll(41), 60 + roll(41), roll(5) ? undefined : { level: level()!, since: NOW - roll(9) * 1_000 }), kind: k ? ('remote' as const) : ('local' as const) }))
      const { text, tone } = statusBarView(all, { shows: 'local', listed: true })
      if (tone === 'neutral') continue
      named += 1
      const [first] = byTrouble(all, [])
      assert.ok(text.startsWith(`${label(first!)} `), `${text}, and the first one is ${first!.id}`)
    }
    assert.ok(named > 100, String(named))
  })

  test('changes only for one that gets into trouble, and not each time that it comes and goes over its limit', () => {
    const at = (b: number, c: number) => [as('a', 20), as('b', b), as('c', c), as('d', 10)]
    let placed: string[] = []
    const next = (machines: Machine[], held = false): string => (placed = ids(byTrouble(machines, placed, held))).join('')
    assert.equal(next(at(30, 30)), 'abcd')
    assert.equal(next(at(30, 90)), 'cabd')
    assert.equal(next(at(30, 84)), 'cabd', 'it stays where it is')
    assert.equal(next(at(30, 97)), 'cabd')
    assert.equal(next(at(99, 30)), 'bcad', 'another one, once it is fine')
    assert.equal(next(at(86, 99)), 'bcad', 'of two in trouble neither moves')
    assert.equal(next([as('a', 90), ...at(86, 99).slice(1)], true), 'bcad', 'nor any while they are held')
    assert.equal(next([as('a', 90), ...at(86, 99).slice(1)]), 'bcad')
    assert.equal(next([as('a', 90), as('d', 10)]), 'ad', 'one that leaves')
    assert.equal(next([as('a', 20), as('e', 20), as('d', 10), as('f', 99)]), 'faed', 'and one that comes goes where it would be, or first')
  })

  test('is not of less than all the hosts there are', () => {
    for (const scene of Object.keys(SCENES) as Scene[]) {
      const all = SCENES[scene](NOW)
      const opened = byTrouble(all, [])
      assert.deepEqual([ids(opened).sort(), ids(byTrouble(all, ids(opened)))], [ids(all).sort(), ids(opened)], scene)
    }
  })
})

test('a panel is on its quick view when the worker says that the item was pressed, and asks each time that it is', async () => {
  const answers: (() => Promise<unknown>)[] = [async () => ({ quick: true }), async () => ({ quick: false }), async () => null, () => Promise.reject(new Error('unknown_method')), async () => ({ quick: 'yes' }), async () => ({ quick: true })]
  const asked: string[] = []
  let press = (): void => {}
  let opened = 0
  onQuick({ plugin: { request: (name) => (asked.push(name), answers.shift()!()), on: (event, handler) => ((press = () => handler(null)), asked.push(`on ${event}`), { dispose() {} }) } }, () => (opened += 1))
  await flush()
  assert.deepEqual([asked, opened], [['on fleet.quick', 'fleet.quick'], 1], 'as it opens')
  for (const expected of [1, 1, 1, 1, 2]) {
    press()
    await flush()
    assert.equal(opened, expected)
  }
})
