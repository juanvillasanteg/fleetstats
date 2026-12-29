// A host as its card on the overview shows it. Whatever is not read is left out: a card with no
// GPU, no temperature or no battery is a card with fewer things, never one with holes.
import { disksOf, lowOf } from '../../../src/disk-room.ts'
import type { BatteryReading, MachineView } from '../../../src/model.ts'
import type { Spec } from '../charts/plan.ts'
import { NOTHING } from '../charts/slots.ts'
import { degrees, diskSize, memoryOf as usedOf, speed, watts } from '../text/figures.ts'
import { figure, say, type Key } from '../text/index.ts'
import { moreOf, type Way } from './add.ts'
import type { Age } from './coming.ts'
import { label, modelName, parentOf, seriesOf, systemOf, tagOf, userAndSystemOf, type Fleet, type Machine, type System } from './fleet.ts'
import type { Read } from './graph.ts'
import { troubleStory, troubleTitle } from './ssh.ts'
import { isAlarming, isRead, limitOf, memoryOf, statusOf, type Level } from './status.ts'
import { asideOf, howOf, lastWords } from './story.ts'
import { joined, some, type Note } from './view.ts'

/** Everything a host can have, in the order it is listed. Each one has its panel. */
export const PARTS = ['cpu', 'processes', 'memory', 'gpu', 'temperature', 'power', 'network', 'disk', 'battery', 'system'] as const
export type Part = (typeof PARTS)[number]

/** One component with its history. */
export type Graph = Spec & {
  part: 'cpu' | 'gpu' | 'memory'
  name: string
  /** Null when only its history is known. */
  now: number | null
  /** Its figure is over a limit. */
  red: boolean
  /** The line under the graph. */
  note: string
  /** What it is made of, from the bottom up: what the programs take of the processor and what the system does, for a
   *  host that tells them apart. */
  parts?: readonly Pick<Spec, 'series' | 'now'>[]
}
/** One figure with its name, and how full it is where it is something that fills up. `part` is the
 *  component it belongs to: a GPU has its memory in its own panel. `red`: it is over a limit. */
export type Fact = { id: 'disk' | 'vram' | 'network'; part: Part; name: string; value: string; full: number | null; red?: true }
export type Battery = { percent: number; plugged: boolean; low: boolean; words: string }

export type Card = {
  id: string
  name: string
  /** Its system, for its icon, and what else there is to say of what it is. */
  system: System | null
  tag: string
  /** It has readings to show. */
  live: boolean
  /** For how long the first of them have been on their way, if they are. */
  coming: Age | null
  level: Level
  /** How it is, in a word, and why. */
  how: Note
  alarm: boolean
  /** Beside the word, when its figures are not of now or something is wrong. */
  aside: string
  /** What it was doing when last read, for a host that is not. */
  last: string | null
  graphs: Graph[]
  /** The figures under the graphs, each under the one in the same place. */
  facts: (Fact | null)[]
  watts: { value: string; words: string } | null
  battery: Battery | null
  /** How to see more of it, if there is more. */
  ways: Way[]
}

const LOW_BATTERY = 20

/** A GPU's name where there is little room: "RTX 4080", "Iris Xe". */
export const gpuName = (name: string | null | undefined): string | null =>
  modelName(name)?.replace(/^(?:NVIDIA |AMD |Intel |Apple )?(?:GeForce )?/i, '').replace(/ Graphics$/i, '') || null

/** The watts its chips say they draw; null where none says. Never the draw at the wall. Those of its GPUs are of all
 *  that say them, and not known while one of them does not. `gpus`: what they are called, as one or as several. */
export function powerOf(machine: MachineView): { cpu: number | null; gpu: number | null; total: number; gpus: 'part.gpu' | 'part.gpus' } | null {
  const { cpuW = null, gpuW = null, gpusW } = machine.system?.power ?? {}
  const gpu = gpusW === undefined ? gpuW : gpusW
  // The first one may be one that does not say them.
  const areSeveral = gpusW !== undefined && (gpuW !== null || (machine.system?.gpus ?? []).filter(({ watts }) => watts !== undefined).length > 1)
  return cpuW === null && gpu === null ? null : { cpu: cpuW, gpu, total: (cpuW ?? 0) + (gpu ?? 0), gpus: areSeveral ? 'part.gpus' : 'part.gpu' }
}

/** One that takes from outside is plugged in, also where its host does not say so. */
export const isPlugged = ({ source, state }: BatteryReading): boolean => source === 'ac' || state === 'charging' || state === 'charged'

export function batteryOf(reading: BatteryReading | null | undefined): Battery | null {
  if (!reading?.present || reading.percent === null) return null
  const plugged = isPlugged(reading)
  return { percent: Math.round(reading.percent), plugged, low: !plugged && reading.percent <= LOW_BATTERY, words: say(batteryState(reading.state, plugged)) }
}

function batteryState(state: BatteryReading['state'], plugged: boolean): Key {
  if (state === 'charging') return 'note.charging'
  if (state === 'charged') return 'note.charged'
  return plugged ? 'note.plugged' : 'note.onBattery'
}

