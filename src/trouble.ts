// Which machines need somebody, and which one first: the one that the status bar names, and the first of the
// panel's quick view. Apart from src/health.ts, which says it in every language, because the panel uses it too.
import type { HealthLevel, LostReading, MachineState } from './model.ts'

export const HEALTH_ORDER: readonly HealthLevel[] = ['ok', 'busy', 'strained', 'critical']

export function rank(level: HealthLevel | 'unknown'): number {
  return level === 'unknown' ? -1 : HEALTH_ORDER.indexOf(level)
}

/** The level a machine that stopped answering while its memory was elevated is ranked at: its last
 *  memory level, and never below strained. */
export function lostLevel(lost: LostReading): HealthLevel {
  return rank(lost.level) >= rank('strained') ? lost.level : 'strained'
}

/** CPU read by a sampler (here or in a remote's beacon), as opposed to estimated from load. */
export function isMeasuredCpu(source: string | null): boolean {
  return source === 'sampler' || source === 'beacon'
}

/** How much a machine needs attention: 0 when it needs none, as when it is only busy. One that is lost goes
 *  before one that is at the level it was at. */
export function urgencyOf(machine: MachineState): number {
  if (machine.lost) return rank(lostLevel(machine.lost)) + 0.5
  const level = machine.online ? rank(machine.health.level) : 0
  return level >= rank('strained') ? level : 0
}

/** Measured CPU, or 0 where there is only an estimate, which never ranks a machine. */
const measuredCpu = ({ cpu }: MachineState): number => (isMeasuredCpu(cpu.source) ? (cpu.percent ?? 0) : 0)

/** The ones in trouble first, the worst before: of two alike the one lost last, the one with the busiest CPU,
 *  this computer, and at last by name. The others stay as they were. */
export function byTrouble<M extends MachineState>(machines: readonly M[]): M[] {
  const worse = (a: M, b: M): number =>
    urgencyOf(b) - urgencyOf(a) ||
    (b.lost?.since ?? 0) - (a.lost?.since ?? 0) ||
    measuredCpu(b) - measuredCpu(a) ||
    Number(b.kind === 'local') - Number(a.kind === 'local') ||
    a.name.localeCompare(b.name)
  return [...machines.filter(urgencyOf).sort(worse), ...machines.filter((machine) => !urgencyOf(machine))]
}
