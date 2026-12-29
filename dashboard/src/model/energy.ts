// When the panel saves energy, and the pace of all that is on screen: how often it is read, asked for and drawn. The
// worker goes at the pace that the panel says, and knows of this only that it has to say soon when this computer is
// unplugged (Showing).
import type { MachineView } from '../../../src/model.ts'
import { isPlugged } from './host.ts'

/** When to save energy. */
export const SAVINGS = ['never', 'battery', 'always'] as const
export type Saving = (typeof SAVINGS)[number]

/** While it saves energy, what is on screen goes this often, ms. */
export const SAVING_MS = 10_000

/** Whether this computer is on battery, after a reading of the hosts. What it does not say is as it was `before`: a
 *  battery can be slow to answer, or not know for a moment as it is unplugged. */
export function isOnBattery(machines: readonly Pick<MachineView, 'kind' | 'system'>[], before: boolean): boolean {
  const reading = machines.find(({ kind }) => kind === 'local')?.system?.battery
  if (!reading) return before
  return !isPlugged(reading) && (reading.source !== null || before)
}

export const isSaving = (saving: Saving, onBattery: boolean): boolean => saving === 'always' || (saving === 'battery' && onBattery)

/** How often it goes, of the `rate` that is chosen: never more often than that. */
export const paceFor = (rate: number, saves: boolean): number => (saves ? Math.max(rate, SAVING_MS) : rate)
