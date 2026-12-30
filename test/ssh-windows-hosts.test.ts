// The Windows of a WSL as one more host of the fleet (src/ssh-hosts.ts, src/poller.ts): only for who asks for it, with an
// id and everything else of its own, gone when its WSL is, and never there twice. What is read of it is in
// ssh-windows.test.ts. The whole worker runs here, with invented hosts, by a clock that is moved on.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { encodeBeacon } from '../src/beacon.ts'
import type { FleetSnapshot, LocalSample, SshProblem, SshSetup } from '../src/model.ts'
import { startMonitor, type Monitor } from '../src/monitor.ts'
import { TWIN_HOLD_MS, TWIN_LOOK_MS } from '../src/poller.ts'
import { SshFailure, type RemoteReader } from '../src/ssh.ts'
import { SshHosts } from '../src/ssh-hosts.ts'
import { STATUS_BAR, STATUS_BAR_HOSTS, type BarHost } from '../src/status-bar-shows.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, fakeStore, FakeTime, flush, isEnvList, localSample, machineOf, okResult } from './helpers.ts'

const GB = 1e9
const GIB = 2 ** 30
const SEC = 1_000
const MIN = 60 * SEC
const WSL_RELEASE = '6.6.0-microsoft-standard-WSL2'

/** What a host says of itself. `since`: how long before the start of the test it was turned on. */
type Is = { hostname: string; platform: string; release: string; cores: number; memory: number; since: number; free: number }
const WSL: Is = { hostname: 'desk', platform: 'linux', release: WSL_RELEASE, cores: 8, memory: 16, since: 5 * MIN, free: 500 }
const WINDOWS: Is = { hostname: 'desk', platform: 'win32', release: '10.0.26100', cores: 16, memory: 64, since: 60 * MIN, free: 500 }

/**
 * A worker with a WSL over SSH, `ssh-wsl`, whose Windows is `ssh-win` when `on`. `is` is what each host says, and
 * changes as the test wants: the WSL, its Windows, this computer, and `env-a`, which is paired, with the plugin or without it.
 * `clock`: how far the clock of the paired one is from this one's. `wrong`: why the WSL cannot be read, and `down`: that the
 * paired one does not answer, from the start.
 */
