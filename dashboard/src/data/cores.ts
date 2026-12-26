// What each core has done. The worker keeps the last half hour of it, asked for when it comes on
// screen; from then on it is added to with the readings of every post. With a worker that keeps
// none, there is what was read since the panel was opened.
import { CORE_STEP_MS, CoreRing } from '../../../src/core-history.ts'
import type { MachineView, PackedCores } from '../../../src/model.ts'
import type { Frame, Series } from '../charts/slots.ts'

/** What is known of one host. */
export type Cores = {
  /** The start of the oldest time there is something of. */
  since: number
  /** Whether the worker has been asked: until it answers, there may be more. */
  asked: boolean
  /** The average of each core in each stretch of `frame`, or null where nothing was read. */
  columns(frame: Frame): (number[] | null)[]
  /** The lowest and the highest of each core from `from` on, in averages of 5 s. */
  ranges(from: number): { low: number; high: number }[]
  /** Each core as a series of its averages of 5 s. */
  each(): Series[]
}

export type CoreHistory = {
  record(machines: readonly MachineView[]): void
  /** What the worker answered about a host. */
  recall(id: string, packed: PackedCores | null): void
  of(id: string): Cores | null
}

type Host = {
  ring: CoreRing
  asked: boolean
  /** The columns that are over, by their time and length: they are given again as they are, so
   *  that what is drawn of them is left alone. */
  over: Map<string, number[]>
  /** Each core as a series, until there is another reading. */
  each: { last: number; series: Series[] } | null
}
/** Enough for the three periods. */
const KEPT_COLUMNS = 200

/** The average of each core over the `step` ms from `from`. */
function average(ring: CoreRing, from: number, step: number): number[] | null {
  const sum = new Array<number>(ring.count).fill(0)
  let read = 0
  for (let start = from; start < from + step; start += CORE_STEP_MS) {
    const loads = ring.read(start)
    if (!loads) continue
    read += 1
    for (let i = 0; i < sum.length; i += 1) sum[i]! += loads[i]!
  }
  return read ? sum.map((load) => load / read) : null
}

function columnsOf({ ring, over }: Host, { n, start, step }: Frame): (number[] | null)[] {
  return Array.from({ length: n }, (_, k) => {
    const from = start + k * step
    const key = `${step}:${from}`
    const known = over.get(key)
    if (known) return known
    const column = average(ring, from, step)
    if (column && from + step < ring.last) {
      over.set(key, column)
      if (over.size > KEPT_COLUMNS) over.delete(over.keys().next().value!)
    }
    return column
  })
}

function rangesOf({ ring }: Host, from: number): { low: number; high: number }[] {
  const out = Array.from({ length: ring.count }, () => ({ low: 100, high: 0 }))
  for (let start = Math.floor(from / CORE_STEP_MS) * CORE_STEP_MS; start < ring.last; start += CORE_STEP_MS) {
    ring.read(start)?.forEach((load, i) => {
      const range = out[i]!
      if (load < range.low) range.low = load
      if (load > range.high) range.high = load
    })
  }
  return out
}

function eachOf(host: Host, since: number): Series[] {
  const { ring } = host
  if (host.each?.last === ring.last) return host.each.series
  const t: number[] = []
  const v = Array.from({ length: ring.count }, (): number[] => [])
  for (let start = since; start < ring.last; start += CORE_STEP_MS) {
    const loads = ring.read(start)
    if (!loads) continue
    t.push(start + CORE_STEP_MS / 2)
    loads.forEach((load, i) => v[i]!.push(load))
  }
  const series = v.map((values) => ({ t, v: values }))
  host.each = { last: ring.last, series }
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
    of(id) {
      const host = hosts.get(id)
      const since = host?.ring.since
      if (!host || typeof since !== 'number') return null
      // Before the oldest there is nothing to look for.
      return { since, asked: host.asked, columns: (frame) => columnsOf(host, frame), ranges: (from) => rangesOf(host, Math.max(from, since)), each: () => eachOf(host, since) }
    }
  }
}
