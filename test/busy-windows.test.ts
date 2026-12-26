// A Windows with its processor at the limit, end to end: what its cores say, a PowerShell that takes its
// time, the worker with its real readers, and a computer paired with it that reads its log. Every figure
// is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { BEACON_PREFIX, decodeBeacon } from '../src/beacon.ts'
import type { FleetSnapshot, FleetUpdate, HistoryPoint } from '../src/model.ts'
import { startMonitor, type Monitor } from '../src/monitor.ts'
import { FleetPoller, LOCAL_ID } from '../src/poller.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'
import { readSettings } from '../src/settings.ts'
import { PowerShellHost, type SpawnHost } from '../src/win-host.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { diagnosticsFor, envelope, FakeCli, FakeTime, flush, okResult } from './helpers.ts'

const SEC = 1_000
const CORES = 4
const KEY = 'example-owner.fleetstats'
/** What it does, in % of all its cores: its programs, Windows itself and what runs in its virtual machines. */
type Doing = { programs: number; windows: number; guests: number }

async function busyWindows(doing: Doing) {
  const time = new FakeTime()
  /** What each has done since it started, in ms of all its cores. */
  const did = { programs: 0, windows: 0, guests: 0, idle: 0 }
  let since = time.now()
  const work = (): void => {
    const ms = ((time.now() - since) * CORES) / 100
    since = time.now()
    did.programs += doing.programs * ms
    did.windows += doing.windows * ms
    did.guests += doing.guests * ms
    did.idle += (100 - doing.programs - doing.windows - doing.guests) * ms
  }
  const state = {
    doing(next: Doing): void {
      work()
      doing = next
    },
    /** How long PowerShell takes to answer each command, in ms; 3 when not given. */
    takes: {} as Record<string, number>,
    /** Whether it can tell how long its virtual machines have run. */
    knows: true
  }
  const answers: Record<string, () => unknown> = {
    net: () => ({ n: 'Ethernet', rx: 1_000, tx: 1_000 }),
    vms: () => (work(), state.knows ? { t: Math.floor(did.guests) } : null)
  }
  const spawn: SpawnHost = () => {
    let say: (text: string) => void = () => {}
    const ready = time.now() + 3 * SEC
    time.setTimeout(() => say('ready\n'), 3 * SEC)
    const write = (line: string): void => {
      const [id, command] = line.trim().split(' ') as [string, string]
      time.setTimeout(() => say(`${id} ${JSON.stringify(answers[command]?.() ?? null)}\n`), Math.max(0, ready - time.now()) + (state.takes[command] ?? 3))
    }
    return { stdin: { write, on: () => {} }, stdout: { on: (_event, listener) => void (say = listener) }, on: () => {}, kill: () => true }
  }
  const host = new PowerShellHost({ spawn, timers: time, platform: 'win32', env: {}, mono: time.now })
  const reader = new WindowsSystemReader({ host, mono: time.now, statfs: () => null, platform: 'win32', env: {} })
  const cpus = () => {
    work()
    const each = { user: did.programs / CORES, nice: 0, sys: (did.windows + did.guests) / CORES, idle: did.idle / CORES, irq: 0 }
    return Array.from({ length: CORES }, () => ({ model: 'Example CPU', times: { ...each } }))
  }
  const sampler = new LocalSampler({ ...realOs, cpus, platform: () => 'win32', now: time.now }, null, time.now, time, reader)

  const own = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [] }, { runtimeId: 'local' }))
    return okResult(args[0] === 'diagnostics' ? diagnosticsFor({ collectedAt: time.now() }) : envelope(null))
  })
  let monitor: Monitor | null = null
  const mounted = await mountWorker(
    {
      default: async (orca) => {
        monitor = await startMonitor(orca, {
          now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
          sampler, resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: own.run, stop: () => {} }),
          localName: () => 'desk', runId: () => 'cafe01', platform: 'win32', dispose: () => host.stop()
        })
      },
      deactivate: async () => monitor?.stop()
    },
    { host: mockHost({ settings: {} }) }
  )
  const beacons = (): string[] => mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX))

  // The other computer, which asks this one for its log.
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'desk', name: 'desk', runtimeId: 'rt-desk' }] }, { runtimeId: 'other' }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), runtimeId: args.includes('desk') ? 'rt-desk' : 'other' }))
    if (args[1] === 'list') return okResult(envelope({ plugins: [{ pluginKey: KEY, status: 'running' }] }))
    return okResult(envelope({ pluginKey: KEY, lines: beacons().map((line) => ({ line, ts: time.now(), level: 'info' })), cursor: 'c:1' }))
  })
  const paired = new FleetPoller({ run: cli.run, now: time.now, localSample: () => null, localName: () => 'other', pluginIds: ['fleetstats'] }, readSettings({}))
  const ticking = time.setInterval(() => {
    paired.heartbeat()
    paired.tick()
  }, SEC)

  const entry = (poller: FleetPoller, id: string) => poller.entries().find(({ state }) => state.id === id)!
  return {
    ...state,
    state,
    /** Lets so long pass, in steps as short as what it takes to answer; `each` looks at every one. */
    async pass(ms: number, each = (): void => {}): Promise<void> {
      for (let left = ms; left > 0; left -= 5) {
        time.advance(5)
        await flush()
        each()
      }
    },
    /** A panel that shows it, and has it read so often. */
    watch: (intervalMs: number) => mounted.request('fleet.heartbeat', { view: { id: LOCAL_ID, intervalMs } }),
    snapshot: async () => ((await mounted.request('fleet.snapshot')) as FleetSnapshot).machines[0]!,
    now: () => entry(monitor!.poller, LOCAL_ID).state.cpu,
    points: () => entry(monitor!.poller, LOCAL_ID).history.all(),
    elsewhere: () => entry(paired, 'desk').history.all().filter(({ cpuEst }) => !cpuEst),
    posts: () => mounted.posts.filter(({ event }) => event === 'fleet.update').map(({ payload }) => payload as unknown as FleetUpdate),
    beacons: () => beacons().map((line) => decodeBeacon(line)!),
    async stop(): Promise<void> {
      time.clearInterval(ticking)
      paired.stop()
      await mounted.deactivate()
    }
  }
}