async function fleet({ on = true, local = {}, paired = null, plugin = true, clock = 0, storage = {}, settings = {}, wrong = null, down = false }: { on?: boolean; local?: Partial<Is>; paired?: Partial<Is> | null; plugin?: boolean; clock?: number; storage?: Record<string, unknown>; settings?: Record<string, unknown>; wrong?: SshProblem | null; down?: boolean } = {}) {
  const time = new FakeTime()
  const start = time.now()
  const is = { wsl: { ...WSL }, windows: { ...WINDOWS }, local: { ...WINDOWS, hostname: 'laptop', cores: 4, ...local }, paired: paired && { ...WINDOWS, ...paired } }
  const problem: { wsl: SshProblem | null; windows: SshProblem | null } = { wsl: wrong, windows: null }
  const net = { wsl: 0, windows: 0 }
  const done: string[] = []
  const shown: { title: string; body: string }[] = []
  const sampleOf = ({ hostname, platform, release, cores, memory, since, free }: Is): LocalSample => {
    const disk = { readBytesPerSec: 0, writeBytesPerSec: 0, totalBytes: 1_000 * GB, usedBytes: (1_000 - free) * GB }
    return localSample({ t: time.now(), hostname, platform, release, cores, uptimeSec: Math.round((time.now() - start + since) / 1_000), memory: { total: memory * GIB, free: memory * GIB / 2 }, cpu: { total: 10, perCore: Array.from({ length: cores }, () => 10) }, system: { net: null, disk, gpu: null, battery: null } })
  }
  const reader = (of: 'wsl' | 'windows'): RemoteReader => {
    done.push(`made ${of}`)
    let seq = 0
    return {
      read: async () => {
        done.push(`read ${of}`)
        if (problem[of]) throw new SshFailure(problem[of], `secret words about build-box`)
        seq += 1
        net[of] += of === 'wsl' ? 1_000_000 : 5_000_000
        const sample = sampleOf(is[of])
        return [{ line: encodeBeacon(sample, { run: `run-${of}`, seq, intervalMs: 5_000 })!, counted: { who: of, netCount: { of: 'eth0', rx: net[of], tx: 0, at: seq }, uptimeSec: sample.uptimeSec } }]
      },
      adapters: async () => [],
      close: () => void done.push(`closed ${of}`)
    }
  }
  let isDown = down
  const lines: { ts: string; line: string }[] = []
  let logged = 0
  const cli = new FakeCli(time, (args) => {
    if (isEnvList(args)) return okResult(envelope({ environments: is.paired ? [{ id: 'env-a', name: 'desk', runtimeId: 'rt-a' }] : [] }))
    const own = machineOf(args) !== 'env-a'
    if (!own && isDown) return errorResult('unreachable', 'no answer')
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor(own ? { collectedAt: time.now() } : { collectedAt: time.now() + clock, cores: is.paired!.cores }).replace(own ? /^$/ : /"totalMemory":\d+/, `"totalMemory":${(is.paired?.memory ?? 0) * GIB}`))
    if (args[1] === 'list') return okResult(envelope({ plugins: !own && plugin ? [{ pluginKey: 'example.fleetstats', status: 'running' }] : [] }))
    if (args[1] === 'logs') {
      const t = time.now() + clock
      lines.push({ ts: String(t), line: encodeBeacon({ ...sampleOf(is.paired!), t }, { run: 'run-p', seq: ++logged, intervalMs: 5_000 })! })
      return okResult(envelope({ lines: lines.slice(-50) }))
    }
    return okResult(envelope(null))
  })
  let last: LocalSample | null = null
  let monitor!: Monitor
  const host = mockHost({
    settings: settings as never,
    storage: { sshHosts: { rev: 1, hosts: { 'ssh-wsl': { alias: 'build-box', only: true, name: 'desk', ...(on && { windows: 'ssh-win' }) } } }, ...storage } as never,
    results: { 'notifications.show': ({ title, body }: { title: string; body: string }) => (shown.push({ title, body }), { delivered: true }) }
  })
  const mounted = await mountWorker({
    default: async (orca) => void (monitor = await startMonitor(orca, {
      now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, wall: time.now,
      ssh: { reader: () => reader('wsl'), aliases: async () => ['build-box'], before: () => null, windowsReader: () => reader('windows') },
      sampler: { sample: () => (last = sampleOf(is.local)), latest: () => last },
      resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: cli.run, stop: () => undefined }),
      localName: () => 'this one', runId: () => 'cafe01', platform: is.local.platform
    })),
    deactivate: async () => monitor?.stop()
  }, { host })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await flush()
  }
  await settle()
  const ask = async <T>(what: string, input?: object): Promise<T> => {
    const answer = (await mounted.request(what as never, input as never)) as T
    await settle()
    return answer
  }
  return {
    time, is, problem, done, shown, host, ask,
    logs: () => mounted.logs,
    /** The panel is open for this long. */
    async look(ms: number): Promise<void> {
      for (let left = ms; left > 0; left -= SEC) {
        await ask('fleet.heartbeat')
        time.advance(SEC)
        await settle()
      }
    },
    ids: async () => (await ask<FleetSnapshot>('fleet.snapshot')).machines.map(({ id }) => id).sort(),
    state: (id: string) => monitor.poller.stateOf(id),
    down: (is: boolean) => (isDown = is),
    count: (what: string) => done.filter((one) => one === what).length,
    kept: () => host.data().storage as { sshHosts: { hosts: Record<string, object>; names?: object }; traffic?: Record<string, unknown>; disksTold?: Record<string, unknown> },
    end: () => mounted.deactivate()
  }
}

