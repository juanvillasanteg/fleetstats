// What there was before the half hour that every snapshot has, for whoever looks at a longer time. It is
// asked for apart, only of the hosts on screen, and again each minute while they are: then only what is new
// comes. Nothing here asks on its own. It does so when it is told to look, which is with each reading.
import type { MinuteFigure, Minutes, PackedCoreMinutes } from '../../../src/model.ts'
import { coreMinutes } from '../../../src/core-history.ts'
import { HISTORY_WINDOW_MS, LONG_WINDOW_MS, MINUTE_MS } from '../../../src/history.ts'

/** Each minute that is over, as `fleet.minutes` and `fleet.coreMinutes` are asked for them. */
export type Asked = { since: number; rev?: number }

/** `kept` is null where there is nothing. `awaited`: it is on its way, or may be: nobody can say yet what
 *  there was in all of the time that is looked at. */
export type Past<Kept> = { kept: Kept | null; awaited: boolean }

/** How an answer goes after what there was, or takes its place, and what to ask for next. */
type Kind<Answer, Kept> = {
  ask(id: string, asked: Asked): Promise<Answer | null>
  add(kept: Kept | null, answer: Answer): Kept
  next(kept: Kept): Asked
}

type Host<Kept> = {
  kept: Kept | null
  /** Since when all of it is here, and since when it has been asked for, whatever came of it. */
  from: number
  tried: number
  /** When what has been answered, or was not, was asked for. */
  at: number
  /** What is on its way. */
  asking: { since: number; at: number } | null
}

const EVERY_MS = MINUTE_MS
/** What was asked for longer ago than this may not reach the half hour that there always is. */
const REACHES_MS = HISTORY_WINDOW_MS - 5 * MINUTE_MS

export type PastKeeper<Kept> = {
  /** Asks for what is missing of these hosts since `from`, or is new. `run` is the worker's: another one
   *  does not know what the last one did. */
  look(run: string | null, ids: readonly string[], from: number, now: number): void
  of(id: string, from: number, now: number): Past<Kept>
}

/** `onChange` is called when there is something to say of a host that there was not. */
export function pastKeeper<Answer, Kept>({ ask, add, next }: Kind<Answer, Kept>, onChange: () => void): PastKeeper<Kept> {
  const hosts = new Map<string, Host<Kept>>()
  let worker: string | null = null

  function isDue({ from, tried, at, asking }: Host<Kept>, since: number, now: number): boolean {
    if (asking) return since < asking.since
    return now - at >= EVERY_MS || (since < from && since < tried)
  }

  function send(id: string, host: Host<Kept>, from: number, now: number): void {
    const { kept } = host
    const goesOn = kept !== null && from >= host.from
    // A minute more than is needed, for the clock may be put back a little.
    const asking = { since: goesOn ? host.from : from - MINUTE_MS, at: now }
    host.asking = asking
    const settle = (came: { answer: Answer | null } | null): void => {
      // Another was sent in its place, for a longer time.
      if (host.asking !== asking) return
      host.asking = null
      host.at = asking.at
      host.tried = asking.since
      if (came) {
        host.from = asking.since
        if (came.answer) host.kept = add(goesOn ? kept : null, came.answer)
      }
      if (hosts.get(id) === host) onChange()
    }
    ask(id, goesOn ? next(kept) : { since: asking.since }).then((answer) => settle({ answer }), () => settle(null))
  }

  return {
    look(run, ids, from, now) {
      if (run !== worker) hosts.clear()
      worker = run
      for (const id of ids) {
        const none: Host<Kept> = { kept: null, from: Number.POSITIVE_INFINITY, tried: Number.POSITIVE_INFINITY, at: Number.NEGATIVE_INFINITY, asking: null }
        const host = hosts.get(id) ?? none
        hosts.set(id, host)
        if (isDue(host, from, now)) send(id, host, from, now)
      }
    },
    of(id, from, now) {
      const host = hosts.get(id)
      return { kept: host?.kept ?? null, awaited: !host || from < host.tried || now - host.at > REACHES_MS }
    }
  }
}

/** The end of one of some minutes, which are told by their middle: the last one, unless it is said. */
export const endOf = ({ t }: Pick<Minutes, 't'>, i = t.length - 1): number => t[i]! + MINUTE_MS / 2

/** One after another, with nothing in the minutes left out between them, and no more than six hours. */
function joined(before: Minutes, after: Minutes): Minutes {
  const drop = before.t.filter((t) => t < after.t.at(-1)! - LONG_WINDOW_MS).length
  const column = (one: Minutes['high'][MinuteFigure], other: Minutes['high'][MinuteFigure]): (number | null)[] => [
    ...(one?.slice(drop) ?? new Array<null>(before.t.length - drop).fill(null)),
    ...(other ?? new Array<null>(after.t.length).fill(null))
  ]
  const columns = (one: Minutes['high'], other: Minutes['high']): Minutes['high'] =>
    Object.fromEntries((Object.keys({ ...one, ...other }) as MinuteFigure[]).map((figure) => [figure, column(one[figure], other[figure])]))
  return { rev: after.rev, t: [...before.t.slice(drop), ...after.t], mean: columns(before.mean, after.mean), high: columns(before.high, after.high), low: columns(before.low, after.low) }
}

export const MINUTES: Omit<Kind<Minutes, Minutes>, 'ask'> = {
  add: (kept, answer) => (kept && kept.rev === answer.rev ? joined(kept, answer) : answer),
  next: (kept) => ({ since: endOf(kept), rev: kept.rev })
}

/** Each minute of the cores of a host, by when it starts, and the end of the last one. */
export type CoreMinutes = { rev: number; count: number; read: ReadonlyMap<number, { mean: Uint8Array; high: Uint8Array }>; end: number }

export const CORE_MINUTES: Omit<Kind<PackedCoreMinutes, CoreMinutes>, 'ask'> = {
  add(kept, packed) {
    // As many as there are, or some more: the text has something at its end.
    const places = (packed.mean.length * 3) / 4 / packed.count
    const minutes = coreMinutes(packed)
    const goesOn = kept && kept.rev === packed.rev
    const read = new Map(goesOn ? kept.read : [])
    let end = goesOn ? kept.end : packed.start
    for (let k = 0; k < places; k += 1) {
      const start = packed.start + k * MINUTE_MS
      const loads = minutes(start)
      if (!loads) continue
      read.set(start, loads)
      end = start + MINUTE_MS
    }
    for (const start of read.keys()) if (start < end - LONG_WINDOW_MS - MINUTE_MS) read.delete(start)
    return { rev: packed.rev, count: packed.count, read, end }
  },
  next: ({ rev, end }) => ({ since: end, rev })
}
