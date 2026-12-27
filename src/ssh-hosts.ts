// Which hosts are read over SSH: the ones the person has chosen in the panel, and no other. That a
// host is paired with Orca is not a choice, nor is an alias that is like its name: one is only
// connected to once it is here, or when the person presses the button that tests it. How each one is
// connected to is an alias of the person's SSH configuration, or an address with its username, its port and
// where its key is (src/ssh-to.ts).
//
// Where the choice is kept: in the store Orca gives each plugin (`storage:own`). An update leaves it
// alone, only this computer has it, Orca writes it whole or not at all, and it goes when the plugin
// is uninstalled. The folder of the plugin, where `ssh-hosts.json` was, is another one with each
// version. But Orca takes a store it cannot understand for an empty one, and the next thing written
// takes its place. So there is a second copy in the plugin's settings, which are another file, under
// a name the manifest does not have, so that no settings page shows it. The newer of the two is the
// good one, and mends the other.
//
// How a host is connected to is private to this computer, where its key is above all. It is given only to the
// panel, when it asks for it, and to what reads the host: never to the log, which any paired computer can
// read, nor in the error of anything. The rest of the worker knows no more of a host than `Chosen`.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { decodeBeacon } from './beacon.ts'
import { clipText, COUNT_LIMITS, isEnvironmentId, oneLine, TEXT_LIMITS } from './bounds.ts'
import type { SshProblem, SshSetup, SshSize, SshTest, SshTo } from './model.ts'
import { record } from './parse.ts'
import { isSameSize, isSure } from './same-host.ts'
import { problemOf, sshToHere, type RemoteReader } from './ssh.ts'
import { calledOf, isSameTo, placeOf } from './ssh-to.ts'

/** `only`: it is there whether Orca has it or not. The person added it without Orca, and may have said
 *  since which of Orca's own it is (`join`): `isAdded` tells one from the other. `called`: the name that
 *  the person gave it. */
type Kept = { to: SshTo; only: boolean; /** What it called itself when it was chosen; null when that is not known. */ name: string | null; called?: string }
/** What the rest of the worker knows of a host that was chosen. `called`: that name or, with none, what it is
 *  connected to, which is as private as that is. */
export type Chosen = Pick<Kept, 'only' | 'name'> & { called: string }
type Hosts = Map<string, Kept>
type Copy = { rev: number; hosts: Hosts }

/** What became of a host that was to be kept. `untested`: it has not answered a test since this
 *  started, or not as the same computer. */
export type SshSaved = 'kept' | 'untested' | 'full' | 'failed'

export type SshStore = { storage: Pick<OrcaWorkerApi['storage'], 'get' | 'set'>; settings: Pick<OrcaWorkerApi['settings'], 'get' | 'set'> }

export type SshEvents = {
  /** Host `id` is connected to in another way from now on, or not over SSH any more. `isSame`: it is only
   *  called something else. */
  onChange?: (id: string, isSame: boolean) => void
  /** What host `id` is read with has been tried by the person: it answers, and is the same computer as far
   *  as is known or the person says so, or else why it does not. */
  onTried?: (id: string, problem: SshProblem | null) => void
  /** Host `from` is `to` from now on (`join`): it is kept so, and neither has been read since. */
  onJoined?: (from: string, to: string) => void
  log?: (message: string) => void
}

export type SshDeps = {
  /** Makes what reads the host the person connects to so. */
  reader: (to: SshTo) => RemoteReader
  /** The names in the person's SSH configuration. */
  aliases: () => Promise<string[]>
  /** What `ssh-hosts.json` has, from before the choice was made in the panel. */
  before: () => unknown
}

const KEY = 'sshHosts'
const COPY_KEY = 'sshHostsCopy'
/** Hosts there can be, as many as Orca's own that are read. */
export const SSH_HOSTS_MAX = COUNT_LIMITS.environments
/** Tests there can be at once, of as many windows; and the answers of theirs that are remembered. */
const TESTS_MAX = 4
const ANSWERS_MAX = 16
/** The hosts in what was kept, leaving out only what is not one. */
function hostsIn(value: unknown): Hosts {
  const hosts: Hosts = new Map()
  for (const [id, one] of Object.entries(record(value))) {
    // As it was in ssh-hosts.json, or as it is kept now (keptOf).
    const kept = typeof one === 'string' ? { alias: one } : record(one)
    const to = sshToHere(kept.to ?? kept)
    if (hosts.size < SSH_HOSTS_MAX && isEnvironmentId(id) && to) hosts.set(id, { to, only: kept.only === true, name: nameIn(kept.name), ...calledIn(kept.called) })
  }
  return hosts
}

/** How a host is kept. One with only an alias, as all were at first. One with a port or a key has them in
 *  another place, `to`: a FleetStats that does not know of it finds no alias and leaves the host out, where
 *  with one it would connect to the same address by another port. */
