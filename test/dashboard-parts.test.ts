// The page of a host and the panels of its components in the panel (dashboard/src/model): what
// each says and draws, and what it does when something is missing, old or not allowed. Every value
// is invented.
import { assert, describe, test } from 'orca/testing'
import { runInNewContext } from 'node:vm'
import { coreBars, coreLabels, coreSlots, mapColumn, mapRow } from '../dashboard/src/charts/cores.ts'
import { frameOf, isIn } from '../dashboard/src/charts/slots.ts'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { gpuHistory } from '../dashboard/src/data/gpus.ts'
import { host as sample, KINDS, processesFor, SCENES, THRESHOLDS, young } from '../dashboard/dev/samples.ts'
import { baseSpeedOf, type Fleet } from '../dashboard/src/model/fleet.ts'
import { addUp, divide, divideEstimate, labelOf, readAt } from '../dashboard/src/model/graph.ts'
import { climbsOf, coveredOf, summaryOf } from '../dashboard/src/model/history.ts'
import { cardOf as overview, PARTS, type Part } from '../dashboard/src/model/host.ts'
import { kindOf as kindOfProgram, NAMES, type Kind } from '../dashboard/src/model/kinds.ts'
import { CARDS, fillRows } from '../dashboard/src/model/layout.ts'
import { cardsOf, hostOf, panelOf, partsOf, type PageCard } from '../dashboard/src/model/page.ts'
import { aboutList, heaviest, listed, processesOf, type Processes, type Scale } from '../dashboard/src/model/processes.ts'
import { chartOf, highOf, leadOf, legendOf, readOff, roundUp, sumsOf, valueOf, type Host, type Note, type PanelBlock, type PanelView } from '../dashboard/src/model/view.ts'
import { en } from '../dashboard/src/text/en.ts'
import { percent, watts } from '../dashboard/src/text/figures.ts'
import { BEACON_PREFIX, decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { CoreRing } from '../src/core-history.ts'
import { macMemoryOf, parseSysctl } from '../src/mac-memory.ts'
import type { About, BatteryReading, MachineView, MemoryKind, MemoryKit, ProcessList } from '../src/model.ts'
import { localSample, macMemory } from './helpers.ts'

const SEC = 1_000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const GIB = 2 ** 30
const NOW = 1_800_000_000_000

/** The space between a figure and its unit does not break. Here it is written as any other. */
for (const [key, text] of Object.entries(en)) if (typeof text === 'string') Object.assign(en, { [key]: text.replaceAll('\u00a0', ' ') })

const fleetOf = (machines: readonly MachineView[], over: Partial<Fleet> = {}): Fleet => ({ machines, now: NOW, period: 30 * MIN, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false, ...over })
/** A host with its processes read and its cores recorded once. */
function ready(machine: MachineView, others: readonly MachineView[] = [], scale: Scale = 'machine'): Host {
  const cores = coreHistory()
  cores.record([machine])
  return hostOf(machine, fleetOf([machine, ...others]), cores.of(machine.id), processesOf(machine, processesFor(machine, NOW), scale))
}
/** The same with this list of processes. */
const withList = (machine: MachineView, answer: ProcessList): Host => hostOf(machine, fleetOf([machine]), null, processesOf(machine, answer, 'machine'))
function named(scene: keyof typeof SCENES, id: string): { machine: MachineView; host: Host } {
  const machines = SCENES[scene](NOW)
  const machine = machines.find((one) => one.id === id)!
  return { machine, host: ready(machine, machines.filter((one) => one !== machine)) }
}
const cardOf = (host: Host, part: Part): PageCard | undefined => cardsOf(host).find((card) => card.part === part)
/** What it says, without how long that can be. */
const wordsOf = ({ text, why }: Note): Pick<Note, 'text' | 'why'> => ({ text, why })
const kinds = (view: PanelView): string => view.blocks.map((block) => (block.kind === 'graph' ? `graph:${block.chart.id}` : block.kind === 'pair' ? `pair:${block.pair.id}` : block.kind)).join(' ')
const rows = (view: PanelView): Record<string, string> => Object.fromEntries(view.blocks.flatMap((block) => (block.kind === 'table' ? block.rows.map(({ name, value }) => [name, value]) : [])))
const blockOf = <K extends PanelBlock['kind']>(blocks: readonly PanelBlock[], kind: K): Extract<PanelBlock, { kind: K }> | undefined => blocks.find((block) => block.kind === kind) as never
/** What its memory is made of, where that is said. */
const breakdownOf = (machine: MachineView) => blockOf(panelOf('memory', ready(machine)).blocks.filter((block) => 'title' in block && block.title?.text === 'Breakdown'), 'shares')!.shares
/** The same machine with other readings. */
const withSystem = (machine: MachineView, system: Partial<NonNullable<MachineView['system']>>): MachineView => ({ ...machine, system: { ...machine.system!, ...system } })

describe('every host', () => {
  test('has a page and panels with nothing undefined in them, whatever it lacks', () => {
    for (const scene of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
      if (scene === 'full') continue
      const machines = SCENES[scene](NOW)
      for (const machine of machines) {
        for (const answer of [processesFor(machine, NOW), null, { state: 'error' as const, error: 'timeout', machineId: machine.id }]) {
          const host = hostOf(machine, fleetOf(machines), null, processesOf(machine, answer, 'machine'))
          const views = [cardsOf(host), ...partsOf(host).map(({ part }) => panelOf(part, host))]
          const text = JSON.stringify(views, (key, value) => (['series', 'processes', 'mean', 'total', 'about'].includes(key) ? null : value === undefined && key !== 'red' ? 'UNDEFINED' : Number.isNaN(value) ? 'NAN' : value))
          assert.equal(/UNDEFINED|NAN|undefined|Infinity|\{\w+\}/.exec(text)?.[0] ?? '', '', `${scene} ${machine.name}: ${text.slice(0, 400)}`)
        }
      }
    }
  })

  test('one that does not answer has no cards but what it is, and its panels say so', () => {
    const { host } = named('sparse', 'lab')
    assert.deepEqual([cardsOf(host).map(({ part }) => part), partsOf(host).map(({ part }) => part)], [['system'], ['system']])
    assert.deepEqual(panelOf('cpu', host), { blocks: [], none: { text: 'Not read now', why: 'It cannot be read just now.' } })
  })
})

describe('the cards of a page', () => {
  test('say nothing in sentences: what needs explaining is for whoever points at it and for a screen reader', () => {
    /** What is said in sight: a sentence has a verb and ends in a full stop. */
    const inSight = (value: unknown, key = ''): string[] => {
      if (typeof value === 'string') return [value]
      if (!value || typeof value !== 'object' || ['series', 'cores'].includes(key)) return []
      if (key === 'processes') return inSight((value as Processes).none)
      return Object.entries(value).flatMap(([name, inner]) => (name === 'why' ? [] : inSight(inner, name)))
    }
    for (const scene of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
      if (scene === 'full') continue
      const machines = SCENES[scene](NOW)
      for (const machine of machines) {
        const host = ready(machine, machines.filter((other) => other !== machine))
        const card = overview(machine, host.fleet)
        const said = inSight([card, cardsOf(host), partsOf(host).map(({ part }) => panelOf(part, host))])
        assert.deepEqual(said.filter((text) => /\.$/.test(text)), [], `${scene} ${machine.name}`)
        assert.match(card.how.why, /\.$/, 'and why the host is as it is can still be known')
      }
    }
  })

  test('two halves go side by side, and one left alone takes the row', () => {
    const places = (parts: Part[]): string => fillRows(CARDS.filter(({ part }) => parts.includes(part))).map(({ part, wide }) => part + (wide ? '*' : '')).join(' ')
    assert.equal(places(['cpu', 'memory', 'processes', 'gpu', 'power', 'network', 'disk']), 'cpu* processes* memory* gpu power network disk')
    assert.equal(places(['cpu', 'memory', 'gpu', 'network', 'disk']), 'cpu* memory* gpu network disk*')
    assert.deepEqual(fillRows([{ wide: false }, { wide: true }]), [{ wide: true }, { wide: true }])
  })

  test('are those of what the host has', () => {
    const parts = (scene: keyof typeof SCENES, id: string): string => cardsOf(named(scene, id).host).map(({ part }) => part).join(' ')
    assert.equal(parts('three', 'linux-amd'), 'cpu processes memory gpu temperature power network disk system')
    assert.equal(parts('three', 'local'), 'cpu processes memory gpu temperature power network disk battery system')
    assert.equal(parts('three', 'wsl'), 'cpu processes memory network disk system', 'the hardware is its Windows\'')
    assert.equal(parts('one', 'local'), 'cpu processes memory gpu temperature network disk battery system')
    assert.equal(parts('sparse', 'basic'), 'cpu processes memory system')
    assert.equal(parts('laptops', 'local'), 'cpu processes memory gpu power network disk battery system')
  })

  test('tell a reading that is old, and a GPU that is asleep, in a word or two', () => {
    const { host } = named('odd', 'old')
    const said = (part: Part) => cardOf(host, part)!.note
    assert.deepEqual(wordsOf(said('temperature')), { text: '7 min ago', why: 'Read 7 min ago.' })
    assert.match(said('disk').text, /^free · 7 min ago$/)
    assert.equal(blockOf(cardOf(host, 'gpu')!.blocks, 'beside')!.charts[0]!.note.text, '7 min ago')
  })
})

describe('the computer itself', () => {
  const statsOf = (blocks: readonly PanelBlock[]): string[] => (blockOf(blocks, 'stats')?.stats ?? []).map(({ value, name }) => `${value} ${name}`)
  const cardRows = (host: Host): Record<string, string> => Object.fromEntries((blockOf(cardOf(host, 'system')!.blocks, 'table')?.rows ?? []).map(({ name, value }) => [name, value]))
  /** The same host saying this of itself. */
  const saying = (machine: MachineView, about: About | undefined): MachineView => ({ ...machine, host: { ...machine.host, about } })

  test('is the last card: for how long it has been on, how much it runs, how soon it answers, and what it is', () => {
    const { host } = named('three', 'linux-amd')
    assert.equal(cardsOf(host).at(-1)!.part, 'system')
    assert.deepEqual(statsOf(cardOf(host, 'system')!.blocks), ['4d 0h running', `${processesFor(host.machine, NOW).total} processes`, '38 ms to answer'])
    assert.deepEqual(cardRows(host), { System: 'Fedora Linux 43 (Workstation Edition)', Board: 'Example X670 CREATOR WIFI' }, 'one built from parts has a board and no model')
    const local = named('three', 'local').host
    assert.deepEqual(statsOf(cardOf(local, 'system')!.blocks).length, 2, 'there is nobody to answer here')
    assert.deepEqual(cardRows(local), { System: 'Windows 11 Pro 24H2', Computer: 'Example Book 14 Gen 3' })
  })

  test('has in its panel all there is to know of it, each once', () => {
    const { host } = named('three', 'linux-amd')
    assert.equal(kinds(panelOf('system', host)), 'stats table')
    assert.deepEqual(rows(panelOf('system', host)), { Board: 'Example X670 CREATOR WIFI', System: 'Fedora Linux 43 (Workstation Edition)', Processor: 'AMD Ryzen 9 7950X, 32 cores, 4.50 GHz', Graphics: 'NVIDIA GeForce RTX 4090', Memory: '64 GB DDR5, 4800 MT/s', Disk: '1.9 TB' })
    assert.equal(rows(panelOf('system', named('three', 'local').host))['Disk'], '1.0 TB, and 1 more')
  })

  test('says of its processor what is known, with the same base speed as the panel of the CPU, and never how fast it goes now', () => {
    const { machine } = named('three', 'local')
    const line = (cpuModel: string | null, cores: number | null, baseMhz: number | null, mhz: number | null = 3_870): string | undefined => {
      const host = ready(withSystem({ ...machine, host: { ...machine.host, cpuModel, cores }, cpu: { ...machine.cpu, perCore: null } }, { speed: { mhz, baseMhz } }))
      const said = rows(panelOf('system', host))['Processor']
      assert.equal(panelOf('cpu', host).base?.text, /[\d.]+ GHz$/.exec(said ?? '')?.[0], said)
      return said
    }
    const [amd, intel] = ['AMD Ryzen 9 7950X 16-Core Processor', 'Intel(R) Core(TM) i7-10700K CPU @ 3.80GHz']
    assert.equal(line(amd, 32, 4_500), 'AMD Ryzen 9 7950X, 32 cores, 4.50 GHz')
    assert.equal(line(amd, 32, null), 'AMD Ryzen 9 7950X, 32 cores', 'as it was')
    assert.equal(line(amd, null, 4_500), 'AMD Ryzen 9 7950X, 4.50 GHz')
    assert.equal(line(amd, null, null), 'AMD Ryzen 9 7950X')
    assert.equal(line(null, 1, 4_500), '1 core, 4.50 GHz')
    assert.equal(line(null, 32, null), '32 cores')
    assert.equal(line(null, null, 4_500), '4.50 GHz')
    assert.equal(line(null, null, null), undefined)
    assert.equal(line(intel, 16, null), 'Intel Core i7-10700K, 16 cores, 3.80 GHz', 'the one in its name')
    assert.equal(line(intel, 16, 3_792), 'Intel Core i7-10700K, 16 cores, 3.79 GHz', 'what is read comes before')
    // Of a WSL it is that of its Windows, which is there with the same.
    for (const id of ['local', 'wsl']) assert.equal(rows(panelOf('system', named('wsl', id).host))['Processor'], 'Intel Core i7-1260P, 16 cores, 2.10 GHz', id)
  })

  test('and its addresses, when there are any to know', () => {
    const { host } = named('three', 'local')
    const adapters = [{ name: 'Wi-Fi', addresses: ['192.0.2.24'] }, { name: 'bond0', addresses: ['192.0.2.90', '192.0.2.91'] }]
    const tables = panelOf('system', { ...host, adapters }).blocks.flatMap((block) => (block.kind === 'table' ? [block] : []))
    assert.deepEqual([tables.length, tables[1]!.title!.text, tables[1]!.rows], [2, 'Network', [{ name: 'Wi-Fi', value: '192.0.2.24' }, { name: 'bond0', value: '192.0.2.90, 192.0.2.91' }]])
    // Without them not a word is said of it.
    assert.ok(!/Network|address/i.test(JSON.stringify(panelOf('system', host))))
  })

  test('says nothing of what a host does not say', () => {
    const wsl = named('three', 'wsl').host
    assert.deepEqual(cardRows(wsl), { System: 'Ubuntu 24.04.3 LTS' })
    assert.deepEqual(Object.keys(rows(panelOf('system', wsl))), ['System', 'Processor', 'Memory'], 'its graphics, its modules and its disk are its Windows\', which is there')
    // An earlier version of the plugin does not say what the host is: the figures are there, as they were.
    const earlier = named('linux', 'server').host
    assert.deepEqual([statsOf(cardOf(earlier, 'system')!.blocks).length, cardRows(earlier)], [3, {}])
    assert.deepEqual(Object.keys(rows(panelOf('system', earlier))), ['Processor', 'Memory', 'Disk'])
    const basic = named('sparse', 'basic').host
    assert.deepEqual([statsOf(cardOf(basic, 'system')!.blocks), cardRows(basic)], [['38 ms to answer'], {}])
    const { machine } = basic
    const nothing = ready({ ...machine, latencyMs: null, memory: null, host: { ...machine.host, cores: null, cpuModel: null }, cpu: { ...machine.cpu, perCore: null } })
    assert.deepEqual([cardOf(nothing, 'system'), partsOf(nothing).some(({ part }) => part === 'system')], [undefined, false])
  })

  test('of a WSL says that it is one, and which its Windows is on, apart, unless that is there to say it', () => {
    const { host } = named('wsl', 'wsl-alone')
    const panel = panelOf('system', host)
    const tables = panel.blocks.flatMap((block) => (block.kind === 'table' ? [[block.title!.text, block.rows.map(({ name, value }) => `${name}: ${value}`)]] : []))
    assert.deepEqual(tables, [
      ['Computer', ['System: Debian GNU/Linux 13 (trixie) (WSL)', 'Processor: AMD Ryzen 9 7950X, 32 cores, 4.50 GHz', 'Memory: 31 GB']],
      ['Its Windows', ['Board: Example X670 CREATOR WIFI']]
    ])
    assert.deepEqual(cardRows(host), { System: 'Debian GNU/Linux 13 (trixie)' }, 'and the card is as it was')
    const earlier = rows(panelOf('system', named('wsl', 'wsl-earlier').host))
    assert.deepEqual([earlier['System'], earlier['Disk']], ['WSL', undefined], 'an earlier version does not say which, and its disk is virtual too')
    const { machine, host: guest } = named('wsl', 'wsl')
    assert.equal(rows(panelOf('system', guest))['System'], 'Ubuntu 24.04.3 LTS (WSL)')
    assert.ok(!JSON.stringify(panelOf('system', guest)).includes('Its Windows'))
    // Its Windows is there, and has an earlier version that does not say it.
    const [windows] = SCENES.wsl(NOW)
    assert.equal(rows(panelOf('system', ready(machine, [saying(windows!, undefined)])))['Model'], 'Example Book 14 Gen 3')
  })

  test('is told of one that does not answer too, without what is not so any more', () => {
    const lab = named('sparse', 'lab').host
    assert.deepEqual([kinds({ blocks: cardOf(lab, 'system')!.blocks }), Object.keys(cardRows(lab))], ['table', ['Processor']], 'what it is known by, when it says no more')
    const known = ready(saying(lab.machine, { system: 'Example Linux 12', model: 'Example Mini' }))
    assert.deepEqual(cardRows(known), { System: 'Example Linux 12', Computer: 'Example Mini' })
    assert.equal(blockOf(panelOf('system', known).blocks, 'stats'), undefined)
    // How much memory it has, by its modules: nothing else says it now.
    const { machine } = named('linux', 'local')
    const off = ready({ ...machine, online: false, memory: null })
    assert.equal(rows(panelOf('system', off))['Memory'], '32 GB DDR5, 4800 MT/s')
    // One not read yet has nothing: what is known of it comes with its first reading.
    const fresh = SCENES.sparse(NOW).at(-1)!
    assert.deepEqual(cardsOf(ready(saying(fresh, { system: 'Example Linux 12' }))), [])
  })
})

describe('what the memory is', () => {
  const slotsOf = (host: Host) => blockOf(panelOf('memory', host).blocks, 'slots')!
  const drawn = (host: Host): string[] => slotsOf(host).slots.map(({ size, type, fixed, mark }) => [mark, size ?? 'free', type, fixed && 'fixed'].filter(Boolean).join(' '))
  const facts = (host: Host): Record<string, string> => Object.fromEntries(slotsOf(host).rows.map(({ name, value }) => [name, value]))
  const withKit = (memory: MemoryKit | undefined): Host => {
    const { machine } = named('three', 'local')
    return ready({ ...machine, host: { ...machine.host, about: { ...machine.host.about, memory } } })
  }
  const stick = (at: number[], more: Partial<MemoryKind> = {}): MemoryKind => ({ at, bytes: 16 * GIB, type: 'DDR4', speed: 3_200, ...more })

  test('goes after the figure on the card, its type first', () => {
    const { note, more } = cardOf(named('three', 'local').host, 'memory')!
    assert.match(note.text, /of 32 GB$/)
    assert.deepEqual(more, ['DDR4', '3200 MT/s'])
    assert.deepEqual(cardOf(named('one', 'local').host, 'memory')!.more, ['LPDDR5'], 'a Mac does not say its speed')
    // Two kinds in one computer: it is not said that it has one of them.
    assert.deepEqual(cardOf(withKit({ slots: 2, kinds: [stick([0]), stick([1], { speed: 2_666 })] }), 'memory')!.more, ['DDR4'])
    assert.deepEqual(cardOf(withKit({ slots: 2, kinds: [stick([0]), stick([1], { type: undefined })] }), 'memory')!.more, ['3200 MT/s'])
    assert.equal(cardOf(named('three', 'wsl').host, 'memory')!.more, undefined)
  })

  test('is drawn in its slots, the free ones too, with what all of its modules are', () => {
    const { host } = named('three', 'linux-amd')
    assert.deepEqual(drawn(host), ['free', '32 GB DDR5', 'free', '32 GB DDR5'])
    assert.deepEqual([slotsOf(host).title!.text, slotsOf(host).note!.text], ['Modules', '2 of 4 slots'])
    assert.deepEqual(facts(host), { Type: 'DDR5', Speed: '4800 of 6000 MT/s', Maker: 'Example', Part: 'AB32G60C36' })
    assert.equal(slotsOf(host).slots.length, 4)
    assert.ok(!/red|slow|below/i.test(JSON.stringify(slotsOf(host))), 'what it could run at is no fault')
  })

  test('of modules that are not the same tells what each is, by the number of its slot', () => {
    const { host } = named('linux', 'local')
    assert.deepEqual(drawn(host), ['1 8 GB DDR5', '2 8 GB DDR5', '3 8 GB DDR5', '4 8 GB DDR5'])
    assert.deepEqual(facts(host), { Type: 'DDR5', 'Slots 1, 3': '4800 of 5600 MT/s, Example, AB8G56C46', 'Slot 2': '4800 MT/s, Other, CD8G48C40', 'Slot 4': '4800 MT/s' })
    assert.match(slotsOf(host).title!.why, /may not be as they are on its board/)
    assert.deepEqual(facts(withKit({ slots: 2, kinds: [stick([0]), stick([1], { bytes: 8 * GIB })] })), { Type: 'DDR4', Speed: '3200 MT/s' }, 'only their size, which is drawn')
  })

  test('that is built in is one piece with no slot, and what is beside it has its own', () => {
    const { host } = named('odd', 'laptop')
    assert.deepEqual(drawn(host), ['24 GB LPDDR5 fixed', '1 8 GB DDR5'])
    assert.deepEqual([slotsOf(host).note!.text, facts(host)], ['1 of 1 slot', { 'Slot 1': 'DDR5, 5600 MT/s, Example, AB8G56S46', 'Built in': 'LPDDR5, 6400 MT/s, Other' }])
    assert.deepEqual([drawn(named('laptops', 'local').host), slotsOf(named('laptops', 'local').host).note!.text], [['32 GB LPDDR5 fixed'], 'Built in'])
    // One slot beside it with nothing in it.
    assert.deepEqual(drawn(withKit({ slots: 1, kinds: [stick([0, 1], { fixed: true })] })), ['32 GB DDR4 fixed', 'free'])
  })

  test('of a server fits, however many there are, and one that does not say its slots is said to have modules', () => {
    const { host } = named('odd', 'local')
    assert.deepEqual([slotsOf(host).dense, slotsOf(host).slots.length, slotsOf(host).slots.filter(({ size }) => size === null).length, slotsOf(host).slots[0]], [true, 24, 8, { size: '64 GB', type: 'DDR5', fixed: false, mark: '' }])
    assert.deepEqual(slotsOf(withKit({ slots: 128, kinds: [stick(Array.from({ length: 64 }, (_, i) => i))] })).slots, [], 'more than there is room for')
    const blocked = named('odd', 'blocked').host
    assert.deepEqual([drawn(blocked), slotsOf(blocked).note!.text, facts(blocked)], [['8 GB DDR4'], '1 module', { Type: 'DDR4', Speed: 'up to 2400 MT/s' }])
  })

  test('of a WSL is that of its Windows, and is called so: its own figures are what they were', () => {
    const { host } = named('wsl', 'wsl-alone')
    assert.deepEqual([slotsOf(host).title!.text, slotsOf(host).note!.text, drawn(host)], ['Memory of its Windows', '2 of 4 slots', ['free', '32 GB DDR5', 'free', '32 GB DDR5']])
    assert.match(slotsOf(host).title!.why, /only a part/)
    const card = cardOf(host, 'memory')!
    assert.deepEqual([/of 31 GB$/.test(card.note.text), card.more], [true, undefined])
    // Once: its Windows is there to say it, unless it does not.
    const { machine, host: guest } = named('wsl', 'wsl')
    assert.equal(blockOf(panelOf('memory', guest).blocks, 'slots'), undefined)
    const [windows] = SCENES.wsl(NOW)
    assert.equal(slotsOf(ready(machine, [{ ...windows!, host: { ...windows!.host, about: undefined } }])).title!.text, 'Memory of its Windows')
  })

  test('is not there when the host does not say it', () => {
    for (const [scene, id] of [['three', 'wsl'], ['linux', 'server'], ['macs', 'basic-mac'], ['sparse', 'basic']] as const) assert.equal(blockOf(panelOf('memory', named(scene, id).host).blocks, 'slots'), undefined, id)
  })
})

test('what is said beside a figure has the longest it can be, which is the same with any reading, however old', () => {
  /** The same host with other readings: as low, usual or high as these. */
  const reading = (machine: MachineView, { watts, celsius, share, minutes, ageMs }: { watts: number; celsius: number; share: number; minutes: number; ageMs?: number }): MachineView => {
    const { system, history, memory } = machine
    const age = ageMs === undefined ? {} : { ageMs }
    const drawn = <T>(was: T | null | undefined): T | number | null | undefined => (was === null || was === undefined ? was : watts)
    const all = (column: (number | null)[] | undefined, value: number) => column?.map(() => value)
    return {
      ...machine,
      history: { ...history, ...(history.cw && { cw: all(history.cw, watts) }), ...(history.gw && { gw: all(history.gw, watts) }) } as MachineView['history'],
      memory: memory && { ...memory, percent: share, used: (share / 100) * memory.total, ...(typeof memory.pressurePercent === 'number' && { pressurePercent: share }) },
      system: system && {
        ...system,
        temp: system.temp && { ...system.temp, cpuC: system.temp.cpuC === null ? null : celsius, gpuC: system.temp.gpuC === null ? null : celsius, ...age },
        power: system.power && ({ ...system.power, cpuW: drawn(system.power.cpuW), gpuW: drawn(system.power.gpuW), ...('gpusW' in system.power && { gpusW: drawn(system.power.gpusW) }), ...age } as typeof system.power),
        battery: system.battery && { ...system.battery, ...(typeof system.battery.minutesRemaining === 'number' && { minutesRemaining: minutes }), ...(system.battery.watts && { watts: Math.sign(system.battery.watts) * watts }), ...age }
      }
    }
  }
  const SAID = [{ watts: 1.1, celsius: 9, share: 6, minutes: 0.5 }, { watts: 42, celsius: 58, share: 47, minutes: 45 }, { watts: 320, celsius: 104, share: 100, minutes: 23 * 60 + 58 }, { watts: 42, celsius: 58, share: 47, minutes: 185, ageMs: 5 * MIN }]
  const changing = new Set<string>()
  for (const [scene, machines] of Object.entries(SCENES)) for (const fahrenheit of [false, true]) for (const machine of machines(NOW)) {
    const cards = SAID.map((said) => {
      const one = reading(machine, said)
      return cardsOf(hostOf(one, fleetOf([one], { fahrenheit }), null, processesOf(one, null, 'machine')))
    })
    for (const { part } of cards[0]!) {
      const all = cards.map((cards) => cards.find((card) => card.part === part)!)
      if (all.some(({ figure, note }) => !figure?.most || note.text.includes('\n'))) continue
      const name = `${scene}/${machine.id} ${part}: ${all.map(({ note }) => note.text)}`
      const longest = all.map(({ note }) => note.most ?? note.text)
      assert.deepEqual(longest, longest.map(() => longest[0]), name)
      // How old it is does not count.
      for (const { note, more = [], under } of all) if (!note.text.includes(' ago')) assert.ok([note.text, ...(under ? more : [])].join(' · ').length <= longest[0]!.length, name)
      if (new Set(all.map(({ note }) => note.text)).size > 1) changing.add(part)
    }
  }
  assert.deepEqual([...changing].sort(), ['battery', 'cpu', 'gpu', 'memory', 'power', 'temperature'])
})

test('no figure of a card, nor anything with a digit beside it, is left without the longest it can be, but for a few', () => {
  /** What needs none, by what it is in, and why. Whatever is not here would make its card jump, and no other test would say so. */
  const NONE: [where: string, what: RegExp, why: string][] = [
    ['network', /^[↓↑]/, 'its card has a line kept for what does not fit beside the figure (PartCard.svelte)'],
    ['cpu', /(^|\n)\d+\.\d\d GHz$/, 'always as long under 10 GHz, and with how hot it is they are two lines, which have a rule of their own (Figures.svelte)'],
    ['vram', /^of [\d.,]+ GB$/, 'all there is, which does not change'],
    ['memory', /^pressure · [\d.,]+ GB in all$/, 'the same, of a Mac that Orca reads']
  ]
  // How old a reading is has one, which is empty: it does not count.
  const used = new Set<string>()
  const missing = new Set<string>()
  for (const machines of Object.values(SCENES)) for (const machine of machines(NOW)) for (const card of cardsOf(hostOf(machine, fleetOf([machine]), null, processesOf(machine, null, 'machine')))) {
    for (const { figure, note, where } of [{ ...card, where: card.part }, ...card.blocks.flatMap((block) => (block.kind === 'beside' ? block.charts.map((chart) => ({ ...chart, where: chart.id })) : []))]) {
      const said = [figure && figure.most === undefined && `${figure.value} ${figure.unit}`, /\d/.test(note.text) && note.most === undefined && note.text]
      for (const text of said) {
        if (!text) continue
        const none = NONE.find(([part, what]) => part === where && what.test(text.replaceAll('\u00a0', ' ')))
        if (none) used.add(none[2])
        else missing.add(`${where}: ${text}`)
      }
    }
  }
  assert.deepEqual([...missing], [])
  assert.deepEqual([...used].sort(), NONE.map(([, , why]) => why).sort(), 'there is one of each still')
})

test('a figure of the watts has room for thousands as soon as its graph goes that high', () => {
  const { machine } = named('three', 'local')
  const mostAt = (watts: number): (string | undefined)[] => {
    const one = { ...machine, history: { ...machine.history, cw: machine.history.t.map(() => watts) }, system: { ...machine.system!, power: { ...machine.system!.power!, cpuW: watts } } }
    const { figure, note } = cardOf(hostOf(one, fleetOf([one]), null, processesOf(one, null, 'machine')), 'power')!
    return [figure!.most, note.most!.replaceAll('\u00a0', ' ')]
  }
  for (const watts of [5, 120, 700]) assert.deepEqual(mostAt(watts), ['888', 'up to 888 W · CPU only'])
  for (const watts of [950, 1_100, 4_000]) assert.deepEqual(mostAt(watts), ['8,888', 'up to 8,888 W · CPU only'])
})

test('a GPU that is asleep is at 0, and says why there is nothing else', () => {
  const { host } = named('odd', 'laptop')
  const { figure, note } = cardOf(host, 'gpu')!
  assert.deepEqual([figure?.value, note.text, note.why], ['0', 'Asleep', 'The GPU is at rest and its sensors are off.'])
  assert.equal(blockOf(panelOf('gpu', host).blocks, 'graph')!.chart.note.text, 'Asleep')
  assert.equal(/Asleep/.test(JSON.stringify(cardsOf(named('odd', 'started').host).map(({ note }) => note))), false)
})

describe('the processor', () => {
  test('its watts are in the panel of the power, and nowhere else inside a host', () => {
    const { host } = named('three', 'linux-amd')
    for (const { part } of partsOf(host)) {
      const said = JSON.stringify([cardOf(host, part), panelOf(part, host)], (key, value) => (key === 'processes' ? null : value))
      assert.equal(/\d W\b/.test(said), part === 'power', part)
    }
  })
  test('an Apple chip has its two kinds of core apart, the fast ones first', () => {
    const panel = panelOf('cpu', named('one', 'local').host)
    assert.deepEqual(blockOf(panel.blocks, 'cores')!.groups, [{ name: 'Performance', start: 4, count: 10 }, { name: 'Efficiency', start: 0, count: 4 }])
    assert.equal(panel.about, 'Apple M4 Pro')
  })
  test('how fast it goes is with how hot it is, on the page as in its panel, and its base speed is only after its name', () => {
    /** Beside its use, which is the same on the page, and beside its name. */
    const said = (scene: keyof typeof SCENES, id: string) => {
      const { host } = named(scene, id)
      const panel = panelOf('cpu', host)
      const { note } = blockOf(panel.blocks, 'load')!.chart
      assert.deepEqual(cardOf(host, 'cpu')!.note, note, `${scene} ${id}`)
      return [note.text, panel.base?.text]
    }
    assert.deepEqual(said('three', 'local'), ['76 °C\n3.87 GHz', '2.10 GHz'], 'one that speeds up')
    assert.deepEqual(said('limit', 'local'), ['94 °C\n1.79 GHz', '2.20 GHz'], 'one that is held back')
    assert.deepEqual(said('batteries', 'local'), ['47 °C', '1.70 GHz'], 'with Linux, only its base')
    assert.deepEqual(said('sparse', 'local'), ['51 °C', undefined], 'neither')
    assert.deepEqual(said('odd', 'local'), ['69 °C', undefined], 'nor a server')
    assert.deepEqual(said('wsl', 'wsl-alone'), ['64 °C\n5.14 GHz', '4.50 GHz'], 'of its Windows')
    assert.deepEqual(said('wsl', 'wsl'), ['', '2.10 GHz'], 'how it goes is its Windows\' to say, which is here; what its processor is, is of both')
    assert.deepEqual(said('one', 'local'), ['58 °C', undefined], 'an Apple chip')
    // What nobody reads can be in the name: of a Mac with Intel, and of a host with version 0.1.0.
    assert.deepEqual(said('macs', 'mac-intel'), ['71 °C', '3.80 GHz'])
    assert.deepEqual(said('linux', 'server'), ['', '2.00 GHz'])
    assert.deepEqual(said('sparse', 'basic'), ['estimated', undefined])
    // Beside a name it could be taken for how fast it goes now.
    assert.equal(panelOf('cpu', named('three', 'local').host).base!.why, 'Its base speed, not how fast it goes now.')
    for (const part of PARTS.filter((part) => part !== 'cpu')) assert.equal(panelOf(part, named('three', 'local').host).base, undefined, part)
  })
  test('how fast it goes is alone where it does not say how hot it is, explains itself, and is in no overview', () => {
    const { machine, host } = named('three', 'local')
    const cold = ready(withSystem(machine, { temp: null }))
    assert.deepEqual(blockOf(panelOf('cpu', cold).blocks, 'load')!.chart.note, { text: '3.87 GHz', why: 'The average of its cores, each counted by how long it has worked.' })
    const zone = ready(withSystem(machine, { temp: { cpuC: 61, gpuC: null, cpuZone: true } }))
    const { note } = blockOf(panelOf('cpu', zone).blocks, 'load')!.chart
    assert.deepEqual([note.text, /sensor.*average/.test(note.why)], ['61 °C · Thermal zone\n3.87 GHz', true])
    assert.equal(/GHz/.test(JSON.stringify(overview(machine, host.fleet))), false)
  })
  test('the load average of a host with Linux or of a Mac is not told, nor is there a card for it', () => {
    for (const [scene, id, blocks] of [['three', 'linux-amd', 'load cores heaviest'], ['macs', 'mac-intel', 'load cores heaviest'], ['one', 'local', 'load cores heaviest'], ['odd', 'local', 'load cores heaviest'], ['sparse', 'basic', 'load heaviest']] as const) {
      const { host, machine } = named(scene, id)
      assert.deepEqual(machine.load, { one: 2.04, five: 2.52, fifteen: 3.91 }, `${id} says it`)
      assert.equal(kinds(panelOf('cpu', host)), blocks, id)
    }
    assert.equal(/load average/i.test(JSON.stringify(en)), false)
  })
  test('a base speed is taken from a name only where it is one', () => {
    const { machine } = named('macs', 'mac-intel')
    const base = (cpuModel: string | null) => baseSpeedOf({ host: { ...machine.host, cpuModel }, system: null })
    const names = ['Intel(R) Xeon(R) CPU @ 2.20GHz', 'Intel(R) Core(TM)2 Duo CPU     T7700  @ 2.4 GHz ', 'AMD EPYC 9554 64-Core Processor', 'Apple M4 Pro', 'x @ 2.40GHz y', 'x @ 240GHz', 'QEMU Virtual CPU version 2.5+', '', null]
    assert.deepEqual(names.map((name) => base(name)), [2_200, 2_400, null, null, null, null, null, null, null])
  })
  test('an estimate is never judged', () => {
    const panel = panelOf('cpu', named('sparse', 'basic').host)
    assert.equal(kinds(panel), 'load heaviest', 'nor is there room for the cores that it does not give')
    const { chart, loads } = blockOf(panel.blocks, 'load')!
    assert.deepEqual([chart.limit, chart.note.text, chart.title.why, loads], [null, 'estimated', '', []])
  })
  test('is what the programs take and what the system does, which come to the whole as they are shown', () => {
    const { host, machine } = named('three', 'local')
    const load = blockOf(panelOf('cpu', host).blocks, 'load')!
    const { halves, whole, round } = load.pair!
    assert.deepEqual([halves.map(({ title, tone }) => [title.text, tone]), whole!.title.text, round], [[['User', 'cpu'], ['System', 'cpu']], 'Total', true])
    for (const [percent, system] of [[37.9, 12.4], [21, 10.5], [99.6, 0.4], [3.4, 3.4]] as const) {
      const one = { ...machine, cpu: { ...machine.cpu, percent, system } }
      const [user, own] = blockOf(panelOf('cpu', { ...host, machine: one }).blocks, 'load')!.pair!.halves.map(({ now }) => now!)
      assert.equal(Math.round(user!) + Math.round(own!), Math.round(percent), `${percent} and ${system}`)
      const reads = [percent - system, system, percent].map((value) => ({ value, peak: null, when: '', at: NOW }))
      assert.deepEqual(addUp(reads).map(({ value }) => Math.round(value!)).slice(0, 2), [user, Math.round(own!)])
    }
    // The highest is that of it all, as before.
    assert.equal(load.chart.range!.high, `${Math.round(Math.max(...(machine.history.cpu as number[])))}%`)
    const card = blockOf(cardOf(host, 'cpu')!.blocks, 'pair')!
    assert.deepEqual([card.leads, card.under, card.axes, card.pair.id], [true, 'now', true, 'tot'])
  })
  test('is one graph, as it was, where the host does not tell them apart', () => {
    for (const [scene, id] of [['linux', 'server'], ['sparse', 'basic']] as const) {
      const { host } = named(scene, id)
      assert.equal(blockOf(panelOf('cpu', host).blocks, 'load')!.pair, null)
      assert.deepEqual([blockOf(cardOf(host, 'cpu')!.blocks, 'pair'), blockOf(cardOf(host, 'cpu')!.blocks, 'graph')!.chart.id], [undefined, 'tot'])
    }
    // One reading that does not say it leaves the graph in two, and its figures as a dash.
    const { host, machine } = named('three', 'local')
    const { system: _, ...cpu } = machine.cpu
    const missed = blockOf(panelOf('cpu', { ...host, machine: { ...machine, cpu } }).blocks, 'load')!.pair!
    assert.deepEqual(missed.halves.map((half) => valueOf(half)), ['–', '–'])
  })

  /** What a screen reader is told of since when there is anything of the cores of a host. */
  const saidOf = (host: Host): string => labelOf('', blockOf(panelOf('cpu', host).blocks, 'cores')!.cores?.since, host.fleet.period, NOW).replace(/\d\d:\d\d/, 'then')
  test('of the cores it is said since when there are readings of them, and nothing once it is the whole period', () => {
    const { machine } = named('three', 'linux-amd')
    const said = (minutes: number, answer: boolean, period = 30): string => {
      const cores = coreHistory()
      const ring = new CoreRing(32)
      for (let i = minutes * 12; i >= 0; i -= 1) ring.add(machine.cpu.perCore!, NOW - i * 5 * SEC)
      cores.record([machine])
      if (answer) cores.recall(machine.id, ring.pack())
      return saidOf(hostOf(machine, fleetOf([machine], { period: period * MIN }), cores.of(machine.id), processesOf(machine, null, 'machine')))
    }
    assert.deepEqual([said(3, true), said(31, true), said(6, true, 5)], [', since then', '', ''])
    assert.equal(said(3, false), '', 'of no time until the worker answers')
    assert.equal(saidOf({ ...named('three', 'linux-amd').host, cores: null }), '', 'nor of a host that has just come')
  })
  test('up to 32 cores can be seen as graphs or as a map, and more only as a map', () => {
    const views = (count: number): string => {
      const { machine } = named('three', 'linux-amd')
      const { host } = named('three', 'linux-amd')
      const perCore = Array.from({ length: count }, () => 20)
      return blockOf(panelOf('cpu', { ...host, machine: { ...machine, cpu: { ...machine.cpu, perCore } } }).blocks, 'cores')!.views.join(' ')
    }
    assert.deepEqual([views(32), views(33)], ['graphs map', 'map'])
  })
  test('with a worker that keeps none, they start when the panel is opened', () => {
    const { machine } = named('three', 'linux-amd')
    const cores = coreHistory()
    cores.record([machine])
    cores.recall(machine.id, null)
    cores.recall('gone', null)
    assert.equal(saidOf(hostOf(machine, fleetOf([machine]), cores.of(machine.id), processesOf(machine, null, 'machine'))), ', since then')
  })
})

describe('with little read', () => {
  /** Everything a host's card, page and panels say in words. */
  function wordsOf(machine: MachineView, period: number): string[] {
    const cores = coreHistory()
    const ring = new CoreRing(machine.cpu.perCore?.length ?? 1)
    if (machine.cpu.perCore) for (const at of machine.history.t) ring.add(machine.cpu.perCore, at)
    cores.record([machine])
    cores.recall(machine.id, ring.pack())
    const fleet = fleetOf([machine], { period })
    const host = hostOf(machine, fleet, cores.of(machine.id), processesOf(machine, processesFor(machine, NOW), 'machine'))
    const panels = partsOf(host).map(({ part }) => panelOf(part, host))
    const blocks = panels.flatMap((panel) => panel.blocks).flatMap((block): string[] => {
      if (block.kind === 'graph') return block.chart.range?.mean ? ['Average'] : []
      return block.kind === 'pair' ? sumsOf(block.pair, null).heads.map(({ text }) => text) : []
    })
    // How fast it goes now is an average of its cores, and of no time.
    return [overview(machine, fleet).how.why, ...cardsOf(host).flatMap(({ note }) => [note.text, note.why.replace(en['why.speed'], '')]), ...blocks]
  }
  /** An average, a level that held, or a length of time. */
  const OF_A_TIME = /averag|at least|up to \d|^\d+ min$| in (a|\d+) (minute|min)/i

  test('no average, nothing steady and no length of time is told of any host, and there is still something said', () => {
    for (const kind of Object.values(KINDS)) {
      for (const [period, ms] of [[30, 5_000], [30, 20_000], [30, 3 * MIN], [30, 14 * MIN], [15, 7 * MIN], [5, 2 * MIN]] as const) {
        const words = wordsOf(young(kind, NOW, ms), period * MIN)
        assert.deepEqual(words.filter((text) => OF_A_TIME.test(text)), [], `${kind.name}, ${ms / MIN} of ${period} min`)
        assert.ok(words[0], kind.name)
      }
    }
  })
  test('once there is enough, they are told, and never of more time than was read', () => {
    for (const kind of Object.values(KINDS)) {
      for (const [period, minutes] of [[30, 16], [30, 22], [30, 30], [15, 9], [5, 3]] as const) {
        const words = wordsOf(young(kind, NOW, minutes * MIN), period * MIN)
        assert.ok(words.some((text) => OF_A_TIME.test(text)), kind.name)
        // How long a battery will last is not of what has been read.
        for (const text of words.filter((text) => !/ left$| to go$/.test(text))) for (const [, said] of text.matchAll(/(\d+) min(?:ute)?s?\b/g)) assert.ok(Number(said) <= minutes, `${kind.name}: "${text}" with ${minutes} min`)
      }
    }
  })
  test('two series tell what they are at, and nothing of a time that has not been read', () => {
    const { pair } = blockOf(panelOf('network', named('restarted', 'linux-amd').host).blocks, 'pair')!
    assert.deepEqual(sumsOf(pair, null).heads.map(({ text }) => text), ['Now', 'Low', 'High'])
    const whole = blockOf(panelOf('network', named('three', 'linux-amd').host).blocks, 'pair')!.pair
    assert.deepEqual(sumsOf(whole, null).heads.map(({ text }) => text), ['Now', 'Low', 'Average', 'High', '30 min'])
  })
})

describe('memory', () => {
  test('is shared out among who has it, and adds up to what there is', () => {
    const { host, machine } = named('three', 'linux-amd')
    const { shares, total } = blockOf(cardOf(host, 'memory')!.blocks, 'shares')!
    assert.equal(Math.round(shares.reduce((sum, { value }) => sum + value, 0) / GIB), Math.round(total / GIB))
    assert.deepEqual(shares.map(({ kind }) => kind), ['part', 'part', 'part', 'part', 'rest', 'free'])
    assert.equal(cardOf(host, 'memory')!.note.text, `${(machine.memory!.used / GIB).toFixed(1)} of 63 GB`)
  })
  test('processes that share a lot of it are named only while they fit, each with its figure of the list', () => {
    const { machine } = named('three', 'linux-amd')
    const { total, used } = machine.memory!
    // A database: each process counts the memory that they all share.
    const has = { database: Array(8).fill(used * 0.09), node: [used * 0.2], editor: [used * 0.1], shell: [used * 0.01] } as Record<string, number[]>
    const sizes = Object.entries(has).flatMap(([name, all]) => all.map((size) => [name, size] as const))
    const answer = processesFor(machine, NOW)
    answer.columns = { ...answer.columns, pid: sizes.map((_, i) => 100 + i), name: sizes.map(([name]) => name), mem: sizes.map(([, size]) => size) }
    const host = withList(machine, answer)
    for (const blocks of [cardOf(host, 'memory')!.blocks, panelOf('memory', host).blocks]) {
      const { shares } = blockOf(blocks, 'shares')!
      assert.deepEqual(shares.map(({ name }) => name), ['database', 'node', 'Everything else', 'Free'], 'not the shell, which is lighter than the editor')
      assert.ok(Math.abs(shares.reduce((sum, { value }) => sum + value, 0) - total) < 1_000)
      for (const [i, { memory }] of heaviest(host.processes, 'memory', 2).entries()) assert.deepEqual([shares[i]!.value, shares[i]!.text], [memory, `${(memory! / GIB).toFixed(1)} GB`])
    }
    const note = blockOf(panelOf('memory', host).blocks, 'shares')!.note!
    assert.equal(note.text, 'the heaviest')
    assert.match(note.why, /^Added up, the programs come to more than is in use/)
    assert.equal(blockOf(panelOf('memory', named('three', 'linux-amd').host).blocks, 'shares')!.note!.text, '')
  })
  test('a program with more than is in use, as one that reads a huge file, is not named', () => {
    const { machine } = named('three', 'wsl')
    const answer = processesFor(machine, NOW)
    answer.columns.mem[0] = machine.memory!.used * 3
    const host = withList(machine, answer)
    const { shares, note } = blockOf(panelOf('memory', host).blocks, 'shares')!
    assert.deepEqual(shares.map(({ name, value }) => [name, value]), [['In use', machine.memory!.used], ['Free', machine.memory!.available]])
    assert.ok(note!.text)
  })
  test('the cached files of a Mac never take more than the others leave', () => {
    const { machine } = named('one', 'local')
    const mac = machine.memory!.mac!
    const tooMuch = mac.total - mac.used + GIB
    for (const said of [{ files: tooMuch }, { cached: tooMuch, files: undefined }]) {
      const shares = breakdownOf({ ...machine, memory: { ...machine.memory!, mac: { ...mac, ...said } } })
      assert.ok(Math.abs(shares.reduce((sum, { value }) => sum + value, 0) - mac.total) < 1_000)
    }
  })
  test('what a Mac is made of adds up to all there is, with what apps can do without counted once', () => {
    /** What the panel makes of a Mac of 16 GB with these, with its line of the log in between. */
    const madeOf = (gb: { free: number; apps: number; disposable: number; files: number; wired: number; compressed: number }, sent = (mm: Record<string, unknown>) => mm): unknown => {
      const pages = (size: number): number => (size * GIB) / 16_384
      const vm = { pageSize: 16_384, free: pages(gb.free), active: pages(gb.apps + gb.files), inactive: 0, speculative: 0, throttled: 0, wired: pages(gb.wired), purgeable: pages(gb.disposable), fileBacked: pages(gb.files), anonymous: pages(gb.apps), compressor: pages(gb.compressed), swapIns: null, swapOuts: null }
      const reading = macMemory(macMemoryOf(vm, parseSysctl('', 16 * GIB), 16 * GIB)!)
      const line = encodeBeacon(localSample({ platform: 'darwin', macMemory: reading }), { run: 'r', seq: 1, intervalMs: 5_000 })!
      const wire = JSON.parse(line.slice(BEACON_PREFIX.length))
      const mac = decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...wire, mm: sent(wire.mm) }))!.macMemory!
      const { machine } = named('one', 'local')
      return Object.fromEntries(breakdownOf({ ...machine, memory: { ...machine.memory!, total: mac.total, mac } }).map(({ name, value }) => [name, value / GIB]))
    }
    const mac = { free: 3, apps: 6, disposable: 1, files: 4, wired: 2, compressed: 1 }
    assert.deepEqual(madeOf(mac), { Apps: 6, Wired: 2, Compressed: 1, 'Cached files': 4, Free: 3 })
    assert.deepEqual(madeOf({ ...mac, disposable: 5 }), { Apps: 6, Wired: 2, Compressed: 1, 'Cached files': 4, Free: 3 }, 'nearly all of the apps')
    assert.deepEqual(madeOf({ ...mac, disposable: 0 }), { Apps: 6, Wired: 2, Compressed: 1, 'Cached files': 4, Free: 3 }, 'nothing')
    // One with an earlier version does not say how much of the cached is of files alone.
    assert.deepEqual(madeOf(mac, (mm) => ({ ...mm, f: undefined })), { Apps: 6, Wired: 2, Compressed: 1, 'Cached files': 5, Free: 2 })
  })
  test('on Linux it says what is counted of each process, which depends on its version', () => {
    const { machine } = named('three', 'wsl')
    const { own, ...before } = processesFor(machine, NOW)
    const said = (answer: ProcessList): string => blockOf(panelOf('memory', withList(machine, answer)).blocks, 'shares')!.title!.why
    assert.match(said({ ...before, own: true }), /are counted in no process/)
    assert.match(said(before), /is counted in each of them/)
  })
  test('with no processes to name, what is used and what is free', () => {
    const { host } = named('odd', 'blocked')
    assert.deepEqual(blockOf(cardOf(host, 'memory')!.blocks, 'shares')!.shares.map(({ name }) => name), ['In use', 'Free'])
    assert.equal(blockOf(panelOf('memory', host).blocks, 'shares'), undefined, 'there is nobody to share it out among, and the card of the processes says why')
    assert.equal(rows(panelOf('memory', host))['Free'], '2.9 GB', 'but what is free is still said')
    const mac = named('one', 'local').host
    for (const other of [named('three', 'local').host, { ...mac, processes: host.processes }]) assert.equal(rows(panelOf('memory', other))['Free'], undefined, 'once')
    const { machine } = host
    const waiting = hostOf(machine, host.fleet, null, processesOf({ ...machine, processes: undefined }, null, 'machine'))
    assert.ok(blockOf(panelOf('memory', waiting).blocks, 'shares'), 'but it has its room while they are on their way')
  })
  test('a Mac tells what it is made of and its pressure, which is what is judged', () => {
    const panel = panelOf('memory', named('one', 'local').host)
    assert.equal(kinds(panel), 'graph:mem graph:pressure shares shares table slots')
    const charts = panel.blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart] : []))
    assert.deepEqual(charts.map(({ limit }) => limit), [null, 88])
    assert.deepEqual([charts[1]!.note.text, rows(panel)['Swap']], ['normal', '1.4 GB of 3.0 GB'])
    assert.match(cardOf(named('one', 'local').host, 'memory')!.note.text, /^19\.\d of 24 GB · pressure 4\d%$/)
  })
  test('a Mac of which only the pressure is read shows that, and shares out nothing', () => {
    const { host } = named('macs', 'basic-mac')
    assert.deepEqual(cardOf(host, 'memory')!.blocks.map(({ kind }) => kind), ['graph'])
    assert.equal(kinds(panelOf('memory', host)), 'graph:mem')
    assert.deepEqual(cardOf(host, 'memory')!.note, { text: 'pressure · 16 GB in all', why: 'Orca reads the memory pressure of this Mac, not how much is in use.' })
    const [graph] = panelOf('memory', host).blocks
    assert.ok(graph?.kind === 'graph')
    assert.deepEqual([graph.chart.title.text, graph.chart.note], ['Memory pressure', { text: '16 GB in all', why: 'Orca reads the memory pressure of this Mac, not how much is in use.' }])
  })
  test('a little of the swap is said as it is, and not as nothing', () => {
    const { machine } = named('three', 'linux-amd')
    const swap = (used: number, total: number): string | undefined => rows(panelOf('memory', ready(withSystem(machine, { swap: { used: used * 2 ** 20, total: total * 2 ** 20 } }))))['Swap']
    assert.deepEqual([swap(12, 2_048), swap(300, 512), swap(1_434, 3_072), swap(0, 8_192), swap(0, 0)], ['12 MB of 2.0 GB', '300 MB of 512 MB', '1.4 GB of 3.0 GB', '0 MB of 8.0 GB', undefined])
    const windows = named('three', 'local').machine
    const little = ready(withSystem(windows, { winMemory: { ...windows.system!.winMemory!, committed: 700 * 2 ** 20, commitLimit: 900 * 2 ** 20 } }))
    assert.equal(rows(panelOf('memory', little))['Committed'], '700 MB of 900 MB')
  })
  test('Windows has its own figures', () => {
    const table = rows(panelOf('memory', named('three', 'local').host))
    for (const name of ['Committed', 'Cached', 'Paged pool', 'Non-paged pool']) assert.match(table[name] ?? '', /B/, name)
  })
  test('has its history and nothing of what is to come, however much it rises', () => {
    const { chart } = blockOf(panelOf('memory', named('three', 'linux-amd').host).blocks, 'graph')!
    assert.deepEqual([chart.limit, chart.next, chart.figure!.red], [88, null, true])
  })
})

