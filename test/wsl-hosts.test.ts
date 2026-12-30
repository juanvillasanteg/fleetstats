// The WSLs of this Windows as hosts of the fleet (src/ssh-hosts.ts, src/poller.ts, src/monitor.ts): only those that the
// person turns on, which are quiet while they are off, and are there once however many ways there are to them. When one is
// come into and left is in wsl-reader.test.ts. The whole worker runs here, with invented hosts, by a clock that is moved on.
import { assert, describe, test } from 'orca/testing'
import { encodeBeacon } from '../src/beacon.ts'
import type { FleetSnapshot, LocalSample, SshSetup, WslProblem, WslSetup } from '../src/model.ts'
import { TWIN_HOLD_MS, TWIN_LOOK_MS } from '../src/poller.ts'
import { SshHosts, type SshEvents } from '../src/ssh-hosts.ts'
import { sshReader, type RemoteReader } from '../src/ssh.ts'
import { STATUS_BAR_HOSTS, type BarHost } from '../src/status-bar-shows.ts'
import { realSsh } from '../src/worker.ts'
import { WslFailure, Wsls } from '../src/wsl.ts'
import { DEBIAN, FakeWindows, UBUNTU } from './fake-wsl.ts'
import { inStatusBar, MIN, mountFleet, SEC } from './fleet.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, fakeStore, FakeTime, isEnvList, localSample, machineOf, okResult } from './helpers.ts'

const GIB = 2 ** 30
/** The marks of two WSLs. */
const [ONE, TWO] = ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']

/** What a WSL of this Windows says of itself: all but its mark and its system is the same in each. */
type Is = { hostname: string; cores: number; memory: number; since: number; used: number; wslId?: string; system: string; release: string }
const WSL: Is = { hostname: 'desk', cores: 8, memory: 16, since: 5 * MIN, used: 50, wslId: ONE, system: 'Example Linux 12', release: '6.6.0-microsoft-standard-WSL2' }

type Options = {
  chosen?: Record<string, object>
  storage?: Record<string, unknown>
  settings?: Record<string, unknown>
  /** A paired host, with the plugin or without it, and one over SSH. */
  paired?: Partial<Is> | null
  plugin?: boolean
  overSsh?: Partial<Is> | null
  /** The other WSL of this Windows. */
  debian?: Partial<Is>
  /** It is no Windows. */
  isOther?: boolean
  /** Why some are not read at first. */
  wrong?: Record<string, WslProblem | null>
  /** How long Orca takes to say which hosts it has, the first time. */
  isLate?: number
}
/** What each host says of the WSL that it is: one that is only there for having been chosen here is read, or not, from here. */
const IS_UBUNTU = { windows: 'local', distro: UBUNTU, name: 'Ubuntu' }
const READ = { ...IS_UBUNTU, only: true as const, problem: null, retryAt: null }
const UBUNTU_CHOSEN = { 'ssh-u': { distro: { id: UBUNTU, name: 'Ubuntu' }, only: true, name: null } }

