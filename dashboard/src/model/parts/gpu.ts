// The graphics: its load, and its memory where it has its own or the system says what it borrows.
import type { MachineView } from '../../../../src/model.ts'
import { degrees, gib, gibTotal, memoryTotal } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { modelName, seriesOf } from '../fleet.ts'
import { chartOf, graph, noteOf, notNow, oldOf, smallGraph, some, table, type Chart, type Host, type PartView } from '../view.ts'

const HEIGHT = 110

/** An Apple chip has one memory for everything: its GPU has none to show apart. */
export const isUnified = ({ host, system }: MachineView): boolean => host.platform === 'darwin' && !system?.gpu?.vram && (host.arch === 'arm64' || /^Apple/.test(host.cpuModel ?? ''))

function usage({ machine, guest, fleet }: Host, laptop = false): Chart | null {
  const { gpu, temp } = machine.system ?? {}
  // Beside no figure there is only why there is none.
  const note = gpu
    ? noteOf(oldOf(gpu.ageMs), gpu.percent === 0 && temp?.gpuOff && [say('note.asleep'), say('why.asleep')], guest ? null : some(temp?.gpuC, (value) => degrees(value, fleet.fahrenheit)), laptop && [say('note.noHeat'), say('why.laptopGpu')])
    : notNow()
  return chartOf({ machine, fleet }, 'gpu', { title: say('block.usage'), note, now: gpu?.percent ?? null })
}

/** What is in use of its memory, or of what it borrows, over time. */
function memory({ machine, fleet }: Host): Chart | null {
  const vram = machine.system?.gpu?.vram
  if (!vram?.total) return null
  const sized = (size: (bytes: number) => string) => (value: number): string => say('unit.gb', { value: size((value / 100) * vram.total) })
  return chartOf({ machine, fleet }, 'vram', {
    title: say(vram.shared ? 'part.shared' : 'part.vram'),
    why: vram.shared && say('why.shared'),
    note: noteOf(say('note.ofAll', { total: memoryTotal(vram.total) })),
    show: sized(gib),
    axis: sized(gibTotal),
    now: (vram.used / vram.total) * 100
  })
}

export const gpu: PartView = {
  tone: 'gpu',
  name: () => say('part.gpu'),
  has: ({ machine }) => Boolean(machine.system?.gpu) || seriesOf(machine, 'gpu') !== null,

  card(host) {
    const [load, vram] = [usage(host), memory(host)]
    if (load && vram) return { figure: null, note: noteOf(), wide: true, blocks: [{ kind: 'beside', charts: [load, vram] }] }
    const own = load?.note ?? noteOf()
    return { figure: load?.figure ?? null, note: own.text || !isUnified(host.machine) ? own : noteOf(say('note.builtIn')), blocks: smallGraph(load) }
  },

  panel(host) {
    const { machine, guest } = host
    const laptop = !guest && machine.host.platform === 'win32' && machine.system?.battery?.present === true && typeof machine.system.temp?.gpuC !== 'number'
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
