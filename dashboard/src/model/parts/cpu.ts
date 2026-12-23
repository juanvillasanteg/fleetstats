// The processor: its load, each core's, and what uses it.
import type { MachineView } from '../../../../src/model.ts'
import { clock, degrees, inWords, lasting, percent, percentFine, watts } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { changeOf, NOTABLE, toldOf } from '../history.ts'
import { heaviest } from '../processes.ts'
import { limitOf } from '../status.ts'
import { chartOf, graph, joined, note, sentences, some, table, type Block, type Chart, type CoreGroup, type Host, type PartView } from '../view.ts'
import { levelsOf, limitsNote } from './levels.ts'

const QUIET = 30
/** A core this loaded is at work. */
const AT_WORK = 50
/** How many processes the panel names. */
const NAMED = 8

const alarmed = (machine: MachineView): boolean => machine.health.cpu === 'strained' || machine.health.cpu === 'critical'

function usage(host: Host, title: string): Chart | null {
  const { machine, fleet } = host
  return chartOf(host, 'tot', { title, now: machine.cpu.percent, limit: limitOf(machine, 'cpu', fleet.thresholds), alarm: alarmed(machine) })
}

/** The two kinds of core of an Apple chip, the fast ones first; one group with no name elsewhere. */
export function groupsOf(machine: MachineView): CoreGroup[] {
  const { groups, perCore } = machine.cpu
  if (!groups?.length) return [{ name: null, start: 0, count: perCore?.length ?? 0 }]
  return groups.map(({ kind, start, count }) => ({ name: say(`cores.${kind}`), start, count }))
}

function coresAtWork({ machine }: Host): string | null {
  const loads = machine.cpu.perCore
  if (!loads?.length) return null
  const count = loads.filter((load) => load >= AT_WORK).length
  if (count === 0) return say('say.cores.room', { count: loads.length })
  return count === loads.length ? say('say.cores.busy', { count }) : say('say.cores.some', { count, all: loads.length })
}

/** What happened to it, in the words of its card: its name is above already. */
function sayCard(host: Host): string {
  const { machine, fleet } = host
  const { period, now } = fleet
  const series = seriesOf(machine, 'tot')
  const told = toldOf(series, period, now)
  const [top] = heaviest(host.processes, 'cpu', 1)
  if (machine.cpu.source === 'load') return ''
  if (told && told.high < QUIET) return say('say.quiet', { high: percent(told.high), time: inWords(told.ms) })
  const change = series && !alarmed(machine) ? changeOf(series, period, now, NOTABLE) : null
  if (change && 'at' in change) {
    const values = { from: percent(change.from), to: percent(change.to), at: clock(change.at) }
    return top?.cpu && change.to > change.from ? say('say.went.mostly', { ...values, name: top.name }) : say('say.went', values)
  }
  return sentences(top?.cpu ? say('say.most', { name: top.name, value: percentFine(top.cpu) }) : null, coresAtWork(host))
}

function coresBlock({ machine, fleet, cores }: Host): Block[] {
  const loads = machine.cpu.perCore
  if (!loads?.length) return machine.cpu.source === 'load' ? [] : [note(say('cores.missing'))]
  // The first column can be short of a reading and the map still be whole.
  const whole = cores !== null && cores.since <= fleet.now - fleet.period * 0.95
  let about = ''
  if (!cores) about = say('cores.none')
  else if (!whole && cores.asked) about = say('cores.since', { at: clock(cores.since) })
  const time = say('time.minutes', { count: fleet.period / 60_000 })
  return [{ kind: 'cores', title: say('block.cores'), loads, groups: groupsOf(machine), cores, note: whole ? say('cores.now', { time }) : say('cores.now.soFar'), about }]
}

export const cpu: PartView = {
  tone: 'cpu',
  name: () => say('part.cpu'),
  has: ({ machine }) => machine.cpu.percent !== null || seriesOf(machine, 'tot') !== null,

  card(host) {
    const { machine, guest, fleet } = host
    const { temp, power } = machine.system ?? {}
    const chart = usage(host, say('part.cpu'))
    const loads = machine.cpu.perCore
    return {
      figure: chart?.figure ?? null,
      note: machine.cpu.source === 'load' ? say('note.estimated') : joined(guest ? [] : [some(temp?.cpuC, (value) => degrees(value, fleet.fahrenheit)), some(power?.cpuW, watts)]),
      say: sayCard(host),
      blocks: [...(chart ? [{ kind: 'graph', chart, axes: true, height: 148 } as const] : []), ...(loads?.length ? [{ kind: 'coresNow', loads, groups: groupsOf(machine) } as const] : [])]
    }
  },

  panel(host) {
    const { machine, fleet, guest, processes } = host
    const estimated = machine.cpu.source === 'load'
    const { load, host: about } = machine
    const performance = machine.cpu.groups?.find(({ kind }) => kind === 'performance')?.count
    const cores = some(about.cores ?? machine.cpu.perCore?.length, (count) =>
      performance ? `${figure(count)}: ${say('reading.coresSplit', { performance, efficiency: count - performance })}` : figure(count)
    )
    return {
      say: sayCard(host),
      blocks: [
        ...graph(usage(host, say('block.usage')), 180),
        ...(guest ? [] : graph(chartOf(host, 'cpuw', { title: say('block.power', { chip: say('part.cpu') }), show: watts, least: 10, now: machine.system?.power?.cpuW }))),
        ...coresBlock(host),
        { kind: 'heaviest', title: say('block.uses'), note: say('block.now'), by: 'cpu', groups: heaviest(processes, 'cpu', NAMED), processes, about: null },
        ...(estimated ? [] : levelsOf(seriesOf(machine, 'tot'), fleet.thresholds.cpu, fleet)),
        table([
          [say('reading.model'), modelName(about.cpuModel)],
          [say('reading.cores'), cores],
          [say('part.temperature'), guest ? null : some(machine.system?.temp?.cpuC, (value) => degrees(value, fleet.fahrenheit))],
          [say('reading.load'), load && [load.one, load.five, load.fifteen].filter((value) => value !== null).map((value) => figure(value, 2)).join(', ')],
          [say('reading.uptime'), some(about.uptimeSec, (seconds) => lasting(seconds * 1_000))]
        ]),
        note(estimated ? say('about.estimated') : limitsNote(fleet.thresholds.cpu))
      ]
    }
  }
}
