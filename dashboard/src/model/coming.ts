// The hosts that are on their way: until each one comes there is an empty card in its place, or an empty line, as tall
// as it was, so that nothing moves when it does.
import type { FleetView } from '../data/binding.ts'
import type { Last } from '../data/prefs.ts'
import type { MachineView } from '../../../src/model.ts'
import { isAdded, isInLine } from './fleet.ts'
import type { Shape } from './host.ts'
import { isWaiting } from './notice.ts'

/** How long something has been on its way: `new` while it is too soon to show anything. Once it has
 *  taken too long there is none: it is not on its way any more. It goes with the rest of what is shown
 *  of a host, for all of it to be left as it was while something covers it. */
export type Age = 'new' | 'late'

/** On the page of a host, how high the cards that every host has are, more or less: that of its
 *  processor and that of its processes. */
export const COMING = [270, 178] as const

/** Where a host will be: an empty card, or an empty line if it is in one. `shape`: what there will be of it. */
export type Room = { id: string; room: true; line: boolean; shape: Shape; coming: Age | null }
/** Those of a computer, which share a card. */
export type Computer<H> = { id: string; hosts: H[] }

/** How these computers are now, for each host to have its room the next time. `shapes`: what there is of each one, once known. */
export const lastOf = (computers: readonly (readonly MachineView[])[], shapes: ReadonlyMap<string, Shape>): Last =>
  computers.map((machines) => machines.map((machine) => {
    const shape = shapes.get(machine.id) ?? 'graphs'
    return { id: machine.id, ...(!isAdded(machine) && { hangs: true as const }), ...(shape !== 'graphs' && { shape }) }
  }))

/** What there will be of a host that is there and has not been read yet: what there was. */
export const awaitedShape = (last: Last, id: string): Shape => last.flat().find((one) => one.id === id)?.shape ?? 'graphs'

/** The hosts that are still to come: those of the last time that are not there, until Orca says which ones it has, or
 *  that it cannot. */
export function comingOf(view: FleetView | null, last: Last): Last[number] {
  if (!isWaiting(view)) return []
  const there = new Set(view?.machines.map(({ id }) => id))
  return last.flat().filter(({ id }) => !there.has(id))
}

/** The computers with room for the hosts of the last time that have not come, which have been `coming` for so long, each
 *  where it was. One that has come and is of another computer now has its place there. */
export function withRoom<H extends { id: string }>(computers: readonly Computer<H>[], last: Last, turned: readonly string[], coming: Age | null): Computer<H | Room>[] {
  const roomFor = (host: Last[number][number]): Room => ({ id: `room ${host.id}`, room: true, line: isInLine(host, turned), shape: host.shape ?? 'graphs', coming })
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