describe('what readings come to', () => {
  const series = (value: (minute: number) => number, minutes = 10, every = 10) => {
    const t = Array.from({ length: (minutes * 60) / every + 1 }, (_, i) => NOW - minutes * MIN + i * every * SEC)
    return { t, v: t.map((at) => value((at - NOW) / MIN)) }
  }
  test('what a rate adds up to counts the time between readings', () => {
    assert.equal(Math.round(summaryOf(series(() => 1_000), 10 * MIN, NOW)!.sum), 600_000)
    const silent = { t: [NOW - 9 * MIN, NOW - MIN], v: [100, 100] }
    assert.equal(summaryOf(silent, 10 * MIN, NOW)!.sum, 1_000, 'a silence is not counted')
    // With only one reading there is nothing to add up, and so nothing is said, not even that it is none.
    const { machine } = named('three', 'linux-amd')
    const one = { ...machine, history: { t: [NOW - 150 * SEC], cpu: [20], mem: [30], rx: [8_000] } }
    const chart = chartOf({ machine: one, fleet: { ...named('three', 'linux-amd').host.fleet, now: NOW, period: 5 * MIN } }, 'down', { title: 'Received', now: 8_000, sum: String })!
    assert.deepEqual([chart.told, chart.total], [150 * SEC, null])
  })
  test('the time there are readings of', () => {
    assert.equal(coveredOf(series(() => 1, 20), 30 * MIN, NOW), 20 * MIN)
    assert.equal(coveredOf(series(() => 1, 28), 30 * MIN, NOW), 30 * MIN)
    assert.equal(coveredOf(series(() => 1, 14), 30 * MIN, NOW), 0, 'less than half of it')
    const broken = { t: [...series(() => 1, 28).t.filter((t) => t < NOW - 24 * MIN), ...series(() => 1, 18).t], v: new Array<number>(200).fill(1) }
    assert.equal(coveredOf(broken, 30 * MIN, NOW), 18 * MIN, 'since it was last silent')
  })
  test('a graph tops at a round number', () => {
    assert.deepEqual([roundUp(11), roundUp(327), roundUp(895_000), roundUp(100)], [15, 400, 1_000_000, 100])
  })
})

