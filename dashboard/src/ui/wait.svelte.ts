// How long something has been on its way.
/** What comes at once has nothing shown before it. */
const SOON_MS = 300
/** What takes longer is not on its way any more. As long as Orca is waited for (data/binding.ts). */
const LONG_MS = 10_000

export class Wait {
  /** `new` while it is too soon to show anything; `old` once it has taken too long. */
  age: 'new' | 'late' | 'old' = $state('new')
  #late: ReturnType<typeof setTimeout> | undefined
  #old: ReturnType<typeof setTimeout> | undefined

  /** It begins now, unless it already has. `seen`: it takes the place of something that was already
   *  shown. `limited`: false while somebody else says when it takes too long. */
  begin({ seen = false, limited = true } = {}): this {
    if (seen && !this.#late) this.age = 'late'
    this.#late ??= setTimeout(() => this.age === 'new' && (this.age = 'late'), SOON_MS)
    if (limited) this.#old ??= setTimeout(() => (this.age = 'old'), LONG_MS)
    return this
  }

  /** It has come, or will not; the next one begins from nothing. */
  end(): void {
    clearTimeout(this.#late)
    clearTimeout(this.#old)
    this.#late = this.#old = undefined
    this.age = 'new'
  }
}