describe('it is read only for who asks for it', () => {
  test('and until then nothing is connected to, and what is kept is as it was', async () => {
    const sim = await fleet({ on: false })
    await sim.look(20 * SEC)
    assert.deepEqual([await sim.ids(), sim.count('made windows'), sim.state('ssh-wsl')?.ssh?.windows], [['local', 'ssh-wsl'], 0, undefined])
    assert.deepEqual(sim.kept().sshHosts.hosts, { 'ssh-wsl': { alias: 'build-box', only: true, name: 'desk' } })
    assert.deepEqual((await sim.ask<SshSetup>('fleet.ssh')).chosen, [{ id: 'ssh-wsl', alias: 'build-box' }])

    assert.deepEqual(await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: true }), { ok: true })
    assert.notEqual(sim.state('ssh-wsl')?.ssh?.windows, undefined, 'at once')
    await sim.look(10 * SEC)
    const { windows } = sim.state('ssh-wsl')!.ssh!
    assert.match(windows!, /^ssh-[0-9a-f]{12}$/)
    assert.deepEqual([await sim.ids(), sim.state(windows!)?.ssh?.wsl, sim.state(windows!)?.host.platform], [['local', windows, 'ssh-wsl'].sort(), 'ssh-wsl', 'win32'])
    assert.deepEqual((await sim.ask<SshSetup>('fleet.ssh')).chosen, [{ id: 'ssh-wsl', alias: 'build-box', windows }])
    // The WSL goes on with the connection that it had.
    assert.deepEqual([sim.count('made wsl'), sim.count('closed wsl')], [1, 0])
    await sim.end()
  })

  test('of a WSL that is there: not of another host, nor of one that has not been read', async () => {
    const sim = await fleet({ on: false })
    sim.is.wsl.release = '6.8.0-generic'
    sim.is.wsl.hostname = 'server'
    assert.deepEqual(await sim.ask('fleet.sshWindows', { id: 'nobody', on: true }), { ok: false })
    await sim.look(10 * SEC)
    assert.deepEqual([await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: true }), await sim.ask('fleet.sshWindows', { id: 'local', on: true })], [{ ok: false }, { ok: false }])
    assert.equal(sim.count('made windows'), 0)
    await sim.end()
  })

  test('as the host is added, too, when the test says that it is a WSL', async () => {
    const release = { wsl: WSL_RELEASE, linux: '6.8.0-generic' }
    for (const [alias, isWsl] of [['wsl', true], ['linux', false]] as const) {
      const { files, store } = fakeStore()
      const reader = (): RemoteReader => ({ read: async () => [{ line: encodeBeacon(localSample({ release: release[alias] }), { run: 'r', seq: 1, intervalMs: 5_000 })! }], adapters: async () => [], close: () => undefined })
      const hosts = new SshHosts({ reader, windowsReader: reader, aliases: async () => [], before: () => null }, store)
      const test = await hosts.test(null, { alias }, null)
      assert.equal(test.ok && test.wsl, isWsl || undefined)
      assert.equal(await hosts.save(null, { alias }, false, '', true), 'kept')
      const [[id, kept]] = Object.entries((files.storage.sshHosts as { hosts: Record<string, { windows?: string }> }).hosts) as [[string, { windows?: string }]]
      assert.equal(kept.windows !== undefined, isWsl)
      // Saved again without a word of it, it stays; and with one, it goes.
      await hosts.test(id, { alias, port: 2222 }, null)
      await hosts.save(id, { alias, port: 2222 }, false)
      assert.equal(hosts.keptAs(id)?.windows, kept.windows)
      await hosts.save(id, { alias, port: 2222 }, false, '', false)
      assert.deepEqual([hosts.keptAs(id)?.windows, hosts.readers.size], [undefined, 1])
    }
  })

  test('and what is not right in what was kept of it is left out, and nothing else', async () => {
    const { store } = fakeStore({ sshHosts: { rev: 1, hosts: { a: { alias: 'one', windows: 'ssh-w1' }, b: { alias: 'two', windows: 'ssh-w1' }, c: { alias: 'three', windows: 'a' }, d: { alias: 'four', windows: 7 }, e: { alias: 'five', windows: '-x' }, 'ssh-f': { alias: 'six' }, g: { alias: 'seven', windows: 'ssh-f' } } } })
    const reader = (): RemoteReader => ({ read: async () => [], adapters: async () => [], close: () => undefined })
    const hosts = new SshHosts({ reader, windowsReader: reader, aliases: async () => [], before: () => null }, store)
    await hosts.load()
    assert.deepEqual((await hosts.setup()).chosen.map(({ id, windows }) => [id, windows]), [['a', 'ssh-w1'], ['b', undefined], ['c', undefined], ['d', undefined], ['e', undefined], ['ssh-f', undefined], ['g', undefined]])
    assert.deepEqual([...hosts.readers.keys()].sort(), ['a', 'b', 'c', 'd', 'e', 'g', 'ssh-f', 'ssh-w1'])
  })
})

