// The hosts as the settings list them: how each one is read, and what opens from there.
import type { MachineView, SshSetup } from '../../../src/model.ts'
import { addressOf } from '../../../src/ssh-to.ts'
import { say } from '../text/index.ts'
import { moreOf } from './add.ts'
import { label, ownName } from './fleet.ts'
import { canSsh, chosenName, readingOf, type Reading } from './ssh.ts'

/** What a host is called, the name it was given, if any, the one it has by itself, how it is read, and what opens from
 *  there: how it is connected to over SSH, or how to see more of it. */
export type HostRow = { id: string; name: string; called: string | undefined; own: string; how: Reading; opens: 'ssh' | 'more' | null }

/** Every host, this computer too, and last those that were chosen and Orca does not have any more: one that is
 *  paired again is another for it. `chosen` is only given once Orca has said which it has. */
export function rowsOf(machines: readonly MachineView[], now: number, chosen: SshSetup['chosen'] = []): HostRow[] {
  const there = machines.map((machine): HostRow => {
    const row = { id: machine.id, name: label(machine), called: machine.called, own: ownName(machine) }
    if (machine.kind === 'local') return { ...row, how: { icon: 'host', text: say('host.tag.local'), why: '' }, opens: null }
    const how = readingOf(machine)
    return moreOf(machine, now) ? { ...row, how: { ...how, text: say('more.open') }, opens: 'more' } : { ...row, how, opens: canSsh(machine) ? 'ssh' : null }
  })
  const gone = chosen
    .filter(({ id }) => !machines.some((machine) => machine.id === id))
    .map((one): HostRow => ({ id: one.id, name: chosenName(one), called: one.called, own: addressOf(one), how: { icon: 'warning', text: say('how.gone'), why: say('ssh.how.gone') }, opens: 'ssh' }))
  return [...there, ...gone]
}
