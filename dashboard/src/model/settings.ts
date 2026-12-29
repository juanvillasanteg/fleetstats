// The settings that take more than a row: each has a page of its own, and its row says what is chosen now.
import { BUSIEST, type Bar } from '../../../src/status-bar-shows.ts'
import type { MachineView } from '../../../src/model.ts'
import type { Prefs } from '../data/prefs.ts'
import { figure, say } from '../text/index.ts'
import { rowsIn } from './bar.ts'

export const SECTIONS = ['hosts', 'statusBar', 'appearance'] as const
export type Section = (typeof SECTIONS)[number]

/** Nothing while Orca does not say. `listed`, as in the list of them (bar.ts). */
function inBar(bar: Bar | null, machines: readonly MachineView[], listed: boolean): string[] {
  if (!bar) return []
  if (!bar.on) return [say('settings.off')]
  if (!bar.hosts.length) return [say(bar.others ? 'settings.statusBar.warnings' : 'settings.statusBar.nothing')]
  return rowsIn(bar.hosts, machines, listed).map(({ id, name }, i) => (id === BUSIEST && i ? say('settings.statusBar.busiest') : name))
}

type From = { hosts: readonly unknown[]; /** Orca has said which ones it has. */ known: boolean; bar: Bar | null; machines: readonly MachineView[]; listed: boolean; prefs: Pick<Prefs, 'style' | 'colors'> }
/** What is chosen in each of them, a few words for each thing, as they go one after another. Of the `hosts` that are listed
 *  there, how many: while they are on their way there are fewer, and nothing is said. */
export const chosenIn = ({ hosts, known, bar, machines, listed, prefs: { style, colors } }: From): Record<Section, string[]> => ({
  hosts: known ? [figure(hosts.length)] : [],
  statusBar: inBar(bar, machines, listed),
  appearance: [say(`settings.style.${style}`), say(`settings.colors.${colors}`)]
})
