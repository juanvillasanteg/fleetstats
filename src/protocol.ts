// The panel <-> worker contract, declared once so the worker type-checks against it.
// The panel (dashboard/src/data/binding.ts) follows the same names by hand.
import type { Adapter, DayTotals, FleetSnapshot, FleetUpdate, GpuMinutes, GpusUse, Minutes, PackedCoreMinutes, PackedCores, ProcessList, Showing, SshSetup, SshTest, SshTo, WslSetup } from './model.ts'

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
    /** The same of how busy each of its GPUs but the first has been. Null `gpus` with no other. */
    'fleet.gpus': { input: { id: string }; output: { machineId: string; gpus: GpusUse | null } }
    /** Each minute of one machine's last six hours, for a panel that shows more than the half hour every
     *  snapshot has. Asked for when it does, and again now and then while it goes on: well before the
     *  readings it has been getting since cover more than that half hour. Null `minutes` when there are none.
     *
     *  Only the minutes that are over: there is a reading from after the end of each, or none has come for
     *  so long that nothing will be said of it any more. To be sent only what is new, ask with `since`, the
     *  end of the last minute there is (the worker's clock), and the `rev` that came with it. One that was
     *  over can still change, when a host's log brings readings from before the last one. Then the answer has
     *  another `rev`, and all the minutes again whatever `since` says: they take the place of the ones there
     *  were. With the same `rev`, they go after them, and any left out between the two had nothing read. */
    'fleet.minutes': { input: { id: string; since?: number; rev?: number }; output: { machineId: string; minutes: Minutes | null } }
    /** The same of each of its cores, apart because of its size, with a `rev` of its own. */
    'fleet.coreMinutes': { input: { id: string; since?: number; rev?: number }; output: { machineId: string; minutes: PackedCoreMinutes | null } }
    /** And of each of its GPUs but the first. */
    'fleet.gpuMinutes': { input: { id: string; since?: number; rev?: number }; output: { machineId: string; minutes: GpuMinutes | null } }
    /** How much one machine has received and sent each day, asked for while its network is on screen. Null
     *  `traffic` when nothing has been counted, it is not being read, or it has a version that does not count. */
    'fleet.traffic': { input: { id: string }; output: { machineId: string; traffic: DayTotals | null } }
    /** The local addresses that this computer or a host over SSH has now, the adapter in use first. They are
     *  private, and in no other answer or post. Of a paired host there are none, nor of one that is not
     *  connected. */
    'fleet.addresses': { input: { id: string }; output: { machineId: string; adapters: Adapter[] } }
    /** What the person has chosen to read over SSH, and what there is to choose from. */
    'fleet.ssh': { input: undefined; output: SshSetup }
    /** Connects once as the person has just said, for a paired host or (a null `id`) for one Orca does not
     *  have, and says what is there. */
    'fleet.testSsh': { input: { id: string | null } & SshTo; output: SshTest }
    /** Keeps how a host was tried and answered, and reads it so from now on. `anyway`: the person knows that
     *  it is not, or may not be, the same computer. `called`: the name they give it; `windows`: whether the Windows of
     *  a WSL is read too. Each is as it is when absent. */
    'fleet.saveSsh': { input: { id: string | null; anyway?: boolean; called?: string; windows?: boolean } & SshTo; output: { ok: boolean; why?: 'untested' | 'full' } }
    /** Reads the Windows of a WSL that is read over SSH too from now on, as another host, or no more: then all that was
     *  kept of it goes. False when that host is not a WSL, or has not been read yet, or it was not kept. */
    'fleet.sshWindows': { input: { id: string; on: boolean }; output: { ok: boolean } }
    /** The person says that a host added over SSH is the paired one it looks the same as (`like`): it
     *  is there once from now on, as `id`. */
    'fleet.joinSsh': { input: { id: string }; output: { ok: boolean; id?: string } }
    /** Forgets how a host is read over SSH, and ends its connection. */
    'fleet.removeSsh': { input: { id: string }; output: { ok: boolean } }
    /** The WSLs of this Windows that can be read, and which of them are. To answer it turns none on. With no `distros` and
     *  no `problem` there is nothing to offer: there is no WSL here, or this is no Windows. */
    'fleet.wsls': { input: undefined; output: WslSetup }
    /** Reads one of them from now on, as another host whose id is `id`, or no more: then all that was kept of it goes.
     *  `gone`: there is no such one in this Windows. `full`: there are as many hosts as can be. */
    'fleet.setWsl': { input: { distro: string; on: boolean }; output: { ok: boolean; id?: string; why?: 'gone' | 'full' } }
    /** Calls a host, of any kind, something else in the panel and the status bar of this computer (`called` of its
     *  state, src/host-label.ts). With nothing in `name`, or only what cannot be seen, it goes by its own again.
     *  False when there is no such host any more or Orca did not keep it. */
    'fleet.rename': { input: { id: string; name: string }; output: { ok: boolean } }
  }
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginPanelEvents {
    /** Posted after a poll changes anything, at most about once a second. */
    'fleet.update': FleetUpdate
  }
}
