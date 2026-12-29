// What the status bar item says, in two settings that the panel has too. They are not with the others because what these
// need brings in every language.
import { isEnvironmentId } from './bounds.ts'
import { givenName } from './host-label.ts'

export const STATUS_BAR_SHOWS = ['off', 'local', 'all'] as const
/** Nothing, as there is no item; the hosts that the person has chosen, which is this computer until they do; or how many
 *  hosts there are. The second has the name of when it was only this computer: another would have Orca hold the update
 *  until the person approves it, and an earlier version would not know it. */
export type StatusBarShows = (typeof STATUS_BAR_SHOWS)[number]
/** As the setting has it: the chosen ones unless something else is. */
export const statusBarShows = (value: unknown): StatusBarShows => STATUS_BAR_SHOWS.find((one) => one === value) ?? 'local'

/** The chosen ones. The manifest does not have this setting, for the same reason as that of the alerts of the disks
 *  (src/disk-alerts-setting.ts), and an earlier version, which does not know it, leaves it as it is. */
export const STATUS_BAR_HOSTS = 'statusBarHosts'
export const BAR_HOSTS_MAX = 2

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

/** The chosen ones, in their order. None is a choice too: only who has never made one has this computer. */
export function barHosts(value: unknown): BarHost[] {
  if (!Array.isArray(value)) return [{ id: 'local' }]
  const all = new Map<string, BarHost>()
  for (const one of value) {
    const { id, gpu, name, was } = (one ?? {}) as Record<string, unknown>
    if (!isEnvironmentId(id) || all.has(id) || all.size >= BAR_HOSTS_MAX) continue
    const [given, before] = [givenName(name), givenName(was)]
    all.set(id, { id, ...(gpu === true && { gpu }), ...(given && { name: given }), ...(before && { was: before }) })
  }
  return [...all.values()]
}

export const withoutHost = (hosts: readonly BarHost[], id: string): BarHost[] => hosts.filter((one) => one.id !== id)
/** Host `from` is `to` from now on, which may have been chosen too. */
export const joinedHost = (hosts: readonly BarHost[], from: string, to: string): BarHost[] =>
  hosts.some(({ id }) => id === to) ? withoutHost(hosts, from) : hosts.map((one) => (one.id === from ? { ...one, id: to } : one))
