// How a host is, in one level, and which of its components says so.
import type { FleetThresholds, HealthLevel, MachineView } from '../../../src/model.ts'

export type Level = 'idle' | HealthLevel | 'unknown' | 'waiting' | 'connecting' | 'offline'
export type Status = {
  level: Level
  /** Worth a warning: strained, critical, or gone while its memory was short. */
  alarm: boolean
  /** The component that set the level, from busy up. */
  metric: 'cpu' | 'memory' | null
}

const RANK: Record<HealthLevel, number> = { ok: 0, busy: 1, strained: 2, critical: 3 }
const rank = (level: HealthLevel | null): number => (level === null ? 0 : RANK[level])
/** Whether something is so loaded that it is a warning. */
export const isAlarming = (level: HealthLevel | null): boolean => rank(level) >= RANK.strained

/** Memory that can be shown. A host can say how much it has and nothing of how much it uses. */
export const memoryOf = (machine: MachineView): NonNullable<MachineView['memory']> | null =>
  machine.memory && machine.memory.kind !== 'unavailable' && machine.memory.total > 0 ? machine.memory : null

/** Whether there is any reading of it to show now. */
export const isRead = (machine: MachineView): boolean => machine.online && (machine.cpu.percent !== null || memoryOf(machine) !== null)

export function statusOf(machine: MachineView): Status {
  const quiet = { alarm: false, metric: null }
  if (!machine.online) return { ...quiet, level: machine.status === 'connecting' ? 'connecting' : 'offline', alarm: Boolean(machine.lost) }
  if (!isRead(machine)) return { ...quiet, level: 'waiting' }
  const { level, cpu, memory } = machine.health
  if (level === 'unknown') return { ...quiet, level }
  if (level !== 'ok') return { level, alarm: isAlarming(level), metric: rank(memory) > rank(cpu) ? 'memory' : 'cpu' }
  const idle = (machine.cpu.percent ?? 100) < 10 && (machine.system?.gpu?.percent ?? 0) < 10 && (memoryOf(machine)?.percent ?? 100) < 60
  return { ...quiet, level: idle ? 'idle' : 'ok' }
}

/** How much a host needs somebody, as the status bar has it (src/status-bar.ts): 0 for one that is not a warning,
 *  and one that stopped answering while its memory was short before one that is as short of it. */
export function urgencyOf(machine: MachineView): number {
  if (machine.lost) return Math.max(rank(machine.lost.level), RANK.strained) + 0.5
  const { alarm, level } = statusOf(machine)
  return alarm ? rank(level as HealthLevel) : 0
}

/** Whether its first readings are on their way: nothing says that they will not come. */
export const isComing = (machine: MachineView): boolean => ['connecting', 'waiting'].includes(statusOf(machine).level) && !machine.ssh?.problem

/** The percentage from which a component is drawn as a warning, or null where it has none: an
 *  estimated CPU is never judged, and neither is a Mac's memory in use, which is nearly full by
 *  design (its pressure is judged instead). */
export function limitOf(machine: MachineView, metric: 'cpu' | 'memory', thresholds: FleetThresholds): number | null {
  if (metric === 'cpu') return machine.cpu.source === 'load' ? null : thresholds.cpu.strained
  return machine.memory?.reliable && machine.memory.kind !== 'used' ? thresholds.memory.strained : null
}
