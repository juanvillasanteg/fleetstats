// What each core has done. The worker keeps the last half hour of it, asked for when it comes on
// screen; from then on it is added to with the readings of every post. With a worker that keeps
// none, there is what was read since the panel was opened. Of a longer time there are the minutes that
// data/past.ts gets, and what has been read since the last of them.
import { CORE_STEP_MS, CoreRing } from '../../../src/core-history.ts'
import { MINUTE_MS } from '../../../src/history.ts'
import type { MachineView, PackedCores } from '../../../src/model.ts'
import type { Frame, Series } from '../charts/slots.ts'
import type { CoreMinutes, Past } from './past.ts'

/** What is known of one host. */
export type Cores = {
  /** The start of the oldest time there is something of: null until the worker answers, for there may be more. */
  since: number | null
  /** When the newest reading was. */
  last: number
  /** The average of each core in each stretch of `frame`, or null where nothing was read. */
  columns(frame: Frame): (number[] | null)[]
  /** Each core as a series of its averages of 5 s, after those of a minute if there are any. */
  each(): Series[]
}

export type CoreHistory = {
  record(machines: readonly MachineView[]): void
  /** What the worker answered about a host. */
  recall(id: string, packed: PackedCores | null): void
  /** `past`: what there was before, while a longer time is looked at. */
  of(id: string, past?: Past<CoreMinutes>): Cores | null
}

type Host = {
  ring: CoreRing
  asked: boolean
  /** The columns that are over, by their time and length: they are given again as they are, so
   *  that what is drawn of them is left alone. */
  over: Map<string, number[]>
  /** Each core as a series, until there is another reading. */
  each: { last: number; past: CoreMinutes | null; series: Series[] } | null
}
/** Enough for the periods up to the half hour. */
const KEPT_COLUMNS = 200

/** The average of each core over the `step` ms from `from`, of what there is by `read` in each `every` ms. */
function average(count: number, from: number, step: number, every: number, readOf: (start: number) => ArrayLike<number> | null): number[] | null {
  const sum = new Array<number>(count).fill(0)
  let read = 0
  for (let start = from; start < from + step; start += every) {
    const loads = readOf(start)
    if (!loads) continue
    read += 1
    for (let i = 0; i < sum.length; i += 1) sum[i]! += loads[i]!
  }
  return read ? sum.map((load) => load / read) : null
}

/** The columns of a longer time, each of some minutes. */
function longColumnsOf({ ring }: Host, { read }: CoreMinutes, { n, start, step }: Frame): (number[] | null)[] {
  const now = (from: number): number[] | null => average(ring.count, from, MINUTE_MS, CORE_STEP_MS, (at) => ring.read(at))
  return Array.from({ length: n }, (_, k) => average(ring.count, start + k * step, step, MINUTE_MS, (at) => read.get(at)?.mean ?? now(at)))
}

function columnsOf({ ring, over }: Host, { n, start, step }: Frame): (number[] | null)[] {
  return Array.from({ length: n }, (_, k) => {
    const from = start + k * step
    const key = `${step}:${from}`
    const known = over.get(key)
    if (known) return known
    const column = average(ring.count, from, step, CORE_STEP_MS, (at) => ring.read(at))
    if (column && from + step < ring.last) {
      over.set(key, column)
      if (over.size > KEPT_COLUMNS) over.delete(over.keys().next().value!)
    }
    return column
  })
}

function eachOf(host: Host, past: CoreMinutes | null): Series[] {
  const { ring } = host
  if (host.each?.last === ring.last && host.each.past === past) return host.each.series
  const t: number[] = []
  const v = Array.from({ length: ring.count }, (): number[] => [])
  const tops = v.map((): number[] => [])
  for (const [start, { mean, high }] of past?.read ?? []) {
    t.push(start + MINUTE_MS / 2)
    mean.forEach((load, i) => v[i]!.push(load))
    high.forEach((load, i) => tops[i]!.push(load))
  }
  const minutes = t.length
  for (let start = Math.max(past?.end ?? 0, ring.since!); start < ring.last; start += CORE_STEP_MS) {
    const loads = ring.read(start)
    if (!loads) continue
    t.push(start + CORE_STEP_MS / 2)
    loads.forEach((load, i) => v[i]!.push(load))
  }
  const series = v.map((values, i) => ({ t, v: values, last: ring.last, ...(minutes && { minutes, high: tops[i]! }) }))
  host.each = { last: ring.last, past, series }
  return series
}

export function coreHistory(): CoreHistory {
  const hosts = new Map<string, Host>()

  function hostWith(id: string, count: number): Host {
    let host = hosts.get(id)
    if (host?.ring.count !== count) {
      host = { ring: new CoreRing(count), asked: false, over: new Map(), each: null }
      hosts.set(id, host)
    }
    return host
  }

  return {
    record(machines) {
      for (const machine of machines) {
        const loads = machine.cpu.perCore
        // A lean state (src/bridge.ts) repeats the cores of an earlier one.
        if (machine.online && !machine.lean && loads?.length) hostWith(machine.id, loads.length).ring.add(loads, machine.history.t.at(-1) ?? machine.updatedAt)
      }
      const present = new Set(machines.map(({ id }) => id))
      for (const id of hosts.keys()) if (!present.has(id)) hosts.delete(id)
    },
    recall(id, packed) {
      const host = packed ? hostWith(id, packed.count) : hosts.get(id)
      if (!host) return
      host.asked = true
      if (!packed) return
      host.ring.take(packed)
      host.over.clear()
      host.each = null
    },
    of(id, past) {
      const host = hosts.get(id)
      const start = host?.ring.since
      if (!host || typeof start !== 'number') return null
      // Those of before it had another number of them are of no use.
      const kept = past?.kept?.count === host.ring.count ? past.kept : null
      const [first] = kept?.read.keys() ?? []
      const since = host.asked && !past?.awaited ? Math.min(start, first ?? start) : null
      return {
        since,
        last: host.ring.last,
        columns: (frame) => (kept ? longColumnsOf(host, kept, frame) : columnsOf(host, frame)),
        each: () => {
          const whole = past?.awaited ? { awaited: true } : since !== null && { since }
          return eachOf(host, kept).map((series) => ({ ...series, ...whole }))
        }
      }
    }
  }
}
