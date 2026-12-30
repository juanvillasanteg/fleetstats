// Which hosts are read over SSH: the ones the person has chosen in the panel, and no other. That a
// host is paired with Orca is not a choice, nor is an alias that is like its name: one is only
// connected to once it is here, or when the person presses the button that tests it. How each one is
// connected to is an alias of the person's SSH configuration, or an address with its username, its port and
// where its key is (src/ssh-to.ts).
//
// The names that the person gives to the hosts (src/host-label.ts) are kept with that, by the id of each: of any
// host, this computer too, and whether it is read over SSH or not. One that is added over SSH can be given its name
// then, and both are written at once. A host that is paired again has another id, so it begins with the name it has
// in Orca. The one there was is still of the old one, which Orca may only not have said just now: it goes when there
// are too many. That of a host that is there never does.
//
// A WSL can have its Windows with it, when the person asks for that one too: that they chose the WSL does not mean that
// they did. It is another host, with an id of its own that is kept with the WSL (`windows`), so what is known of one is
// never of the other, and it goes when the WSL does, with its name. A version that does not know of it leaves only that out.
//
// A WSL of this Windows is one more of them, though no SSH is used for it (src/wsl-reader.ts): the person chooses it here
// too, and the rest is the same. In the place of how it is connected to there is the id that Windows gave it (`distro`), and
// the name that it had then, to call it something. A version that does not know of it leaves it out.
//
// Where all of it is kept: in the store Orca gives each plugin (`storage:own`). An update leaves it
// alone, only this computer has it, Orca writes it whole or not at all, and it goes when the plugin
// is uninstalled. The folder of the plugin, where `ssh-hosts.json` was, is another one with each
// version. But Orca takes a store it cannot understand for an empty one, and the next thing written
// takes its place. So there is a second copy with the plugin's settings, which are another file, under
// a name that no setting has (src/settings.ts). The newer of the two is the good one, and mends the
// other.
//
// How a host is connected to is private to this computer, where its key is above all. It is given only to the
// panel, when it asks for it, and to what reads the host: never to the log, which any paired computer can
// read, nor in the error of anything. The rest of the worker knows no more of a host than `Chosen`.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { decodeBeacon } from './beacon.ts'
import { COUNT_LIMITS, isEnvironmentId, isUuid } from './bounds.ts'
import { givenName } from './host-label.ts'
import { isWslRelease } from './linux-system.ts'
import type { SshProblem, SshSetup, SshSize, SshTest, SshTo, WslSetup } from './model.ts'
import { record } from './parse.ts'
import { isSameSize, isSure } from './same-host.ts'
import { problemOf, sshToHere, type RemoteReader } from './ssh.ts'
import { addressOf, isSameTo, placeOf } from './ssh-to.ts'
import { isDistroName, type Distro, type Wsls } from './wsl.ts'

/** What reads a host: `ssh`, connected so, or a session in this WSL of this Windows. */
type To = SshTo | { distro: Distro }
/** `only`: it is there whether Orca has it or not. The person added it without Orca, and may have said
 *  since which of Orca's own it is (`join`): `isAdded` tells one from the other. */
type Kept = { to: To; only: boolean; /** What it called itself when it was chosen; null when that is not known. */ name: string | null; /** The id of its Windows, when that is read too. */ windows?: string }
/** What the rest of the worker knows of a host that was chosen. `address`: what it is connected to, which is as
 *  private as how; that of a Windows is through its WSL (`wsl`, its id), and says only what it is. `by`: what reads it is
 *  `ssh`, that WSL or, of a WSL of this Windows, a session in it: that one has its `distro`, as Windows calls it by itself. */
export type Chosen = Pick<Kept, 'only' | 'name' | 'windows'> & { by: 'ssh' | 'windows' | 'wsl'; address: string; wsl?: string; distro?: string }
type Hosts = Map<string, Kept>
/** By the id of each host, the one that was given the longest ago first. */
type Names = Map<string, string>
type Copy = { rev: number; hosts: Hosts; names: Names }
const NOTHING: Copy = { rev: 0, hosts: new Map(), names: new Map() }

