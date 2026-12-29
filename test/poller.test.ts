import { assert, describe, test } from 'orca/testing'
import { FAST_LINGER_MS, FleetPoller, LOCAL_ID, type PollerDeps } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import { encodeBeacon } from '../src/beacon.ts'
import type { About, LocalSample, MacSystem } from '../src/model.ts'
import type { Watched } from '../src/sampler.ts'
import { sshReader } from '../src/ssh.ts'
import {
  beaconLogs,
  diagnosticsFor,
  envelope,
  FakeCli,
  FakeTime,
  flush,
  isDiag,
  isEnvList,
  isLogs,
  localSample,
  machineOf,
  okResult,
  timeoutResult,
  type Reply
} from './helpers.ts'

type Env = { id: string; name: string; runtimeId: string }

/** Remote clocks run an hour ahead of ours, so anything judged on the wrong clock shows up. */
const SKEW = 3_600_000

function setup(options: {
  ssh?: PollerDeps['ssh']
  envs?: Env[]
  respond?: (args: string[], time: FakeTime, fallback: (args: string[]) => Reply) => Reply
  /** Left out, the poller uses its production limits. */
  maxConcurrent?: number
  maxProbes?: number
  idleWhenSlow?: () => boolean
  settings?: Record<string, unknown>
} = {}) {
  const time = new FakeTime()
  const state = { envs: options.envs ?? [], plugins: new Map<string, unknown[]>(), logs: new Map<string, () => string>() }
  const fallback = (args: string[]): Reply => {
    const machine = machineOf(args)
    if (isEnvList(args)) return okResult(envelope({ environments: state.envs }, { runtimeId: 'local' }))
    if (args[0] === 'diagnostics') {
      return okResult(
        machine === 'local'
          ? diagnosticsFor({ collectedAt: time.now(), runtimeId: 'rt-local' })
          : diagnosticsFor({ collectedAt: time.now() + SKEW, runtimeId: `rt-${machine}`, load1: 2, cores: 8 })
      )
    }
    if (args[0] === 'plugin' && args[1] === 'list') return okResult(envelope({ plugins: state.plugins.get(machine) ?? [] }))
    if (args[0] === 'plugin' && args[1] === 'logs') {
      const logs = state.logs.get(machine)
      return okResult(logs ? logs() : envelope({ pluginKey: args[2], lines: [], cursor: 'x:0' }))
    }
    return okResult(envelope(null))
  }
  const cli = new FakeCli(time, (args) => (options.respond ? options.respond(args, time, fallback) : fallback(args)))
  let sample = localSample({ t: time.now() })
  const changes = { count: 0 }
  const deps: PollerDeps = {
    ssh: options.ssh,
    run: cli.run,
    now: time.now,
    localSample: () => sample,
    localName: () => 'this-desktop',
    pluginIds: ['fleetstats', 'fleet-monitor'],
    maxConcurrent: options.maxConcurrent,
    maxProbes: options.maxProbes,
    idleWhenSlow: options.idleWhenSlow,
    onChange: () => {
      changes.count += 1
    }
  }
  const poller = new FleetPoller(deps, readSettings(options.settings ?? {}))
  return {
    time,
    cli,
    poller,
    state,
    changes,
    setSample: (next: ReturnType<typeof localSample>) => {
      sample = next
    },
    /** Lets every held or queued call finish, including the reads they chain into. */
    drain: async () => {
      for (let i = 0; i < 100; i += 1) {
        await flush()
        if (cli.held === 0 && poller.inFlight() === 0) return
        cli.release()
      }
      throw new Error('poller did not settle')
    },
    machine: (id: string) => poller.entries().find((e) => e.state.id === id)
  }
}

const runningPlugin = (key = 'local.fleetstats') => [{ pluginKey: key, status: 'running', isDev: true }]

describe('concurrency', () => {
  test('one call per machine at a time, within the production limits of each lane', async () => {
    // The production limits (DEFAULT_MAX_CONCURRENT, DEFAULT_MAX_PROBES): two in each lane.
    const lanes = 2 + 2
    const envs = ['a', 'b', 'c', 'd'].map((x) => ({ id: `env-${x}`, name: `Box ${x}`, runtimeId: `rt-${x}` }))
    const t = setup({ envs }) // no limits passed: what the worker runs with
    t.cli.hold = true
    t.poller.heartbeat()
    assert.equal(t.cli.held, 2, 'this computer: the machine list and its own diagnostics')
    t.poller.tick()
    assert.equal(t.cli.held, 2, 'no more calls start while both are running')
    t.cli.release()
    await flush()
    // The list is in: four machines connecting, read two at a time in their own lane, while this
    // computer's lane carries on.
    const remote = () => t.cli.calls.filter((c) => machineOf(c.args).startsWith('env-')).length
    assert.equal(remote(), 2)
    assert.ok(t.cli.held <= lanes)
    await t.drain()
    assert.ok(t.cli.maxInFlight <= lanes, `${t.cli.maxInFlight} at once`)
    assert.equal(t.cli.maxPerMachine, 1)
    for (const env of envs) {
      assert.equal(t.cli.count(isDiag(env.id)), 1, `diagnostics for ${env.id}`)
      assert.equal(t.cli.count((a) => a[1] === 'list' && machineOf(a) === env.id), 1, `plugin list for ${env.id}`)
    }
    assert.equal(t.poller.entries().length, 5)
    assert.equal(t.machine('env-a')?.state.status, 'online')
  })

  test('the limits can be set lower, and are kept', async () => {
    const envs = ['a', 'b', 'c'].map((x) => ({ id: `env-${x}`, name: `Box ${x}`, runtimeId: `rt-${x}` }))
    const t = setup({ envs, maxConcurrent: 1, maxProbes: 1 })
    t.poller.heartbeat()
    await t.drain()
    assert.ok(t.cli.maxInFlight <= 2)
    assert.equal(t.poller.entries().length, 4)
  })

  test('a slow machine does not hold up the others', async () => {
    const envs = [{ id: 'env-slow', name: 'Slow', runtimeId: 'rt-s' }, { id: 'env-fast', name: 'Fast', runtimeId: 'rt-f' }]
    let releaseSlow: () => void = () => {}
    const slow = new Promise<void>((resolve) => {
      releaseSlow = resolve
    })
    const t = setup({
      envs,
      maxConcurrent: 3,
      respond: (args, _time, fallback) => (machineOf(args) === 'env-slow' ? slow.then(() => fallback(args)) : fallback(args))
    })
    t.poller.heartbeat()
    await flush()
    assert.equal(t.machine('env-fast')?.state.status, 'online')
    assert.equal(t.machine('env-slow')?.state.status, 'connecting')
    releaseSlow()
    await t.drain()
    assert.equal(t.machine('env-slow')?.state.status, 'online')
  })
})

