// Whether two computers look like the same one, going by what each says of itself. It can never be
// known for sure: two can have the same name and as much of everything. So it is only ever said to the
// person, who decides.
import type { BeaconState, MachineState, SshSize, SshTest } from './model.ts'

/** Its Orca has said that the plugin is not there, or that it has no plugins. */
export const hasNoPlugin = (plugin: BeaconState['remotePlugin'] | undefined): boolean => plugin === 'absent' || plugin === 'unsupported'

/** The same memory: what a system keeps for itself can change a little with each start. */
const SAME_MEMORY = 0.02
/** Two that started within this long of each other did it at once: each says it by its own clock. */
const SAME_START_MS = 2 * 60_000

export function isSameSize(one: SshSize, other: SshSize): boolean {
  return one.cores === other.cores && Math.abs(one.memory - other.memory) <= other.memory * SAME_MEMORY
}

/** Whether what answered a test is the same computer, as far as there is anything to compare. When it is
 *  not, only the person can say so. */
export const isSure = (same: Extract<SshTest, { ok: true }>['same']): boolean => same === 'yes' || same === null

/** A host as it is read, and when it started, on this computer's clock. */
export type Known = { state: MachineState; startedAt: number | null }

const sizeOf = ({ host, memory }: MachineState): SshSize | null => (host.cores && memory ? { cores: host.cores, memory: memory.total } : null)
const bare = (name: string): string => name.split('.')[0]!.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Whether two names of a computer are the same, but for its domain: a Mac's changes with each network. */
export const isSameName = (one: string, other: string): boolean => one.split('.')[0]!.toLowerCase() === other.split('.')[0]!.toLowerCase()

/** Whether a host over SSH (`added`) looks the same as one that Orca has paired. A paired one with the plugin says as
 *  much of itself, up to when it started. Of any other Orca only tells its cores and its memory, which
 *  many computers share, so its name in Orca has to be the one it gives itself too. */
export function isSameHost(added: Known, paired: Known): boolean {
  const [own, theirs] = [added.state.host, paired.state.host]
  const [size, known] = [sizeOf(added.state), sizeOf(paired.state)]
  if (!own.hostname || !size || !known || !isSameSize(size, known)) return false
  // Not until it is known that it has no plugin, which could say that its name is another.
  if (!theirs.hostname) return hasNoPlugin(paired.state.beacon.remotePlugin) && bare(own.hostname) !== '' && bare(own.hostname) === bare(paired.state.name)
  const alike = isSameName(own.hostname, theirs.hostname) && own.platform === theirs.platform
  return alike && added.startedAt !== null && paired.startedAt !== null && Math.abs(added.startedAt - paired.startedAt) <= SAME_START_MS
}

export type Placed = Pick<MachineState, 'id' | 'host'>

/** The Windows computer in the fleet that `machine` is the WSL of, or null: a Linux machine with
 *  the name of a Windows one, since WSL takes Windows' name. What it reads of the hardware is
 *  that computer's, which shows it already. */
export function parentOf<M extends Placed>(machine: Placed, machines: readonly M[]): M | null {
  const name = machine.host.hostname?.toLowerCase()
  if (!name || machine.host.platform !== 'linux') return null
  return machines.find((other) => other.id !== machine.id && other.host.platform === 'win32' && other.host.hostname?.toLowerCase() === name) ?? null
}
