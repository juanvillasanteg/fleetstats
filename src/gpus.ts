// The GPUs of a computer, as each reader holds them (src/linux-system.ts, src/mac-system.ts,
// src/win-system.ts). Every figure is held with the GPU that said it, by what the system tells it from any
// other by, and goes with it: nothing passes from one to another, and only what they draw is ever added up.
//
// One of them is the first: the one that a computer is told by where there is room for only one, and that
// other versions know of. The readers choose it by the memory of its own and by whether it is in the processor, and
// never by which works.
import { GPU_NUMBERS, GPUS_MAX } from './bounds.ts'
import { aged, SYSTEM_MAX_AGE, young, type GpuTemp, type Held } from './held.ts'
import type { GpuMemory, GpuReading, OtherGpu } from './model.ts'

/** Of a computer's GPUs, the one with the most memory of its own (`own`, in bytes). Of those that have the same,
 *  the one that is the first already, or else the first of them. */
export function biggestGpu<T extends { id: string; own: number }>(gpus: readonly T[], first: string | null = null): T | null {
  const most = Math.max(...gpus.map(({ own }) => own))
  const all = gpus.filter(({ own }) => own === most)
  return all.find(({ id }) => id === first) ?? all[0] ?? null
}

/** What a GPU says of itself in one read, each absent or null when it does not. */
export type GpuSays = {
  id: string
  asleep?: boolean
  percent?: number | null
  name?: string | null
  vram?: GpuMemory | null
  tempC?: number | null
  /** Only of one that is not in the processor, whose watts have them already. Null of one that sleeps, when its kind
   *  says them while it is awake. */
  watts?: number | null
}

/** What is held of one. Its figures are read in several ways and at several times. */
type HeldGpu = {
  asleep: boolean
  gpu: Held<Omit<GpuReading, 'ageMs'>> | null
  temp: Held<GpuTemp> | null
  watts: Held<number> | null
  /** Its temperature by a sensor that is not in it, for when it does not say its own. */
  sensor: Held<GpuTemp> | null
  /** Whether it says its watts: true once it has, and null while it sleeps, has not yet and may be one that does. */
  draws: boolean | null
}
const nothing = (asleep = false): HeldGpu => ({ asleep, gpu: null, temp: null, watts: null, sensor: null, draws: false })

/** What is told of them at a moment: of the first, each part by itself, as every version has it. `drawn`: what they
 *  all draw (PowerReading `gpusW`), or null where no other than the first says it. */
type ToldGpus = Pick<HeldGpu, 'gpu' | 'temp' | 'watts'> & { others: OtherGpu[]; drawn: Held<number | null> | null }

export class HeldGpus {
  /** The id of the first one; null while that is not known. */
  first: string | null = null
  private readonly all = new Map<string, HeldGpu>()
  /** The number each goes by outside of here, given as it is told of for the first time. */
  private readonly numbers = new Map<string, number>()
  private made = 0
  /** The last one there was with no other, until there are several. */
  private only: string | null = null
  private readonly reused: boolean

  /** `reused`: its system gives the id of one that has gone to what comes in its place. */
  constructor({ reused = false } = {}) {
    this.reused = reused
  }

  /** Those there are now. What was known of any other goes with it. */
  there(ids: readonly string[]): void {
    if (ids.length === 1 && this.only !== null) this.rename(this.only, ids[0]!)
    if (ids.length > 0) this.only = ids.length === 1 ? ids[0]! : null
    const several = this.all.size > 1
    for (const id of [...this.all.keys()]) if (!ids.includes(id)) this.forget(id, several && this.reused)
    for (const id of ids) if (!this.all.has(id)) this.all.set(id, nothing())
  }

  /** The only one there was has another id, and is the only one there is: its driver has started again, or its
   *  system did not say at first which one it was. It goes on with its number, and so with its history, but no
   *  figure is carried. Not when it is one that was told of beside it. */
  private rename(was: string, id: string): void {
    const number = this.numbers.get(was)
    if (number === undefined || this.numbers.has(id)) return
    this.numbers.set(id, number)
    this.numbers.delete(was)
  }

  /** What was known of this one was of another. */
  forget(id: string, isAnother = true): void {
    this.all.delete(id)
    if (isAnother && id !== this.only) this.numbers.delete(id)
    if (this.first === id) this.first = null
  }

