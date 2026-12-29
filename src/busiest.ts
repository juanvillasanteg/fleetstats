// Which host works the most, for the status bar. Only what was measured counts: a load average is no CPU use.
//
// Its name does not come and go with each reading: another takes its place only once it has been ahead for a while, by more
// or for longer (LEADS). Nor with one that goes wrong: the last figure of a host stands for it as long as it can be said to
// be of now, and only one that is off, or not in the running any more, is left out at once.

/** How far apart the reads of a paired host are at most, for the status bar to say figures of now: of one that it names, or
 *  may in a minute, and of one that is only compared with that one, or counted. */
export const PACES = { said: 15_000, compared: 60_000 } as const
export type Pace = keyof typeof PACES
/** For how long a figure is of now: one of the slowest of those reads can go a bit wrong. */
export const OLD_MS = PACES.compared + PACES.said

/** By how many points of CPU another has to be ahead, and for how long. Tried with figures that go up and down by themselves
 *  (test/busiest.test.ts): among three hosts that are as busy as each other the name changes a few times an hour, and not
 *  every minute, as it does with less of either. One that begins to work in earnest takes it in a minute, and no other keeps
 *  it for long by less. */
export const LEADS = [{ points: 15, ms: 60_000 }, { points: 5, ms: 5 * 60_000 }] as const

/** A host that is there. `cpu`: as it was measured, `at` that time; null when it is not measured now. */
export type Running = { id: string; cpu: number | null; at: number }

export class Busiest {
  private id: string | null = null
  private readonly last = new Map<string, { cpu: number; at: number }>()
  /** Since when each of the others is ahead of it, for each of LEADS: from when it is by that much, and for as long as it is
   *  at all. A figure that goes up and down does not have to begin again each time. */
  private readonly since = LEADS.map(() => new Map<string, number>())

  /** Takes how each host is, and says which one to name. Null with none. */
  see(hosts: readonly Running[], now: number): string | null {
    for (const { id, cpu, at } of hosts) if (cpu !== null) this.last.set(id, { cpu, at })
    for (const [id, { at }] of this.last) if (now - at > OLD_MS || !hosts.some((one) => one.id === id)) this.last.delete(id)
    const first = [...this.last].map(([id, { cpu }]) => ({ id, cpu })).sort((a, b) => b.cpu - a.cpu)
    const named = this.id !== null && this.last.get(this.id)
    if (!named) return this.name(first[0]?.id ?? null)
    for (const [i, { points, ms }] of LEADS.entries()) {
      const since = this.since[i]!
      for (const id of since.keys()) if ((this.last.get(id)?.cpu ?? 0) <= named.cpu) since.delete(id)
      for (const { id, cpu } of first) {
        if (cpu - named.cpu < points) break
        const from = since.get(id) ?? now
        if (now - from >= ms) return this.name(id)
        since.set(id, from)
      }
    }
    return this.id
  }

  /** How soon host `id` has to be read to tell; null when it does not matter. */
  follows(id: string): Pace | null {
    if (id === this.id || this.since[0]!.has(id)) return 'said'
    return this.last.has(id) ? 'compared' : null
  }

  private name(id: string | null): string | null {
    this.id = id
    for (const since of this.since) since.clear()
    return id
  }
}
