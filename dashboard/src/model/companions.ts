// What can be shown under a host, or not, as another system of the same computer: the Windows of a WSL that is read over SSH
// (windows.ts) and, under this computer, the WSLs of its own (wsls.ts). In the settings each is a line under that host, and
// on the page of the host one more option.
import type { MachineView } from '../../../src/model.ts'
import { say } from '../text/index.ts'
import { label, type System } from './fleet.ts'
import { wrongReading, type Reading } from './ssh.ts'
import { windowsChoice, type WindowsChoice } from './windows.ts'
import { wslsOf, type Known } from './wsls.ts'

export type Companion = WindowsChoice & {
  /** What it is turned on and off by: of a Windows, the id of its WSL; of a WSL, what Windows calls it by itself. */
  key: string
  system: System
  /** In its line, by itself for a screen reader, and among the options of the page. */
  text: string
  name: string
  option: string
  wrong?: Reading
}

export function companionsOf(machine: MachineView, machines: readonly MachineView[], known: Known = {}): Companion[] {
  const host = label(machine)
  if (machine.kind === 'local') return wslsOf(machines, known).map(({ distro, name, ...choice }) => ({ ...choice, key: distro, system: 'linux', text: say('wsl.its', { name }), name: say('wsl.of', { name, host }), option: say('wsl.show', { name }) }))
  const choice = windowsChoice(machine, machines, known.asked)
  if (!choice) return []
  const its = choice.on ? machines.find(({ ssh }) => ssh?.wsl === machine.id) : undefined
  const wrong = its && wrongReading(its)
  return [{ ...choice, ...(wrong && { wrong }), key: machine.id, system: 'windows', text: say('page.windows'), name: say('windows.of', { host }), option: say('windows.show') }]
}