/** A worker on a Windows with two WSLs, Ubuntu and Debian. `why`: why each is not read, or null. */
async function fleet({ chosen = {}, storage = {}, settings = {}, paired = null, plugin = true, overSsh = null, debian = {}, isOther = false, wrong = {}, isLate = 0 }: Options = {}) {
  const time = new FakeTime()
  const start = time.now()
  const why: Record<string, WslProblem | null> = { [UBUNTU]: null, [DEBIAN]: 'wsl-off', ...wrong }
  const is: Record<string, Is> = { [UBUNTU]: { ...WSL }, [DEBIAN]: { ...WSL, wslId: TWO, ...debian }, 'env-a': { ...WSL, ...paired }, 'ssh-1': { ...WSL, ...overSsh } }
  const world = { distros: [{ id: UBUNTU, name: 'Ubuntu' }, { id: DEBIAN, name: 'Debian' }], /** Windows does not say which there are. */ isMute: false, problem: null as WslSetup['problem'] | null, down: new Set<string>(), localPrepares: 0, /** It takes a moment to know which WSLs are on. */ isSlow: false }
  const done: { at: number; what: string }[] = []
  const note = (what: string): void => void done.push({ at: time.now(), what })
  const sampleOf = ({ hostname, cores, memory, since, used, wslId, system, release }: Is): LocalSample =>
    localSample({ t: time.now(), hostname, cores, release, uptimeSec: Math.round((time.now() - start + since) / 1_000), memory: { total: memory * GIB, free: (memory * GIB * (100 - used)) / 100 }, cpu: { total: 10, perCore: Array.from({ length: cores }, () => 10) }, about: { system }, ...(wslId && { wslId }), system: { net: null, disk: null, gpu: null, battery: null } })
  const reader = (of: string): RemoteReader => {
    note(`made ${of}`)
    let seq = 0
    return {
      read: async () => {
        note(`read ${of}`)
        if (world.isSlow && of !== 'ssh-1') await new Promise<void>((resolve) => time.setTimeout(resolve, 50))
        const problem = why[of]
        if (problem) throw new WslFailure(problem, 'no')
        const sample = sampleOf(is[of]!)
        return [{ line: encodeBeacon(sample, { run: `run-${of}`, seq: (seq += 1), intervalMs: 5_000 })!, counted: { who: of, netCount: { of: 'eth0', rx: seq * 1_000_000, tx: 0, at: seq }, uptimeSec: sample.uptimeSec } }]
      },
      adapters: async () => [],
      hurry: () => note(`hurry ${of}`),
      close: () => note(`closed ${of}`)
    }
  }
  const lines: { ts: string; line: string }[] = []
  const cli = new FakeCli(time, (args) => {
    if (isEnvList(args) && time.now() - start < isLate) return errorResult('runtime_unavailable', 'not yet')
    if (isEnvList(args)) return okResult(envelope({ environments: paired && !world.down.has('unpaired') ? [{ id: 'env-a', name: 'desk', runtimeId: 'rt-a' }] : [] }))
    const own = machineOf(args) !== 'env-a'
    if (!own && world.down.has('env-a')) return errorResult('unreachable', 'no answer')
    const { cores, memory } = is['env-a']!
    if (args[0] === 'diagnostics') return okResult(own ? diagnosticsFor({ collectedAt: time.now() }) : diagnosticsFor({ collectedAt: time.now(), cores }).replace(/"totalMemory":\d+/, `"totalMemory":${memory * GIB}`))
    if (args[1] === 'list') return okResult(envelope({ plugins: !own && plugin ? [{ pluginKey: 'example.fleetstats', status: 'running' }] : [] }))
    if (args[1] !== 'logs') return okResult(envelope(null))
    lines.push({ ts: String(time.now()), line: encodeBeacon(sampleOf(is['env-a']!), { run: 'run-p', seq: lines.length + 1, intervalMs: 5_000 })! })
    return okResult(envelope({ lines: lines.slice(-50) }))
  })
  const mounted = await mountFleet({
    time, cli, settings, platform: isOther ? 'linux' : 'win32', prepare: () => (world.localPrepares += 1),
    sample: () => localSample({ t: time.now(), hostname: 'desk', platform: isOther ? 'linux' : 'win32', release: '10.0.26100', cores: 16, uptimeSec: Math.round((time.now() - start) / 1_000) + 3_600 }),
    storage: { sshHosts: { rev: 1, hosts: { ...chosen, ...(overSsh && { 'ssh-1': { alias: 'build-box', only: true, name: 'desk' } }) } }, ...storage },
    ssh: {
      reader: () => reader('ssh-1'), aliases: async () => ['build-box'], before: () => null, windowsReader: () => reader('windows'),
      ...(!isOther && {
        wsls: {
          distros: async () => (note('distros'), world.isMute ? null : world.distros),
          list: async () => (note('list'), { ...(world.problem && { problem: world.problem }), distros: world.distros.map((one) => ({ ...one, running: why[one.id] === null })) }),
          stop: () => note('stop'),
          reader
        }
      })
    }
  })
  return {
    ...mounted, time, is, why, world, done,
    /** What was said in each alert. */
    told: () => mounted.shown.map(({ title, body }) => `${title}: ${body}`),
    list: () => mounted.ask<WslSetup>('fleet.wsls'),
    count: (what: string, from = 0) => done.filter((one) => one.what === what && one.at >= from).length,
    kept: () => mounted.host.data().storage as { sshHosts: { hosts: Record<string, object>; names?: object }; traffic?: Record<string, unknown> }
  }
}

