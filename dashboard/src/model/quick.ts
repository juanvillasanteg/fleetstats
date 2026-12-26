// A host in the quick view, which the status bar item opens: how it is now and nothing of before.
import type { MachineView } from '../../../src/model.ts'
import { percent } from '../text/figures.ts'
import { say } from '../text/index.ts'
import type { Age } from './coming.ts'
import { arrange, type Fleet, type Machine } from './fleet.ts'
import { sayingOf } from './host.ts'
import { isAlarming, isRead, memoryOf, urgencyOf } from './status.ts'
import { joined } from './view.ts'

/** Something that is more or less full, or busy. */
export type Bar = { part: 'cpu' | 'memory' | 'gpu'; name: string; /** From 0 to 100. */ value: number; figure: string; red: boolean }

export type Glance = {
  id: string
  name: string
  /** How it is, in a word; or why, when that is a warning. */
  how: string
  alarm: boolean
  /** For how long its first readings have been on their way, if they are. */
  coming: Age | null
  bars: Bar[]
  /** How busy its processor is, which its pulse goes by; null when that is not known. */
  load: number | null
}

/** Only what it says now: with no GPU, or with one that says nothing, there is no bar for it. */
function barsOf(machine: MachineView): Bar[] {
  if (!isRead(machine)) return []
  const { cpu, health, system } = machine
  const memory = memoryOf(machine)
  const bar = (part: Bar['part'], name: string, value: number | null | undefined, red = false, about = ''): Bar[] =>
    typeof value === 'number' ? [{ part, name, value: Math.round(value), figure: about + percent(value), red }] : []
  return [
    ...bar('cpu', say('part.cpu'), cpu.percent, isAlarming(health.cpu), cpu.source === 'load' ? '~' : ''),
    // What Orca reads of a Mac is its memory pressure, which is not memory in use.
    ...bar('memory', say(memory?.kind === 'pressure' ? 'quick.pressure' : 'quick.memory'), memory?.percent, isAlarming(health.memory)),
    ...bar('gpu', say('part.gpu'), system?.gpu?.percent)
  ]
}

export function glanceOf(machine: Machine, fleet: Fleet, coming: Age | null = null): Glance {
  const { id, name, how, alarm, aside } = sayingOf(machine, fleet)
  return { id, name, how: alarm && !aside ? how.why : joined([how.text, aside]), alarm, coming, bars: barsOf(machine), load: isRead(machine) ? machine.cpu.percent : null }
}

/**
 * The hosts with those in trouble first. As the view opens, with none `before`, the worst of them is the one
 * that the status bar names. From then on each stays where it was, and only one that gets into trouble goes
 * to the top: one that comes and goes over its limit does not move the others each time. While they are `held`
 * not even that one does, for nobody to press another than the one that was there.
 */
export function byTrouble(machines: readonly Machine[], before: readonly string[], held = false): Machine[] {
  if (before.length) {
    const placed = arrange(machines, before)
    return held ? placed : [...placed.filter(urgencyOf), ...placed.filter((machine) => !urgencyOf(machine))]
  }
  const measured = ({ cpu }: Machine): number => (cpu.source === 'load' ? 0 : (cpu.percent ?? 0))
  const worse = (a: Machine, b: Machine): number => urgencyOf(b) - urgencyOf(a) || (b.lost?.since ?? 0) - (a.lost?.since ?? 0) || measured(b) - measured(a)
  return [...machines.filter(urgencyOf).sort(worse), ...machines.filter((machine) => !urgencyOf(machine))]
}
