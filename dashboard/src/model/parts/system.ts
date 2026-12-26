// The computer itself: how long it has been on, how much it runs and how soon it answers; and which one
// it is. It is the last card of the page. What it is does not change, so it is told also of a host that is
// not read now.
import type { Adapter } from '../../../../src/model.ts'
import { diskSize, lasting, latency, memoryTotal } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { modelName } from '../fleet.ts'
import { isRead } from '../status.ts'
import { noteOf, some, table, type Block, type Host, type PartView, type Stat } from '../view.ts'
import { kitOf, speedOf, typeOf } from './memory.ts'

type Fact = [name: string, value: string | null]

/** What changes, in three figures at most. This computer has nobody to answer. */
function stats({ machine, processes }: Host): Block[] {
  const { online, kind, host, latencyMs } = machine
  if (!online || !isRead(machine)) return []
  const count = processes.coming ? '–' : some(processes.total, (total) => figure(total))
  const all: [Stat['icon'], string | null, string][] = [
    ['uptime', some(host.uptimeSec, (seconds) => lasting(seconds * 1_000)), say('stat.running')],
    ['processes', count, say('stat.processes', { count: processes.total ?? 0 })],
    ['latency', kind === 'remote' ? some(latencyMs, latency) : null, say('stat.toAnswer')]
  ]
  const known = all.flatMap(([icon, value, name]): Stat[] => (value === null ? [] : [{ icon, value, name }]))
  return known.length ? [{ kind: 'stats', stats: known }] : []
}

/** Its system, and which computer it is or, when it was built from parts, which board it has. */
function named({ machine }: Host, name: string): [system: Fact, model: Fact] {
  const { system, model, board } = machine.host.about ?? {}
  return [[say('about.system'), system ?? null], [board ? say('about.board') : name, model ?? null]]
}

function processorOf({ machine: { host, cpu } }: Host): string | null {
  const cores = some(host.cores ?? cpu.perCore?.length, (count) => say('note.cores', { count }))
  const model = modelName(host.cpuModel)
  return model && cores ? say('about.processor', { model, cores }) : (model ?? cores)
}

/** How much it has by its modules, where it says them: its system gives some of it to itself, and counts
 *  the rest. */
function memoryOf({ machine }: Host): string | null {
  const kit = kitOf(machine)
  const there = kit?.kinds.reduce((sum, { at, bytes }) => sum + at.length * bytes, 0) ?? 0
  const [size, type, speed] = [some(machine.memory?.total, (total) => memoryTotal(Math.max(total, there))), kit && typeOf(kit), kit && speedOf(kit)]
  const sized = [size, type].filter(Boolean).join(' ')
  return sized && speed ? say('about.memory', { memory: sized, speed }) : sized || null
}

/** The disk it runs from. A WSL's is a file on the one of its computer. */
function diskOf({ machine, guest }: Host): string | null {
  const { totalBytes, volumes = [] } = machine.system?.disk ?? { totalBytes: null }
  if (!totalBytes || guest) return null
  const others = volumes.filter(({ main }) => !main).length
  return others ? say('about.disk.more', { size: diskSize(totalBytes), count: others }) : diskSize(totalBytes)
}

const rowOf = ({ name, addresses }: Adapter): [string, string] => [name, addresses.join(', ')]

const computer = (host: Host): Block[] => {
  const [system, model] = named(host, say('about.model'))
  const rows: Fact[] = [model, system, [say('about.cpu'), processorOf(host)], [say('about.gpu'), modelName(host.machine.system?.gpu?.name)], [say('part.memory'), memoryOf(host)], [say('part.disk'), diskOf(host)]]
  return table(rows, noteOf(say('about.computer')), true)
}

export const system: PartView = {
  name: () => say('part.system'),
  always: true,
  has: (host) => computer(host).length > 0 || stats(host).length > 0,

  card(host) {
    const known = [...stats(host), ...table(named(host, say('about.computer')))]
    // With nothing else there is still its processor to know it by.
    return { figure: null, note: noteOf(), blocks: known.length ? known : table([[say('about.cpu'), processorOf(host)]]) }
  },

  panel(host) {
    // Where there are no addresses to know, there is no word of them.
    return { blocks: [...stats(host), ...computer(host), ...table(host.adapters.map(rowOf), noteOf(say('part.network')), true)] }
  }
}