/** What became of a host that was to be kept. `untested`: it has not answered a test since this
 *  started, or not as the same computer. */
export type SshSaved = 'kept' | 'untested' | 'full' | 'failed'

export type SshStore = { storage: Pick<OrcaWorkerApi['storage'], 'get' | 'set'>; settings: Pick<OrcaWorkerApi['settings'], 'get' | 'set'> }

export type SshEvents = {
  /** Whether host `id`, which is not read over SSH, is one there is, as far as is known. */
  isThere?: (id: string) => boolean
  /** Host `id` is connected to in another way from now on, or not over SSH any more. */
  onChange?: (id: string) => void
  /** The person calls host `id` something else from now on. */
  onCalled?: (id: string) => void
  /** What host `id` is read with has been tried by the person: it answers, and is the same computer as far
   *  as is known or the person says so, or else why it does not. */
  onTried?: (id: string, problem: SshProblem | null) => void
  /** Host `id` is not read over SSH any more, by itself or as the Windows of a WSL. It is told before `onChange`, while what
   *  is known of it is still there. */
  onGone?: (id: string) => void
  /** Host `from` is `to` from now on (`join`): it is kept so, and neither has been read since. */
  onJoined?: (from: string, to: string) => void
  log?: (message: string) => void
}

export type SshDeps = {
  /** Makes what reads the host the person connects to so. */
  reader: (to: SshTo) => RemoteReader
  /** Makes what reads the Windows of the WSL that `wsl` reads; absent where none can be. */
  windowsReader?: (wsl: RemoteReader) => RemoteReader
  /** The WSLs of this computer, and what makes the reader of the one with that id; absent where it is no Windows. */
  wsls?: Pick<Wsls, 'list' | 'distros' | 'stop'> & { reader: (id: string) => RemoteReader }
  /** The names in the person's SSH configuration. */
  aliases: () => Promise<string[]>
  /** What `ssh-hosts.json` has, from before the choice was made in the panel. */
  before: () => unknown
}

const KEY = 'sshHosts'
const COPY_KEY = 'sshHostsCopy'
/** Hosts there can be, as many as Orca's own that are read. */
export const SSH_HOSTS_MAX = COUNT_LIMITS.environments
/** Names that are kept: more than there can be hosts at once, so that there is always one of a host that has left. */
export const NAMES_MAX = 4 * COUNT_LIMITS.environments
/** Tests there can be at once, of as many windows; and the answers of theirs that are remembered. */
const TESTS_MAX = 4
const ANSWERS_MAX = 16
/** What tells which it reads from another. Of two ways to connect with the same it is with another key. */
const isSame = (one: To | undefined, other: To | undefined): boolean => {
  const [own, theirs] = [one, other].map((to) => (to && 'distro' in to ? to.distro.id : undefined))
  return own === theirs && isSameTo(one as SshTo, other as SshTo)
}

/** The WSL of this Windows in what was kept, if it is one. */
function distroIn(value: unknown): Distro | null {
  const { id, name } = record(value)
  return isUuid(id) && isDistroName(name) ? { id, name } : null
}

/** The hosts in what was kept, leaving out only what is not one. */
function hostsIn(value: unknown): Hosts {
  const hosts: Hosts = new Map()
  for (const [id, one] of Object.entries(record(value))) {
    // As it was in ssh-hosts.json, or as it is kept now (keptOf).
    const kept = typeof one === 'string' ? { alias: one } : record(one)
    const distro = distroIn(kept.distro)
    const to = distro ? { distro } : sshToHere(kept.to ?? kept)
    const { windows } = kept
    if (hosts.size < SSH_HOSTS_MAX && isEnvironmentId(id) && to) hosts.set(id, sound({ to, only: kept.only === true, name: nameIn(kept.name), ...(isEnvironmentId(windows) && isAdded(windows) && { windows }) }))
  }
  // Two that are the same one would be read in turns.
  const ids = new Set(hosts.keys())
  for (const kept of hosts.values()) if (kept.windows !== undefined && ids.size === ids.add(kept.windows).size) delete kept.windows
  return hosts
}

