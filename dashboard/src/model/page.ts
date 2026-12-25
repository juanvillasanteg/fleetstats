// The page of a host: its cards in their places, and what is said around them.
import type { MachineView } from '../../../src/model.ts'
import type { Cores } from '../data/cores.ts'
import { figure, say } from '../text/index.ts'
import { lasting, memoryTotal } from '../text/figures.ts'
import type { Age } from './coming.ts'
import { modelName, parentOf, type Fleet } from './fleet.ts'
import { PARTS, type Part } from './host.ts'
import { CARDS, layoutOf } from './layout.ts'
import { VIEWS } from './parts/index.ts'
import type { Processes } from './processes.ts'
import { isComing, isRead, statusOf } from './status.ts'
import { storyOf } from './story.ts'
import { joined, some, type CardView, type Host, type PanelView, type Tone } from './view.ts'

export function hostOf(machine: MachineView, fleet: Fleet, cores: Cores | null, processes: Processes, by: Host['by'] = 'cpu', coming: Age | null = null): Host {
  return { machine, fleet, guest: parentOf(machine, fleet.machines) !== null, cores, processes, by, coming }
}

export type PageCard = CardView & { part: Part; name: string; tone: Tone; wide: boolean }

export function cardsOf(host: Host): PageCard[] {
  if (!isRead(host.machine)) return []
  const cards = new Map<Part, CardView>()
  for (const { part, show } of CARDS) {
    const card = show && VIEWS[part].has(host) ? VIEWS[part].card(host) : null
    if (card) cards.set(part, card)
  }
  return layoutOf(CARDS, (part) => cards.has(part)).map(({ part, wide }) => ({ ...cards.get(part)!, part, wide, name: VIEWS[part].name(host), tone: VIEWS[part].tone }))
}

/** The components a host has a panel for. */
export const partsOf = (host: Host): { part: Part; name: string; tone: Tone }[] =>
  isRead(host.machine) ? PARTS.filter((part) => VIEWS[part].has(host)).map((part) => ({ part, name: VIEWS[part].name(host), tone: VIEWS[part].tone })) : []

/** One component's panel. One that was open and is not there any more says so, or that it is on its way. */
export function panelOf(part: Part, host: Host): PanelView {
  const { machine, fleet } = host
  if (isComing(machine)) return { say: storyOf(machine, statusOf(machine), fleet), blocks: [] }
  return isRead(machine) && VIEWS[part].has(host) ? VIEWS[part].panel(host) : { say: say('say.notNow'), blocks: [] }
}

/** Under the host's name: "This computer · up 4d 7h · 34 ms". */
export function factsOf(machine: MachineView, tag: string): string {
  const up = machine.online ? some(machine.host.uptimeSec, (seconds) => say('page.up', { time: lasting(seconds * 1_000) })) : null
  const answers = machine.online && machine.kind === 'remote' ? some(machine.latencyMs, (ms) => say('unit.ms', { value: figure(ms) })) : null
  return joined([tag, up, answers])
}

/** At the foot of the page: what the machine is. */
export function aboutHost({ host, memory, system, tier }: MachineView): string[] {
  const cores = some(host.cores, (count) => say('note.cores', { count }))
  const model = modelName(host.cpuModel)
  const processor = model && cores ? say('page.about.processor', { model, cores }) : (model ?? cores)
  const rest = [modelName(system?.gpu?.name), some(memory?.total, (total) => say('page.about.memory', { size: memoryTotal(total) }))].filter(Boolean).join(', ')
  return [processor ?? '', rest, tier === 'basic' ? say('page.basic') : ''].filter(Boolean)
}