describe('several GPUs', () => {
  const lines = (card: PageCard) => blockOf(card.blocks, 'others')
  const chartsIn = (host: Host) => panelOf('gpu', host).blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart, ...(block.also ? [block.also] : [])] : []))
  const each = (host: Host) => panelOf('gpu', host).blocks.flatMap((block) => (block.kind === 'graph' ? [{ id: block.chart.id, also: block.also?.id ?? null, name: block.chart.title.text, now: block.chart.now, note: block.chart.note.text, rows: Object.fromEntries(block.rows!.map(({ name, value }) => [name, value])) }] : []))

  test('the card is that of the first, with its name, and a line for each of the others', () => {
    const { machine, host } = named('gpus', 'mac-two')
    const card = cardOf(host, 'gpu')!
    const { gpus: _gpus, ...system } = machine.system!
    const alone = cardOf(ready({ ...machine, system }), 'gpu')!
    const shown = (card: PageCard): string => JSON.stringify(card, (key, value: unknown) => (key === 'spoken' ? undefined : value))
    assert.equal(shown({ ...card, blocks: card.blocks.slice(0, -1) }), shown(alone), 'nothing else of it changes')
    assert.equal(lines(card)!.first, 'Radeon Pro 450')
    assert.deepEqual(lines(card)!.rows.map(({ name, value }) => [name, value.text]), [['HD Graphics 530', `${Math.round(machine.system!.gpus![0]!.percent)}%`]])
    const { note } = overview(machine, fleetOf([machine])).graphs.find(({ part }) => part === 'gpu')!
    assert.equal(note, overview({ ...machine, system }, fleetOf([machine])).graphs.find(({ part }) => part === 'gpu')!.note, 'and nothing of the overview does')
  })

  test('the panel has each one with its own use and figures, and nothing of what it does not give', () => {
    const { machine, host } = named('gpus', 'mac-two')
    const [first, other] = each(host)
    assert.deepEqual([first!.name, Object.keys(first!.rows), first!.rows['Temperature']], ['Radeon Pro 450', ['Temperature', 'Power'], '59 °C'], 'of its memory there is a graph')
    assert.deepEqual([other!.name, other!.now, other!.rows], ['HD Graphics 530', machine.system!.gpus![0]!.percent, { Temperature: '56 °C' }])
    assert.equal(panelOf('gpu', host).about, undefined, 'the name of one is not that of all')
  })

  test('the first one has all that it has when it is alone: its memory over time, and what each has been', () => {
    for (const id of ['mac-two', 'four', 'gamer', 'laptop']) {
      const { machine, host } = named('gpus', id)
      /** What each graph says, by what it is of. */
      const said = (host: Host) => Object.fromEntries(chartsIn(host).map(({ id, series, extremes, figure }) => [id, { series, extremes, figure }]))
      const alone = said(ready(withSystem(machine, { gpus: undefined })))
      const all = said(host)
      assert.deepEqual(Object.fromEntries(Object.keys(alone).map((id) => [id, all[id]])), alone, id)
      assert.equal('vram' in alone, id !== 'laptop')
      assert.ok(alone.gpu!.extremes.length >= 3)
      const [first, ...others] = panelOf('gpu', host).blocks.filter((block) => block.kind === 'graph')
      assert.deepEqual([first!.brief, ...others.map(({ brief }) => brief)], [undefined, ...others.map(() => true)], 'the others have what they are at')
    }
  })

  test('each one with memory of its own has it over time under its use, told as that of the first; one that borrows it, or says none, has no graph', () => {
    const told = (id: string) => panelOf('gpu', named('gpus', id).host).blocks.flatMap((block) => (block.kind === 'graph' ? [[block.chart.title.text, block.also ? [block.also.title.text, block.also.note.text, `${block.also.figure!.value} ${block.also.figure!.unit}`].join() : null, block.rows!.map(({ name }) => name).join()]] : []))
    assert.deepEqual(told('two'), [['RTX 4090', 'VRAM,of 24 GB,13.7 GB', 'Temperature,Power'], ['RTX 3060', 'VRAM,of 12 GB,3.1 GB', 'Temperature,Power']])
    assert.deepEqual(told('four').map(([, memory, rows]) => [memory, rows]), ['39.2', '40.8', '0.4', '26.7'].map((used) => [`VRAM,of 48 GB,${used} GB`, 'Temperature,Power']))
    assert.deepEqual(told('gamer')[1], ['Radeon', null, 'Shared memory'])
    for (const id of ['laptop', 'mac-two']) assert.deepEqual(told(id)[1]!.slice(1), [null, 'Temperature'], id)
    const { host } = named('gpus', 'eight')
    const ids = panelOf('gpu', host).blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart.id, block.also!.id] : []))
    assert.equal(new Set(ids).size, 16, 'each graph has a name of its own')
  })

  test('what the computer keeps for the one in its processor has its figure and no graph; of the first, and of the only one, all is said as if it were its own', () => {
    const { machine } = named('gpus', 'gamer')
    const vram = { used: 0.5 * 2 ** 30, total: 4 * 2 ** 30 }
    const kinds = [vram, { ...vram, reserved: true as const }]
    const others = kinds.map((vram) => each(ready(withSystem(machine, { gpus: [{ id: 1, percent: 3, vram }] })))[1]!)
    assert.deepEqual(others.map(({ also, rows }) => [also, rows]), [['vram-1', {}], [null, { Memory: '0.5 of 4 GB' }]])
    for (const gpus of [undefined, machine.system!.gpus]) {
      const said = kinds.map((vram) => {
        const host = ready(withSystem(machine, { gpu: { percent: 3, vram }, gpus }))
        return JSON.stringify([overview(host.machine, fleetOf([host.machine])), cardOf(host, 'gpu'), panelOf('gpu', host)])
      })
      assert.equal(said[1], said[0])
      assert.match(said[0]!, /VRAM/)
    }
  })

  test('to a screen reader each graph says which GPU it is of, on the page too; and with one there is nothing to say', () => {
    const spoken = (host: Host) => {
      const onPage = cardOf(host, 'gpu')!.blocks.flatMap((block) => (block.kind === 'beside' ? block.charts : block.kind === 'graph' ? [block.chart] : []))
      return [onPage, chartsIn(host)].map((charts) => charts.map((chart) => chart.spoken))
    }
    const of = (name: string, ...graphs: string[]): string[] => graphs.map((graph) => `${name}, ${graph}`)
    assert.deepEqual(spoken(named('gpus', 'two').host), [of('RTX 4090', 'Usage', 'VRAM'), [...of('RTX 4090', 'Usage', 'VRAM'), ...of('RTX 3060', 'Usage', 'VRAM')]])
    assert.deepEqual(spoken(named('gpus', 'laptop').host), [of('RTX 4060 Laptop GPU', 'Usage'), [...of('RTX 4060 Laptop GPU', 'Usage'), ...of('Radeon 780M', 'Usage')]])
    assert.deepEqual(spoken(ready(withSystem(named('gpus', 'two').machine, { gpus: undefined }))), [[undefined, undefined], [undefined, undefined]])
  })

  test('one that sleeps is said to be asleep, whichever it is', () => {
    const { machine } = named('gpus', 'laptop')
    assert.deepEqual(each(ready(machine)).map(({ note, now }) => [note, now === 0]), [['Asleep', true], ['', false]])
    const other = ready(withSystem(machine, { gpus: [{ id: 1, percent: 0, asleep: true }] }))
    assert.deepEqual(lines(cardOf(other, 'gpu')!)!.rows.map(({ name, value, quiet }) => [name, value.text, quiet]), [['GPU 2', 'Asleep', true]])
    assert.equal(each(other)[1]!.note, 'Asleep')
  })

  test('hardly any memory in use is said as it is, and not as none', () => {
    const { machine } = named('gpus', 'gamer')
    const memory = (used: number, total: number): string | undefined => each(ready(withSystem(machine, { gpus: [{ id: 1, percent: 0, vram: { used, total, shared: true } }] })))[1]!.rows['Shared memory']
    assert.deepEqual([memory(3 * 2 ** 20, 2 * 2 ** 30), memory(300, 2 * 2 ** 30), memory(0, 2 * 2 ** 30), memory(1.2 * 2 ** 30, 8 * 2 ** 30)], ['3 MB of 2 GB', '<1 MB of 2 GB', '0 MB of 2 GB', '1.2 of 8 GB'])
    /** Beside its graph too, where it has one: of the first and of the rest. */
    const figures = (used: number): string[] => {
      const vram = { used, total: 2 * 2 ** 30 }
      const host = ready(withSystem(machine, { gpu: { percent: 0, vram }, gpus: [{ id: 1, percent: 0, vram }] }))
      return panelOf('gpu', host).blocks.flatMap((block) => (block.kind === 'graph' ? [`${block.also!.figure!.value} ${block.also!.figure!.unit}`] : []))
    }
    assert.deepEqual([3 * 2 ** 20, 300, 0, 1.2 * 2 ** 30].map(figures), [['3 MB', '3 MB'], ['<1 MB', '<1 MB'], ['0 MB', '0 MB'], ['1.2 GB', '1.2 GB']])
  })

  test('those with the same name have a number too, and so has one with none', () => {
    assert.deepEqual(each(named('gpus', 'four').host).map(({ name }) => name), [1, 2, 3, 4].map((n) => `${n} · RTX 6000 Ada Generation`))
    const { machine } = named('gpus', 'four')
    const mixed = ready(withSystem(machine, { gpus: [{ id: 3, percent: 4, name: 'NVIDIA T400' }, { id: 9, percent: 5 }, { id: 12, percent: 5, name: machine.system!.gpu!.name! }] }))
    assert.deepEqual(each(mixed).map(({ name }) => name), ['1 · RTX 6000 Ada Generation', 'T400', 'GPU 3', '4 · RTX 6000 Ada Generation'])
    assert.equal(new Set(each(mixed).map(({ id }) => id)).size, 4)
  })

  test('the first cannot be read just now: it says so, and the others are there', () => {
    const { machine } = named('gpus', 'four')
    const host = ready({ ...withSystem(machine, { gpu: null, temp: null, power: null }), history: { t: machine.history.t, cpu: machine.history.cpu, mem: machine.history.mem } })
    assert.deepEqual(each(host).map(({ now }) => now === null), [false, false, false])
    assert.deepEqual([cardOf(host, 'gpu')!.note.text, lines(cardOf(host, 'gpu')!)!.rows.length], ['Not read now', 3])
  })

  test('what each has done is its own, over the half hour and over the hours before it', () => {
    const { machine } = named('gpus', 'four')
    const done = gpuHistory()
    done.record([machine], machine.id)
    done.recall(machine.id, { t: [NOW - 60_000, NOW - 30_000], gpus: [{ id: 1, gpu: [11, 12], vram: [31, null] }, { id: 2, gpu: [21, 22] }] })
    const minutes = new Map([[1, { rev: 0, t: [NOW - HOUR], mean: { gpu: [55], vram: [45] }, high: { gpu: [60], vram: [46] }, low: { gpu: [50], vram: [44] } }]])
    const host = { ...ready(machine), gpus: done.of(machine.id, { kept: minutes, awaited: false }) }
    const graphs = panelOf('gpu', host).blocks.flatMap((block) => (block.kind === 'graph' ? [[block.chart.series.v, block.also!.series.v]] : []))
    const now = machine.system!.gpus!.map(({ percent, vram }) => [percent, (vram!.used / vram!.total) * 100].map((value) => Math.round(value * 10) / 10))
    assert.deepEqual(graphs.slice(1), [[[55, 11, 12, now[0]![0]], [45, 31, null, now[0]![1]]], [[21, 22, now[1]![0]], [null, null, now[1]![1]]], now[2]!.map((one) => [one])])
    done.record([machine], null)
    assert.equal(done.of(machine.id).size, 0, 'nothing is kept of a host that is not on screen')
  })

  test('one that is taken out for a while still has what it did when it is back', () => {
    const { machine } = named('gpus', 'four')
    const done = gpuHistory()
    for (const [i, gpus] of [[1, 2], [1], undefined, [1, 2]].entries()) done.record([withSystem({ ...machine, history: { ...machine.history, t: [NOW + i * 5_000] } }, { gpus: gpus?.map((id) => ({ id, percent: 5 })) })], machine.id)
    assert.deepEqual(done.of(machine.id).get(2)!.history.gpu, [5, null, null, 5], 'and nothing of the readings that did not have it')
  })
})