/** The WSL whose Windows is host `id`, if it is one. */
const wslOf = (id: string, hosts: Hosts): string | undefined => [...hosts].find(([, { windows }]) => windows === id)?.[0]

/** The names in what was kept. Between 0.1.0, which had none, and the version after it, that of a host over SSH was
 *  beside how it is connected to. None goes for being read, however many there are. */
function namesIn(names: unknown, hosts: unknown): Names {
  const before = Object.entries(record(hosts)).map(([id, one]) => [id, record(one).called] as const)
  const all: Names = new Map()
  for (const [id, name] of [...before, ...Object.entries(record(names))]) if (isEnvironmentId(id)) nameHost(all, id, name, () => true)
  return all
}

/** Has host `id` called so from now on or, with nothing in that, by its own name. One more than fit takes the place of
 *  the oldest whose host is not there, as `isThere` says. False when all of them are: there is no room for it. */
function nameHost(names: Names, id: string, name: unknown, isThere: (id: string) => boolean): boolean {
  const called = givenName(name)
  const isMore = called !== '' && !names.has(id)
  names.delete(id)
  if (called) names.set(id, called)
  if (!isMore || names.size <= NAMES_MAX) return true
  const left = [...names.keys()].find((one) => !isThere(one))
  return left !== undefined && names.delete(left)
}

/** How a host is kept. One with only an alias, as all were at first. One with a port or a key has them in
 *  another place, `to`: a FleetStats that does not know of it finds no alias and leaves the host out, where
 *  with one it would connect to the same address by another port. */
const keptOf = ({ to, ...rest }: Kept): Omit<Kept, 'to'> & (To | { to: SshTo }) => ('distro' in to || (to.port === undefined && to.key === undefined) ? { ...to, ...rest } : { to, ...rest })

/** What a host calls itself, when it is a name: it can answer anything. */
const nameIn = (name: unknown): string | null => (typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) ? name : null)

function copyIn(value: unknown): Copy | null {
  const { rev, hosts, names } = record(value)
  return Number.isSafeInteger(rev) && (rev as number) > 0 && hosts && typeof hosts === 'object' ? { rev: rev as number, hosts: hostsIn(hosts), names: namesIn(names, hosts) } : null
}

/** What is in the file of before, beside the manifest of the copy that was loaded from a folder. */
export function readBefore(file: string | URL = new URL('../ssh-hosts.json', import.meta.url)): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

/** What the id of a host begins with when the person added it without Orca having it. */
const ADDED = 'ssh-'
/** Whether a host is one of those, going by its id alone: Orca's own are UUIDs. The Windows of a WSL is, too. */
export const isAdded = (id: string): boolean => id.startsWith(ADDED)
const newId = (): string => `${ADDED}${randomBytes(6).toString('hex')}`

/** A host with its Windows, or without it. */
const withWindows = ({ windows, ...rest }: Kept, on: boolean): Kept => (on ? { ...rest, windows: windows ?? newId() } : rest)
/** The same, with no Windows for a WSL of this one: that is this computer, and nothing could read it through that WSL. */
const sound = (kept: Kept): Kept => ('distro' in kept.to ? withWindows(kept, false) : kept)

/** All that is read for those hosts, by its id: each and, after it, its Windows. `wsl`: whose Windows it is. */
type Read = { to: To; wsl?: string }
const readOf = (hosts: Hosts): Map<string, Read> =>
  new Map([...hosts].flatMap(([id, { to, windows }]): [string, Read][] => [[id, { to }], ...(windows === undefined ? [] : [[windows, { to, wsl: id }] satisfies [string, Read]])]))

/** The host that was added before and is the same one, if any. */
const addedAs = (to: SshTo, hosts: Hosts): string | null => [...hosts].find(([, kept]) => kept.only && !('distro' in kept.to) && placeOf(kept.to) === placeOf(to))?.[0] ?? null

