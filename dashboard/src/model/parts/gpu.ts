// The graphics: its load, and its memory where it has its own or the system says what it borrows.
import type { GpuMemory, MachineView } from '../../../../src/model.ts'
import { degrees, gib, gibTotal, inWords, memoryTotal, percent, split, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { timeAt, toldOf } from '../history.ts'
import { chartOf, graph, joined, note, oldNote, sentences, smallGraph, some, table, type Block, type Chart, type Host, type PartView } from '../view.ts'

const GIB = 2 ** 30
/** A GPU this loaded is at work. */
const AT_WORK = 50
const UNUSED = 5
/** One that averages less than this is hardly used. */
const LIGHT = 15
/** Squares are easy to count up to here. */
const MOST_CELLS = 64

/** An Apple chip has one memory for everything: its GPU has none to show apart. */
export const isUnified = ({ host, system }: MachineView): boolean => host.platform === 'darwin' && !system?.gpu?.vram && (host.arch === 'arm64' || /^Apple/.test(host.cpuModel ?? ''))

const usage = (host: Host, title: string): Chart | null => chartOf(host, 'gpu', { title, now: host.machine.system?.gpu?.percent ?? null })

function sayGpu({ machine, fleet }: Host): string {
  const { period, now } = fleet
  const series = seriesOf(machine, 'gpu')
  const told = toldOf(series, period, now)
  const load = machine.system?.gpu?.percent
  if (load === undefined) return say('say.notNow')
  if (!series || !told) {
    if (load >= AT_WORK) return say('say.gpu.busy')
    return say(load < UNUSED ? 'say.gpu.idle' : 'say.gpu.some')
  }
  const time = inWords(told.ms)
  const [quiet, busy] = timeAt(series, [AT_WORK], told.ms, now) as [number, number]
  const high = percent(told.high)
  if (told.high < UNUSED) return say('say.unused', { time })
  if (busy < 60_000) return told.mean < LIGHT ? say('say.barely', { high }) : say('say.averages', { mean: percent(told.mean), high })
  // The number alone: "Busy for 21 of the last 30 minutes".
  return quiet < 60_000 ? say('say.allBusy', { time }) : say('say.busyFor', { some: Math.round(busy / 60_000), time })
}

/** What it does, and why it is at 0 and has no temperature, when it is at rest. */
function told(host: Host): string {
  const { gpu, temp } = host.machine.system ?? {}
  return sentences(sayGpu(host), gpu?.percent === 0 && temp?.gpuOff && say('say.temp.asleep'), oldNote(gpu?.ageMs))
}

/** Its video memory over time, in GB. */
function memoryGraph(host: Host, vram: GpuMemory): Block[] {
  const show = (value: number): string => say('unit.gb', { value: gib((value / 100) * vram.total) })
  const axis = (value: number): string => say('unit.gb', { value: gibTotal((value / 100) * vram.total) })
  return graph(chartOf(host, 'vram', { title: say('block.vram', { part: vramName(vram) }), show, axis, fills: true, now: (vram.used / vram.total) * 100 }))
}

const vramOf = ({ machine }: Host): GpuMemory | null => (machine.system?.gpu?.vram?.total ? machine.system.gpu.vram : null)
const vramName = (vram: GpuMemory | null | undefined): string => say(vram?.shared ? 'part.shared' : 'part.vram')

function kindOfMemory(machine: MachineView): string | null {
  const vram = machine.system?.gpu?.vram
  if (isUnified(machine)) return some(machine.memory?.total, (total) => say('reading.memory.unified', { size: memoryTotal(total) }))
  return vram?.total ? say(vram.shared ? 'reading.memory.shared' : 'reading.memory.own', { size: memoryTotal(vram.total) }) : null
}

export const gpu: PartView = {
  tone: 'gpu',
  name: () => say('part.gpu'),
  has: ({ machine }) => Boolean(machine.system?.gpu) || seriesOf(machine, 'gpu') !== null,

  card(host) {
    const { machine, guest, fleet } = host
    const { gpu, temp, power } = machine.system ?? {}
    const chart = usage(host, say('part.gpu'))
    const heat = guest ? [] : [some(temp?.gpuC, (value) => degrees(value, fleet.fahrenheit)), some(power?.gpuW, watts)]
    return { figure: chart?.figure ?? null, note: joined(heat) || (gpu?.vram?.shared || isUnified(machine) ? say('note.builtIn') : ''), say: told(host), blocks: smallGraph(chart) }
  },

  panel(host) {
    const { machine, guest, fleet } = host
    const { gpu, temp, power } = machine.system ?? {}
    const vram = vramOf(host)
    const laptop = machine.host.platform === 'win32' && machine.system?.battery?.present === true && !guest && typeof temp?.gpuC !== 'number'
    return {
      say: told(host),
      blocks: [
        ...graph(usage(host, say('block.usage')), 180),
        ...(guest ? [] : graph(chartOf(host, 'gpuw', { title: say('block.power', { chip: say('part.gpu') }), show: watts, least: 10, now: power?.gpuW }))),
        ...(vram ? memoryGraph(host, vram) : []),
        table([
          [say('reading.model'), modelName(gpu?.name)],
          [say('part.temperature'), guest ? null : some(temp?.gpuC, (value) => degrees(value, fleet.fahrenheit))],
          [say('reading.memory'), kindOfMemory(machine)]
        ]),
        ...(isUnified(machine) ? [note(say('about.unified'))] : []),
        ...(laptop ? [note(say('about.laptopGpu'))] : [])
      ]
    }
  }
}

export const vram: PartView = {
  tone: 'gpu',
  name: (host) => vramName(vramOf(host)),
  has: (host) => vramOf(host) !== null,

  /** What a GPU borrows is the computer's memory, which has a card already. */
  card(host) {
    const vram = vramOf(host)
    if (!vram || vram.shared) return null
    return { figure: split(say('unit.gb', { value: gib(vram.total - vram.used) })), note: say('note.freeOf', { total: memoryTotal(vram.total) }), say: sayVram(vram), blocks: [cellsOf(vram, null)] }
  },

  panel(host) {
    const vram = vramOf(host)
    if (!vram) return { say: say('say.notNow'), blocks: [] }
    return {
      say: sayVram(vram),
      blocks: [
        ...memoryGraph(host, vram),
        cellsOf(vram, say('block.gigabytes')),
        ...graph(usage(host, say('block.gpuUsage'))),
        table([
          [say('reading.use'), say('unit.gb', { value: gib(vram.used) })],
          [say('reading.free'), say('unit.gb', { value: gib(vram.total - vram.used) })],
          [say('reading.memory'), kindOfMemory(host.machine)],
          [say('reading.model'), modelName(host.machine.system?.gpu?.name)]
        ])
      ]
    }
  }
}

function sayVram(vram: GpuMemory): string {
  const full = vram.used / vram.total
  if (vram.shared) return say('say.vram.shared')
  if (full > 0.85) return say('say.vram.full')
  return say(full < 0.15 ? 'say.vram.empty' : 'say.vram.some')
}

/** A square for each GB, or for each few where there would be too many to look at. */
function cellsOf({ used, total }: GpuMemory, title: string | null): Block {
  const size = GIB * Math.max(1, Math.ceil(total / GIB / MOST_CELLS))
  return { kind: 'cells', title, note: title ? say('note.ofTotal', { used: gib(used), total: memoryTotal(total) }) : '', count: Math.max(1, Math.round(total / size)), used: used / size, full: (used / total) * 100 }
}
