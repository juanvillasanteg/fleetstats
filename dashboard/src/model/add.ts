// What is said to add another computer, or to see more of one that has only what Orca tells of it.
import type { MachineView } from '../../../src/model.ts'
import { say } from '../text/index.ts'
import { localSystem } from './fleet.ts'
import { canSsh } from './ssh.ts'
import { isRead } from './status.ts'

/** Which of the two ways there are. */
export type Ways = { install: boolean; ssh: boolean }
/** For a computer that is not here yet, nobody knows. */
export const BOTH: Ways = { install: true, ssh: true }

/** For this long after a host is first read, its plugin may only not have been asked for yet. */
const YET_MS = 20_000

/** The ways to see more of a paired host; null when there are none, when all that can be seen is here, or while
 *  that is not known. One that was set up over SSH says itself what is wrong. */
export function waysOf(machine: MachineView, now: number): Ways | null {
  const { kind, tier, ssh, processes, history } = machine
  if (kind !== 'remote' || tier !== 'basic' || ssh || !isRead(machine)) return null
  if (processes?.reason === 'not-read-yet' && now - (history.t[0] ?? now) < YET_MS) return null
  // It runs there already, and its readings do not arrive: installing it again changes nothing.
  const ways = { install: processes?.reason !== 'publishing-off', ssh: canSsh(machine) }
  return ways.install || ways.ssh ? ways : null
}

/** A name that every terminal takes as it is between double quotes: Bash, Zsh, PowerShell and cmd.exe among them. It
 *  has nothing that ends them, names a variable or runs something, nor begins as an option does. */
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()'’-]*$/u

/** What installs FleetStats on a paired host, to be written in a terminal of this computer. The host goes by its
 *  name, or by its id in Orca where the name would not do; with none, there is where to write it. */
export function installCommand(machines: readonly Pick<MachineView, 'kind' | 'host'>[], host: Pick<MachineView, 'id' | 'name' | 'idOnly'> | null = null): string {
  // On Linux a plain `orca` is usually GNOME's screen reader, and Orca's command has another name (src/cli.ts).
  const orca = localSystem(machines) === 'linux' ? 'orca-ide' : 'orca'
  const which = host ? (!host.idOnly && PLAIN.test(host.name) ? host.name : host.id) : say('add.name')
  return `${orca} plugin install juanvillasanteg.fleetstats --environment "${which}"`
}
