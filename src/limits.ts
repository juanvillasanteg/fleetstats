// From where the CPU and the memory of a host are busy, in red and critical: what there is until a person chooses. It is
// not with what goes by them (src/health.ts), which brings in every language, for the panel to have it too.
import type { FleetThresholds, HealthThresholds } from './model.ts'

export type HealthSettings = { cpu: HealthThresholds; memory: HealthThresholds }

export const DEFAULT_HEALTH: HealthSettings = {
  cpu: { busy: 70, strained: 85, critical: 95 },
  memory: { busy: 75, strained: 88, critical: 95 }
}

/** Rules that apply only to a machine that reports real RAM usage (a Mac that runs the plugin): RAM in use, as Activity
 *  Monitor counts it, at which it counts as busy. */
export type MemoryRules = { ramUsedBusyPercent: number }
export const DEFAULT_MEMORY_RULES: MemoryRules = { ramUsedBusyPercent: 90 }

/** All of them, as the panel is told. */
export const thresholdsOf = ({ health, memoryRules }: { health: HealthSettings; memoryRules: MemoryRules }): FleetThresholds => ({ ...health, ramUsedBusy: memoryRules.ramUsedBusyPercent })

/** Thresholds in rising order whatever order they are kept in. */
export function orderedThresholds(raw: HealthThresholds): HealthThresholds {
  const [busy, strained, critical] = [raw.busy, raw.strained, raw.critical]
    .map((value) => Math.min(100, Math.max(0, value)))
    .sort((a, b) => a - b) as [number, number, number]
  return { busy, strained, critical }
}
