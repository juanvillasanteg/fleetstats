// How fast the processor goes:
//
//   now    the average of its cores, each counted by how long it has worked: that of a core at rest is not
//          the speed of anything, and two kinds of core are in it by what each has done. Windows counts it so by
//          itself, and a WSL asks its Windows. Of other computers it is not read
//   base   the speed it is sold with. Of two kinds of core, that of the fast ones. Linux says it too
//          (src/linux-system.ts), and in the name of many of Intel's it is there to be read, which is what the panel
//          does with that of a Mac
import { SYSTEM_MAX_AGE, young, type Held } from './held.ts'
import type { SpeedReading } from './model.ts'

/** What a processor can go at, in MHz. Beyond that it is no reading. */
export const plausibleMhz = (value: unknown): number | null => (typeof value === 'number' && value >= 100 && value <= 10_000 ? Math.round(value) : null)

/**
 * Puts in `$s` what Windows counts of the speed, from the "Processor Information" counters, for one answer to be
 * compared with the next: the sum of what every core has gone at while it worked, for how long that was, and the
 * base speed, in MHz. The first over the second is GHz. It is in short statements, each with its semicolon, because
 * a WSL has it in a script of one line (src/linux-system.ts).
 *
 * An early Windows 10 counts only the base speed, without "Actual Frequency". Then the first two are 0, by asking for
 * what is of nothing with a dot: brackets would fail, and with a failure all that is known of the counters is let go
 * of, and the next request takes half a second.
 *
 * The base is the highest of any core: of two kinds, the first may be a slow one, and that of `_Total` is an average
 * of both, which is the speed of none.
 */
export const READ_SPEED = String.raw`
$d = (New-Object System.Diagnostics.PerformanceCounterCategory('Processor Information')).ReadCategory();
$f = 0;
foreach ($k in $d['processor frequency'].GetEnumerator()) { if ($k.Key -notlike '*_total') { $f = [Math]::Max($f, $k.Value.RawValue) } };
$x = $d['actual frequency']._total;
$s = @([long][Math]::Round($x.RawValue / 1000), [long]$x.Sample.BaseValue, $f);
`.trim()

/** What READ_SPEED gives. */
export type SpeedCount = { sum: number; ran: number; base: number }

/** Three whole numbers as a SpeedCount; null for anything else. */
export function speedCountOf(values: unknown): SpeedCount | null {
  if (!Array.isArray(values) || values.length !== 3 || !values.every((value) => Number.isSafeInteger(value) && value >= 0)) return null
  const [sum, ran, base] = values as [number, number, number]
  return { sum, ran, base }
}

/** How long a computer that does not say it is left alone. */
export const SPEED_RETRY_MS = 10 * 60_000

/** How much a speed has to have changed for it to be one that does, in MHz: with less, what is shown is the same. */
const CHANGE_MHZ = 10

/**
 * What is known of the speed of a processor. A virtual machine has one that is always the same, and so has a
 * computer whose processor is held at one: that is not told as what it goes at now, so nothing is until it has
 * been seen to change.
 */
export class SpeedMeter {
  /** What it is sold with, in MHz. */
  base: number | null = null
  private last: Held<SpeedCount> | null = null
  private first: number | null = null
  /** From when it has been seen to change. */
  private now: Held<number> | null = null

  /** Windows had counted this at `at`. The time that each core has worked goes back to zero every two hours of it.
   *  When it does, there is nothing until the next one; and nothing comes of two that are far apart, because it may
   *  have done so in between and what they count still have gone up. Nor of one with no time, which is of a Windows that
   *  did not count it: the next would be compared with all there has been since it started. */
  note(count: SpeedCount, at: number): void {
    const last = young(this.last, SYSTEM_MAX_AGE.speedMs, at)?.value
    this.last = { value: count, at }
    this.base = plausibleMhz(count.base)
    const mhz = last?.ran && count.ran > last.ran ? plausibleMhz(((count.sum - last.sum) / (count.ran - last.ran)) * 1_000) : null
    if (mhz === null) return
    this.first ??= mhz
    if (this.now || Math.abs(mhz - this.first) >= CHANGE_MHZ) this.now = { value: mhz, at }
  }

  /** What there is to tell at `now`. */
  told(now: number): SpeedReading | null {
    const mhz = young(this.now, SYSTEM_MAX_AGE.speedMs, now)?.value ?? null
    return mhz === null && this.base === null ? null : { mhz, baseMhz: this.base }
  }
}
