// Choosing the hosts read over SSH (src/ssh-hosts.ts) and what is done with the choice: where it is
// kept, that it is the same computer, what goes wrong and when it is tried again; and that nothing is
// connected to, nor any alias told, beyond that. The hosts and their names are invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { FleetSnapshot, FleetUpdate, LocalSample, SshProblem, SshSetup, SshSize, SshTest, SshTo } from '../src/model.ts'
import { encodeBeacon } from '../src/beacon.ts'
import { label } from '../src/host-label.ts'
import { startMonitor, type Monitor, type MonitorDeps } from '../src/monitor.ts'
import { FleetPoller, SSH_RETRY } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import { isSameSize } from '../src/same-host.ts'
import { PATIENCE, SshFailure, sshReader, type RemoteReader } from '../src/ssh.ts'
import { NAMES_MAX, SSH_HOSTS_MAX, SshHosts, type SshDeps, type SshSaved } from '../src/ssh-hosts.ts'
import { addressOf } from '../src/ssh-to.ts'
import { FakeSsh, LINUX, linuxHost } from './fake-hosts.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, fakeStore, FakeTime, flush, inStoppedTime, localSample, okResult, panelRequests, until } from './helpers.ts'

const GIB = 2 ** 30

/** A reading of a Linux host. */
const beacon = ({ t = 1_800_000_000_000, seq, size: { cores, memory }, free = 0.5, hostname = 'test-host' }: { t?: number; seq: number; size: SshSize; free?: number; hostname?: string }): string =>
  encodeBeacon(localSample({ t, hostname, platform: 'linux', cores, memory: { total: memory, free: memory * free }, cpu: { total: 40, perCore: Array.from({ length: cores }, () => 40) } }), { run: 'abcd12', seq, intervalMs: 5_000 })!
/** One of a paired host that runs the plugin, with as much memory. */
const beaconOf = (sample: Pick<LocalSample, 't' | 'hostname' | 'cores' | 'uptimeSec'>): string =>
  encodeBeacon(localSample({ ...sample, memory: { total: 32 * GIB, free: 16 * GIB } }), { run: 'feed34', seq: Math.floor(sample.t / 1_000) % 1e6, intervalMs: 5_000 })!
const SIZE: SshSize = { cores: 8, memory: 32 * GIB }

/** Hosts over SSH that answer with a beacon, or do not: `ends` says why. What was made, read and
 *  closed of each, by what it is connected to: its alias, or its address with the port. */
function fakeSsh({ aliases = ['build', 'db'], before = () => null, free = 0.5, now = () => 1_800_000_000_000 }: { aliases?: string[]; before?: () => unknown; free?: number; now?: () => number } = {}) {
  const made: string[] = []
  /** The same, with all that each reader was given. */
  const given: SshTo[] = []
  const read: string[] = []
  const closed: string[] = []
  /** What is wrong with each, or a promise of it for a reading that takes its time. */
  const ends = new Map<string, SshProblem | Promise<SshProblem | null>>()
  const sizes = new Map<string, SshSize>()
  /** What each calls itself. */
  const names = new Map<string, string>([['db', 'db-host']])
  let seq = 0
  const deps: SshDeps = {
    aliases: async () => aliases,
    before,
    reader: (to): RemoteReader => {
      const alias = addressOf(to)
      made.push(alias)
      given.push(to)
      return {
        read: async () => {
          read.push(alias)
          const problem = await ends.get(alias)
          if (problem) throw new SshFailure(problem, `secret words about ${alias}`)
          seq += 1
          return [{ line: beacon({ t: now(), seq, size: sizes.get(alias) ?? SIZE, free, hostname: names.get(alias) }) }]
        },
        adapters: async () => [],
        close: () => void closed.push(alias)
      }
    }
  }
  return { deps, made, given, read, closed, ends, sizes, names }
}

const same = async (): Promise<SshSize> => SIZE
/** Chooses an alias as the panel does: it is tried, and then kept. */
async function choose(hosts: SshHosts, id: string | null, alias: string, more: Partial<SshTo> = {}, called?: string): Promise<SshSaved> {
  await hosts.test(id, { alias, ...more }, same)
  return hosts.save(id, { alias, ...more }, false, called)
}
const chosenIn = async (hosts: SshHosts): Promise<Record<string, string>> => Object.fromEntries((await hosts.setup()).chosen.map(({ id, alias }) => [id, alias]))

describe('what was chosen is not lost', () => {
  test('when Orca starts again, or the plugin is another version', async () => {
    const { store } = fakeStore()
    assert.equal(await choose(new SshHosts(fakeSsh().deps, store), 'env-a', 'build'), 'kept')
    const ssh = fakeSsh()
    const hosts = new SshHosts(ssh.deps, store)
    await hosts.load()
    assert.deepEqual([[...hosts.readers.keys()], ssh.made, ssh.read], [['env-a'], ['build'], []], 'and it is connected to only when it is read')
  })

  test('when either of the two files is cut short, which Orca takes for an empty one, and it is mended', async () => {
    for (const lost of ['storage', 'settings'] as const) {
      const { files, store } = fakeStore()
      await choose(new SshHosts(fakeSsh().deps, store), 'env-a', 'build')
      files[lost] = {}
      const hosts = new SshHosts(fakeSsh().deps, store)
      assert.deepEqual(await chosenIn(hosts), { 'env-a': 'build' }, lost)
      assert.deepEqual(files.storage.sshHosts, files.settings.sshHostsCopy)
      // And the next one chosen does not take its place.
      await choose(hosts, 'env-b', 'db')
      assert.deepEqual(await chosenIn(new SshHosts(fakeSsh().deps, store)), { 'env-a': 'build', 'env-b': 'db' })
    }
  })

  test('when it cannot be read for a moment: nothing is written in its place', async () => {
    const { files, refuses, store } = fakeStore()
    await choose(new SshHosts(fakeSsh().deps, store), 'env-a', 'build')
    const kept = structuredClone(files)
    const hosts = new SshHosts(fakeSsh({ before: () => ({ 'env-z': 'old' }) }).deps, store)
    for (const what of ['reading', 'both'] as const) {
      refuses.storage = refuses.settings = what
      await hosts.load()
      assert.equal(await choose(hosts, 'env-b', 'db'), 'failed', 'it says that it was not kept')
      assert.equal(hosts.readers.size, 0, 'and does not read what the next start would not')
      assert.deepEqual(files, kept, what)
    }
    refuses.storage = refuses.settings = false
    assert.equal(await choose(hosts, 'env-b', 'db'), 'kept')
    assert.deepEqual(await chosenIn(hosts), { 'env-a': 'build', 'env-b': 'db' })
  })

  test('for something wrong in it: only that is left out', async () => {
    const hosts = { 'env-a': { alias: 'build' }, 'env-b': { alias: '-oProxyCommand=x' }, '--env': { alias: 'db' }, 'env-c': 7, 'env-d': null, 'ssh-1': { alias: 'pi', only: true } }
    const { store } = fakeStore({ sshHosts: { rev: 4, hosts } })
    assert.deepEqual(await chosenIn(new SshHosts(fakeSsh().deps, store)), { 'env-a': 'build', 'ssh-1': 'pi' })
    for (const odd of ['text', [], { rev: 'x', hosts }, { rev: 2 }]) assert.deepEqual(await chosenIn(new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: odd }).store)), {})
  })

  test('by whoever wrote ssh-hosts.json, who has nothing to do; and one that is removed does not come back from it', async () => {
    const { store } = fakeStore()
    const before = () => ({ 'env-a': 'build', 'env-b': 'db', 'env-c': 'a b' })
    const hosts = new SshHosts(fakeSsh({ before }).deps, store)
    await hosts.load()
    assert.deepEqual([...hosts.readers.keys()], ['env-a', 'env-b'])
    await hosts.remove('env-a')
    await hosts.remove('env-b')
    assert.deepEqual(await chosenIn(new SshHosts(fakeSsh({ before }).deps, store)), {})
    // One that is not understood does not stop the plugin.
    const none = new SshHosts(fakeSsh({ before: () => JSON.parse('{ "env-a": "bui') }).deps, fakeStore().store)
    await none.load()
    assert.equal(none.readers.size, 0)
  })
})

