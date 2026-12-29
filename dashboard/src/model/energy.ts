// When the panel saves energy, and the pace of all that is on screen: how often it is read, asked for and drawn. The
// worker goes at the pace that the panel says, and knows nothing of this.
import type { MachineView } from '../../../src/model.ts'

/** When to save energy. */
export const SAVINGS = ['never', 'battery', 'always'] as const
export type Saving = (typeof SAVINGS)[number]

/** While it saves energy, what is on screen goes this often, ms. */
export const SAVING_MS = 10_000

/** What is known of what powers this computer: whether it has a battery, and whether it runs on it. */
export type Power = { battery: boolean; unplugged: boolean }
export const UNKNOWN: Power = { battery: false, unplugged: false }

/** The same after a reading of the hosts. What it does not say is as it was `before`: a battery can be slow to answer,
 *  or not know for a moment as it is unplugged. */
export function powerOf(machines: readonly Pick<MachineView, 'kind' | 'system'>[], before: Power): Power {
  const reading = machines.find(({ kind }) => kind === 'local')?.system?.battery
  if (!reading) return before
  const { present: battery, source } = reading
  return { battery, unplugged: battery && (source === null ? before.unplugged : source === 'battery') }
}

export const isSaving = (saving: Saving, { unplugged }: Power): boolean => saving === 'always' || (saving === 'battery' && unplugged)

/** How often it goes, of the `rate` that is chosen: never more often than that. */
export const paceOf = (rate: number, saves: boolean): number => (saves ? Math.max(rate, SAVING_MS) : rate)
