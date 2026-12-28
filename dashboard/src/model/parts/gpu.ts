// The graphics: its load, and its memory where it has its own or the system says what it borrows. Of several,
// the first is told of as the only one of any other host, and the rest, each by itself, after it.
import type { MachineView, OtherGpu } from '../../../../src/model.ts'
import { degrees, gib, inUse, memoryChange, memoryTotal, memoryUsed, percent, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { gpuName } from '../host.ts'
import { asleep, chartOf, graph, knownOf, noteOf, notNow, oldOf, smallGraph, some, table, type Block, type CardView, type Chart, type Host, type OtherRow, type PanelView, type PartView, type Row } from '../view.ts'

const HEIGHT = 110
/** Of each of several. */
const EACH = 84

/** An Apple chip has one memory for everything: its GPU has none to show apart. */
export const isUnified = ({ host, system }: MachineView): boolean => host.platform === 'darwin' && !system?.gpu?.vram && (host.arch === 'arm64' || /^Apple/.test(host.cpuModel ?? ''))

/** `hot`: with its temperature beside it, where that is not told apart. */
function usage({ machine, guest, fleet }: Host, laptop = false, hot = true): Chart | null {
  const { gpu, temp } = machine.system ?? {}
  // Beside no figure there is only why there is none.
  const note = gpu
    ? noteOf(oldOf(gpu.ageMs), gpu.percent === 0 && temp?.gpuOff && asleep(), guest || !hot ? null : some(temp?.gpuC, (value) => degrees(value, fleet.fahrenheit)), laptop && [say('note.noHeat'), say('why.laptopGpu')])
    : notNow()
  return chartOf({ machine, fleet }, 'gpu', { title: say('block.usage'), note, now: gpu?.percent ?? null })
}

/** What is in use of its memory, or of what it borrows, over time. `size` is how that is written. */
function memory({ machine, fleet }: Host, size = (bytes: number): string => say('unit.gb', { value: gib(bytes) })): Chart | null {
  const vram = machine.system?.gpu?.vram
  if (!vram?.total) return null
  const sized = (size: (bytes: number) => string) => (value: number): string => size((value / 100) * vram.total)
  return chartOf({ machine, fleet }, 'vram', {
    title: say(vram.shared ? 'part.shared' : 'part.vram'),
    why: vram.shared && say('why.shared'),
    note: noteOf(say('note.ofAll', { total: memoryTotal(vram.total) })),
    show: sized(size),
    axis: sized(memoryTotal),
    now: (vram.used / vram.total) * 100,
    change: sized(memoryChange)
  })
}

const othersOf = ({ system }: MachineView): readonly OtherGpu[] => system?.gpus ?? []

/** What each GPU of a host is called, the first one first. With a number, by its place, where that is what tells
 *  it from another: two of the same name, or one that does not say it. */
function namesOf(machine: MachineView): string[] {
  const names = [machine.system?.gpu, ...othersOf(machine)].map((one) => gpuName(one?.name))
  return names.map((name, i) => {
    const number = i + 1
    if (name === null) return say('gpu.unnamed', { number })
    return names.filter((other) => other === name).length > 1 ? say('gpu.numbered', { number, name }) : name
  })
}

/** A graph of one of several, which says which it is of to who does not see where it is. */
const graphOf = (name: string, chart: Chart): Chart => ({ ...chart, spoken: say('gpu.graph', { gpu: name, graph: chart.title.text }) })

/** The host with this GPU as its first and only one. */
function through(host: Host, { id, celsius, watts, asleep: isAsleep, ...reading }: OtherGpu): Host {
  const { machine, gpus } = host
  const temp = { cpuC: null, gpuC: celsius ?? null, ...(isAsleep && { gpuOff: true as const }) }
  return { ...host, machine: { ...machine, history: { t: [], cpu: [], mem: [] }, past: undefined, ...gpus.get(id), system: { ...machine.system!, gpu: reading, temp, power: { cpuW: null, gpuW: watts ?? null } } } }
}

/** What a GPU gives besides how busy it is. Its memory is not here where it has a graph (`isDrawn`). */
function rowsOf({ machine, guest, fleet }: Host, isDrawn: boolean): Row[] {
  const { gpu, temp, power } = machine.system ?? {}
  return knownOf([
    [say(gpu?.vram?.shared ? 'part.shared.long' : 'part.memory'), !isDrawn && some(gpu?.vram, inUse)],
    [say('part.temperature'), guest ? null : some(temp?.gpuC, (value) => degrees(value, fleet.fahrenheit))],
    [say('part.power'), guest ? null : some(power?.gpuW, watts)]
  ])
}

/** What each GPU of several draws, by its name; nothing unless more than one says it. */
export function wattsOfEach(machine: MachineView): Block[] {
  const names = namesOf(machine)
  const rows = [machine.system?.power?.gpuW, ...othersOf(machine).map((other) => other.watts)].map((drawn, i) => [names[i]!, some(drawn, watts)] as const)
  return knownOf(rows).length > 1 ? table(rows, noteOf(say('part.gpus')), true) : []
}

/** Each GPU of several, in a card of its own: its use, its memory, and what more it is at. Only the first also has its
 *  highest, its lowest and its average, and a graph of its memory when that is the computer's. */
function each(host: Host, laptop: boolean): Block[] {
  const { machine } = host
  const names = namesOf(machine)
  return [host, ...othersOf(machine).map((other) => through(host, other))].flatMap((one, i): Block[] => {
    const [isFirst, name] = [i === 0, names[i]!]
    const load = usage(one, laptop && isFirst, false)
    if (!load) return []
    const own = (chart: Chart): Chart => ({ ...graphOf(name, chart), ...(!isFirst && { id: `${chart.id}-${i}` }) })
    const chart: Chart = { ...own(load), title: noteOf(name), named: true }
    const { shared, reserved } = one.machine.system?.gpu?.vram ?? {}
    const vram = isFirst || !(shared || reserved) ? memory(one, memoryUsed) : null
    return [{ kind: 'graph', chart, axes: true, height: EACH, ...(vram && { also: own(vram) }), rows: rowsOf(one, vram !== null), ...(!isFirst && { brief: true }) }]
  })
}

/** Under the first one, the name of that and a line for each of the others. */
function lines(machine: MachineView): Block[] {
  const [first, ...names] = namesOf(machine)
  const rows = othersOf(machine).map(({ percent: load, asleep: isAsleep }, i): OtherRow => ({ name: names[i]!, ...(isAsleep ? { value: noteOf(asleep()), quiet: true } : { value: noteOf(percent(load)) }) }))
  return rows.length ? [{ kind: 'others', first: first!, rows }] : []
}

/** The first one, as if there were no other, but for a screen reader. */
function first(host: Host): CardView {
  const own = (chart: Chart | null): Chart | null => (chart && othersOf(host.machine).length ? graphOf(namesOf(host.machine)[0]!, chart) : chart)
  const [load, vram] = [own(usage(host)), own(memory(host))]
  if (load && vram) return { figure: null, note: noteOf(), wide: true, blocks: [{ kind: 'beside', charts: [load, vram] }] }
  // It is there, as there are others beside it.
  const note = load?.note ?? notNow()
  return { figure: load?.figure ?? null, note: note.text || !isUnified(host.machine) ? note : noteOf(say('note.builtIn')), blocks: smallGraph(load) }
}

export const gpu: PartView = {
  name: () => say('part.gpu'),
  has: ({ machine }) => Boolean(machine.system?.gpu) || othersOf(machine).length > 0 || seriesOf(machine, 'gpu') !== null,

  card(host) {
    const card = first(host)
    const others = lines(host.machine)
    return { ...card, ...(othersOf(host.machine).length > 1 && { wide: true }), blocks: [...card.blocks, ...others] }
  },

  panel(host): PanelView {
    const { machine, guest } = host
    const laptop = !guest && machine.host.platform === 'win32' && machine.system?.battery?.present === true && typeof machine.system.temp?.gpuC !== 'number'
    if (othersOf(machine).length) return { blocks: each(host, laptop) }
    return {
      about: modelName(machine.system?.gpu?.name),
      blocks: [
        ...graph(usage(host, laptop), HEIGHT),
        ...graph(memory(host), HEIGHT),
        ...table([[say('reading.memory'), isUnified(machine) ? some(machine.memory?.total, (total) => say('reading.memory.unified', { size: memoryTotal(total) })) : null]])
      ]
    }
  }
}