describe('one with a port or a key of its own', () => {
  const KEY = '~/.ssh/my key'
  const kept = (files: ReturnType<typeof fakeStore>['files']) => (files.storage.sshHosts as { hosts: Record<string, unknown> }).hosts

  test('is kept with them and read so, and the others are kept as they always were', async () => {
    const before = { 'env-a': { alias: 'build', only: false, name: 'test-host' }, 'ssh-1': { alias: 'pi@192.0.2.7', only: true, name: null } }
    const { files, store } = fakeStore({ sshHosts: { rev: 4, hosts: structuredClone(before) } })
    const hosts = new SshHosts(fakeSsh().deps, store)
    await hosts.load()
    assert.deepEqual([files.storage.sshHosts, files.settings.sshHostsCopy], [{ rev: 4, hosts: before }, { rev: 4, hosts: before }], 'reading them changes nothing')
    assert.equal(await choose(hosts, 'env-b', 'me@server', { port: 2222, key: KEY }), 'kept')
    assert.deepEqual(kept(files), { ...before, 'env-b': { to: { alias: 'me@server', port: 2222, key: KEY }, only: false, name: 'test-host' } })
    const next = fakeSsh()
    await new SshHosts(next.deps, store).load()
    assert.deepEqual(next.given, [{ alias: 'build' }, { alias: 'pi@192.0.2.7' }, { alias: 'me@server', port: 2222, key: KEY }])
  })

  test('is not there for a FleetStats of before, which reads the others and connects to nothing in its place', async () => {
    const { files, store } = fakeStore({ sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'build', only: false, name: null } } } })
    const hosts = new SshHosts(fakeSsh().deps, store)
    await choose(hosts, null, 'server', { port: 2222 })
    await choose(hosts, null, 'server', { key: KEY })
    await choose(hosts, null, '2001:db8::5')
    await choose(hosts, null, 'me@corp.example@server')
    await choose(hosts, null, 'pi', {}, 'Attic')
    // How 0.1.0 takes what is kept (hostsIn of its src/ssh-hosts.ts and isSshAlias of its src/bounds.ts).
    const isAlias = (alias: unknown): alias is string => typeof alias === 'string' && alias.length <= 128 && /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9][A-Za-z0-9._-]*$/.test(alias)
    const read = Object.values(kept(files)).map((one) => (one as { alias?: unknown }).alias).filter(isAlias)
    assert.deepEqual(read, ['build', 'pi'])
  })

  test('is another host when the port or the username is another, and the same one with another key', async () => {
    const hosts = new SshHosts(fakeSsh().deps, fakeStore().store)
    for (const [alias, more] of [['server', {}], ['server', { port: 2222 }], ['server', { port: 2223 }], ['me@server', { port: 2222 }]] as const) assert.equal(await choose(hosts, null, alias, more), 'kept')
    const { chosen } = await hosts.setup()
    assert.deepEqual(chosen.map(addressOf), ['server', 'server:2222', 'server:2223', 'me@server:2222'])
    assert.equal(await choose(hosts, null, 'server', { port: 2222, key: KEY }), 'kept')
    assert.deepEqual((await hosts.setup()).chosen, chosen.map((one, i) => (i === 1 ? { ...one, key: KEY } : one)))
  })

  test('is saved only as it was tested: with that port and that key', async () => {
    const hosts = new SshHosts(fakeSsh().deps, fakeStore().store)
    await hosts.test('env-a', { alias: 'build', port: 2222, key: KEY }, same)
    for (const other of [{ alias: 'build' }, { alias: 'build', port: 2222 }, { alias: 'build', key: KEY }, { alias: 'build', port: 2223, key: KEY }, { alias: 'build', port: 2222, key: '~/other' }]) assert.equal(await hosts.save('env-a', other, true), 'untested', JSON.stringify(other))
    assert.equal(await hosts.save('env-a', { alias: 'build', port: 2222, key: KEY }, false), 'kept')
  })

  test('is read in another way from when that is saved, and testing another says nothing of the one there is', async () => {
    const ssh = fakeSsh()
    const told: unknown[] = []
    const hosts = new SshHosts(ssh.deps, fakeStore().store, { onChange: (id) => told.push(id), onTried: (id, problem) => told.push([id, problem]) })
    await choose(hosts, 'env-a', 'build', { port: 2222 })
    told.length = 0
    await hosts.test('env-a', { alias: 'build', port: 2222, key: KEY }, same)
    assert.deepEqual(told, [])
    await hosts.save('env-a', { alias: 'build', port: 2222, key: KEY }, false)
    assert.deepEqual([told, ssh.given.at(-1), hosts.readers.size], [['env-a'], { alias: 'build', port: 2222, key: KEY }, 1])
    await choose(hosts, 'env-a', 'build', { port: 2222, key: KEY })
    assert.deepEqual(told.slice(1), [['env-a', null], ['env-a', null]], 'the same again is read at once')
  })

  test('is left out when anything of it is wrong: without that it would be another', async () => {
    const wrong = [{ alias: 'x', port: 0 }, { alias: 'x', port: '22' }, { alias: 'x', key: 'key' }, { alias: 'x', key: '${HOME}/key' }, { alias: '-x', port: 22 }, null, 'x', []]
    const hosts = { ok: { to: { alias: 'ok', port: 22 } }, ...Object.fromEntries(wrong.map((to, i) => [`env-${i}`, { to, alias: undefined }])) }
    assert.deepEqual((await new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: { rev: 1, hosts } }).store).setup()).chosen, [{ id: 'ok', alias: 'ok', port: 22 }])
  })
})