  /** One of them says this at `at`. Awake, nothing is left of when it was asleep, nor the other way round. */
  says({ id, asleep = false, percent, name, vram, tempC, watts }: GpuSays, at: number): void {
    const before = this.all.get(id)
    const hasDrawn = before?.draws === true || watts != null
    const held = before?.asleep === asleep ? before : nothing(asleep)
    held.draws = hasDrawn || (asleep && watts === null ? null : false)
    this.all.set(id, held)
    if (percent != null) held.gpu = { value: { percent, ...(vram ? { vram } : {}), ...(name ? { name } : {}) }, at }
    if (asleep) held.temp = { value: { gpuC: null, gpuOff: true }, at }
    else if (tempC != null) held.temp = { value: { gpuC: tempC }, at }
    if (watts != null) held.watts = { value: watts, at }
  }

  /** Who said this of one of them has failed: it is not to be told as if it were of now. */
  unsay(id: string, ...parts: ('gpu' | 'temp' | 'watts')[]): void {
    const held = this.all.get(id)
    if (held) for (const part of parts) held[part] = null
  }

  has(id: string): boolean {
    return this.all.has(id)
  }

  /** A sensor that is known to be of this one, or null when it gives nothing. */
  senses(id: string, sensor: Held<GpuTemp> | null): void {
    const held = this.all.get(id)
    if (held) held.sensor = sensor
  }

  /** Whether there is something to show of it. */
  isKnown(id: string, now: number): boolean {
    const held = this.all.get(id)
    return held !== undefined && [young(held.gpu, SYSTEM_MAX_AGE.gpuMs, now), young(held.temp, SYSTEM_MAX_AGE.tempMs, now), young(held.watts, SYSTEM_MAX_AGE.powerMs, now)].some(Boolean)
  }

  private numberOf(id: string): number {
    const known = this.numbers.get(id)
    if (known !== undefined) return known
    // They go round, for a host that names others each time: the next one that none of those there are has.
    const taken = new Set([...this.numbers].flatMap(([other, number]) => (this.all.has(other) ? [number] : [])))
    let number: number
    do number = this.made++ % GPU_NUMBERS
    while (taken.has(number))
    for (const [gone, its] of this.numbers) if (its === number) this.numbers.delete(gone)
    this.numbers.set(id, number)
    return number
  }

  /** Those that say their watts, added up. While one of them does not there is no sum, which would drop by its watts
   *  as if it had gone. */
  private drawn(now: number): Held<number | null> | null {
    const all = [...this.all].filter(([, { draws }]) => draws !== false)
    if (all.every(([id]) => id === this.first)) return null
    const watts = all.map(([, held]) => young(held.watts, SYSTEM_MAX_AGE.powerMs, now))
    const known = watts.filter((one) => one !== null)
    return { value: known.length === all.length ? known.reduce((sum, { value }) => sum + value, 0) : null, at: Math.min(now, ...known.map(({ at }) => at)) }
  }

  /** `named`: what each is called, where that is known apart. */
  told(now: number, named?: ReadonlyMap<string, string | null>): ToldGpus {
    const heat = ({ temp, sensor }: HeldGpu): Held<GpuTemp> | null => young(temp, SYSTEM_MAX_AGE.tempMs, now) ?? sensor
    const first = this.first === null ? undefined : this.all.get(this.first)
    // The first there was is 0, which goes without saying.
    const number = first?.gpu ? this.numberOf(this.first!) : 0
    const nameOf = (id: string): { name?: string } => {
      const name = named?.get(id)
      return name ? { name } : {}
    }
    const others = [...this.all].flatMap(([id, held]): OtherGpu[] => {
      const gpu = id === this.first ? null : young(held.gpu, SYSTEM_MAX_AGE.gpuMs, now)
      if (!gpu) return []
      const [celsius, watts] = [young(heat(held), SYSTEM_MAX_AGE.tempMs, now)?.value.gpuC, young(held.watts, SYSTEM_MAX_AGE.powerMs, now)?.value]
      return [{ id: this.numberOf(id), ...aged(gpu, now), ...nameOf(id), ...(celsius != null && { celsius }), ...(watts !== undefined && { watts }), ...(held.asleep && { asleep: true as const }) }]
    })
    return {
      gpu: first?.gpu ? { ...first.gpu, value: { ...first.gpu.value, ...nameOf(this.first!), ...(number && { id: number }) } } : null,
      temp: first ? heat(first) : null,
      watts: first?.watts ?? null,
      drawn: this.drawn(now),
      others: others.sort((one, other) => one.id - other.id).slice(0, GPUS_MAX - 1)
    }
  }
}
