// Which host works the most, for the status bar to name it beside how many there are. Only what was measured counts: a
// load average is no CPU use.
//
// Its name does not come and go with each reading. Another takes its place only once it has been ahead for a while, and by
// enough; but at once when the one there is does not say its CPU any more.

/** By how many points of CPU, and for how long. Tried with figures that go up and down by themselves (test/busiest.test.ts):
 *  among three hosts that are as busy as each other the name changes a few times an hour, and not every minute, as it does
 *  with less of either. One that begins to work in earnest takes it in a minute. */
export const AHEAD_POINTS = 15
export const AHEAD_MS = 60_000

/** A host whose CPU is measured now. */
export type Measured = { id: string; cpu: number }

export class Busiest {
  private id: string | null = null
  /** Since when each of the others is ahead of it: from when it is by AHEAD_POINTS, and for as long as it is at all. A
   *  figure that goes up and down does not have to begin again each time. */
  private readonly since = new Map<string, number>()

  /** Takes the newest reading of each host, and says which one to name. Null with none. */
  see(hosts: readonly Measured[], now: number): string | null {
    const first = [...hosts].sort((a, b) => b.cpu - a.cpu)
    const named = hosts.find(({ id }) => id === this.id)
    if (!named) return this.name(first[0]?.id ?? null)
    for (const id of [...this.since.keys()]) if (!hosts.some((one) => one.id === id && one.cpu > named.cpu)) this.since.delete(id)
    for (const { id, cpu } of first) {
      if (cpu - named.cpu < AHEAD_POINTS) break
      const since = this.since.get(id) ?? now
      if (now - since >= AHEAD_MS) return this.name(id)
      this.since.set(id, since)
    }
    return this.id
  }

  /** Whether host `id` is the one that is named or may be soon: it has to be read often enough to tell. */
  follows(id: string): boolean {
    return id === this.id || this.since.has(id)
  }

  private name(id: string | null): string | null {
    this.id = id
    this.since.clear()
    return id
  }
}