describe('the name that the person gives to a host', () => {
  /** Each one that is read over SSH, by what it is connected to, with its name if it has one. */
  const named = async (hosts: SshHosts): Promise<unknown[]> => (await hosts.setup()).chosen.map((one) => [addressOf(one), one.called])
  const kept = (files: ReturnType<typeof fakeStore>['files']) => files.storage.sshHosts as { rev: number; hosts: Record<string, unknown>; names: Record<string, string> }

  test('is given as it is added over SSH, and is the same that is changed afterwards', async () => {
    const { store } = fakeStore()
    const hosts = new SshHosts(fakeSsh().deps, store)
    await choose(hosts, null, 'me@server', { port: 2222, key: '~/.ssh/key' })
    await choose(hosts, null, 'nas', {}, '  My \u202eNAS\n ')
    // Two can have the same.
    await choose(hosts, null, 'other', {}, 'My NAS')
    assert.deepEqual(await named(hosts), [['me@server:2222', undefined], ['nas', 'My NAS'], ['other', 'My NAS']])
    const [first, second] = (await hosts.setup()).chosen
    assert.deepEqual([await hosts.rename(first!.id, 'Attic'), await hosts.rename(second!.id, '')], [true, true])
    // It is still there after Orca starts again.
    assert.deepEqual(await named(new SshHosts(fakeSsh().deps, store)), [['me@server:2222', 'Attic'], ['nas', undefined], ['other', 'My NAS']])
    // Added again it is the same one, and is called something else only if that is said.
    await choose(hosts, null, 'me@server', { port: 2222 })
    assert.equal(hosts.calledAs(first!.id), 'Attic')
    await choose(hosts, null, 'me@server', { port: 2222 }, 'Cellar')
    assert.deepEqual([hosts.calledAs(first!.id), (await hosts.setup()).chosen.length], ['Cellar', 3])
  })

  test('is of any host, read over SSH or not, and connects to nothing', async () => {
    const ssh = fakeSsh()
    const told: unknown[] = []
    const { files, store } = fakeStore()
    const hosts = new SshHosts(ssh.deps, store, { onChange: (id) => told.push(['read', id]), onCalled: (id) => told.push(['called', id]) })
    await choose(hosts, 'env-a', 'build')
    const reader = hosts.readers.get('env-a')
    told.length = ssh.made.length = ssh.read.length = ssh.closed.length = 0
    for (const id of ['local', 'env-a', 'env-b']) assert.equal(await hosts.rename(id, `Name of ${id}`), true)
    assert.deepEqual(told.splice(0), [['called', 'local'], ['called', 'env-a'], ['called', 'env-b']])
    assert.deepEqual([ssh.made, ssh.read, ssh.closed, hosts.readers.get('env-a') === reader, hosts.readers.size], [[], [], [], true, 1])
    assert.deepEqual(kept(files).names, { local: 'Name of local', 'env-a': 'Name of env-a', 'env-b': 'Name of env-b' })
    assert.deepEqual(files.settings.sshHostsCopy, files.storage.sshHosts, 'in both copies')
    // The same again is nothing new, and without it each has its own.
    await hosts.rename('local', 'Name of local')
    await hosts.rename('env-b', ' \u200b ')
    assert.deepEqual([told, hosts.calledAs('env-b'), hosts.calledAs('local')], [[['called', 'env-b']], undefined, 'Name of local'])
  })

  test('of the hosts that 0.1.0 kept there is none, and those that main kept beside each one are read', async () => {
    const hosts = { 'env-a': { alias: 'build', only: false, name: 'test-host' }, 'ssh-1': { alias: 'pi', only: true, name: null, called: 'Attic' }, 'ssh-2': { to: { alias: 'me@server', port: 2222 }, only: true, name: null, called: 'x'.repeat(500) } }
    const { files, store } = fakeStore({ sshHosts: { rev: 4, hosts: structuredClone(hosts) } })
    const now = new SshHosts(fakeSsh().deps, store)
    assert.deepEqual(await named(now), [['build', undefined], ['pi', 'Attic'], ['me@server:2222', 'x'.repeat(64)]])
    // From the next change on they are in their place, and one that is taken out does not come back.
    await now.rename('ssh-1', '')
    await now.rename('env-a', 'Builder')
    assert.deepEqual(kept(files).names, { 'ssh-2': 'x'.repeat(64), 'env-a': 'Builder' })
    assert.ok(!JSON.stringify(kept(files).hosts).includes('called'))
    assert.deepEqual(await named(new SshHosts(fakeSsh().deps, store)), [['build', 'Builder'], ['pi', undefined], ['me@server:2222', 'x'.repeat(64)]])
  })

  test('goes for something wrong in it, and nothing else does', async () => {
    const hosts = { 'env-a': { alias: 'build', only: false, name: null } }
    for (const names of ['text', null, [], { 'env-a': 7, '--env': 'x', 'env-b': '\u202e' }]) {
      const now = new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: { rev: 4, hosts, names } }).store)
      assert.deepEqual(await named(now), [['build', undefined]], JSON.stringify(names))
      assert.deepEqual([now.calledAs('--env'), now.calledAs('env-b')], [undefined, undefined])
    }
  })

  test('is not changed when Orca does not keep it, and that is said', async () => {
    const { refuses, store } = fakeStore()
    const told: unknown[] = []
    const hosts = new SshHosts(fakeSsh().deps, store, { onCalled: (id) => told.push(id) })
    assert.equal(await hosts.rename('local', 'Attic'), true)
    for (const what of ['writing', 'both'] as const) {
      refuses.storage = refuses.settings = what
      assert.deepEqual([await hosts.rename('local', 'Cellar'), hosts.calledAs('local')], [false, 'Attic'], what)
    }
    assert.deepEqual(told, ['local'])
  })

  test('goes to the host that it is said to be, unless that one has its own', async () => {
    for (const [own, now] of [[undefined, 'Attic'], ['Cellar', 'Cellar']] as const) {
      const { files, store } = fakeStore({ sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'pi', only: true } }, names: { 'ssh-1': 'Attic', ...(own && { 'env-a': own }) } } })
      const hosts = new SshHosts(fakeSsh().deps, store)
      assert.equal(await hosts.join('ssh-1', 'env-a'), true)
      assert.deepEqual(kept(files).names, { 'env-a': now })
    }
  })

  describe('is one of so many', () => {
    // The oldest is of this computer, and the next of one that is only read over SSH.
    const ids = ['local', 'ssh-1', ...Array.from({ length: NAMES_MAX - 2 }, (_, i) => `env-${i}`)]
    const full = (isThere?: (id: string) => boolean) => {
      const { files, store } = fakeStore({ sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'pi', only: true } }, names: Object.fromEntries(ids.map((id) => [id, `Name of ${id}`])) } })
      return { files, hosts: new SshHosts(fakeSsh().deps, store, { isThere }) }
    }
    /** Those that are not called anything any more. */
    const gone = (hosts: SshHosts): string[] => ids.filter((id) => hosts.calledAs(id) === undefined)

    test('and the oldest of a host that is not there makes room, never that of one that is', async () => {
      // Orca does not have the one that is read over SSH either.
      const { files, hosts } = full((id) => !['ssh-1', 'env-1', 'env-2', 'env-3'].includes(id))
      assert.equal(await hosts.rename('env-0', 'Again'), true)
      assert.deepEqual(gone(hosts), [], 'another name for the same one takes no room')
      assert.equal(await hosts.rename('new-1', 'Attic'), true)
      assert.deepEqual([gone(hosts), hosts.calledAs('new-1'), Object.keys(kept(files).names).length], [['env-1'], 'Attic', NAMES_MAX])
      // One that is added over SSH with its name, too.
      assert.equal(await choose(hosts, null, 'build', {}, 'Cellar'), 'kept')
      assert.deepEqual([gone(hosts), (await named(hosts)).at(-1), Object.keys(kept(files).names).length], [['env-1', 'env-2'], ['build', 'Cellar'], NAMES_MAX])
      assert.ok(NAMES_MAX > 2 * SSH_HOSTS_MAX + 1, 'more than there can be hosts')
    })

    test('and with all of them there one more is not kept, which is said, and the others can still be changed', async () => {
      const { files, hosts } = full()
      await hosts.load()
      const before = structuredClone(kept(files))
      assert.equal(await hosts.rename('new-1', 'Attic'), false)
      assert.equal(await choose(hosts, null, 'build', {}, 'Cellar'), 'failed')
      assert.deepEqual([gone(hosts), hosts.calledAs('new-1'), hosts.readers.size, kept(files)], [[], undefined, 1, before])
      // Without a name it takes no room.
      assert.equal(await hosts.save(null, { alias: 'build' }, false), 'kept')
      assert.deepEqual([await hosts.rename('local', 'Again'), await hosts.rename('env-0', '')], [true, true])
      assert.equal(await hosts.rename('new-1', 'Attic'), true)
      assert.deepEqual([gone(hosts), hosts.calledAs('local'), hosts.calledAs('new-1')], [['env-0'], 'Again', 'Attic'])
    })

    test('and none goes for being read, however many there are', async () => {
      const names = Object.fromEntries(Array.from({ length: NAMES_MAX + 5 }, (_, i) => [`env-${i}`, 'x']))
      const hosts = new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: { rev: 1, hosts: {}, names } }).store, { isThere: (id) => id !== 'env-2' })
      assert.deepEqual([await hosts.rename('env-0', ''), await hosts.rename('env-1', 'y'), await hosts.rename('new-1', 'y')], [true, true, true])
      assert.deepEqual(Object.keys(names).filter((id) => hosts.calledAs(id) === undefined), ['env-0', 'env-2'])
    })
  })

  test('goes with a host that is taken out, and stays with one that is only read in another way', async () => {
    const { files, store } = fakeStore({ sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'pi', only: true }, 'env-a': { alias: 'build' } }, names: { 'ssh-1': 'Attic', 'env-a': 'Builder' } } })
    const hosts = new SshHosts(fakeSsh().deps, store, { isThere: (id) => id === 'env-a' })
    assert.deepEqual([await hosts.remove('ssh-1'), await hosts.remove('env-a')], [true, true])
    assert.deepEqual([kept(files).hosts, kept(files).names], [{}, { 'env-a': 'Builder' }])
  })
})

describe('an alias is kept only once it has answered', () => {
  test('and is the same computer, or the person says so', async () => {
    const cases: [SshSize | null, Extract<SshTest, { ok: true }>['same']][] = [
      [{ cores: 8, memory: 32.1 * GIB }, 'yes'],
      [{ cores: 4, memory: 32 * GIB }, 'no'],
      [{ cores: 8, memory: 64 * GIB }, 'no'],
      [null, 'unknown']
    ]
    for (const [known, says] of cases) {
      const hosts = new SshHosts(fakeSsh().deps, fakeStore().store)
      assert.deepEqual(await hosts.test('env-a', { alias: 'build' }, async () => known), { ok: true, same: says, found: { cores: 8, memory: 32 * GIB }, known, name: 'test-host' })
      assert.equal(await hosts.save('env-a', { alias: 'build' }, false), says === 'yes' ? 'kept' : 'untested', `${says}, on its own`)
      if (says !== 'yes') assert.equal(await hosts.save('env-a', { alias: 'build' }, true), 'kept', `${says}, and the person is sure`)
    }
    assert.equal(isSameSize({ cores: 8, memory: 100 }, { cores: 8, memory: 99 }), true)
  })

  test('also when Orca fails as it is asked', async () => {
    const hosts = new SshHosts(fakeSsh().deps, fakeStore().store)
    const came = await hosts.test('env-a', { alias: 'build' }, () => Promise.reject(new Error('gone')))
    assert.ok(came.ok && came.same === 'unknown')
  })

  test('not another one, nor for another host, nor one that failed', async () => {
    const ssh = fakeSsh()
    ssh.ends.set('db', 'denied')
    const hosts = new SshHosts(ssh.deps, fakeStore().store)
    assert.equal(await hosts.save('env-a', { alias: 'build' }, true), 'untested')
    await hosts.test('env-a', { alias: 'build' }, same)
    assert.deepEqual([await hosts.save('env-a', { alias: 'pi' }, true), await hosts.save('env-b', { alias: 'build' }, true), await hosts.save(null, { alias: 'build' }, true)], ['untested', 'untested', 'untested'])
    assert.deepEqual(await hosts.test('env-a', { alias: 'db' }, same), { ok: false, problem: 'denied' })
    assert.equal(await hosts.save('env-a', { alias: 'db' }, true), 'untested')
    ssh.ends.set('build', 'denied')
    await hosts.test('env-a', { alias: 'build' }, same)
    assert.equal(await hosts.save('env-a', { alias: 'build' }, true), 'untested', 'the last try of each is the one that counts')
  })

  test('and trying one leaves no connection, and those of two windows do not get in the way of each other', async () => {
    const ssh = fakeSsh()
    const hosts = new SshHosts(ssh.deps, fakeStore().store)
    const came = await Promise.all([hosts.test('env-a', { alias: 'build' }, same), hosts.test('env-b', { alias: 'db' }, same)])
    assert.deepEqual(came.map(({ ok }) => ok), [true, true])
    assert.deepEqual([ssh.read, ssh.closed, hosts.readers.size], [['build', 'db'], ['build', 'db'], 0])
    assert.deepEqual([await hosts.save('env-a', { alias: 'build' }, false), await hosts.save('env-b', { alias: 'db' }, false)], ['kept', 'kept'])
    // Nor one that begins once the other has ended.
    for (const [id, alias] of [['env-c', 'build'], ['env-d', 'db']] as const) await hosts.test(id, { alias }, same)
    assert.deepEqual([await hosts.save('env-c', { alias: 'build' }, false), await hosts.save('env-d', { alias: 'db' }, false)], ['kept', 'kept'])
  })

  test('with a few connections at most, however many are asked for: the oldest gives way', async () => {
    const running = new Set<string>()
    let most = 0
    const hosts = new SshHosts({ aliases: async () => [], before: () => null, reader: ({ alias }) => {
      let end: (error: Error) => void
      return { read: () => new Promise((_, reject) => { running.add(alias); most = Math.max(most, running.size); end = reject }), adapters: async () => [], close: () => { running.delete(alias); end(new Error('closed')) } }
    } }, fakeStore().store)
    const tries = Array.from({ length: 10 }, (_, i) => hosts.test(null, { alias: `box${i}` }, null))
    await flush()
    assert.ok(most > 1 && most <= 4, `${most} at once`)
    hosts.stop()
    await Promise.all(tries)
    assert.equal(running.size, 0)
  })

  test('up to as many hosts as there can be, and the same one is added once', async () => {
    const many = Object.fromEntries(Array.from({ length: SSH_HOSTS_MAX - 1 }, (_, i) => [`env-${i}`, { alias: `box${i}` }]))
    const hosts = new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: { rev: 1, hosts: many } }).store)
    assert.equal(await choose(hosts, null, 'build'), 'kept')
    assert.equal(await choose(hosts, null, 'build'), 'kept')
    assert.equal(hosts.readers.size, SSH_HOSTS_MAX)
    assert.equal(await choose(hosts, null, 'db'), 'full')
    assert.equal(await choose(hosts, 'env-0', 'db'), 'kept', 'another alias for one of them is not one more')
  })
})

