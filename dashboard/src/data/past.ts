// What there was before the half hour that every snapshot has, for whoever looks at a longer time. It is
// asked for apart, only of the hosts on screen, and again each minute while they are: then only what is new
// comes. Nothing here asks on its own. It does so when it is told to look, which is with each reading.
import type { GpuMinutes, MinuteFigure, Minutes, PackedCoreMinutes } from '../../../src/model.ts'
import { coreMinutes } from '../../../src/core-history.ts'
import { HISTORY_WINDOW_MS, LONG_WINDOW_MS, MINUTE_MS } from '../../../src/history.ts'

/** Each minute that is over, as `fleet.minutes` and `fleet.coreMinutes` are asked for them. */
export type Asked = { since: number; rev?: number }

/** `kept` is null where there is nothing. `awaited`: it is on its way, or was asked for and nobody answered:
 *  nobody can say yet what there was in all of the time that is looked at. */
export type Past<Kept> = { kept: Kept | null; awaited: boolean }

/** How an answer goes after what there was, or takes its place, and what to ask for next. Null is an answer
 *  too: that there is nothing, or nothing new. One that does not come is a failure. Of what comes from after
 *  `until` nothing is kept. */
type Kind<Answer, Kept> = {
  ask(id: string, asked: Asked): Promise<Answer | null>
  add(kept: Kept | null, answer: Answer, until: number): Kept | null
  next(kept: Kept): Asked
}

type Host<Kept> = {
  kept: Kept | null
  /** Since when all of it is here, and when that was asked for. */
  from: number
  at: number
  /** The last time that something was asked for, whatever came of it. */
  tried: { since: number; at: number }
  /** What is on its way. */
  asking: { since: number } | null
}

/** What was asked for longer ago than this may not reach the half hour that there always is. */
const REACHES_MS = HISTORY_WINDOW_MS - 5 * MINUTE_MS

export type Shown = { id: string; last: number }
export type PastKeeper<Kept> = {
  /** Asks for what is missing of these hosts since `from`, or is new, up to the `last` reading there is of
   *  each: with the panel paused, there can be more of them since, which it does not show. `run` is the
   *  worker's: another one does not know what the last one did. */
  look(run: string | null, shown: readonly Shown[], from: number, now: number): void
  of(id: string, from: number, now: number): Past<Kept>
}

/** `onChange` is called when there is something to say of a host that there was not. */
export function pastKeeper<Answer, Kept>({ ask, add, next }: Kind<Answer, Kept>, onChange: () => void): PastKeeper<Kept> {
  const hosts = new Map<string, Host<Kept>>()
  let worker: string | null = null

  /** Each minute, and at once when it is of longer ago than what was asked for. */
  const isDue = ({ tried, asking }: Host<Kept>, since: number, now: number): boolean => (asking ? since < asking.since : since < tried.since || now - tried.at >= MINUTE_MS)

  async function send({ id, last }: Shown, host: Host<Kept>, from: number, now: number): Promise<void> {
    const { kept } = host
    const goesOn = kept !== null && from >= host.from
    // A minute more than is needed, for the clock may be put back a little.
    const asking = { since: goesOn ? host.from : from - MINUTE_MS }
    host.asking = asking
    const answer = await ask(id, goesOn ? next(kept) : asking).catch(() => undefined)
    // Another was sent in its place, for a longer time.
    if (host.asking !== asking) return
    host.asking = null
    host.tried = { ...asking, at: now }
    if (answer === undefined) return
    host.from = asking.since
    host.at = now
    if (answer) host.kept = add(goesOn ? kept : null, answer, last)
    if (hosts.get(id) === host) onChange()
  }

  return {
    look(run, shown, from, now) {
      if (run !== worker) hosts.clear()
      worker = run
      for (const one of shown) {
        const none: Host<Kept> = { kept: null, from: Number.POSITIVE_INFINITY, at: Number.NEGATIVE_INFINITY, tried: { since: Number.POSITIVE_INFINITY, at: Number.NEGATIVE_INFINITY }, asking: null }
        const host = hosts.get(one.id) ?? none
        hosts.set(one.id, host)
        if (isDue(host, from, now)) void send(one, host, from, now)
      }
    },
    of(id, from, now) {
      const host = hosts.get(id)
      return { kept: host?.kept ?? null, awaited: !host || from < host.from || now - host.at > REACHES_MS }
    }
  }
}

