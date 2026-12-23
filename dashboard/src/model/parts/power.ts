// The watts the chips say they draw, and what makes them.
import { inWords, percent, split, wattHours, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { powerOf } from '../host.ts'
import { seriesOf } from '../fleet.ts'
import { toldOf, totalOf } from '../history.ts'
import { heaviest, type Processes } from '../processes.ts'
import { chartOf, graph, note, oldNote, sentences, table, type Block, type Host, type PartView, type Tube } from '../view.ts'

const NAMED = 8
/** Joules in a watt-hour. */
const HOUR_S = 3_600

/** What has been used, and in how much time. */
function energyOf({ machine, fleet }: Host): { energy: string; time: string } | null {
  const series = seriesOf(machine, 'power')
  const told = toldOf(series, fleet.period, fleet.now)
  return series && told ? { energy: wattHours(totalOf(series, told.ms, fleet.now) / HOUR_S), time: inWords(told.ms) } : null
}

/** Who weighs most on the energy. Only a Mac measures it: elsewhere it is each one's share of the
 *  processor, which is most of what makes a computer draw. */
export function energyBlock(processes: Processes): Block {
  const by = processes.hasEnergy ? 'energy' : 'cpu'
  return { kind: 'heaviest', title: say('block.energy'), note: say('block.now'), by, groups: heaviest(processes, by, NAMED), processes, about: by === 'cpu' && !processes.why ? say('about.energy.estimated') : null }
}

function sayPower(host: Host, { cpu, gpu, total }: NonNullable<ReturnType<typeof powerOf>>): string {
  const used = energyOf(host)
  const share = cpu !== null && gpu !== null && total > 0 ? percent((gpu / total) * 100) : null
  let words: string
  if (used) words = share ? say('say.energy.gpu', { ...used, share }) : say('say.energy', used)
  else words = share ? say('say.power.gpu', { share }) : say('say.power.one', { chip: say(cpu === null ? 'part.gpu' : 'part.cpu') })
  return sentences(words, oldNote(host.machine.system?.power?.ageMs))
}

export const power: PartView = {
  tone: 'rest',
  name: () => say('part.power'),
  has: ({ machine, guest }) => !guest && powerOf(machine) !== null,

  card(host) {
    const { machine, fleet } = host
    const power = powerOf(machine)
    if (!power) return null
    const told = toldOf(seriesOf(machine, 'power'), fleet.period, fleet.now)
    const high = Math.max(power.total, told?.high ?? 0, 1)
    const tube = (name: string, value: number | null): Tube[] => (value === null ? [] : [{ name, full: (value / high) * 100, value: watts(value) }])
    return {
      figure: split(watts(power.total)),
      note: told ? say('note.upTo', { value: watts(high) }) : '',
      say: sayPower(host, power),
      blocks: [{ kind: 'tubes', title: null, note: '', tubes: [...tube(say('part.cpu'), power.cpu), ...tube(say('part.gpu'), power.gpu)] }]
    }
  },

  panel(host) {
    const power = powerOf(host.machine)
    if (!power) return { say: say('say.notNow'), blocks: [] }
    const both = power.cpu !== null && power.gpu !== null
    const watt = (name: 'power' | 'cpuw' | 'gpuw', title: string, now: number | null): Block[] => (now === null ? [] : graph(chartOf(host, name, { title, show: watts, least: 10, now })))
    const used = energyOf(host)
    return {
      say: sayPower(host, power),
      blocks: [
        ...(both ? watt('power', say('block.power.both'), power.total) : []),
        ...watt('cpuw', say('part.cpu'), power.cpu),
        ...watt('gpuw', say('part.gpu'), power.gpu),
        energyBlock(host.processes),
        ...(used ? [table([[say('reading.energy', { time: used.time }), used.energy]])] : []),
        note(say('about.power'))
      ]
    }
  }
}