describe('it is another host', () => {
  test('with its own history, traffic, name and alerts, though both are called the same', async () => {
    const sim = await fleet()
    await sim.look(TWIN_LOOK_MS + 10 * SEC)
    assert.deepEqual([sim.state('ssh-wsl')?.host.hostname, sim.state('ssh-win')?.host.hostname], ['desk', 'desk'])
    assert.deepEqual([sim.state('ssh-wsl')?.host.cores, sim.state('ssh-win')?.host.cores], [8, 16])
    assert.deepEqual(await sim.ask('fleet.rename', { id: 'ssh-win', name: 'Big one' }), { ok: true })
    const { machines } = await sim.ask<FleetSnapshot>('fleet.snapshot')
    assert.deepEqual(['ssh-wsl', 'ssh-win'].map((id) => machines.find((machine) => machine.id === id)).map((machine) => [machine?.called, machine!.history.t.length > 3]), [[undefined, true], ['Big one', true]])
    // One moves five times what the other does.
    const moved = await Promise.all(['ssh-wsl', 'ssh-win'].map(async (id) => (await sim.ask<{ traffic: { days: number[][] } }>('fleet.traffic', { id })).traffic.days[0]![1]!))
    assert.equal(moved[1], 5 * moved[0]!)
    // Each tells of its own disk, and which it is.
    assert.deepEqual(sim.shown, [])
    sim.is.windows.free = 18
    await sim.look(10 * SEC)
    assert.deepEqual(sim.shown, [{ title: 'desk', body: 'Its disk is nearly full: 18 GB free of 1.0 TB' }])
    sim.is.wsl.free = 5
    await sim.look(10 * SEC)
    assert.deepEqual(sim.shown.slice(1).map(({ title }) => title), ['desk (WSL)'])
    // Nothing of how they are connected to is where others can read it.
    assert.ok(sim.logs().some((line) => line.includes('alert about ssh-win sent')))
    assert.equal(/.{0,60}build-box/.exec(JSON.stringify([sim.logs(), sim.shown]))?.[0], undefined)
    await sim.end()
  })

  test('with the same id when this starts again', async () => {
    const sim = await fleet()
    await sim.look(MIN)
    await sim.end()
    const { storage } = sim.host.data()
    const again = await fleet({ storage: storage as Record<string, unknown> })
    await again.look(10 * SEC)
    assert.deepEqual(await again.ids(), ['local', 'ssh-win', 'ssh-wsl'])
    const { traffic } = again.kept()
    assert.ok(traffic?.['ssh-win'])
    await again.end()
  })

  test('that cannot be connected to in any other way', async () => {
    const sim = await fleet()
    await sim.look(10 * SEC)
    await assert.rejects(sim.ask('fleet.testSsh', { id: 'ssh-win', alias: 'other' }))
    await assert.rejects(sim.ask('fleet.saveSsh', { id: 'ssh-win', alias: 'other' }))
    assert.deepEqual(await sim.ask('fleet.removeSsh', { id: 'ssh-win' }), { ok: false })
    assert.deepEqual(await sim.ids(), ['local', 'ssh-win', 'ssh-wsl'])
    await sim.end()
  })

  test('and when it fails the WSL does not, nor the other way round; and it is tried at once when its WSL is back', async () => {
    const sim = await fleet()
    await sim.look(10 * SEC)
    sim.problem.windows = 'no-powershell'
    await sim.look(20 * SEC)
    assert.deepEqual([sim.state('ssh-win')?.ssh?.problem, sim.state('ssh-win')?.online, sim.state('ssh-wsl')?.ssh?.problem, sim.state('ssh-wsl')?.tier], ['no-powershell', false, null, 'full'])
    // Tried as seldom as any host that needs somebody to do something.
    const tries = sim.count('read windows')
    await sim.look(4 * MIN)
    assert.equal(sim.count('read windows'), tries)
    sim.problem.windows = null
    sim.problem.wsl = 'no-answer'
    await sim.look(MIN)
    assert.equal(sim.state('ssh-wsl')?.ssh?.problem, 'no-answer')
    sim.problem.wsl = null
    sim.problem.windows = null
    await sim.ask('fleet.retry', { id: 'ssh-wsl' })
    await sim.look(3 * SEC)
    assert.deepEqual([sim.state('ssh-wsl')?.ssh?.problem, sim.state('ssh-win')?.ssh?.problem, sim.state('ssh-win')?.tier], [null, null, 'full'])
    await sim.end()
  })
})

