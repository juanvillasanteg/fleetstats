// What is known of a computer between one read and the next (src/linux-system.ts, src/mac-system.ts,
// src/win-system.ts): each figure with when it was read, and for how long it may be told of.
import type { TempReading } from './model.ts'

/** How long a value may be carried past a failed read. */
export const SYSTEM_MAX_AGE = {
  netMs: 12_000,
  diskIoMs: 50_000,
  gpuMs: 70_000,
  tempMs: 70_000,
  powerMs: 70_000,
  /** It changes from one moment to the next. */
  speedMs: 20_000,
  batteryMs: 180_000,
  spaceMs: 180_000
} as const

/** A value and when it was read, on the reader's monotonic clock. */
export type Held<T> = { value: T; at: number }

/** The two parts of a temperature reading, which are not read together. */
export type CpuTemp = Pick<TempReading, 'cpuC' | 'cpuZone'>
export type GpuTemp = Pick<TempReading, 'gpuC' | 'gpuOff'>

/** What is held with how old it is, from a second on. */
export function aged<T extends object>({ value, at }: Held<T>, now: number): T & { ageMs?: number } {
  const ageMs = Math.max(0, Math.round(now - at))
  return ageMs >= 1_000 ? { ...value, ageMs } : value
}

/** `part` while it is no older than `max`. */
export function young<T>(part: Held<T> | null, max: number, now: number): Held<T> | null {
  return part && Math.max(0, now - part.at) <= max ? part : null
}
