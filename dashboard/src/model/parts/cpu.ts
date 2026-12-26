// The processor: its load, each core's, and what uses it.
import type { MachineView } from '../../../../src/model.ts'
import { clock, degrees, span } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { limitOf } from '../status.ts'
import { chartOf, graph, noteOf, some, table, type Chart, type CoreGroup, type Host, type PanelBlock, type PartView } from '../view.ts'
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
    alarm: machine.health.cpu === 'strained' || machine.health.cpu === 'critical'
  })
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
  const whole = !cores || !cores.asked || cores.since <= fleet.now - fleet.period * 0.95
  const since = whole ? null : { at: clock(cores.since) }
  const map = { view: 'map', note: since ? say('cores.now.since', since) : say('cores.now', { time: span(fleet.period / 60_000) }) } as const
  const graphs = { view: 'graphs', note: since ? say('cores.since', since) : '' } as const
  return [{ kind: 'cores', loads, groups: groupsOf(machine), cores, views: loads.length > MOST_GRAPHS ? [map] : [graphs, map] }]
}

export const cpu: PartView = {
  tone: 'cpu',
  name: () => say('part.cpu'),
  has: ({ machine }) => machine.cpu.percent !== null || seriesOf(machine, 'tot') !== null,

  card(host) {
    const { machine } = host
    const chart = usage(host)
    const loads = machine.cpu.perCore
    return {
      figure: chart?.figure ?? null,
      note: chart?.note ?? noteOf(),
      blocks: [...graph(chart, HEIGHT), ...(loads?.length ? [{ kind: 'coresNow', loads, groups: groupsOf(machine) } as const] : [])]
    }
  },

  panel(host) {
    const { load, host: about } = host.machine
    return {
      about: modelName(about.cpuModel),
      blocks: [
        ...graph(usage(host), HEIGHT),
        ...coresOf(host),
        heaviestOf(host, 'cpu'),
        ...table([[say('reading.load'), load && [load.one, load.five, load.fifteen].filter((value) => value !== null).map((value) => figure(value, 2)).join(', ')]])
      ]
    }
  }
}
