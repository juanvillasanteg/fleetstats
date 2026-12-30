// Choosing how a host is connected to over SSH: what is written of a new one or the name that is picked, the
// try and what came of it. One of these for each time the sheet is opened.
import type { MachineView, SshSetup, SshTest, SshTo } from '../../../src/model.ts'
import type { Done, SshLine } from '../data/ssh.ts'
import { beginning, EMPTY, settled, toOf, wrongIn, type Fields, type Tab } from '../model/connect.ts'

const FIELDS = Object.keys(EMPTY) as (keyof Fields)[]

/** What the sheet has to know of the rest: the host it is about, if it is there, and whether this computer has
 *  Windows, where a path is another thing. */
export type Around = { machine: () => MachineView | null; windows: () => boolean }
/** What the person has written, to go on from it when the sheet is opened again. */
export type Draft = Pick<Setup, 'tab' | 'searched' | 'fields' | 'left'>

export class Setup {
  /** The host, or null for one that Orca does not have. */
  readonly id: string | null
  #line: SshLine
  #around: Around
  #turn = 0
  #windows = $derived.by(() => this.#around.windows())
  /** What the worker knows; null while it is on its way. */
  known: SshSetup | null = $state.raw(null)
  /** It did not come. One that has nothing yet can still be written. */
  lost = $state(false)
  /** The one in front; null until it is known which goes first, and while what the host has is not. */
  tab: Tab | null = $state(null)
  /** What is written of a new host, and what is wrong with it. That is said of a field once the person has left it
   *  with something in it. */
  fields: Fields = $state.raw(EMPTY)
  left: ReadonlySet<keyof Fields> = $state.raw(new Set())
  wrong: ReturnType<typeof wrongIn> = $derived.by(() => wrongIn(this.fields, this.#windows))
  /** What is searched among the names, which is the name itself once one is picked. */
  searched = $state('')
  /** What it is read with now. */
  chosen: SshSetup['chosen'][number] | null = $derived(this.known?.chosen.find(({ id }) => id === this.id) ?? null)
  /** How it would be connected to, by what is in front; null while that is not enough. */
  to: SshTo | null = $derived.by(() => (this.tab === 'config' ? this.#picked() : toOf(this.fields, this.#windows)))
  /** What came of trying it: null before, and 'lost' when the worker did not answer. */
  tried: SshTest | 'trying' | 'lost' | null = $state.raw(null)
  /** The person wants the Windows of what has answered too. Trying the same one again leaves it so. */
  windowsToo = $state(false)
  /** The person asked to change how it is connected to. */
  changing = $state(false)
  /** Being kept or forgotten; or why it was not. */
  keeping: 'busy' | Exclude<Done, 'done'> | null = $state(null)
  /** The person has written something, which nothing takes the place of. */
  #isWritten = false
  /** What they wrote before, until they go back to it. */
  #before: Draft | null

  constructor(line: SshLine, id: string | null, around: Around, draft?: Draft | null) {
    this.#line = line
    this.#around = around
    this.id = id
    // One that is new to Orca too is written, whatever names there are.
    if (id === null) this.tab = 'new'
    this.#before = draft ?? null
    // The sheet of one that is read already begins with how that goes, and is of what it is read with.
    if (!around.machine()?.ssh) this.#goBack()
    void this.#ask()
  }

  /** What is neither saved nor taken out. */
  get draft(): Draft | null {
    const { tab, searched, fields, left } = this
    return this.#isWritten ? { tab, searched, fields, left } : this.#before
  }
  #goBack(): void {
    if (!this.#before) return
    Object.assign(this, this.#before)
    this.#before = null
    this.#isWritten = true
  }

  async #ask(): Promise<void> {
    this.lost = false
    const known = await this.#line.setup().catch(() => null)
    if (known) this.known = known
    this.lost = !known
    if (this.id !== null && !this.#isWritten) this.#begin()
  }
  #picked(): SshTo | null {
    const alias = this.searched.trim()
    return this.known?.aliases.includes(alias) ? { alias } : null
  }
  /** Both begin from what the host has, if anything. */
  #begin(): void {
    Object.assign(this, beginning(this.#around.machine(), this.chosen, this.known?.aliases ?? []), { left: new Set() })
  }

  /** What is written in the other stays there. */
  show(tab: Tab): void {
    if (tab === this.tab) return
    this.#markLeft()
    this.tab = tab
    this.forget()
  }
  search(text: string): void {
    if (text === this.searched) return
    this.#isWritten = true
    this.searched = text
    this.forget()
  }
  /** `pasted`: it came whole, so what it says goes at once where it goes. */
  write(field: keyof Fields, text: string, pasted = false): void {
    if (text === this.fields[field]) return
    this.#isWritten = true
    this.fields = { ...this.fields, [field]: text }
    this.#markLeft([])
    this.forget()
    if (pasted) this.leaveField(field)
  }
  /** The person is done with a field: what an address says of the others goes to them. */
  leaveField(field: keyof Fields): void {
    const before = this.fields
    this.fields = settled(before, this.#windows)
    this.#markLeft(FIELDS.filter((one) => one === field || this.fields[one] !== before[one]))
  }
  /** These have been left too. One with nothing in it is still to be written. */
  #markLeft(fields: readonly (keyof Fields)[] = FIELDS): void {
    this.left = new Set([...this.left, ...fields].filter((field) => this.fields[field] !== ''))
  }
  /** Goes to where it is chosen, with what was written or what there was, which is asked for again when it did not
   *  come. */
  change(): void {
    this.forget()
    this.windowsToo = false
    this.changing = true
    this.#goBack()
    if (!this.tab) void this.#ask()
  }
  /** It stays as it is connected to. */
  leave(): void {
    this.#isWritten = false
    this.#begin()
    this.forget()
    this.changing = false
  }
  forget(): void {
    this.tried = null
    this.keeping = null
  }

  async test(): Promise<void> {
    if (this.tried === 'trying') return
    this.fields = settled(this.fields, this.#windows)
    this.#markLeft()
    const { to } = this
    if (!to) return
    const turn = (this.#turn += 1)
    this.forget()
    this.tried = 'trying'
    const came = await this.#line.test(this.id, to).catch(() => 'lost' as const)
    // One that was left for another says nothing of it.
    if (this.#turn === turn && this.tried === 'trying') this.tried = came
  }

  async save(anyway: boolean): Promise<boolean> {
    // One that is new can be there already with its own name, and without another it keeps it. A name that is picked
    // says nothing of what the person calls the host.
    const called = this.id === null && this.tab === 'new' ? this.fields.called : ''
    const isDone = await this.#keep(() => this.#line.save(this.id, this.to!, anyway, { called, windows: this.windowsToo }))
    if (isDone) this.#isWritten = false
    return isDone
  }
  async remove(): Promise<boolean> {
    const isDone = await this.#keep(() => this.#line.remove(this.id!))
    if (isDone) [this.#isWritten, this.#before] = [false, null]
    return isDone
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
