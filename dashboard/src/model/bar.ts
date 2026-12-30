// The hosts of the status bar as the settings show them: a sample of what it says, the row of each one in it and what can
// be added. The sample is written by who writes the item (src/bar-text.ts), with invented figures.
import { barParts, joined, nameInBar } from '../../../src/bar-text.ts'
import type { MachineView } from '../../../src/model.ts'
import { barHosts, BAR_HOSTS_MAX, BUSIEST, hostsNow, onceEach, thereAs, type BarHost } from '../../../src/status-bar-shows.ts'
import { capital, say } from '../text/index.ts'
import { isThrough, label, seriesOf, systemOf, tagOf, type System } from './fleet.ts'

export type Listed = {
  /** BUSIEST, or a host's. */
  id: string
  name: string
  /** Beside its name, smaller: that it is a WSL, whose name can be that of its Windows; for a Windows that is read through
   *  one, which that is; what it goes by in the rest of the panel, where it has another name in the bar; or which ones the
   *  busiest is of. */
  aside: string
  /** Null when it is not known, or it is not there. */
  system: System | null
}
export type BarRow = Listed & {
  /** Orca does not have it now. */
  gone: boolean
  /** Whether its GPU is said; null for one that does not tell how busy it is, or is not there to. */
  gpu: boolean | null
  /** The name it was given for the bar, if any, and what it goes by there without that: nothing, this computer. Null for
   *  the busiest, which goes by that of whichever it is. */
  naming: { called: string | undefined; own: string } | null
}

const listedAs = (machine: MachineView, machines: readonly MachineView[]): Listed => {
  const isThis = machine.kind === 'local'
  const aside = isThrough(machine) ? tagOf(machine, machines) : !isThis && (machine.host.wsl || machine.wsl) ? say('host.tag.wsl.alone') : ''
  return { id: machine.id, name: isThis ? say('host.tag.local') : label(machine), system: systemOf(machine), aside }
}
const busiest = (hasOthers: boolean): Listed => ({ id: BUSIEST, name: capital(say('settings.statusBar.busiest')), aside: hasOthers ? say('settings.statusBar.busiest.others') : '', system: null })
/** Whether a host tells how busy its GPU is, now or a moment ago: of several, the first, as in the overview. */
const tellsGpu = (machine: MachineView): boolean => Boolean(machine.system?.gpu) || seriesOf(machine, 'gpu') !== null

/** Those in the bar, in their order and once each. `listed`: Orca has said which hosts it has, so one that is not there is
 *  missing. One that has turned out to be another is shown as that one, and goes on being kept by its own id. */
export function rowsIn(kept: readonly BarHost[], machines: readonly MachineView[], listed: boolean): BarRow[] {
  const chosen = onceEach(kept, machines)
  return chosen.map(({ id, gpu = false, name, was = '' }) => {
    if (id === BUSIEST) return { ...busiest(chosen.length > 1), gone: false, gpu: null, naming: null }
    const machine = thereAs(machines, id)
    // This computer is always there, but for a moment as the panel opens.
    const as = machine ? listedAs(machine, machines) : { id, name: id === 'local' ? say('host.tag.local') : was || name || say('host.tag.remote'), aside: '', system: null }
    return {
      ...as,
      id,
      ...(name && name !== as.name && { name, aside: as.name }),
      gone: !machine && listed && id !== 'local',
      gpu: machine && (gpu || tellsGpu(machine)) ? gpu : null,
      naming: { called: name, own: machine ? (nameInBar(machine, { id: machine.id })?.short ?? '') : was }
    }
  })
}

/** What else there is for the bar, while there is room in it: the busiest first, where there is another host to tell it
 *  from. */
export function addableTo(kept: readonly BarHost[], machines: readonly MachineView[]): Listed[] {
  const chosen = hostsNow(kept, machines)
  if (chosen.length >= BAR_HOSTS_MAX) return []
  return [...(machines.length > 1 ? [busiest(false)] : []), ...machines.map((machine) => listedAs(machine, machines))].filter(({ id }) => !chosen.some((one) => one.id === id))
}

/** `chosen` and one more. Its name is kept too, to say which one it is while it is not there. */
export const withHost = (chosen: readonly BarHost[], { id, name }: Listed): BarHost[] => barHosts([...chosen, { id, was: id === 'local' ? '' : name }])

/** `chosen` with something of one of them changed: `false` or an empty name takes it out. */
export const changed = (chosen: readonly BarHost[], id: string, change: { gpu?: boolean; name?: string }): BarHost[] => barHosts(chosen.map((one) => (one.id === id ? { ...one, ...change } : one)))

/** The CPU, the memory and the GPU of the first one, and of the second. */
const FIGURES = [['34%', '61%', '12%'], ['64%', '48%', '97%']] as const

/** What the item says of those in the bar, each apart, when no host is over a limit. None, with none. */
export function sampleOf(kept: readonly BarHost[], machines: readonly MachineView[]): string[] {
  const chosen = hostsNow(kept, machines)
  const others = machines.filter(({ id }) => !chosen.some((one) => one.id === id))
  // Which one it is changes with each reading, and the sample does not: any other will do.
  const example = others.find(({ kind }) => kind === 'remote') ?? others[0]
  const there = chosen.flatMap((one) => {
    const machine = one.id === BUSIEST ? example : machines.find(({ id }) => id === one.id)
    return machine ? [{ one, machine }] : []
  })
  const said = barParts(there.map(({ one, machine }, i) => {
    const [cpu, memory, load] = FIGURES[i]!
    const { gpu = false } = one
    return { name: nameInBar(machine, one), says: joined([cpu, memory, gpu && tellsGpu(machine) && load]), gpu }
  }))
  return chosen.length && !said.length ? [say('settings.about.name')] : said
}
