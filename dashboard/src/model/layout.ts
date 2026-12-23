// The cards of a host's page: their order, their width and whether they are shown. A list, so that
// one day each person can have their own.
import type { Part } from './host.ts'

export type CardPlace = { part: Part; /** The whole row, or half of it. */ wide: boolean; show: boolean }

export const CARDS: readonly CardPlace[] = [
  { part: 'cpu', wide: true, show: true },
  { part: 'memory', wide: true, show: true },
  { part: 'processes', wide: true, show: true },
  { part: 'gpu', wide: false, show: true },
  { part: 'vram', wide: false, show: true },
  { part: 'temperature', wide: false, show: true },
  { part: 'power', wide: false, show: true },
  { part: 'network', wide: false, show: true },
  { part: 'disk', wide: false, show: true },
  { part: 'battery', wide: false, show: true }
]

/** The places of the parts a host has. Two halves in a row go side by side, and one left alone
 *  takes the row: there are no holes, whatever is missing. */
export function layoutOf(cards: readonly CardPlace[], has: (part: Part) => boolean): { part: Part; wide: boolean }[] {
  const out = cards.filter(({ part, show }) => show && has(part)).map(({ part, wide }) => ({ part, wide }))
  let alone: { wide: boolean } | null = null
  for (const card of out) {
    if (card.wide) {
      if (alone) alone.wide = true
      alone = null
    } else alone = alone ? null : card
  }
  if (alone) alone.wide = true
  return out
}
