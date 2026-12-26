// Which figures of a battery are worth telling, on every system: its readers (src/win-system.ts,
// src/linux-system.ts, src/mac-system.ts) say where they come from.
//
// Many batteries, or what stands between them and the system, give a figure where they have none: zero, the
// same one always, or all the bits there are. What does not go with the rest is left out.
import type { BatteryReading, BatteryWear } from './model.ts'

/** No computer's battery takes or gives more, W: what says so is a figure for "not known". */
export const FLOW_MAX_W = 300
/** Under this, W, nothing goes in or out of one that is held where it is: a charged one takes and loses a
 *  little all the time. */
export const HELD_W = 1
/** Under this, W, there is nothing to tell with one decimal. */
const LEAST_W = 0.05

/**
 * A reading with the watts that go into its battery, or out of it when below zero, if they go with its state.
 * One that does not charge can give while it is plugged in, and BatteryMeter then says that it is in use.
 */
export function withWatts(reading: BatteryReading, watts: number | null): BatteryReading {
  const { present, state, source } = reading
  if (!present || watts === null || !(Math.abs(watts) <= FLOW_MAX_W)) return reading
  if (state === 'charging') return watts >= LEAST_W ? { ...reading, watts } : reading
  if (state === 'discharging') return watts <= -LEAST_W ? { ...reading, watts } : reading
  if (state === null) return reading
  if (Math.abs(watts) < HELD_W) return { ...reading, watts: 0 }
  return watts < 0 && source === 'ac' ? { ...reading, watts } : reading
}

/** The least and the most a computer's battery can hold. */
const HOLDS = { Wh: [1, 1_000], mAh: [100, 200_000] } as const
/** What it holds, over what it held when new: with less or with more than this, one of the two is of another
 *  battery, or in another unit. A new one can hold more than what is written on it. */
const WORN = [0.1, 1.2] as const
/** No battery lasts longer: what says so does not know. */
const MAX_CYCLES = 9_999

const isIn = (value: number, [least, most]: readonly [number, number]): boolean => value >= least && value <= most

/** What is told of how worn a battery is, or undefined when nothing is. `cycles`, of each battery there is: one
 *  that says none does not count them. */
export function wearOf(capacity: BatteryWear['capacity'] | null, cycles: readonly unknown[]): BatteryWear | undefined {
  const isWhole = capacity && isIn(capacity.now, HOLDS[capacity.unit]) && isIn(capacity.new, HOLDS[capacity.unit]) && isIn(capacity.now / capacity.new, WORN)
  const areCounted = cycles.length > 0 && cycles.every((count) => typeof count === 'number' && Number.isInteger(count) && isIn(count, [1, MAX_CYCLES]))
  if (!isWhole && !areCounted) return undefined
  const round = (value: number): number => (capacity!.unit === 'Wh' ? Math.round(value * 10) / 10 : Math.round(value))
  return {
    ...(isWhole && { capacity: { now: round(capacity.now), new: round(capacity.new), unit: capacity.unit } }),
    ...(areCounted && { cycles: [...cycles] as number[] })
  }
}

/** One that has given the same watts for this long, to the last digit, does not measure them. */
export const FIXED_MS = 10 * 60_000
/** How often the time left is worked out from the watts. They are those of a moment, and with every reading it
 *  would jump by hours. */
export const LEFT_EVERY_MS = 60_000

type State = BatteryReading['state']

/** What can only be told of a battery from one reading to the next. Times are on its reader's clock. */
export class BatteryMeter {
  private rate: { watts: number; state: State; since: number } | null = null
  private isFixed = false
  private left: { minutes: number | null; state: State; at: number } | null = null

  /** What is told of a reading that has its watts, if any. Where they are measured, one that gives is in use,
   *  even plugged in, of which Windows and macOS only say that it does not charge; and there is the time that is
   *  left, where the system does not say it: `atRate`, the minutes at the rate it goes at now. */
  read(reading: BatteryReading, now: number, atRate: (state: State) => number | null = () => null): BatteryReading {
    const { watts, ...rest } = reading
    this.follow(watts, reading.state, now)
    if (this.isFixed) return rest
    const state = watts !== undefined && watts < 0 ? 'discharging' : reading.state
    return { ...reading, state, minutesRemaining: reading.minutesRemaining ?? this.leftAt(atRate(state), state, now) }
  }

  /** Once it has been found out, only two readings that differ while it does the same say that it measures. */
  private follow(watts: number | undefined, state: State, now: number): void {
    const before = this.rate
    if (watts === undefined) this.rate = null
    else if (before?.state !== state || before.watts !== watts || now < before.since) {
      if (before?.state === state) this.isFixed = false
      this.rate = { watts, state, since: now }
    } else if (watts !== 0 && now - before.since >= FIXED_MS) this.isFixed = true
  }

  private leftAt(minutes: number | null, state: State, now: number): number | null {
    const held = this.left
    if (held?.state !== state || held.minutes === null || now < held.at || now - held.at >= LEFT_EVERY_MS) this.left = { minutes, state, at: now }
    return this.left!.minutes
  }
}