describe('a host that Orca did not have, and has now', () => {
  /** The worker reading `box` over SSH, added by hand, with these hosts paired in Orca since. */
  async function since(paired: { name: string; hostname?: string; cores?: number; bootedMinutesAgo?: number; /** Its Orca has no plugins. */ none?: true }) {
    const time = new FakeTime()
    const ssh = fakeSsh({ now: time.now })
    let there = false
    const plugin = envelope({ plugins: [{ pluginKey: 'local.fleetstats', status: 'running', isDev: true }] })
    const respond = (args: string[]) => {
      if (args[0] === 'environment') return okResult(envelope({ environments: there ? [{ id: 'env-a', name: paired.name }] : [] }))
      if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), cores: paired.cores ?? 8 }))
      if (args[1] === 'logs') {
        const line = beaconOf({ t: time.now(), hostname: paired.hostname!, cores: paired.cores ?? 8, uptimeSec: (paired.bootedMinutesAgo ?? 60) * 60 })
        return okResult(envelope({ lines: [{ ts: time.now(), level: 'log', line }] }))
      }
      if (args[1] === 'list' && args.includes('--environment') && paired.none) return errorResult('runtime_error', 'Plugin service is not available on this runtime')
      return okResult(args.includes('--environment') && paired.hostname ? plugin : envelope({ plugins: [] }))
    }
    const w = await worker(ssh, { time, storage: { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'box', only: true } } } }, respond })
    await w.ask('fleet.snapshot')
    await w.settle(10_000)
    const names = (): string[] => w.monitor().poller.entries().filter(({ state }) => state.kind === 'remote').map(({ state }) => state.name)
    assert.deepEqual(names(), ['box'])
    const pair = async (now: boolean): Promise<void> => {
      there = now
      for (let i = 0; i < 12; i += 1) {
        await w.ask('fleet.heartbeat')
        await w.settle(10_000)
      }
    }
    await pair(true)
    return { ...w, ssh, names, pair }
  }

  test('is not taken for it, however alike: the person is asked, and then it is there once', async () => {
    for (const paired of [{ name: 'Anything', hostname: 'TEST-host' }, { name: 'Test Host' }, { name: 'Test Host', none: true as const }]) {
      const { names, ask, pair, mounted, monitor } = await since(paired)
      assert.deepEqual(names().sort(), [paired.name, 'box'].sort(), 'nothing is joined by itself')
      assert.equal(monitor().poller.stateOf('ssh-1')!.ssh?.like, 'env-a')
      assert.deepEqual(await ask('fleet.joinSsh', { id: 'env-a' }), { ok: false }, 'only the one that was added')
      assert.deepEqual(await ask('fleet.joinSsh', { id: 'ssh-1' }), { ok: true, id: 'env-a' })
      assert.deepEqual(names(), [paired.name])
      assert.deepEqual((await ask<SshSetup>('fleet.ssh')).chosen, [{ id: 'env-a', alias: 'box' }], 'and is read as it was')
      assert.equal(monitor().poller.stateOf('env-a')!.ssh?.only, undefined)
      // It was added without Orca, and is still there without it.
      await pair(false)
      assert.deepEqual(names(), ['box'])
      await mounted.deactivate()
    }
  })

  test('and both are there when it is another, or that cannot be known', async () => {
    const others = [{ name: 'Build Box' }, { name: 'test-host', cores: 4 }, { name: 'Twin', hostname: 'test-host', cores: 4 }, { name: 'Twin', hostname: 'test-host', bootedMinutesAgo: 600 }, { name: 'test-host', hostname: 'another' }]
    for (const paired of others) {
      const { names, ask, mounted, monitor } = await since(paired)
      assert.deepEqual(names().sort(), [paired.name, 'box'].sort(), JSON.stringify(paired))
      assert.equal(monitor().poller.stateOf('ssh-1')!.ssh?.like, undefined, JSON.stringify(paired))
      assert.deepEqual(await ask('fleet.joinSsh', { id: 'ssh-1' }), { ok: false })
      await mounted.deactivate()
    }
  })
})

test('a host that calls itself something else than when it was chosen is still read, and that is said', async () => {
  const ssh = fakeSsh()
  const { ask, settle, monitor, mounted } = await worker(ssh)
  await ask('fleet.testSsh', { id: 'env-a', alias: 'build' })
  await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' })
  await settle(5_000)
  assert.equal(monitor().poller.stateOf('env-a')!.ssh!.was, undefined)
  // The same name with another domain is the same: a Mac changes that with each network.
  ssh.names.set('build', 'Test-Host.lan')
  await settle(10_000)
  assert.equal(monitor().poller.stateOf('env-a')!.ssh!.was, undefined)
  ssh.names.set('build', 'web-2')
  await settle(10_000)
  assert.deepEqual([monitor().poller.stateOf('env-a')!.ssh!.was, monitor().poller.stateOf('env-a')!.online, monitor().poller.stateOf('env-a')!.host.hostname], ['test-host', true, 'web-2'])
  // Trying it and saving it again is to say that it is right.
  await ask('fleet.testSsh', { id: 'env-a', alias: 'build' })
  assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: true })
  assert.equal(monitor().poller.stateOf('env-a')!.ssh!.was, undefined, 'there and then')
  await settle(5_000)
  assert.deepEqual([monitor().poller.stateOf('env-a')!.ssh!.was, monitor().poller.stateOf('env-a')!.online], [undefined, true])
  await mounted.deactivate()
})

