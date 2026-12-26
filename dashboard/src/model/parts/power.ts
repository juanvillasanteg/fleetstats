// The watts the chips say they draw, and what makes them.
import { known, NOTHING, type Series } from '../../charts/slots.ts'
import { wattHours, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { powerOf } from '../host.ts'
import { seriesOf } from '../fleet.ts'
import { chart, chartOf, graph, noteOf, oldOf, pairGraph, pairOf, smallGraph, type Chart, type Host, type Pair, type PartView } from '../view.ts'
import { heaviestOf } from './processes.ts'

/** Joules in a watt-hour. */
const HOUR_S = 3_600
const WATTS = { show: watts, least: 10, sum: (joules: number): string => wattHours(joules / HOUR_S) }

/** What both chips draw, one on top of the other. While one of them is missing both are left out, as
 *  they are from their sum: it would drop for as long as that lasts. */
function both(host: Host): Pair | null {
  const { machine, fleet } = host
  const power = powerOf(machine)
  const [cpu, gpu] = [seriesOf(machine, 'cpuw'), seriesOf(machine, 'gpuw')]
  if (!power || power.cpu === null || power.gpu === null) return null
  const sum = (cpu && gpu && seriesOf(machine, 'power')) ?? NOTHING
  const where = (one: Series | null): Series => ({ t: sum.t, v: sum.v.map((watts, i) => (known(watts) ? one!.v[i] : null)) })
  const whole = chart('power', sum, fleet, { ...WATTS, title: say('block.total'), now: power.total })
  const parts = [chart('cpuw', where(cpu), fleet, { ...WATTS, title: say('part.cpu'), now: power.cpu }), chart('gpuw', where(gpu), fleet, { ...WATTS, title: say('part.gpu'), now: power.gpu })] as const
  return pairOf('power', parts, [{ tone: 'cpu' }, { tone: 'gpu' }], { title: say('block.watts'), why: say('why.power'), note: noteOf(oldOf(machine.system?.power?.ageMs)), whole })
}

/** What the only chip that says it draws. */
function one(host: Host): Chart | null {
  const power = powerOf(host.machine)
  if (!power) return null
  const only = power.cpu === null ? 'gpu' : 'cpu'
  const chip = say(`part.${only}`)
  return chartOf(host, `${only}w`, { ...WATTS, title: say('block.watts'), why: say('why.power'), now: power[only], note: noteOf([say('note.only', { chip }), say('why.power.one', { chip })], oldOf(host.machine.system?.power?.ageMs)) })
}

export const power: PartView = {
  tone: 'rest',
  name: () => say('part.power'),
  has: ({ machine, guest }) => !guest && powerOf(machine) !== null,

  card(host) {
    const pair = both(host)
    if (!pair) {
      const chart = one(host)
      return chart && { figure: chart.figure, note: chart.note, blocks: smallGraph(chart) }
    }
    const { figure, told, range } = pair.whole!
    const high = told ? range?.high : null
    return {
      figure,
      note: noteOf([high ? say('note.upTo', { value: high }) : '', say('why.power')], oldOf(host.machine.system?.power?.ageMs)),
      blocks: pairGraph(pair, { leads: true, under: 'now' })
    }
  },

  panel(host) {
    const pair = both(host)
    const blocks = pair ? pairGraph(pair, { height: 136 }) : graph(one(host), 136)
    const by = host.processes.hasEnergy ? 'energy' : 'cpu'
    return { blocks: [...blocks, heaviestOf(host, by, by === 'cpu' ? noteOf([say('note.byCpu'), say('why.byCpu')]) : noteOf(say('note.byEnergy')))] }
  }
}
