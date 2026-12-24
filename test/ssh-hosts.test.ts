// Choosing the hosts read over SSH (src/ssh-hosts.ts) and what is done with the choice: where it is
// kept, that it is the same computer, what goes wrong and when it is tried again; and that nothing is
// connected to, nor any alias told, beyond that. The hosts and their names are invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { FleetSnapshot, LocalSample, SshProblem, SshSetup, SshSize, SshTest } from '../src/model.ts'
import { encodeBeacon } from '../src/beacon.ts'
import { startMonitor, type Monitor, type MonitorDeps } from '../src/monitor.ts'
import { FleetPoller, SSH_RETRY } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import { isSameSize } from '../src/same-host.ts'
import { SshFailure, type RemoteReader } from '../src/ssh.ts'
import { SSH_HOSTS_MAX, SshHosts, type SshDeps } from '../src/ssh-hosts.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, FakeTime, flush, localSample, okResult } from './helpers.ts'

const GIB = 2 ** 30

/** A reading of a Linux host. */
const beacon = ({ t = 1_800_000_000_000, seq, size: { cores, memory }, free = 0.5, hostname = 'test-host' }: { t?: number; seq: number; size: SshSize; free?: number; hostname?: string }): string =>
  encodeBeacon(localSample({ t, hostname, platform: 'linux', cores, memory: { total: memory, free: memory * free }, cpu: { total: 40, perCore: Array.from({ length: cores }, () => 40) } }), { run: 'abcd12', seq, intervalMs: 5_000 })!
/** One of a paired host that runs the plugin, with as much memory. */
const beaconOf = (sample: Pick<LocalSample, 't' | 'hostname' | 'cores' | 'uptimeSec'>): string =>
  encodeBeacon(localSample({ ...sample, memory: { total: 32 * GIB, free: 16 * GIB } }), { run: 'feed34', seq: Math.floor(sample.t / 1_000) % 1e6, intervalMs: 5_000 })!
const SIZE: SshSize = { cores: 8, memory: 32 * GIB }

/** Hosts over SSH that answer with a beacon, or do not: `ends` says why. What was made, read and
 *  closed of each alias. */
function fakeSsh({ aliases = ['build', 'db'], before = () => null, free = 0.5, now = () => 1_800_000_000_000 }: { aliases?: string[]; before?: () => unknown; free?: number; now?: () => number } = {}) {
  const made: string[] = []
  const read: string[] = []
  const closed: string[] = []
  const ends = new Map<string, SshProblem>()
  let seq = 0
  const deps: SshDeps = {
    aliases: async () => aliases,
    before,
    reader: (alias): RemoteReader => {
      made.push(alias)
      return {
        read: async () => {
          read.push(alias)
          const problem = ends.get(alias)
          if (problem) throw new SshFailure(problem, `secret words about ${alias}`)
          seq += 1
          return [{ line: beacon({ t: now(), seq, size: SIZE, free, hostname: alias === 'db' ? 'db-host' : undefined }) }]
        },
        close: () => void closed.push(alias)
      }
    }
  }
  return { deps, made, read, closed, ends }
}

/** Orca's two files for a plugin. */
function fakeStore(first: Record<string, unknown> = {}, second: Record<string, unknown> = {}) {
  const files = { storage: first, settings: second }
  /** What Orca cannot do for a moment with each: read it, or neither that nor write it. */
  const refuses: Record<keyof typeof files, false | 'reading' | 'both'> = { storage: false, settings: false }
  const api = (name: keyof typeof files) => ({
    get: async (key: string) => {
      if (refuses[name]) throw new Error('busy')
      return structuredClone(files[name][key]) ?? null
    },
    set: async (key: string, value: unknown) => {
      if (refuses[name] === 'both') throw new Error('busy')
      files[name][key] = structuredClone(value)
    }
  })
  return { files, refuses, store: { storage: api('storage'), settings: api('settings') } as never }
}

