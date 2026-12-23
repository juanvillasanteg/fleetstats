// How hot the chips are. The worker reads no limits, so a temperature is never a warning here.
import type { TempReading } from '../../../../src/model.ts'
import { degrees, degreesShort, split, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { note, oldNote, sentences, some, table, type Chip, type Host, type PartView } from '../view.ts'

const tempOf = ({ machine, guest }: Host): TempReading | null => {
  const temp = guest ? null : machine.system?.temp
  return temp && (temp.cpuC !== null || temp.gpuC !== null) ? temp : null
}

function chipsOf({ cpuC, gpuC }: TempReading, fahrenheit: boolean): Chip[] {
  const chip = (name: string, celsius: number | null): Chip[] => (celsius === null ? [] : [{ name, celsius, value: degreesShort(celsius, fahrenheit) }])
  return [...chip(say('part.cpu'), cpuC), ...chip(say('part.gpu'), gpuC)]
}

function sayTemperature({ cpuC, gpuC, gpuOff, cpuZone, ageMs }: TempReading, host: Host): string {
  const { fahrenheit } = host.fleet
  let which = ''
  if (cpuC !== null && gpuC !== null) which = say('say.temp.both', { cpu: degrees(cpuC, fahrenheit), gpu: degrees(gpuC, fahrenheit) })
  else if (gpuOff) which = say('say.temp.asleep')
  else if (host.machine.system?.gpu) which = say('say.temp.one', { chip: say(cpuC === null ? 'part.gpu' : 'part.cpu') })
  return sentences(which, cpuZone && say('say.temp.zone'), oldNote(ageMs))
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
    return { figure: split(degrees(hottest.celsius, host.fleet.fahrenheit)), note: hottest.name, say: sayTemperature(temp, host), blocks: [{ kind: 'chips', title: null, chips, large: false }] }
  },

  panel(host) {
    const temp = tempOf(host)
    if (!temp) return { say: say('say.notNow'), blocks: [] }
    const { cpuW = null, gpuW = null } = host.machine.system?.power ?? {}
    const { fahrenheit } = host.fleet
    return {
      say: sayTemperature(temp, host) || say('say.temp.one', { chip: say(temp.cpuC === null ? 'part.gpu' : 'part.cpu') }),
      blocks: [
        { kind: 'chips', title: say('block.nowTitle'), chips: chipsOf(temp, fahrenheit), large: true },
        table([
          [say('part.cpu'), some(temp.cpuC, (value) => degrees(value, fahrenheit))],
          [say('reading.draws', { chip: say('part.cpu') }), some(cpuW, watts)],
          [say('part.gpu'), some(temp.gpuC, (value) => degrees(value, fahrenheit))],
          [say('reading.draws', { chip: say('part.gpu') }), some(gpuW, watts)]
        ]),
        note(say('about.temperature'))
      ]
    }
  }
}