describe('while its WSL cannot be read', () => {
  test('it is not tried, says the same, and is read as soon as the WSL is', async () => {
    const sim = await fleet({ wrong: 'denied' })
    await sim.look(3 * MIN)
    const [wsl, windows] = [sim.state('ssh-wsl')!, sim.state('ssh-win')!]
    assert.deepEqual([windows.online, windows.ssh?.problem, windows.ssh?.retryAt, windows.ssh?.wsl], [false, 'denied', wsl.ssh?.retryAt, 'ssh-wsl'])
    assert.equal(sim.count('read windows'), 0)
    assert.equal(JSON.stringify(sim.logs()).split(': denied').length - 1, sim.count('read wsl'), 'and it is in the log once each time')
    // Whichever of the two the person tries again.
    sim.problem.wsl = null
    await sim.ask('fleet.retry', { id: 'ssh-win' })
    await sim.look(3 * SEC)
    assert.deepEqual([sim.state('ssh-wsl')?.tier, sim.state('ssh-win')?.tier], ['full', 'full'])
    await sim.end()
  })

  test('that is no failure of its own: it is left alone for no longer later on', async () => {
    const sim = await fleet()
    await sim.look(10 * SEC)
    sim.problem.wsl = sim.problem.windows = 'no-answer'
    const tries = sim.count('read windows')
    await sim.look(60 * MIN)
    assert.equal(sim.count('read windows'), tries + 1)
    sim.problem.wsl = null
    await sim.ask('fleet.retry', { id: 'ssh-wsl' })
    await sim.look(3 * SEC)
    assert.equal(sim.count('read windows'), tries + 2)
    sim.problem.windows = null
    await sim.look(MIN)
    assert.equal(sim.state('ssh-win')?.tier, 'full')
    await sim.end()
  })
})