describe('none is read until the person turns it on', () => {
  test('nor is anything asked of WSL, but for the list when the panel wants it', async () => {
    const sim = await fleet()
    await sim.look(MIN)
    await sim.wait(5 * MIN)
    assert.deepEqual([sim.done, await sim.ids()], [[], ['local']])
    assert.deepEqual(await sim.list(), { distros: [{ distro: UBUNTU, name: 'Ubuntu', running: true }, { distro: DEBIAN, name: 'Debian', running: false }] })
    assert.deepEqual(sim.done.map(({ what }) => what), ['list'])
    await sim.look(MIN)
    assert.equal(sim.done.length, 1, 'to look at it chooses none')
    await sim.end()
  })

  test('each by itself; and it is one more host, that hangs from this one', async () => {
    const sim = await fleet()
    const { ok, id } = await sim.ask<{ ok: boolean; id: string }>('fleet.setWsl', { distro: UBUNTU, on: true })
    assert.ok(ok)
    await sim.look(TWIN_LOOK_MS)
    assert.deepEqual(await sim.ids(), ['local', id].sort())
    const state = sim.state(id)!
    assert.deepEqual([state.name, state.kind, state.online, state.tier, state.host.wsl, state.wsl, state.ssh], ['Ubuntu', 'remote', true, 'full', true, READ, undefined])
    assert.deepEqual([sim.count(`made ${DEBIAN}`), (await sim.list()).distros.map(({ host }) => host)], [0, [id, undefined]])
    // Turned on again it is the same one. And it is none of those over SSH.
    assert.deepEqual(await sim.ask('fleet.setWsl', { distro: UBUNTU, on: true }), { ok: true, id })
    assert.deepEqual([sim.count(`made ${UBUNTU}`), (await sim.ask<SshSetup>('fleet.ssh')).chosen], [1, []])
    assert.deepEqual(sim.kept().sshHosts.hosts, { [id]: { distro: { id: UBUNTU, name: 'Ubuntu' }, only: true, name: null } })
    await sim.end()
    // It is there when this starts again.
    const again = await fleet({ storage: sim.host.data().storage as Record<string, unknown> })
    await again.look(10 * SEC)
    assert.deepEqual([await again.ids(), again.state(id)?.online], [['local', id].sort(), true])
    await again.end()
  })

  test('only one that there is, by the name that Windows says and not what is sent', async () => {
    const sim = await fleet()
    for (const distro of ['Ubuntu', '--shutdown', '6f0f4e8a-0000-4000-8000-00000000dead', 7, undefined]) assert.deepEqual(await sim.ask('fleet.setWsl', { distro, on: true } as object), { ok: false, why: 'gone' }, String(distro))
    assert.deepEqual([sim.done.filter(({ what }) => what !== 'distros'), await sim.ids()], [[], ['local']])
    await sim.end()
  })

  test('and when Windows does not say which there are, it is not said that it is gone: it can be tried again', async () => {
    const sim = await fleet()
    sim.world.isMute = true
    assert.deepEqual([await sim.ask('fleet.setWsl', { distro: UBUNTU, on: true }), await sim.ids()], [{ ok: false }, ['local']])
    sim.world.isMute = false
    assert.equal((await sim.ask<{ ok: boolean }>('fleet.setWsl', { distro: UBUNTU, on: true })).ok, true)
    // One that was chosen can be taken out all the same.
    sim.world.isMute = true
    assert.deepEqual([await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false }), await sim.ids()], [{ ok: true }, ['local']])
    await sim.end()
  })

  test('and once it is turned off it is gone, with all that was kept of it', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN, storage: { traffic: { 'ssh-u': { days: [[20_000, 5, 5]], from: null } } }, settings: inStatusBar({ id: 'ssh-u' }, { id: 'local' }) })
    await sim.look(MIN)
    await sim.ask('fleet.rename', { id: 'ssh-u', name: 'Small one' })
    assert.deepEqual(await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false }), { ok: true })
    assert.equal(sim.count(`closed ${UBUNTU}`), 1)
    const from = sim.time.now() + 1
    await sim.look(6 * MIN)
    assert.deepEqual([sim.count(`read ${UBUNTU}`, from), await sim.ids()], [0, ['local']])
    const { sshHosts, traffic } = sim.kept()
    assert.deepEqual([sshHosts.hosts, sshHosts.names, traffic?.['ssh-u'], sim.host.data().settings[STATUS_BAR_HOSTS]], [{}, undefined, undefined, [{ id: 'local' }]])
    assert.deepEqual(await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false }), { ok: true }, 'it is off already')
    await sim.end()
  })

  test('it can be connected to in no other way, and has no Windows but this one', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN })
    await sim.look(10 * SEC)
    await assert.rejects(sim.ask('fleet.testSsh', { id: 'ssh-u', alias: 'other' }))
    await assert.rejects(sim.ask('fleet.saveSsh', { id: 'ssh-u', alias: 'other' }))
    assert.deepEqual(await sim.ask('fleet.sshWindows', { id: 'ssh-u', on: true }), { ok: false })
    assert.equal(sim.count('made windows'), 0)
    await sim.end()
  })

  test('where there is no Windows there is nothing to offer, and nothing is asked', async () => {
    const sim = await fleet({ isOther: true })
    await sim.look(MIN)
    assert.deepEqual([await sim.list(), await sim.ask('fleet.setWsl', { distro: UBUNTU, on: true }), sim.done], [{ distros: [] }, { ok: false, why: 'gone' }, []])
    await sim.end()
  })
})

