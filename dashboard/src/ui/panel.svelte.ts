// The panel's state: what was read, what is open and what the person chose. The components show it
// and call its methods; everything they show is worked out by the functions of model/.
import { untrack } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { repository, version } from '../../../orca-plugin.json'
import { CORE_STEP_MS } from '../../../src/core-history.ts'
import { HISTORY_WINDOW_MS } from '../../../src/history.ts'
import type { Adapter, DayTotals, MachineView, SshSetup, WslSetup } from '../../../src/model.ts'
import { likeOf } from '../../../src/same-host.ts'
import { changesIn, settingsIn, type Settings } from '../../../src/settings.ts'
import { barOf, barWrites, type Bar } from '../../../src/status-bar-shows.ts'
import { renamed, withoutWsl, withWindows, type Amend, type FleetReadyView, type FleetView } from '../data/binding.ts'
import { coreHistory } from '../data/cores.ts'
import { gpuHistory } from '../data/gpus.ts'
import { openFeed, type Feed, type FrameOrca } from '../data/feed.ts'
import { keptLine, type Kept, type KeptLine } from '../data/kept.ts'
import { CORE_MINUTES, GPU_MINUTES, MINUTES, pastKeeper, type Past, type PastKeeper } from '../data/past.ts'
import { openLink } from '../data/links.ts'
import { loadPrefs, savePrefs, storeOf, type Place, type Prefs } from '../data/prefs.ts'
import { sshLine, type SshLine, type WslDone } from '../data/ssh.ts'
import { awaitedShape, comingOf, lastOf, withRoom, type Computer, type Room } from '../model/coming.ts'
import { isOnBattery, isSaving, paceFor } from '../model/energy.ts'
import { beginsOf, computersOf, foldsOf, isInLine, isReadFromHere, reordered, turnedAll, turnedOne, type Fleet, type Machine } from '../model/fleet.ts'
import { companionsOf, type Companion } from '../model/companions.ts'
import { cardOf, shapeOf, type Card, type Part, type Shape } from '../model/host.ts'
import { lineOf, type Line } from '../model/line.ts'
import { moreOf, type More } from '../model/add.ts'
import { awaitedOf, isKnown, isListed, isWaiting, noticeOf, type Notice } from '../model/notice.ts'
import { rowsOf, type HostRow } from '../model/hosts.ts'
import { hostOf } from '../model/page.ts'
import { reportAddress } from '../model/report.ts'
import type { Section } from '../model/settings.ts'
import { onWindows } from '../model/ssh.ts'
import { processesOf, type ProcessAnswer } from '../model/processes.ts'
import type { Host } from '../model/view.ts'
import { isComing, isRead } from '../model/status.ts'
import { toldSince, withChosen, wslsOf, type Known } from '../model/wsls.ts'
import { Setup, type Draft } from './setup.svelte.ts'
import { Wait } from './wait.svelte.ts'

const MINUTE = 60_000
/** The components whose panel names processes, or says how many there are. */
const NAMING: ReadonlySet<Part> = new Set<Part>(['cpu', 'memory', 'processes', 'power', 'battery', 'system'])

/** Processes are not asked for more often than this, however fast the rest is read. */
const PROCESSES_MS = 1_000
/** For how many times that it would have been asked for a list of processes is still taken for how the host is. */
const LIST_TIMES = 3
/** Nor are the WSLs of this Windows, where they are chosen. One that is opened meanwhile is there soon. */
const WSLS_MS = 5_000

/** A host as its card shows it and, while it is in one line, as that says it. `shape`: what there is of it or, on its way,
 *  what there will be. */
export type Shown = { id: string; card: Card; shape: Shape; line: Line | null }
/** The hosts by their computers, with room for those that are still to come, what is said over them and of these, and the
 *  time the graphs end at and cover. `whole`: all have come. `folds`: what the button for all of them does (foldsOf).
 *  `adds`: another can be added after them. `soon`: only its room is there while they are on their way, for the cards not
 *  to move when it comes. `alone`: there is one host, however it is. */
export type Overview = { computers: Computer<Shown | Room>[]; whole: boolean; folds: 'close' | 'open' | null; adds: { alone: boolean; soon: boolean } | null; notice: Notice | null; said: string; now: number; period: number }

