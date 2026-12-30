// The WSLs of this Windows where they are chosen (companions.ts): which there are, and what there is to know of each. What
// there is to say of how one is read is with the rest (ssh.ts).
import type { MachineView, WslSetup } from '../../../src/model.ts'
import { restOf } from '../../../src/wsl-rest.ts'
import { compare, say } from '../text/index.ts'
import { isWslHere, label, parentOf } from './fleet.ts'
import { isReadOver, wrongReading, type Reading } from './ssh.ts'
import type { WindowsChoice } from './windows.ts'

/** One of them, by what Windows calls it by itself, and whether it is shown. `note`: that it is off, that nobody is using
 *  it or, of one that is in the fleet in another way too and so is shown once, which it is. */
export type WslLine = WindowsChoice & { distro: string; name: string; wrong?: Reading }

/** What is known of them besides the hosts that there are. */
export type Known = {
  /** What Windows says of them while that is asked; null until it does. */
  told?: WslSetup | null
  /** What has been chosen and is still on its way, which is already so for who looks. */
  asked?: ReadonlyMap<string, boolean>
  /** The ones that were taken out while they were on screen: they stay there, for that to be undone. */
  left?: ReadonlySet<string>
  /** Those that are on screen already, as they are there: none moves for one that comes, nor for being turned on or off, as
   *  what is pressed then would be another. */
  order?: readonly string[]
}

/** How many of the WSLs of this Windows that are on are in the fleet already and say all of themselves, without having been
 *  chosen here. Which ones they are only they know, and nobody has asked them. */
const readElsewhere = (machines: readonly MachineView[]): number =>
  machines.filter((machine) => machine.host.wsl && !machine.wsl && isReadOver(machine) && parentOf(machine, machines)?.kind === 'local').length

/** Those that were chosen, however they are, and those that are on and could be: but for the ones that are in the fleet by
 *  themselves, where that leaves none. With a doubt all are there: one that turns out to be another host is shown once. */
export function wslsOf(machines: readonly MachineView[], { told = null, asked = new Map(), left = new Set(), order = [] }: Known): WslLine[] {
  const chosen = machines.flatMap((machine): WslLine[] => {
    if (!machine.wsl) return []
    const { distro, name, only } = machine.wsl
    const rest = restOf(machine)
    const wrong = isWslHere(machine) && wrongReading(machine)
    const known = { distro, name, on: asked.get(distro) ?? true }
    // That it can turn itself off is nothing to one that cannot be read.
    if (wrong) return [{ ...known, wrong }]
    if (!only) return [{ ...known, note: say('windows.twin', { host: label(machine) }) }]
    return [rest ? { ...known, note: say(`state.${rest}`), why: say(`story.${rest}`) } : { ...known, why: say('wsl.why') }]
  })
  const others = (told?.distros ?? []).filter(({ distro }) => !chosen.some((one) => one.distro === distro))
  const free = others.filter(({ running, host }) => running && host === undefined)
  const isOffered = free.length > 0 && free.length > readElsewhere(machines)
  const offered = others
    .filter((one) => one.host !== undefined || asked.has(one.distro) || left.has(one.distro) || (isOffered && free.includes(one)))
    .map(({ distro, name, host }): WslLine => ({ distro, name, on: asked.get(distro) ?? host !== undefined, why: say('wsl.why') }))
  const placeOf = ({ distro }: WslLine): number => (order.includes(distro) ? order.indexOf(distro) : order.length)
  // The ones that were chosen are known at once, and what else there is comes a moment later: under them.
  return [...chosen, ...offered].sort((a, b) => placeOf(a) - placeOf(b) || Number(b.on) - Number(a.on) || compare(a.name, b.name))
}

/** What is known of them once Windows has been asked again. With no answer, or one that does not say which are on, it is as it
 *  was: one that was offered goes when it is known to be off. */
export const toldSince = (last: WslSetup | null, now: WslSetup | null): WslSetup | null => (now && (!now.problem || !last || last.problem) ? now : last)

/** What Windows said of them, once one has been chosen, to be read as `host`, or with null taken out. */
export const withChosen = (told: WslSetup | null, distro: string, host: string | null): WslSetup | null =>
  told && {
    ...told,
    distros: told.distros.flatMap((one) => {
      if (one.distro !== distro) return [one]
      const { host: _, gone, ...rest } = one
      if (host !== null) return [{ ...rest, host }]
      // One that is not in Windows any more is nowhere else.
      return gone ? [] : [rest]
    })
  }