describe('failures and back-off', () => {
  test('a machine that never answers is offline and retried after 1, 2, then 4 intervals', async () => {
    const t = setup({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args, _time, fallback) => (isDiag('env-a')(args) ? timeoutResult() : fallback(args))
    })
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')?.state.status, 'offline')
    assert.equal(t.machine('env-a')?.state.health.level, 'unknown')
    assert.match(t.machine('env-a')?.state.error ?? '', /timed out/)
    const callTimes: number[] = [t.time.now()]
    for (let s = 1; s <= 40; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat() // keep fast mode on, as an open panel does
      await t.drain()
      const n = t.cli.count(isDiag('env-a'))
      if (n > callTimes.length) callTimes.push(t.time.now())
    }
    const gaps = callTimes.slice(1).map((at, i) => (at - callTimes[i]!) / 1_000)
    assert.deepEqual(gaps.slice(0, 3), [5, 10, 20])
    assert.equal(t.cli.count((a) => machineOf(a) === 'env-a' && a[0] === 'plugin'), 0, 'no plugin calls while offline')
  })

  test('one missed read keeps an online machine online; a second makes it offline; it recovers', async () => {
    let failing = false
    const t = setup({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args, _time, fallback) => (failing && isDiag('env-a')(args) ? timeoutResult() : fallback(args))
    })
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')?.state.status, 'online')
    failing = true
    t.time.advance(5_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')?.state.status, 'online')
    assert.ok(t.machine('env-a')?.state.error)
    t.time.advance(5_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')?.state.status, 'offline')
    failing = false
    for (let i = 0; i < 12 && t.machine('env-a')?.state.status !== 'online'; i += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.machine('env-a')?.state.status, 'online')
    assert.equal(t.machine('env-a')?.state.error, null)
  })

  test('a failing local diagnostics read leaves the local machine online on its sampler', async () => {
    const t = setup({ respond: (args, _time, fallback) => (isDiag('local')(args) ? timeoutResult() : fallback(args)) })
    t.poller.heartbeat()
    await t.drain()
    const local = t.machine(LOCAL_ID)!.state
    assert.equal(local.online, true)
    assert.equal(local.cpu.source, 'sampler')
    assert.equal(local.memory?.source, 'os')
  })
})