/** What a test was of: a way to connect, for one host. */
const testOf = (id: string | null, { alias, port, key }: SshTo): string => JSON.stringify([id, alias, port, key])

export class SshHosts {
  /** What reads each chosen host. It is the same map for as long as this lives. */
  readonly readers = new Map<string, RemoteReader>()
  private readonly deps: SshDeps
  private readonly store: SshStore
  private readonly isThere: (id: string) => boolean
  private readonly onChange: (id: string) => void
  private readonly onCalled: (id: string) => void
  private readonly onTried: (id: string, problem: SshProblem | null) => void
  private readonly onJoined: (from: string, to: string) => void
  private readonly onGone: (id: string) => void
  private readonly log: (message: string) => void
  private kept: Copy = NOTHING
  /** One change after another, each from what the last one left. */
  private turn: Promise<unknown> = Promise.resolve()
  /** The connections there are to test a host, the oldest first. */
  private readonly testing = new Set<RemoteReader>()
  /** What answered its last test, by the host each was for (`testOf`). `sure`: it is as
   *  the one Orca has, as far as there is anything to compare. */
  private readonly answered = new Map<string, { sure: boolean; name: string | null; isWsl: boolean }>()
  private stopped = false

  constructor(deps: SshDeps, store: SshStore, { isThere = () => true, onChange = () => undefined, onCalled = () => undefined, onTried = () => undefined, onJoined = () => undefined, onGone = () => undefined, log = () => undefined }: SshEvents = {}) {
    this.deps = deps
    this.store = store
    this.isThere = isThere
    this.onChange = onChange
    this.onCalled = onCalled
    this.onTried = onTried
    this.onJoined = onJoined
    this.onGone = onGone
    this.log = log
  }

  /** Host `id` as it was chosen; undefined when it was not. */
  keptAs(id: string): Chosen | undefined {
    const kept = this.kept.hosts.get(id)
    if (kept) {
      const { to, only, name, windows } = kept
      return { only, name, ...('distro' in to ? { by: 'wsl', address: to.distro.name, distro: to.distro.id } : { by: 'ssh', address: addressOf(to) }), ...(windows !== undefined && { windows }) }
    }
    const wsl = wslOf(id, this.kept.hosts)
    return wsl === undefined ? undefined : { only: true, name: null, by: 'windows', address: 'Windows', wsl }
  }

  /** What the person calls host `id`, read over SSH or not; undefined when they have not given it a name. */
  calledAs(id: string): string | undefined {
    return this.kept.names.get(id)
  }

  /** Has the readers of what was chosen before, connecting to none. What cannot be read now is read
   *  when the panel asks. */
  load(): Promise<void> {
    return this.next(() => this.refresh()).catch(() => this.log('the hosts over SSH could not be read from the store'))
  }

  /** Everything the panel needs to choose. */
  async setup(): Promise<SshSetup> {
    const [aliases] = await Promise.all([this.deps.aliases().catch(() => []), this.load()])
    return {
      chosen: [...this.kept.hosts].flatMap(([id, { to, windows }]) => {
        if ('distro' in to) return []
        const called = this.calledAs(id)
        return { id, ...to, ...(called !== undefined && { called }), ...(windows !== undefined && { windows }) }
      }),
      aliases
    }
  }

  /** The WSLs of this Windows that there are, and those that were chosen and are not there any more. */
  async wsls(): Promise<WslSetup> {
    const [{ problem, distros } = { distros: [] }] = await Promise.all([this.deps.wsls?.list(), this.load()])
    const chosen = [...this.kept.hosts].flatMap(([host, { to }]) => ('distro' in to ? { ...to.distro, host } : []))
    // Nobody knows which are not there while Windows does not say which are.
    const gone = problem === 'broken' && distros.length === 0 ? [] : chosen.filter(({ id }) => !distros.some((one) => one.id === id)).map((one) => ({ ...one, gone: true as const }))
    return {
      ...(problem && { problem }),
      distros: [...distros, ...gone].map(({ id, ...rest }) => {
        const host = chosen.find((one) => one.id === id)?.host
        return { distro: id, ...rest, ...(host !== undefined && { host }) }
      })
    }
  }

