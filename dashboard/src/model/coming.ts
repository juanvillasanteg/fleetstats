// The hosts that are on their way: until each one comes there is an empty card in its place, or an empty line, so
// that nothing moves when it does.
import type { FleetView } from '../data/binding.ts'
import type { Last } from '../data/prefs.ts'
import type { MachineView } from '../../../src/model.ts'
import { isInLine } from './fleet.ts'
import { isWaiting } from './notice.ts'

/** How long something has been on its way: `new` while it is too soon to show anything. Once it has
 *  taken too long there is none: it is not on its way any more. It goes with the rest of what is shown
 *  of a host, for all of it to be left as it was while something covers it. */
export type Age = 'new' | 'late'

/** On the page of a host, how high the cards that every host has are, more or less: that of its
 *  processor and that of its processes. */
export const COMING = [270, 178] as const

/** Where a host will be: an empty card, or an empty line if it was in one. */
export type Room = { id: string; room: true; line: boolean; coming: Age | null }
/** Those of a computer, which share a card. */
export type Computer<H> = { id: string; hosts: H[] }

/** How these computers are now, for each to have its room the next time. */
export const lastOf = (computers: readonly (readonly MachineView[])[], turned: readonly string[]): Last =>
  computers.map((machines) => machines.map((machine) => ({ id: machine.id, ...(isInLine(machine, turned) && { line: true as const }) })))

/** How many hosts are still to come: those of the last time that are not there, until Orca says which ones it has, or
 *  that it cannot. */
export function comingOf(view: FleetView | null, last: Last): number {
  if (!isWaiting(view)) return 0
  const there = new Set(view?.machines.map(({ id }) => id))
  return last.flat().filter(({ id }) => !there.has(id)).length
}

/** The computers with room for the hosts of the last time that have not come, which have been `coming` for so long, each
 *  where it was. One that has come and is of another computer now has its place there. */
export function withRoom<H extends { id: string }>(computers: readonly Computer<H>[], last: Last, coming: Age | null): Computer<H | Room>[] {
  const roomFor = ({ id, line }: Last[number][number]): Room => ({ id: `room ${id}`, room: true, line: line === true, coming })
  const out: Computer<H | Room>[] = [...computers]
  const there = new Set(computers.flatMap(({ hosts }) => hosts.map(({ id }) => id)))
  /** After the one that was before it. */
  let at = 0
  for (const known of last) {
    const found = out.findIndex(({ hosts }) => hosts.some(({ id }) => known.some((one) => one.id === id)))
    const own = out[found]
    if (own) {
      const were = known.flatMap((one) => own.hosts.find(({ id }) => id === one.id) ?? (there.has(one.id) ? [] : roomFor(one)))
      out[found] = { id: own.id, hosts: [...were, ...own.hosts.filter((host) => !were.includes(host))] }
      at = found + 1
    } else out.splice(at++, 0, { id: `room ${known[0]!.id}`, hosts: known.map(roomFor) })
  }
  return out
}