const same = async (): Promise<SshSize> => SIZE
/** Chooses an alias as the panel does: it is tried, and then kept. */
async function choose(hosts: SshHosts, id: string | null, alias: string): Promise<boolean> {
  await hosts.test(id, alias, same)
  return hosts.save(id, alias, false)
}
const chosenIn = async (hosts: SshHosts): Promise<Record<string, string>> => Object.fromEntries((await hosts.setup()).chosen.map(({ id, alias }) => [id, alias]))

describe('what was chosen is not lost', () => {
  test('when Orca starts again, or the plugin is another version', async () => {
    const { store } = fakeStore()
    assert.equal(await choose(new SshHosts(fakeSsh().deps, store), 'env-a', 'build'), true)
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
      assert.equal(await choose(hosts, 'env-b', 'db'), false, 'it says that it was not kept')
      assert.equal(hosts.readers.size, 0, 'and does not read what the next start would not')
      assert.deepEqual(files, kept, what)
    }
    refuses.storage = refuses.settings = false
    assert.equal(await choose(hosts, 'env-b', 'db'), true)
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
      assert.deepEqual(await hosts.test('env-a', 'build', async () => known), { ok: true, same: says, found: { cores: 8, memory: 32 * GIB }, known })
      assert.equal(await hosts.save('env-a', 'build', false), says === 'yes', `${says}, on its own`)
      if (says !== 'yes') assert.equal(await hosts.save('env-a', 'build', true), true, `${says}, and the person is sure`)
    }
    assert.equal(isSameSize({ cores: 8, memory: 100 }, { cores: 8, memory: 99 }), true)
  })

  test('also when Orca fails as it is asked', async () => {
    const hosts = new SshHosts(fakeSsh().deps, fakeStore().store)
    const came = await hosts.test('env-a', 'build', () => Promise.reject(new Error('gone')))
    assert.ok(came.ok && came.same === 'unknown')
  })

  test('not another one, nor for another host, nor one that failed', async () => {
    const ssh = fakeSsh()
    ssh.ends.set('db', 'denied')
    const hosts = new SshHosts(ssh.deps, fakeStore().store)
    assert.equal(await hosts.save('env-a', 'build', true), false, 'not tried')
    await hosts.test('env-a', 'build', same)
    assert.deepEqual([await hosts.save('env-a', 'pi', true), await hosts.save('env-b', 'build', true), await hosts.save(null, 'build', true)], [false, false, false])
    assert.deepEqual(await hosts.test('env-a', 'db', same), { ok: false, problem: 'denied' })
    assert.deepEqual([await hosts.save('env-a', 'db', true), await hosts.save('env-a', 'build', true)], [false, false], 'the last try is the one that counts')
  })

  test('and trying one leaves no connection, and is one at a time', async () => {
    const ssh = fakeSsh()
    const hosts = new SshHosts(ssh.deps, fakeStore().store)
    await Promise.all([hosts.test(null, 'build', same), hosts.test(null, 'db', same)])
    assert.deepEqual([ssh.read, [...new Set(ssh.closed)].sort(), hosts.readers.size], [['build', 'db'], ['build', 'db'], 0])
    assert.equal(ssh.closed.indexOf('build'), 0, 'the first is closed as the second begins')
    assert.equal(await hosts.save(null, 'build', true), false, 'what the first said does not count')
  })

  test('up to as many hosts as there can be, and the same one is added once', async () => {
    const many = Object.fromEntries(Array.from({ length: SSH_HOSTS_MAX - 1 }, (_, i) => [`env-${i}`, { alias: `box${i}` }]))
    const hosts = new SshHosts(fakeSsh().deps, fakeStore({ sshHosts: { rev: 1, hosts: many } }).store)
    assert.equal(await choose(hosts, null, 'build'), true)
    assert.equal(await choose(hosts, null, 'build'), true)
    assert.equal(hosts.readers.size, SSH_HOSTS_MAX)
    assert.equal(await choose(hosts, null, 'db'), false)
    assert.equal(await choose(hosts, 'env-0', 'db'), true, 'another alias for one of them is not one more')
  })
})