describe('one that is off, or that nobody is using', () => {
  for (const problem of ['wsl-off', 'wsl-idle'] as const) {
    test(`is only that (${problem}): no alert, nothing in the log, and it is back by itself as soon as it is on`, async () => {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN })
      // Short of memory as it goes, which is when one that does not answer is told of.
      sim.is[UBUNTU]!.used = 93
      await sim.look(MIN)
      const [alerts, lines] = [sim.shown.length, sim.logs().length]
      sim.why[UBUNTU] = problem
      await sim.look(MIN)
      const state = sim.state('ssh-u')!
      assert.deepEqual([state.online, state.status, state.lost, state.wsl], [false, 'offline', undefined, { ...READ, problem }])
      await sim.look(4 * MIN)
      await sim.wait(10 * MIN)
      assert.equal(sim.shown.length, alerts)
      assert.deepEqual(sim.logs().slice(lines).filter((line) => !line.includes('FLEETMON1')), [])
      // However long it has been so, it is seen soon: with the panel closed too, and at once with one that opens.
      const from = sim.time.now()
      await sim.wait(3 * MIN)
      assert.ok(sim.count(`read ${UBUNTU}`, from) >= 3)
      sim.why[UBUNTU] = null
      await sim.look(6 * SEC)
      assert.deepEqual([sim.state('ssh-u')?.online, sim.state('ssh-u')?.wsl?.problem], [true, null])
      await sim.end()
    })
  }

  test('nor is one that the status bar has read without end, once its last reading is old', async () => {
    for (const problem of ['wsl-off', 'wsl-idle'] as const) {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, settings: inStatusBar({ id: 'ssh-u' }) })
      sim.world.isSlow = true
      await sim.wait(MIN)
      sim.why[UBUNTU] = problem
      await sim.wait(MIN)
      const from = sim.time.now()
      await sim.wait(5 * MIN)
      const reads = sim.count(`read ${UBUNTU}`, from)
      assert.ok(reads >= 4 && reads <= 6, `${problem}: ${reads} in five minutes`)
      await sim.end()
    }
  })

  test('is not read more often than any other, nor holds up what the panel draws', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN })
    sim.why[UBUNTU] = 'wsl-off'
    await sim.look(10 * SEC)
    const from = sim.time.now()
    await sim.look(MIN)
    const reads = sim.count(`read ${UBUNTU}`, from)
    assert.ok(reads >= 10 && reads <= 13, `${reads}`)
    // At a slow pace all is drawn at once, when it has been read again: that does not wait for what there is not.
    for (let i = 0; i < 30; i += 1) {
      await sim.ask('fleet.heartbeat', { view: { id: null, intervalMs: 10 * SEC } })
      await sim.wait(SEC)
    }
    assert.equal(sim.poller().postAt(sim.time.now() - 8 * SEC), sim.time.now())
    await sim.end()
  })
})

describe('what is wrong with one', () => {
  for (const problem of ['wsl-gone', 'wsl-forbidden', 'wsl-no-interop'] as const) {
    test(`${problem} is said, tried less and less often, and nothing to this Windows or to any other host`, async () => {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, overSsh: { hostname: 'other', wslId: TWO } })
      sim.why[UBUNTU] = problem
      await sim.look(10 * SEC)
      const [prepares, tries] = [sim.world.localPrepares, sim.count(`read ${UBUNTU}`)]
      await sim.look(4 * MIN)
      const { wsl, online } = sim.state('ssh-u')!
      assert.deepEqual([wsl?.problem, online, wsl!.retryAt! > sim.time.now()], [problem, false, true])
      assert.equal(sim.count(`read ${UBUNTU}`), tries)
      assert.deepEqual([sim.state('local')?.online, sim.state('ssh-1')?.online, sim.state('ssh-1')?.tier], [true, true, 'full'])
      assert.ok(sim.world.localPrepares - prepares >= 4 * MIN / (5 * SEC) && sim.count('read ssh-1') > 40)
      // The person can have it tried, which also has it wait no longer by itself.
      sim.why[UBUNTU] = null
      await sim.ask('fleet.retry', { id: 'ssh-u' })
      await sim.look(3 * SEC)
      assert.deepEqual([sim.state('ssh-u')?.online, sim.count(`hurry ${UBUNTU}`)], [true, 1])
      await sim.end()
    })
  }

  test('one that is not in Windows any more is in the list, to be taken out; not while Windows does not say which are', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN })
    sim.world.distros.shift()
    assert.deepEqual(await sim.list(), { distros: [{ distro: DEBIAN, name: 'Debian', running: false }, { distro: UBUNTU, name: 'Ubuntu', host: 'ssh-u', gone: true }] })
    sim.world.distros.length = 0
    sim.world.problem = 'broken'
    assert.deepEqual(await sim.list(), { problem: 'broken', distros: [] })
    assert.deepEqual(await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false }), { ok: true })
    await sim.end()
  })

  test('that it stops is told as of any other host when it is not that it is off, and by its hostname', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN })
    sim.is[UBUNTU]!.used = 97
    await sim.look(MIN)
    sim.why[UBUNTU] = 'broken'
    await sim.look(2 * MIN)
    assert.deepEqual([sim.state('ssh-u')?.wsl?.problem, sim.state('ssh-u')?.lost !== undefined], ['broken', true])
    assert.ok(sim.shown.length >= 2 && sim.told().every((text) => text.includes('desk')), sim.told().join('\n'))
    // Neither its name nor its id in Windows is where others can read it: a paired computer, or a phone.
    const published = JSON.stringify([sim.logs(), sim.shown])
    assert.ok(published.includes('WSL ssh-u: broken') && published.includes('alert about ssh-u'))
    assert.equal(/.{0,60}(?:Ubuntu|6f0f4e8a)/.exec(published)?.[0], undefined)
    await sim.end()
  })
})