describe('a host that is called something else', () => {
  /** This computer, one that is paired, which answers or not, and one that Orca does not have. */
  const STORAGE = { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true } } } }
  const NAMES = { local: 'My desk', 'env-a': 'Zz builder', 'ssh-1': 'Aa attic' }

  test('is so everywhere at once, on or off, with nothing read nor connected to, and nothing else of it changes', async () => {
    for (const reachable of [true, false]) {
      const ssh = fakeSsh()
      if (!reachable) ssh.ends.set('db', 'no-answer')
      const { ask, settle, monitor, mounted, host, cli } = await worker(ssh, { storage: structuredClone(STORAGE), reachable })
      await ask('fleet.snapshot')
      await settle(20_000)
      const states = async () => (await ask<FleetSnapshot>('fleet.snapshot')).machines
      const known = () => monitor().poller.entries().map(({ state: { id, name, online, status, beacon } }) => [id, name, online, status, beacon.seq])
      const before = known()
      assert.deepEqual(before.map(([id, name, online]) => [id, name, online]), [['local', 'desk', true], ['env-a', 'Build Box', reachable], ['ssh-1', 'db', reachable]])
      const asked = () => [ssh.made.length, ssh.read.length, ssh.closed.length, cli.calls.length]
      const done = asked()
      for (const [id, name] of Object.entries(NAMES)) assert.deepEqual(await ask('fleet.rename', { id, name: ` ${name}\u202e` }), { ok: true })
      // Without any time going by.
      assert.deepEqual([known(), asked()], [before, done], 'they are in the same order, as they were, and known by the same name in Orca')
      const { tooltip } = (host.callsOf('statusBar.update') as { tooltip: string }[]).at(-1)!
      for (const name of Object.values(NAMES)) assert.ok(tooltip.includes(name), tooltip)
      assert.deepEqual((await states()).map(label), Object.values(NAMES))
      assert.ok(!JSON.stringify(monitor().poller.entries()).includes(NAMES.local), 'nor does it know who makes the alerts')
      assert.equal((await ask<SshSetup>('fleet.ssh')).chosen[0]!.called, 'Aa attic', 'which is the one there is over SSH too')
      // Orca is asked again which hosts it has, and that changes nothing; and without a name each has its own again.
      await settle(60_000)
      assert.deepEqual((await states()).map(label), Object.values(NAMES))
      for (const id of Object.keys(NAMES)) assert.deepEqual(await ask('fleet.rename', { id, name: ' ' }), { ok: true })
      assert.deepEqual((await states()).map(label), ['desk', 'Build Box', 'db'])
      await mounted.deactivate()
    }
  })

  test('is said to every panel that is open as soon as it is kept, with no reading in between', async () => {
    const { ask, settle, mounted, host, cli } = await worker(fakeSsh(), { storage: structuredClone(STORAGE) })
    await ask('fleet.snapshot')
    // The first readings have been told, and there is nothing else to tell.
    await settle(9_000)
    // Only one of the two copies can be written: the other is in the settings, and changing those is told by itself.
    host.respond('settings.set', () => { throw new Error('busy') })
    const [before, asked] = [mounted.posts.length, cli.calls.length]
    assert.deepEqual(await ask('fleet.rename', { id: 'env-a', name: 'Attic' }), { ok: true })
    await settle()
    const said = mounted.posts.slice(before).map(({ payload }) => (payload as FleetUpdate).machines.map(({ called }) => called))
    assert.deepEqual([said, cli.calls.length], [[[undefined, 'Attic', undefined]], asked])
    await mounted.deactivate()
  })

  test('is taken out of one window as it is renamed in another, and leaves no name behind', async () => {
    for (const first of ['fleet.removeSsh', 'fleet.rename']) {
      const { ask, settle, mounted, host } = await worker(fakeSsh(), { storage: structuredClone(STORAGE) })
      await settle(1_000)
      const [renaming, removing] = [{ id: 'ssh-1', name: 'Attic' }, { id: 'ssh-1' }]
      const both = first === 'fleet.rename' ? [ask('fleet.rename', renaming), ask('fleet.removeSsh', removing)] : [ask('fleet.removeSsh', removing), ask('fleet.rename', renaming)]
      assert.deepEqual(await Promise.all(both), [{ ok: true }, { ok: first === 'fleet.rename' }], first)
      assert.ok(!JSON.stringify(host.data()).includes('Attic'), first)
      await mounted.deactivate()
    }
  })

  test('is so to nobody but the panel and the status bar: not in the log, a beacon, an alert, nor to Orca', async () => {
    const time = new FakeTime()
    // The memory of all of them is nearly full, so there are alerts of each, and the paired one stops answering then.
    const ssh = fakeSsh({ free: 0.01, now: time.now })
    let gone = false
    const { ask, settle, mounted, host, cli } = await worker(ssh, { time, own: () => localSample({ t: time.now(), memory: { total: 16 * GIB, free: 0.1 * GIB } }), storage: { sshHosts: { ...STORAGE.sshHosts, names: NAMES } }, respond: (args) => {
      if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
      if (args[0] !== 'diagnostics') return okResult(envelope({}))
      return gone && args.includes('--environment') ? errorResult('unreachable', 'no answer') : okResult(diagnosticsFor({ collectedAt: time.now(), cores: 8, memoryPercent: 97 }))
    } })
    await ask('fleet.snapshot')
    await settle(60_000)
    gone = true
    await settle(30 * 60_000, 5_000)
    const NAME = /my desk|builder|attic/i
    const shown = host.callsOf('notifications.show') as { title: string }[]
    for (const own of [/^desk/, /^Build Box: /, /^Build Box .*(?:stopped|answer)/, /^db-host/]) assert.ok(shown.some(({ title }) => own.test(title)), `${own}: ${shown.map(({ title }) => title).join('\n')}`)
    assert.ok(mounted.logs.some((line) => line.includes('FLEETMON1')) && mounted.logs.some((line) => line.includes('alert "Build Box')))
    assert.equal(NAME.exec(JSON.stringify([mounted.logs, shown, cli.calls]))?.[0], undefined)
    // Who they are shown to has them.
    assert.match(JSON.stringify(host.callsOf('statusBar.update')), NAME)
    assert.match(JSON.stringify(await ask('fleet.snapshot')), NAME)
    await mounted.deactivate()
  })

  test('has to be one there is, and what is not kept is said', async () => {
    const { ask, mounted, host } = await worker(fakeSsh(), { storage: structuredClone(STORAGE) })
    for (const input of [undefined, {}, { id: 'local' }, { id: 'local', name: 7 }, { name: 'Attic' }]) await assert.rejects(ask('fleet.rename', input))
    for (const id of ['nobody', '__proto__', 'env-z']) assert.deepEqual(await ask('fleet.rename', { id, name: 'Attic' }), { ok: false }, id)
    assert.ok(!JSON.stringify(host.data()).includes('Attic'))
    for (const method of ['storage.set', 'settings.set']) host.respond(method, () => { throw new Error('busy') })
    assert.deepEqual(await ask('fleet.rename', { id: 'local', name: 'Attic' }), { ok: false })
    assert.equal(label((await ask<FleetSnapshot>('fleet.snapshot')).machines[0]!), 'desk')
    await mounted.deactivate()
  })

  test('keeps its name however many there are, this computer and one that Orca has or may have', async () => {
    const more = Object.fromEntries(Array.from({ length: NAMES_MAX - 2 }, (_, i) => [`env-old-${i}`, `Name ${i}`]))
    for (const hold of [false, true]) {
      const { ask, settle, mounted, host } = await worker(fakeSsh(), { hold, storage: { sshHosts: { ...STORAGE.sshHosts, names: { local: 'My desk', 'env-a': 'Builder', ...more } } } })
      await settle(1_000)
      const names = () => Object.keys((host.data().storage.sshHosts as { names: object }).names)
      const before = names()
      // Until Orca says which it has, any of them may be there.
      assert.deepEqual(await ask('fleet.rename', { id: 'ssh-1', name: 'Attic' }), { ok: !hold })
      assert.deepEqual(names(), hold ? before : [...before.filter((id) => id !== 'env-old-0'), 'ssh-1'])
      // The same goes for one that is added with its name.
      await ask('fleet.testSsh', { id: null, alias: 'build' })
      assert.deepEqual(await ask('fleet.saveSsh', { id: null, alias: 'build', called: 'Cellar' }), { ok: !hold })
      assert.deepEqual(names().slice(0, 3), hold ? before.slice(0, 3) : ['local', 'env-a', 'env-old-2'])
      await mounted.deactivate()
    }
  })

  test('loses its name as it is taken out, unless Orca has it; and one that Orca does not have any more can still be called something', async () => {
    const hosts = { 'env-a': { alias: 'build' }, 'ssh-1': { alias: 'db', only: true }, 'env-gone': { alias: 'nas' } }
    const { ask, settle, mounted, host } = await worker(fakeSsh(), { storage: { sshHosts: { rev: 1, hosts, names: NAMES } } })
    await settle(1_000)
    assert.deepEqual(await ask('fleet.rename', { id: 'env-gone', name: 'Old NAS' }), { ok: true })
    assert.equal((await ask<SshSetup>('fleet.ssh')).chosen.find(({ id }) => id === 'env-gone')!.called, 'Old NAS')
    for (const id of Object.keys(hosts)) assert.deepEqual(await ask('fleet.removeSsh', { id }), { ok: true })
    assert.deepEqual((host.data().storage.sshHosts as { names: unknown }).names, { local: NAMES.local, 'env-a': NAMES['env-a'] })
    await mounted.deactivate()
  })
})

test('a name that is not one is not told', async () => {
  const ssh = fakeSsh()
  for (const name of ['', 'call 555-0100 now', '<b>x</b>', 'x'.repeat(200), 'a\u202eb']) {
    ssh.names.set('build', name)
    const came = await new SshHosts(ssh.deps, fakeStore().store).test(null, { alias: 'build' }, null)
    assert.equal(came.ok && came.name, null, name)
  }
})

test('a host that is removed has its connection closed, and the others keep theirs', async () => {
  const ssh = fakeSsh()
  const changed: string[] = []
  const hosts = new SshHosts(ssh.deps, fakeStore().store, { onChange: (id) => changed.push(id) })
  await choose(hosts, 'env-a', 'build')
  await choose(hosts, 'env-b', 'db')
  ssh.closed.length = 0
  assert.equal(await hosts.remove('env-a'), true)
  assert.deepEqual([ssh.closed, [...hosts.readers.keys()], changed], [['build'], ['env-b'], ['env-a', 'env-b', 'env-a']])
  assert.equal(await hosts.remove('env-a'), false)
  hosts.stop()
  assert.deepEqual(ssh.closed, ['build', 'db'])
})