  /** Reads the WSL of this Windows with that id from now on, or no more. The name is what Windows says of it, and not what
   *  is sent. When Windows does not say which there are, that one may still be there: it was only not done. */
  async setWsl(id: unknown, on: boolean): Promise<{ ok: boolean; id?: string; why?: 'gone' | 'full' }> {
    const hostIn = (hosts: Hosts): string | undefined => [...hosts].find(([, { to }]) => 'distro' in to && to.distro.id === id)?.[0]
    if (!on) {
      await this.load()
      const host = hostIn(this.kept.hosts)
      return { ok: host === undefined || (await this.remove(host)) }
    }
    const distros = await this.deps.wsls?.distros()
    if (distros === null) return { ok: false }
    const distro = distros?.find((one) => one.id === id)
    if (!distro) return { ok: false, why: 'gone' }
    let [own, full] = ['', false]
    const ok = await this.change(({ hosts }) => {
      own = hostIn(hosts) ?? newId()
      if (!hosts.has(own)) hosts.set(own, { to: { distro }, only: true, name: null })
      full = hosts.size > SSH_HOSTS_MAX
      return !full
    })
    return { ok, ...(ok ? { id: own } : full && { why: 'full' as const }) }
  }

  /** Connects to a host once, reads it and closes it. `known` asks Orca how much there is of the host
   *  it is for, which is null when it does not say; and it is null itself for one that Orca does not
   *  have. */
  async test(id: string | null, to: SshTo, known: (() => Promise<SshSize | null>) | null): Promise<SshTest> {
    const came = await this.attempt(id, to, known)
    const own = id ?? addedAs(to, this.kept.hosts)
    if (own !== null && isSame(this.kept.hosts.get(own)?.to, to)) {
      // Another computer in its place is not read until the person says that it is the same one.
      if (!came.ok) this.onTried(own, came.problem)
      else if (isSure(came.same)) this.onTried(own, null)
    }
    return came
  }

  private async attempt(id: string | null, to: SshTo, known: (() => Promise<SshSize | null>) | null): Promise<SshTest> {
    if (this.stopped) return { ok: false, problem: 'no-alias' }
    const test = testOf(id, to)
    this.answered.delete(test)
    const [oldest] = this.testing
    if (oldest && this.testing.size >= TESTS_MAX) {
      this.testing.delete(oldest)
      oldest.close()
    }
    const reader = this.deps.reader(to)
    this.testing.add(reader)
    try {
      const [lines, own] = await Promise.all([reader.read(false), known?.().catch(() => null) ?? null])
      const beacon = decodeBeacon(lines.at(-1)?.line)
      if (!beacon?.cores || beacon.memTotal <= 0) return { ok: false, problem: 'broken' }
      const found = { cores: beacon.cores, memory: beacon.memTotal }
      const same = !known ? null : own === null ? 'unknown' : isSameSize(found, own) ? 'yes' : 'no'
      const name = nameIn(beacon.hostname)
      const isWsl = isWslRelease(beacon.release)
      this.answered.set(test, { sure: isSure(same), name, isWsl })
      if (this.answered.size > ANSWERS_MAX) this.answered.delete(this.answered.keys().next().value!)
      return { ok: true, same, found, known: own, name, ...(isWsl && { wsl: true as const }) }
    } catch (error) {
      return { ok: false, problem: problemOf(error) }
    } finally {
      reader.close()
      this.testing.delete(reader)
    }
  }