/** The end of the last of some minutes, which are told by their middle. */
export const endOf = ({ t }: Minutes): number => t.at(-1)! + MINUTE_MS / 2

type Column = Minutes['high'][MinuteFigure]
type Columns = Minutes['high']
/** The same done to each column that any of these has. */
const eachColumn = (all: readonly Columns[], make: (...columns: Column[]) => (number | null)[]): Columns =>
  Object.fromEntries((Object.keys(Object.assign({}, ...all)) as MinuteFigure[]).map((figure) => [figure, make(...all.map((columns) => columns[figure]))]))

/** One after another, with nothing in the minutes left out between them, and no more than six hours. */
function joined(before: Minutes, after: Minutes): Minutes {
  const drop = before.t.filter((t) => t < after.t.at(-1)! - LONG_WINDOW_MS).length
  const column = <T>(one: readonly T[] | undefined, other: readonly T[] | undefined): (T | null)[] => [
    ...(one?.slice(drop) ?? new Array<null>(before.t.length - drop).fill(null)),
    ...(other ?? new Array<null>(after.t.length).fill(null))
  ]
  const both = (which: 'mean' | 'high' | 'low' | 'read'): Columns => eachColumn([before[which] ?? {}, after[which] ?? {}], column)
  return { rev: after.rev, t: [...before.t.slice(drop), ...after.t], ...((before.ce || after.ce) && { ce: column(before.ce, after.ce) }), mean: both('mean'), high: both('high'), low: both('low'), ...((before.read || after.read) && { read: both('read') }) }
}

/** Those that were over at `until`. */
export function cutAt(minutes: Minutes, until: number): Minutes | null {
  const { rev, t, ce, mean, high, low, read } = minutes
  const count = t.filter((middle) => middle + MINUTE_MS / 2 <= until).length
  if (count === t.length) return minutes
  const cut = (columns: Columns): Columns => eachColumn([columns], (column) => column!.slice(0, count))
  return count ? { rev, t: t.slice(0, count), ...(ce && { ce: ce.slice(0, count) }), mean: cut(mean), high: cut(high), low: cut(low), ...(read && { read: cut(read) }) } : null
}

export const MINUTES: Omit<Kind<Minutes, Minutes>, 'ask'> = {
  add(kept, answer, until) {
    const minutes = cutAt(answer, until)
    return kept && kept.rev === answer.rev ? (minutes ? joined(kept, minutes) : kept) : minutes
  },
  next: (kept) => ({ since: endOf(kept), rev: kept.rev })
}

/** The same of each of the other GPUs of a host, by its id. */
export const GPU_MINUTES: Omit<Kind<GpuMinutes, ReadonlyMap<number, Minutes>>, 'ask'> = {
  add(kept, { rev, t, gpus }, until) {
    // One that is not in the answer has nothing new, unless all of them are told again.
    const all = new Map([...(kept ?? [])].filter(([, minutes]) => minutes.rev === rev))
    for (const { id, ...told } of gpus) {
      const minutes = MINUTES.add(all.get(id) ?? null, { rev, t, ...told }, until)
      if (minutes) all.set(id, minutes)
    }
    return all.size ? all : null
  },
  next: (kept) => ({ since: Math.max(...[...kept.values()].map(endOf)), rev: [...kept.values()][0]!.rev })
}

/** Each minute of the cores of a host, by when it starts, and the end of the last one. */
export type CoreMinutes = { rev: number; count: number; read: ReadonlyMap<number, { mean: Uint8Array; high: Uint8Array }>; end: number }

export const CORE_MINUTES: Omit<Kind<PackedCoreMinutes, CoreMinutes>, 'ask'> = {
  add(kept, packed, until) {
    const read = new Map([...(kept?.rev === packed.rev ? kept.read : []), ...coreMinutes(packed)].filter(([start]) => start + MINUTE_MS <= until))
    if (!read.size) return null
    const end = [...read.keys()].at(-1)! + MINUTE_MS
    for (const start of read.keys()) if (start < end - LONG_WINDOW_MS) read.delete(start)
    return { rev: packed.rev, count: packed.count, read, end }
  },
  next: ({ rev, end }) => ({ since: end, rev })
}
