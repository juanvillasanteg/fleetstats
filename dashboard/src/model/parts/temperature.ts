// How hot the chips are. The worker reads no limits, so a temperature is never a warning here.
import type { TempReading } from '../../../../src/model.ts'
import { degrees, degreesShort, split } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { noteOf, oldOf, type Chip, type Host, type Note, type PartView } from '../view.ts'

const tempOf = ({ machine, guest }: Host): TempReading | null => {
  const temp = guest ? null : machine.system?.temp
  return temp && (temp.cpuC !== null || temp.gpuC !== null) ? temp : null
}

function chipsOf({ cpuC, gpuC }: TempReading, fahrenheit: boolean): Chip[] {
  const chip = (name: string, celsius: number | null): Chip[] => (celsius === null ? [] : [{ name, celsius, value: degreesShort(celsius, fahrenheit) }])
  return [...chip(say('part.cpu'), cpuC), ...chip(say('part.gpu'), gpuC)]
}

/** What the CPU's was read with, when it is not a sensor of its own. */
export const sensorOf = (temp: TempReading | null | undefined): readonly [string, string] | null => (temp?.cpuZone && temp.cpuC !== null ? [say('note.zone'), say('why.zone')] : null)

/** Why there is only one, when there could be two, and what is not as it seems. */
function aside(temp: TempReading, { machine }: Host): Note {
  const only = temp.cpuC === null ? 'part.gpu' : temp.gpuC === null && machine.system?.gpu ? 'part.cpu' : null
  return noteOf(oldOf(temp.ageMs), temp.gpuOff ? [say('note.gpuAsleep'), say('why.asleep')] : only && [say('note.only', { chip: say(only) }), say('why.temp.one', { chip: say(only) })], sensorOf(temp))
}

export const temperature: PartView = {
  tone: 'rest',
  name: () => say('part.temperature'),
  has: (host) => tempOf(host) !== null,

  card(host) {
    const temp = tempOf(host)
    if (!temp) return null
    const chips = chipsOf(temp, host.fleet.fahrenheit)
    const hottest = chips.reduce((a, b) => (b.celsius > a.celsius ? b : a))
    const note = aside(temp, host)
    return { figure: split(degrees(hottest.celsius, host.fleet.fahrenheit)), note: note.text ? note : noteOf(hottest.name), blocks: [{ kind: 'chips', chips, large: false }] }
  },

  panel(host) {
    const temp = tempOf(host)
    return temp && { blocks: [{ kind: 'chips', title: noteOf([say('block.nowTitle'), say('why.temperature')]), note: aside(temp, host), chips: chipsOf(temp, host.fleet.fahrenheit), large: true }] }
  }
}
