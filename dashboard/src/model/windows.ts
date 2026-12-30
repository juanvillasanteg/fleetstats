// The Windows of a WSL that is read over SSH: where showing it too can be chosen, whose connection it is read by, and the
// way from the page of each of the two to the other.
import type { MachineView, SshProblem, SshTest, SshTo } from '../../../src/model.ts'
import { say } from '../text/index.ts'
import { isAdded, isWslHere, label, parentOf, systemOf, throughOf, windowsNamed, type System } from './fleet.ts'

export type WindowsChoice = { on: boolean; note?: string; why?: string }
/** Whether the Windows of a WSL is shown too, and what to know of that where it is chosen: what it costs, on pointing at it
 *  (`why`), or, of one that is in the fleet by itself and so is shown once, which it is (`note`). Null where there is nothing to choose: only a WSL over SSH
 *  brings its Windows, and one that is there without being asked for needs no more. What is on can always be taken out,
 *  also before its host has said that it is a WSL. `asked`: what has been chosen and is still on its way, by the WSL that it
 *  is of, which is already so for who looks. */
export function windowsChoice(machine: MachineView, machines: readonly MachineView[], asked: ReadonlyMap<string, boolean> = new Map()): WindowsChoice | null {
  const is = machine.ssh?.windows !== undefined
  const on = asked.get(machine.id) ?? is
  if (!is && !asked.has(machine.id) && !(machine.ssh && machine.host.wsl)) return null
  const windows = parentOf(machine, machines)
  if (!windows || windows.ssh?.wsl === machine.id) return { on, why: say('windows.cost') }
  if (!is) return null
  if (windows.kind === 'local') return { on, note: say('windows.twin.local') }
  const through = throughOf(windows, machines)
  return { on, note: through ? say('host.tag.through', { host: label(through) }) : say('windows.twin', { host: label(windows) }) }
}

/** Whether the sheet asks it of a host that has just answered: of a WSL that was not read over SSH until now. After that it
 *  is among the options of its page. */
export const offersWindows = (test: SshTest | 'trying' | 'lost' | null, chosen: SshTo | null, machines: readonly MachineView[]): boolean =>
  test !== null && typeof test === 'object' && test.ok && test.wsl === true && chosen === null && !windowsNamed(test.name, machines)

/** What is wrong once the WSL has been reached. */
const WITHIN: ReadonlySet<SshProblem | null | undefined> = new Set(['no-windows', 'no-powershell', 'broken'])
/** The host whose connection there is to look at when `machine` cannot be read over SSH: itself or, of a Windows, its WSL.
 *  Null where how that connects has nothing to do with it. */
export function connectionOf(machine: MachineView, machines: readonly MachineView[]): string | null {
  if (isWslHere(machine)) return null
  if (isAdded(machine)) return machine.id
  return WITHIN.has(machine.ssh?.problem) ? null : (throughOf(machine, machines)?.id ?? null)
}

/** What leads from the page of a host to the other system of its computer. With no logo it is to the temperature, the power
 *  and the battery, which only that one knows: they go as icons before the text, and in words in `why`. */
export type Beside = { id: string; system: System | null; text: string; why?: string }

export function besideOf(machine: MachineView, machines: readonly MachineView[], live: boolean): Beside | null {
  const wsl = throughOf(machine, machines)
  if (wsl) return { id: wsl.id, system: systemOf(wsl), text: say('page.wsl') }
  const windows = parentOf(machine, machines)
  if (!windows) return null
  if (!isAdded(windows)) return { id: windows.id, system: systemOf(windows), text: say('page.windows') }
  const host = label(windows)
  return live ? { id: windows.id, system: null, text: say('page.parent.short', { host }), why: say('page.parent', { host }) } : null
}
