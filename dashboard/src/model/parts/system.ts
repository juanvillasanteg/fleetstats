// The computer itself: how long it has been on, how much it runs and how soon it answers; and which one
// it is. It is the last card of the page. What it is does not change, so it is told also of a host that is
// not read now.
import type { About, Adapter } from '../../../../src/model.ts'
import { diskSize, ghz, lasting, latency, memoryTotal } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { baseSpeedOf, modelName, parentOf } from '../fleet.ts'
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

/** Which computer it is or, when it was built from parts, which board it has. */
const modelOf = ({ model, board }: Pick<About, 'model' | 'board'> = {}, name = say('about.model')): Fact => [board ? say('about.board') : name, model ?? null]

/** Its model, its cores and its base speed. A WSL says them too beside its Windows: they are of the processor of both. */
function processorOf({ machine }: Host): string | null {
  const { host, cpu } = machine
  const cores = some(host.cores ?? cpu.perCore?.length, (count) => say('note.cores', { count }))
  return [modelName(host.cpuModel), cores, some(baseSpeedOf(machine), ghz)].filter(Boolean).join(', ') || null
}

/** How much it has by its modules, where it says them: its system gives some of it to itself, and counts
 *  the rest. */
function memoryOf({ machine }: Host): string | null {
  const kit = kitOf(machine)
  const there = kit?.kinds.reduce((sum, { at, bytes }) => sum + at.length * bytes, 0) ?? 0
  const [size, type, speed] = [some(Math.max(machine.memory?.total ?? 0, there) || null, memoryTotal), kit && typeOf(kit), kit && speedOf(kit)]
  const sized = [size, type].filter(Boolean).join(' ')
  return sized && speed ? say('about.memory', { memory: sized, speed }) : sized || null
}

/** The disk it runs from. A WSL has none: it is a file on the one of its computer. */
function diskOf({ machine, guest }: Host): string | null {
  const { totalBytes, volumes = [] } = machine.system?.disk ?? { totalBytes: null }
  if (!totalBytes || guest || machine.host.wsl) return null
  const others = volumes.filter(({ main }) => !main).length
  return others ? say('about.disk.more', { size: diskSize(totalBytes), count: others }) : diskSize(totalBytes)
}

const rowOf = ({ name, addresses }: Adapter): [string, string] => [name, addresses.join(', ')]

const computer = (host: Host): Block[] => {
  const { about, wsl } = host.machine.host
  const system = about?.system ?? null
  const rows: Fact[] = [modelOf(about), [say('about.system'), wsl ? (system ? say('about.wsl', { system }) : say('host.tag.wsl.alone')) : system], [say('about.cpu'), processorOf(host)], [say('about.gpu'), modelName(host.machine.system?.gpu?.name)], [say('part.memory'), memoryOf(host)], [say('part.disk'), diskOf(host)]]
  return table(rows, noteOf(say('about.computer')), true)
}

/** The computer that the Windows of a WSL is on, unless that is in the fleet and says it itself. */
function windowsOf({ machine, fleet }: Host): Block[] {
  if (parentOf(machine, fleet.machines)?.host.about?.model) return []
  return table([modelOf(machine.host.about?.windows)], noteOf(say('about.windows')), true)
}

export const system: PartView = {
  name: () => say('part.system'),
  always: true,
  has: (host) => computer(host).length > 0 || stats(host).length > 0,

  card(host) {
    const { about } = host.machine.host
    const known = [...stats(host), ...table([[say('about.system'), about?.system], modelOf(about, say('about.computer'))])]
    // With nothing else there is still its processor to know it by.
    return { figure: null, note: noteOf(), blocks: known.length ? known : table([[say('about.cpu'), processorOf(host)]]) }
  },

  panel(host) {
    // Where there are no addresses to know, there is no word of them.
    return { blocks: [...stats(host), ...computer(host), ...windowsOf(host), ...table(host.adapters.map(rowOf), noteOf(say('part.network')), true)] }
  }
}
