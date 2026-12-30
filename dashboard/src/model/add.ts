// What is said to add another computer, or to see more of one that has only what Orca tells of it.
import type { BeaconState, MachineView } from '../../../src/model.ts'
import { hasNoPlugin } from '../../../src/same-host.ts'
import { say } from '../text/index.ts'
import { isWslHere, localSystem } from './fleet.ts'
import { canSsh, readingOf } from './ssh.ts'
import { isRead } from './status.ts'
import type { Line } from './view.ts'

/** Why a host has only what Orca tells of it: the plugin is not there, it is and does not run, it runs and its readings
 *  do not arrive, its Orca has no plugins, or Orca does not say. */
type OnHost = Exclude<BeaconState['remotePlugin'], 'other'>
/** How a computer can be added, or more of it seen: over SSH, paired with Orca, or with the plugin on it, by how that is
 *  there now. */
export type Way = 'ssh' | 'orca' | OnHost
/** What there is to say of a host that has only what Orca tells of it. */
export type More = { plugin: OnHost; ways: Way[] }

/** For this long a host that may have the plugin may only be on its way to being read in full: it takes some seconds
 *  from when it is reached or this computer wakes up, and one read of its log that fails is tried again within this. */
export const FOUND_OUT_MS = 60_000

/** That there is more to see of a paired host; null of any other, and until that is known: at once if its Orca says
 *  that it has no plugin. One that is read from here says itself what is wrong. */
export function moreOf(machine: MachineView, now: number): More | null {
  const { ssh, basicSince, beacon: { remotePlugin: plugin } } = machine
  if (ssh || isWslHere(machine) || basicSince === undefined || !isRead(machine)) return null
  if (!hasNoPlugin(plugin) && now - basicSince < FOUND_OUT_MS) return null
  // Fleet Monitor is there and its readings do not arrive: FleetStats can be installed beside it.
  const there = plugin === 'other' ? 'absent' : plugin
  return { plugin: there, ways: canSsh(machine) ? ['ssh', there] : [there] }
}

/** What is read of it now, in a sentence or in a few words. */
export function readNow(machine: MachineView): string {
  if (machine.online && machine.tier === 'basic') return say(machine.cpu.percent === null ? 'more.now.memory' : 'more.now')
  const { text, why } = readingOf(machine)
  return why || text
}

/** The steps to add one with Orca, before what is to be written in a terminal. */
export const stepsToAdd = (): Line[] => (['add.share', 'add.pair', 'add.install'] as const).map((key) => ({ icon: null, text: say(key) }))
/** What there is to do on a host that has the plugin, or may have it. */
export function toDoOn(plugin: More['plugin']): Line[] {
  if (plugin === 'absent' || plugin === 'unsupported') return []
  return [{ icon: plugin === 'unknown' ? 'plug' : 'on', text: say(`more.plugin.${plugin}.do`, { share: say('settings.share') }) }]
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
