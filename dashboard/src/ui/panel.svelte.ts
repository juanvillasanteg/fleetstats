// The panel's state: what was read, what is open and what the person chose. The components show it
// and call its methods; everything they show is worked out by the functions of model/.
import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import type { MachineView, SshSetup } from '../../../src/model.ts'
import type { FleetReadyView, FleetView } from '../data/binding.ts'
import { coreHistory } from '../data/cores.ts'
import { openFeed, type Feed, type FrameOrca } from '../data/feed.ts'
import { DEFAULTS, loadPrefs, savePrefs, storeOf, type Place, type Prefs } from '../data/prefs.ts'
import { sshLine, type SshLine } from '../data/ssh.ts'
import { comingOf, withRoom, type Age, type Room } from '../model/coming.ts'
import { arrange, type Fleet } from '../model/fleet.ts'
import { cardOf, type Card, type Part } from '../model/host.ts'
import { isAlone, isListed, isWaiting, noticeOf } from '../model/notice.ts'
import { hostOf } from '../model/page.ts'
import { onWindows } from '../model/ssh.ts'
import { processesOf, type ProcessAnswer } from '../model/processes.ts'
import type { Host } from '../model/view.ts'
import { isComing } from '../model/status.ts'
import { Setup } from './setup.svelte.ts'
import { Wait } from './wait.svelte.ts'

const MINUTE = 60_000
/** The components whose panel names processes. */
const NAMING: ReadonlySet<Part> = new Set<Part>(['cpu', 'memory', 'processes', 'power', 'battery'])

/** Every host's card, the same with room for those that are still to come, and the time their graphs
 *  end at and cover. */
export type Overview = { cards: Card[]; list: (Card | Room)[]; now: number; period: number }