function graphsOf(machine: Machine, guest: boolean, fleet: Fleet): Graph[] {
  const { system, cpu, health, host } = machine
  const temp = guest ? null : system?.temp
  const power = guest ? null : system?.power
  const heat = (celsius: number | null | undefined): string | null => some(celsius, (value) => degrees(value, fleet.fahrenheit))
  const graphs: Graph[] = []

  const load = seriesOf(machine, 'tot')
  if (cpu.percent !== null || load) {
    const estimated = cpu.source === 'load'
    const cores = some(host.cores ?? cpu.perCore?.length, (count) => say('note.cores', { count }))
    const parts = userAndSystemOf(machine, fleet)
    graphs.push({
      part: 'cpu', name: say('part.cpu'), now: cpu.percent, red: isAlarming(health.cpu), alarm: isAlarming(health.cpu), limit: limitOf(machine, 'cpu', fleet.thresholds),
      series: load ?? NOTHING, top: 100, fills: false, ...(parts && { parts }),
      note: joined(estimated ? [say('note.estimated'), cores] : [heat(temp?.cpuC), some(power?.cpuW, watts)]) || (cores ?? '')
    })
  }

  const gpu = system?.gpu
  const busy = seriesOf(machine, 'gpu')
  if (gpu || busy) {
    graphs.push({
      part: 'gpu', name: say('part.gpu'), now: gpu?.percent ?? null, red: false, alarm: false, limit: null,
      series: busy ?? NOTHING, top: 100, fills: false,
      note: joined([heat(temp?.gpuC), some(power?.gpuW, watts)]) || (gpuName(gpu?.name) ?? '')
    })
  }

  const memory = memoryOf(machine)
  if (memory) {
    graphs.push({
      part: 'memory', name: say('part.memory'), now: memory.percent, red: isAlarming(health.memory), alarm: isAlarming(health.memory), limit: limitOf(machine, 'memory', fleet.thresholds),
      series: seriesOf(machine, 'mem') ?? NOTHING, top: 100, fills: true,
      // What Orca reads of a Mac is its memory pressure, which is not memory in use.
      note: memory.kind === 'pressure' ? say('note.pressure') : usedOf(memory.used, memory.total)
    })
  }
  return graphs
}

/** The disk that it runs from or, by its name, the one with the least room of those that are nearly full. */
function diskOf(machine: MachineView, guest: boolean): Fact | null {
  const [low] = lowOf(disksOf(machine))
  if (low) return { id: 'disk', part: 'disk', name: low.isMain ? say('part.disk') : low.name!, value: say('note.free', { size: diskSize(low.free) }), full: (1 - low.free / low.total) * 100, red: true }
  const disk = machine.system?.disk
  if (!disk?.totalBytes || disk.usedBytes === null) return null
  const name = say('part.disk')
  // A WSL's disk is a file on its computer's: how full it is says nothing, until it is nearly full.
  if (guest) return { id: 'disk', part: 'disk', name, value: say('note.used', { size: diskSize(disk.usedBytes) }), full: null }
  return { id: 'disk', part: 'disk', name, value: say('note.free', { size: diskSize(disk.totalBytes - disk.usedBytes) }), full: (disk.usedBytes / disk.totalBytes) * 100 }
}

function vramOf(machine: MachineView): Fact | null {
  const vram = machine.system?.gpu?.vram
  if (!vram?.total) return null
  return { id: 'vram', part: 'gpu', name: say(vram.shared ? 'part.shared' : 'part.vram'), value: usedOf(vram.used, vram.total), full: (vram.used / vram.total) * 100 }
}

function networkOf(machine: MachineView): Fact | null {
  const net = machine.system?.net
  if (!net) return null
  return { id: 'network', part: 'network', name: say('part.network'), value: say('note.flow', { down: some(net.rxBytesPerSec, speed) ?? '–', up: some(net.txBytesPerSec, speed) ?? '–' }), full: null }
}

/** Each figure goes under the graph it is about: the disk first, the video memory under its GPU,
 *  the network last. */
function factsOf(machine: MachineView, guest: boolean, graphs: readonly Graph[]): (Fact | null)[] {
  const under = { cpu: diskOf(machine, guest), gpu: vramOf(machine), memory: networkOf(machine) }
  const facts = graphs.length > 1 ? graphs.map((graph) => under[graph.part]) : [under.cpu, under.memory].filter((fact) => fact !== null)
  return facts.some(Boolean) ? facts : []
}

export function cardOf(machine: Machine, fleet: Fleet, coming: Age | null = null): Card {
  const status = statusOf(machine)
  const how = howOf(machine, fleet)
  const troubled = troubleStory(machine)
  const live = isRead(machine)
  const guest = parentOf(machine, fleet.machines) !== null
  const graphs = live ? graphsOf(machine, guest, fleet) : []
  const power = live && !guest ? powerOf(machine) : null
  return {
    id: machine.id,
    name: label(machine),
    system: systemOf(machine),
    tag: tagOf(machine, fleet.machines),
    live,
    coming,
    level: status.level,
    how: troubled ? { ...how, why: troubled } : how,
    alarm: status.alarm,
    aside: troubleTitle(machine) ?? asideOf(machine, fleet),
    last: live || machine.online ? null : lastWords(machine),
    graphs,
    facts: live ? factsOf(machine, guest, graphs) : [],
    watts: power && {
      value: watts(power.total),
      words: joined([some(power.cpu, (value) => `${say('part.cpu')} ${watts(value)}`), some(power.gpu, (value) => `${say(power.gpus)} ${watts(value)}`)])
    },
    battery: live && !guest ? batteryOf(machine.system?.battery) : null,
    ways: moreOf(machine, fleet.now)?.ways ?? []
  }
}

/** What is drawn of a graph: its parts, if it has them, on its own scale and red when it is, and last the whole. */
export const specsOf = (graph: Graph): readonly Spec[] => [...(graph.parts ?? []).map((part) => ({ ...graph, ...part })), graph]

/** A graph's figure and the line under it, now or in the stretch being read: those of the whole. */
export function shown(graph: Graph, reads: readonly Read[] | null): { figure: string; note: string; red: boolean } {
  const read = reads?.at(-1)
  const value = read ? read.value : graph.now
  return {
    figure: value === null ? '–' : figure(Math.round(value)),
    note: read ? read.when : graph.note,
    red: read ? graph.limit !== null && value !== null && value >= graph.limit : graph.red
  }
}