describe('cadence', () => {
  test('slow without a panel, fast while one heartbeats, slow again 15 s after the last heartbeat', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    const diagCalls = () => t.cli.count(isDiag('env-a'))
    const step = async (ms: number) => {
      t.time.advance(ms)
      t.poller.tick()
      await t.drain()
    }
    t.poller.tick()
    await t.drain()
    assert.equal(t.poller.mode(), 'slow')
    assert.equal(diagCalls(), 1)
    await step(30_000)
    assert.equal(diagCalls(), 1, 'nothing new 30 s into a 60 s interval')
    await step(30_000)
    assert.equal(diagCalls(), 2)

    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.poller.mode(), 'fast')
    assert.equal(diagCalls(), 3, 'a heartbeat after a quiet spell reads at once')
    for (let i = 0; i < 2; i += 1) await step(5_000)
    assert.equal(diagCalls(), 5, 'every 5 s while fast')
    await step(5_000) // 15 s after the heartbeat: still fast
    assert.equal(t.poller.mode(), 'fast')
    assert.equal(diagCalls(), 6)
    await step(5_000) // 20 s: slow, but the read booked while fast still happens
    assert.equal(t.poller.mode(), 'slow')
    assert.equal(diagCalls(), 7)
    await step(55_000)
    assert.equal(diagCalls(), 7)
    await step(5_000)
    assert.equal(diagCalls(), 8, 'next read one slow interval after the last')
  })

  test('nothing runs while slow when nobody can see it (no status bar, no panel)', async () => {
    let idle = true
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], idleWhenSlow: () => idle })
    t.poller.tick()
    await t.drain()
    assert.equal(t.cli.calls.length, 0)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.cli.count(isDiag('env-a')), 1, 'a panel still reads')
    // The panel closes. Its 15 s linger still reads; after that polling is slow, and idle.
    const step = async () => {
      t.time.advance(1_000)
      t.poller.tick()
      await t.drain()
    }
    for (let s = 0; s < 20; s += 1) await step()
    assert.equal(t.poller.mode(), 'slow')
    const afterPanel = t.cli.calls.length
    for (let s = 0; s < 600; s += 1) await step()
    assert.equal(t.cli.calls.length, afterPanel, 'ten minutes, no calls')
    const whileIdle = t.cli.calls.length
    idle = false
    t.time.advance(60_000)
    t.poller.tick()
    await t.drain()
    assert.ok(t.cli.count(isDiag('env-a')) > 1 && t.cli.calls.length > whileIdle, 'slow polling resumes once someone can see it')
  })

  test('the slow interval is the person\'s setting', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], settings: { slowIntervalSeconds: 20 } })
    assert.equal(t.poller.intervalMs(), 20_000)
    await t.poller.runOnce()
    const before = t.cli.count(isDiag('env-a'))
    t.time.advance(20_000)
    t.poller.tick()
    await t.drain()
    assert.equal(t.cli.count(isDiag('env-a')) - before, 1)
  })

  test('a panel showing one machine sets its pace, and the others are read as with no panel open', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }, { id: 'env-b', name: 'B', runtimeId: 'rt-b' }] })
    t.poller.heartbeat()
    await t.drain()
    t.poller.setView({ id: 'env-a', intervalMs: 2_000 })
    await t.drain()
    assert.equal(t.poller.viewIntervalOf('env-a'), 2_000)
    assert.equal(t.poller.viewIntervalOf('env-b'), null)
    const a = t.cli.count(isDiag('env-a'))
    const b = t.cli.count(isDiag('env-b'))
    for (let s = 0; s < 20; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.cli.count(isDiag('env-a')) - a, 10, 'the open machine every 2 s')
    assert.ok(t.cli.count(isDiag('env-b')) - b <= 1, 'the other only when its last fast read came due')
    // Back on the overview, every machine is read at once, then at the overview's pace.
    const before = t.cli.count(isDiag('env-b'))
    t.poller.setView({ id: null, intervalMs: 5_000 })
    await t.drain()
    assert.equal(t.cli.count(isDiag('env-b')) - before, 1)
    assert.equal(t.poller.viewIntervalOf('env-b'), 5_000)
    for (let s = 0; s < 10; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.cli.count(isDiag('env-b')) - before, 3)
  })

  test('a panel sets the pace within bounds, and only while it says so', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    t.poller.heartbeat()
    await t.drain()
    /** How long a post waits after another. */
    const wait = (): number => t.poller.postAt(t.time.now()) - t.time.now()
    assert.equal(t.poller.paced(), false)
    assert.equal(wait(), 1_000)
    t.poller.setView({ id: 'env-a', intervalMs: 10 })
    assert.equal(t.poller.viewIntervalOf('env-a'), 100)
    assert.equal(wait(), 100, 'posts follow a pace under a second')
    assert.equal(t.poller.paced(), true)
    t.poller.setView({ id: 'env-a', intervalMs: 3_600_000 })
    assert.equal(t.poller.viewIntervalOf('env-a'), 60_000)
    assert.equal(wait(), 1_000)
    t.poller.setView({ id: 'no-such-machine', intervalMs: 2_000 })
    assert.equal(t.poller.viewIntervalOf('env-a'), 2_000, 'an unknown machine is the overview')
    t.poller.setView(null)
    assert.equal(t.poller.viewIntervalOf('env-a'), null)
    // The panel closed: what it was showing is forgotten, also for the panel opened next.
    t.poller.setView({ id: 'env-a', intervalMs: 2_000 })
    t.time.advance(FAST_LINGER_MS + 1_000)
    assert.equal(t.poller.viewIntervalOf('env-a'), null)
    t.poller.heartbeat()
    assert.equal(t.poller.viewIntervalOf('env-a'), null)
    assert.equal(t.poller.paced(), false)
  })

  test('what powers this computer is watched while a panel goes by it, whatever machine it shows', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    t.poller.heartbeat()
    await t.drain()
    const told = (view: Parameters<typeof t.poller.setView>[0]): unknown[] => {
      t.poller.setView(view)
      return ['local', 'env-a'].map((id) => t.poller.watchedAs(id))
    }
    assert.deepEqual(told(null), [{ every: 5_000, power: false }, { every: 5_000, power: false }])
    assert.deepEqual(told({ id: null, intervalMs: 2_000 }), [{ every: 2_000, power: false }, { every: 2_000, power: false }])
    await t.drain()
    const read = t.cli.calls.length
    assert.deepEqual(told({ id: null, intervalMs: 2_000, power: true }), [{ every: 2_000, power: true }, { every: 2_000, power: false }])
    await t.drain()
    assert.equal(t.cli.calls.length, read, 'which is no reason to read any of them again')
    assert.deepEqual(told({ id: 'env-a', intervalMs: 10_000, power: true }), [{ every: undefined, power: true }, { every: 10_000, power: false }])
    t.time.advance(FAST_LINGER_MS + 1_000)
    assert.deepEqual(t.poller.watchedAs('local'), { every: undefined, power: false }, 'no panel is open')
  })

  test('a machine read through the CLI is never read faster than every 2 s, whatever a panel asks', async () => {
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    t.poller.heartbeat()
    await t.drain()
    t.poller.setView({ id: null, intervalMs: 200 })
    await t.drain()
    const before = t.cli.count(isDiag('env-a'))
    for (let s = 0; s < 100; s += 1) {
      t.time.advance(100)
      t.poller.tick()
      await t.drain()
    }
    assert.equal(t.cli.count(isDiag('env-a')) - before, 5)
  })

  test('an SSH machine follows a pace under a second, and its history keeps a point every 500 ms', async () => {
    let seq = 0
    const ssh = new Map([['env-a', {
      read: async () => {
        seq += 1
        const line = encodeBeacon(localSample({ t: t.time.now() + SKEW, platform: 'linux' }), { run: 'linux', seq, intervalMs: 5000 })
        if (!line) throw new Error('missing beacon')
        return [{ line }]
      },
      close: () => {}
    }]])
    const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], ssh })
    t.poller.heartbeat()
    await t.drain()
    t.poller.setView({ id: 'env-a', intervalMs: 200 })
    await t.drain()
    const reads = seq
    const from = t.time.now()
    for (let s = 0; s < 100; s += 1) {
      t.time.advance(100)
      t.poller.tick()
      await t.drain()
    }
    assert.ok(seq - reads >= 48 && seq - reads <= 51, `${seq - reads} reads in 10 s at 200 ms`)
    const points = t.machine('env-a')!.history.all().filter((p) => p.t > from)
    assert.ok(points.length >= 16 && points.length <= 21, `${points.length} history points in 10 s`)
  })
})

