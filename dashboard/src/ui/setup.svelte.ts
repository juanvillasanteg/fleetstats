// Choosing how a host is read over SSH: the name that is written or picked, the try and what came
// of it. One of these for each time the sheet is opened.
import type { SshSetup, SshTest } from '../../../src/model.ts'
import type { Done, SshLine } from '../data/ssh.ts'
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
  /** As it is written, and the name that it is. */
  written = $state('')
  alias = $derived(this.written.trim())
  /** What came of trying `alias`: null before, and 'lost' when the worker did not answer. */
  tried: SshTest | 'trying' | 'lost' | null = $state.raw(null)
  /** The person asked for another name than the one it is read with. */
  changing = $state(false)
  /** Being kept or forgotten; or why it was not. */
  keeping: 'busy' | Exclude<Done, 'done'> | null = $state(null)
  /** What it is read with now. */
  chosen: string | null = $derived(this.known?.chosen.find(({ id }) => id === this.id)?.alias ?? null)

  constructor(line: SshLine, id: string | null) {
    this.#line = line
    this.id = id
    line.setup().then((known) => {
      this.known = known
      // It begins from the name there is, to be tried again or changed.
      this.written ||= this.chosen ?? ''
    }, () => (this.lost = true))
  }

  write(text: string): void {
    if (text === this.written) return
    this.written = text
    this.forget()
  }
  /** Goes to the names, with the one there was. */
  change(): void {
    this.forget()
    this.changing = true
  }
  /** It stays with the one it is read with. */
  leave(): void {
    this.write(this.chosen ?? '')
    this.changing = false
  }
  forget(): void {
    this.tried = null
    this.keeping = null
  }

  get valid(): boolean {
    return isSshAlias(this.alias)
  }

  async test(): Promise<void> {
    if (!this.valid || this.tried === 'trying') return
    const turn = (this.#turn += 1)
    this.forget()
    this.tried = 'trying'
    const came = await this.#line.test(this.id, this.alias).catch(() => 'lost' as const)
    // One that was left for another name says nothing of it.
    if (this.#turn === turn && this.tried === 'trying') this.tried = came
  }

  save(anyway: boolean): Promise<boolean> {
    return this.#keep(() => this.#line.save(this.id, this.alias, anyway))
  }
  remove(): Promise<boolean> {
    return this.#keep(() => this.#line.remove(this.id!))
  }
  /** One press is enough: another while it is on its way does nothing. */
  async #keep(ask: () => Promise<Done>): Promise<boolean> {
    if (this.keeping === 'busy') return false
    this.keeping = 'busy'
    const done = await ask()
    this.keeping = done === 'done' ? null : done
    return done === 'done'
  }
}
