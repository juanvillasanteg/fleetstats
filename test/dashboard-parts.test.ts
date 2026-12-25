// The page of a host and the panels of its components in the panel (dashboard/src/model): what
// each says and draws, and what it does when something is missing, old or not allowed. Every value
// is invented.
import { assert, describe, test } from 'orca/testing'
import { coreBars, coreSlots, mapColumn, mapRow } from '../dashboard/src/charts/cores.ts'
import { frameOf } from '../dashboard/src/charts/slots.ts'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { host as sample, KINDS, processesFor, SCENES, THRESHOLDS, young } from '../dashboard/dev/samples.ts'
import type { Fleet } from '../dashboard/src/model/fleet.ts'
import { coveredOf, forecastOf, timeAt, totalOf } from '../dashboard/src/model/history.ts'
import { cardOf as overview, type Part } from '../dashboard/src/model/host.ts'
import { CARDS, layoutOf } from '../dashboard/src/model/layout.ts'
import { aboutHost, cardsOf, factsOf, hostOf, panelOf, partsOf, type PageCard } from '../dashboard/src/model/page.ts'
import { aboutList, heaviest, listed, processesOf, type Processes, type Scale } from '../dashboard/src/model/processes.ts'
import { roundUp, type Host, type PanelBlock, type PanelView } from '../dashboard/src/model/view.ts'
import { en } from '../dashboard/src/text/en.ts'
import { CoreRing } from '../src/core-history.ts'
import type { MachineView, ProcessList } from '../src/model.ts'

const SEC = 1_000
const MIN = 60 * SEC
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
const kinds = (view: PanelView): string => view.blocks.map((block) => (block.kind === 'graph' ? `graph:${block.chart.id}` : block.kind)).join(' ')
const rows = (view: PanelView): Record<string, string> => Object.fromEntries(view.blocks.flatMap((block) => (block.kind === 'table' ? block.rows.map(({ name, value }) => [name, value]) : [])))
const blockOf = <K extends PanelBlock['kind']>(blocks: readonly PanelBlock[], kind: K): Extract<PanelBlock, { kind: K }> | undefined => blocks.find((block) => block.kind === kind) as never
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
          const views = [cardsOf(host), ...partsOf(host).map(({ part }) => panelOf(part, host)), aboutHost(machine), factsOf(machine, 'x')]
          const text = JSON.stringify(views, (key, value) => (key === 'series' || key === 'processes' ? null : value === undefined && key !== 'red' ? 'UNDEFINED' : Number.isNaN(value) ? 'NAN' : value))
          assert.equal(/UNDEFINED|NAN|undefined|Infinity|\{\w+\}/.exec(text)?.[0] ?? '', '', `${scene} ${machine.name}: ${text.slice(0, 400)}`)
        }
      }
    }
  })

  test('one that does not answer has no cards, and its panels say so', () => {
    const { host } = named('sparse', 'lab')
    assert.deepEqual([cardsOf(host), partsOf(host)], [[], []])
    assert.deepEqual(panelOf('cpu', host), { say: 'It cannot be read just now.', blocks: [] })
  })
})

describe('the cards of a page', () => {
  test('two halves go side by side, and one left alone takes the row', () => {
    const places = (parts: Part[]): string => layoutOf(CARDS, (part) => parts.includes(part)).map(({ part, wide }) => part + (wide ? '*' : '')).join(' ')
    assert.equal(places(['cpu', 'memory', 'processes', 'gpu', 'vram', 'network', 'disk']), 'cpu* memory* processes* gpu vram network disk')
    assert.equal(places(['cpu', 'memory', 'gpu', 'network', 'disk']), 'cpu* memory* gpu network disk*')
    const mixed = [{ part: 'gpu', wide: false, show: true }, { part: 'cpu', wide: true, show: true }, { part: 'disk', wide: false, show: false }] as const
    assert.deepEqual(layoutOf(mixed, () => true), [{ part: 'gpu', wide: true }, { part: 'cpu', wide: true }])
  })

  test('are those of what the host has', () => {
    const parts = (scene: keyof typeof SCENES, id: string): string => cardsOf(named(scene, id).host).map(({ part }) => part).join(' ')
    assert.equal(parts('three', 'linux-amd'), 'cpu memory processes gpu vram temperature power network disk')
    assert.equal(parts('three', 'local'), 'cpu memory processes gpu temperature power network disk battery', 'what a GPU borrows has no card')
    assert.equal(parts('three', 'wsl'), 'cpu memory processes network disk', 'the hardware is its Windows\'')
    assert.equal(parts('one', 'local'), 'cpu memory processes gpu temperature network disk battery')
    assert.equal(parts('sparse', 'basic'), 'cpu memory processes')
  })

  test('say nothing of a time they have no readings of', () => {
    const { host } = named('odd', 'started')
    const said = cardsOf(host).map(({ say }) => say).join(' ')
    assert.equal(/minutes|Steady|Silent/.exec(said), null, said)
    assert.equal(kinds(panelOf('cpu', host)).includes('levels'), false)
  })

  test('tell a reading that is old', () => {
    const { host } = named('odd', 'old')
    assert.equal(cardOf(host, 'gpu')!.say.endsWith('Read 7 min ago.'), true)
    assert.equal(cardOf(host, 'temperature')!.say, 'The GPU is asleep. Read 7 min ago.')
    assert.equal(cardOf(host, 'disk')!.say.endsWith('Read 7 min ago.'), true)
  })
})

