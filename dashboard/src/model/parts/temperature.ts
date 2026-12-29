// How hot the chips are, and have been. The worker reads no limits, so a temperature is never a warning
// here, nor has a colour that goes by how high it is.
import type { TempReading } from '../../../../src/model.ts'
import { degrees, degreesShort } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { seriesOf } from '../fleet.ts'
import { asleep as atRest, chart, graph, noteOf, oldOf, smallGraph, type Chart, type Host, type Note, type PartView } from '../view.ts'

const HEIGHT = 84
/** Its graph goes from 20 to 100 °C, or as far as it has got: from zero, all would look the same. */
const FOOT = 20
const LEAST = 80

const tempOf = ({ machine, guest }: Host): TempReading | null => {
  const temp = guest ? null : machine.system?.temp
  return temp && (temp.cpuC !== null || temp.gpuC !== null) ? temp : null
}

/** What the CPU's was read with, when it is not a sensor of its own. */
export const sensorOf = (temp: TempReading | null | undefined): readonly [string, string] | null => (temp?.cpuZone && temp.cpuC !== null ? [say('note.zone'), say('why.zone')] : null)

/** Why there is only one chip, when there could be two. */
function onlyOf({ machine }: Host, temp: TempReading): readonly [string, string] | null {
  const only = temp.cpuC === null ? 'part.gpu' : machine.system?.gpu ? 'part.cpu' : null
  return only && [say('note.only', { chip: say(only) }), say('why.temp.one', { chip: say(only) })]
}

/** One chip over time. While the GPU is asleep it has no figure, and a hole. */
function chipOf({ machine, fleet }: Host, temp: TempReading, which: 'cpu' | 'gpu'): Chart | null {
  const celsius = temp[`${which}C`]
  const asleep = which === 'gpu' && celsius === null && temp.gpuOff === true
  const series = seriesOf(machine, `${which}t`)
  if (celsius === null && !asleep && !series) return null
  return chart(`${which}t`, series ?? { t: machine.history.t, v: [] }, fleet, {
    title: say(`part.${which}`),
    why: say('why.temperature'),
    note: noteOf(asleep && atRest(), which === 'cpu' && sensorOf(temp)),
    now: celsius,
    foot: FOOT,
    least: LEAST,
    boundless: true,
    show: (value) => degrees(value, fleet.fahrenheit),
    axis: (value) => degreesShort(value, fleet.fahrenheit)
  })
}
const chipsOf = (host: Host, temp: TempReading): Chart[] => (['cpu', 'gpu'] as const).flatMap((which) => chipOf(host, temp, which) ?? [])

/** What goes beside the figure of a chip that has a card for itself: how old it is, that there is no other one,
 *  and what is not as it seems. */
const aside = (host: Host, temp: TempReading, chips: readonly Chart[], { note }: Chart): Note => noteOf(oldOf(temp.ageMs), chips.length < 2 && onlyOf(host, temp), [note.text, note.why, note.most])

export const temperature: PartView = {
  name: () => say('part.temperature'),
  has: (host) => tempOf(host) !== null,

  card(host) {
    const temp = tempOf(host)
    if (!temp) return null
    const chips = chipsOf(host, temp)
    const [first, second] = chips
    if (second) return { figure: null, note: noteOf(oldOf(temp.ageMs)), blocks: [{ kind: 'rows', charts: chips }] }
    const [{ text, why, most = text }, { figure, title }] = [aside(host, temp, chips, first!), first!]
    // With nothing else to say, which chip it is.
    return { figure, note: noteOf([text || title.text, why, most || title.text]), blocks: smallGraph(first!) }
  },

  panel(host) {
    const temp = tempOf(host)
    const chips = temp && chipsOf(host, temp)
    return chips && { blocks: chips.flatMap((chip) => graph({ ...chip, note: aside(host, temp, chips, chip) }, HEIGHT)) }
  }
}