describe('it goes with its WSL', () => {
  const kept = { traffic: { 'ssh-win': { days: [[20_000, 5, 5]], from: null }, 'ssh-wsl': { days: [[20_000, 5, 5]], from: null } }, disksTold: { 'ssh-win': ['main'], 'ssh-wsl': ['main'] } }

  test('and when the person does not want it any more, with all that was kept of it, and only of it', async () => {
    const sim = await fleet({ storage: kept })
    await sim.look(10 * SEC)
    await sim.ask('fleet.rename', { id: 'ssh-win', name: 'Big one' })
    await sim.ask('fleet.rename', { id: 'ssh-wsl', name: 'Small one' })
    assert.deepEqual(await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: false }), { ok: true })
    assert.deepEqual([sim.count('closed windows'), sim.state('ssh-wsl')?.ssh?.windows], [1, undefined], 'and its WSL says so at once')
    await sim.look(6 * MIN)
    assert.deepEqual([await sim.ids(), sim.count('made wsl'), sim.count('closed wsl')], [['local', 'ssh-wsl'], 1, 0])
    const { sshHosts, traffic, disksTold } = sim.kept()
    assert.deepEqual([sshHosts.names, 'windows' in sshHosts.hosts['ssh-wsl']!, Object.keys(traffic!).sort().includes('ssh-win'), Object.keys(disksTold!)], [{ 'ssh-wsl': 'Small one' }, false, false, []], 'and the disk of the WSL has room to spare')
    assert.ok(traffic!['ssh-wsl'])
    // Asked for again, it is another one.
    await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: true })
    assert.notEqual(sim.state('ssh-wsl')?.ssh?.windows, 'ssh-win')
    await sim.end()
  })

  test('and it can be asked for again at once, also of a WSL that has not been read since Orca started', async () => {
    const sim = await fleet({ storage: kept, wrong: 'denied' })
    assert.equal(sim.state('ssh-wsl')?.host.wsl, undefined)
    for (const on of [false, true, false, true]) assert.deepEqual(await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on }), { ok: true }, String(on))
    assert.equal(typeof (await sim.ask<SshSetup>('fleet.ssh')).chosen[0]!.windows, 'string')
    await sim.end()
  })

  test('also when that one is taken out', async () => {
    const sim = await fleet({ storage: kept })
    await sim.look(10 * SEC)
    await sim.ask('fleet.rename', { id: 'ssh-win', name: 'Big one' })
    assert.deepEqual(await sim.ask('fleet.removeSsh', { id: 'ssh-wsl' }), { ok: true })
    assert.deepEqual([sim.count('closed windows'), sim.count('closed wsl')], [1, 1])
    const reads = sim.done.length
    await sim.look(6 * MIN)
    assert.deepEqual([await sim.ids(), sim.done.length], [['local'], reads])
    const { sshHosts, traffic, disksTold } = sim.kept()
    assert.deepEqual([sshHosts.hosts, sshHosts.names, Object.keys(traffic ?? {}).filter((id) => id !== 'local'), disksTold], [{}, undefined, [], {}])
    await sim.end()
  })

  test('and it is that of the paired host that its WSL is said to be, with all that it had', async () => {
    const { store } = fakeStore({ sshHosts: { rev: 1, hosts: { 'env-b': { alias: 'other', windows: 'ssh-w2' }, 'env-a': { alias: 'build' }, 'ssh-1': { alias: 'box', only: true, windows: 'ssh-w1' }, 'ssh-2': { alias: 'pc', only: true, windows: 'ssh-w3' } }, names: { 'ssh-w1': 'One', 'ssh-w2': 'Two', 'ssh-w3': 'Three' } } })
    const open = new Set<number>()
    let made = 0
    const reader = (): RemoteReader => {
      const own = (made += 1)
      open.add(own)
      return { read: async () => [], adapters: async () => [], close: () => void open.delete(own) }
    }
    const gone: string[] = []
    const hosts = new SshHosts({ reader, windowsReader: reader, aliases: async () => [], before: () => null }, store, { onGone: (id) => gone.push(id) })
    await hosts.load()
    // One that had none has it from now on; and one that had its own keeps that.
    assert.deepEqual([await hosts.join('ssh-1', 'env-a'), await hosts.join('ssh-2', 'env-b')], [true, true])
    assert.deepEqual([hosts.keptAs('env-a')?.windows, hosts.keptAs('env-b')?.windows, hosts.keptAs('ssh-w1')?.wsl], ['ssh-w1', 'ssh-w2', 'env-a'])
    assert.deepEqual([[...hosts.readers.keys()].sort(), open.size, gone], [['env-a', 'env-b', 'ssh-w1', 'ssh-w2'], 4, ['ssh-1', 'ssh-2', 'ssh-w3']])
    assert.deepEqual(['ssh-w1', 'ssh-w2', 'ssh-w3'].map((id) => hosts.calledAs(id)), ['One', 'Two', undefined])
  })
})

