// The processor: its load, each core's, and what uses it.
import type { MachineView } from '../../../../src/model.ts'
import { clock, degrees } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { isAlarming, limitOf } from '../status.ts'
import { chartOf, graph, noteOf, pairGraph, pairOf, some, table, type Chart, type CoreGroup, type Host, type Pair, type PanelBlock, type PartView } from '../view.ts'
import { limitsOf } from './limits.ts'
import { heaviestOf } from './processes.ts'
import { sensorOf } from './temperature.ts'

const HEIGHT = 118

/** Each has a graph of its own up to this many: with more, they would be too small. */
const MOST_GRAPHS = 32

function usage({ machine, guest, fleet }: Host): Chart | null {
  const estimated = machine.cpu.source === 'load'
  const temp = guest ? null : machine.system?.temp
  return chartOf({ machine, fleet }, 'tot', {
    title: say('block.usage'),
    why: !estimated && limitsOf(fleet.thresholds.cpu),
    note: estimated ? noteOf([say('note.estimated'), say('why.estimated')]) : noteOf(some(temp?.cpuC, (value) => degrees(value, fleet.fahrenheit)), sensorOf(temp)),
    now: machine.cpu.percent,
    limit: limitOf(machine, 'cpu', fleet.thresholds),
    alarm: isAlarming(machine.health.cpu)
  })
}

/** The same in two parts, what the programs take and what the system does. Null for a host that does not
 *  tell them apart: its load is estimated, or it has an earlier version. */
function partsOf(host: Host, whole: Chart): Pair | null {
  const { cpu } = host.machine
  const system = chartOf(host, 'sys', { title: say('block.system'), why: say('why.system'), now: cpu.system ?? null })
  if (!system || (system.now === null && !system.range)) return null
  const left = cpu.percent !== null && system.now !== null ? Math.round(cpu.percent) - Math.round(system.now) : null
  const user = chartOf(host, 'user', { title: say('block.user'), why: say('why.user'), now: left })
  return pairOf('tot', [user, system], [{ tone: 'cpu' }, { tone: 'cpu' }], { title: whole.title.text, why: whole.title.why, note: whole.note, whole: { ...whole, title: noteOf(say('block.total')) }, round: true })
}

/** The two kinds of core of an Apple chip, the fast ones first; one group with no name elsewhere. */
export function groupsOf(machine: MachineView): CoreGroup[] {
  const { groups, perCore } = machine.cpu
  if (!groups?.length) return [{ name: null, start: 0, count: perCore?.length ?? 0 }]
  return groups.map(({ kind, start, count }) => ({ name: say(`cores.${kind}`), start, count }))
}

function coresOf({ machine, fleet, cores }: Host): PanelBlock[] {
  const loads = machine.cpu.perCore
  if (!loads?.length) return []
  // The first column can be short of a reading and the map still be whole.
  const since = cores?.asked && cores.since > fleet.now - fleet.period * 0.95
  return [{ kind: 'cores', loads, groups: groupsOf(machine), cores, views: loads.length > MOST_GRAPHS ? ['map'] : ['graphs', 'map'], note: since ? say('cores.since', { at: clock(cores.since) }) : '' }]
}

export const cpu: PartView = {
  name: () => say('part.cpu'),
  has: ({ machine }) => machine.cpu.percent !== null || seriesOf(machine, 'tot') !== null,

  card(host) {
    const { machine } = host
    const chart = usage(host)
    const pair = chart && partsOf(host, chart)
    const loads = machine.cpu.perCore
    return {
      figure: chart?.figure ?? null,
      note: chart?.note ?? noteOf(),
      blocks: [...(pair ? pairGraph(pair, { height: HEIGHT, axes: true, leads: true, under: 'now' }) : graph(chart, HEIGHT)), ...(loads?.length ? [{ kind: 'coresNow', loads, groups: groupsOf(machine) } as const] : [])]
    }
  },

  panel(host) {
    const { load, host: about, cpu } = host.machine
    const chart = usage(host)
    return {
      about: modelName(about.cpuModel),
      blocks: [
        ...(chart ? [{ kind: 'load', chart, pair: partsOf(host, chart), height: HEIGHT, loads: cpu.perCore ?? [], groups: groupsOf(host.machine) } as const] : []),
        ...coresOf(host),
        heaviestOf(host, 'cpu'),
        ...table([[say('reading.load'), load && [load.one, load.five, load.fifteen].filter((value) => value !== null).map((value) => figure(value, 2)).join(', ')]])
      ]
    }
  }
}