describe('the rest of the components', () => {
  test('a GPU and its memory are side by side, each with its history drawn as the same kind of graph', () => {
    for (const [scene, id, name, size] of [['three', 'linux-amd', 'VRAM', '24 GB'], ['three', 'local', 'Shared', '16 GB'], ['odd', 'local', 'VRAM', '141 GB']] as const) {
      const { host } = named(scene, id)
      const card = cardOf(host, 'gpu')!
      const drawn = blockOf(card.blocks, 'beside')!.charts
      assert.deepEqual([card.wide, card.figure, drawn.map(({ id }) => id)], [true, null, ['gpu', 'vram']])
      assert.deepEqual([drawn[1]!.title.text, drawn[1]!.note.text, drawn[0]!.fills, drawn[1]!.fills], [name, `of ${size}`, false, false])
      assert.equal(kinds(panelOf('gpu', host)), 'graph:gpu graph:vram', 'and both are in one panel')
      assert.equal(partsOf(host).filter(({ name }) => name === 'VRAM' || name === 'Shared').length, 0)
    }
    assert.match(blockOf(cardOf(named('three', 'local').host, 'gpu')!.blocks, 'beside')!.charts[1]!.title.why, /^Borrowed/)
  })
  test('one with no memory to tell of is alone, in half a row', () => {
    const card = cardOf(named('odd', 'top').host, 'gpu')!
    assert.deepEqual([card.wide, card.note.text, card.blocks.map(({ kind }) => kind)], [false, 'built in', ['graph']])
  })
  test('one that is not read any more says so and keeps its history', () => {
    const { machine } = named('three', 'linux-amd')
    const card = cardOf(ready(withSystem(machine, { gpu: null })), 'gpu')!
    assert.deepEqual([card.figure, card.note.text, card.blocks.length], [null, 'Not read now', 1])
  })
  test('an Apple chip has one memory, and says so', () => {
    assert.equal(rows(panelOf('gpu', named('one', 'local').host))['Memory'], '24 GB, shared with the CPU')
  })
  test('a laptop with Windows says why its GPU has no temperature', () => {
    const { text, why } = blockOf(panelOf('gpu', named('three', 'local').host).blocks, 'graph')!.chart.note
    assert.equal(text, 'Temperature not read')
    assert.match(why, /asking for them could wake it/)
  })
  test('what is read off a graph is red from its limit up, however it is now', () => {
    const { chart } = blockOf(panelOf('cpu', named('three', 'linux-amd').host).blocks, 'load')!
    const red = (value: number | null): unknown => readOff(chart, { value, peak: null, when: '13:44-13:46', at: NOW }).figure.red
    assert.deepEqual([chart.limit, chart.figure!.red, red(84), red(85), red(null)], [85, false, false, true, false])
  })
  test('each chip has a row on the card and a graph in the panel, with its name, its figure and its history', () => {
    const { host, machine } = named('three', 'linux-amd')
    const card = cardOf(host, 'temperature')!
    const rows = blockOf(card.blocks, 'rows')!.charts
    assert.deepEqual([card.figure, card.note.text, rows.map(({ title, now, short }) => [title.text, short(now!)])], [null, '', [['CPU', '78°'], ['GPU', '71°']]])
    const graphs = panelOf('temperature', host).blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart] : []))
    assert.deepEqual(graphs.map(({ title, figure, marks }) => [title.text, figure!.value + figure!.unit, marks.map(({ text }) => text)]), [['CPU', '78°C', ['100°', '60°', '20°']], ['GPU', '71°C', ['100°', '60°', '20°']]])
    assert.equal(graphs[0]!.range!.high, `${Math.max(...(machine.history.ct as number[]))} °C`)
    // In the other scale, what is said changes and what is drawn does not.
    const [fahrenheit] = panelOf('temperature', { ...host, fleet: { ...host.fleet, fahrenheit: true } }).blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart] : []))
    assert.deepEqual([fahrenheit!.marks.map(({ text }) => text), fahrenheit!.figure!.value, fahrenheit!.series.v], [['212°', '140°', '68°'], '172', graphs[0]!.series.v])
  })
  test('a temperature that is old says so in the panel too, beside the figure of each chip', () => {
    const { machine } = named('three', 'linux-amd')
    const temp = { ...machine.system!.temp!, ageMs: 7 * MIN }
    const notes = (over: object): [string, string][] => panelOf('temperature', ready(withSystem(machine, { temp: { ...temp, ...over } }))).blocks.flatMap((block) => (block.kind === 'graph' ? [[block.chart.note.text, block.chart.note.why] as [string, string]] : []))
    assert.deepEqual(notes({}), [['7 min ago', 'Read 7 min ago.'], ['7 min ago', 'Read 7 min ago.']])
    assert.deepEqual(notes({ gpuC: null, gpuOff: true }).map(([text]) => text), ['7 min ago', '7 min ago · Asleep'])
    assert.deepEqual(notes({ ageMs: 1_000 }).map(([text]) => text), ['', ''])
  })
  test('a temperature is never a warning: no limit is known, and it has one colour in a palette that goes by height', () => {
    const { host, machine } = named('three', 'linux-amd')
    const hot = panelOf('temperature', ready(withSystem(machine, { temp: { cpuC: 104, gpuC: 112 } })))
    for (const block of hot.blocks) {
      const { chart } = block as Extract<PanelBlock, { kind: 'graph' }>
      assert.deepEqual([chart.limit, chart.alarm, chart.figure!.red, chart.boundless], [null, false, false, true])
      assert.ok(chart.now! <= chart.top, 'and it fits')
      assert.match(chart.title.why, /does not read how hot each chip may get/)
    }
    assert.equal(hot.blocks.length, 2)
    assert.ok(host)
  })
  test('a GPU that is asleep has its row, with a hole and why, and a chip that is not known has none', () => {
    const rows = (host: Host) => panelOf('temperature', host).blocks.flatMap((block) => (block.kind === 'graph' ? [[block.chart.title.text, block.chart.figure?.value ?? null, block.chart.note.text]] : []))
    const { host, machine } = named('odd', 'laptop')
    assert.deepEqual(rows(host), [['CPU', '54', ''], ['GPU', null, 'Asleep']])
    const [, gpu] = blockOf(cardOf(host, 'temperature')!.blocks, 'rows')!.charts
    assert.deepEqual([gpu!.note.why, gpu!.series.v.at(-1), typeof gpu!.series.v[0]], ['The GPU is at rest and its sensors are off.', null, 'number'])
    // One that has not been awake since there are readings, and one that nobody knows of.
    const { gt: _, ...history } = machine.history
    assert.deepEqual(rows(ready({ ...machine, history })).length, 2)
    const alone = ready({ ...withSystem(machine, { temp: { cpuC: 54, gpuC: null } }), history })
    assert.deepEqual([rows(alone), cardOf(alone, 'temperature')!.figure!.value, cardOf(alone, 'temperature')!.note.text], [[['CPU', '54', 'CPU only']], '54', 'CPU only'])
    assert.deepEqual(blockOf(panelOf('temperature', alone).blocks, 'graph')!.chart.note, cardOf(alone, 'temperature')!.note, 'with why')
  })
  test('a temperature that is not what it seems says which sensor it is, wherever it is told', () => {
    const { machine } = named('three', 'local')
    const host = ready(withSystem(machine, { temp: { cpuC: 61, gpuC: null, cpuZone: true } }))
    const { chart } = blockOf(panelOf('cpu', host).blocks, 'load')!
    for (const note of [cardOf(host, 'temperature')!.note, cardOf(host, 'cpu')!.note, chart.note]) {
      assert.match(note.text, /Thermal zone$/m)
      assert.match(note.why, /not the processor's own\./)
    }
  })
  test('several disks: the one it runs from on the card, and all of them in the panel', () => {
    const { host } = named('odd', 'local')
    assert.equal(cardOf(host, 'disk')!.figure!.value, '572')
    const { tubes } = blockOf(panelOf('disk', host).blocks, 'tubes')!
    assert.deepEqual([tubes.length, tubes[0]!.value], [5, '572 GB free of 960 GB'])
  })
  test('another disk with hardly any room left is said on the card, and only the fullest', () => {
    const also = (host: Host) => blockOf(cardOf(host, 'disk')!.blocks, 'fill')!.also
    assert.deepEqual(also(named('three', 'local').host), { name: 'Data (D:)', value: '149 GB free', red: false })
    assert.deepEqual(also(named('odd', 'local').host), { name: '/scratch', value: '580 GB free', red: false }, 'of four')
    assert.equal(also(named('odd', 'top').host), null, 'one with room is in the panel')
    const { machine } = named('three', 'linux-amd')
    const main = { name: '/', totalBytes: 100e9, usedBytes: 99e9, main: true }
    const disk = { ...machine.system!.disk!, totalBytes: 100e9, usedBytes: 99e9 }
    for (const volumes of [undefined, [], [main], [main, { name: '/empty', totalBytes: 0, usedBytes: 0 }]]) assert.equal(also(ready(withSystem(machine, { disk: { ...disk, volumes } }))), null, 'nor the one the card is of')
  })
  test('a disk that is nearly full is red wherever it is: on the overview, on its card and among all of them', () => {
    const drawn = (id: string, { machine, host } = named('disks', id)) => {
      const fact = overview(machine, host.fleet).facts.find((one) => one?.id === 'disk')
      const { figure, blocks } = cardOf(host, 'disk')!
      const fill = blockOf(blocks, 'fill')
      return {
        overview: fact && [fact.name, fact.value, fact.red ?? false], card: figure && [`${figure.value} ${figure.unit}`, figure.red ?? false, fill?.red ?? false],
        also: fill?.also && [fill.also.name, fill.also.value, fill.also.red], all: blockOf(panelOf('disk', host).blocks, 'tubes')?.tubes.map(({ name, value, red }) => [name, value, red])
      }
    }
    assert.deepEqual(drawn('linux-amd'), { overview: ['Disk', '18 GB free', true], card: ['18 GB', true, true], also: null, all: [['/', '18 GB free of 1.0 TB', true]] })
    assert.deepEqual(drawn('local'), {
      overview: ['Data (D:)', '9 GB free', true], card: ['497 GB', false, false], also: ['Data (D:)', '9 GB free', true],
      all: [['Windows (C:)', '497 GB free of 1.0 TB', false], ['Data (D:)', '9 GB free of 1.0 TB', true], ['RECOVERY (E:)', '1 GB free of 16 GB', false]]
    }, 'by its name, and not what brings the computer back, which is fuller')
    assert.deepEqual(drawn('server'), { overview: ['Disk', '26 GB free', false], card: ['26 GB', false, false], also: null, all: [['/', '26 GB free of 1.0 TB', false]] }, 'just over the limit')
    assert.deepEqual(drawn('top'), {
      overview: ['Disk', '685 GB free', false], card: ['685 GB', false, false], also: ['Copies', '10 GB free', false], all: [['Macintosh HD', '685 GB free of 2.0 TB', false], ['Copies', '10 GB free of 8.0 TB', false]]
    }, 'the copies of a Mac are always so')
    assert.deepEqual(drawn('wsl'), { overview: ['Disk', '5 GB free', true], card: ['5 GB', true, true], also: null, all: [['/', '5 GB free of 1.1 TB', true]] }, 'and that of a WSL, which says how much it has used while it has room')
    const { note } = cardOf(named('disks', 'wsl').host, 'disk')!
    assert.deepEqual([note.text, /takes its room from Windows's/.test(note.why)], ['free', true])
    assert.deepEqual(drawn('laptop'), { overview: undefined, card: null, also: undefined, all: undefined }, 'one that could not be read is neither')
    // How the host is stays as it was.
    for (const id of ['linux-amd', 'local']) {
      const { machine, host } = named('disks', id)
      assert.deepEqual([overview(machine, host.fleet).level, overview(machine, host.fleet).alarm], ['ok', false], id)
    }
  })
  test('of several that are nearly full, the overview and the card have the one with the least room', () => {
    const { machine, host } = named('disks', 'linux-amd')
    const [root] = machine.system!.disk!.volumes!
    const volume = (name: string, free: number) => ({ name, totalBytes: 1_000e9, usedBytes: 1_000e9 - free })
    const withThose = (...volumes: ReturnType<typeof volume>[]) => ready(withSystem(machine, { disk: { ...machine.system!.disk!, volumes: [root!, ...volumes] } }))
    const said = (one: Host) => [overview(one.machine, host.fleet).facts[0]!.name, blockOf(cardOf(one, 'disk')!.blocks, 'fill')!.also?.name]
    assert.deepEqual(said(withThose(volume('/home', 20e9), volume('/data', 19e9))), ['Disk', '/data'])
    assert.deepEqual(said(withThose(volume('/home', 17e9), volume('/data', 19e9), volume('PHOTOS', 0))), ['/home', '/home'], 'before one that is fuller and is not judged')
  })
  test('one that is nearly full is told of where that of the host could not be read', () => {
    const { machine, host } = named('disks', 'laptop')
    const home = { name: '/home', totalBytes: 500e9, usedBytes: 499e9 }
    const one = ready(withSystem(machine, { disk: { ...machine.system!.disk!, volumes: [home] } }))
    assert.deepEqual(overview(one.machine, host.fleet).facts.map((fact) => fact && [fact.name, fact.value, fact.red])[0], ['/home', '1 GB free', true])
    const { figure, note, blocks } = cardOf(one, 'disk')!
    assert.deepEqual([figure, note.text, blocks.map(({ kind }) => kind), blockOf(blocks, 'tubes')!.tubes[0]!.red], [null, 'Size not read', ['tubes', 'pair'], true])
  })
  test('a disk has its bar, and what is read and written in one graph', () => {
    assert.deepEqual(cardOf(named('three', 'linux-amd').host, 'disk')!.blocks.map(({ kind }) => kind), ['fill', 'pair'])
    assert.equal(kinds(panelOf('disk', named('three', 'linux-amd').host)), 'pair:disk tubes')
  })
  test('a WSL\'s disk is a file of its Windows', () => {
    const { host } = named('three', 'wsl')
    const { note, blocks } = cardOf(host, 'disk')!
    assert.deepEqual([note.text, blocks.map(({ kind }) => kind)], ['used', ['pair']])
    assert.match(note.why, /takes its room from Windows's/)
    assert.equal(rows(panelOf('disk', host))['/'], '108 GB used')
    // Also of one that is only read through it.
    const through = named('computers', 'workstation').host
    assert.deepEqual([cardOf(through, 'disk')!.note.text, rows(panelOf('disk', through))['/']], ['used', '231 GB used'])
  })
  test('traffic that is not read yet, and a disk of which only the traffic is', () => {
    const { machine } = named('three', 'linux-amd')
    const { rx, tx, ...before } = machine.history
    const net = { iface: 'eth0', rxBytesPerSec: null, txBytesPerSec: null }
    const never = ready({ ...withSystem(machine, { net }), history: before })
    assert.deepEqual([cardOf(never, 'network')!.figure, cardOf(never, 'network')!.note.text, cardOf(never, 'network')!.blocks], [null, 'Not read yet', []])
    assert.equal(panelOf('network', never).none!.text, 'Not read yet')
    const now = cardOf(ready(withSystem(machine, { net })), 'network')!
    assert.deepEqual([now.figure, now.note.text, now.blocks.length], [null, 'Not read now', 1], 'its history is still there')
    const disk = cardOf(ready(withSystem(machine, { disk: { totalBytes: null, usedBytes: null, readBytesPerSec: 2e7, writeBytesPerSec: 1e6 } })), 'disk')!
    assert.deepEqual([disk.figure, disk.note.text, disk.blocks.map(({ kind }) => kind)], [null, 'Size not read', ['pair']])
  })
  test('what comes in and what goes out are read together, each with its mark', () => {
    const { pair } = blockOf(cardOf(named('three', 'linux-amd').host, 'network')!.blocks, 'pair')!
    const reads = [4.2e7, 1.1e6].map((value) => ({ value, peak: null, when: '13:44-13:46', at: NOW }))
    assert.deepEqual(leadOf(pair, reads), { figure: { value: '↓42', unit: 'MB/s' }, note: { text: '↑1.1M/s · 13:44-13:46', why: '' } })
    assert.deepEqual(sumsOf(pair, reads).heads[0], { id: 'now', text: '13:44-13:46' })
    assert.deepEqual(sumsOf(pair, reads).rows.map(({ cells }) => cells[0]), ['42 MB/s', '1.1 MB/s'])
  })
})

describe('the watts', () => {
  const both = named('linux', 'local')
  const pairOf = (host: Host) => blockOf(panelOf('power', host).blocks, 'pair')?.pair
  test('of two chips are one graph, with each one and the total', () => {
    const pair = pairOf(both.host)!
    const { rows } = sumsOf(pair, null)
    const now = rows.map(({ cells }) => Number.parseFloat(cells[0]!))
    assert.deepEqual(rows.map(({ chart }) => chart.title.text), ['CPU', 'GPU', 'Total'])
    assert.ok(Math.abs(now[0]! + now[1]! - now[2]!) <= 1, now.join(' '))
    assert.deepEqual(pair.halves.map(({ tone }) => tone), ['cpu', 'gpu'])
    assert.equal(new Set([...pair.halves, pair.whole!].map(({ top }) => top)).size, 1, 'on one scale')
    assert.deepEqual([kinds(panelOf('power', both.host)), blockOf(panelOf('power', both.host).blocks, 'heaviest')!.by], ['pair:power heaviest', 'cpu'])
  })
  test('that only one chip tells are that one\'s, and say so', () => {
    const { host } = named('three', 'local')
    const card = cardOf(host, 'power')!
    assert.match(card.note.text, /^up to 3\d W · CPU only$/)
    assert.deepEqual([card.note.why, card.blocks.map(({ kind }) => kind)], [`Only the CPU says what it draws. ${en['why.power.laptop']}`, ['graph']])
    assert.equal(kinds(panelOf('power', host)), 'graph:cpuw heaviest')
    assert.match(blockOf(panelOf('power', host).blocks, 'graph')!.chart.total!, /^1\d Wh$/, 'and what it comes to')
    const asleep = ready(withSystem(both.machine, { power: { cpuW: 40, gpuW: null } }))
    assert.equal(pairOf(asleep), undefined, 'nor is it half of a sum while the other one is not read')
    assert.deepEqual(cardOf(asleep, 'power')!.figure, { value: '40', unit: 'W', red: false, most: '888' })
    assert.equal(cardOf(ready(withSystem(both.machine, { power: { cpuW: null, gpuW: 90 } })), 'power')!.note.text, 'up to 215 W · GPU only')
    assert.equal(cardOf(ready(withSystem(both.machine, { power: null })), 'power'), undefined)
  })
  describe('of several GPUs', () => {
    const { machine, host } = named('gpus', 'two')
    const { gpusW, gpuW, cpuW } = machine.system!.power!
    const each = (host: Host) => blockOf(panelOf('power', host).blocks, 'table')
    const wattsOf = (host: Host) => cardIn(host).watts
    const cardIn = ({ machine, fleet }: Host) => overview(machine, fleet)
    test('are one part of the graph, and the total is of all of them, in the overview too', () => {
      assert.ok(gpusW! > gpuW! + 70)
      const { rows } = sumsOf(pairOf(host)!, null)
      assert.deepEqual(rows.map(({ chart, cells }) => [chart.title.text, cells[0]]), [['CPU', watts(cpuW!)], ['GPUs', watts(gpusW!)], ['Total', watts(cpuW! + gpusW!)]])
      assert.deepEqual(wattsOf(host), { value: watts(cpuW! + gpusW!), words: `CPU ${watts(cpuW!)} · GPUs ${watts(gpusW!)}` })
      assert.equal(cardOf(host, 'power')!.figure!.value, String(Math.round(cpuW! + gpusW!)))
    })
    test('are told one by one in the panel, by their names', () => {
      assert.equal(kinds(panelOf('power', host)), 'pair:power table heaviest')
      assert.deepEqual([each(host)!.title!.text, each(host)!.rows], ['GPUs', [{ name: 'RTX 4090', value: watts(gpuW!) }, { name: 'RTX 3060', value: watts(74) }]])
      assert.deepEqual(each(named('gpus', 'four').host)!.rows.map(({ name }) => name), [1, 2, 3, 4].map((n) => `${n} · RTX 6000 Ada Generation`))
    })
    test('that alone say it, say that', () => {
      const card = cardOf(named('gpus', 'four').host, 'power')!
      assert.match(card.note.text, /^up to \d+ W · GPUs only$/)
      assert.equal(card.note.why, 'Only the GPUs say what they draw.')
    })
    test('have no total while one of them is not known: it would be less than there is', () => {
      const lost = ready(withSystem(machine, { power: { cpuW, gpuW, gpusW: null } }))
      assert.deepEqual([pairOf(lost), each(lost), cardOf(lost, 'power')!.figure!.value], [undefined, undefined, String(Math.round(cpuW!))])
      const { note } = cardOf(lost, 'power')!
      assert.match(note.text, /CPU only$/)
      assert.equal(note.why, '', 'the CPU is not the only one that says it')
      assert.equal(blockOf(panelOf('power', lost).blocks, 'graph')!.chart.note.why, '')
      const laptop = ready(withSystem(lost.machine, { battery: { present: true, percent: 50, state: 'discharging', source: 'battery', minutesRemaining: 60, watts: -20 } }))
      assert.equal(cardOf(laptop, 'power')!.note.why, en['why.power.laptop'])
      assert.equal(wattsOf(lost)!.words, `CPU ${watts(cpuW!)}`)
    })
    test('of which only one says it, are those of a GPU, as of one with an earlier version, which does not say that there are more', () => {
      for (const { host } of [named('gpus', 'mac-two'), named('gpus', 'gamer'), { host: ready(withSystem(machine, { gpus: undefined, power: { cpuW, gpuW } })) }]) {
        assert.deepEqual([sumsOf(pairOf(host)!, null).rows.map(({ chart }) => chart.title.text), each(host)], [['CPU', 'GPU', 'Total'], undefined])
      }
      const silent = ready(withSystem(machine, { gpus: [{ ...machine.system!.gpus![0]!, watts: 74 }], power: { cpuW, gpuW: null, gpusW: 74 } }))
      assert.deepEqual([sumsOf(pairOf(silent)!, null).rows[1]!.chart.title.text, each(silent)], ['GPU', undefined], 'nor is the one that says it the first')
    })
  })
  describe('of a GPU that sleeps, which nobody asks then', () => {
    /** The same host with the watts of its GPU only from this minute to that, before now. */
    const awake = (from: number, to = 0): Host => {
      const { machine } = both
      const gw = machine.history.gw!.map((value, i) => (machine.history.t[i]! > NOW - from * MIN && machine.history.t[i]! <= NOW - to * MIN ? value : null))
      return ready({ ...machine, history: { ...machine.history, gw } })
    }
    const table = (host: Host): string[] => {
      const { heads, rows } = sumsOf(pairOf(host)!, null)
      return [heads.map(({ text }) => text).join(' '), ...rows.map(({ cells }) => cells.map((cell) => (cell === '–' ? '–' : cell.replace(/[\d.]+ /, ''))).join(' '))]
    }
    test('leave those of the CPU as they are', () => {
      const [whole, late] = [both.host, awake(2)].map((host) => pairOf(host)!)
      assert.deepEqual([late!.halves[0].series, late!.halves[0].range], [whole!.halves[0].series, whole!.halves[0].range])
      assert.equal(late!.halves[1].series.v.filter((watts) => watts !== null).length, 24)
    })
    test('and there is no total of the time in which they are not known', () => {
      assert.deepEqual(table(both.host), ['Now Low Average High 30 min', 'W W W W Wh', 'W W W W Wh', 'W W W W Wh'])
      assert.deepEqual(table(awake(2)), ['Now Low Average High 30 min', 'W W W W Wh', 'W W – W –', 'W – – – –'])
      assert.deepEqual(table(awake(20)), ['Now Low Average High 30 min', 'W W W W Wh', 'W W W W –', 'W – – – –'], 'nor one of 20 minutes under a title of 30')
      assert.match(cardOf(both.host, 'power')!.note.text, /^up to \d+ W$/)
      for (const minutes of [2, 20]) assert.equal(cardOf(awake(minutes), 'power')!.note.text, '')
    })
    test('so that it never says less than one of the two drew on its own', () => {
      const { machine } = both
      const { t } = machine.history
      const peak = ready({ ...machine, history: { ...machine.history, cw: t.map((at) => (at < NOW - 25 * MIN ? 294 : 40)), gw: t.map((at) => (at < NOW - 20 * MIN ? null : 100)) } })
      const { heads, rows } = sumsOf(pairOf(peak)!, null)
      const high = heads.findIndex(({ id }) => id === 'high')
      assert.deepEqual(rows.map(({ cells }) => cells[high]), ['294 W', '100 W', '–'])
    })
    test('and what the CPU drew alone fits in the graph, though it is more than both draw now', () => {
      const { machine } = both
      const { t } = machine.history
      const host = ready({ ...withSystem(machine, { power: { cpuW: 30, gpuW: 12 } }), history: { ...machine.history, cw: t.map((at) => (at < NOW - 10 * MIN ? 230 : 30)), gw: t.map((at) => (at < NOW - 2 * MIN ? null : 12)) } })
      const { halves, whole } = pairOf(host)!
      assert.deepEqual([...halves, whole!].map(({ top }) => top), [300, 300, 300])
      assert.equal(whole!.range!.high, '42 W')
    })
  })
})

describe('a battery', () => {
  /** One whose level goes as `levels` says, by minutes before now, in whole points as it is read. */
  const battery = (levels: ((minute: number) => number) | null, reading: object = {}, period = 30): Host => {
    const { machine } = named('three', 'local')
    const bat = machine.history.t.map((at) => (levels ? Math.round(levels((at - NOW) / MIN)) : null))
    const now = { present: true, percent: bat.at(-1) ?? 60, state: 'discharging', source: 'battery', minutesRemaining: null, ...reading } as BatteryReading
    // Of an earlier version, which says nothing of its watts.
    const { bw: _, ...history } = machine.history
    const host = ready({ ...withSystem(machine, { battery: now }), history: { ...history, bat } })
    return { ...host, fleet: { ...host.fleet, period: period * MIN } }
  }
  const levelOf = (host: Host) => blockOf(cardOf(host, 'battery')!.blocks, 'graph')!.chart
  /** What its graph has, 160 px wide, and how many of its bars are green. */
  const drawnOf = (host: Host): [legend: string, green: number] => {
    const chart = levelOf(host)
    const size = ['bars', 160, host.fleet.period, NOW] as const
    return [legendOf(chart, ...size).map(({ text }) => text).join(' '), divide(chart, ...size).slots.filter((slot) => slot && isIn(chart.charging!, slot.at)).length]
  }
  const PLUGGED = { source: 'ac' }

  test('that is running out has its level, and lighter what it will be until the hour that the system says', () => {
    const host = battery((minute) => 40 - minute / 2, { minutesRemaining: 20 })
    const { note, figure } = cardOf(host, 'battery')!
    assert.deepEqual([figure!.value, note.text, drawnOf(host)], ['40', '20 min left', ['Level Estimated', 0]])
    assert.deepEqual(levelOf(host).next, { level: 40, to: 0, at: NOW + 20 * MIN, charging: false })
    const { spec, divided: { frame, slots } } = divideEstimate(levelOf(host).next!, 100, 'bars', 160, 30 * MIN, NOW)
    assert.deepEqual(spec.charging, [])
    assert.deepEqual([frame.start, frame.end, slots.length], [NOW, NOW + 20 * MIN, 10], 'in bars as wide as those of what has been')
    assert.ok(slots.every((slot, k) => slot!.mean < (slots[k - 1]?.mean ?? 40)))
    assert.equal(rows(panelOf('battery', host))['Pace'], '−30% an hour')
  })
  test('that is charging goes up in green, and so does what is to come, to 100%', () => {
    const host = battery((minute) => 60 + minute / 2, { state: 'charging', ...PLUGGED, minutesRemaining: 80 })
    assert.deepEqual([cardOf(host, 'battery')!.note.text, drawnOf(host)], ['1h 20m to go', ['Charging Estimated', 15]])
    const { spec, divided: { frame, slots } } = divideEstimate(levelOf(host).next!, 100, 'bars', 160, 30 * MIN, NOW)
    assert.deepEqual([levelOf(host).next!.to, spec.charging], [100, [{ from: NOW, to: NOW + 30 * MIN }]])
    assert.equal(frame.end - NOW, 30 * MIN, 'it takes no more room than what has been')
    assert.ok(slots.at(-1)!.mean < 76, 'and then it is not at its end yet')
  })
  test('that is nearly full says that it is only about, because it charges more slowly there, unless a Mac has counted on that', () => {
    const note = (percent: number, platform: string, reading: object = { state: 'charging', ...PLUGGED }) => {
      const { machine } = battery(() => percent, { ...reading, minutesRemaining: 23 })
      return wordsOf(cardOf(ready({ ...machine, host: { ...machine.host, platform } }), 'battery')!.note)
    }
    const why = 'An estimate from how fast it charges now. A battery takes longer near the end, so it can be more.'
    for (const platform of ['win32', 'linux']) assert.deepEqual([note(79, platform), note(80, platform), note(97, platform)], [{ text: '23 min to go', why: '' }, ...Array(2).fill({ text: 'about 23 min to go', why })], platform)
    assert.deepEqual([note(97, 'darwin').text, note(97, 'win32', {}).text], ['23 min to go', '23 min left'])
  })
  test('that is full has no pace, though the system says for a while that it charges', () => {
    const at = (last: number): Host => battery((minute) => Math.min(last, last + 1 + minute / 2), { state: 'charging', ...PLUGGED })
    assert.deepEqual([99, 100].map((last) => rows(panelOf('battery', at(last)))['Pace']), ['+30% an hour', undefined])
    assert.deepEqual([cardOf(at(100), 'battery')!.note.text, levelOf(at(100)).next], ['charging', null])
  })
  test('that is full and plugged in is not charging, however long it has been', () => {
    for (const [state, percent, words] of [['charged', 100, 'charged'], ['not-charging', 80, 'plugged in'], ['charging', 80, 'charging']] as const) {
      const host = battery(() => percent, { state, ...PLUGGED })
      assert.deepEqual([cardOf(host, 'battery')!.note.text, drawnOf(host), levelOf(host).next], [words, ['Level', 0], null], state)
    }
  })
  describe('of which the system does not say how long is left', () => {
    test('goes on as it is going, and it is said to be an estimate', () => {
      const why = 'An estimate from how fast it has been going: the system does not say.'
      const charging = battery((minute) => 60 + (minute * 2) / 3, { state: 'charging', ...PLUGGED })
      assert.deepEqual(wordsOf(cardOf(charging, 'battery')!.note), { text: 'about 1h 0m to go', why })
      assert.deepEqual(drawnOf(charging), ['Charging Estimated', 15])
      const { level, to, at, charging: green } = levelOf(charging).next!
      assert.deepEqual([level, to, Math.round((at - NOW) / MIN), green], [60, 100, 60, true])
      assert.equal(rows(panelOf('battery', charging))['Pace'], '+40% an hour')
      for (const minutesRemaining of [null, 0]) {
        const emptying = battery((minute) => 40 - minute / 2, { minutesRemaining })
        assert.deepEqual(wordsOf(cardOf(emptying, 'battery')!.note), { text: 'about 1h 20m left', why })
        assert.equal(levelOf(emptying).next!.to, 0)
      }
    })
    test('from when it last turned round, and not of all the time there is', () => {
      // Up to 80%, down to 77% while the charger is out for some minutes, and then up a point a minute.
      const host = battery((minute) => (minute < -20 ? 100 + minute : minute < -12 ? 80 - ((minute + 20) * 3) / 8 : 89 + minute), { state: 'charging', ...PLUGGED })
      const { note, figure } = cardOf(host, 'battery')!
      assert.deepEqual([figure!.value, note.text], ['89', 'about 11 min to go'])
      const { level, to, at } = levelOf(host).next!
      assert.deepEqual([level, to, Math.round((at - NOW) / MIN)], [89, 100, 11])
      assert.deepEqual(drawnOf(host), ['Level Charging Estimated', 11], 'green while it went up, both times')
      assert.equal(rows(panelOf('battery', host))['Pace'], '+60% an hour')
    })
    test('but the system knows better when it does', () => {
      const host = battery((minute) => 60 + (minute * 2) / 3, { state: 'charging', ...PLUGGED, minutesRemaining: 95 })
      assert.deepEqual(wordsOf(cardOf(host, 'battery')!.note), { text: '1h 35m to go', why: '' })
    })
    test('and has nothing after now while it is not clear', () => {
      const charging = { state: 'charging', ...PLUGGED }
      const [soon, held, full, other] = [
        battery((minute) => (minute < -4 ? 50 : 54 + minute), charging),
        battery((minute) => Math.min(80, 90 + minute), charging),
        battery((minute) => 100 + minute / 2, charging),
        battery((minute) => 40 + minute / 2, {})
      ]
      const said = (host: Host): unknown[] => [cardOf(host, 'battery')!.note.text, levelOf(host).next, rows(panelOf('battery', host))['Pace']]
      assert.deepEqual(said(soon), ['charging', null, undefined], 'it was plugged in a moment ago')
      assert.deepEqual(said(held), ['charging', null, undefined], 'it does not go on')
      assert.deepEqual(said(full).slice(0, 2), ['charging', null], 'there is nothing left to go')
      assert.deepEqual(said(other), ['on battery', null, undefined], 'the system says that it goes the other way')
      assert.equal(levelOf(battery(() => 80, { state: 'not-charging', ...PLUGGED, minutesRemaining: 30 })).next, null, 'nor when it is not going anywhere')
    })
  })
  test('with no history yet has what is to come, and nothing green', () => {
    const host = battery(null, { percent: 60, minutesRemaining: 90 })
    assert.deepEqual([cardOf(host, 'battery')!.figure!.value, drawnOf(host)], ['60', ['Estimated', 0]])
  })
  test('that was charging for a while in the middle is green only then', () => {
    const middle = (minute: number): number => (minute < -20 ? 30 - (minute + 30) : minute < -10 ? 20 + (minute + 20) * 1.5 : 35 - (minute + 10))
    const host = battery(middle)
    const [span, ...others] = levelOf(host).charging!
    assert.deepEqual([others.length, Math.round((span!.from - NOW) / MIN), Math.round((span!.to - NOW) / MIN)], [0, -20, -10])
    assert.deepEqual(drawnOf(host), ['Level Charging Estimated', 5])
    assert.deepEqual(drawnOf({ ...host, fleet: { ...host.fleet, period: 5 * MIN } }), ['Level Estimated', 0], 'and it is not said of a time when it was not')
  })
  test('is low, and red, only when nothing feeds it', () => {
    const red = (reading: object): unknown[] => {
      const host = battery(() => 12, reading)
      return [cardOf(host, 'battery')!.figure!.red, levelOf(host).alarm]
    }
    assert.deepEqual([red({}), red({ state: 'charging', ...PLUGGED })], [[true, true], [false, false]])
  })

  describe('says the watts', () => {
    const wear = { capacity: { now: 46.2, new: 57, unit: 'Wh' as const }, cycles: [193] }
    /** One with these watts, by minutes before now, and now the last of them. */
    const flowing = (flow: (minute: number) => number | null, reading: object = {}, levels: (minute: number) => number = () => 47): Host => {
      const host = battery(levels, reading)
      const bw = host.machine.history.t.map((at) => flow((at - NOW) / MIN))
      const system = { ...host.machine.system!, battery: { ...host.machine.system!.battery!, ...(bw.at(-1) !== null && { watts: bw.at(-1)! }), ...reading } }
      return ready({ ...host.machine, system, history: { ...host.machine.history, bw } })
    }
    const flowIn = (host: Host) => panelOf('battery', host).blocks.flatMap((block) => (block.kind === 'graph' && block.chart.id === 'flow' ? [block.chart] : []))[0]
    /** On its card, and of the graph in its panel. */
    const told = (host: Host): unknown[] => {
      const { note, more } = cardOf(host, 'battery')!
      const chart = flowIn(host)
      return [note.text, more?.[0] ?? null, chart ? `${chart.note.text}, ${chart.figure?.value} ${chart.figure?.unit}` : null]
    }
    const CHARGING = { state: 'charging', ...PLUGGED }

    test('that go into it while it charges, and are not what the laptop uses', () => {
      const host = flowing(() => 42, { ...CHARGING, minutesRemaining: 31 })
      assert.deepEqual(told(host), ['31 min to go', '+42 W', 'into the battery, +42 W'])
      assert.match(flowIn(host)!.note.why, /What the laptop itself uses comes from the charger, and nothing says how much that is\.$/)
    })
    test('that the whole laptop uses, only on battery', () => {
      const host = flowing(() => -14.2, { minutesRemaining: 130 })
      assert.deepEqual(told(host), ['2h 10m left', '14 W', 'the whole laptop, 14 W'])
      const said = (reading: object): unknown => told(flowing(() => -14.2, { minutesRemaining: 130, ...reading }))[2]
      for (const source of ['ac', 'ups', null]) assert.equal(said({ source }), 'out of the battery, −14 W', String(source))
    })
    test('that go out of it while it is plugged in, and that it is', () => {
      const host = flowing(() => -8, { ...PLUGGED, minutesRemaining: 268 })
      assert.deepEqual(told(host), ['4h 28m left · plugged in', '−8.0 W', 'out of the battery, −8.0 W'])
      const { note, battery: cell } = cardOf(host, 'battery')!
      assert.deepEqual([note.why, flowIn(host)!.note.why, cell!.plugged], [en['why.pluggedInUse'], en['why.pluggedInUse'], true])
      assert.deepEqual(told(flowing(() => -8, PLUGGED)).slice(0, 2), ['plugged in', '−8.0 W'], 'and when nobody knows how long is left')
    })
    test('that are none when it is full, whether any went in before or not', () => {
      const full = { state: 'charged', ...PLUGGED, percent: 100 }
      for (const before of [40, 0]) assert.deepEqual(told(flowing((minute) => (minute < -10 ? before : 0), full)), ['charged', null, 'in or out, 0 W'], String(before))
      const scaleOf = (now: number) => flowIn(flowing((minute) => (minute < -1 ? 0 : now), full))!.marks.map(({ text }) => text)
      for (const now of [0, 3]) assert.deepEqual(scaleOf(now), ['10 W', '0', '10 W'], 'the first watts move nothing')
      // What nobody read is no zero, neither before nor now.
      const late = flowIn(flowing((minute) => (minute < -15 ? null : 0), full))!
      assert.deepEqual(divide(late, 'bars', 160, 30 * MIN, NOW).slots.map((slot) => slot?.mean ?? null), [...Array(7).fill(null), ...Array(8).fill(0)])
      assert.deepEqual(late.extremes.map(({ name, value }) => [name, value]), [['Average', '0 W']])
      assert.equal(flowIn(flowing((minute) => (minute > -1 ? null : 0), full))!.figure, null)
      assert.equal(flowIn(flowing(() => null, full)), undefined)
    })
    test('and nothing of them where they are not told, as with an earlier version', () => {
      const host = battery((minute) => 60 + minute / 2, { ...CHARGING, minutesRemaining: 80 })
      assert.deepEqual([told(host), kinds(panelOf('battery', host))], [['1h 20m to go', null, null], 'graph:bat heaviest table'])
      const lost = flowing((minute) => (minute > -1 ? null : -14), { minutesRemaining: 130 })
      assert.deepEqual([told(lost).slice(0, 2), flowIn(lost)!.figure], [['2h 10m left', null], null], 'not those of a moment ago')
    })
    test('up and down on the same scale, with the most that went each way, and an average only of one way', () => {
      const host = flowing((minute) => (minute < -20 ? -14 : 42))
      const { top, marks, extremes, bothWays } = flowIn(host)!
      assert.deepEqual([top, bothWays, marks], [50, true, [{ at: 100, text: '50 W' }, { at: 50, text: '0' }, { at: 0, text: '50 W' }]])
      const named = extremes.map(({ name, value }) => `${name.replace(/, .*/, '')} ${value}`)
      assert.deepEqual(named, ['Most in +42 W', 'Most out −14 W'])
      const out = flowIn(flowing((minute) => (minute < -20 ? -30 : -12)))!
      assert.deepEqual([out.top, out.extremes.map(({ name, value }) => `${name.replace(/, .*/, '')} ${value}`)], [30, ['Most out −30 W', 'Average −18 W']])
    })
    test('read off the graph with their sign, whichever way they went', () => {
      const chart = flowIn(flowing((minute) => (minute < -20 ? -14 : minute < -10 ? 0 : 42)))!
      const divided = divide(chart, 'bars', 160, 30 * MIN, NOW)
      assert.deepEqual([1, 7, 13].map((k) => { const { figure } = readOff(chart, readAt(divided, 'bars', k)); return `${figure.value} ${figure.unit}` }), ['−14 W', '0 W', '+42 W'])
      const uneven = flowIn(flowing((minute) => (minute % 1 ? -20 : -8)))!
      assert.match(readOff(uneven, readAt(divide(uneven, 'bars', 160, 30 * MIN, NOW), 'bars', 7)).note.text, /^\d\d:\d\d-\d\d:\d\d$/, 'the highest of what goes out is the least of it')
    })
    test('and its level is green when something went in, from the first moment', () => {
      // Plugged in 12 minutes ago, and its level went up only 4 later.
      const levels = (minute: number): number => (minute < -8 ? 50 : 50 + (minute + 8))
      const [span, ...others] = levelOf(flowing((minute) => (minute < -12 ? -14 : 42), CHARGING, levels)).charging!
      assert.deepEqual([others.length, Math.round((span!.from - NOW) / MIN), span!.to], [0, -12, Number.POSITIVE_INFINITY])
      const held = levelOf(flowing((minute) => (minute < -12 ? 42 : 0), { state: 'not-charging', ...PLUGGED }, () => 80)).charging!
      assert.deepEqual(held.map(({ from, to }) => [from, to].map((at) => Math.round((at - NOW) / MIN))), [[-30, -12]], 'at 80% it takes no more')
      const partly = levelOf(flowing((minute) => (minute < -10 ? null : 42), CHARGING, (minute) => 60 + minute)).charging!
      assert.deepEqual([partly.length, Math.round((partly[0]!.from - NOW) / MIN)], [1, -30], 'before they were told, by its level')
    })
    test('and those of the chips say that they are not the whole laptop', () => {
      const why = (host: Host): string => cardOf(host, 'power')!.note.why
      assert.match(why(named('three', 'local').host), /What the whole laptop uses, its screen too, is told by its battery, only while it is not plugged in\./)
      assert.match(why(named('linux', 'local').host), /The chips' own figures, not what the plug gives\./)
    })

    describe('and how worn it is', () => {
      const healthIn = (over: object) => blockOf(panelOf('battery', flowing(() => -14, { wear: { ...wear, ...over } })).blocks, 'fill')
      test('by what it holds and what it held, with how many times it has been charged', () => {
        const { title, note, figure, full, left, right, even } = healthIn({})!
        assert.deepEqual([title!.text, note!.text, figure, Math.round(full), left, right, even], ['Health', '193 cycles', { value: '81', unit: '%' }, 81, '46.2 Wh now', '57.0 Wh new', true])
        assert.equal(healthIn({ cycles: undefined })!.note, undefined)
        assert.deepEqual([healthIn({ cycles: [1] })!.note!.text, healthIn({ cycles: [193, 45] })!.note!.text, healthIn({ cycles: [1_204] })!.note!.text], ['1 cycle', '193 + 45 cycles', '1,204 cycles'])
      })
      test('and no more than whole, nor a warning, in any case', () => {
        const fresh = healthIn({ capacity: { now: 58.6, new: 57, unit: 'Wh' } })!
        assert.deepEqual([fresh.figure!.value, fresh.full, fresh.left], ['100', 100, '58.6 Wh now'])
        const worn = healthIn({ capacity: { now: 12, new: 57, unit: 'Wh' } })!
        assert.deepEqual([worn.figure!.value, worn.figure!.red], ['21', undefined])
      })
      test('in the unit it says, and with only the count where it says no more', () => {
        assert.deepEqual([healthIn({ capacity: { now: 4_100, new: 5_000, unit: 'mAh' } })!.left], ['4,100 mAh now'])
        const only = panelOf('battery', flowing(() => -14, { wear: { cycles: [193, 45] } }))
        assert.deepEqual([blockOf(only.blocks, 'fill'), rows(only)['Cycles']], [undefined, '193 + 45'])
        assert.equal('Cycles' in rows(panelOf('battery', flowing(() => -14, { wear }))), false)
      })
      test('after its level and its watts, and before the processes', () => {
        assert.equal(kinds(panelOf('battery', flowing(() => -14, { wear }))), 'graph:bat graph:flow fill heaviest')
        assert.equal(kinds(panelOf('battery', named('batteries', 'untold').host)), 'graph:bat graph:flow heaviest table')
      })
    })
  })

  describe('was charging while its level went up', () => {
    const at = (levels: readonly (number | null)[], minutes = 1) => ({ t: levels.map((_, i) => NOW - (levels.length - 1 - i) * minutes * MIN), v: levels })
    const spans = (levels: readonly (number | null)[], still = false, minutes = 1): number[][] => climbsOf(at(levels, minutes), still).map(({ from, to }) => [from, to].map((at) => Math.round(((at - NOW) / MIN) * 100) / 100))
    test('from one point to the next, and not while it stays at one', () => {
      assert.deepEqual(spans([50, 50, 51, 51, 52, 52]), [[-5, -1]])
      assert.deepEqual(spans(Array(12).fill(50).concat(51, 52)), [[-6, 0]], 'it was plugged in at some time since, and it is not known when')
      assert.deepEqual([spans(Array(20).fill(80)), spans([50, 49, 48]), spans([])], [[], [], []])
    })
    test('up to now if the system says that it still is and it has not stopped', () => {
      assert.deepEqual(spans([50, 51, 51, 51], true), [[-3, Infinity]])
      assert.deepEqual(spans([50, 51, 52, 52]), [[-3, -1]])
      assert.deepEqual(spans([50, 51, 52, ...Array(29).fill(52)], true), [[-31, Infinity]], 'however slowly')
      assert.deepEqual(spans([50, 51, 52, 51, 50], true), [[-4, -2]], 'it went down since, and it has not gone up yet')
    })
    test('without a break, when each point takes longer than usual', () => {
      const slowly = Array.from({ length: 31 }, (_, i) => 50 + Math.floor(i / 10))
      assert.deepEqual([spans(slowly, true), spans(slowly)], [[[-25, Infinity]], [[-25, 0]]])
      assert.deepEqual(spans([50, 51, 52, ...Array(12).fill(52), 53, 54]), [[-16, 0]], 'nor when one of them does')
      assert.deepEqual(spans([50, 51, 52, ...Array(20).fill(52), 53, 54]), [[-24, -22], [-6, 0]], 'but one that was held at a level was not charging')
    })
    test('without a break too at 3% an hour or less, and not at less than 1%', () => {
      /** Four points, one every `each` minutes, and as many after the last one. */
      const up = (each: number): number[] => Array.from({ length: 5 * each }, (_, i) => 50 + Math.floor(i / each))
      for (const each of [20, 30, 60]) {
        const first = -4 * each + 1
        assert.deepEqual([spans(up(each), true), spans(up(each))], [[[first - 5, Infinity]], [[first - 5, 1 - each]]], `${each} minutes`)
      }
      assert.equal(spans(up(61)).length, 4)
      assert.deepEqual(spans([50, ...Array(25).fill(51), 52], true), [[-26, Infinity]], 'nor with only two of them')
      assert.equal(spans([...up(20), ...Array(100).fill(54), ...up(20).map((level) => level + 5)]).length, 2, 'but for the time it was held')
    })
    test('and not when a single point comes and goes while it empties', () => {
      assert.deepEqual(spans([72, 71, 70, 71, 70, 69]), [])
      assert.deepEqual(spans([72, 71, 70, 71, 71]), [], 'nor before it has gone')
      assert.deepEqual(spans([72, 71, 70, 71, 71], true), [[-2, Infinity]], 'unless the system says that it is charging')
    })
    test('but not through a silence', () => assert.deepEqual(spans([40, 80], false, 60), []))
  })
})

describe('what a program is for', () => {
  test('is known by its name as each system gives it, whatever its version', () => {
    const of = (names: string): string => names.split(', ').map(kindOfProgram).join(' ')
    assert.equal(of('chrome, Google Chrome, Google Chrome Helper (Renderer), firefox-esr, msedge'), Array(5).fill('browser').join(' '))
    assert.equal(of('python3.12, node, node22, ruby3.2, java'), Array(5).fill('runtime').join(' '))
    assert.equal(of('gcc-13, rustc, postgres, dockerd, bash, MsMpEng, vmmemWSL, explorer, WindowServer, svchost'), 'compiler compiler database container terminal security machine files desktop service')
  })
  test('of every kind, as Windows, a Mac and Linux name what people run the most', () => {
    const all: Partial<Record<Kind, string>> = {
      assistant: 'claude, Claude, Claude Helper (Renderer), codex, ChatGPT, Copilot, copilotapp, copilotapphost, gemini, cursor-agent, opencode, aider, ollama, ollama app, LM Studio, LM Studio Helper',
      editor: 'Orca, Orca Helper (GPU), orca-ide, orca-agents, orca-terminal-host, orca-provider-exec, Notepad, Code - Insiders, rust-analyzer',
      cloud: 'OneDrive, OneDrive.Sync.Service, FileCoAuth, Dropbox, Google Drive, GoogleDriveFS, iCloudDrive, cloudd, nextcloud, syncthing',
      vpn: 'tailscaled, tailscale-ipn, Tailscale, wireguard, openvpn, zerotier-one, zerotier-one_x64, NordVPN, nordvpn-service',
      browser: 'msedgewebview2',
      service: 'StartMenuExperienceHost, ShellExperienceHost, LogonUI, LockApp, audiodg, RtkAudUService64, TextInputHost, TabTip, coreaudiod, pipewire, init, login, SessionLeader, (sd-pam)',
      security: 'SecurityHealthSystray, MsSense, CSFalconService, SentinelAgent, SophosUI, ZSATray, ekrn, wdavdaemon',
      server: 'ssh, ssh-agent, sshd',
      terminal: 'btop, htop'
    }
    for (const [kind, names] of Object.entries(all)) for (const name of names.split(', ')) assert.equal(kindOfProgram(name), kind, name)
  })
  test('whatever WSL says in brackets', () => {
    for (const name of ['init-systemd(Ub', 'init(Ubuntu)', 'Relay(3133)', 'Relay(787491)']) assert.equal(kindOfProgram(name), 'service', name)
    for (const name of ['relay', 'init-systemd', 'python(3)', '()']) assert.equal(kindOfProgram(name), 'program', name)
  })
  test('and each name is of one kind only, whole and cut', () => {
    const kinds = new Map<string, string>()
    for (const [kind, names] of Object.entries(NAMES)) for (const name of names.split(', ')) {
      assert.equal(kinds.get(name), undefined, name)
      assert.equal(name, name.trim().toLowerCase(), 'as it is looked for')
      kinds.set(name, kind)
    }
    for (const [name, kind] of kinds) for (const most of [15, 16]) {
      const cut = name.slice(0, most).trim()
      for (const [other, its] of kinds) if (other.slice(0, most).trim() === cut) assert.equal(its, kind, `${name} and ${other}`)
    }
  })
  test('and when it comes cut, at 16 letters on a Mac and at 15 on Linux', () => {
    const cut: Partial<Record<Kind, string>> = {
      browser: 'Google Chrome He, Microsoft Edge H, Brave Browser He, com.apple.WebKit',
      editor: 'Code Helper (Ren, Code Helper (Plu, Visual Studio Co, Android Studio H, Orca Helper (Ren, orca-terminal-h, orca-provider-e',
      assistant: 'Claude Helper (R, ChatGPT Helper (, copilot-languag',
      container: 'com.docker.backe, Docker Desktop H, kube-controller',
      chat: 'Slack Helper (GP, Microsoft Teams',
      mail: 'Microsoft Outloo',
      security: 'com.crowdstrike.',
      machine: 'com.apple.Virtua, qemu-system-aar',
      cloud: 'OneDrive Helper, Google Drive Hel, Dropbox Helper (',
      vpn: 'io.tailscale.ipn',
      service: 'systemd-resolve, systemd-journal, at-spi-bus-laun, unattended-upgr',
      terminal: 'gnome-terminal-'
    }
    for (const [kind, names] of Object.entries(cut)) for (const name of names.split(', ')) assert.equal(kindOfProgram(name), kind, name)
    for (const name of ['Google Chro', 'com.docker.vmnet', 'systemd-coredum', 'orca-provider-', 'claude-code-rou', 'Preview Helper (', 'My Own Program H']) assert.equal(kindOfProgram(name), 'program', name)
  })
  test('is not guessed from a name that is only like another', () => {
    for (const name of ['node_exporter', 'ldapd', 'makemkv', 'obsidian', 'operator', 'codesign', 'systemsettings-extra', 'worker-5', 'zoomies', 'searchd', 'toString', '', '3', 'orcas', 'claudette', 'onedriver', 'topgrade', 'ssh-askpass', 'cloud', 'vpn', 'Relay']) assert.equal(kindOfProgram(name), 'program', name)
  })
  test('nor from a word that anybody would call a program of their own', () => {
    for (const name of ['go', 'top', 'find', 'screen', 'Go', 'top2']) assert.equal(kindOfProgram(name), 'program', name)
  })
})

describe('processes', () => {
  const machine = named('three', 'linux-amd').machine
  const answer = (over: Partial<ProcessList> = {}, columns: Partial<ProcessList['columns']> = {}): ProcessList => ({
    machineId: machine.id, state: 'ok', reason: null, scope: 'full', takenAt: NOW, ageMs: 0, cpuWindowMs: 2_000, memAgeMs: 0, energyWindowMs: null, total: 4,
    columns: { pid: [10, 11, 12, 13], ppid: [1, 10, 1, 1], name: ['node', 'node', 'postgres', 'bash'], user: ['dev', 'dev', 'pg', null], cpu: [320, 64, 32, null], mem: [2 * GIB, GIB, 4 * GIB, 1e6], energy: [null, null, null, null], start: [1, 2, 3, null], ...columns },
    ...over
  })
  const of = (list: ProcessList | null, scale: Scale = 'machine'): Processes => processesOf(machine, list, scale)

  test('their CPU is a share of the whole processor, or of one core', () => {
    assert.deepEqual(of(answer()).rows.map(({ cpu }) => cpu), [10, 2, 1, null])
    assert.deepEqual(of(answer(), 'core').rows.map(({ cpu }) => cpu), [320, 64, 32, null])
    const unknown = { ...machine, host: { ...machine.host, cores: null }, cpu: { ...machine.cpu, perCore: null } }
    assert.equal(processesOf(unknown, answer(), 'machine').scale, 'core', 'there is nothing to divide by')
  })
  test('those of one name are added up', () => {
    assert.deepEqual(heaviest(of(answer()), 'cpu', 2).map(({ name, count, cpu }) => [name, count, cpu]), [['node', 2, 12], ['postgres', 1, 1]])
    assert.deepEqual(heaviest(of(answer()), 'memory', 1).map(({ name }) => name), ['postgres'])
  })
  test('what is known of none of one name is not known, and goes after a real nothing', () => {
    const list = answer({}, { cpu: [320, null, null, 0], mem: [null, GIB, null, 0] })
    assert.deepEqual(heaviest(of(list), 'cpu', 4).map(({ name, cpu }) => [name, cpu]), [['node', 10], ['bash', 0], ['postgres', null]])
    assert.deepEqual(heaviest(of(list), 'memory', 4).map(({ name, memory }) => [name, memory]), [['node', GIB], ['bash', 0], ['postgres', null]])
  })
  test('they are found by name or PID, and sorted either way with the unknown last', () => {
    const list = (over: object): number[] => listed(of(answer()), { query: '', sort: 'cpu', flipped: false, limit: 10, order: null, ...over }).rows.map(({ pid }) => pid)
    assert.deepEqual(list({}), [10, 11, 12, 13])
    assert.deepEqual(list({ flipped: true }), [12, 11, 10, 13])
    assert.deepEqual(list({ sort: 'name' }), [13, 10, 11, 12])
    assert.deepEqual(list({ sort: 'user' }), [10, 11, 12, 13])
    assert.deepEqual(list({ query: ' NODE ' }), [10, 11])
    assert.deepEqual(list({ query: '12' }), [12])
    assert.deepEqual(list({ limit: 2 }), [10, 11])
    assert.deepEqual(list({ order: [13, 12] }), [13, 12, 10, 11], 'an order that is kept, and the new ones after it')
  })
  test('a process that comes twice is one row', () => {
    assert.equal(of(answer({}, { pid: [10, 10, 12, 13] })).rows.length, 3)
  })
  test('when only the busiest come, it is said, and how old they are', () => {
    assert.equal(aboutList(of(answer()), NOW), '4 processes')
    assert.equal(aboutList(of(answer({ scope: 'top', total: 412, takenAt: NOW - 3 * MIN }), 'core'), NOW), 'The 4 busiest of 412 · listed 3 min ago · 100% is one core')
    assert.equal(of(answer({ truncated: true })).complete, false)
  })
  test('why there are none', () => {
    const reasons = ['basic', 'outdated', 'no-reader', 'publishing-off', 'failed', 'not-mac'] as const
    const none = reasons.map((reason) => of(answer({ state: 'unavailable', reason })).none!)
    assert.equal(new Set(none.map(({ text }) => text)).size, reasons.length)
    assert.ok(none.every(({ text, why }) => text.split(' ').length <= 4 && why.endsWith('.')), 'in a word or two, and in full')
    assert.deepEqual([of(null).coming, of(answer({ state: 'waiting' })).coming, of(answer({ state: 'unavailable', reason: 'failed' })).coming, of(answer()).coming], ['new', 'new', null, null])
    assert.deepEqual(processesOf({ ...machine, processes: { state: 'unavailable', reason: 'basic', takenAt: null } }, null, 'machine').none, { text: 'No plugin there', why: 'The plugin does not run on this host, so its processes cannot be listed.' }, 'known before asking')
    assert.deepEqual(processesOf(machine, { state: 'error', error: 'timeout', machineId: 'x' }, 'machine').none, { text: 'Not read now', why: 'Orca did not give the list: timeout' })
  })
  test('a Mac says what each weighs on the energy', () => {
    const { host } = named('one', 'local')
    assert.equal(host.processes.hasEnergy, true)
    assert.equal(blockOf(panelOf('battery', host).blocks, 'heaviest')!.by, 'energy')
  })
})

describe('the cores over time', () => {
  const machine = (loads: number[], at: number, over: object = {}): MachineView => ({ ...sample({ id: 'a', name: 'a', platform: 'linux', cores: 2, memory: [8, { at: [[0, 1], [30, 1]] }], cpu: { at: [[0, 1], [30, 1]] } }, NOW), cpu: { percent: 1, source: 'beacon', perCore: loads, groups: null }, history: { t: [at], cpu: [1], mem: [1] }, ...over })
  test('averages for each stretch, whatever its length, and nothing before it was recorded', () => {
    const cores = coreHistory()
    for (let i = 24; i > 0; i -= 1) cores.record([machine([i > 12 ? 100 : 0, 50], NOW - i * 5 * SEC + SEC)])
    const kept = cores.of('a')!
    const columns = kept.columns(frameOf(30 * MIN, 60, NOW))
    assert.deepEqual(columns.slice(-5), [null, [100, 50], [100, 50], [0, 50], [0, 50]])
  })
  test('a stretch that is over is given again as it is, so that it is not drawn again', () => {
    const cores = coreHistory()
    for (let i = 24; i > 0; i -= 1) cores.record([machine([i, i], NOW - i * 5 * SEC + SEC)])
    const frame = frameOf(30 * MIN, 60, NOW)
    const before = cores.of('a')!.columns(frame)
    cores.record([machine([99, 99], NOW - SEC)])
    const after = cores.of('a')!.columns(frame)
    assert.equal(before.at(-2), after.at(-2))
    assert.notEqual(before.at(-1), after.at(-1))
  })
  test('each core is a series of its own, with a hole where it was not read', () => {
    const cores = coreHistory()
    for (const [ago, loads] of [[60, [10, 90]], [55, [20, 80]], [0, [30, 70]]] as const) cores.record([machine([...loads], NOW - ago * SEC)])
    const [first, second] = cores.of('a')!.each()
    assert.deepEqual([first!.v.slice(0, 2), second!.v.slice(0, 2)], [[10, 90], [20, 80]].map((_, i) => (i ? [90, 80] : [10, 20])))
    assert.deepEqual([first!.v.at(-1), second!.v.at(-1), first!.t], [30, 70, second!.t])
    assert.ok(first!.t.every((t) => t > NOW - 70 * SEC && t <= NOW))
  })
  test('a reading counts once, one sent without its cores does not, and a host that leaves is forgotten', () => {
    const cores = coreHistory()
    cores.record([machine([10, 10], NOW - 2 * SEC)])
    cores.record([machine([90, 90], NOW - 2 * SEC)])
    cores.record([machine([90, 90], NOW - SEC, { lean: true })])
    assert.deepEqual(cores.of('a')!.columns(frameOf(5 * MIN, 60, NOW)).at(-1), [10, 10])
    cores.record([])
    assert.equal(cores.of('a'), null)
  })
  test('how high one got in a stretch is said, unless it is what it says already', () => {
    const got = (value: number | null, peak: number | null): string | null => highOf({ value, peak, when: '', at: NOW }, percent)
    assert.deepEqual([got(25, 80), got(79.8, 80), got(null, 80), got(25, null)], ['80%', null, null, null])
  })
  test('any number of cores fits in the width, and in the height of the map', () => {
    for (const count of [1, 4, 16, 64, 128, 256]) {
      const slots = coreSlots([{ start: 0, count }], 320)
      assert.ok(slots.every(({ width }) => width > 0) && slots.at(-1)!.x + slots.at(-1)!.width <= 320, String(count))
      assert.ok(mapRow(count) * count <= 256 && mapRow(count) >= 1, String(count))
    }
    const [performance, efficiency] = [coreSlots([{ start: 4, count: 10 }, { start: 0, count: 4 }], 320)[0]!, coreSlots([{ start: 4, count: 10 }, { start: 0, count: 4 }], 320)[10]!]
    assert.deepEqual([performance.core, efficiency.core], [4, 0])
  })
  test('each has its number under it, or one in so many when they do not all fit', () => {
    const labels = (count: number, width: number): number[] => coreLabels([{ start: 0, count }], width).map(({ core }) => core + 1)
    assert.deepEqual([labels(8, 340).length, labels(16, 340).length, labels(32, 340), labels(128, 340)], [8, 16, Array.from({ length: 16 }, (_, i) => 1 + 2 * i), Array.from({ length: 8 }, (_, i) => 1 + 16 * i)])
    // Those of an Apple chip begin again with each kind.
    assert.deepEqual(coreLabels([{ start: 4, count: 10 }, { start: 0, count: 4 }], 180).map(({ core }) => core + 1), [5, 7, 9, 11, 13, 1, 3])
    for (const [count, width] of [[4, 90], [56, 200], [128, 200], [256, 340]] as const) {
      const at = coreLabels([{ start: 0, count }], width).map(({ x }) => x)
      assert.ok(at.slice(1).every((x, i) => x - at[i]! >= 5 + 7 * String(count).length), `${count} in ${width}: ${at}`)
    }
    assert.deepEqual([coreLabels([{ start: 0, count: 1 }], 300), coreLabels([{ start: 0, count: 8 }], 0)], [[], []])
  })
  test('with no room for them there are none, and no number is looked for that would fit', () => {
    const apple = [{ start: 4, count: 10 }, { start: 0, count: 4 }]
    const widths = [0, 1, 5, 9, 10]
    // It may never end: then this stops it, which no timer of the test could.
    for (const width of widths) assert.deepEqual(runInNewContext('labels()', { labels: () => coreLabels(apple, width).length }, { timeout: 20_000 }), 0, String(width))
    for (const width of widths) assert.ok(coreSlots(apple, width).every((bar) => bar.width === 0), String(width))
    assert.ok(coreLabels(apple, 24).length > 0)
  })
  test('they are drawn in few shapes', () => {
    const loads = Array.from({ length: 128 }, (_, i) => (i * 37) % 101)
    assert.equal(coreBars(loads, [{ start: 0, count: 128 }], { width: 320, height: 42 }, { style: 'bars', heat: false }, null).length, 2)
    assert.ok(mapColumn(loads, 5, 2, { style: 'bars', heat: true }).length <= 13)
  })
})