test('a GPU that is asleep is at 0, and says why there is nothing else', () => {
  const { host } = named('odd', 'laptop')
  const said = cardOf(host, 'gpu')!
  assert.deepEqual([said.figure?.value, said.note], ['0', ''])
  assert.match(said.say, /^(?!The GPU).+ The GPU is asleep\.$/)
  assert.equal(panelOf('gpu', host).say, said.say)
  assert.equal(/asleep/.test(cardOf(named('odd', 'started').host, 'gpu')!.say), false)
})

describe('the processor', () => {
  test('what happened, who and how many cores are at work', () => {
    assert.match(cardOf(named('three', 'linux-amd').host, 'cpu')!.say, /^Went from 6% to 4\d% at \d\d:\d\d, mostly python3\.12\.$/)
    assert.match(cardOf(named('three', 'local').host, 'cpu')!.say, /^MsMpEng uses the most, \d+%\. \d+ of 16 cores do the work\.$/)
  })
  test('without its processes it still says what the cores do', () => {
    const { host } = named('odd', 'blocked')
    assert.equal(cardOf(host, 'cpu')!.say, 'All 4 cores have room to spare.')
  })
  test('an Apple chip has its two kinds of core apart, the fast ones first', () => {
    const panel = panelOf('cpu', named('one', 'local').host)
    assert.deepEqual(blockOf(panel.blocks, 'cores')!.groups, [{ name: 'Performance', start: 4, count: 10 }, { name: 'Efficiency', start: 0, count: 4 }])
    assert.equal(rows(panel)['Cores'], '14: 10 performance, 4 efficiency')
  })
  test('an estimate is never judged', () => {
    const panel = panelOf('cpu', named('sparse', 'basic').host)
    assert.equal(kinds(panel), 'graph:tot heaviest table note')
    assert.equal(blockOf(panel.blocks, 'graph')!.chart.limit, null)
  })
  test('the cores say since when there are readings of them, and nothing once it is the whole period', () => {
    const { machine } = named('three', 'linux-amd')
    const map = (minutes: number, answer: boolean, period = 30) => {
      const cores = coreHistory()
      const ring = new CoreRing(32)
      for (let i = minutes * 12; i >= 0; i -= 1) ring.add(machine.cpu.perCore!, NOW - i * 5 * SEC)
      cores.record([machine])
      if (answer) cores.recall(machine.id, ring.pack())
      const host = hostOf(machine, fleetOf([machine], { period: period * MIN }), cores.of(machine.id), processesOf(machine, null, 'machine'))
      const { about, note } = blockOf(panelOf('cpu', host).blocks, 'cores')!
      return { about, note }
    }
    assert.match(map(3, true).about, /^There are readings of each core since \d\d:\d\d\.$/)
    assert.equal(map(3, true).note, 'now, and their range so far')
    assert.deepEqual(map(31, true), { about: '', note: 'now, and their range in 30 min' })
    assert.deepEqual(map(6, true, 5), { about: '', note: 'now, and their range in 5 min' })
    assert.equal(map(31, false).about, '', 'nothing is said until the worker answers')
  })
  test('with a worker that keeps none, they start when the panel is opened', () => {
    const { machine } = named('three', 'linux-amd')
    const cores = coreHistory()
    cores.record([machine])
    cores.recall(machine.id, null)
    cores.recall('gone', null)
    assert.match(blockOf(panelOf('cpu', hostOf(machine, fleetOf([machine]), cores.of(machine.id), processesOf(machine, null, 'machine'))).blocks, 'cores')!.about, /^There are readings of each core since/)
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
      if (block.kind === 'graph') return block.chart.summary.map(({ name }) => name)
      if (block.kind === 'table') return block.rows.map(({ name }) => name)
      if (block.kind === 'levels') return ['Time at each level']
      return block.kind === 'cores' ? [block.note] : []
    })
    return [overview(machine, fleet).story, ...cardsOf(host).flatMap(({ say, note }) => [say, note]), ...panels.map(({ say }) => say), ...blocks]
  }
  /** An average, a level that held, or a length of time. */
  const OF_A_TIME = /averag|steady|between .* in |at most|silent|not used in|busy for|at each level|range in|at least|up to \d| in (a|\d+) (minute|min)/i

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
        for (const text of words) for (const [, said] of text.matchAll(/(\d+) min(?:ute)?s?\b/g)) assert.ok(Number(said) <= minutes, `${kind.name}: "${text}" with ${minutes} min`)
      }
    }
  })
  test('each component says how it is now', () => {
    const { host } = named('restarted', 'linux-amd')
    const said = (part: Part): string => cardOf(host, part)!.say
    assert.match(said('memory'), /^\d\.\d GB free\.$/)
    assert.deepEqual([said('gpu'), said('power')], ['Busy just now.', 'The GPU takes 79%.'])
    assert.equal(cardOf(named('restarted', 'wsl').host, 'network')!.say, 'Quiet now.')
    assert.equal(cardOf(named('restarted', 'local').host, 'power')!.say, 'Only the CPU says what it draws.')
    assert.match(cardOf(named('restarted', 'local').host, 'gpu')!.say, /^(Not in|In) use just now\.$/)
  })
  test('a break in the readings starts it again', () => {
    const { machine } = named('three', 'linux-amd')
    const gap = machine.history.t.map((t) => t > NOW - 12 * MIN && t < NOW - 6 * MIN)
    const history = Object.fromEntries(Object.entries(machine.history).map(([key, values]) => [key, values.filter((_, i) => !gap[i])])) as MachineView['history']
    assert.equal(cardOf(ready({ ...machine, history }), 'gpu')!.say, 'Busy just now.')
  })
})