describe('in the status bar', () => {
  /** The hosts that the person has chosen for it, as they are kept. */
  const inBar = (sim: Awaited<ReturnType<typeof fleet>>) => sim.host.data().settings[STATUS_BAR_HOSTS]
  const chosen = (...hosts: BarHost[]) => ({ [STATUS_BAR]: 'local', [STATUS_BAR_HOSTS]: hosts })
  const own: BarHost = { id: 'local' }
  const windows: BarHost = { id: 'ssh-win', name: 'big', gpu: true }

  test('it stays while it only does not answer, and goes when it goes for good', async () => {
    const sim = await fleet({ settings: chosen(windows, own) })
    await sim.look(10 * SEC)
    sim.problem.wsl = sim.problem.windows = 'no-answer'
    await sim.look(10 * MIN)
    assert.deepEqual([sim.state('ssh-win')?.online, inBar(sim)], [false, [windows, own]])
    await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: false })
    assert.deepEqual(inBar(sim), [own])
    await sim.end()
  })

  test('it goes with its WSL, both at once', async () => {
    const sim = await fleet({ settings: chosen({ id: 'ssh-wsl' }, windows) })
    await sim.look(10 * SEC)
    await sim.ask('fleet.removeSsh', { id: 'ssh-wsl' })
    assert.deepEqual(inBar(sim), [])
    await sim.end()
  })

  test('once it is known to be a host that was there already, it is that one that is there, once', async () => {
    const twin = { local: { hostname: 'DESK', cores: 16 } }
    for (const [settings, after] of [[chosen(windows), [{ ...windows, id: 'local' }]], [chosen(own, windows), [own]]] as const) {
      const sim = await fleet({ ...twin, settings })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([sim.state('ssh-wsl')?.ssh?.windows, inBar(sim)], ['local', after])
      // Without its Windows it is as it was.
      await sim.ask('fleet.sshWindows', { id: 'ssh-wsl', on: false })
      assert.deepEqual(inBar(sim), after)
      await sim.end()
    }
  })
})