describe('one that cannot be read', () => {
  /** A poller with a paired host over SSH, and one that Orca does not have, which both `end` so. */
  function polled(end: { problem: SshProblem | null }, ids = ['env-a', 'ssh-1']) {
    const time = new FakeTime()
    const tries: Record<string, number[]> = { 'env-a': [], 'ssh-1': [] }
    const reader = (id: string): RemoteReader => ({
      read: async () => {
        tries[id]!.push(time.now())
        if (end.problem) throw new SshFailure(end.problem, 'x')
        return [{ line: beacon({ t: time.now(), seq: tries[id]!.length, size: SIZE }) }]
      },
      adapters: async () => [],
      close: () => undefined
    })
    const cli = new FakeCli(time, (args) => {
      if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
      return args[0] === 'diagnostics' ? okResult(diagnosticsFor({ collectedAt: time.now() })) : okResult(envelope({}))
    })
    const logs: string[] = []
    const ssh = new Map(ids.map((id) => [id, reader(id)]))
    const poller = new FleetPoller({ ssh, kept: (id) => (ssh.has(id) ? { by: 'ssh', address: 'pi', only: id === 'ssh-1', name: null } : undefined), run: cli.run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'desk', pluginIds: ['fleetstats'], log: (line) => logs.push(line) }, readSettings({}))
    /** Lets time go by with a panel that is closed and opened again now and then. */
    const pass = async (ms: number, step = 5_000): Promise<void> => {
      for (let gone = 0; gone < ms; gone += step) {
        time.t += step
        if (Math.floor(gone / 60_000) % 2 === 0) poller.heartbeat()
        poller.tick()
        await poller.whenIdle()
      }
    }
    return { time, tries, cli, poller, logs, pass, ssh }
  }
  const gaps = (times: number[]): number[] => times.slice(1).map((at, i) => at - times[i]!)

  test('is tried less and less often, by what is wrong, however much the panel is opened', async () => {
    for (const [problem, { first, most }] of [['no-answer', SSH_RETRY.itself], ['denied', SSH_RETRY.somebody]] as const) {
      for (const id of ['env-a', 'ssh-1']) {
        const { tries, pass } = polled({ problem }, [id])
        await pass(most * 4)
        const waits = gaps(tries[id]!)
        assert.ok(waits.length > 3, `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits[0]! >= first && waits[0]! <= first + 5_000, `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits.every((wait, i) => i === 0 || wait >= waits[i - 1]!), `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits.at(-1)! >= most && waits.at(-1)! <= most + 5_000, `${id}, ${problem}: ${waits.join()}`)
      }
    }
    // A name that is not found is what there is with no network: it comes back with it.
    const nameless = polled({ problem: 'no-alias' })
    await nameless.pass(SSH_RETRY.itself.most * 4)
    assert.ok(Math.max(...gaps(nameless.tries['env-a']!)) <= SSH_RETRY.itself.most + 5_000)
    const waiting = polled({ problem: 'waiting' })
    await waiting.pass(20 * 60_000)
    assert.ok(waiting.tries['env-a']!.length <= 3, 'each can open a window of the browser')
    // Many hosts ban who is refused five times in ten minutes.
    const { tries, pass } = polled({ problem: 'denied' })
    await pass(10 * 60_000)
    assert.ok(tries['env-a']!.length < 5)
  })

  test('does not begin again from the shortest wait for having failed in another way: only for being read', async () => {
    const end: { problem: SshProblem | null } = { problem: 'denied' }
    const { tries, pass, poller } = polled(end)
    await pass(30 * 60_000)
    const wait = gaps(tries['env-a']!).at(-1)!
    end.problem = 'no-answer'
    poller.retry('env-a')
    await pass(20_000)
    end.problem = 'denied'
    const before = tries['env-a']!.length
    await pass(3 * SSH_RETRY.somebody.most)
    const [refused, next] = tries['env-a']!.slice(before)
    assert.ok(next! - refused! >= wait, `${next! - refused!} after ${wait}`)
  })

  test('does not keep one that is well waiting, however many of them refuse', async () => {
    const time = new FakeTime()
    const { deps, ends } = fakeSsh({ now: time.now })
    const ids = [...Array.from({ length: 10 }, (_, i) => `env-${i}`), 'env-well']
    for (const id of ids.slice(0, -1)) ends.set(id, 'denied')
    const ssh = new Map(ids.map((id) => [id, deps.reader({ alias: id })]))
    const run = async (args: readonly string[]) => okResult(args[0] === 'environment' ? envelope({ environments: ids.map((id) => ({ id, name: id })) }) : diagnosticsFor({ collectedAt: time.now() }))
    const poller = new FleetPoller({ ssh, run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'desk', pluginIds: ['fleetstats'] }, readSettings({}))
    await poller.runOnce()
    assert.equal(poller.stateOf('env-well')!.online, true, 'without any time going by')
    assert.equal(poller.stateOf('env-well')!.ssh!.problem, null)
    // And those that refuse have what Orca tells of them.
    assert.deepEqual([poller.stateOf('env-9')!.online, poller.stateOf('env-9')!.tier, poller.stateOf('env-9')!.ssh!.problem], [true, 'basic', 'denied'])
  })

  test('says why and when it is next, is tried at once when the person asks, and starts over once it is read', async () => {
    const end: { problem: SshProblem | null } = { problem: 'key-changed' }
    const { time, tries, poller, pass } = polled(end)
    await pass(60_000)
    for (const id of ['env-a', 'ssh-1']) {
      const { problem, retryAt, only } = poller.stateOf(id)!.ssh!
      assert.deepEqual([problem, only], ['key-changed', id === 'ssh-1' ? true : undefined])
      assert.ok(retryAt! > time.now() && retryAt! <= time.now() + SSH_RETRY.somebody.first, 'in the future, and not far')
      const before = tries[id]!.length
      end.problem = null
      assert.equal(poller.retry(id), true)
      await poller.whenIdle()
      assert.equal(tries[id]!.length, before + 1)
      assert.deepEqual([poller.stateOf(id)!.ssh!.problem, poller.stateOf(id)!.ssh!.retryAt, poller.stateOf(id)!.online], [null, null, true])
      end.problem = 'key-changed'
    }
  })

  test('still has what Orca tells of it, when it is paired; and one that is not is offline, and nobody asks Orca for it', async () => {
    const { cli, poller, pass, logs } = polled({ problem: 'refused' })
    await pass(120_000)
    assert.deepEqual([poller.stateOf('env-a')!.online, poller.stateOf('env-a')!.tier], [true, 'basic'])
    assert.deepEqual([poller.stateOf('ssh-1')!.online, poller.stateOf('ssh-1')!.status, poller.stateOf('ssh-1')!.name], [false, 'offline', 'pi'])
    assert.ok(cli.calls.every(({ args }) => !args.includes('ssh-1')))
    assert.ok(logs.length > 0 && logs.every((line) => /^SSH (env-a|ssh-1): refused$/.test(line)), logs.join('\n'))
  })

  test('keeps its place and its history as it is read in another way', async () => {
    const end: { problem: SshProblem | null } = { problem: null }
    const { poller, pass, ssh } = polled(end)
    await pass(60_000)
    const { history } = poller.entries().find(({ state }) => state.id === 'env-a')!
    const readings = history.all().length
    assert.ok(readings > 5)
    ssh.delete('env-a')
    poller.sshChanged('env-a')
    assert.equal(poller.stateOf('env-a')!.ssh, undefined)
    assert.equal(poller.entries().find(({ state }) => state.id === 'env-a')!.history.all().length, readings)
    ssh.delete('ssh-1')
    poller.sshChanged('ssh-1')
    assert.equal(poller.stateOf('ssh-1'), null)
    await pass(60_000)
    assert.equal(poller.stateOf('env-a')!.online, true, 'as any other that is paired')
  })
})

/** The whole worker with a paired host, `Build Box`, and what it writes and posts. */
async function worker(ssh: ReturnType<typeof fakeSsh>, { storage = {}, reachable = true, hold = false, time = new FakeTime(), respond, own = () => null }: { storage?: Record<string, unknown>; reachable?: boolean; /** Orca does not answer yet. */ hold?: boolean; time?: FakeTime; respond?: FakeCli['respond']; /** What this computer reads of itself. */ own?: () => LocalSample | null } = {}) {
  const cli = new FakeCli(time, respond ?? ((args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
    if (args[0] === 'diagnostics') return args.includes('--environment') && !reachable ? errorResult('unreachable', 'no answer') : okResult(diagnosticsFor({ collectedAt: time.now(), cores: 8 }))
    return okResult(envelope({}))
  }))
  cli.hold = hold
  let monitor: Monitor | null = null
  const deps: MonitorDeps = {
    now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    ssh: ssh.deps,
    sampler: { sample: () => localSample({ t: time.now() }), latest: own },
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop: () => undefined }),
    localName: () => 'desk', runId: () => 'cafe01', platform: 'linux'
  }
  const host = mockHost({ storage: storage as never, settings: {} })
  const mounted = await mountWorker({ default: async (orca) => void (monitor = await startMonitor(orca, deps)), deactivate: async () => monitor?.stop() }, { host })
  const settle = async (ms = 0, step = 1_000): Promise<void> => {
    for (let left = ms; left >= 0; left -= step) {
      time.advance(left > 0 ? step : 0)
      for (let i = 0; i < 10; i += 1) await flush()
    }
  }
  await settle()
  return { time, mounted, host, cli, monitor: () => monitor!, settle, ask: <T>(name: string, input?: unknown): Promise<T> => mounted.request(name as never, input as never) as Promise<T> }
}

describe('the worker', () => {
  test('tries, keeps, reads and forgets a host as the panel asks', async () => {
    const ssh = fakeSsh()
    const { ask, settle, monitor, mounted, host } = await worker(ssh)
    assert.deepEqual(await ask<SshSetup>('fleet.ssh'), { chosen: [], aliases: ['build', 'db'] })
    await settle(5_000)
    assert.deepEqual(ssh.made, [], 'looking at the names connects to none')
    assert.deepEqual(await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' }), { ok: true, same: 'yes', found: { cores: 8, memory: 32 * GIB }, known: { cores: 8, memory: 32 * GIB }, name: 'test-host' })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: true })
    await settle(5_000)
    assert.equal(monitor().poller.stateOf('env-a')!.ssh?.problem, null)
    assert.equal(monitor().poller.stateOf('env-a')!.online, true)
    // Its key changes. Testing another name says nothing of the one it is read with; once the person has
    // mended that, testing the same one does, and it is read there and then.
    ssh.ends.set('build', 'key-changed')
    await settle(20_000)
    const before = ssh.read.length
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'db' })).ok, true)
    await settle(1_000)
    assert.deepEqual([monitor().poller.stateOf('env-a')!.ssh!.problem, ssh.read.slice(before)], ['key-changed', ['db']])
    ssh.ends.delete('build')
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })).ok, true)
    await settle(1_000)
    assert.equal(monitor().poller.stateOf('env-a')!.ssh!.problem, null)
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: true })
    assert.ok(host.data().storage.sshHosts, 'in the store of the plugin')

    await ask('fleet.testSsh', { id: null, alias: 'db' })
    assert.deepEqual(await ask('fleet.saveSsh', { id: null, alias: 'db' }), { ok: true })
    const added = (await ask<SshSetup>('fleet.ssh')).chosen.find(({ alias }) => alias === 'db')!
    await settle(5_000)
    assert.deepEqual([monitor().poller.stateOf(added.id)!.name, monitor().poller.stateOf(added.id)!.ssh?.only], ['db', true])
    ssh.closed.length = 0
    assert.deepEqual(await ask('fleet.removeSsh', { id: added.id }), { ok: true })
    assert.deepEqual([ssh.closed, monitor().poller.stateOf(added.id)], [['db'], null])
    const read = ssh.read.length
    assert.deepEqual(await ask('fleet.removeSsh', { id: 'env-a' }), { ok: true })
    await settle(120_000)
    assert.equal(ssh.read.length, read, 'nor is it read again')
    await mounted.deactivate()
  })

  /** The worker with a paired host that it reads as `build` and that has failed enough to be left alone for minutes. */
  async function failing(problem: SshProblem) {
    const ssh = fakeSsh()
    ssh.ends.set('build', problem)
    const w = await worker(ssh, { storage: { sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'build' }, 'ssh-1': { alias: 'db', only: true } } } } })
    await w.ask('fleet.snapshot')
    await w.settle(12 * 60_000, 5_000)
    const state = (id = 'env-a') => w.monitor().poller.stateOf(id)!
    const left = (id?: string): number => state(id).ssh!.retryAt! - w.time.now()
    assert.deepEqual([state().ssh!.problem, left() > 60_000], [problem, true])
    /** What has been read since the last time. */
    let seen = ssh.read.length
    const read = (alias: string): number => {
      const [from, to] = [seen, ssh.read.length]
      seen = to
      return ssh.read.slice(from, to).filter((one) => one === alias).length
    }
    return { ...w, ssh, state, left, read }
  }

  test('does not read another computer that answers in the place of a host until the person says that it is the same one', async () => {
    const { ssh, ask, settle, state, read, mounted } = await failing('key-changed')
    ssh.ends.delete('build')
    ssh.sizes.set('build', { cores: 2, memory: 4 * GIB })
    const came = await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })
    assert.ok(came.ok && came.same === 'no')
    await settle(10_000)
    assert.deepEqual([state().ssh!.problem, read('build')], ['key-changed', 1], 'the test alone')
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build', anyway: true }), { ok: true })
    await settle(1_000)
    assert.deepEqual([state().ssh!.problem, state().host.cores], [null, 2])
    await mounted.deactivate()
  })

  test('says of a host why the last test of its name failed, and leaves it alone as long as before', async () => {
    const { ssh, ask, settle, state, left, read, time, mounted } = await failing('key-changed')
    const until = time.now() + left()
    ssh.ends.set('build', 'denied')
    assert.deepEqual(await ask('fleet.testSsh', { id: 'env-a', alias: 'build' }), { ok: false, problem: 'denied' })
    assert.equal(state().ssh!.problem, 'denied')
    ssh.ends.set('db', 'refused')
    await ask('fleet.testSsh', { id: 'env-a', alias: 'db' })
    await settle(30_000)
    assert.deepEqual([state().ssh!.problem, time.now() + left(), read('build')], ['denied', until, 1], 'which another name says nothing of')
    await mounted.deactivate()
  })

  test('reads a host at once after a good test, though a reading that was on its way fails then', async () => {
    for (const when of ['before it is saved', 'after']) {
      const { ssh, ask, settle, state, left, read, mounted } = await failing('no-answer')
      let end!: (problem: SshProblem) => void
      ssh.ends.set('build', new Promise((resolve) => (end = resolve)))
      await settle(left() + 5_000, 5_000)
      assert.equal(read('build'), 1, 'it is on its way')
      ssh.ends.delete('build')
      assert.equal((await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })).ok, true)
      if (when !== 'after') end('no-answer')
      await settle()
      assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: true })
      end('no-answer')
      await settle(1_000)
      assert.equal(state().ssh!.problem, null, when)
      await mounted.deactivate()
    }
  })

  test('tries a host that refuses once each time the person asks, and not again for asking twice', async () => {
    const { ssh, ask, settle, left, read, mounted } = await failing('denied')
    let end!: (problem: SshProblem) => void
    ssh.ends.set('build', new Promise((resolve) => (end = resolve)))
    for (let i = 0; i < 2; i += 1) {
      assert.deepEqual(await ask('fleet.retry', { id: 'env-a' }), { ok: true })
      await settle(2_000)
    }
    end('denied')
    await settle(20_000)
    assert.deepEqual([read('build'), left() > 60_000], [1, true])
    await mounted.deactivate()
  })

  test('tries a host that answers once and then refuses no more than any other that refuses', async () => {
    const { ssh, ask, settle, state, left, read, mounted } = await failing('denied')
    // It lets the test in, and nothing after it. If it were tried without end, neither would this end:
    // so the last of many has no answer.
    let turns = 0
    ssh.ends.get = (alias) => {
      if (alias !== 'build') return undefined
      turns += 1
      return turns === 1 ? undefined : turns < 20 ? 'denied' : new Promise(() => undefined)
    }
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })).ok, true)
    await settle(20_000)
    assert.deepEqual([state().ssh!.problem, read('build'), left() > 60_000], ['denied', 2, true])
    await mounted.deactivate()
  })

  test('reads at once a host that was there and failed, when it is added again', async () => {
    const { ssh, ask, settle, state, mounted } = await failing('denied')
    ssh.ends.set('db', 'denied')
    await settle(12 * 60_000, 5_000)
    assert.equal(state('ssh-1').ssh!.problem, 'denied')
    ssh.ends.delete('db')
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: null, alias: 'db' })).ok, true)
    await settle(1_000)
    assert.equal(state('ssh-1').ssh!.problem, null)
    assert.deepEqual(await ask('fleet.saveSsh', { id: null, alias: 'db' }), { ok: true })
    assert.equal((await ask<SshSetup>('fleet.ssh')).chosen.length, 2)
    await mounted.deactivate()
  })

  test('reads one that has just been added at once, whatever was tried before it', async () => {
    const ssh = fakeSsh()
    const { ask, settle, monitor, mounted } = await worker(ssh)
    for (const alias of ['one', 'two', 'three', 'four', 'five']) {
      ssh.ends.set(alias, 'denied')
      assert.deepEqual(await ask('fleet.testSsh', { id: null, alias }), { ok: false, problem: 'denied' })
    }
    await ask('fleet.testSsh', { id: null, alias: 'db' })
    await ask('fleet.saveSsh', { id: null, alias: 'db' })
    await settle()
    const { id } = (await ask<SshSetup>('fleet.ssh')).chosen[0]!
    assert.deepEqual([monitor().poller.stateOf(id)!.online, monitor().poller.stateOf(id)!.ssh!.problem], [true, null])
    await mounted.deactivate()
  })

  test('takes nothing from a panel without looking at it, and connects to nothing for it', async () => {
    const ssh = fakeSsh()
    const { ask, mounted } = await worker(ssh)
    const bad: unknown[] = [undefined, null, 'build', {}, { id: 'env-a' }, { alias: 'build' }, { id: 'env-z', alias: 'build' }, { id: 'local', alias: 'build' }, { id: 7, alias: 'build' }, { id: { toString: () => 'env-a' }, alias: 'build' }]
    // One thing that is wrong is enough, and is not left out: without it, it would be another host.
    for (const port of [0, 65_536, 22.5, '22', '-p', null, [22]]) bad.push({ id: null, alias: 'build', port })
    for (const key of ['', 'key', '../key', '-oProxyCommand=x', '~/a%hb', '~/${HOME}', '~/a"b', '//server/key', '~/a\nb', null, ['~/key']]) bad.push({ id: null, alias: 'build', port: 22, key })
    for (const alias of ['', '-oProxyCommand=x', 'a b', 'a;b', '$(x)', 'a\nb', '../a', 'a/b', 'x'.repeat(129), 7, null, ['build'], 'me@-x', '@x', 'ssh://x']) bad.push({ id: 'env-a', alias }, { id: null, alias })
    for (const input of bad) {
      for (const name of ['fleet.testSsh', 'fleet.saveSsh']) {
        const said = await ask(name, input).then(() => 'taken', (error: unknown) => String(error))
        assert.ok(said !== 'taken', `${name} ${JSON.stringify(input)}`)
        assert.ok(!said.includes('build'), 'nor says what it was')
      }
    }
    assert.deepEqual(ssh.made, [])
    // Written by hand, as somebody who has only that writes it, and nothing else that comes with it.
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: null, alias: 'pi@192.0.2.7' })).ok, true)
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: null, alias: 'pi@2001:db8::5', port: 2222, key: '~/.ssh/key', options: ['-J', 'x'] })).ok, true)
    assert.deepEqual(ssh.given, [{ alias: 'pi@192.0.2.7' }, { alias: 'pi@2001:db8::5', port: 2222, key: '~/.ssh/key' }])
    for (const input of [undefined, {}, { id: 7 }]) await assert.rejects(ask('fleet.removeSsh', input))
    assert.deepEqual(await ask('fleet.removeSsh', { id: '__proto__' }), { ok: false })
    await mounted.deactivate()
  })

  test('says that it cannot be told whether it is the same computer when Orca does not reach it', async () => {
    const { ask, mounted } = await worker(fakeSsh(), { reachable: false })
    const came = await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })
    assert.ok(came.ok && came.same === 'unknown' && came.known === null)
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: false, why: 'untested' })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build', anyway: 'yes' }), { ok: false, why: 'untested' })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build', anyway: true }), { ok: true })
    await mounted.deactivate()
  })

  test('never writes an alias where another computer could read it, whatever happens to the host and for how long', async () => {
    // With a port, a key and a name of their own too, which are as private.
    const own = { to: { alias: 'secretuser@secrethost', port: 48_122, key: '~/secretfolder/secretkey' }, only: true, called: 'secretname' }
    const storage = { sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'secretalias' }, 'ssh-1': { alias: 'hiddenalias', only: true }, 'ssh-2': own } } }
    const SECRET = /secret|hiddenalias|48122/
    const all = ['secretalias', 'hiddenalias', 'secretuser@secrethost:48122']
    for (const [problem, name] of [[null, 'web-7'], [null, ''], ['key-changed', 'web-7'], ['no-answer', 'web-7']] as const) {
      const time = new FakeTime()
      // Their memory is nearly full, so there are alerts about them.
      const ssh = fakeSsh({ free: 0.01, now: time.now })
      for (const alias of all) ssh.names.set(alias, name)
      const { ask, settle, mounted, host } = await worker(ssh, { storage, time })
      await ask('fleet.snapshot')
      await settle(20_000)
      if (problem) for (const alias of all) ssh.ends.set(alias, problem)
      await ask('fleet.testSsh', { id: null, alias: 'hiddenalias' })
      await ask('fleet.testSsh', { id: null, ...own.to })
      await ask('fleet.saveSsh', { id: null, ...own.to, called: own.called })
      // Until there have been as many alerts as there can be in an hour, which is also written.
      await settle(90 * 60_000, 5_000)
      const written = mounted.logs.join('\n')
      // Orca hands the alerts on to the phones that are paired with it.
      const shown = host.callsOf('notifications.show') as { title: string; body: string }[]
      if (problem) assert.match(written, new RegExp(`SSH env-a: ${problem}`))
      else {
        assert.match(written, /critical alert about ssh-1 sent/)
        assert.match(written, /memory alert for ssh-1 held back/)
        assert.ok(shown.some(({ title }) => title.startsWith(name || 'ssh-1')), shown.map(({ title }) => title).join('\n'))
      }
      assert.ok(shown.length > 1)
      assert.ok(!SECRET.test(written + JSON.stringify(shown)), written.split('\n').find((line) => SECRET.test(line)) ?? JSON.stringify(shown))
      // The status bar is only on this screen, and calls each host as the panel does: a paired one by its name in Orca.
      const items = JSON.stringify(host.callsOf('statusBar.update'))
      assert.match(items, /Build Box/)
      assert.ok(!/secretalias|secretkey/.test(items), items)
      assert.match(items, /secretname/)
      assert.ok(!/secrethost/.test(items), 'one with a name is called that')
      // What the panel is given for a paired host has no alias either: only the answer to `fleet.ssh`.
      const snapshot = await ask<FleetSnapshot>('fleet.snapshot')
      assert.ok(!SECRET.test(JSON.stringify([snapshot.machines.filter(({ id }) => id === 'env-a'), snapshot.cli])))
      assert.deepEqual(snapshot.machines.filter(({ id }) => id === 'ssh-2').map(({ name, called }) => [name, called]), [['secretuser@secrethost:48122', 'secretname']])
      assert.ok(!/secretkey/.test(JSON.stringify(snapshot)))
      assert.match(JSON.stringify(await ask('fleet.ssh')), /secretalias.*secretkey/)
      await mounted.deactivate()
    }
  })

  test('says where a key is to nobody but the panel that asks how the hosts are connected to, by any way there is', () => inStoppedTime(async ({ pass, through }) => {
    const SECRET = '~/secretfolder/secretkey'
    const [paired, added, tried] = [{ alias: 'build', key: SECRET }, { alias: 'me@server', port: 2222, key: SECRET }, { alias: 'other', key: SECRET }]
    const clock = { up: 1_000 }
    const base = linuxHost(clock)
    let way: 'well' | 'stuck' | 'refused' = 'well'
    // What reads them is the real one, down to where `ssh` would start. Its limits go by the time that is stopped,
    // which passes only once they fail: what has to go well has as long as a busy computer needs.
    const reader = (to: SshTo): RemoteReader => sshReader(to, '1.2.3', { start: () => {
      const ssh = new FakeSsh()
      if (way === 'refused') {
        process.nextTick(() => {
          ssh.stderr.write('Load key "/home/me/secretfolder/secretkey": invalid format\r\nme@server: Permission denied (publickey).\r\n')
          void flush().then(() => ssh.emit('close', 255))
        })
      } else ssh.host(LINUX, (question, mark) => {
        if (question === 'now') clock.up += 5
        if (way === 'well') setImmediate(() => ssh.stdout.write(`${base.answers(question)}\n${mark} 0\n`, 'latin1'))
      })
      return ssh.child
    } })
    const deps: SshDeps = { ...fakeSsh().deps, reader }
    const { ask, settle, monitor, mounted, host, cli } = await worker({ ...fakeSsh(), deps }, { storage: { sshHosts: { rev: 1, hosts: { 'env-a': { to: paired, only: false, name: null }, 'ssh-1': { to: added, only: true, name: null } } } } })
    const requests = panelRequests()
    assert.ok(requests.includes('fleet.ssh') && requests.includes('fleet.snapshot'))
    const answered: unknown[] = []
    const problem = () => monitor().poller.stateOf('env-a')!.ssh!.problem
    for (way of ['well', 'stuck', 'refused'] as const) {
      for (const input of [{ id: 'env-a', ...paired }, { id: 'ssh-1', ...added }, { id: null, ...tried }, { id: null, alias: 'other', key: `${SECRET}/` }, { id: 'nobody', ...tried }]) {
        for (const name of requests.filter((name) => !['fleet.ssh', 'fleet.removeSsh', 'fleet.joinSsh'].includes(name))) {
          const answer = ask(name, { view: { id: null, intervalMs: 1_000 }, ...input }).catch((error: Error) => `${error.name} ${error.message}`)
          answered.push(await (way === 'well' ? answer : through(answer)))
        }
      }
      const says = { well: null, stuck: 'SSH env-a: broken', refused: 'SSH env-a: bad-key' }[way]
      await until(async () => {
        await settle(60_000, 5_000)
        if (way !== 'well') await pass(PATIENCE.stuckMs)
        return says === null || mounted.logs.some((line) => line.includes(says))
      })
    }
    assert.equal(problem(), 'bad-key')
    // The log, which paired computers read, is one of the calls, and so are posts and the status bar. All but the store.
    const isStore = (value: unknown): boolean => /^(storage|settings)\./.test(String((value as { method?: unknown } | null)?.method))
    const states = monitor().poller.entries().map(({ state }) => state)
    const text = JSON.stringify({ mounted, answered, states, asked: cli.calls }, (_, value) => (typeof value === 'function' || isStore(value) ? undefined : value))
    for (const what of ['SSH env-a: broken', 'SSH env-a: bad-key', 'statusBar.update', 'fleet.update', 'needs { id, alias }', '"problem":"bad-key"', '"same":"']) assert.ok(text.includes(what), `${what} is among what is looked at`)
    assert.equal(/.{0,80}secret.{0,40}/.exec(text)?.[0], undefined)
    // The one that asks for it has it, and so has the store.
    assert.deepEqual((await ask<SshSetup>('fleet.ssh')).chosen.map(({ key }) => key), [SECRET, SECRET, SECRET], 'the two there were and the one that was added')
    await mounted.deactivate()
  }))

  test('knows one that was added without Orca while Orca cannot say which it has, and only that one', async () => {
    // One that was added without Orca, and one that turned out to be its `Build Box`.
    const storage = { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true }, 'env-a': { alias: 'build', only: true } } } }
    const { ask, settle, cli, mounted } = await worker(fakeSsh(), { storage, hold: true })
    const said = async () => {
      const shown = await ask<FleetSnapshot>('fleet.snapshot')
      return { listed: shown.cli.listed ?? false, only: shown.machines.filter(({ ssh }) => ssh?.only).map(({ id }) => id), there: shown.machines.length }
    }
    assert.deepEqual(await said(), { listed: false, only: ['ssh-1'], there: 3 })
    // There is nothing to compare it with, so nothing to be sure of either.
    const came = await ask<SshTest>('fleet.testSsh', { id: 'ssh-1', alias: 'db' })
    assert.ok(came.ok && came.same === null, JSON.stringify(came))
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'ssh-1', alias: 'db' }), { ok: true })
    cli.hold = false
    cli.release()
    await settle()
    assert.deepEqual(await said(), { listed: true, only: ['ssh-1'], there: 3 })
    await mounted.deactivate()
  })
})
