// The settings that take more than a row: each has a page of its own, and its row says what is chosen now.
import type { Settings } from '../../../src/settings.ts'
import { BUSIEST, type Bar } from '../../../src/status-bar-shows.ts'
import type { MachineView } from '../../../src/model.ts'
import type { Prefs } from '../data/prefs.ts'
import { percent } from '../text/figures.ts'
import { figure, say } from '../text/index.ts'
import { rowsIn } from './bar.ts'
import { limitRows } from './limits.ts'

export const SECTIONS = ['hosts', 'statusBar', 'appearance', 'limits', 'advanced'] as const
export type Section = (typeof SECTIONS)[number]

/** Nothing while Orca does not say. `listed`, as in the list of them (bar.ts). */
function inBar(bar: Bar | null, machines: readonly MachineView[], listed: boolean): string[] {
  if (!bar) return []
  if (!bar.on) return [say('settings.off')]
  if (!bar.hosts.length) return [say(bar.others ? 'settings.statusBar.warnings' : 'settings.statusBar.nothing')]
  return rowsIn(bar.hosts, machines, listed).map(({ id, name }, i) => (id === BUSIEST && i ? say('settings.statusBar.busiest') : name))
}

/** From where the CPU is in red, and the memory. */
const reds = (kept: Partial<Settings>): string[] =>
  (['cpu', 'memory'] as const).flatMap((what) => limitRows(kept, what).flatMap(({ level, value }) => (level === 'strained' && value !== null ? percent(value) : [])))

type From = { hosts: readonly unknown[]; /** Orca has said which ones it has. */ known: boolean; bar: Bar | null; machines: readonly MachineView[]; listed: boolean; kept: Partial<Settings>; prefs: Pick<Prefs, 'style' | 'colors'> }
/** What is chosen in each of them, a few words for each thing, as they go one after another. Of the `hosts` that are listed
 *  there, how many: while they are on their way there are fewer, and nothing is said. */
export const chosenIn = ({ hosts, known, bar, machines, listed, kept, prefs: { style, colors } }: From): Record<Section, string[]> => ({
  hosts: known ? [figure(hosts.length)] : [],
  statusBar: inBar(bar, machines, listed),
  appearance: [say(`settings.style.${style}`), say(`settings.colors.${colors}`)],
  limits: reds(kept),
  advanced: []
})

/** How often the hosts that are not on screen can be read, seconds. */
const EVERY = [15, 30, 60, 300, 600, 3_600]
/** The same with the one there is, which can be any other. */
export const everyWith = (now: number | undefined): number[] => [...new Set([...EVERY, now ?? EVERY[0]!])].sort((a, b) => a - b)
