// The panel <-> worker contract, declared once so the worker type-checks against it.
// The panel (dashboard/src/data/binding.ts) follows the same names by hand.
import type { FleetSnapshot, FleetUpdate, Minutes, PackedCoreMinutes, PackedCores, ProcessList, Showing, SshSetup, SshTest } from './model.ts'

export {}

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    /** The whole fleet with its history. Counts as a heartbeat. */
    'fleet.snapshot': { input: { locale?: string; view?: Showing } | undefined; output: FleetSnapshot }
    /** "A panel is open": keeps fast polling on for about 15 s more, of what it shows (`view`). */
    'fleet.heartbeat': { input: { locale?: string; view?: Showing } | undefined; output: { ok: true; mode: 'fast' | 'slow'; seq: number } }
    /** "Retry connection" on an offline machine: read it now rather than after its back-off. */
    'fleet.retry': { input: { id: string }; output: { ok: boolean } }
    /** One machine's processes: this computer's whole list (read while asked), or a paired Mac's
     *  newest top list. Counts as a heartbeat. */
    'fleet.processes': { input: { id: string }; output: ProcessList }
    /** What each core of one machine has done in the last half hour, asked for once, when it comes
     *  on screen: what is new since is in the states of each post. Null `cores` where none is kept. */
    'fleet.cores': { input: { id: string }; output: { machineId: string; cores: PackedCores | null } }
    /** Each minute of one machine's last six hours, or since `since` (the worker's clock), for a panel that
     *  shows more than the half hour every snapshot has. Asked for when it does, and again now and then
     *  while it goes on: well before the readings it has been getting since cover more than that half
     *  hour. Null `minutes` when there are none. */
    'fleet.minutes': { input: { id: string; since?: number }; output: { machineId: string; minutes: Minutes | null } }
    /** The same of each of its cores, apart because of its size. */
    'fleet.coreMinutes': { input: { id: string; since?: number }; output: { machineId: string; minutes: PackedCoreMinutes | null } }
    /** What the person has chosen to read over SSH, and what there is to choose from. */
    'fleet.ssh': { input: undefined; output: SshSetup }
    /** Connects once to an alias the person has just chosen, for a paired host or (a null `id`) for
     *  one Orca does not have, and says what is there. */
    'fleet.testSsh': { input: { id: string | null; alias: string }; output: SshTest }
    /** Keeps an alias that was tried and answered, and reads the host with it from now on.
     *  `anyway`: the person knows that it is not, or may not be, the same computer. */
    'fleet.saveSsh': { input: { id: string | null; alias: string; anyway?: boolean }; output: { ok: boolean; why?: 'untested' | 'full' } }
    /** The person says that a host added over SSH is the paired one it looks the same as (`like`): it
     *  is there once from now on, as `id`. */
    'fleet.joinSsh': { input: { id: string }; output: { ok: boolean; id?: string } }
    /** Forgets how a host is read over SSH, and ends its connection. */
    'fleet.removeSsh': { input: { id: string }; output: { ok: boolean } }
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    /** Posted after a poll changes anything, at most about once a second. */
    'fleet.update': FleetUpdate
  }
}