  /** Connects to a host so from now on: only as it has just answered a test, and to the same computer
   *  unless the person says that it does not matter. `called` is the name they give it; without one, it keeps
   *  the one it has. `windows`: whether its Windows is read too, when it is a WSL; as it is when they do not say. */
  async save(id: string | null, to: SshTo, anyway: boolean, called = '', windows?: boolean): Promise<SshSaved> {
    const answered = this.answered.get(testOf(id, to))
    if (!answered || (!answered.sure && !anyway)) return 'untested'
    let [own, again, full] = ['', false, false]
    const done = await this.change(({ hosts, names }) => {
      // One that was added before is the same one.
      own = id ?? addedAs(to, hosts) ?? newId()
      const before = hosts.get(own)
      again = isSame(before?.to, to)
      const kept = { ...before, to, only: id === null || before?.only === true, name: answered.name }
      hosts.set(own, withWindows(kept, answered.isWsl && (windows ?? kept.windows !== undefined)))
      full = hosts.size > SSH_HOSTS_MAX
      return !full && (!givenName(called) || nameHost(names, own, called, this.among(hosts)))
    })
    // It is not read in another way, so nothing else says that it can be read now.
    if (done && again) this.onTried(own, null)
    if (done) return 'kept'
    return full ? 'full' : 'failed'
  }

  /** The person says that a host that was added without Orca having it is `to`, which Orca has now: it
   *  is read as that one, so that it is not there twice. How it is read and its name stay, unless that one had
   *  its own already. */
  join(from: string, to: string): Promise<boolean> {
    return this.change(({ hosts, names }) => {
      const added = hosts.get(from)
      if (!added?.only) return false
      hosts.delete(from)
      hosts.set(to, sound({ ...added, ...hosts.get(to), only: true }))
      const called = names.get(to) ?? names.get(from)
      names.delete(from)
      if (called !== undefined) names.set(to, called)
      return true
    }, () => this.onJoined(from, to))
  }

  /** Forgets how a host is read, and ends its connection. When Orca does not have it either, what it was called goes
   *  too. */
  remove(id: string): Promise<boolean> {
    return this.change(({ hosts, names }) => {
      if (!this.isThere(id)) names.delete(id)
      return hosts.delete(id)
    })
  }

  /** Reads the Windows of WSL `id` too from now on, or no more, and then forgets all there is of it. */
  setWindows(id: string, on: boolean): Promise<boolean> {
    return this.change(({ hosts }) => {
      const wsl = hosts.get(id)
      // That of a WSL of this Windows is this computer.
      if (!wsl || 'distro' in wsl.to) return false
      hosts.set(id, withWindows(wsl, on))
      return true
    })
  }

  /** Calls host `id`, of any kind, as the person says, or with an empty `name` by its own. False when it was not
   *  kept, there is no room for it or no such host, which is looked at when its turn comes: it may have been taken out
   *  in another window. */
  rename(id: string, name: string): Promise<boolean> {
    return this.change(({ hosts, names }) => {
      const isThere = this.among(hosts)
      return isThere(id) && nameHost(names, id, name, isThere)
    })
  }

  /** Whether a host is there, read over SSH, as `hosts` are, or not. */
  private among(hosts: Hosts): (id: string) => boolean {
    return (id) => hosts.has(id) || wslOf(id, hosts) !== undefined || this.isThere(id)
  }

  /** Ends every connection there is. */
  stop(): void {
    this.stopped = true
    for (const reader of [...this.testing, ...this.readers.values()]) reader.close()
    this.deps.wsls?.stop()
  }

  private next<T>(change: () => Promise<T>): Promise<T> {
    const done = this.turn.then(change)
    this.turn = done.catch(() => undefined)
    return done
  }

  /** Makes a change to the newest there is, when `edit` says that there is one to make. False when it
   *  was not kept. `onKept`: once it is, and before anything is read by it. */
  private change(edit: (kept: Pick<Copy, 'hosts' | 'names'>) => boolean, onKept?: () => void): Promise<boolean> {
    return this.next(async () => {
      await this.refresh()
      const next = { rev: this.kept.rev + 1, hosts: new Map(this.kept.hosts), names: new Map(this.kept.names) }
      if (!edit(next)) return false
      // The Windows of a WSL that is not read any more is no more, nor what it was called.
      const now = readOf(next.hosts)
      for (const { windows } of this.kept.hosts.values()) if (windows !== undefined && !now.has(windows)) next.names.delete(windows)
      return this.write(next, onKept)
    }).catch(() => false)
  }

