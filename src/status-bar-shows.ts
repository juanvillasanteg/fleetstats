// What the person has chosen for the status bar item, which the worker and the panel read from what Orca keeps in the same
// way. It is several settings that go together, so it is not with the rest of them (src/settings.ts).
import { isEnvironmentId } from './bounds.ts'
import { givenName } from './host-label.ts'

/** The setting that there was before the others, with the values that it had then: nothing; the list, which is this
 *  computer until there is one, as for an earlier version; and all the hosts, which is a list with only the busiest. */
export const STATUS_BAR = 'statusBar'
/** An earlier version does not know these, and leaves them as they are. */
export const STATUS_BAR_HOSTS = 'statusBarHosts'
export const STATUS_BAR_OTHERS = 'statusBarOthers'
export const BAR_HOSTS_MAX = 2

/** In the place of a host: the one that works the most of those that are not in the list. No host has this id: Orca makes
 *  its own, and those of the ones over SSH begin with `ssh-`. */
export const BUSIEST = 'busiest'

/** A host in the status bar. It stays chosen while Orca does not have it, and only the person takes it out. */
export type BarHost = {
  id: string
  /** With how busy its GPU is. */
  gpu?: true
  /** What the person calls it there and nowhere else: as `called` (src/host-label.ts), it never leaves this computer. */
  name?: string
  /** What it was called when it was chosen, for the settings to say which one it is while it is not there. */
  was?: string
}

export type Bar = {
  /** Off, there is no item, whatever happens. */
  on: boolean
  /** None is a choice too: only who has never made one has this computer. */
  hosts: BarHost[]
  /** Whether a host that is not in the bar takes its place while it is over a limit. */
  others: boolean
}

/** The chosen ones, in their order. */
export function barHosts(value: unknown): BarHost[] {
  if (!Array.isArray(value)) return [{ id: 'local' }]
  const all = new Map<string, BarHost>()
  for (const one of value) {
    const { id, gpu, name, was } = (one ?? {}) as Record<string, unknown>
    if (!isEnvironmentId(id) || all.has(id) || all.size >= BAR_HOSTS_MAX) continue
    const [given, before] = [givenName(name), givenName(was)]
    // The busiest is now one and then another, so it has nothing of its own.
    all.set(id, id === BUSIEST ? { id } : { id, ...(gpu === true && { gpu }), ...(given && { name: given }), ...(before && { was: before }) })
  }
  return [...all.values()]
}

export const barOf = (settings: Readonly<Record<string, unknown>>): Bar => ({
  on: settings[STATUS_BAR] !== 'off',
  hosts: settings[STATUS_BAR] === 'all' ? [{ id: BUSIEST }] : barHosts(settings[STATUS_BAR_HOSTS]),
  others: settings[STATUS_BAR_OTHERS] !== false
})

/** Whether there is no item, however the hosts are. */
export const saysNothing = ({ on, hosts, others }: Bar): boolean => !on || (!hosts.length && !others)

/** What to write for the bar to be as in `next`, in this order: while the first setting is `all` the list does not count, so
 *  that is written before it is another, and the bar is never as nobody has chosen. It is written as they turn it off too, for
 *  it to be what comes back. The busiest alone is `all`, for an earlier version not to show this computer in its place. */
export function barWrites(settings: Readonly<Record<string, unknown>>, next: Bar): [key: string, value: string | boolean | BarHost[]][] {
  const before = barOf(settings)
  if (JSON.stringify(next) === JSON.stringify(before)) return []
  const writes: ReturnType<typeof barWrites> = []
  if (JSON.stringify(next.hosts) !== JSON.stringify(barHosts(settings[STATUS_BAR_HOSTS]))) writes.push([STATUS_BAR_HOSTS, next.hosts])
  if (next.others !== before.others) writes.push([STATUS_BAR_OTHERS, next.others])
  const shows = !next.on ? 'off' : next.hosts.length === 1 && next.hosts[0]!.id === BUSIEST ? 'all' : 'local'
  if (shows !== (settings[STATUS_BAR] ?? 'local')) writes.push([STATUS_BAR, shows])
  return writes
}

/** A host of the fleet, as far as the list goes (`also` in src/model.ts). */
type There = { id: string; also?: readonly string[] }
/** What host `id` is there as: itself, or the one that it has turned out to be. */
export const thereAs = <T extends There>(machines: readonly T[], id: string): T | undefined => machines.find((one) => one.id === id) ?? machines.find(({ also }) => also?.includes(id))

/** The list by what each host in it is there as now, and those that are there as the same one once. What is kept does not
 *  change for that: a host that is itself again is in the bar as it was, and nobody has to do anything. */
function byNow(hosts: readonly BarHost[], machines: readonly There[]): Map<string, BarHost> {
  const all = new Map<string, BarHost>()
  for (const one of hosts) {
    const id = thereAs(machines, one.id)?.id ?? one.id
    if (!all.has(id)) all.set(id, one)
  }
  return all
}
/** The list with the ids that are in the fleet now. */
export const hostsNow = (hosts: readonly BarHost[], machines: readonly There[]): BarHost[] => [...byNow(hosts, machines)].map(([id, one]) => ({ ...one, id }))
/** The list as it is kept, without those that are there already. */
export const onceEach = (hosts: readonly BarHost[], machines: readonly There[]): BarHost[] => [...byNow(hosts, machines).values()]

export const withoutHost = (hosts: readonly BarHost[], id: string): BarHost[] => hosts.filter((one) => one.id !== id)
/** Host `from` is `to` from now on, which may have been chosen too. */
export const joinedHost = (hosts: readonly BarHost[], from: string, to: string): BarHost[] =>
  hosts.some(({ id }) => id === to) ? withoutHost(hosts, from) : hosts.map((one) => (one.id === from ? { ...one, id: to } : one))
