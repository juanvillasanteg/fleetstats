// A host in the quick view, which the status bar item opens: how it is now and nothing of before.
import type { MachineView } from '../../../src/model.ts'
import { byTrouble, urgencyOf } from '../../../src/trouble.ts'
import { percent } from '../text/figures.ts'
import { say } from '../text/index.ts'
import type { Age } from './coming.ts'
import { arrange, label, type Fleet, type Machine } from './fleet.ts'
import { besideOf } from './host.ts'
import { isAlarming, isRead, memoryOf, statusOf } from './status.ts'
import { howOf } from './story.ts'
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
  const { level, alarm } = statusOf(machine)
  const beside = besideOf(machine, fleet)
  // Why a host is as it is takes going over its history, so it is asked only of the ones that say it.
  const how = alarm && !beside ? howOf(machine, fleet).why : joined([say(`state.${level}`), beside])
  return { id: machine.id, name: label(machine), how, alarm, coming, bars: barsOf(machine) }
}

/**
 * The hosts with those in trouble first. As the view opens, with none `before`, the worst of them is the one
 * that the status bar names. From then on each stays where it was, and only one that gets into trouble goes
 * to the top: one that comes and goes over its limit does not move the others each time. While they are `held`
 * not even that one does, for nobody to press another than the one that was there.
 */
export function placedOf(machines: readonly Machine[], before: readonly string[], held: boolean): Machine[] {
  if (!before.length) return byTrouble(machines)
  const placed = arrange(machines, before)
  return held ? placed : [...placed.filter(urgencyOf), ...placed.filter((machine) => !urgencyOf(machine))]
}
