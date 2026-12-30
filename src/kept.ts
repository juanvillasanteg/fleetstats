// What a part of the worker keeps of each host, under a key of its own in the store that Orca gives each plugin. It is
// read before anything is written, which would take its place, and written only when it has changed: Orca writes all of a
// plugin's store each time. If it cannot be read or written now, it is the next time.
import { createHash } from 'node:crypto'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import { isEnvironmentId } from './bounds.ts'
import { record } from './parse.ts'

export type Store = Pick<OrcaWorkerApi['storage'], 'get' | 'set'>

/** What tells a name from another, without having it. */
export const markOf = (name: string, length = 8): string => createHash('sha256').update(name).digest('hex').slice(0, length)

export type KeptDeps = {
  storage: Store
  key: string
  /** Takes in what was kept of a host, which can be anything. There can be something newer of it already. */
  take: (id: string, value: unknown) => void
  /** What there is to keep of each. */
  give: () => Iterable<readonly [id: string, value: JsonValue]>
  /** It could not be read or written. */
  failed: () => void
}

export class Kept {
  private readonly deps: KeptDeps
  /** What was kept has been read. */
  isRead = false
  /** There is something that is not written. */
  private changed = false
  /** The hosts that were forgotten, for what was kept of them not to come back if it is only read later. */
  private readonly gone = new Set<string>()
  /** It is being read. */
  private loading: Promise<void> | null = null
  /** One thing after another. */
  private turn: Promise<void> = Promise.resolve()

  constructor(deps: KeptDeps) {
    this.deps = deps
  }

  /** There is something new to keep. */
  touch(): void {
    this.changed = true
  }

  /** Reads what was kept, once at a time. */
  load(): Promise<void> {
    return (this.loading ??= this.next(() => this.resume()).finally(() => (this.loading = null)))
  }

  save(): Promise<void> {
    return this.isRead && !this.changed ? this.turn : this.next(() => this.write())
  }

  /** The person has taken host `id` out, and it is not in what there is to keep any more. */
  forget(id: string): Promise<void> {
    this.gone.add(id)
    this.changed = true
    return this.save()
  }

  private next(job: () => Promise<void>): Promise<void> {
    this.turn = this.turn.then(job).catch(() => {
      this.changed = true
      this.deps.failed()
    })
    return this.turn
  }

  private async resume(): Promise<void> {
    if (this.isRead) return
    const kept = record(await this.deps.storage.get(this.deps.key))
    this.isRead = true
    for (const [id, value] of Object.entries(kept)) if (isEnvironmentId(id) && !this.gone.has(id)) this.deps.take(id, value)
  }

  private async write(): Promise<void> {
    await this.resume()
    if (!this.changed) return
    // Before it is written: a reading can come meanwhile.
    this.changed = false
    await this.deps.storage.set(this.deps.key, Object.fromEntries(this.deps.give()))
  }
}