const near = (value: number | null | undefined, wanted: number, by: number, what = ''): void => assert.ok(typeof value === 'number' && Math.abs(value - wanted) <= by, `${what}: ${value}, and not ${wanted}`)

describe('a Windows with its processor at the limit', () => {
  test('tells the programs from the system in every reading, however long the network takes to answer', async () => {
    const desk = await busyWindows({ programs: 20, windows: 5, guests: 10 })
    await desk.pass(16 * SEC)
    desk.doing({ programs: 85, windows: 5, guests: 10 })
    Object.assign(desk.takes, { net: 1_300, mem: 40, vms: 20 })
    // With a panel that reads it so often that what one reading asks is not over when the next begins.
    for (const every of [2 * SEC, SEC]) {
      const from = desk.points().length
      for (let i = 0; i < 5; i += 1) {
        await desk.watch(every)
        await desk.pass(4 * SEC, () => assert.notEqual(desk.now().system, undefined, 'nor is it ever missing now'))
      }
      const points = desk.points().slice(from)
      assert.ok(points.length >= (15 * SEC) / every, `${points.length} each ${every}`)
      // Some of the first one was before that.
      for (const { cpu, cs } of points.slice(1)) {
        near(cpu, 100, 0.1)
        near(cs, 5, 0.5)
      }
    }
    const told = desk.beacons().slice(3)
    assert.ok(told.length > 6 && told.every(({ cpuSystem }) => cpuSystem !== undefined), 'and so for who is paired with it')
    await desk.stop()
  })

  test('gives the total when it was to, though the virtual machines answer a second late, and then the parts as they were in that time', async () => {
    const desk = await busyWindows({ programs: 10, windows: 5, guests: 45 })
    await desk.pass(25.5 * SEC)
    near(desk.now().percent, 60, 0.1)
    near(desk.now().system, 5, 0.1)
    // What was of the virtual machines is of Windows now, and PowerShell is slow.
    desk.doing({ programs: 10, windows: 85, guests: 5 })
    desk.takes.vms = 1_200
    const count = desk.points().length
    await desk.pass(4.8 * SEC)
    const { percent, system } = desk.now()
    assert.equal(desk.points().length, count + 1)
    near(percent, 96, 1, 'the total, a quarter of a second after it began')
    near(system, 86 / 10, 1, 'and a tenth of what the kernel did, as in the reading before')
    assert.equal(desk.points().at(-1)!.cs, system)
    await desk.pass(SEC)
    assert.equal(desk.now().percent, percent)
    near(desk.now().system, 77.5, 1, 'what it was')
    assert.equal(desk.points().length, count + 1, 'of the same reading')
    const then = desk.points().at(-1)!
    assert.equal(then.cs, desk.now().system)
    const { history } = await desk.snapshot()
    assert.equal(history.cs!.at(-1), Math.round(then.cs! * 10) / 10)
    // The paired one has what the beacon said until the next one says the rest.
    const there = (): HistoryPoint => desk.elsewhere().reduce((best, point) => (Math.abs(point.t - then.t) < Math.abs(best.t - then.t) ? point : best))
    near(there().cs, 8.6, 1)
    desk.takes.vms = 3
    await desk.pass(10 * SEC)
    near(there().cs, 77.5, 1)
    near(desk.now().system, 85, 0.1)
    near(desk.elsewhere().at(-1)!.cs, 85, 0.1)
    await desk.stop()
  })

  test('what comes late is told to a panel without holding up the next reading', async () => {
    for (const every of [SEC, 2 * SEC]) {
      const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
      await desk.watch(every)
      await desk.pass(10 * SEC)
      desk.takes.vms = 1_100
      const from = desk.posts().length
      for (let i = 0; i < 4; i += 1) {
        await desk.watch(every)
        await desk.pass(5 * SEC)
      }
      const [before, ...posts] = desk.posts().slice(from)
      const known = new Set(before!.appended[LOCAL_ID]!.t)
      /** How long after it was taken each reading was sent. */
      const waited = posts.flatMap(({ generatedAt, appended }) => appended[LOCAL_ID]!.t.filter((t) => !known.has(t) && known.add(t)).map((t) => generatedAt - t))
      assert.ok(waited.length > (12 * SEC) / every, String(waited.length))
      near(waited.reduce((sum, ms) => sum + ms, 0) / waited.length, 0, 200, `each ${every}, on average`)
      const system = posts.at(-1)!.appended[LOCAL_ID]!.cs!.slice(-8)
      assert.ok(system.length === 8 && system.every((cs) => cs !== null), String(system))
      await desk.stop()
    }
  })

  test('never tells them where nobody knows how long its virtual machines have run', async () => {
    const desk = await busyWindows({ programs: 80, windows: 10, guests: 10 })
    desk.state.knows = false
    await desk.pass(30 * SEC, () => assert.equal(desk.points().at(-1)?.cs, undefined))
    assert.ok(desk.points().length > 4)
    for (const point of [...desk.points(), ...desk.elsewhere()]) assert.equal('cs' in point, false)
    for (const beacon of desk.beacons()) assert.deepEqual(['cpuSystem' in beacon, 'systemBefore' in beacon], [false, false])
    await desk.stop()
  })
})
