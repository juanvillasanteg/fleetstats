// Choosing how a host is read over SSH: the name that is written or picked, the try and what came
// of it. One of these for each time the sheet is opened.
import type { SshSetup, SshTest } from '../../../src/model.ts'
import type { SshLine } from '../data/ssh.ts'
import { isSshAlias } from '../model/ssh.ts'

export class Setup {
  /** The host, or null for one that Orca does not have. */
  readonly id: string | null
  #line: SshLine
  #turn = 0
  /** What the worker knows; null while it is on its way. */
  known: SshSetup | null = $state.raw(null)
  /** It did not come: a name can still be written. */
  lost = $state(false)
  alias = $state('')
  /** What came of trying `alias`: null before, and 'lost' when the worker did not answer. */
  tried: SshTest | 'trying' | 'lost' | null = $state.raw(null)
  /** Being kept or forgotten; or it was not. */
  keeping: 'busy' | 'failed' | null = $state(null)
  /** What it is read with now. */
  chosen: string | null = $derived(this.known?.chosen.find(({ id }) => id === this.id)?.alias ?? null)

  constructor(line: SshLine, id: string | null) {
    this.#line = line
    this.id = id
    line.setup().then((known) => (this.known = known), () => (this.lost = true))
  }

  write(alias: string): void {
    if (alias === this.alias) return
    this.alias = alias
    this.tried = null
    this.keeping = null
  }

  /** Goes back to the names, with the one there was. */
  forget(): void {
    this.tried = null
    this.keeping = null
  }

  get valid(): boolean {
    return isSshAlias(this.alias.trim())
  }

  async test(): Promise<void> {
    if (!this.valid || this.tried === 'trying') return
    const turn = (this.#turn += 1)
    this.tried = 'trying'
    this.keeping = null
    const came = await this.#line.test(this.id, this.alias.trim()).catch(() => 'lost' as const)
    // One that was left for another name says nothing of it.
    if (this.#turn === turn && this.tried === 'trying') this.tried = came
  }

  save(anyway: boolean): Promise<boolean> {
    return this.#keep(this.#line.save(this.id, this.alias.trim(), anyway))
  }
  remove(): Promise<boolean> {
    return this.#keep(this.#line.remove(this.id!))
  }
  async #keep(asked: Promise<boolean>): Promise<boolean> {
    this.keeping = 'busy'
    const done = await asked
    this.keeping = done ? null : 'failed'
    return done
  }
}