const keptOf = ({ to, ...rest }: Kept): Omit<Kept, 'to'> & (SshTo | { to: SshTo }) => (to.port === undefined && to.key === undefined ? { ...to, ...rest } : { to, ...rest })

/** What a host calls itself, when it is a name: it can answer anything. */
const nameIn = (name: unknown): string | null => (typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) ? name : null)

/** The name that a person gave to a host; nothing when there is none. */
function calledIn(value: unknown): { called?: string } {
  const called = clipText(typeof value === 'string' ? oneLine(value) : '', TEXT_LIMITS.label).trim()
  return called ? { called } : {}
}

function copyIn(value: unknown): Copy | null {
  const { rev, hosts } = record(value)
  return Number.isSafeInteger(rev) && (rev as number) > 0 && hosts && typeof hosts === 'object' ? { rev: rev as number, hosts: hostsIn(hosts) } : null
}

/** What is in the file of before, beside the manifest of the copy that was loaded from a folder. */
export function readBefore(file: string | URL = new URL('../ssh-hosts.json', import.meta.url)): unknown {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
}

/** What the id of a host begins with when the person added it without Orca having it. */
const ADDED = 'ssh-'
/** Whether a host is one of those, going by its id alone: Orca's own are UUIDs. */
export const isAdded = (id: string): boolean => id.startsWith(ADDED)

/** The host that was added before and is the same one, if any. */
const addedAs = (to: SshTo, hosts: Hosts): string | null => [...hosts].find(([, kept]) => kept.only && placeOf(kept.to) === placeOf(to))?.[0] ?? null

/** What a test was of: a way to connect, for one host. */
const testOf = (id: string | null, { alias, port, key }: SshTo): string => JSON.stringify([id, alias, port, key])

export class SshHosts {
  /** What reads each chosen host. It is the same map for as long as this lives. */
  readonly readers = new Map<string, RemoteReader>()
  private readonly deps: SshDeps
  private readonly store: SshStore
  private readonly onChange: (id: string, isSame: boolean) => void
  private readonly onTried: (id: string, problem: SshProblem | null) => void
  private readonly onJoined: (from: string, to: string) => void
  private readonly log: (message: string) => void
  private kept: Copy = { rev: 0, hosts: new Map() }
  /** One change after another, each from what the last one left. */
  private turn: Promise<unknown> = Promise.resolve()
  /** The connections there are to test a host, the oldest first. */
  private readonly testing = new Set<RemoteReader>()
  /** What answered its last test, by the host each was for (`testOf`). `sure`: it is as
   *  the one Orca has, as far as there is anything to compare. */
  private readonly answered = new Map<string, { sure: boolean; name: string | null }>()
  private stopped = false

  constructor(deps: SshDeps, store: SshStore, { onChange = () => undefined, onTried = () => undefined, onJoined = () => undefined, log = () => undefined }: SshEvents = {}) {
    this.deps = deps
    this.store = store
    this.onChange = onChange
    this.onTried = onTried
    this.onJoined = onJoined
    this.log = log
  }

  /** Host `id` as it was chosen; undefined when it was not. */
  keptAs(id: string): Chosen | undefined {
    const kept = this.kept.hosts.get(id)
    return kept && { only: kept.only, name: kept.name, called: calledOf(kept.to, kept.called) }
  }

  /** Has the readers of what was chosen before, connecting to none. What cannot be read now is read
   *  when the panel asks. */
  load(): Promise<void> {
    return this.next(() => this.refresh()).catch(() => this.log('the hosts over SSH could not be read from the store'))
  }

  /** Everything the panel needs to choose. */
  async setup(): Promise<SshSetup> {
    const [aliases] = await Promise.all([this.deps.aliases().catch(() => []), this.load()])
    return { chosen: [...this.kept.hosts].map(([id, { to, called }]) => ({ id, ...to, ...(called !== undefined && { called }) })), aliases }
  }

  /** Connects to a host once, reads it and closes it. `known` asks Orca how much there is of the host
   *  it is for, which is null when it does not say; and it is null itself for one that Orca does not
   *  have. */
  async test(id: string | null, to: SshTo, known: (() => Promise<SshSize | null>) | null): Promise<SshTest> {
    const came = await this.attempt(id, to, known)
    const own = id ?? addedAs(to, this.kept.hosts)
    if (own !== null && isSameTo(this.kept.hosts.get(own)?.to, to)) {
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
      this.answered.set(test, { sure: isSure(same), name })
      if (this.answered.size > ANSWERS_MAX) this.answered.delete(this.answered.keys().next().value!)
      return { ok: true, same, found, known: own, name }
    } catch (error) {
      return { ok: false, problem: problemOf(error) }
    } finally {
      reader.close()
      this.testing.delete(reader)
    }
  }

