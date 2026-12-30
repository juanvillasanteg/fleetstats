// Whether two computers look like the same one, going by what each says of itself. It can never be
// known for sure: two can have the same name and as much of everything. So it is only ever said to the
// person, who decides. But for the Windows of a WSL, which nobody added by itself: when all that both say is the same
// (`isSureHost`), it is not shown a second time (`findTwin` in src/poller.ts). Nor is a WSL of this Windows, but only when the
// other says the same mark (`isSameWsl`): all of a Windows' WSLs are alike in the rest.
import type { BeaconState, MachineState, SshSize, SshTest } from './model.ts'

/** Its Orca has said that the plugin is not there, or that it has no plugins. */
export const hasNoPlugin = (plugin: BeaconState['remotePlugin'] | undefined): boolean => plugin === 'absent' || plugin === 'unsupported'

/** The same memory: what a system keeps for itself can change a little with each start. */
const SAME_MEMORY = 0.02
/** The id of the paired host that one which is read from here looks the same as, if there is one. */
export const likeOf = ({ ssh, wsl }: Pick<MachineState, 'ssh' | 'wsl'>): string | undefined => ssh?.like ?? wsl?.like

/** Two that started within this long of each other did it at once: each says it by its own clock. */
const SAME_START_MS = 2 * 60_000

export function isSameSize(one: SshSize, other: SshSize): boolean {
  return one.cores === other.cores && Math.abs(one.memory - other.memory) <= other.memory * SAME_MEMORY
}

/** Whether what answered a test is the same computer, as far as there is anything to compare. When it is
 *  not, only the person can say so. */
export const isSure = (same: Extract<SshTest, { ok: true }>['same']): boolean => same === 'yes' || same === null

/** A host as it is read, and when it started, on this computer's clock. `wslId`: of a WSL that says it. */
export type Known = { state: MachineState; startedAt: number | null; wslId?: string }

const sizeOf = ({ host, memory }: MachineState): SshSize | null => (host.cores && memory ? { cores: host.cores, memory: memory.total } : null)
const bare = (name: string): string => name.split('.')[0]!.toLowerCase().replace(/[^a-z0-9]/g, '')

/** Whether two names of a computer are the same, but for its domain: a Mac's changes with each network. */
export const isSameName = (one: string, other: string): boolean => one.split('.')[0]!.toLowerCase() === other.split('.')[0]!.toLowerCase()

/** Whether two that say all of themselves are the same, up to when they started: only two copies of a computer, called the
 *  same and started at once, would not be told apart. */
export function isSureHost(one: Known, other: Known): boolean {
  const [own, theirs] = [one.state.host, other.state.host]
  const [size, known] = [sizeOf(one.state), sizeOf(other.state)]
  if (!own.hostname || !theirs.hostname || !size || !known || !isSameSize(size, known)) return false
  const alike = isSameName(own.hostname, theirs.hostname) && own.platform === theirs.platform
  return alike && one.startedAt !== null && other.startedAt !== null && Math.abs(one.startedAt - other.startedAt) <= SAME_START_MS
}

/** Whether two WSLs are the same, by the mark of each; null when either does not say it, as with an earlier version. */
export function isSameWsl(one: Known, other: Known): boolean | null {
  return one.wslId && other.wslId ? one.wslId === other.wslId : null
}

/** Whether a host over SSH, or a WSL of this Windows (`added`), looks the same as one that Orca has paired. A paired one
 *  with the plugin says as much of itself, up to when it started. Of any other Orca only tells its cores and its memory,
 *  which many computers share, so its name in Orca has to be the one it gives itself too. */
export function isSameHost(added: Known, paired: Known): boolean {
  const [own, theirs] = [added.state.host, paired.state.host]
  const [size, known] = [sizeOf(added.state), sizeOf(paired.state)]
  if (theirs.hostname) return isSameWsl(added, paired) ?? isSureHost(added, paired)
  if (!own.hostname || !size || !known || !isSameSize(size, known)) return false
  // Not until it is known that it has no plugin, which could say that its name is another.
  return hasNoPlugin(paired.state.beacon.remotePlugin) && bare(own.hostname) !== '' && bare(own.hostname) === bare(paired.state.name)
}
