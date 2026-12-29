// The watts the chips say they draw, and what makes them.
import { NOTHING } from '../../charts/slots.ts'
import { longestTo, wattHours, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { powerOf } from '../host.ts'
import { seriesOf } from '../fleet.ts'
import { chart, chartOf, chartsOf, graph, longestOf, noteOf, oldOf, pairGraph, pairOf, sentences, smallGraph, type Chart, type Host, type Pair, type PartView } from '../view.ts'
import { wattsOfEach } from './gpu.ts'
import { spendersOf } from './processes.ts'

/** Joules in a watt-hour. */
const HOUR_S = 3_600
/** How watts are drawn: nobody knows how many a computer can draw. */
export const WATTS = { show: watts, least: 10, boundless: true, sum: (joules: number): string => wattHours(joules / HOUR_S) }

/** Of a laptop, where the watts of all of it are: they are another figure, and not one that contradicts this. */
const elsewhere = ({ machine }: Host): string => (machine.system?.battery?.watts === undefined ? '' : say('why.power.laptop'))
const whyOf = (host: Host): string => sentences(say('why.power'), elsewhere(host))

/** What both chips draw, one on top of the other: the processor, and the GPU or all the GPUs together. While one of
 *  the two is not known, as when a GPU is asleep, there is only the other, and no total: it would drop for as long as
 *  that lasts. */
function both(host: Host): Pair | null {
  const { machine, fleet } = host
  const power = powerOf(machine)
  const [cpu, gpu] = [seriesOf(machine, 'cpuw'), seriesOf(machine, 'gpuw')]
  if (!power || power.cpu === null || power.gpu === null) return null
  const parts = [chart('cpuw', cpu ?? NOTHING, fleet, { ...WATTS, title: say('part.cpu'), now: power.cpu }), chart('gpuw', gpu ?? NOTHING, fleet, { ...WATTS, title: say(power.gpus), now: power.gpu })] as const
  // One on its own can have drawn more than both together when they are both known.
  const least = Math.max(...parts.map(({ top }) => top))
  const whole = chart('power', (cpu && gpu && seriesOf(machine, 'power')) ?? NOTHING, fleet, { ...WATTS, least, title: say('block.total'), now: power.total })
  return pairOf('power', parts, [{ tone: 'cpu' }, { tone: 'gpu' }], { title: say('block.watts'), why: whyOf(host), note: noteOf(oldOf(machine.system?.power?.ageMs)), whole })
}

/** What the only chip that says it draws, or the only ones. */
function one(host: Host): Chart | null {
  const power = powerOf(host.machine)
  if (!power) return null
  const only = power.cpu === null ? 'gpu' : 'cpu'
  const chip = say(only === 'gpu' ? power.gpus : 'part.cpu')
  // Of several GPUs one has not said it now: that there is only the processor's is told, and not that no other says it.
  const isLost = host.machine.system?.power?.gpusW === null
  const why = isLost ? '' : only === 'gpu' && power.gpus === 'part.gpus' ? say('why.power.gpus') : say('why.power.one', { chip })
  return chartOf(host, `${only}w`, { ...WATTS, title: say('block.watts'), why: say('why.power'), now: power[only], note: noteOf([say('note.only', { chip }), sentences(why, elsewhere(host))], oldOf(host.machine.system?.power?.ageMs)) })
}

export const power: PartView = {
  name: () => say('part.power'),
  has: ({ machine, guest }) => !guest && powerOf(machine) !== null,

  card(host) {
    const pair = both(host)
    const main = pair?.whole ?? one(host)
    if (!main) return null
    const { figure, note, told, range, top } = main
    // As in the table of the panel (sumsOf).
    const high = told && range && (!pair || told === longestOf(chartsOf(pair))) ? ([say('note.upTo', { value: range.high }), pair ? whyOf(host) : '', say('note.upTo', { value: watts(longestTo(top)) })] as const) : null
    const old = oldOf(host.machine.system?.power?.ageMs)
    return pair
      ? { figure, note: noteOf(high ?? ['', whyOf(host)], old), blocks: pairGraph(pair, { leads: true, under: 'now' }) }
      : { figure, note: noteOf(high, [note.text, note.why, note.most]), blocks: smallGraph(main) }
  },

  panel(host) {
    const pair = both(host)
    const blocks = pair ? pairGraph(pair, { height: 136 }) : graph(one(host), 136)
    // While what they all draw is not known, neither is what this would be the parts of.
    const each = powerOf(host.machine)?.gpu == null ? [] : wattsOfEach(host.machine)
    return { blocks: [...blocks, ...each, spendersOf(host)] }
  }
}