describe('it is there once', () => {
  const twins: [what: string, options: Options, id: string][] = [
    ['a paired host with the plugin', { paired: { hostname: 'renamed' } }, 'env-a'],
    ['a host over SSH', { overSsh: { hostname: 'renamed' } }, 'ssh-1']
  ]
  for (const [what, options, id] of twins) {
    test(`when it is ${what}: that one is read, and says that it is of this Windows`, async () => {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, ...options })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([await sim.ids(), sim.state(id)?.wsl], [['local', id].sort(), IS_UBUNTU])
      assert.equal(sim.state(id)?.ssh !== undefined, id === 'ssh-1', 'how it is read is as it was')
      assert.ok(sim.count(`closed ${UBUNTU}`) > 0)
      assert.deepEqual((await sim.list()).distros[0], { distro: UBUNTU, name: 'Ubuntu', running: true, host: 'ssh-u' })
      const from = sim.time.now()
      await sim.look(10 * MIN)
      assert.deepEqual([sim.count(`read ${UBUNTU}`, from), await sim.ids()], [0, ['local', id].sort()])
      // Turned off here, the other one stays as it was, and says no more that it is this one: at once.
      await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false })
      assert.deepEqual([sim.state(id)?.also, sim.state(id)?.wsl], [undefined, undefined])
      await sim.look(10 * SEC)
      assert.deepEqual([await sim.ids(), sim.state(id)?.wsl], [['local', id].sort(), undefined])
      await sim.end()
    })
  }

  /** `like`: with a paired one that may be the same, the person is asked. */
  const others: [what: string, options: Options, id: string, like?: string][] = [
    ['another WSL of this Windows, called the same and on since the same moment', { paired: { wslId: TWO } }, 'env-a'],
    ['the same over SSH', { overSsh: { wslId: TWO } }, 'ssh-1'],
    ['one with an earlier version, which says all the same but its mark', { paired: { wslId: undefined } }, 'env-a', 'env-a'],
    ['one over SSH that says no mark', { overSsh: { wslId: undefined } }, 'ssh-1'],
    ['a computer that is no WSL', { paired: { wslId: undefined, release: '6.8.0-generic', since: 60 * MIN } }, 'env-a']
  ]
  for (const [what, options, id, like] of others) {
    test(`and both are there when the other one is ${what}`, async () => {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, ...options })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([await sim.ids(), sim.state('ssh-u')?.wsl, sim.state(id)?.wsl, sim.state(id)?.ssh?.like], [['local', 'ssh-u', id].sort(), { ...READ, ...(like && { like }) }, undefined, undefined])
      await sim.end()
    })
  }

  test('also while that WSL is off for both, however long, and when it is on again', async () => {
    // Beside another host, that is read all the time.
    const sim = await fleet({ chosen: UBUNTU_CHOSEN, paired: {}, overSsh: { hostname: 'other', wslId: TWO } })
    sim.world.isSlow = true
    await sim.look(TWIN_LOOK_MS)
    sim.world.down.add('env-a')
    sim.why[UBUNTU] = 'wsl-off'
    const seen = new Set<string>()
    for (let i = 0; i < 2 * TWIN_HOLD_MS / MIN; i += 1) {
      await sim.look(MIN)
      seen.add((await sim.ids()).join())
    }
    assert.deepEqual([[...seen], sim.state('env-a')?.online], [['env-a,local,ssh-1'], false])
    // On again, it has another mark: in both.
    sim.is[UBUNTU]!.wslId = sim.is['env-a']!.wslId = 'cccccccccccccccc'
    sim.why[UBUNTU] = null
    sim.world.down.clear()
    await sim.ask('fleet.retry', { id: 'env-a' })
    await sim.look(MIN)
    assert.deepEqual([await sim.ids(), sim.state('env-a')?.tier], [['env-a', 'local', 'ssh-1'], 'full'])
    assert.equal(sim.done.filter(({ what }) => what.endsWith(UBUNTU)).at(-1)?.what, `closed ${UBUNTU}`, 'it is left to the other')
    const from = sim.time.now()
    await sim.look(3 * MIN)
    assert.equal(sim.count(`read ${UBUNTU}`, from), 0, 'and it is not read twice')
    await sim.end()
  })

  test('and it is read from here once the other way to it does not work, or is taken out', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN, paired: {} })
    await sim.look(TWIN_LOOK_MS)
    sim.world.down.add('env-a')
    await sim.look(TWIN_HOLD_MS + 2 * MIN)
    assert.deepEqual([await sim.ids(), sim.state('ssh-u')?.online], [['env-a', 'local', 'ssh-u'], true])
    sim.world.down.clear()
    await sim.look(6 * MIN)
    assert.deepEqual(await sim.ids(), ['env-a', 'local'])
    sim.why[UBUNTU] = 'wsl-off'
    sim.world.down.add('unpaired')
    await sim.look(2 * MIN)
    assert.deepEqual([await sim.ids(), sim.state('ssh-u')?.wsl?.problem], [['local', 'ssh-u'], 'wsl-off'])
    await sim.end()
  })

  /** The hosts that the person has chosen for the status bar, as they are kept, and what it says. */
  const inBar = (sim: Awaited<ReturnType<typeof fleet>>) => [sim.host.data().settings[STATUS_BAR_HOSTS], sim.says()]
  /** Lets time pass, and looks all the while that no host is there by itself and as another too. */
  async function lookOnce(sim: Awaited<ReturnType<typeof fleet>>, ms: number): Promise<void> {
    for (let left = ms; left > 0; left -= SEC) {
      await sim.look(SEC)
      const { machines } = await sim.ask<FleetSnapshot>('fleet.snapshot')
      const twice = machines.filter(({ id }) => machines.some(({ also }) => also?.includes(id))).map(({ id }) => id)
      assert.deepEqual(twice, [], `with ${left} ms left`)
    }
  }

  // The memory of a paired one is what Orca says of it.
  for (const [what, options, id, says] of [['a paired host', { paired: {} }, 'env-a', 'box 10% · 40%'], ['one over SSH', { overSsh: { used: 60 } }, 'ssh-1', 'box 10% · 60%']] as const) {
    test(`and in the status bar it is ${what} for as long as it is that one, and then itself again, with nothing kept of that`, async () => {
      const chosen: BarHost = { id: 'ssh-u', name: 'box', gpu: true }
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, ...options, settings: inStatusBar(chosen) })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual([await sim.ids(), sim.state(id)?.also, inBar(sim)], [['local', id].sort(), ['ssh-u'], [[chosen], says]])
      sim.world.down.add('env-a')
      sim.why['ssh-1'] = 'broken'
      await lookOnce(sim, TWIN_HOLD_MS + 2 * MIN)
      assert.deepEqual([sim.state('ssh-u')?.online, sim.state(id)?.online, sim.state(id)?.also, sim.state(id)?.wsl, inBar(sim)], [true, false, undefined, undefined, [[chosen], 'box 10% · 50%']])
      // And that one again.
      sim.world.down.clear()
      sim.why['ssh-1'] = null
      await sim.look(6 * MIN)
      assert.deepEqual([await sim.ids(), inBar(sim)], [['local', id].sort(), [[chosen], says]])
      await sim.end()
    })
  }

  test('there once too when both are chosen for it, and taken out it leaves its place to the other', async () => {
    const [here, there]: [BarHost, BarHost] = [{ id: 'ssh-u', name: 'box' }, { id: 'env-a' }]
    const [box, desk] = ['box 10% · 40%', 'desk 10% · 40%']
    const cases: [hosts: BarHost[], says: string, after: BarHost[], saysThen: string][] = [[[here, there], box, [there], desk], [[there, here], desk, [there], desk], [[here], box, [{ ...here, id: 'env-a' }], box]]
    for (const [hosts, says, after, saysThen] of cases) {
      const sim = await fleet({ chosen: UBUNTU_CHOSEN, paired: {}, settings: inStatusBar(...hosts) })
      await sim.look(TWIN_LOOK_MS)
      assert.deepEqual(inBar(sim), [hosts, says])
      await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false })
      await sim.look(10 * SEC)
      assert.deepEqual(inBar(sim), [after, saysThen])
      await sim.end()
    }
  })

  test('one that Orca has is never hidden as another, though that one answers before Orca says which it has', async () => {
    // The paired one was said to be the WSL that is read from here, and the same one is over SSH too.
    const sim = await fleet({ chosen: { 'env-a': UBUNTU_CHOSEN['ssh-u'] }, paired: {}, plugin: false, overSsh: {}, isLate: 20 * SEC })
    await sim.look(10 * SEC)
    assert.deepEqual([sim.poller().listed, await sim.ids(), sim.state('ssh-1')?.online], [false, ['env-a', 'local', 'ssh-1'], true])
    await sim.look(TWIN_LOOK_MS)
    assert.deepEqual([sim.poller().listed, await sim.ids(), sim.state('env-a')?.online], [true, ['env-a', 'local', 'ssh-1'], true])
    // The person is asked, as of any other over SSH.
    assert.equal(sim.state('ssh-1')?.ssh?.like, 'env-a')
    sim.why['ssh-1'] = 'broken'
    await sim.look(TWIN_HOLD_MS + MIN)
    assert.deepEqual([await sim.ids(), sim.state('env-a')?.online, sim.state('env-a')?.wsl?.problem], [['env-a', 'local', 'ssh-1'], true, null])
    await sim.end()
  })

  test('nor is it hidden any more once Orca has it, whoever it was taken for before', async () => {
    const sim = await fleet({ chosen: { 'env-a': UBUNTU_CHOSEN['ssh-u'] }, paired: {}, plugin: false, overSsh: {} })
    sim.world.down.add('unpaired')
    await sim.look(2 * MIN)
    // Without Orca it is one more that the person added, and there once.
    assert.deepEqual([await sim.ids(), sim.state('ssh-1')?.also], [['local', 'ssh-1'], ['env-a']])
    sim.world.down.clear()
    await lookOnce(sim, 2 * MIN)
    assert.deepEqual([await sim.ids(), sim.state('env-a')?.online, sim.state('ssh-1')?.also], [['env-a', 'local', 'ssh-1'], true, undefined])
    await sim.end()
  })

  test('nor does it tell of anything before it is known whether it is another', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN, overSsh: { used: 97 }, wrong: { 'ssh-1': 'broken' } })
    sim.is[UBUNTU]!.used = 97
    await sim.look(TWIN_LOOK_MS - 5 * SEC)
    assert.deepEqual([sim.state('ssh-u')?.online, sim.shown], [true, []])
    sim.why['ssh-1'] = null
    await sim.ask('fleet.retry', { id: 'ssh-1' })
    await sim.look(3 * MIN)
    assert.equal(sim.shown.length, 1, sim.told().join('\n'))
    await sim.end()
  })

  test('with a paired one that has no plugin, which cannot say it, the person is asked: once said, it is read as that one', async () => {
    const sim = await fleet({ chosen: UBUNTU_CHOSEN, paired: {}, plugin: false })
    await sim.look(MIN)
    assert.deepEqual([await sim.ids(), sim.state('ssh-u')?.wsl?.like], [['env-a', 'local', 'ssh-u'], 'env-a'])
    assert.deepEqual(await sim.ask('fleet.joinSsh', { id: 'ssh-u' }), { ok: true, id: 'env-a' })
    await sim.look(MIN)
    assert.deepEqual([await sim.ids(), sim.state('env-a')?.tier, sim.state('env-a')?.wsl], [['env-a', 'local'], 'full', { ...IS_UBUNTU, problem: null, retryAt: null }], 'and it is one that Orca has')
    assert.deepEqual((await sim.list()).distros[0]?.host, 'env-a')
    // Without it, it is a paired one again.
    await sim.ask('fleet.setWsl', { distro: UBUNTU, on: false })
    await sim.look(MIN)
    assert.deepEqual([await sim.ids(), sim.state('env-a')?.wsl, sim.state('env-a')?.online], [['env-a', 'local'], undefined, true])
    await sim.end()
  })

  // What a WSL says of itself can be anything: that they are two is known from Windows.
  const DEBIAN_CHOSEN = { 'ssh-d': { distro: { id: DEBIAN, name: 'Debian' }, only: true, name: null } }
  for (const [what, wslId] of [['says its own mark', TWO], ['does not say its mark', undefined], ['says the mark of the other', ONE]] as const) {
    test(`two that are chosen are two, though they say the same of all the rest, when one ${what}`, async () => {
      for (const chosen of [{ ...UBUNTU_CHOSEN, ...DEBIAN_CHOSEN }, { ...DEBIAN_CHOSEN, ...UBUNTU_CHOSEN }]) {
        const sim = await fleet({ chosen, debian: { wslId }, wrong: { [DEBIAN]: null }, settings: inStatusBar({ id: 'ssh-u' }, { id: 'ssh-d' }) })
        await sim.look(TWIN_LOOK_MS)
        assert.deepEqual(await sim.ids(), ['local', 'ssh-d', 'ssh-u'])
        assert.deepEqual(['ssh-d', 'ssh-u'].map((id) => sim.state(id)?.wsl?.like), [undefined, undefined])
        // The one that is short of memory is read, and told of.
        sim.is[UBUNTU]!.used = 98
        const from = sim.time.now()
        await sim.look(3 * MIN)
        assert.ok(sim.count(`read ${UBUNTU}`, from) > 10 && sim.count(`read ${DEBIAN}`, from) > 10)
        assert.equal(sim.shown.length, 1, sim.told().join('\n'))
        assert.deepEqual(sim.host.data().settings[STATUS_BAR_HOSTS], [{ id: 'ssh-u' }, { id: 'ssh-d' }])
        await sim.end()
      }
    })
  }
})

