// The page of a host: its cards in their places, and what is said around them.
import type { DayTotals, MachineView } from '../../../src/model.ts'
import type { Cores } from '../data/cores.ts'
import { say } from '../text/index.ts'
import { lasting, latency, memoryTotal } from '../text/figures.ts'
import type { Age } from './coming.ts'
import { modelName, parentOf, tagOf, type Fleet, type Machine } from './fleet.ts'
import { PARTS, type Part } from './host.ts'
import { CARDS, fillRows } from './layout.ts'
import { VIEWS } from './parts/index.ts'
import type { Processes } from './processes.ts'
import { isComing, isRead } from './status.ts'
import { howOf } from './story.ts'
import { joined, noteOf, notNow, some, type CardView, type Host, type Note, type PanelView } from './view.ts'

export function hostOf(machine: Machine, fleet: Fleet, cores: Cores | null, processes: Processes, by: Host['by'] = 'cpu', coming: Age | null = null, traffic: DayTotals | null = null): Host {
  return { machine, fleet, guest: parentOf(machine, fleet.machines) !== null, cores, processes, by, coming, traffic }
}

export type PageCard = CardView & { part: Part; name: string; tone: Part; wide: boolean }

export function cardsOf(host: Host): PageCard[] {
  if (!isRead(host.machine)) return []
  const cards = CARDS.flatMap(({ part, wide, show }): PageCard[] => {
    const view = VIEWS[part]
    const card = show && view.has(host) ? view.card(host) : null
    return card ? [{ ...card, part, tone: card.tone ?? part, wide: wide || card.wide === true, name: view.name() }] : []
  })
  return fillRows(cards)
}

/** The components a host has a panel for. */
export const partsOf = (host: Host): { part: Part; name: string }[] =>
  isRead(host.machine) ? PARTS.filter((part) => VIEWS[part].has(host)).map((part) => ({ part, name: VIEWS[part].name() })) : []

/** One component's panel. One that was open and is not there any more says so, or that it is on its way. */
export function panelOf(part: Part, host: Host): PanelView {
  const { machine, fleet } = host
  if (isComing(machine)) return { blocks: [], none: howOf(machine, fleet) }
  return (isRead(machine) && VIEWS[part].has(host) ? VIEWS[part].panel(host) : null) ?? { blocks: [], none: notNow() }
}

/** What kind of host it is, and what is missing of one that has only what Orca tells. */
export const kindOf = (machine: MachineView, machines: readonly MachineView[]): Note => noteOf([tagOf(machine, machines), machine.online && machine.tier === 'basic' ? say('why.basic') : ''])

/** At the foot of the page: what the machine is, for how long it has been running and how soon it
 *  answers. */
export function aboutHost({ kind, online, host, memory, system, latencyMs }: MachineView): string[] {
  const cores = some(host.cores, (count) => say('note.cores', { count }))
  const model = modelName(host.cpuModel)
  const processor = model && cores ? say('page.about.processor', { model, cores }) : (model ?? cores)
  const rest = [modelName(system?.gpu?.name), some(memory?.total, (total) => say('page.about.memory', { size: memoryTotal(total) }))].filter(Boolean).join(', ')
  const up = online ? some(host.uptimeSec, (seconds) => say('page.up', { time: lasting(seconds * 1_000) })) : null
  const answers = online && kind === 'remote' ? some(latencyMs, (ms) => say('page.answers', { time: latency(ms) })) : null
  return [processor ?? '', rest, joined([up, answers])].filter(Boolean)
}