  /** Takes the newest there is, here or in either copy, and mends a copy that does not have it. A
   *  store that could not be read this once is not taken for an empty one. */
  private async refresh(): Promise<void> {
    const read = await Promise.allSettled([this.store.storage.get(KEY), this.store.settings.get(COPY_KEY)])
    const [first, second] = read.map((one) => (one.status === 'fulfilled' ? copyIn(one.value) : null))
    const newest = [first, second, this.kept].reduce<Copy>((best, one) => (one && one.rev > best.rev ? one : best), NOTHING)
    if (newest.rev === 0) {
      if (read.some(({ status }) => status === 'rejected')) throw new Error('the store could not be read')
      // Nothing was ever chosen in the panel: what was in the file of before is, from now on.
      const hosts = hostsIn(this.before())
      if (hosts.size > 0) await this.write({ rev: 1, hosts, names: new Map() })
      return
    }
    if (first?.rev !== newest.rev || second?.rev !== newest.rev) await this.put(newest)
    this.take(newest)
  }

  private before(): unknown {
    try {
      return this.deps.before()
    } catch {
      this.log('ssh-hosts.json is not understood: choose the hosts in the panel')
      return null
    }
  }

  /** Keeps `next`, and reads its hosts and no other. What could not be kept is not read either: it would
   *  be lost with the next start. */
  private async write(next: Copy, onKept?: () => void): Promise<boolean> {
    if (!(await this.put(next))) return false
    if (onKept) this.apart(onKept)
    this.take(next)
    return true
  }

  /** One copy after the other, so that there is a whole one at every moment. */
  private async put({ rev, hosts, names }: Copy): Promise<boolean> {
    const value = { rev, hosts: Object.fromEntries([...hosts].map(([id, kept]) => [id, keptOf(kept)])), ...(names.size > 0 && { names: Object.fromEntries(names) }) }
    const done = await this.store.storage.set(KEY, value).then(() => true, () => false)
    const copied = await this.store.settings.set(COPY_KEY, value).then(() => true, () => false)
    if (!done) this.log('the hosts over SSH could not be written to the store')
    return done || copied
  }

  /** Has a reader for each host and closes those of the others. */
  private take(next: Copy): void {
    const before = this.kept
    this.kept = next
    if (this.stopped) return
    const [was, now] = [readOf(before.hosts), readOf(next.hosts)]
    const changed = [...new Set([...was.keys(), ...now.keys()])].filter((id) => !isSame(was.get(id)?.to, now.get(id)?.to) || was.get(id)?.wsl !== now.get(id)?.wsl)
    for (const id of changed) {
      const reader = this.readers.get(id)
      this.readers.delete(id)
      this.apart(() => reader?.close())
    }
    // A Windows is read with what reads its WSL, which goes before it.
    for (const [id, one] of now) {
      if (this.readers.has(id)) continue
      const reader = this.apart(() => this.readerOf(one))
      if (reader) this.readers.set(id, reader)
    }
    for (const id of changed) {
      if (!now.has(id)) this.apart(() => this.onGone(id))
      this.apart(() => this.onChange(id))
    }
    for (const id of new Set([...before.names.keys(), ...next.names.keys()])) if (before.names.get(id) !== next.names.get(id)) this.apart(() => this.onCalled(id))
  }

  /** What reads one, where it can be read: the Windows of a WSL that nothing reads cannot. */
  private readerOf({ to, wsl }: Read): RemoteReader | undefined {
    if (wsl === undefined) return 'distro' in to ? this.deps.wsls?.reader(to.distro.id) : this.deps.reader(to)
    const reader = this.readers.get(wsl)
    return reader && this.deps.windowsReader?.(reader)
  }

  /** Does one thing for one host. If it fails that host is left without it, and nothing else is: what has been kept is
   *  kept, and one that cannot be read, whatever there is of it in the store, must not stop the others nor any change. */
  private apart<T>(act: () => T): T | undefined {
    try {
      return act()
    } catch {
      this.log('one of the hosts that were chosen could not be read or changed')
      return undefined
    }
  }
}