export class Panel {
  #store = storeOf(window)
  #feed: Feed
  #ssh: SshLine
  prefs: Prefs = $state(loadPrefs(this.#store))
  view: FleetView | null = $state.raw(null)
  now = $state(0)
  settings = $state(false)
  /** The hosts that were chosen over SSH, as the settings ask for them. */
  chosen: SshSetup['chosen'] = $state.raw([])
  /** How a host is connected to over SSH, while that is open. */
  setup: Setup | null = $state.raw(null)
  paused = $state(false)
  /** A card is being dragged: the overview stays as it is until it is put down. */
  held = $state(false)

  #ready: FleetReadyView | null = $derived(this.view?.ready ? this.view : null)
  machines: MachineView[] = $derived(this.#ready ? arrange(this.#ready.machines, this.prefs.order) : [])
  fleet: Fleet = $derived({
    machines: this.machines,
    now: this.now,
    period: this.prefs.minutes * MINUTE,
    rate: this.prefs.rate,
    thresholds: this.#ready!.thresholds,
    fahrenheit: this.#ready!.fahrenheit
  })
  notice = $derived(noticeOf(this.view))
  /** Whether Orca has said which hosts it has: until then, none is said to be missing. */
  listed = $derived(isListed(this.view))
  alone = $derived(isAlone(this.view))
  /** For Orca to say which hosts it has. A worker of an earlier version never does. */
  wait = new Wait().begin({ limited: false })
  #waiting = $derived(this.wait.age !== 'old' && isWaiting(this.view))
  /** How many hosts are still on their way. */
  coming = $derived(this.#waiting ? comingOf(this.view, this.prefs.hosts) : 0)
  /** For the first readings of each host that has none. */
  #waits = new SvelteMap<string, Wait>()
  windows = $derived(onWindows(this.machines))
  /** The host whose page is open, and the one whose component is. One that left the fleet closes
   *  them, and opens them again if it was only the worker starting over. */
  page = $derived(this.#find(this.prefs.page))
  place: { machine: MachineView; part: Part } | null = $derived.by(() => {
    const machine = this.#find(this.prefs.panel?.host ?? null)
    return machine ? { machine, part: this.prefs.panel!.part } : null
  })
  /** The page that was open the last time is on its way, as its host is; and so may be its panel, or one
   *  that was over the overview. */
  comingPage = $derived(this.#waiting && this.prefs.page !== null && !this.page)
  opening = $derived(this.comingPage || (this.#waiting && this.prefs.panel !== null && !this.place))

  /** The newest list of processes, and whose it is. */
  #answer: ProcessAnswer | null = $state.raw(null)
  /** For the one that is asked for to come, and which host that is of. */
  #list = new Wait()
  #listOf: string | null = null
  /** The host whose processes something on screen names, if any: only then are they asked for. */
  naming: string | null = $derived.by(() => {
    let machine = this.setup ? null : this.page
    if (this.place) machine = NAMING.has(this.place.part) ? this.place.machine : null
    const { state, reason } = machine?.processes ?? {}
    // There is no list to ask for: what is said instead is known already.
    return !machine?.online || (state === 'unavailable' && reason !== 'not-read-yet' && reason !== 'failed') ? null : machine.id
  })
  #cores = coreHistory()
  /** How many answers about cores have come: what they are put in is not state of its own. */
  #recalled = $state(0)
  /** The host whose cores are on screen over time, if any. */
  mapping: string | null = $derived(this.place?.part === 'cpu' && this.place.machine.cpu.perCore?.length ? this.place.machine.id : null)
  /** Which history the worker has: another one, or one filled in further back, is asked for anew. */
  history = $derived(`${this.#ready?.run} ${this.#ready?.historyRev}`)

  /** A host with all that its page and its panels are worked out from. */
  hostOf(machine: MachineView, by?: Host['by']): Host {
    void this.#recalled
    const answer = this.#answer?.machineId === machine.id ? this.#answer : null
    return hostOf(machine, this.fleet, this.#cores.of(machine.id), processesOf(machine, answer, this.prefs.scale, this.#list.age), by, this.#comingFor(machine.id))
  }

  /** Keeps a host's processes coming; returns what stops it. */
  nameProcesses(id: string): () => void {
    // Asked for again, as when a panel that names none closes: what was in its place goes on there.
    const seen = this.#listOf === id && untrack(() => this.#list.age) !== 'new'
    this.#listOf = id
    this.#list.end()
    this.#list.begin({ seen })
    return this.#feed.watchProcesses(id, this.prefs.rate, (answer) => {
      this.#answer = answer
      if (answer.state === 'ok') this.#list.end()
      else this.#list.begin()
    })
  }

  /** Gets what the cores of a host have done so far, while they are on screen. */
  recallCores(id: string): () => void {
    return this.#feed.watchCores(id, (packed) => {
      this.#cores.recall(id, packed)
      this.#recalled += 1
    })
  }

  #drawn: Overview = { cards: [], list: [], now: 0, period: 0 }
  /** While something covers the overview, or a card is in the air, it is left as it was. */
  overview: Overview = $derived.by(() => {
    if (this.page || this.comingPage || this.place || this.held) return this.#drawn
    const cards = this.machines.map((machine) => cardOf(machine, this.fleet, this.#comingFor(machine.id)))
    this.#drawn = { cards, list: withRoom(cards, this.prefs.order, this.coming, this.wait.age), now: this.now, period: this.prefs.minutes * MINUTE }
    return this.#drawn
  })

  constructor(orca: FrameOrca) {
    this.#ssh = sshLine(orca)
    this.#feed = openFeed(orca, this.#watching(), (view, now) => {
      this.#cores.record(view.machines)
      this.#expect(view)
      this.view = view
      this.now = now
    })
  }

  /** Before `view` is shown, waits for what it says that is still to come: which hosts there are, and
   *  the first readings of each. How many there are is kept, for as many to be waited for the next time. */
  #expect(view: FleetView): void {
    // A host takes the place of the shape that there was until Orca said that it has it.
    const seen = this.#waiting && this.wait.age === 'late'
    const coming = view.machines.filter(isComing).map(({ id }) => id)
    for (const id of coming) if (!this.#waits.has(id)) this.#waits.set(id, new Wait().begin({ seen }))
    for (const [id, wait] of this.#waits) {
      if (coming.includes(id)) continue
      wait.end()
      this.#waits.delete(id)
    }
    if (isWaiting(view)) this.wait.begin({ limited: view.ready })
    else this.wait.end()
    if (isListed(view) && view.machines.length !== this.prefs.hosts) this.choose({ hosts: view.machines.length })
  }

  /** For how long the first readings of a host have been on their way, unless it has been too long. */
  #comingFor(id: string): Age | null {
    const age = this.#waits.get(id)?.age ?? null
    return age === 'old' ? null : age
  }

  #find(id: string | null): MachineView | null {
    return this.machines.find((machine) => machine.id === id) ?? null
  }

  /** One host at a time is read at the pace asked for; on the overview, all of them. */
  #watching() {
    return { id: this.prefs.panel?.host ?? this.prefs.page, intervalMs: this.prefs.rate }
  }

  choose(change: Partial<Prefs>): void {
    Object.assign(this.prefs, change)
    savePrefs(this.#store, this.prefs)
    this.#feed.watch(this.#watching())
  }

  open(place: { page: string } | { panel: Place }): void {
    this.choose(place)
  }

  /** Opens how a host is connected to over SSH, or with null how to add one. */
  connect(id: string | null): void {
    this.setup = new Setup(this.#ssh, id)
  }
  /** With the hosts that were chosen over SSH: some may not be in Orca any more, and no reading has them. */
  openSettings(): void {
    this.settings = true
    this.#ssh.setup().then(({ chosen }) => (this.chosen = chosen), () => (this.chosen = []))
  }
  /** The person says that a host is the paired one it looks the same as: that one opens in its place. */
  async join(id: string): Promise<void> {
    const paired = await this.#ssh.join(id)
    if (paired !== null && this.prefs.page === id) this.open({ page: paired })
  }

  /** Closes `setup`, and nothing else if the person has closed it already. The settings behind it say
   *  what has been done. */
  finish(setup: Setup): void {
    if (this.setup === setup) this.setup = null
    if (this.settings) this.openSettings()
  }

  /** Closes what is in front; false when that is the overview. */
  back(): boolean {
    if (this.setup) this.finish(this.setup)
    else if (this.settings) this.settings = false
    else if (this.place) this.choose({ panel: null })
    else if (this.page || this.comingPage) this.choose({ page: null })
    else return false
    return true
  }

  pause(): void {
    this.paused = !this.paused
    this.#feed.pause(this.paused)
  }

  get reordered(): boolean {
    return this.prefs.order.length > 0
  }
  resetOrder(): void {
    this.choose({ order: DEFAULTS.order })
  }

  retry(id: string): Promise<boolean> {
    return this.#feed.retry(id)
  }
}