describe('memory', () => {
  test('is shared out among who has it, and adds up to what there is', () => {
    const { host, machine } = named('three', 'linux-amd')
    const { shares, total } = blockOf(cardOf(host, 'memory')!.blocks, 'shares')!
    assert.equal(Math.round(shares.reduce((sum, { value }) => sum + value, 0) / GIB), Math.round(total / GIB))
    assert.deepEqual(shares.map(({ kind }) => kind), ['part', 'part', 'part', 'part', 'rest', 'free'])
    assert.equal(cardOf(host, 'memory')!.note, `${(machine.memory!.used / GIB).toFixed(1)} of 63 GB`)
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
    assert.match(blockOf(panelOf('memory', host).blocks, 'shares')!.about!, /^Added up, the programs come to more than is in use/)
    assert.equal(blockOf(panelOf('memory', named('three', 'linux-amd').host).blocks, 'shares')!.about, null)
  })
  test('a program with more than is in use, as one that reads a huge file, is not named', () => {
    const { machine } = named('three', 'wsl')
    const answer = processesFor(machine, NOW)
    answer.columns.mem[0] = machine.memory!.used * 3
    const host = withList(machine, answer)
    const { shares, about } = blockOf(panelOf('memory', host).blocks, 'shares')!
    assert.deepEqual(shares.map(({ name, value }) => [name, value]), [['In use', machine.memory!.used], ['Free', machine.memory!.available]])
    assert.ok(about)
  })
  test('the cached files of a Mac never take more than the others leave', () => {
    const { machine } = named('one', 'local')
    const mac = machine.memory!.mac!
    const full = { ...machine, memory: { ...machine.memory!, mac: { ...mac, cached: mac.total - mac.used + GIB } } }
    const { shares } = blockOf(panelOf('memory', ready(full)).blocks.filter((block) => 'title' in block && block.title === 'What it is made of'), 'shares')!
    assert.ok(Math.abs(shares.reduce((sum, { value }) => sum + value, 0) - mac.total) < 1_000)
  })
  test('on Linux it says what is counted of each process, which depends on its version', () => {
    const { machine } = named('three', 'wsl')
    const { own, ...before } = processesFor(machine, NOW)
    const said = (answer: ProcessList): string => JSON.stringify(panelOf('memory', withList(machine, answer)).blocks.at(-1))
    assert.match(said({ ...before, own: true }), /are counted in no process/)
    assert.match(said(before), /is counted in each of them/)
  })
  test('with no processes to name, what is used and what is free', () => {
    const { host } = named('odd', 'blocked')
    assert.deepEqual(blockOf(cardOf(host, 'memory')!.blocks, 'shares')!.shares.map(({ name }) => name), ['In use', 'Free'])
    assert.equal(blockOf(panelOf('memory', host).blocks, 'shares')!.about, 'Windows does not let the plugin list the processes here. It tries again every hour.')
  })
  test('a Mac tells what it is made of and its pressure, which is what is judged', () => {
    const panel = panelOf('memory', named('one', 'local').host)
    assert.equal(kinds(panel), 'graph:mem graph:pressure shares shares levels table note')
    assert.deepEqual(panel.blocks.flatMap((block) => (block.kind === 'graph' ? [block.chart.limit] : [])), [null, 88])
    assert.match(rows(panel)['Pressure']!, /^\d+%, normal$/)
    assert.equal(rows(panel)['Swap'], '1.4 GB of 3.0 GB')
    assert.match(panel.say, /Its pressure is at \d+%, normal\.$/)
  })
  test('a Mac of which only the pressure is read shows that, and shares out nothing', () => {
    const { host } = named('macs', 'basic-mac')
    assert.deepEqual(cardOf(host, 'memory')!.blocks.map(({ kind }) => kind), ['graph'])
    assert.equal(kinds(panelOf('memory', host)), 'graph:mem levels table note')
  })
  test('Windows has its own figures', () => {
    const table = rows(panelOf('memory', named('three', 'local').host))
    for (const name of ['Available', 'Committed', 'Cached', 'Paged pool', 'Non-paged pool']) assert.match(table[name] ?? '', /B/, name)
  })
  test('when it will be full, only if it is clearly on its way', () => {
    assert.match(cardOf(named('three', 'linux-amd').host, 'memory')!.say, /^Rising 1\.\d GB every 5 min: 95% at about \d\d:\d\d\.$/)
    assert.equal(blockOf(panelOf('memory', named('three', 'wsl').host).blocks, 'graph')!.chart.ahead, null)
  })
})

