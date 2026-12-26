// Which hosts are read over SSH: the ones the person has chosen in the panel, and no other. That a
// host is paired with Orca is not a choice, nor is an alias that is like its name: one is only
// connected to once it is here, or when the person presses the button that tests it.
//
// Where the choice is kept: in the store Orca gives each plugin (`storage:own`). An update leaves it
// alone, only this computer has it, Orca writes it whole or not at all, and it goes when the plugin
// is uninstalled. The folder of the plugin, where `ssh-hosts.json` was, is another one with each
// version. But Orca takes a store it cannot understand for an empty one, and the next thing written
// takes its place. So there is a second copy in the plugin's settings, which are another file, under
// a name the manifest does not have, so that no settings page shows it. The newer of the two is the
// good one, and mends the other.
//
// An alias is private to this computer. It is given only to the panel, when it asks for it: never to
// the log, which any paired computer can read, nor in the error of anything.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { OrcaWorkerApi } from 'orca/worker'
import { decodeBeacon } from './beacon.ts'
import { COUNT_LIMITS, isEnvironmentId, isSshAlias } from './bounds.ts'
import type { SshProblem, SshSetup, SshSize, SshTest } from './model.ts'
import { record } from './parse.ts'
import { isSameSize, isSure } from './same-host.ts'
import { problemOf, type RemoteReader } from './ssh.ts'

/** `only`: it is there whether Orca has it or not. The person added it without Orca, and may have said
 *  since which of Orca's own it is (`join`): `isAdded` tells one from the other. */
export type Kept = { alias: string; only: boolean; /** What it called itself when it was chosen; null when that is not known. */ name: string | null }
type Hosts = Map<string, Kept>
type Copy = { rev: number; hosts: Hosts }

/** What became of a host that was to be kept. `untested`: it has not answered a test since this
 *  started, or not as the same computer. */
export type SshSaved = 'kept' | 'untested' | 'full' | 'failed'

export type SshStore = { storage: Pick<OrcaWorkerApi['storage'], 'get' | 'set'>; settings: Pick<OrcaWorkerApi['settings'], 'get' | 'set'> }

export type SshEvents = {
  /** Host `id` is read with another alias from now on, or not over SSH any more. */
  onChange?: (id: string) => void
  /** The alias that host `id` is read with has been tried by the person: it answers, and is the same
   *  computer as far as is known or the person says so, or else why it does not. */
  onTried?: (id: string, problem: SshProblem | null) => void
  /** Host `from` is `to` from now on (`join`): it is kept so, and neither has been read since. */
  onJoined?: (from: string, to: string) => void
  log?: (message: string) => void
}

export type SshDeps = {
  /** Makes what reads the host the person connects to as `alias`. */
  reader: (alias: string) => RemoteReader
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
  for (const [id, kept] of Object.entries(record(value))) {
    // As it was in ssh-hosts.json, or as it is kept now.
    const { alias, only, name } = typeof kept === 'string' ? { alias: kept, only: false, name: null } : record(kept)
    if (hosts.size < SSH_HOSTS_MAX && isEnvironmentId(id) && isSshAlias(alias)) hosts.set(id, { alias, only: only === true, name: nameIn(name) })
  }
  return hosts
}

/** What a host calls itself, when it is a name: it can answer anything. */
const nameIn = (name: unknown): string | null => (typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) ? name : null)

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

/** The host that was added before with an alias, if any. */
const addedAs = (alias: string, hosts: Hosts): string | null => [...hosts].find(([, kept]) => kept.only && kept.alias === alias)?.[0] ?? null

/** What a test was of: an alias, for one host. */
const testOf = (id: string | null, alias: string): string => `${id ?? ''} ${alias}`

export class SshHosts {
  /** What reads each chosen host. It is the same map for as long as this lives. */
  readonly readers = new Map<string, RemoteReader>()
  private readonly deps: SshDeps
  private readonly store: SshStore
  private readonly onChange: (id: string) => void
  private readonly onTried: (id: string, problem: SshProblem | null) => void
  private readonly onJoined: (from: string, to: string) => void
  private readonly log: (message: string) => void
  private kept: Copy = { rev: 0, hosts: new Map() }
  /** One change after another, each from what the last one left. */
  private turn: Promise<unknown> = Promise.resolve()
  /** The connections there are to test an alias, the oldest first. */
  private readonly testing = new Set<RemoteReader>()
  /** The aliases that answered their last test, by the host each was for (`testOf`). `sure`: it is as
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

  /** How host `id` was chosen; undefined when it was not. */
  keptAs(id: string): Kept | undefined {
    return this.kept.hosts.get(id)
  }

  /** Has the readers of what was chosen before, connecting to none. What cannot be read now is read
   *  when the panel asks. */
  load(): Promise<void> {
    return this.next(() => this.refresh()).catch(() => this.log('the hosts over SSH could not be read from the store'))
  }

  /** Everything the panel needs to choose. */
  async setup(): Promise<SshSetup> {
    const [aliases] = await Promise.all([this.deps.aliases().catch(() => []), this.load()])
    return { chosen: [...this.kept.hosts].map(([id, { alias }]) => ({ id, alias })), aliases }
  }

  /** Connects to `alias` once, reads it and closes it. `known` asks Orca how much there is of the host
   *  it is for, which is null when it does not say; and it is null itself for one that Orca does not
   *  have. */
  async test(id: string | null, alias: string, known: (() => Promise<SshSize | null>) | null): Promise<SshTest> {
    const came = await this.attempt(id, alias, known)
    const own = id ?? addedAs(alias, this.kept.hosts)
    if (own !== null && this.kept.hosts.get(own)?.alias === alias) {
      // Another computer in its place is not read until the person says that it is the same one.
      if (!came.ok) this.onTried(own, came.problem)
      else if (isSure(came.same)) this.onTried(own, null)
    }
    return came
  }

  private async attempt(id: string | null, alias: string, known: (() => Promise<SshSize | null>) | null): Promise<SshTest> {
    if (!isSshAlias(alias) || this.stopped) return { ok: false, problem: 'no-alias' }
    const test = testOf(id, alias)
    this.answered.delete(test)
    const [oldest] = this.testing
    if (oldest && this.testing.size >= TESTS_MAX) {
      this.testing.delete(oldest)
      oldest.close()
    }
    const reader = this.deps.reader(alias)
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

  /** Reads a host with an alias from now on: only one that has just answered a test, and that is the
   *  same computer unless the person says that it does not matter. */
  async save(id: string | null, alias: string, anyway: boolean): Promise<SshSaved> {
    const answered = this.answered.get(testOf(id, alias))
    if (!answered || (!answered.sure && !anyway)) return 'untested'
    let [own, again, full] = ['', false, false]
    const done = await this.change((hosts) => {
      // One that was added before is the same one.
      own = id ?? addedAs(alias, hosts) ?? `${ADDED}${randomBytes(6).toString('hex')}`
      again = hosts.get(own)?.alias === alias
      hosts.set(own, { alias, only: id === null || hosts.get(own)?.only === true, name: answered.name })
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
    const value = { rev, hosts: Object.fromEntries(hosts) }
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
      const alias = next.hosts.get(id)?.alias
      if (alias === before.get(id)?.alias) continue
      this.readers.get(id)?.close()
      this.readers.delete(id)
      if (alias !== undefined) this.readers.set(id, this.deps.reader(alias))
      this.onChange(id)
    }
  }
}