describe('tiers and the beacon', () => {
  const env = { id: 'env-a', name: 'A', runtimeId: 'rt-a' }

  test('an opted-in headless host gets full measurements without a remote plugin', async () => {
    let closed = false
    const ssh = new Map([['env-a', {
      read: async () => {
        const sample = localSample({ t: t.time.now() + SKEW, platform: 'linux' })
        const line = encodeBeacon(sample, { run: 'linux', seq: 1, intervalMs: 5000 })
        if (!line) throw new Error('missing beacon')
        return [{ line }]
      },
      close: () => { closed = true }
    }]])
    const t = setup({ envs: [env, { id: 'env-b', name: 'B', runtimeId: 'rt-b' }], ssh })
    await t.poller.runOnce()
    assert.equal(t.machine('env-a')?.state.tier, 'full')
    assert.equal(t.machine('env-a')?.state.cpu.percent, 42.5)
    assert.equal(t.machine('env-a')?.state.memory?.source, 'beacon')
    assert.equal(t.cli.count(isDiag('env-a')), 0, 'a healthy SSH connection does not wait on Orca diagnostics')
    assert.equal(t.machine('env-b')?.state.tier, 'basic')
    assert.equal(t.cli.calls.some(c => c.args[0] === 'plugin' && machineOf(c.args) === 'env-a'), false)
    t.poller.stop()
    assert.equal(closed, true)
  })

  test('an SSH machine is told while a panel shows it, and not while another machine is open alone', async () => {
    const watched: boolean[] = []
    const ssh = new Map([['env-a', {
      read: async (_processes?: boolean, on?: Watched) => {
        watched.push(on?.every !== undefined)
        const line = encodeBeacon(localSample({ t: t.time.now() + SKEW, platform: 'linux' }), { run: 'linux', seq: watched.length, intervalMs: 5000 })
        if (!line) throw new Error('missing beacon')
        return [{ line }]
      },
      close: () => {}
    }]])
    const t = setup({ envs: [env], ssh })
    t.poller.heartbeat()
    await t.drain()
    assert.deepEqual(watched, [true], 'a panel is open')
    t.poller.setView({ id: 'env-a', intervalMs: 2_000 })
    t.time.advance(2_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(watched.at(-1), true, 'open on it')
    assert.equal(t.poller.watches('env-a'), true)
    t.poller.setView({ id: 'local', intervalMs: 2_000 })
    assert.equal(t.poller.watches('env-a'), false)
    assert.equal(t.poller.watches('local'), true)
    const before = watched.length
    for (let s = 0; s < 70; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.ok(watched.length > before, 'still read, at the slow interval')
    assert.equal(watched.slice(before).some(Boolean), false, 'another machine is open alone')
  })

  test('an SSH machine is asked for its processes only while a panel wants them, and every 30 s', async () => {
    const asked: boolean[] = []
    const ssh = new Map([['env-a', {
      read: async (processes?: boolean) => {
        asked.push(processes !== false)
        const sample = localSample({ t: t.time.now() + SKEW, platform: 'linux' })
        const line = encodeBeacon(sample, { run: 'linux', seq: asked.length, intervalMs: 5000 })
        if (!line) throw new Error('missing beacon')
        return [{ line }]
      },
      close: () => {}
    }]])
    const t = setup({ envs: [env], ssh })
    const beat = async (seconds: number): Promise<void> => {
      for (let s = 0; s < seconds; s += 1) {
        t.time.advance(1_000)
        t.poller.heartbeat()
        await t.drain()
      }
    }
    t.poller.heartbeat()
    await t.drain()
    assert.deepEqual(asked, [true], 'the first reading brings them')
    await beat(25)
    assert.deepEqual(asked, [true, false, false, false, false, false])
    await beat(5)
    assert.equal(asked.at(-1), true, 'again 30 s after the last time')
    await beat(5)
    assert.equal(asked.at(-1), false)
    // A panel shows them: every reading brings them, until it stops asking.
    t.poller.wantProcesses('env-a')
    await beat(10)
    assert.deepEqual(asked.slice(-2), [true, true])
    await beat(20)
    assert.equal(asked.at(-1), false, 'no longer wanted 15 s after the last ask')
  })

  test('one that is not read over SSH any more begins again: since when there is only what Orca tells of it, and what is known of its plugin', async () => {
    const ssh = new Map([['env-a', {
      read: async () => [{ line: encodeBeacon(localSample({ t: t.time.now() + SKEW, platform: 'linux' }), { run: 'linux', seq: 1, intervalMs: 5000 })! }],
      close: () => {}
    }]])
    const t = setup({ envs: [env], ssh })
    t.state.plugins.set('env-a', runningPlugin())
    t.state.logs.set('env-a', () => envelope({ pluginKey: 'local.fleetstats', lines: [], cursor: 'x:0' }))
    await t.poller.runOnce()
    assert.deepEqual([t.machine('env-a')!.state.tier, t.machine('env-a')!.state.basicSince], ['full', undefined])
    t.time.advance(10 * 60_000)
    ssh.delete('env-a')
    t.poller.sshChanged('env-a')
    t.poller.heartbeat()
    await t.drain()
    const { tier, basicSince } = t.machine('env-a')!.state
    assert.deepEqual([tier, basicSince], ['basic', t.time.now()])
    t.time.advance(4_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')!.state.basicSince, basicSince, 'and it goes on from there')
  })

  test('SSH failure leaves basic diagnostics available; aliases cannot supply options', async () => {
    assert.throws(() => sshReader({ alias: '-oProxyCommand=bad' }))
    const ssh = new Map([['env-a', {
      read: async () => { throw new Error('unreachable') },
      close: () => {}
    }]])
    const t = setup({ envs: [env], ssh })
    await t.poller.runOnce()
    assert.equal(t.machine('env-a')?.state.tier, 'basic')
    assert.equal(t.machine('env-a')?.state.status, 'online')
  })

  test('a fresh beacon promotes the machine to full, backfills history, and relaxes diagnostics', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    const from = t.time.now() - 1_000
    t.state.logs.set('env-a', () => {
      const more = Math.floor((t.time.now() - from) / 5_000)
      return beaconLogs({ key: 'local.fleetstats', lastT: from + more * 5_000 + SKEW, count: 10 + more, cpu: 37, noise: true })
    })
    await t.poller.runOnce()
    const m = t.machine('env-a')!
    assert.equal(m.state.tier, 'full')
    assert.equal(m.state.cpu.source, 'beacon')
    assert.equal(m.state.cpu.percent, 37)
    assert.equal(m.state.cpu.perCore?.length, 4)
    assert.equal(m.state.beacon.state, 'fresh')
    assert.equal(m.state.beacon.pluginKey, 'local.fleetstats')
    assert.equal(m.state.beacon.remotePlugin, 'running')
    assert.equal(m.state.memory?.source, 'orca')
    const points = m.history.all()
    // The reading taken before it was promoted stays (with its memory); the back-fill adds only
    // where history had nothing.
    assert.equal(points.length, 11, 'nine back-filled, the basic reading before, and the newest')
    const newest = points[points.length - 1]!
    assert.ok(Math.abs(newest.t - t.time.now()) <= 1_000, 'history is on the local clock')
    assert.equal(points.filter((p) => p.cpu === 37).length, 10)
    assert.equal(points.filter((p) => p.mem !== null).length, 11)

    const diagBefore = t.cli.count(isDiag('env-a'))
    const logsBefore = t.cli.count(isLogs('env-a'))
    for (let s = 0; s < 10; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    const reads = t.cli.count(isLogs('env-a')) - logsBefore
    assert.ok(reads >= 2 && reads <= 5, `its two lines take ${reads} reads, until it is known when it writes`)
    assert.equal(t.cli.count(isDiag('env-a')) - diagBefore, 0, 'diagnostics wait 15 s on the full tier')
    for (let s = 0; s < 6; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.cli.count(isDiag('env-a')) - diagBefore, 1)
  })

  test('what the battery of a paired machine does is in its history, and how worn it is stays from the beacon that said it', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    const wear = { capacity: { now: 46.2, new: 57, unit: 'Wh' as const }, cycles: [193] }
    const lines: { ts: number; level: string; line: string }[] = []
    let told: LocalSample | null = null
    const write = (seq: number, watts: number): void => {
      const at = t.time.now() + SKEW
      const battery = { present: true, percent: 47, state: watts < 0 ? 'discharging' : 'charging', source: watts < 0 ? 'battery' : 'ac', minutesRemaining: 90, watts, wear } as const
      const sample = localSample({ t: at, system: { net: null, disk: null, gpu: null, battery } })
      lines.push({ ts: at, level: 'info', line: encodeBeacon(sample, { run: 'run-r', seq, intervalMs: 5_000, told })! })
      told = sample
    }
    // Only what it wrote since the last time is there to be read.
    t.state.logs.set('env-a', () => envelope({ pluginKey: 'local.fleetstats', lines: lines.splice(0) }))
    write(1, -14.2)
    await t.poller.runOnce()
    for (const [seq, watts] of [[2, -15.5], [3, 42]] as const) {
      t.time.advance(5_000)
      write(seq, watts)
      t.poller.heartbeat()
      await t.drain()
    }
    const { state, history } = t.machine('env-a')!
    assert.deepEqual([state.system?.battery?.watts, state.system?.battery?.wear], [42, wear])
    assert.deepEqual(history.all().map(({ bw }) => bw).slice(-2), [-15.5, 42])
  })

  test('the newest reading of its beacon is in the history, however close to the estimate that came first', async () => {
    for (const ago of [0, 300, 900, 2_000, 4_900]) {
      const t = setup({ envs: [env] })
      t.state.plugins.set('env-a', runningPlugin())
      const written = t.time.now() + 400 - ago
      t.state.logs.set('env-a', () => beaconLogs({ key: 'local.fleetstats', lastT: written + SKEW, count: 10, cpu: 37 }))
      await t.poller.runOnce()
      const { state, history } = t.machine('env-a')!
      const newest = history.all().filter(({ cpuEst }) => !cpuEst).at(-1)!
      assert.deepEqual([state.cpu.percent, newest.cpu], [37, 37])
      assert.ok(Math.abs(newest.t - written) < 500, `written ${ago} ms ago, and there is one of ${t.time.now() - newest.t} ms ago`)
    }
  })

  test('a machine that runs the original Fleet Monitor is read as one that runs this plugin', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin('someone.fleet-monitor'))
    t.state.logs.set('env-a', () => beaconLogs({ key: 'someone.fleet-monitor', lastT: t.time.now() + SKEW - 1_000, count: 10, cpu: 37 }))
    await t.poller.runOnce()
    const { state, history } = t.machine('env-a')!
    assert.deepEqual([state.tier, state.cpu.percent, state.beacon.state, state.beacon.pluginKey], ['full', 37, 'fresh', 'someone.fleet-monitor'])
    assert.ok(history.size >= 10, 'with the readings it had written before')
    assert.ok(t.poller.coresOf('env-a'))
  })

  /** A machine whose worker has said each of these of it, in lines that are new each time, 5 s apart. */
  function sayingMachine(says: () => Partial<LocalSample>[]) {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    let run = 0
    let seq = 0
    t.state.logs.set('env-a', () => {
      const now = t.time.now() + SKEW
      const lines = says().map((one, i, all) => ({ at: now - (all.length - 1 - i) * 5_000, one }))
      return envelope({ lines: lines.map(({ at, one }) => ({ ts: at, line: encodeBeacon(localSample({ t: at, ...one }), { run: `run-${run}`, seq: (seq += 1), intervalMs: 5_000 }) })) })
    })
    return { t, startAgain: () => (run += 1) }
  }

  test('what a machine is stays while it says no more of it, and until its worker starts again', async () => {
    let about: About | undefined = { system: 'Example Linux 12' }
    const { t, startAgain } = sayingMachine(() => [{ about }])
    const said = async () => {
      t.time.advance(400_000)
      await t.poller.runOnce()
      return t.machine('env-a')!.state.host.about
    }
    assert.deepEqual(await said(), { system: 'Example Linux 12' })
    // A line with no room for it, and one that says something else.
    about = undefined
    assert.deepEqual(await said(), { system: 'Example Linux 12' })
    about = { system: 'Example Linux 13' }
    assert.deepEqual(await said(), about)
    // Another worker, of another version perhaps: only what it says.
    startAgain()
    about = undefined
    assert.equal(await said(), undefined)
    assert.ok(!('about' in t.machine('env-a')!.state.host))
  })

  type Gpus = Pick<MacSystem, 'gpu' | 'gpus' | 'power'>
  /** A machine whose worker says this of its GPUs. */
  function gpuMachine() {
    let gpus: Gpus[] = []
    const { t, startAgain } = sayingMachine(() => gpus.map((one) => ({ system: { net: null, disk: null, battery: null, ...one } })))
    const read = async (...said: Gpus[]): Promise<void> => {
      gpus = said
      t.time.advance(20_000)
      t.poller.heartbeat()
      await t.drain()
    }
    const known = (figure: 'gpu' | 'gw'): number[] => t.machine('env-a')!.history.all().flatMap(({ [figure]: value }) => (typeof value === 'number' ? [value] : []))
    const others = () => Object.fromEntries((t.poller.gpusOf('env-a')?.gpus ?? []).map(({ id, gpu }) => [id, gpu.filter((value) => value !== null)]))
    return {
      t, read, known, startAgain,
      /** After this reading, how busy its first GPU has been, and each of the others by its number. */
      after: async (...said: Gpus[]) => read(...said).then(() => [known('gpu'), others()])
    }
  }

  test('the GPUs of a machine: its worker starts again and numbers them anew, and what each did goes to no other', async () => {
    const { t, startAgain, after } = gpuMachine()
    const two: Gpus = { gpu: { percent: 80, name: 'One' }, gpus: [{ id: 1, percent: 10, name: 'Two' }] }
    await after(two)
    assert.deepEqual(await after(two), [[80, 80], { 1: [10, 10] }])
    // The same two, listed in another order.
    const rev = t.poller.historyRevision()
    startAgain()
    assert.deepEqual(await after({ gpu: { percent: 81, name: 'One', id: 1 }, gpus: [{ id: 0, percent: 11, name: 'Two' }] }), [[80, 80, 81], { 0: [11] }])
    assert.ok(t.poller.historyRevision() > rev, 'a panel is told that what it has has changed')
    // Another by its name; and one of two alike, which may be the other.
    startAgain()
    const twins: Gpus = { gpu: { percent: 5, name: 'Three' }, gpus: [{ id: 1, percent: 6, name: 'Three' }] }
    assert.deepEqual(await after(twins), [[5], { 1: [6] }])
    startAgain()
    assert.deepEqual(await after(two), [[80], { 1: [10] }])
    // Its first readings say nothing of any GPU, as on Windows: it is not known yet whether it is the same.
    startAgain()
    await after({ gpu: null })
    assert.deepEqual(await after({ gpu: { percent: 44, name: 'Four' } }), [[44], {}])
    startAgain()
    await after({ gpu: null })
    assert.deepEqual(await after({ gpu: { percent: 45, name: 'Four' } }), [[44, 45], {}])
  })

  test('the only GPU of a machine keeps what it did when its worker starts again, whatever it is called and whenever that is known', async () => {
    const names = {
      'that comes a reading late, as on a Mac': ['One', undefined, 'One', 'One'],
      'that is not known until it wakes': ['One', ...Array<undefined>(9).fill(undefined), 'One'],
      'that was not known before': [undefined, 'One', 'One'],
      'that never is': [undefined, undefined, undefined],
      'that its driver has changed': ['One', 'One (TM)', 'One (TM)'],
      'that comes late and is another': ['One', undefined, 'One (TM)']
    }
    for (const [why, [before, ...since]] of Object.entries(names)) {
      const { startAgain, after } = gpuMachine()
      let did = await after({ gpu: { percent: 80, name: before } })
      startAgain()
      for (const name of since) did = await after({ gpu: { percent: 81, name } })
      assert.deepEqual(did, [[80, ...since.map(() => 81)], {}], why)
    }
  })

  test('of several, the first keeps what it did only once its name says that it is the same', async () => {
    const other = { id: 1, percent: 10, name: 'Two' }
    const first = async (...names: (string | undefined)[]) => {
      const { startAgain, after } = gpuMachine()
      await after({ gpu: { percent: 80, name: 'One' }, gpus: [other] })
      startAgain()
      let did = await after({ gpu: { percent: 81, name: names[0] }, gpus: [other] })
      for (const name of names.slice(1)) did = await after({ gpu: { percent: 81, name }, gpus: [other] })
      return (did[0] as number[])[0]
    }
    assert.equal(await first(undefined, 'One'), 80, 'it comes a reading late')
    assert.equal(await first(undefined, 'Three'), 81, 'and is another')
    assert.equal(await first(undefined, undefined), 80, 'nobody can say yet')
    assert.equal(await first(...Array<undefined>(8).fill(undefined)), 81, 'nor ever: it is not told as if it were')
  })

  test('what the only GPU did is not that of another which is read before it, once its worker has started again', async () => {
    const { startAgain, after } = gpuMachine()
    await after({ gpu: { percent: 80, name: 'Big' } })
    startAgain()
    // `nvidia-smi` has not answered yet.
    await after({ gpu: { percent: 3, name: 'Small' } })
    assert.deepEqual(await after({ gpu: { percent: 82, name: 'Big', id: 1 }, gpus: [{ id: 0, percent: 4, name: 'Small' }] }), [[82], { 0: [4] }])
  })

  test('nor when what its worker said since it started again is read all at once', async () => {
    const small: Gpus = { gpu: { percent: 3, name: 'Small' } }
    const both: Gpus = { gpu: { percent: 82, name: 'Big', id: 1 }, gpus: [{ id: 0, percent: 4, name: 'Small' }] }
    const { startAgain, after } = gpuMachine()
    await after({ gpu: { percent: 80, name: 'Big' } })
    startAgain()
    assert.deepEqual(await after(small, both, both), [[82, 82], { 0: [4, 4] }])
  })

  test('an update that tells of more GPUs: the first keeps what it did if it is the same, and takes nothing of the one that was told before', async () => {
    const both: Gpus = { gpu: { percent: 82, name: 'Dedicated' }, gpus: [{ id: 1, percent: 3, name: 'Built in' }] }
    for (const [before, did] of [['Dedicated', [80, 82, 82]], ['Built in', [82, 82]]] as const) {
      const { startAgain, after } = gpuMachine()
      await after({ gpu: { percent: 80, name: before } })
      startAgain()
      await after({ gpu: null })
      assert.deepEqual(await after(both, both), [did, { 1: [3, 3] }], before)
    }
  })

  test('the watts of the GPUs of a machine: once it says those of all of them, what there was of one is not made up to be that', async () => {
    const [alone, all] = [{ cpuW: 20, gpuW: 200 }, { cpuW: 20, gpuW: 210, gpusW: 260 }]
    const gpu = { percent: 80, name: 'One' }
    const { startAgain, read, known } = gpuMachine()
    // An earlier version, which has several and tells of one; and then this one, which says them a reading late.
    await read({ gpu, power: alone })
    startAgain()
    await read({ gpu, gpus: [{ id: 1, percent: 10, name: 'Two' }] })
    assert.deepEqual(known('gw'), [])
    await read({ gpu, gpus: [{ id: 1, percent: 10, name: 'Two', watts: 50 }], power: all })
    assert.deepEqual([known('gw'), known('gpu')], [[260], [80, 80, 80]])
    // The same when it starts again, and while one is not known.
    startAgain()
    await read({ gpu, power: { ...all, gpusW: null } })
    await read({ gpu, power: all })
    assert.deepEqual(known('gw'), [260, 260])
    // One that is unplugged and another that comes while it is read: at each moment it was what there was.
    await read({ gpu, power: alone })
    await read({ gpu, power: all })
    assert.deepEqual(known('gw'), [260, 260, 200, 260])
  })

  test('a beacon older than three intervals on the remote clock is stale: basic tier', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    t.state.logs.set('env-a', () => beaconLogs({ key: 'local.fleetstats', lastT: t.time.now() + SKEW - 60_000, count: 3 }))
    await t.poller.runOnce()
    const m = t.machine('env-a')!.state
    assert.equal(m.tier, 'basic')
    assert.equal(m.beacon.state, 'stale')
    assert.ok((m.beacon.ageMs ?? 0) >= 59_000)
    assert.equal(m.cpu.source, 'load')
    assert.equal(t.machine('env-a')!.history.size, 1, 'no backfill from a stale beacon')
  })

  test('a beacon that stops moving goes stale', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    const frozenAt = t.time.now() + SKEW - 500
    t.state.logs.set('env-a', () => beaconLogs({ key: 'local.fleetstats', lastT: frozenAt, count: 2 }))
    await t.poller.runOnce()
    assert.equal(t.machine('env-a')!.state.tier, 'full')
    for (let s = 0; s < 25; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.machine('env-a')!.state.tier, 'basic')
    assert.equal(t.machine('env-a')!.state.beacon.state, 'stale')
  })

  test('without the plugin on the remote there are no log reads', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', [{ pluginKey: 'someone.other-plugin', status: 'running' }])
    await t.poller.runOnce()
    assert.equal(t.cli.count(isLogs('env-a')), 0)
    assert.equal(t.machine('env-a')!.state.beacon.remotePlugin, 'absent')
    assert.equal(t.machine('env-a')!.state.tier, 'basic')
  })

  test('after three empty reads it tries the next installed copy', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', [
      { pluginKey: 'local.fleetstats', status: 'running', isDev: true },
      { pluginKey: 'example-owner.fleetstats', status: 'idle', isDev: false }
    ])
    t.state.logs.set('env-a', () => envelope({ pluginKey: 'x', lines: [], cursor: 'x:0' }))
    await t.poller.runOnce()
    for (let s = 0; s < 16; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    const keys = t.cli.calls.filter((c) => isLogs('env-a')(c.args)).map((c) => c.args[2])
    assert.deepEqual(keys.slice(0, 4), ['local.fleetstats', 'local.fleetstats', 'local.fleetstats', 'example-owner.fleetstats'])
  })
})