export class Panel {
  #store = storeOf(window)
  #orca: FrameOrca
  #feed: Feed
  #ssh: SshLine
  /** The settings that the worker goes by too, which are kept in Orca; and those of them that are known. */
  readonly #line: KeptLine
  #kept: Kept = $state.raw({ values: {}, all: false })
  kept: Partial<Settings> = $derived(settingsIn(this.#kept.values, this.#kept.all))
  /** What there is in the status bar, which is several of them; null while Orca does not say. */
  bar: Bar | null = $derived(this.#kept.all ? barOf(this.#kept.values) : null)
  prefs: Prefs = $state(loadPrefs(this.#store))
  view: FleetView | null = $state.raw(null)
  now = $state(0)
  settings = $state(false)
  /** The one of their sections that is open over them. */
  section: Section | null = $state(null)
  /** The hosts that were chosen over SSH, as the settings ask for them. */
  chosen: SshSetup['chosen'] = $state.raw([])
  /** That of FleetStats, which the build takes from the manifest, and that of Orca, asked for as the settings open. */
  readonly version = version
  readonly repository = repository
  #orcaVersion: string | null = $state(null)
  /** How to add a computer with Orca is open, or how to see more of the host with this id with the plugin, and what
   *  there was to say of it then: the command that somebody is copying does not go away as the plugin starts there. */
  #adding: { id: string | null; more: More | null } | null = $state.raw(null)
  /** How a host is connected to over SSH, while that is open. */
  setup: Setup | null = $state.raw(null)
  /** What was written of each host, null for a new one, and neither saved nor taken out. */
  readonly #drafts = new Map<string | null, Draft | null>()
  paused = $state(false)
  /** A card is being dragged: the overview stays as it is until it is put down. */
  held = $state(false)
  /** Whose menu of ways is open on the overview: that of the host with this `id`, or null for that of the button under
   *  the hosts. */
  choosing: { id: string | null } | null = $state.raw(null)
  /** The person has opened or closed something. Until then, what was open the last time comes without
   *  moving or taking the focus: they may be typing somewhere else in Orca. */
  used = false

  #ready: FleetReadyView | null = $derived(this.view?.ready ? this.view : null)
  /** Orca's own word goes before that of a reading, which can be from before it was changed. Null while neither
   *  has come. */
  fahrenheit: boolean | null = $derived(this.kept.fahrenheit ?? this.#ready?.fahrenheit ?? null)
  #onBattery = $state(false)
  saving = $derived(isSaving(this.prefs.saving, this.#onBattery))
  /** A plain copy, because it is looked through for each host with every reading. */
  #turned: readonly string[] = $derived([...this.prefs.turned])
  /** How often what is on screen is read, asked for and drawn, ms. */
  pace = $derived(paceFor(this.prefs.rate, this.saving))
  /** Whether that is slower than this computer and its paired hosts are read: each time there is more than one reading. */
  #slow = $derived(this.pace > CORE_STEP_MS)
  #period = $derived(this.prefs.minutes * MINUTE)
  /** Whether more is looked at than what every reading comes with. */
  #long = $derived(this.#period > HISTORY_WINDOW_MS)
  /** How many answers have come to what is asked for apart: what they are put in is not state of its own. */
  #recalled = $state(0)
  readonly #recall = (): void => void (this.#recalled += 1)
  #minutes = pastKeeper({ ...MINUTES, ask: (id, asked) => this.#feed.minutes(id, asked) }, this.#recall)
  #coreMinutes = pastKeeper({ ...CORE_MINUTES, ask: (id, asked) => this.#feed.coreMinutes(id, asked) }, this.#recall)
  #gpuMinutes = pastKeeper({ ...GPU_MINUTES, ask: (id, asked) => this.#feed.gpuMinutes(id, asked) }, this.#recall)
  #computers: Machine[][] = $derived.by(() => {
    const computers = this.#ready ? computersOf(this.#ready.machines, this.prefs.order, this.prefs.last) : []
    if (!this.#long) return computers
    void this.#recalled
    return computers.map((machines) => machines.map((machine) => ({ ...machine, past: this.#minutes.of(machine.id, this.now - this.#period, this.now) })))
  })
  machines: Machine[] = $derived(this.#computers.flat())
  /** Where a problem is reported. */
  report = $derived(reportAddress(repository, version, this.#orcaVersion, this.machines))
  fleet: Fleet = $derived({
    machines: this.machines,
    now: this.now,
    period: this.#period,
    rate: this.pace,
    thresholds: this.#ready!.thresholds,
    fahrenheit: this.fahrenheit === true
  })
  /** Whether Orca has said which hosts it has: until then, none is said to be missing. */
  listed = $derived(isListed(this.view))
  /** What has been chosen and is still on its way: for the Windows of each WSL, by the id of that, and for each WSL of this
   *  Windows, by what it is called there. */
  #showing: ReadonlyMap<string, { on: boolean; done: Promise<WslDone> }> = $state.raw(new Map())
  /** The same, for all that says whether it is shown to be so at once. */
  #asked: ReadonlyMap<string, boolean> = $derived(new Map([...this.#showing].map(([id, { on }]) => [id, on])))
  windows = $derived(onWindows(this.machines))
  /** The WSLs that this Windows had the last time that they were asked for, and those taken out since then. */
  #told: WslSetup | null = $state.raw(null)
  #left: ReadonlySet<string> = $state.raw(new Set())
  /** How many times one of them has been turned on or off, or that has been answered to. */
  #turns = 0
  /** Whether they are on screen where they are chosen, and in which order. */
  #listing = $state(false)
  #order: readonly string[] = []
  #known: Known = $derived.by(() => {
    const known = { told: this.#told, asked: this.#asked, left: this.#left, order: this.#listing ? this.#order : [] }
    this.#order = wslsOf(this.machines, known).map(({ distro }) => distro)
    return known
  })
  /** Every host as the settings list it. */
  hosts: HostRow[] = $derived(rowsOf(this.machines, this.now, this.listed ? this.chosen : [], this.#known))
  /** Whether it has ever said it, also when it cannot say it again just now. */
  known = $derived(isKnown(this.view))
  /** For Orca to say which hosts it has. A worker of an earlier version never does. */
  wait = new Wait().begin({ limited: false })
  #waiting = $derived(this.wait.age !== null && isWaiting(this.view))
  /** The hosts that are still on their way, and how many. */
  #toCome = $derived(this.#waiting ? comingOf(this.view, this.prefs.last) : [])
  coming = $derived(this.#toCome.length)
  /** What is said of them to who cannot see their empty cards. */
  awaited = $derived(awaitedOf(this.view))
  /** For the first readings of each host that has none. */
  #waits = new SvelteMap<string, Wait>()
  /** The host whose page is open, and the one whose component is. They close while the worker starts
   *  over, and open again as their host comes. */
  page = $derived(this.#find(this.prefs.page))
  place: { machine: Machine; part: Part } | null = $derived.by(() => {
    const machine = this.#find(this.prefs.panel?.host ?? null)
    return machine ? { machine, part: this.prefs.panel!.part } : null
  })
  /** As its page, it closes while its host is not there. */
  adding: { host: Machine | null; more: More | null } | null = $derived.by(() => {
    if (!this.#adding) return null
    const { id, more } = this.#adding
    const host = this.#find(id)
    return id === null || host ? { host, more } : null
  })
  /** The page that was open the last time is on its way, as its host is. */
  comingPage = $derived(this.#waiting && this.prefs.page !== null && !this.page)

  /** The newest list of processes, and whose it is. */
  #answer: ProcessAnswer | null = $state.raw(null)
  /** Until when it says how the host is, in the time of what is on screen: while the readings are paused, that
   *  does not go on. */
  #recent = 0
  /** For the one that is asked for to come. */
  #list = new Wait()
  /** The host whose processes something on screen names, if any: only then are they asked for. */
  naming: string | null = $derived.by(() => {
    let machine = this.settings || this.setup || this.adding ? null : this.page
    if (this.place) machine = NAMING.has(this.place.part) ? this.place.machine : null
    const { state, reason } = machine?.processes ?? {}
    // There is no list to ask for: what is said instead is known already.
    return !machine?.online || (state === 'unavailable' && reason !== 'not-read-yet' && reason !== 'failed') ? null : machine.id
  })
  #cores = coreHistory()
  /** The host whose cores are on screen over time, if any. */
  mapping: string | null = $derived(this.place?.part === 'cpu' && this.place.machine.cpu.perCore?.length ? this.place.machine.id : null)
  #gpus = gpuHistory()
  /** The host with several GPUs whose graphs are on screen, if any. */
  drawing: string | null = $derived(this.place?.part === 'gpu' && this.place.machine.system?.gpus ? this.place.machine.id : null)
  /** The addresses of the host whose system is on screen: only those of this computer and of the hosts read
   *  from here are known, and they are not in what is read of a host. */
  #adapters: { host: string; list: Adapter[] } | null = $state.raw(null)
  locating: string | null = $derived(this.place?.part === 'system' && this.place.machine.online && (this.place.machine.kind === 'local' || isReadFromHere(this.place.machine)) ? this.place.machine.id : null)
  /** What the host whose network is on screen has moved each day, and whose it is. */
  #traffic: { id: string; days: DayTotals | null } | null = $state.raw(null)
  counting: string | null = $derived(this.place?.part === 'network' ? this.place.machine.id : null)
  /** Which history the worker has of the cores and the GPUs: another one, or one filled in further back, is asked for
   *  anew. So is it each time that there are readings which came in no post. A host that is read from here is with each. */
  history = $derived(`${this.#ready?.run} ${this.#ready?.historyRev} ${this.#slow && !(this.place && isReadFromHere(this.place.machine)) ? this.now : ''}`)

  /** A host with all that its page and its panels are worked out from. */
  hostOf(machine: Machine, by: Host['by'] = 'cpu'): Host {
    void this.#recalled
    const answer = this.#answer?.machineId === machine.id ? this.#answer : null
    const pastOf = <T>(minutes: PastKeeper<T>): Past<T> | undefined => (this.#long ? minutes.of(machine.id, this.now - this.#period, this.now) : undefined)
    return hostOf(machine, this.fleet, this.#cores.of(machine.id, pastOf(this.#coreMinutes)), processesOf(machine, answer, this.prefs.scale, this.#list.age), {
      by,
      coming: this.#waits.get(machine.id)?.age ?? null,
      adapters: this.#adapters?.host === machine.id ? this.#adapters.list : [],
      traffic: this.#traffic?.id === machine.id ? this.#traffic.days : null,
      gpus: this.#gpus.of(machine.id, pastOf(this.#gpuMinutes))
    })
  }

  /** Keeps coming what a host has moved each day; returns what stops it. */
  countDays(id: string): () => void {
    return this.#feed.watchTraffic(id, (days) => (this.#traffic = { id, days }))
  }

  /** The processes are asked for after a while without: what was known long ago is not left there meanwhile. */
  #awaitProcesses(): void {
    if (this.now > this.#recent) this.#answer = null
    this.#list.begin()
  }

  /** Keeps a host's processes coming; returns what stops it. */
  nameProcesses(id: string): () => void {
    const every = Math.max(PROCESSES_MS, this.pace)
    untrack(() => this.#awaitProcesses())
    const stop = this.#feed.watchProcesses(id, every, (answer) => {
      this.#answer = answer
      this.#recent = this.now + LIST_TIMES * every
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

  /** The same of what its GPUs have. */
  recallGpus(id: string): () => void {
    return this.#feed.watchGpus(id, (use) => {
      this.#gpus.recall(id, use)
      this.#recall()
    })
  }

  /** Keeps the addresses of a host coming; returns what stops it, and forgets them. */
  locate(id: string): () => void {
    const stop = this.#feed.watchAdapters(id, (list) => (this.#adapters = { host: id, list }))
    return () => {
      stop()
      this.#adapters = null
    }
  }

  /** That menu is of something that is there: one of a host that has gone, or has no more to see, goes with it. */
  #isChoosing = $derived.by(() => {
    if (!this.choosing) return false
    const { id } = this.choosing
    const host = this.#find(id)
    return id === null || (host !== null && moreOf(host, this.now) !== null)
  })
  /** The overview is left as it was while a page, the settings or the panel of a component cover it, a card is in the air
   *  or a menu of ways is open on it, for nothing to move from under the pointer. */
  still = $derived(Boolean(this.page || this.comingPage || this.settings || this.place || this.held || this.#isChoosing))
  #drawn: Overview = { computers: [], whole: true, folds: null, adds: null, notice: null, said: '', now: 0, period: 0 }
  overview: Overview = $derived.by(() => {
    if (this.still) return this.#drawn
    const there = this.#computers.map((machines) => ({ id: machines[0]!.id, hosts: machines.map((machine) => this.#shown(machine)) }))
    const said = this.coming && this.wait.age === 'late' ? this.awaited : ''
    const computers = this.coming ? withRoom(there, this.prefs.last, this.#turned, this.wait.age) : there
    const count = computers.reduce((sum, { hosts }) => sum + hosts.length, 0)
    const adds = this.known || (this.#waiting && count) ? { alone: count === 1 && !this.#ready?.omitted, soon: !this.known } : null
    this.#drawn = { computers, whole: !this.coming, folds: foldsOf(this.#hosts, this.#turned), adds, notice: this.coming ? null : noticeOf(this.view), said, now: this.now, period: this.#period }
    return this.#drawn
  })

  #shown(machine: Machine): Shown {
    const card = cardOf(machine, this.fleet, this.#waits.get(machine.id)?.age)
    const shape = card.coming ? awaitedShape(this.prefs.last, machine.id) : shapeOf(card)
    return { id: machine.id, card, shape, line: isInLine(beginsOf(machine), this.#turned) ? lineOf(card) : null }
  }

  /** Those that are still to come too: the button for all of them does it to their rooms, and so to them. */
  #hosts = $derived([...this.machines.map(beginsOf), ...this.#toCome])
  /** Opens a host that is in one line, or puts it in one. */
  turn(id: string): void {
    this.choose({ turned: turnedOne(this.#turned, id) })
  }
  /** Does what the button for all of them says. */
  turnAll(): void {
    this.choose({ turned: turnedAll(this.#hosts, this.#turned) })
  }
  /** Keeps how the hosts are, for as many to be waited for the next time, each where it is and as tall as it is. */
  #remember(): void {
    // By what is drawn, which is as it was while something covers it: that is not worked out again for this.
    const drawn = new Map(this.overview.computers.flatMap(({ hosts }) => hosts.map(({ id, shape }) => [id, shape])))
    const last = lastOf(this.#computers, (id) => drawn.get(id) ?? awaitedShape(this.prefs.last, id))
    if (JSON.stringify(last) !== JSON.stringify(this.prefs.last)) this.choose({ last })
  }

  constructor(orca: FrameOrca) {
    this.#orca = orca
    this.#ssh = sshLine(orca)
    this.#line = keptLine(orca.settings, (kept) => (this.#kept = kept))
    this.#feed = openFeed(orca, this.#watching(), (view, now, back) => {
      this.#cores.record(view.machines)
      this.#expect(view)
      // It may be an old one, so what it says is only a reason to ask.
      if (view.ready && this.#ready && view.fahrenheit !== this.#ready.fahrenheit) this.#line.check()
      this.view = view
      this.now = now
      this.#gpus.record(view.machines, this.drawing)
      this.#look()
      if (view.ready) {
        this.#onBattery = isOnBattery(view.machines, this.#onBattery)
        this.#feed.watch(this.#watching())
      }
      if (isListed(view)) {
        this.#forget()
        this.#remember()
      }
      if (back && this.naming !== null) this.#awaitProcesses()
    })
  }

  /** Before `view` is shown, waits for what it says that is still to come: which hosts there are, and
   *  the first readings of each. */
  #expect(view: FleetView): void {
    // The first ones take the place of the shapes that there were until Orca said that it has them.
    const late = this.wait.age === 'late'
    let shapes = this.coming
    const coming = view.machines.filter(isComing).map(({ id }) => id)
    for (const id of coming) {
      if (this.#waits.has(id)) continue
      const seen = late && (shapes-- > 0 || (this.comingPage && id === this.prefs.page))
      this.#waits.set(id, new Wait().begin({ seen }))
    }
    for (const [id, wait] of this.#waits) {
      if (coming.includes(id)) continue
      wait.end()
      this.#waits.delete(id)
    }
    if (isWaiting(view)) this.wait.begin({ limited: view.ready })
    else this.wait.end()
  }

  /** Puts the computers that were as in `before` as in `after`, each by the id of one of its hosts: the first that it had
   *  when its card was taken. Its Windows may have come since. */
  reorder(before: readonly string[], after: readonly string[]): void {
    const computers = (ids: readonly string[]): Machine[][] => ids.flatMap((id) => this.#computers.filter((machines) => machines.some((machine) => machine.id === id)))
    const hostsOf = (ids: readonly string[]): string[] => [...new Set(computers(ids))].flatMap((machines) => machines.map(({ id }) => id))
    this.choose({ order: reordered(this.prefs.order, hostsOf(before), hostsOf(after)) })
    if (this.listed) this.#remember()
  }

  /** What was open the last time and is not on screen will not open by itself any more: Orca does not
   *  have its host, or the person has done something else since. */
  #forget(): void {
    if (this.prefs.page !== null && !this.page && !this.comingPage) this.choose({ page: null })
    if (this.prefs.panel && !this.place) this.choose({ panel: null })
    if (!this.adding) this.#adding = null
  }

  #find(id: string | null): Machine | null {
    return this.machines.find((machine) => machine.id === id) ?? null
  }

  /** The host that is in front, if any. */
  get host(): string | null {
    return this.prefs.panel?.host ?? this.prefs.page
  }
  /** One host at a time is read at the pace asked for; on the overview, all of them. */
  #watching() {
    return { id: this.host, intervalMs: this.pace, ...(this.prefs.saving === 'battery' && { power: true }) }
  }

  /** Asks for what a longer time needs of the hosts on screen, when it is not here or not up to date. The
   *  panel hidden or paused gets no readings, and so asks for nothing, unless something else is chosen. */
  #look(): void {
    if (!this.#ready || !this.#long) return
    const { run, machines } = this.#ready
    const from = this.now - this.#period
    const shown = machines.filter((machine) => isRead(machine) && (this.host === null || machine.id === this.host)).map(({ id, history }) => ({ id, last: history.t.at(-1) ?? this.now }))
    this.#minutes.look(run, shown, from, this.now)
    this.#coreMinutes.look(run, shown.filter(({ id }) => id === this.mapping), from, this.now)
    this.#gpuMinutes.look(run, shown.filter(({ id }) => id === this.drawing), from, this.now)
  }

  choose(change: Partial<Prefs>): void {
    Object.assign(this.prefs, change)
    savePrefs(this.#store, this.prefs)
    this.#feed.watch(this.#watching())
    this.#look()
  }

  /** The person opens or closes something. */
  #use(): void {
    this.used = true
    this.#forget()
  }
  open(place: { page: string } | { panel: Place }): void {
    this.#use()
    this.choose(place)
  }

  /** Opens how to add a computer with Orca, or how to see more of a host with the plugin, if there is more. */
  add(id: string | null): void {
    const host = this.#find(id)
    const more = host && moreOf(host, this.now)
    this.#use()
    this.#adding = id === null || more ? { id, more } : null
  }
  /** Opens how a host is connected to over SSH, or with null how to add one: in the place of how to add it with Orca, if
   *  that is where it is asked for. */
  connect(id: string | null): void {
    this.#use()
    this.#adding = null
    this.setup = new Setup(this.#ssh, id, { machine: () => this.#find(id), windows: () => this.windows }, this.#drafts.get(id))
  }
  /** With the hosts that were chosen over SSH: some may not be in Orca any more, and no reading has them. */
  openSettings(): void {
    this.#use()
    this.settings = true
    // Nothing else says so when it has changed and Orca has not told.
    this.#line.check()
    this.#ssh.setup().then(({ chosen }) => (this.chosen = chosen), () => (this.chosen = []))
    if (this.#orcaVersion === null) void this.#feed.orcaVersion().then((version) => (this.#orcaVersion = version))
  }
  /** Opens one of the sections of the settings, over them. */
  openSection(section: Section): void {
    this.#use()
    this.section = section
  }
  /** Changes some of the settings that Orca keeps, or something of what there is in the status bar; false when it is not
   *  kept. */
  readonly keep = (change: Partial<Settings>): Promise<boolean> => this.#line.change(({ values, all }) => changesIn(values, change, all))
  readonly changeBar = async (change: Partial<Bar>): Promise<boolean> => (this.bar ? this.#line.change(({ values }) => barWrites(values, { ...barOf(values), ...change })) : false)
  /** Opens a page in the browser; false when it cannot be. */
  readonly visit = (url: string): Promise<boolean> => openLink(this.#orca.shell, url)
  /** The person says that a host is the paired one it looks the same as: that one opens in its place. */
  async join(id: string): Promise<void> {
    const machine = this.#find(id)
    const paired = machine && likeOf(machine)
    if (!paired) return
    this.open({ page: paired })
    if ((await this.#ssh.join(id)) === null && this.prefs.page === paired) this.open({ page: id })
  }

  /** Has `change` turn something on or off, once what was chosen before for the same has been answered to. */
  async #turn(id: string, on: boolean, change: () => Promise<WslDone>): Promise<WslDone> {
    const before = this.#showing.get(id)?.done
    const own = { on, done: (async () => { await before; return change() })() }
    this.#showing = new Map(this.#showing).set(id, own)
    const done = await own.done
    // Something else has been chosen in its place since: what came of this one is nothing to anybody.
    if (this.#showing.get(id) !== own) return 'done'
    this.#showing = new Map([...this.#showing].filter(([other]) => other !== id))
    return done
  }
  /** What can be shown under a host too, and whether it is. */
  companionsOf(machine: MachineView): Companion[] {
    return companionsOf(machine, this.machines, this.#known)
  }
  /** Shows one of them, or no more. */
  show({ system, key }: Pick<Companion, 'system' | 'key'>, on: boolean): Promise<WslDone> {
    return system === 'windows' ? this.#showWindows(key, on) : this.#showWsl(key, on)
  }
  #showWindows(id: string, on: boolean): Promise<WslDone> {
    return this.#turn(id, on, async () => {
      const done = await this.#ssh.showWindows(id, on)
      if (done === 'done') this.#change((machines) => withWindows(machines, id, on))
      return done
    })
  }
  #showWsl(distro: string, on: boolean): Promise<WslDone> {
    return this.#turn(distro, on, async () => {
      this.#turns += 1
      const { done, host } = await this.#ssh.showWsl(distro, on)
      this.#turns += 1
      if (done !== 'done') return done
      this.#told = withChosen(this.#told, distro, on ? host : null)
      if (!on) {
        this.#left = new Set([...this.#left, distro])
        this.#change((machines) => withoutWsl(machines, distro))
      }
      return done
    })
  }

  /** Keeps coming which WSLs this Windows has, while they are chosen somewhere; returns what stops it. */
  listWsls(): () => void {
    // What was asked before one was turned on or off says how it was.
    const ask = async (): Promise<WslSetup | null> => {
      const since = this.#turns
      const told = await this.#ssh.wsls()
      return since === this.#turns ? toldSince(this.#told, told) : this.#told
    }
    this.#listing = true
    const stop = this.#feed.watchWsls(ask, Math.max(WSLS_MS, this.pace), (told) => (this.#told = told))
    return () => {
      stop()
      this.#listing = false
      this.#left = new Set()
    }
  }

  /** The worker has done something, which is so at once. */
  #change(change: Amend): void {
    this.#feed.amend(change)
    this.#amend(change)
  }

  /** While the readings are paused nothing comes from the feed, and what is on screen has only this to change. */
  #amend(change: Amend): void {
    if (this.paused && this.view?.ready) this.view = { ...this.view, machines: change(this.view.machines) }
  }

  /** Calls a host something else here, or with an empty `name` by its own; false when that was not kept. */
  async rename(id: string, name: string): Promise<boolean> {
    if (!(await this.#feed.rename(id, name))) return false
    this.#amend((machines) => renamed(machines, id, name))
    // Some of these have no readings.
    this.chosen = this.chosen.map((one) => (one.id === id ? { ...one, called: name || undefined } : one))
    return true
  }

  /** Closes `setup`, and nothing else if the person has closed it already. The settings behind it say what has
   *  been done. */
  finish(setup: Setup): void {
    this.#drafts.set(setup.id, setup.draft)
    if (this.setup === setup) this.setup = null
    if (this.settings) this.openSettings()
  }

  /** Closes what is in front; false when that is the overview. */
  back(): boolean {
    this.#use()
    if (this.setup) this.finish(this.setup)
    else if (this.adding) this.#adding = null
    else if (this.section) this.section = null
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

  retry(id: string): Promise<boolean> {
    return this.#feed.retry(id)
  }
}