describe('a host that Orca did not have, and has now', () => {
  /** The worker reading `box` over SSH, added by hand, with these hosts paired in Orca since. */
  async function since(paired: { name: string; hostname?: string; cores?: number; bootedMinutesAgo?: number }) {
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
      return okResult(args.includes('--environment') && paired.hostname ? plugin : envelope({}))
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

  test('is there once when it can be known that it is the same: with the plugin, or by its name', async () => {
    for (const paired of [{ name: 'Anything', hostname: 'TEST-host' }, { name: 'Test Host' }]) {
      const { names, ask, pair, mounted, monitor } = await since(paired)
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
      const { names, mounted } = await since(paired)
      assert.deepEqual(names().sort(), [paired.name, 'box'].sort(), JSON.stringify(paired))
      await mounted.deactivate()
    }
  })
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
  function polled(end: { problem: SshProblem | null }) {
    const time = new FakeTime()
    const tries: Record<string, number[]> = { 'env-a': [], 'ssh-1': [] }
    const reader = (id: string): RemoteReader => ({
      read: async () => {
        tries[id]!.push(time.now())
        if (end.problem) throw new SshFailure(end.problem, 'x')
        return [{ line: beacon({ t: time.now(), seq: tries[id]!.length, size: SIZE }) }]
      },
      close: () => undefined
    })
    const cli = new FakeCli(time, (args) => {
      if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
      return args[0] === 'diagnostics' ? okResult(diagnosticsFor({ collectedAt: time.now() })) : okResult(envelope({}))
    })
    const logs: string[] = []
    const ssh = new Map([['env-a', reader('env-a')], ['ssh-1', reader('ssh-1')]])
    const poller = new FleetPoller({ ssh, addedAs: (id) => (id === 'ssh-1' && ssh.has(id) ? 'pi' : undefined), run: cli.run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'desk', pluginIds: ['fleetstats'], log: (line) => logs.push(line) }, readSettings({}))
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
      const { tries, pass } = polled({ problem })
      await pass(most * 4)
      for (const [id, times] of Object.entries(tries)) {
        const waits = gaps(times)
        assert.ok(waits.length > 3, `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits[0]! >= first && waits[0]! <= first + 5_000, `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits.every((wait, i) => i === 0 || wait >= waits[i - 1]!), `${id}, ${problem}: ${waits.join()}`)
        assert.ok(waits.at(-1)! >= most && waits.at(-1)! <= most + 5_000, `${id}, ${problem}: ${waits.join()}`)
      }
    }
    // Many hosts ban who is refused five times in ten minutes.
    const { tries, pass } = polled({ problem: 'denied' })
    await pass(10 * 60_000)
    assert.ok(tries['env-a']!.length < 5)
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
async function worker(ssh: ReturnType<typeof fakeSsh>, { storage = {}, reachable = true, time = new FakeTime(), respond }: { storage?: Record<string, unknown>; reachable?: boolean; time?: FakeTime; respond?: FakeCli['respond'] } = {}) {
  const cli = new FakeCli(time, respond ?? ((args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
    if (args[0] === 'diagnostics') return args.includes('--environment') && !reachable ? errorResult('unreachable', 'no answer') : okResult(diagnosticsFor({ collectedAt: time.now(), cores: 8 }))
    return okResult(envelope({}))
  }))
  let monitor: Monitor | null = null
  const deps: MonitorDeps = {
    now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    ssh: ssh.deps,
    sampler: { sample: () => localSample({ t: time.now() }), latest: () => null },
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop: () => undefined }),
    localName: () => 'desk', runId: () => 'cafe01', platform: 'linux'
  }
  const host = mockHost({ storage: storage as never, settings: {} })
  const mounted = await mountWorker({ default: async (orca) => void (monitor = await startMonitor(orca, deps)), deactivate: async () => monitor?.stop() }, { host })
  const settle = async (ms = 0): Promise<void> => {
    for (let left = ms; left >= 0; left -= 1_000) {
      time.advance(left > 0 ? 1_000 : 0)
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
    assert.deepEqual(await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' }), { ok: true, same: 'yes', found: { cores: 8, memory: 32 * GIB }, known: { cores: 8, memory: 32 * GIB } })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: true })
    await settle(5_000)
    assert.equal(monitor().poller.stateOf('env-a')!.ssh?.problem, null)
    assert.equal(monitor().poller.stateOf('env-a')!.online, true)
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

  test('takes nothing from a panel without looking at it, and connects to nothing for it', async () => {
    const ssh = fakeSsh()
    const { ask, mounted } = await worker(ssh)
    const bad: unknown[] = [undefined, null, 'build', {}, { id: 'env-a' }, { alias: 'build' }, { id: 'env-z', alias: 'build' }, { id: 'local', alias: 'build' }, { id: 7, alias: 'build' }, { id: { toString: () => 'env-a' }, alias: 'build' }]
    for (const alias of ['', '-oProxyCommand=x', 'a b', 'a;b', '$(x)', 'a\nb', '../a', 'a/b', 'x'.repeat(129), 7, null, ['build'], 'me@-x', '@x', 'ssh://x']) bad.push({ id: 'env-a', alias }, { id: null, alias })
    for (const input of bad) {
      for (const name of ['fleet.testSsh', 'fleet.saveSsh']) {
        const said = await ask(name, input).then(() => 'taken', (error: unknown) => String(error))
        assert.ok(said !== 'taken', `${name} ${JSON.stringify(input)}`)
        assert.ok(!said.includes('build'), 'nor says what it was')
      }
    }
    assert.deepEqual(ssh.made, [])
    // Written by hand, as somebody who has only that writes it.
    assert.equal((await ask<SshTest>('fleet.testSsh', { id: null, alias: 'pi@192.0.2.7' })).ok, true)
    for (const input of [undefined, {}, { id: 7 }]) await assert.rejects(ask('fleet.removeSsh', input))
    assert.deepEqual(await ask('fleet.removeSsh', { id: '__proto__' }), { ok: false })
    await mounted.deactivate()
  })

  test('says that it cannot be told whether it is the same computer when Orca does not reach it', async () => {
    const { ask, mounted } = await worker(fakeSsh(), { reachable: false })
    const came = await ask<SshTest>('fleet.testSsh', { id: 'env-a', alias: 'build' })
    assert.ok(came.ok && came.same === 'unknown' && came.known === null)
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build' }), { ok: false })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build', anyway: 'yes' }), { ok: false })
    assert.deepEqual(await ask('fleet.saveSsh', { id: 'env-a', alias: 'build', anyway: true }), { ok: true })
    await mounted.deactivate()
  })

  test('never writes an alias where another computer could read it, whatever happens to the host', async () => {
    const storage = { sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'secretalias' }, 'ssh-1': { alias: 'hiddenalias', only: true } } } }
    for (const problem of [null, 'key-changed', 'no-answer'] as const) {
      const time = new FakeTime()
      // Its memory is nearly full, so there are alerts about it, which are logged.
      const ssh = fakeSsh({ free: 0.01, now: time.now })
      const { ask, settle, mounted } = await worker(ssh, { storage, time })
      await ask('fleet.snapshot')
      await settle(20_000)
      if (problem) for (const alias of ['secretalias', 'hiddenalias']) ssh.ends.set(alias, problem)
      await ask('fleet.testSsh', { id: null, alias: 'hiddenalias' })
      await settle(120_000)
      const written = mounted.logs.join('\n')
      assert.ok(written.length > 500, 'something was logged')
      if (!problem) assert.match(written, /critical alert about ssh-1 sent/)
      else assert.match(written, new RegExp(`SSH env-a: ${problem}`))
      assert.ok(!/secretalias|hiddenalias/.test(written))
      // What the panel is given for a paired host has no alias either: only the answer to `fleet.ssh`.
      const shown = await ask<FleetSnapshot>('fleet.snapshot')
      assert.ok(!/secretalias|hiddenalias/.test(JSON.stringify([shown.machines.filter(({ id }) => id !== 'ssh-1'), shown.cli])))
      assert.match(JSON.stringify(await ask('fleet.ssh')), /secretalias/)
      await mounted.deactivate()
    }
  })
})
