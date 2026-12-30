// From where the CPU and the memory are busy, in red and critical, as a person has it in the settings: one after another,
// and none goes past the next.
import { changesIn, PERCENT, usual, type Settings } from '../../../src/settings.ts'

export const LIMITS = {
  cpu: ['cpuBusyPercent', 'cpuStrainedPercent', 'cpuCriticalPercent'],
  memory: ['memoryBusyPercent', 'memoryStrainedPercent', 'memoryCriticalPercent'],
  /** What a Mac has in use, which is only ever busy. */
  mac: ['ramUsedBusyPercent']
} as const
/** What there is from each of them on, in their order. */
const LEVELS = ['busy', 'strained', 'critical'] as const
export type Limited = keyof typeof LIMITS
type LimitKey = (typeof LIMITS)[Limited][number]
/** `value` is null while it is not known, and goes from `min` to `max`. */
export type Limit = { key: LimitKey; level: (typeof LEVELS)[number]; value: number | null; min: number; max: number }

/** In their order, whatever they are kept in, as the worker takes them. */
export function limitRows(kept: Partial<Settings>, what: Limited): Limit[] {
  const keys: readonly LimitKey[] = LIMITS[what]
  const values = keys.flatMap((key) => kept[key] ?? []).sort((a, b) => a - b)
  const areKnown = values.length === keys.length
  return keys.map((key, i) => ({ key, level: LEVELS[i]!, value: areKnown ? values[i]! : null, min: values[i - 1] ?? PERCENT.min, max: values[i + 1] ?? PERCENT.max }))
}

/** What to keep for one of them to be `value`: the others too, as they may be kept in another order. */
export const withLimit = (limits: readonly Limit[], key: LimitKey, value: number): Partial<Settings> =>
  Object.fromEntries(limits.map((limit) => [limit.key, limit.key === key ? value : limit.value]))

const KEYS: readonly LimitKey[] = Object.values(LIMITS).flat()
export const usualLimits: Partial<Settings> = Object.fromEntries(KEYS.map((key) => [key, usual[key]]))
/** Also while they are not known, when there is nothing to go back from. */
export const areUsual = (kept: Partial<Settings>): boolean => !changesIn({ ...usual, ...kept }, usualLimits).length
