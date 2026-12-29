// When the panel saves energy, and the pace of all that is on screen: how often it is read, asked for and drawn. The
// worker goes at the pace that the panel says, and knows nothing of this.
import type { MachineView } from '../../../src/model.ts'
import { isPlugged } from './host.ts'

/** When to save energy. */
export const SAVINGS = ['never', 'battery', 'always'] as const
export type Saving = (typeof SAVINGS)[number]

/** While it saves energy, what is on screen goes this often, ms. */
export const SAVING_MS = 10_000

/** What powers this computer: its battery, or not. With none there is nothing to save, and while it is not known none is
 *  saved. */
export type Power = 'unknown' | 'none' | 'ac' | 'battery'

/** The same after a reading of the hosts. What it does not say is as it was `before`: a battery can be slow to answer,
 *  or not know for a moment as it is unplugged. A UPS is not a battery of its own. */
export function powerNow(machines: readonly Pick<MachineView, 'kind' | 'system'>[], before: Power): Power {
  const reading = machines.find(({ kind }) => kind === 'local')?.system?.battery
  if (!reading) return before
  if (!reading.present || reading.own === false) return 'none'
  if (isPlugged(reading)) return 'ac'
  return reading.source !== null || before === 'battery' ? 'battery' : 'ac'
}

/** What there is to choose from, and what is chosen of that: with no battery, on battery is as never. */
export const savingsFor = (power: Power): Saving[] => SAVINGS.filter((one) => one !== 'battery' || power !== 'none')
export const chosenOf = (saving: Saving, power: Power): Saving => (savingsFor(power).includes(saving) ? saving : 'never')

export const isSaving = (saving: Saving, power: Power): boolean => saving === 'always' || (saving === 'battery' && power === 'battery')

/** How often it goes, of the `rate` that is chosen: never more often than that. */
export const paceFor = (rate: number, saves: boolean): number => (saves ? Math.max(rate, SAVING_MS) : rate)
