// The hosts as the settings list them: how each one is read, and what opens from there.
import type { MachineView, SshSetup } from '../../../src/model.ts'
import { addressOf } from '../../../src/ssh-to.ts'
import { say } from '../text/index.ts'
import { moreOf, type Way } from './add.ts'
import { companionsOf, type Companion } from './companions.ts'
import { isAdded, label, ownName } from './fleet.ts'
import { canSsh, chosenName, readingOf, type Reading } from './ssh.ts'
import type { Known } from './wsls.ts'

/** What a host is called, the name it was given, if any, the one it has by itself, how it is read, and what opens from
 *  there: how it is connected to over SSH, or the ways to see more of it; and what can be shown under it. */
export type HostRow = { id: string; name: string; called: string | undefined; own: string; how: Reading; opens: Way[]; companions: Companion[] }

/** Every host, this computer too, but for those that only come with another, which are told of under that one; and last those
 *  that were chosen and Orca does not have any more: one that is paired again is another for it. `chosen` is only given once
 *  Orca has said which it has. */
export function rowsOf(machines: readonly MachineView[], now: number, chosen: SshSetup['chosen'] = [], known?: Known): HostRow[] {
  const there = machines.filter(isAdded).map((machine): HostRow => {
    const row = { id: machine.id, name: label(machine), called: machine.called, own: ownName(machine), companions: companionsOf(machine, machines, known) }
    if (machine.kind === 'local') return { ...row, how: { icon: 'host', text: say('host.tag.local'), why: '' }, opens: [] }
    const how = readingOf(machine)
    const more = moreOf(machine, now)
    return more ? { ...row, how: { ...how, text: say('more.open') }, opens: more.ways } : { ...row, how, opens: canSsh(machine) ? ['ssh'] : [] }
  })
  const gone = chosen
    .filter(({ id }) => !machines.some((machine) => machine.id === id))
    .map((one): HostRow => ({ id: one.id, name: chosenName(one), called: one.called, own: addressOf(one), how: { icon: 'warning', text: say('how.gone'), why: say('ssh.how.gone') }, opens: ['ssh'], companions: [] }))
  return [...there, ...gone]
}
