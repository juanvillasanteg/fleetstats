// The hosts that are on their way: until each one comes there is an empty card in its place, so that
// nothing moves when it does.
import type { FleetView } from '../data/binding.ts'
import { isWaiting } from './notice.ts'

/** On the page of a host, how high the cards that every host has are, more or less: that of its
 *  processor and that of its memory. */
export const COMING = [320, 184] as const

/** An empty card, where a host will be. */
export type Room = { id: string; room: true }

/** How many hosts are still to come: as many as the last time, until Orca says which ones it has, or
 *  that it cannot. */
export const comingOf = (view: FleetView | null, last: number): number => (isWaiting(view) ? Math.max(0, last - (view?.machines.length ?? 0)) : 0)

/** The hosts' cards with room for `count` more: where the person's `order` says that one is missing,
 *  and else after all of them. */
export function withRoom<C extends { id: string }>(cards: readonly C[], order: readonly string[], count: number): (C | Room)[] {
  const out: (C | Room)[] = [...cards]
  // Counting down, so that as a host comes the others keep theirs.
  const room = (): Room => ({ id: `room ${count--}`, room: true })
  let next = out.length
  for (const id of [...order].reverse()) {
    const at = out.findIndex((card) => card.id === id)
    if (at >= 0) next = at
    else if (count > 0) out.splice(next, 0, room())
  }
  while (count > 0) out.push(room())
  return out
}
