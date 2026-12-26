// The panel's state: what was read, what is open and what the person chose. The components show it
// and call its methods; everything they show is worked out by the functions of model/.
import { SvelteMap } from 'svelte/reactivity'
import { repository, version } from '../../../orca-plugin.json'
import { HISTORY_WINDOW_MS } from '../../../src/history.ts'
import type { SshSetup } from '../../../src/model.ts'
import { statusBarShows, type StatusBarShows } from '../../../src/status-bar-shows.ts'
import type { FleetReadyView, FleetView } from '../data/binding.ts'
import { coreHistory } from '../data/cores.ts'
import { openFeed, type Feed, type FrameOrca } from '../data/feed.ts'
import { CORE_MINUTES, MINUTES, pastKeeper } from '../data/past.ts'
import { openLink } from '../data/links.ts'
import { loadPrefs, savePrefs, storeOf, type Place, type Prefs } from '../data/prefs.ts'
import { onQuick } from '../data/quick.ts'
import { orcaSetting, type SettingLine } from '../data/setting.ts'
import { sshLine, type SshLine } from '../data/ssh.ts'
import { comingOf, withRoom, type Room } from '../model/coming.ts'
import { arrange, type Fleet, type Machine } from '../model/fleet.ts'
import { cardOf, type Card, type Part } from '../model/host.ts'
import { awaitedOf, isAlone, isListed, isWaiting, noticeOf } from '../model/notice.ts'
import { hostOf } from '../model/page.ts'
import { glanceOf, placedOf, type Glance } from '../model/quick.ts'
import { reportAddress } from '../model/report.ts'
import { onWindows } from '../model/ssh.ts'
import { processesOf, type ProcessAnswer } from '../model/processes.ts'
import type { Host } from '../model/view.ts'
import { isComing, isRead } from '../model/status.ts'
import { Setup } from './setup.svelte.ts'
import { Wait } from './wait.svelte.ts'

const MINUTE = 60_000
/** What is open over the overview or the quick view. */
type Open = Pick<Prefs, 'page' | 'panel'>
const NOTHING: Open = { page: null, panel: null }
/** The components whose panel names processes. */
const NAMING: ReadonlySet<Part> = new Set<Part>(['cpu', 'memory', 'processes', 'power', 'battery'])

/** Every host's card, the same with room for those that are still to come, what is said of these, and
 *  the time the graphs end at and cover. */
export type Overview = { cards: Card[]; list: (Card | Room)[]; said: string; now: number; period: number }

