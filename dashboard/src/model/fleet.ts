// What everything the panel says about a host is worked out from, and what it is called.
import type { FleetThresholds, HistoryColumns, MachineView } from '../../../src/model.ts'
import { known, type Series } from '../charts/slots.ts'
import { say } from '../text/index.ts'

export type Fleet = {
  machines: readonly MachineView[]
  /** The worker's clock, which readings are timed by. */
  now: number
  /** How much time the graphs, the averages and the sentences cover. */
  period: number
  /** How often what is on screen is read. */
  rate: number
  thresholds: FleetThresholds
  fahrenheit: boolean
}

/** What a host is called. This computer's own name says less than that it is this one's Windows. */
export const label = (machine: Pick<MachineView, 'kind' | 'host' | 'name'>): string => (machine.kind === 'local' && machine.host.platform === 'win32' ? 'Windows' : machine.name)

type Placed = Pick<MachineView, 'id' | 'host'>

/** The Windows computer in the fleet that `machine` is the WSL of, or null: a Linux machine with
 *  the name of a Windows one, since WSL takes Windows' name. What it reads of the hardware is
 *  that computer's, which shows it already. */
export function parentOf<M extends Placed>(machine: Placed, machines: readonly M[]): M | null {
  const name = machine.host.hostname?.toLowerCase()
  if (!name || machine.host.platform !== 'linux') return null
  return machines.find((other) => other.id !== machine.id && other.host.platform === 'win32' && other.host.hostname?.toLowerCase() === name) ?? null
}

/** The machines as they are listed: in the person's `order` (ids), and one it does not name after
 *  the machine it follows by default, which for a WSL is its Windows computer. */
export function arrange<M extends Placed>(machines: readonly M[], order: readonly string[] = []): M[] {
  const natural: M[] = []
  for (const machine of machines) if (!parentOf(machine, machines)) natural.push(machine, ...machines.filter((guest) => parentOf(guest, machines) === machine))
  const byId = new Map(natural.map((machine) => [machine.id, machine]))
  const out = [...new Set(order)].filter((id) => byId.has(id))
  natural.forEach(({ id }, i) => {
    if (!out.includes(id)) out.splice(i ? out.indexOf(natural[i - 1]!.id) + 1 : 0, 0, id)
  })
  return out.map((id) => byId.get(id)!)
}

/** A processor's or a GPU's name without what says nothing about it: "Intel Core i7-1260P" of
 *  "12th Gen Intel(R) Core(TM) i7-1260P @ 2.10GHz"; null for none. */
export function modelName(name: string | null | undefined): string | null {
  const short = name
    ?.replace(/\((?:R|TM|C)\)|[®™©]/gi, ' ')
    .replace(/\s@.*$/, '')
    .replace(/^\d+th Gen\s/i, '')
    .replace(/\s(?:CPU|\d+-Core Processor)(?=\s|$)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return short || null
}

/** What each history of a host is called here, and the worker's column for it. `mem`, `power` and `user`
 *  are worked out (seriesOf). */
const COLUMNS = { tot: 'cpu', sys: 'cs', gpu: 'gpu', vram: 'vram', bat: 'bat', down: 'rx', up: 'tx', dr: 'dr', dw: 'dw', cpuw: 'cw', gpuw: 'gw', cput: 'ct', gput: 'gt' } as const
export type SeriesName = keyof typeof COLUMNS | 'mem' | 'power' | 'user'
type Column = (number | null)[] | undefined

/** The watts of both chips added up; where only one is kept, that one. A reading missing from
 *  either is missing from the sum, which would else drop for as long as it is. */
function powerOf({ cw, gw }: HistoryColumns): Column {
  if (!cw || !gw) return cw ?? gw
  return cw.map((watts, i) => (known(watts) && known(gw[i]) ? watts + gw[i] : null))
}

/** What the programs take of the processor: what the system leaves. */
const userOf = ({ cpu, cs }: HistoryColumns): Column => cs && cpu.map((all, i) => (known(all) && known(cs[i]) ? all - cs[i] : null))

function columnOf({ history, memory }: MachineView, name: SeriesName): Column {
  if (name === 'power') return powerOf(history)
  if (name === 'user') return userOf(history)
  // Memory is RAM in use where the machine says it (a Mac), as its figure is.
  if (name === 'mem') return memory?.kind === 'used' && history.ram ? history.ram : history.mem
  return history[COLUMNS[name]]
}

/** A host's readings of one thing over time, or null where it was never read. */
export function seriesOf(machine: MachineView, name: SeriesName): Series | null {
  const column = columnOf(machine, name)
  return column?.some(known) ? { t: machine.history.t, v: column } : null
}

export type System = 'mac' | 'windows' | 'linux'
const SYSTEMS: ReadonlyMap<unknown, System> = new Map([['darwin', 'mac'], ['win32', 'windows'], ['linux', 'linux']])
/** The system of a host, which goes before its name as an icon; null where it is not known. */
export const systemOf = ({ host }: Pick<MachineView, 'host'>): System | null => SYSTEMS.get(host.platform) ?? null

/** What kind of host it is, for beside its name. Of one with nothing else to say, its icon is enough. */
export function tagOf(machine: MachineView, machines: readonly MachineView[]): string {
  if (machine.kind === 'local') return say('host.tag.local')
  const parent = parentOf(machine, machines)
  if (parent) return say('host.tag.wsl', { host: label(parent) })
  return [!systemOf(machine) && say('host.tag.remote'), machine.online && machine.tier === 'basic' && say('host.tag.basic')].filter(Boolean).join(', ')
}
