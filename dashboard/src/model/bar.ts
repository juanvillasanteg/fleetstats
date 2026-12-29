// The hosts of the status bar as the settings show them: a sample of what it says, the row of each chosen one and those
// that can be added. The sample is written by who writes the item (src/bar-text.ts), with invented figures.
import { barNameIn, barNameOf, barParts, gpuText, joined, withName } from '../../../src/bar-text.ts'
import type { MachineView } from '../../../src/model.ts'
import { barHosts, BAR_HOSTS_MAX, type BarHost } from '../../../src/status-bar-shows.ts'
import { say } from '../text/index.ts'
import { label, seriesOf, systemOf, type System } from './fleet.ts'

type Listed = {
  id: string
  name: string
  /** Null when it is not known, or it is not there. */
  system: System | null
  /** Beside its name: that it is a WSL, whose name can be that of its Windows. */
  tag: string
}
export type BarRow = Listed & {
  /** Orca does not have it now. */
  gone: boolean
  /** Whether its GPU is said; null for one that does not tell how busy it is, or is not there to. */
  gpu: boolean | null
  /** The name it was given for the bar, if any, and what it goes by there without that: nothing, this computer. */
  called: string | undefined
  own: string
}

const listedAs = (machine: MachineView): Listed => {
  const isThis = machine.kind === 'local'
  return { id: machine.id, name: isThis ? say('host.tag.local') : label(machine), system: systemOf(machine), tag: !isThis && machine.host.wsl ? say('host.tag.wsl.alone') : '' }
}
/** Whether a host tells how busy its GPU is, now or a moment ago: of several, the first, as in the overview. */
const tellsGpu = (machine: MachineView): boolean => Boolean(machine.system?.gpu) || seriesOf(machine, 'gpu') !== null

/** The chosen ones, in their order. `listed`: Orca has said which hosts it has, so one that is not there is missing. */
export const rowsIn = (chosen: readonly BarHost[], machines: readonly MachineView[], listed: boolean): BarRow[] =>
  chosen.map(({ id, gpu = false, name, was }) => {
    const machine = machines.find((one) => one.id === id)
    if (!machine) return { id, name: was ?? name ?? say('host.tag.remote'), system: null, tag: '', gone: listed, gpu: null, called: name, own: was ?? '' }
    return { ...listedAs(machine), gone: false, gpu: gpu || tellsGpu(machine) ? gpu : null, called: name, own: barNameOf(machine)?.short ?? '' }
  })

/** The other hosts there are, while one more can be chosen. */
export const addableTo = (chosen: readonly BarHost[], machines: readonly MachineView[]): Listed[] =>
  chosen.length < BAR_HOSTS_MAX ? machines.filter(({ id }) => !chosen.some((one) => one.id === id)).map(listedAs) : []

/** `chosen` and one more. Its name is kept too, to say which one it is while it is not there. */
export const withHost = (chosen: readonly BarHost[], { id, name }: Listed): BarHost[] => barHosts([...chosen, { id, was: id === 'local' ? '' : name }])

/** `chosen` with something of one of them changed: `false` or an empty name takes it out. */
export const changed = (chosen: readonly BarHost[], id: string, change: { gpu?: boolean; name?: string }): BarHost[] => barHosts(chosen.map((one) => (one.id === id ? { ...one, ...change } : one)))

/** The CPU, the memory and the GPU of the first one, and of the second. */
const FIGURES = [['34%', '61%', '12%'], ['64%', '48%', '97%']] as const

/** What the item says of the chosen ones, each apart, when no host is over a limit. None, with none chosen. */
export function sampleOf(chosen: readonly BarHost[], machines: readonly MachineView[]): string[] {
  const there = chosen.flatMap((one) => machines.filter(({ id }) => id === one.id).map((machine) => ({ one, machine })))
  const said = barParts(there.map(({ one, machine }, i) => {
    const gpu = one.gpu === true && tellsGpu(machine)
    const [cpu, memory, load] = FIGURES[i]!
    return { name: barNameOf(machine, one.name), says: joined([cpu, memory, gpu && gpuText(load)]), gpu }
  }))
  return chosen.length && !said.length ? ['FleetStats'] : said
}

/** What it says of all of them. */
export function sampleOfAll(chosen: readonly BarHost[], machines: readonly MachineView[]): string[] {
  const busiest = machines.find(({ kind }) => kind === 'remote') ?? machines[0]
  if (!busiest) return []
  return [withName(barNameIn(busiest, chosen), (name) => joined([say('settings.statusBar.hosts', { count: machines.length }), `${name} CPU 64%`]))]
}