export class Panel {
  #store = storeOf(window)
  #orca: FrameOrca
  #feed: Feed
  #ssh: SshLine
  /** The unit of the temperatures, in Orca. */
  readonly unit: SettingLine<boolean>
  #unit: boolean | null = $state(null)
  /** What the status bar item says, in Orca too; null while it does not say. */
  readonly bar: SettingLine<StatusBarShows>
  statusBar: StatusBarShows | null = $state(null)
  prefs: Prefs = $state(loadPrefs(this.#store))
  view: FleetView | null = $state.raw(null)
  now = $state(0)
  settings = $state(false)
  /** The quick view, when it covers the overview: the status bar item opens it, and a host opened from it goes
   *  back to it. With the ids of its hosts as they are placed, which are none as it opens. */
  quick: { placed: string[] } | null = $state.raw(null)
  /** It is what was open the last time, and is kept as it changes; but the quick view opens over nothing and
   *  leaves that as it was, for when the panel is opened in another way. */
  #open: Open = $state.raw({ page: this.prefs.page, panel: this.prefs.panel })
  /** The hosts that were chosen over SSH, as the settings ask for them. */
  chosen: SshSetup['chosen'] = $state.raw([])
  /** That of FleetStats, which the build takes from the manifest, and that of Orca, asked for as the settings open. */
  readonly version = version
  readonly repository = repository
  #orcaVersion: string | null = $state(null)
  /** How a host is connected to over SSH, while that is open. */
  setup: Setup | null = $state.raw(null)
  paused = $state(false)
  /** A card is being dragged: the overview stays as it is until it is put down. */
  held = $state(false)
  /** The person has opened or closed something. Until then, what was open the last time comes without
   *  moving or taking the focus: they may be typing somewhere else in Orca. */
  used = false

  #ready: FleetReadyView | null = $derived(this.view?.ready ? this.view : null)
  /** Orca's own word goes before that of a reading, which can be from before it was changed. Null while neither
   *  has come. */
  fahrenheit: boolean | null = $derived(this.#unit ?? this.#ready?.fahrenheit ?? null)
  #period = $derived(this.prefs.minutes * MINUTE)
  /** Whether more is looked at than what every reading comes with. */
  #long = $derived(this.#period > HISTORY_WINDOW_MS)
  /** How many answers have come to what is asked for apart: what they are put in is not state of its own. */
  #recalled = $state(0)
  readonly #recall = (): void => void (this.#recalled += 1)
  #minutes = pastKeeper({ ...MINUTES, ask: (id, asked) => this.#feed.minutes(id, asked) }, this.#recall)
  #coreMinutes = pastKeeper({ ...CORE_MINUTES, ask: (id, asked) => this.#feed.coreMinutes(id, asked) }, this.#recall)
  machines: Machine[] = $derived.by(() => {
    const machines = this.#ready ? arrange(this.#ready.machines, this.prefs.order) : []
    if (!this.#long) return machines
    void this.#recalled
    return machines.map((machine) => ({ ...machine, past: this.#minutes.of(machine.id, this.now - this.#period, this.now) }))
  })
  /** Where a problem is reported. */
  report = $derived(reportAddress(repository, version, this.#orcaVersion, this.machines))
  fleet: Fleet = $derived({
    machines: this.machines,
    now: this.now,
    period: this.#period,
    rate: this.prefs.rate,
    thresholds: this.#ready!.thresholds,
    fahrenheit: this.fahrenheit === true
  })
  notice = $derived(noticeOf(this.view))
  /** Whether Orca has said which hosts it has: until then, none is said to be missing. */
  listed = $derived(isListed(this.view))
  alone = $derived(isAlone(this.view))
  /** For Orca to say which hosts it has. A worker of an earlier version never does. */
  wait = new Wait().begin({ limited: false })
  #waiting = $derived(this.wait.age !== null && isWaiting(this.view))
  /** How many hosts are still on their way. */
  coming = $derived(this.#waiting ? comingOf(this.view, this.prefs.hosts) : 0)
  /** What is said of them to who cannot see their empty cards, and once these are seen. */
  awaited = $derived(awaitedOf(this.view))
  said = $derived(this.coming && this.wait.age === 'late' ? this.awaited : '')
  /** For the first readings of each host that has none. */
  #waits = new SvelteMap<string, Wait>()
  windows = $derived(onWindows(this.machines))
  /** The host whose page is open, and the one whose component is. They close while the worker starts
   *  over, and open again as their host comes. */
  page = $derived(this.#find(this.#open.page))
  place: { machine: Machine; part: Part } | null = $derived.by(() => {
    const machine = this.#find(this.#open.panel?.host ?? null)
    return machine ? { machine, part: this.#open.panel!.part } : null
  })
  /** The page that was open the last time is on its way, as its host is. */
  comingPage = $derived(this.#waiting && this.#open.page !== null && !this.page)

  /** The newest list of processes, and whose it is. */
  #answer: ProcessAnswer | null = $state.raw(null)
  /** For the one that is asked for to come. */
  #list = new Wait()
  /** The host whose processes something on screen names, if any: only then are they asked for. */
  naming: string | null = $derived.by(() => {
    let machine = this.setup ? null : this.page
    if (this.place) machine = NAMING.has(this.place.part) ? this.place.machine : null
    const { state, reason } = machine?.processes ?? {}
    // There is no list to ask for: what is said instead is known already.
    return !machine?.online || (state === 'unavailable' && reason !== 'not-read-yet' && reason !== 'failed') ? null : machine.id
  })
  #cores = coreHistory()
  /** The host whose cores are on screen over time, if any. */
  mapping: string | null = $derived(this.place?.part === 'cpu' && this.place.machine.cpu.perCore?.length ? this.place.machine.id : null)
  /** Which history the worker has: another one, or one filled in further back, is asked for anew. */
  history = $derived(`${this.#ready?.run} ${this.#ready?.historyRev}`)

  /** A host with all that its page and its panels are worked out from. */
  hostOf(machine: Machine, by?: Host['by']): Host {
    void this.#recalled
    const answer = this.#answer?.machineId === machine.id ? this.#answer : null
    const past = this.#long ? this.#coreMinutes.of(machine.id, this.now - this.#period, this.now) : undefined
    return hostOf(machine, this.fleet, this.#cores.of(machine.id, past), processesOf(machine, answer, this.prefs.scale, this.#list.age), by, this.#waits.get(machine.id)?.age)
  }

  /** Keeps a host's processes coming; returns what stops it. */
  nameProcesses(id: string): () => void {
    this.#list.begin()
    const stop = this.#feed.watchProcesses(id, this.prefs.rate, (answer) => {
      this.#answer = answer
      if (answer.state === 'ok') this.#list.end()
      else this.#list.begin()
    })
    return () => {
      stop()
      this.#list.end()
    }
  }

  /** Gets what the cores of a host have done so far, while they are on screen. */
  recallCores(id: string): () => void {
    return this.#feed.watchCores(id, (packed) => {
      this.#cores.recall(id, packed)
      this.#recall()
    })
  }

  /** While something covers the overview, or a card is in the air, it is left as it was. */
  still = $derived(Boolean(this.quick || this.page || this.comingPage || this.place || this.held))
  #drawn: Overview = { cards: [], list: [], said: '', now: 0, period: 0 }
  overview: Overview = $derived.by(() => {
    if (this.still) return this.#drawn
    const cards = this.machines.map((machine) => cardOf(machine, this.fleet, this.#waits.get(machine.id)?.age))
    this.#drawn = { cards, list: withRoom(cards, this.prefs.order, this.coming, this.wait.age), said: this.said, now: this.now, period: this.#period }
    return this.#drawn
  })
  /** The same for the quick view. `held`: the ones that are there stay where they are. */
  glances(held: boolean): (Glance | Room)[] {
    const machines = placedOf(this.machines, this.quick?.placed ?? [], held)
    if (this.quick) this.quick.placed = machines.map(({ id }) => id)
    return withRoom(machines.map((machine) => glanceOf(machine, this.fleet, this.#waits.get(machine.id)?.age)), this.prefs.order, this.coming, this.wait.age)
  }

  constructor(orca: FrameOrca) {
    this.#orca = orca
    this.#ssh = sshLine(orca)
    this.unit = orcaSetting(orca.settings, 'fahrenheit', (value) => value === true, (fahrenheit) => (this.#unit = fahrenheit))
    this.bar = orcaSetting(orca.settings, 'statusBar', statusBarShows, (shows) => (this.statusBar = shows))
    // Before the hosts are asked for, for them to come to where they will be.
    onQuick(orca, () => this.openQuick())
    this.#feed = openFeed(orca, this.#watching(), (view, now) => {
      this.#cores.record(view.machines)
      this.#expect(view)
      // It may be an old one, so what it says is only a reason to ask.
      if (view.ready && this.#ready && view.fahrenheit !== this.#ready.fahrenheit) this.unit.check()
      this.view = view
      this.now = now
      this.#look()
      if (isListed(view)) this.#forget()
    })
  }

  /** Before `view` is shown, waits for what it says that is still to come: which hosts there are, and
   *  the first readings of each. How many there are is kept, for as many to be waited for the next time. */
  #expect(view: FleetView): void {
    // The first ones take the place of the shapes that there were until Orca said that it has them.
    const late = this.wait.age === 'late'
    let shapes = this.coming
    const coming = view.machines.filter(isComing).map(({ id }) => id)
    for (const id of coming) {
      if (this.#waits.has(id)) continue
      const seen = late && (shapes-- > 0 || (this.comingPage && id === this.#open.page))
      this.#waits.set(id, new Wait().begin({ seen }))
    }
    for (const [id, wait] of this.#waits) {
      if (coming.includes(id)) continue
      wait.end()
      this.#waits.delete(id)
    }
    if (isWaiting(view)) this.wait.begin({ limited: view.ready })
    else this.wait.end()
    if (isListed(view) && view.machines.length !== this.prefs.hosts) this.choose({ hosts: view.machines.length })
  }

  /** What was open the last time and is not on screen will not open by itself any more: Orca does not
   *  have its host, or the person has done something else since. */
  #forget(): void {
    if (this.#open.page !== null && !this.page && !this.comingPage) this.show({ page: null })
    if (this.#open.panel && !this.place) this.show({ panel: null })
  }

  #find(id: string | null): Machine | null {
    return this.machines.find((machine) => machine.id === id) ?? null
  }

  /** The host that is in front, if any. */
  get host(): string | null {
    return this.#open.panel?.host ?? this.#open.page
  }
  /** One host at a time is read at the pace asked for; on the overview and the quick view, all of them. */
  #watching() {
    return { id: this.host, intervalMs: this.prefs.rate }
  }

  /** Asks for what a longer time needs of the hosts on screen, when it is not here or not up to date. The
   *  panel hidden or paused gets no readings, and so asks for nothing, unless something else is chosen. Nor
   *  does the quick view, which has nothing of before. */
  #look(): void {
    if (!this.#ready || !this.#long || (this.quick && this.host === null)) return
    const { run, machines } = this.#ready
    const from = this.now - this.#period
    const shown = machines.filter((machine) => isRead(machine) && (this.host === null || machine.id === this.host)).map(({ id, history }) => ({ id, last: history.t.at(-1) ?? this.now }))
    this.#minutes.look(run, shown, from, this.now)
    this.#coreMinutes.look(run, shown.filter(({ id }) => id === this.mapping), from, this.now)
  }

  choose(change: Partial<Prefs>): void {
    Object.assign(this.prefs, change)
    savePrefs(this.#store, this.prefs)
    this.#feed.watch(this.#watching())
    this.#look()
  }

  /** Has this open from now on, and the next time. */
  show(change: Partial<Open>): void {
    this.#open = { ...this.#open, ...change }
    this.choose(this.#open)
  }

  /** The person opens or closes something. */
  #use(): void {
    this.used = true
    this.#forget()
  }
  open(place: { page: string } | { panel: Place }): void {
    this.#use()
    this.show(place)
  }

  /** The status bar item has been pressed: its quick view goes in the place of whatever is open. */
  openQuick(): void {
    this.quick = { placed: [] }
    this.#open = NOTHING
    this.settings = false
    this.setup = null
    this.#feed.watch(this.#watching())
  }

  /** Opens how a host is connected to over SSH, or with null how to add one. */
  connect(id: string | null): void {
    this.#use()
    this.setup = new Setup(this.#ssh, id)
  }
  /** With the hosts that were chosen over SSH: some may not be in Orca any more, and no reading has them. */
  openSettings(): void {
    this.#use()
    this.settings = true
    // Nothing else says so when it has changed and Orca has not told.
    this.bar.check()
    this.#ssh.setup().then(({ chosen }) => (this.chosen = chosen), () => (this.chosen = []))
    if (this.#orcaVersion === null) void this.#feed.orcaVersion().then((version) => (this.#orcaVersion = version))
  }
  /** Opens a page in the browser; false when it cannot be. */
  readonly visit = (url: string): Promise<boolean> => openLink(this.#orca.shell, url)
  /** The person says that a host is the paired one it looks the same as: that one opens in its place. */
  async join(id: string): Promise<void> {
    const paired = this.#find(id)?.ssh?.like
    if (paired === undefined) return
    this.open({ page: paired })
    if ((await this.#ssh.join(id)) === null && this.#open.page === paired) this.open({ page: id })
  }

  /** Closes `setup`, and nothing else if the person has closed it already. The settings behind it say
   *  what has been done. */
  finish(setup: Setup): void {
    if (this.setup === setup) this.setup = null
    if (this.settings) this.openSettings()
  }

  /** Closes what is in front; false when that is the overview. */
  back(): boolean {
    this.#use()
    if (this.setup) this.finish(this.setup)
    else if (this.settings) this.settings = false
    else if (this.place) this.show({ panel: null })
    else if (this.page || this.comingPage) this.show({ page: null })
    else if (this.quick) {
      this.quick = null
      this.show(NOTHING)
    } else return false
    return true
  }

  pause(): void {
    this.paused = !this.paused
    this.#feed.pause(this.paused)
  }

  retry(id: string): Promise<boolean> {
    return this.#feed.retry(id)
  }
}