describe('it is never there twice', () => {
  /** Of which hosts something was told. */
  const told = (sim: Awaited<ReturnType<typeof fleet>>) => sim.shown.map(({ title }) => title)
  const twins: [what: string, options: Parameters<typeof fleet>[0], id: string][] = [
    ['this computer', { local: { hostname: 'DESK', cores: 16 } }, 'local'],
    ['a paired host with the plugin', { paired: {} }, 'env-a'],
    // Its log is of another hour, and what it says is put in this one's.
    ['a paired host whose clock is an hour ahead', { paired: {}, clock: 60 * MIN }, 'env-a']
  ]
  for (const [what, options, id] of twins) {
    test(`when it is ${what}: it is not read, and its WSL says which it is`, async () => {
      const sim = await fleet(options)
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([(await sim.ids()).includes('ssh-win'), sim.state('ssh-wsl')?.ssh?.windows], [false, id])
      const reads = sim.count('read windows')
      assert.ok(reads < 10 && sim.count('closed windows') > 0, `${reads}`)
      // It is told of its disk once, and not by both.
      sim.is.windows.free = sim.is.local.free = 18
      if (sim.is.paired) sim.is.paired.free = 18
      await sim.look(2 * MIN)
      assert.equal(sim.count('read windows'), reads)
      assert.equal(sim.shown.filter(({ body }) => body.includes('18 GB')).length, sim.is.paired ? 2 : 1, JSON.stringify(sim.shown))
      await sim.end()
    })
  }

  test('and it is told of its disk once, however late its WSL answers or the other one turns up', async () => {
    const own = { hostname: 'DESK', cores: 16, free: 18 }
    // The WSL is still starting; and it goes, and comes back to a paired host that was not there before.
    const late = await fleet({ wrong: 'no-answer', local: own })
    late.is.windows.free = 18
    await late.look(2 * MIN)
    late.problem.wsl = null
    await late.look(6 * MIN)
    assert.deepEqual([(await late.ids()).includes('ssh-win'), told(late)], [false, ['this one']])
    await late.end()

    const sim = await fleet({ paired: { free: 18 }, down: true })
    await sim.look(MIN)
    assert.equal((await sim.ids()).includes('ssh-win'), true)
    sim.problem.wsl = sim.problem.windows = 'no-answer'
    await sim.look(MIN)
    sim.is.windows.free = 18
    sim.down(false)
    await sim.look(6 * MIN)
    sim.problem.wsl = sim.problem.windows = null
    await sim.look(6 * MIN)
    assert.deepEqual([(await sim.ids()).includes('ssh-win'), told(sim)], [false, ['desk']])
    await sim.end()
  })

  test('nor does it tell of anything for a while, for the other one to say what it is', async () => {
    const sim = await fleet({ paired: { free: 18 }, down: true })
    sim.is.windows.free = 18
    await sim.look(TWIN_LOOK_MS - 10 * SEC)
    assert.deepEqual([sim.state('ssh-win')?.tier, sim.shown], ['full', []])
    sim.down(false)
    await sim.ask('fleet.retry', { id: 'env-a' })
    await sim.look(2 * MIN)
    assert.deepEqual([(await sim.ids()).includes('ssh-win'), told(sim)], [false, ['desk']])
    await sim.end()
    // With no other, it does.
    const alone = await fleet()
    alone.is.windows.free = 18
    await alone.look(TWIN_LOOK_MS + 10 * SEC)
    assert.deepEqual(told(alone), ['desk'])
    await alone.end()
  })

  test('one that is not the same in anything is there', async () => {
    for (const other of [{ hostname: 'other' }, { cores: 12 }, { memory: 32 }, { platform: 'linux', release: '6.8.0' }, { since: 65 * MIN }]) {
      const sim = await fleet({ paired: other })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([(await sim.ids()).includes('ssh-win'), sim.state('ssh-wsl')?.ssh?.windows, sim.state('ssh-win')?.ssh?.like], [true, 'ssh-win', undefined], JSON.stringify(other))
      await sim.end()
    }
  })

  test('and with a doubt it is there, and it is not said that it may be another: they cannot be made one', async () => {
    const sim = await fleet({ paired: {}, plugin: false })
    await sim.look(TWIN_LOOK_MS)
    assert.deepEqual([(await sim.ids()).includes('ssh-win'), sim.state('ssh-win')?.ssh?.like], [true, undefined])
    assert.deepEqual(await sim.ask('fleet.joinSsh', { id: 'ssh-win' }), { ok: false })
    await sim.end()
  })

  test('neither comes and goes for a reading that is missed; and it is there once the other has been gone for a while', async () => {
    const sim = await fleet({ paired: {} })
    await sim.look(TWIN_LOOK_MS)
    /** Whether it is in each of the snapshots of the next minutes. */
    const seen = async (minutes: number): Promise<boolean[]> => {
      const all: boolean[] = []
      for (let i = 0; i < minutes * 6; i += 1) {
        await sim.look(10 * SEC)
        all.push((await sim.ids()).includes('ssh-win'))
      }
      return all
    }
    for (let i = 0; i < 3; i += 1) {
      sim.down(true)
      assert.deepEqual([...new Set(await seen(2))], [false])
      sim.down(false)
      assert.deepEqual([...new Set(await seen(3))], [false])
    }
    sim.down(true)
    const after = await seen(TWIN_HOLD_MS / MIN + 2)
    assert.deepEqual([after.at(-1), after.filter((there, i) => there !== after[i - 1]).length], [true, 2], 'once')
    assert.deepEqual([sim.state('ssh-win')?.tier, sim.state('ssh-wsl')?.ssh?.windows], ['full', 'ssh-win'])
    sim.down(false)
    await seen(6)
    assert.deepEqual([(await sim.ids()).includes('ssh-win'), sim.state('ssh-wsl')?.ssh?.windows], [false, 'env-a'])
    await sim.end()
  })
})