describe('noticing the plugin installed on a basic machine', () => {
  const env = { id: 'env-a', name: 'A', runtimeId: 'rt-a' }
  const listCalls = (t: ReturnType<typeof setup>) =>
    t.cli.count((a) => a[0] === 'plugin' && a[1] === 'list' && machineOf(a) === 'env-a')
  /** One panel heartbeat a second for `seconds`. */
  const panelOpenFor = async (t: ReturnType<typeof setup>, seconds: number) => {
    for (let s = 0; s < seconds; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
  }

  test('while a panel is open, a basic machine has its plugin list re-read about every 30 s', async () => {
    const t = setup({ envs: [env] })
    await t.poller.runOnce()
    assert.equal(listCalls(t), 1)
    await panelOpenFor(t, 29)
    assert.equal(listCalls(t), 1)
    await panelOpenFor(t, 2)
    assert.equal(listCalls(t), 2, 're-read 30 s after the last one, not 5 minutes')
    await panelOpenFor(t, 60)
    assert.equal(listCalls(t), 4)
  })

  test('a machine that gains the plugin goes full within about 30 s', async () => {
    const t = setup({ envs: [env] })
    await t.poller.runOnce()
    assert.equal(t.machine('env-a')!.state.tier, 'basic')
    // Installed there now; its worker has started beaconing.
    t.state.plugins.set('env-a', runningPlugin('example-owner.fleetstats'))
    t.state.logs.set('env-a', () =>
      beaconLogs({ key: 'example-owner.fleetstats', lastT: t.time.now() + SKEW - 1_000, count: 2 })
    )
    await panelOpenFor(t, 32)
    assert.equal(t.machine('env-a')!.state.tier, 'full')
    assert.equal(t.machine('env-a')!.state.beacon.pluginKey, 'example-owner.fleetstats')
  })

  test('with no panel open the slow 5-minute schedule stands, and opening a panel re-checks at once', async () => {
    const t = setup({ envs: [env] })
    t.poller.tick()
    await t.drain()
    assert.equal(t.poller.mode(), 'slow')
    assert.equal(listCalls(t), 1)
    for (let s = 0; s < 120; s += 1) {
      t.time.advance(1_000)
      t.poller.tick()
      await t.drain()
    }
    assert.equal(listCalls(t), 1, 'no re-check every 30 s while nobody is looking')
    t.poller.heartbeat()
    await t.drain()
    assert.equal(listCalls(t), 2, 'a panel opening re-reads the list')
  })

  test('a full-tier machine keeps the 5-minute schedule while a panel is open', async () => {
    const t = setup({ envs: [env] })
    t.state.plugins.set('env-a', runningPlugin())
    let written = 2 // the remote keeps beaconing, so its sequence moves on
    t.state.logs.set('env-a', () =>
      beaconLogs({ key: 'local.fleetstats', lastT: t.time.now() + SKEW - 1_000, count: Math.min(150, written++) })
    )
    await t.poller.runOnce()
    assert.equal(t.machine('env-a')!.state.tier, 'full')
    await panelOpenFor(t, 90)
    assert.equal(t.machine('env-a')!.state.tier, 'full')
    assert.equal(listCalls(t), 1)
  })
})

describe('the local machine name', () => {
  test('is the name Orca shows for this computer, read from `orca host list`', async () => {
    const t = setup({
      respond: (args, _time, fallback) =>
        args[0] === 'host'
          ? okResult(envelope({ hosts: [{ kind: 'local', id: 'local', name: 'this machine', machineName: 'Example Workstation' }] }))
          : fallback(args)
    })
    assert.equal(t.machine(LOCAL_ID)!.state.name, 'this-desktop', 'the hostname until Orca answers')
    await t.poller.runOnce()
    assert.equal(t.machine(LOCAL_ID)!.state.name, 'Example Workstation')
    assert.equal(t.cli.count((a) => a[0] === 'host'), 1)
  })

  test('falls back to the hostname when Orca has no name for it, and asks again later', async () => {
    const t = setup({
      respond: (args, _time, fallback) => (args[0] === 'host' ? okResult(envelope({ hosts: [{ kind: 'local', id: 'local' }] })) : fallback(args))
    })
    await t.poller.runOnce()
    assert.equal(t.machine(LOCAL_ID)!.state.name, 'this-desktop')
    for (let s = 0; s < 301; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.equal(t.cli.count((a) => a[0] === 'host'), 2, 'retried after 5 minutes')
  })
})

describe('the machine list', () => {
  test('a failing `environment list` is reported until it works again', async () => {
    let failing = true
    const t = setup({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args, _time, fallback) => (failing && args[0] === 'environment' ? { ...okResult(''), spawnError: 'spawn EACCES' } : fallback(args))
    })
    await t.poller.runOnce()
    assert.equal(t.poller.environmentError(), 'spawn EACCES')
    assert.equal(t.poller.entries().length, 1)
    failing = false
    t.time.advance(6_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.poller.environmentError(), null)
    assert.equal(t.poller.entries().length, 2)
  })

  test('two with the same name say so, until one of them has another', async () => {
    const t = setup({ envs: ['nas', 'nas'].map((name, i) => ({ id: `env-${i}`, name, runtimeId: `rt-${i}` })) })
    const only = (): unknown[] => ['env-0', 'env-1'].map((id) => t.machine(id)!.state.idOnly)
    await t.poller.runOnce()
    assert.deepEqual(only(), [true, true])
    t.state.envs[1]!.name = 'attic'
    for (let s = 0; s < 60; s += 5) {
      t.time.advance(5_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.deepEqual([only(), t.machine('env-1')!.state.name], [[undefined, undefined], 'attic'])
  })
})

describe('retry', () => {
  test('reads an offline machine at once instead of waiting out its back-off', async () => {
    const t = setup({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args, _time, fallback) => (isDiag('env-a')(args) ? timeoutResult() : fallback(args))
    })
    await t.poller.runOnce()
    t.time.advance(5_000)
    t.poller.heartbeat()
    await t.drain()
    assert.equal(t.machine('env-a')!.state.status, 'offline')
    const before = t.cli.count(isDiag('env-a'))
    t.time.advance(1_000)
    t.poller.tick()
    await t.drain()
    assert.equal(t.cli.count(isDiag('env-a')), before, 'backing off')
    assert.ok(t.poller.retry('env-a'))
    await t.drain()
    assert.equal(t.cli.count(isDiag('env-a')), before + 1)
    assert.equal(t.poller.retry('local'), false)
    assert.equal(t.poller.retry('nope'), false)
  })
})

describe('discovery', () => {
  test('machines come and go with the environment list; a pairing to this runtime is dropped', async () => {
    const t = setup({
      envs: [
        { id: 'env-a', name: 'A', runtimeId: 'rt-a' },
        { id: 'env-b', name: 'B', runtimeId: 'rt-b' },
        { id: 'env-self', name: 'Me', runtimeId: 'rt-local' }
      ]
    })
    await t.poller.runOnce()
    assert.deepEqual(t.poller.entries().map((e) => e.state.id).sort(), ['env-a', 'env-b', 'local'])
    t.state.envs = [{ id: 'env-b', name: 'B renamed', runtimeId: 'rt-b' }]
    for (let s = 0; s < 31; s += 1) {
      t.time.advance(1_000)
      t.poller.heartbeat()
      await t.drain()
    }
    assert.deepEqual(t.poller.entries().map((e) => e.state.name), ['this-desktop', 'B renamed'])
    assert.ok(t.cli.count(isEnvList) >= 2)
  })

  test('when a counter is read again, whoever had the readings on the way is told to ask for them', async () => {
    const t = setup()
    const net = { iface: 'eth0', rxBytesPerSec: 5, txBytesPerSec: 5 }
    const revs: number[] = []
    // Read, not for ten seconds, read, not for a minute, and read.
    for (const seconds of [0, 5, 20, 25, 90, 95]) {
      for (const until = 1_800_000_000_000 + seconds * 1_000; t.time.now() < until; ) {
        t.time.advance(5_000)
        const isRead = t.time.now() >= until
        t.setSample(localSample({ t: t.time.now(), system: { net: isRead ? net : null, disk: null, gpu: null, battery: null } }))
        t.poller.onLocalSample()
      }
      revs.push(t.poller.historyRevision())
    }
    assert.deepEqual(revs, [0, 0, 0, 0, 1, 1], 'what is of the last seconds goes with every reading')
    assert.ok(t.machine('local')!.history.all().every(({ rx }) => rx === 5 || rx === undefined))
  })

  test('when the disk is read again too, but not for the 20 or 25 s there are between two reads: every reading has those', async () => {
    const t = setup()
    const revs: number[] = []
    let rate = 0
    for (const seconds of [0, 20, 45, 65, 125, 145]) {
      for (const until = 1_800_000_000_000 + seconds * 1_000 + 5_000; t.time.now() < until; ) {
        t.time.advance(5_003)
        const isRead = t.time.now() >= until
        if (isRead) rate += 1_000
        t.setSample(localSample({ t: t.time.now(), ...(isRead && { diskOverMs: 20_000 }), system: { net: null, disk: { totalBytes: null, usedBytes: null, readBytesPerSec: rate, writeBytesPerSec: 0 }, gpu: null, battery: null } }))
        t.poller.onLocalSample()
      }
      revs.push(t.poller.historyRevision())
      assert.equal(t.machine('local')!.history.all().at(-2)?.dr ?? rate, rate, 'the ones before it are of the same time')
    }
    assert.deepEqual(revs, [0, 0, 0, 0, 1, 1])
  })

  test('the local machine adds a history point per sampler reading', async () => {
    const t = setup()
    await t.poller.runOnce()
    const before = t.machine(LOCAL_ID)!.history.size
    t.time.advance(5_000)
    t.setSample(localSample({ t: t.time.now(), cpu: { total: 12, perCore: [12, 12, 12, 12] } }))
    t.poller.onLocalSample()
    t.poller.onLocalSample() // the same reading again adds nothing
    const local = t.machine(LOCAL_ID)!
    assert.equal(local.history.size, before + 1)
    assert.equal(local.state.cpu.percent, 12)
    // Linux: its own reading, new with each sample, ahead of diagnostics an interval old.
    assert.equal(local.state.memory?.source, 'os')
  })
})

test('stop() ends polling and ignores answers that arrive later', async () => {
  const t = setup({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
  t.cli.hold = true
  t.poller.heartbeat()
  const callsAtStop = t.cli.calls.length
  t.poller.stop()
  t.cli.release()
  await flush()
  t.time.advance(60_000)
  t.poller.tick()
  assert.equal(t.cli.calls.length, callsAtStop)
  assert.equal(t.poller.entries().length, 1, 'the environment list answer was ignored')
})
