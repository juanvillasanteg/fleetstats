// The page of a host: its cards in their places, and what is said around them.
import type { MachineView } from '../../../src/model.ts'
import type { Cores } from '../data/cores.ts'
import { say } from '../text/index.ts'
import type { Age } from './coming.ts'
import { parentOf, tagOf, type Fleet, type Machine } from './fleet.ts'
import { PARTS, type Part } from './host.ts'
import { CARDS, fillRows } from './layout.ts'
import { VIEWS } from './parts/index.ts'
import type { Processes } from './processes.ts'
import { isComing, isRead } from './status.ts'
import { howOf } from './story.ts'
import { noteOf, notNow, type CardView, type Host, type Note, type PanelView } from './view.ts'

/** `more`: what only some places know or have asked for. */
export function hostOf(machine: Machine, fleet: Fleet, cores: Cores | null, processes: Processes, more: Partial<Pick<Host, 'by' | 'coming' | 'adapters' | 'traffic'>> = {}): Host {
  return { machine, fleet, guest: parentOf(machine, fleet.machines) !== null, cores, processes, by: 'cpu', coming: null, adapters: [], traffic: null, ...more }
}

/** Whether a host has a component that can be told of now. One whose first reading is on its way has none,
 *  not even what is known of it already: it comes with the rest. */
const isThere = (part: Part, host: Host): boolean => !isComing(host.machine) && (isRead(host.machine) || VIEWS[part].always === true) && VIEWS[part].has(host)

export type PageCard = CardView & { part: Part; name: string; tone: Part; wide: boolean; last: boolean }

export function cardsOf(host: Host): PageCard[] {
  const cards = CARDS.flatMap(({ part, wide, show, last = false }): PageCard[] => {
    const view = VIEWS[part]
    const card = show && isThere(part, host) ? view.card(host) : null
    return card ? [{ ...card, part, tone: card.tone ?? part, wide: wide || card.wide === true, last, name: view.name() }] : []
  })
  return fillRows(cards)
}

/** The components a host has a panel for. */
export const partsOf = (host: Host): { part: Part; name: string }[] =>
  PARTS.filter((part) => isThere(part, host)).map((part) => ({ part, name: VIEWS[part].name() }))

/** One component's panel. One that was open and is not there any more says so, or that it is on its way. */
export function panelOf(part: Part, host: Host): PanelView {
  const { machine, fleet } = host
  if (isComing(machine)) return { blocks: [], none: howOf(machine, fleet) }
  return (isThere(part, host) ? VIEWS[part].panel(host) : null) ?? { blocks: [], none: notNow() }
}

/** What kind of host it is, and what is missing of one that has only what Orca tells. */
export const kindOf = (machine: MachineView, machines: readonly MachineView[]): Note => noteOf([tagOf(machine, machines), machine.online && machine.tier === 'basic' ? say('why.basic') : ''])