test('what is not right in what was kept is left out; and when this ends, all that is read does', async () => {
  const distro = { id: UBUNTU, name: 'Ubuntu' }
  const sim = await fleet({ chosen: { a: { distro, only: true }, b: { distro: { id: UBUNTU, name: '--shutdown' }, only: true }, c: { distro: { id: 'x', name: 'Ubuntu' }, only: true }, d: { distro: 'Ubuntu', only: true }, e: { distro: null } } })
  await sim.look(10 * SEC)
  assert.deepEqual([await sim.ids(), sim.count(`made ${UBUNTU}`)], [['a', 'local'], 1])
  await sim.end()
  assert.deepEqual([sim.count(`closed ${UBUNTU}`) > 0, sim.count('stop')], [true, 1])
})

describe('whatever was kept, the rest goes on, and so does any change', () => {
  /** The choice as it is in a real worker, with what really reads each host. Making those connects to nothing. */
  function choosing(files: ReturnType<typeof fakeStore>, events: SshEvents = {}, more: object = {}): SshHosts {
    return new SshHosts({ ...realSsh(new Wsls(new FakeWindows())), aliases: async () => [], before: () => null, ...more }, files.store, events)
  }
  const inUbuntu = { distro: { id: UBUNTU, name: 'Ubuntu' }, only: true, name: null }
  type Hosts = Record<string, { windows?: string }>
  const hostsOf = (files: ReturnType<typeof fakeStore>): Hosts => (files.files.storage.sshHosts as { hosts: Hosts }).hosts

  /** Everything that a person can change, here and once this has started again. */
  async function changes(files: ReturnType<typeof fakeStore>, told: string): Promise<void> {
    for (const start of ['this time', 'the next one']) {
      const hosts = choosing(files)
      await hosts.load()
      assert.ok(await hosts.rename('local', `Name ${start}`), `${told}: a name, ${start}`)
      const on = await hosts.setWsl(DEBIAN, true)
      assert.ok(on.ok && hosts.readers.has(on.id!), `${told}: a WSL, ${start}`)
      assert.deepEqual(await hosts.setWsl(DEBIAN, false), { ok: true }, `${told}: and without it, ${start}`)
      assert.equal(hosts.calledAs('local'), `Name ${start}`)
      hosts.stop()
    }
    const hosts = choosing(files)
    await hosts.load()
    for (const id of Object.keys(hostsOf(files))) if (hosts.keptAs(id)) assert.ok(await hosts.remove(id), `${told}: without ${id}`)
    assert.deepEqual([hostsOf(files), hosts.readers.size], [{}, 0], told)
  }

  test('once a WSL over SSH that has its Windows is said to be one that is read from here: that Windows is this computer', async () => {
    const files = fakeStore({ sshHosts: { rev: 1, hosts: { 'env-a': inUbuntu, 'ssh-1': { alias: 'build-box', only: true, name: 'desk', windows: 'ssh-w' } }, names: { 'ssh-w': 'Big one' } } })
    const hosts = choosing(files)
    await hosts.load()
    assert.ok(await hosts.join('ssh-1', 'env-a'))
    assert.deepEqual([hostsOf(files), [...hosts.readers.keys()], hosts.calledAs('ssh-w')], [{ 'env-a': inUbuntu }, ['env-a'], undefined])
    await changes(files, 'joined')
  })

  test('also where that was kept already, by a version that did so', async () => {
    const files = fakeStore({ sshHosts: { rev: 1, hosts: { 'env-a': { ...inUbuntu, windows: 'ssh-w' }, 'ssh-2': { alias: 'other', only: true, windows: 'ssh-x' } } } })
    const hosts = choosing(files)
    await hosts.load()
    assert.deepEqual([[...hosts.readers.keys()], hosts.keptAs('env-a')?.windows, hosts.keptAs('ssh-w')], [['env-a', 'ssh-2', 'ssh-x'], undefined, undefined])
    await changes(files, 'kept')
  })

  test('and with any two of what can be there, right or wrong, also once one is said to be the other', async () => {
    const whole: Record<string, unknown> = {
      alias: { alias: 'build-box', only: true }, address: { to: { alias: 'box.example.org', port: 2222 }, only: true }, windows: { alias: 'other', only: true, windows: 'ssh-w' },
      wsl: inUbuntu, both: { ...inUbuntu, windows: 'ssh-w' }, mixed: { ...inUbuntu, alias: 'build-box', to: { alias: 'box', port: 22 } },
      itself: { alias: 'third', only: true, windows: 'ssh-1' }, 'no name': { distro: { id: UBUNTU, name: '-x' }, only: true, windows: 'ssh-w' }, nothing: null, text: 'fourth', list: [1]
    }
    for (const [one, first] of Object.entries(whole)) {
      for (const [other, second] of Object.entries(whole)) {
        for (const isJoined of [false, true]) {
          const files = fakeStore({ sshHosts: { rev: 1, hosts: { 'env-a': first, 'ssh-1': second } } })
          const hosts = choosing(files)
          await hosts.load()
          const isThere = hosts.keptAs('ssh-1')?.only === true && hosts.keptAs('ssh-1')!.by !== 'windows'
          if (isJoined) assert.equal(await hosts.join('ssh-1', 'env-a'), isThere, `${one}, ${other}`)
          await changes(files, `${one}, ${other}${isJoined ? ', joined' : ''}`)
        }
      }
    }
  })

  test('nor does one that cannot be read at all: only that one is not', async () => {
    const files = fakeStore({ sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'odd', only: true, windows: 'ssh-w' }, 'ssh-2': { alias: 'build-box', only: true } } } })
    const log: string[] = []
    const hosts = choosing(files, { log: (message) => log.push(message) }, {
      reader: (to: { alias: string }) => {
        if (to.alias === 'odd') throw new Error(`secret words about ${to.alias}`)
        return sshReader(to)
      }
    })
    await hosts.load()
    assert.deepEqual([...hosts.readers.keys()], ['ssh-2'])
    assert.ok(await hosts.rename('ssh-2', 'Build'))
    assert.ok(await hosts.remove('ssh-1'))
    assert.deepEqual([hosts.calledAs('ssh-2'), Object.keys(hostsOf(files))], ['Build', ['ssh-2']])
    assert.ok(log.length > 0 && !log.join().includes('odd'), log.join())
  })

  test('nor what somebody else does with one, once it has been kept', async () => {
    const files = fakeStore({ sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'one', only: true, windows: 'ssh-w' } } } })
    const told: string[] = []
    const fails = (what: string) => (id: string): void => {
      told.push(`${what} ${id}`)
      throw new Error('no')
    }
    const hosts = choosing(files, { onChange: fails('changed'), onGone: fails('gone'), onCalled: fails('called') })
    await hosts.load()
    assert.deepEqual([await hosts.rename('ssh-w', 'Big'), await hosts.remove('ssh-1'), hosts.readers.size], [true, true, 0])
    assert.deepEqual(told, ['changed ssh-1', 'changed ssh-w', 'called ssh-w', 'gone ssh-1', 'changed ssh-1', 'gone ssh-w', 'changed ssh-w', 'called ssh-w'])
  })
})