  /** Connects to a host so from now on: only as it has just answered a test, and to the same computer
   *  unless the person says that it does not matter. `called` is the name they give it, or '' for none;
   *  when nothing is said of it, it keeps the one it has. */
  async save(id: string | null, to: SshTo, anyway: boolean, called?: string): Promise<SshSaved> {
    const answered = this.answered.get(testOf(id, to))
    if (!answered || (!answered.sure && !anyway)) return 'untested'
    let [own, again, full] = ['', false, false]
    const done = await this.change((hosts) => {
      // One that was added before is the same one.
      own = id ?? addedAs(to, hosts) ?? `${ADDED}${randomBytes(6).toString('hex')}`
      const before = hosts.get(own)
      again = isSameTo(before?.to, to)
      hosts.set(own, { to, only: id === null || before?.only === true, name: answered.name, ...calledIn(called ?? before?.called) })
      full = hosts.size > SSH_HOSTS_MAX
      return !full
    })
    // It is not read in another way, so nothing else says that it can be read now.
    if (done && again) this.onTried(own, null)
    if (done) return 'kept'
    return full ? 'full' : 'failed'
  }

  /** The person says that a host that was added without Orca having it is `to`, which Orca has now: it
   *  is read as that one, so that it is not there twice. How it is read stays, unless that one had its
   *  own way already. */
  join(from: string, to: string): Promise<boolean> {
    return this.change((hosts) => {
      const added = hosts.get(from)
      if (!added?.only) return false
      hosts.delete(from)
      hosts.set(to, { ...(hosts.get(to) ?? added), only: true })
      return true
    }, () => this.onJoined(from, to))
  }

  /** Forgets how a host is read, and ends its connection. */
  remove(id: string): Promise<boolean> {
    return this.change((hosts) => hosts.delete(id))
  }

  /** Ends every connection there is. */
  stop(): void {
    this.stopped = true
    for (const reader of [...this.testing, ...this.readers.values()]) reader.close()
  }

  private next<T>(change: () => Promise<T>): Promise<T> {
    const done = this.turn.then(change)
    this.turn = done.catch(() => undefined)
    return done
  }

  /** Makes a change to the newest there is, when `edit` says that there is one to make. False when it
   *  was not kept. `onKept`: once it is, and before anything is read by it. */
  private change(edit: (hosts: Hosts) => boolean, onKept?: () => void): Promise<boolean> {
    return this.next(async () => {
      await this.refresh()
      const hosts = new Map(this.kept.hosts)
      return edit(hosts) && this.write(hosts, onKept)
    }).catch(() => false)
  }

  /** Takes the newest there is, here or in either copy, and mends a copy that does not have it. A
   *  store that could not be read this once is not taken for an empty one. */
  private async refresh(): Promise<void> {
    const read = await Promise.allSettled([this.store.storage.get(KEY), this.store.settings.get(COPY_KEY)])
    const [first, second] = read.map((one) => (one.status === 'fulfilled' ? copyIn(one.value) : null))
    const newest = [first, second, this.kept].reduce<Copy>((best, one) => (one && one.rev > best.rev ? one : best), { rev: 0, hosts: new Map() })
    if (newest.rev === 0) {
      if (read.some(({ status }) => status === 'rejected')) throw new Error('the store could not be read')
      // Nothing was ever chosen in the panel: what was in the file of before is, from now on.
      const hosts = hostsIn(this.before())
      if (hosts.size > 0) await this.write(hosts)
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

  /** Keeps `hosts`, and reads them and no other. What could not be kept is not read either: it would
   *  be lost with the next start. */
  private async write(hosts: Hosts, onKept?: () => void): Promise<boolean> {
    const next = { rev: this.kept.rev + 1, hosts }
    if (!(await this.put(next))) return false
    onKept?.()
    this.take(next)
    return true
  }

  /** One copy after the other, so that there is a whole one at every moment. */
  private async put({ rev, hosts }: Copy): Promise<boolean> {
    const value = { rev, hosts: Object.fromEntries([...hosts].map(([id, kept]) => [id, keptOf(kept)])) }
    const done = await this.store.storage.set(KEY, value).then(() => true, () => false)
    const copied = await this.store.settings.set(COPY_KEY, value).then(() => true, () => false)
    if (!done) this.log('the hosts over SSH could not be written to the store')
    return done || copied
  }

  /** Has a reader for each host and closes those of the others. */
  private take(next: Copy): void {
    const before = this.kept.hosts
    this.kept = next
    if (this.stopped) return
    for (const id of new Set([...before.keys(), ...next.hosts.keys()])) {
      const [was, now] = [before.get(id), next.hosts.get(id)]
      const isSame = isSameTo(was?.to, now?.to)
      if (isSame && was?.called === now?.called) continue
      if (!isSame) {
        this.readers.get(id)?.close()
        this.readers.delete(id)
        if (now) this.readers.set(id, this.deps.reader(now.to))
      }
      this.onChange(id, isSame)
    }
  }
}
