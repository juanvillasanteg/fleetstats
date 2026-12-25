// How long something has been on its way.
import type { Age } from '../model/coming.ts'

/** What comes at once has nothing shown before it. */
const SOON_MS = 300
/** What takes longer is not on its way any more. As long as Orca is waited for (data/binding.ts). */
const LONG_MS = 10_000

export class Wait {
  /** Null once it has taken too long. */
  age: Age | null = $state('new')
  #late: ReturnType<typeof setTimeout> | undefined
  #long: ReturnType<typeof setTimeout> | undefined

  /** It begins now, unless it already has. `seen`: it takes the place of something that was already
   *  shown. `limited`: false while somebody else says when it takes too long. */
  begin({ seen = false, limited = true } = {}): this {
    if (seen) this.age = 'late'
    this.#late ??= setTimeout(() => this.age === 'new' && (this.age = 'late'), SOON_MS)
    if (limited) this.#long ??= setTimeout(() => (this.age = null), LONG_MS)
    return this
  }

  /** It has come, or will not; the next one begins from nothing. */
  end(): void {
    clearTimeout(this.#late)
    clearTimeout(this.#long)
    this.#late = this.#long = undefined
    this.age = 'new'
  }
}