describe('trends', () => {
  const series = (value: (minute: number) => number, minutes = 10, every = 10) => {
    const t = Array.from({ length: (minutes * 60) / every + 1 }, (_, i) => NOW - minutes * MIN + i * every * SEC)
    return { t, v: t.map((at) => value((at - NOW) / MIN)) }
  }
  test('a clear rise gets somewhere, and noise, a fall or a slow rise do not', () => {
    const forecast = forecastOf(series((minute) => 80 + minute), 88, NOW)!
    assert.deepEqual([Math.round(forecast.perMinute * 100) / 100, Math.round((forecast.at - NOW) / MIN)], [1, 8])
    assert.equal(forecastOf(series((minute) => 80 + Math.sin(minute * 9) * 6), 88, NOW), null)
    assert.equal(forecastOf(series((minute) => 80 - minute), 88, NOW), null)
    assert.equal(forecastOf(series((minute) => 60 + minute * 0.2), 88, NOW), null, 'more than an hour away')
    assert.equal(forecastOf(series((minute) => 90 + minute), 88, NOW), null, 'it is there already')
    assert.equal(forecastOf(series((minute) => 80 + minute * 2, 2), 88, NOW), null, 'two minutes are no trend')
  })
  test('time at each level, and what a rate adds up to, count the time between readings', () => {
    assert.deepEqual(timeAt(series((minute) => (minute < -4 ? 50 : 90)), [70, 85, 95], 10 * MIN, NOW).map((ms) => Math.round(ms / MIN)), [6, 0, 4, 0])
    assert.equal(Math.round(totalOf(series(() => 1_000), 10 * MIN, NOW)), 600_000)
    const silent = { t: [NOW - 9 * MIN, NOW - MIN], v: [100, 100] }
    assert.equal(totalOf(silent, 10 * MIN, NOW), 6_000, 'a silence is not counted')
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

describe('the rest of the components', () => {
  test('a GPU says how long it has been at work', () => {
    assert.match(cardOf(named('three', 'linux-amd').host, 'gpu')!.say, /^Busy for 2\d of the last 30 minutes\.$/)
    assert.match(cardOf(named('one', 'local').host, 'gpu')!.say, /^Barely used: \d+% at most\.$/)
  })
  test('one that is not read any more says so and keeps its history', () => {
    const { machine } = named('three', 'linux-amd')
    const card = cardOf(ready(withSystem(machine, { gpu: null })), 'gpu')!
    assert.deepEqual([card.figure, card.say], [null, 'It cannot be read just now.'])
  })
  test('an Apple chip has one memory, and no VRAM', () => {
    const { host } = named('one', 'local')
    assert.equal(partsOf(host).some(({ part }) => part === 'vram'), false)
    assert.equal(rows(panelOf('gpu', host))['Memory'], '24 GB, one for the CPU and the GPU')
  })
  test('a laptop with Windows says why its GPU has no temperature', () => {
    assert.match(JSON.stringify(panelOf('gpu', named('three', 'local').host)), /asking for them could wake it/)
  })
  test('video memory is squares that can be counted, however much there is', () => {
    assert.equal(blockOf(cardOf(named('three', 'linux-amd').host, 'vram')!.blocks, 'cells')!.count, 24)
    const cells = blockOf(cardOf(named('odd', 'local').host, 'vram')!.blocks, 'cells')!
    assert.ok(cells.count <= 64 && cells.count > 32)
    assert.ok(Math.abs(cells.used / cells.count - 118 / 141) < 0.02)
  })
  test('a temperature is never a warning: no limit is known', () => {
    const { host } = named('three', 'linux-amd')
    assert.equal(cardOf(host, 'temperature')!.figure!.red, undefined)
    assert.match(JSON.stringify(panelOf('temperature', host)), /does not read how hot each chip may get/)
  })
  test('several disks: the one it runs from on the card, and all of them in the panel', () => {
    const { host } = named('odd', 'local')
    assert.match(cardOf(host, 'disk')!.say, /And 4 more disks, the fullest at 92%\.$/)
    assert.equal(blockOf(panelOf('disk', host).blocks, 'tubes')!.tubes.length, 5)
  })
  test('a WSL\'s disk is a file of its Windows', () => {
    const { host } = named('three', 'wsl')
    assert.deepEqual([cardOf(host, 'disk')!.note, cardOf(host, 'disk')!.blocks], ['used', []])
    assert.match(JSON.stringify(panelOf('disk', host)), /takes its room from Windows's/)
  })
  test('traffic that is not read yet, and a disk of which only the traffic is', () => {
    const { machine } = named('three', 'linux-amd')
    assert.equal(cardOf(ready(withSystem(machine, { net: { iface: 'eth0', rxBytesPerSec: null, txBytesPerSec: null } })), 'network')!.say, 'Its traffic is not read yet.')
    const card = cardOf(ready(withSystem(machine, { disk: { totalBytes: null, usedBytes: null, readBytesPerSec: 2e7, writeBytesPerSec: 1e6 } })), 'disk')!
    assert.deepEqual([card.figure, card.say], [null, 'Reading 20 MB/s, writing 1.0 MB/s.'])
  })
  test('watts of one chip or of two, and who makes them', () => {
    const both = named('three', 'linux-amd').host
    assert.match(cardOf(both, 'power')!.say, /^\d+ Wh in 30 minutes\. The GPU takes \d+%\.$/)
    assert.equal(kinds(panelOf('power', both)), 'graph:power graph:cpuw graph:gpuw heaviest table note')
    assert.equal(kinds(panelOf('power', named('three', 'local').host)), 'graph:cpuw heaviest table note')
    assert.equal(blockOf(panelOf('power', both).blocks, 'heaviest')!.by, 'cpu')
  })
})

describe('a battery', () => {
  const battery = (levels: (minute: number) => number, reading: object): Host => {
    const { machine } = named('three', 'local')
    const bat = machine.history.t.map((at) => levels((at - NOW) / MIN))
    return ready({ ...withSystem(machine, { battery: { present: true, percent: Math.round(bat.at(-1)!), state: 'discharging', source: 'battery', minutesRemaining: null, ...reading } }), history: { ...machine.history, bat } })
  }
  test('says when it is empty or full while it moves one way', () => {
    const down = battery((minute) => 60 - minute / 2, {})
    assert.match(cardOf(down, 'battery')!.say, /^Empty at about \d\d:\d\d\.$/)
    assert.match(panelOf('battery', down).say, /^Empty at about \d\d:\d\d, losing 30% an hour\.$/)
    assert.deepEqual(blockOf(cardOf(down, 'battery')!.blocks, 'fill')!.left, '2h 0m left')
    assert.match(cardOf(battery((minute) => 60 + minute / 2, { state: 'charging', source: 'ac' }), 'battery')!.say, /^Full at about/)
  })
  test('says no hour when it is still, has just been unplugged, or its history says otherwise', () => {
    assert.equal(cardOf(battery(() => 60, { minutesRemaining: 90 }), 'battery')!.say, 'On battery.')
    assert.equal(cardOf(battery((minute) => 60 + minute / 2, { minutesRemaining: 90 }), 'battery')!.say, 'On battery.')
    assert.equal(rows(panelOf('battery', battery(() => 60, { minutesRemaining: 90 })))['Time left, says the system'], '1h 30m')
  })
  test('plugged in it is full, held or charging', () => {
    const plugged = (state: string, percent: number): string => cardOf(battery(() => percent, { state, source: 'ac' }), 'battery')!.say
    assert.deepEqual([plugged('charged', 100), plugged('not-charging', 80), plugged('charging', 80)], ['Plugged in and full.', 'Plugged in, and holding its charge.', 'Charging.'])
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
    assert.equal(aboutList(of(answer()), NOW), '4 processes. CPU is each one\'s share of the whole processor.')
    assert.equal(aboutList(of(answer({ scope: 'top', total: 412, takenAt: NOW - 3 * MIN }), 'core'), NOW), 'The 4 busiest of 412. Listed 3 min ago. CPU is each one\'s share of one core, so it can pass 100%.')
    assert.equal(of(answer({ truncated: true })).complete, false)
  })
  test('why there are none', () => {
    const reasons = ['basic', 'outdated', 'no-reader', 'publishing-off', 'failed', 'not-mac'] as const
    const why = reasons.map((reason) => of(answer({ state: 'unavailable', reason })).why)
    assert.equal(new Set(why).size, reasons.length)
    assert.deepEqual([of(null).coming, of(answer({ state: 'waiting' })).coming, of(answer({ state: 'unavailable', reason: 'failed' })).coming, of(answer()).coming], ['new', 'new', null, null])
    assert.equal(processesOf({ ...machine, processes: { state: 'unavailable', reason: 'basic', takenAt: null } }, null, 'machine').why, 'The plugin does not run on this host, so its processes cannot be listed.', 'known before asking')
    assert.equal(processesOf(machine, { state: 'error', error: 'timeout', machineId: 'x' }, 'machine').why, 'Orca did not give the list: timeout')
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
    assert.deepEqual(kept.ranges(NOW - 30 * MIN), [{ low: 0, high: 100 }, { low: 50, high: 50 }])
    assert.deepEqual(kept.ranges(NOW - MIN), [{ low: 0, high: 0 }, { low: 50, high: 50 }])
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
  test('a reading counts once, one sent without its cores does not, and a host that leaves is forgotten', () => {
    const cores = coreHistory()
    cores.record([machine([10, 10], NOW - 2 * SEC)])
    cores.record([machine([90, 90], NOW - 2 * SEC)])
    cores.record([machine([90, 90], NOW - SEC, { lean: true })])
    assert.deepEqual(cores.of('a')!.columns(frameOf(5 * MIN, 60, NOW)).at(-1), [10, 10])
    cores.record([])
    assert.equal(cores.of('a'), null)
  })
  test('any number of cores fits in the width, and in the height of the map', () => {
    for (const count of [1, 4, 16, 64, 128, 256]) {
      const slots = coreSlots([{ start: 0, count }], 320)
      assert.ok(slots.every(({ width }) => width > 0) && slots.at(-1)!.x + slots.at(-1)!.width <= 320, String(count))
      assert.ok(mapRow(count) * count <= 257 && mapRow(count) >= 1, String(count))
    }
    const [performance, efficiency] = [coreSlots([{ start: 4, count: 10 }, { start: 0, count: 4 }], 320)[0]!, coreSlots([{ start: 4, count: 10 }, { start: 0, count: 4 }], 320)[10]!]
    assert.deepEqual([performance.core, efficiency.core], [4, 0])
  })
  test('they are drawn in few shapes', () => {
    const loads = Array.from({ length: 128 }, (_, i) => (i * 37) % 101)
    assert.equal(coreBars(loads, [{ start: 0, count: 128 }], { width: 320, height: 42 }, { style: 'bars', heat: false }, null).length, 2)
    assert.ok(mapColumn(loads, 5, 2, { style: 'bars', heat: true }).length <= 13)
  })
})
