// A Windows with its processor at the limit, end to end: what its cores say, a PowerShell that takes its
// time, the worker with its real readers, the panel that it tells, and a computer paired with it that reads
// its log. Every figure is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { createFleetBinding, type FleetReadyView } from '../dashboard/src/data/binding.ts'
import { addUp, divideAll, readAt } from '../dashboard/src/model/graph.ts'
import { cardsOf, hostOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import { chartsOf } from '../dashboard/src/model/view.ts'
import { BEACON_PREFIX, decodeBeacon } from '../src/beacon.ts'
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
  const adapter = () => ({ n: 'Ethernet', rx: time.now(), tx: time.now() })
  const answers: Record<string, () => unknown> = {
    net: adapter,
    nic: adapter,
    vms: () => (work(), state.knows ? { t: Math.floor(did.guests), s: 0 } : null)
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

  // Orca's command does not answer here: there is nothing to tell but the readings.
  const own = new FakeCli(time, () => new Promise(() => {}))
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

  // The panel, which has each post as soon as it is sent.
  let hear: (update: unknown) => void = () => {}
  const plugin = { request: (name: string, input?: unknown) => mounted.request(name, input as never) as Promise<any>, on: (_event: string, handler: (payload: any) => void) => ((hear = handler), { dispose: () => {} }) }
  let intervalMs = 5 * SEC
  const binding = createFleetBinding({ plugin }, { isVisible: () => true, onVisibilityChange: () => () => {}, view: () => ({ id: LOCAL_ID, intervalMs }), setInterval: time.setInterval, clearInterval: time.clearInterval, now: time.now })
  let heard = 0

  const entry = (poller: FleetPoller, id: string) => poller.entries().find(({ state }) => state.id === id)!
  return {
    ...state,
    state,
    /** Lets so long pass, in steps as short as what it takes to answer; `each` looks at every one. */
    async pass(ms: number, each = (): void => {}): Promise<void> {
      for (let left = ms; left > 0; left -= 5) {
        time.advance(5)
        await flush()
        for (const { event, payload } of mounted.posts.slice(heard)) if (event === 'fleet.update') hear(payload)
        heard = mounted.posts.length
        each()
      }
    },
    /** The panel has it read so often from now on; every 5 s until then. */
    async watch(ms: number): Promise<void> {
      intervalMs = ms
      binding.heartbeat()
      await flush()
    },
    /** What the panel says of the processor: the programs' part, the system's and all of it, in the figures of
     *  its card and in the last bar of its graph, whichever its style and its width; null while it has never had parts. */
    card(): { at: number; figures: (number | null)[]; bars: (number | null)[][] } | null {
      const { machines, thresholds } = binding.current() as FleetReadyView
      const now = time.now()
      const fleet = { machines, now, period: 30 * 60 * SEC, rate: 2 * SEC, thresholds, fahrenheit: false }
      const block = cardsOf(hostOf(machines[0]!, fleet, null, processesOf(machines[0]!, null, 'machine'))).find(({ part }) => part === 'cpu')!.blocks.find((one) => one.kind === 'pair')
      if (!block) return null
      const charts = chartsOf(block.pair)
      const ends = (['bars', 'pixels'] as const).flatMap((style) => [150, 300].map((width) => addUp(divideAll(charts, style, width, fleet.period, now).map((one) => readAt(one, style, one.slots.length - 1)))))
      const shown = (value: number | null): number | null => (value === null ? null : Math.round(value))
      return { at: ends[0]![2]!.at!, figures: charts.map((chart) => shown(chart.now)), bars: ends.map((reads) => reads.map(({ value }) => shown(value))) }
    },
    now: () => entry(monitor!.poller, LOCAL_ID).state.cpu,
    points: () => entry(monitor!.poller, LOCAL_ID).history.all(),
    elsewhere: () => entry(paired, 'desk').history.all().filter(({ cpuEst }) => !cpuEst),
    beacons: () => beacons().map((line) => decodeBeacon(line)!),
    async stop(): Promise<void> {
      time.clearInterval(ticking)
      binding.dispose()
      paired.stop()
      await mounted.deactivate()
    }
  }
}

const near = (value: number | null | undefined, wanted: number, by: number, what = ''): void => assert.ok(typeof value === 'number' && Math.abs(value - wanted) <= by, `${what}: ${value}, and not ${wanted}`)

describe('a Windows with its processor at the limit', () => {
  test('tells the programs from the system in every reading, but for one when it takes long to find the network', async () => {
    const desk = await busyWindows({ programs: 20, windows: 5, guests: 10 })
    await desk.pass(16 * SEC)
    desk.doing({ programs: 85, windows: 5, guests: 10 })
    Object.assign(desk.takes, { net: 1_600, mem: 40, vms: 20 })
    // Also with a panel that reads it so often that what one reading asks is not over when the next begins.
    for (const every of [5 * SEC, 2 * SEC, SEC]) {
      if (every < 5 * SEC) await desk.watch(every)
      await desk.pass(every)
      const from = desk.points().length
      await desk.pass(65 * SEC)
      const points = desk.points().slice(from)
      assert.ok(points.length >= (50 * SEC) / every, `${points.length} each ${every}`)
      // The network adapter is looked for once a minute, which is over before the next reading but at one a second.
      const late = points.filter(({ cs }) => cs === undefined).length
      assert.ok(every === SEC ? late === 1 || late === 2 : late === 0, `${late} each ${every}`)
      for (const { cpu, cs } of points) {
        near(cpu, 100, 0.1)
        if (cs !== undefined) near(cs, 5, 0.5)
      }
    }
    const told = desk.beacons().slice(4)
    assert.ok(told.length > 30 && told.filter(({ cpuSystem }) => cpuSystem === undefined).length <= 2, 'and so for who is paired with it')
    await desk.stop()
  })

  test('a reading whose answer comes late has its total when it was to and no more, and the next one is right', async () => {
    const desk = await busyWindows({ programs: 10, windows: 5, guests: 45 })
    await desk.pass(25.5 * SEC)
    near(desk.now().percent, 60, 0.1)
    near(desk.now().system, 5, 0.1)
    assert.equal(desk.card()!.figures[1], 5)
    // What was of the virtual machines is of Windows now, and PowerShell is slow, once.
    desk.doing({ programs: 10, windows: 85, guests: 5 })
    desk.takes.vms = 1_200
    const from = desk.points().length
    await desk.pass(4.8 * SEC)
    desk.takes.vms = 3
    const whole = (): void => {
      assert.equal(desk.points().length, from + 1)
      near(desk.now().percent, 96, 1, 'the total, a quarter of a second after it began')
      assert.deepEqual([desk.now().system, desk.points().at(-1)!.cs, desk.beacons().at(-1)!.cpuSystem], [undefined, undefined, undefined])
      const card = desk.card()
      for (const bar of card?.bars ?? []) assert.deepEqual(bar, [null, null, card!.figures[2]], 'the last bar is whole')
    }
    whole()
    await desk.pass(SEC)
    whole()
    await desk.pass(10 * SEC)
    for (const points of [desk.points(), desk.elsewhere()]) {
      const then = points.findIndex(({ cpu }, i) => i > 3 && cpu! > 90)
      assert.equal(points[then]!.cs, undefined)
      for (const { cpu, cs } of points.slice(then + 1)) {
        near(cpu, 100, 0.1)
        near(cs, 85, 0.5)
      }
      assert.ok(points.length > then + 2)
    }
    await desk.stop()
  })

  test('the last bar of the panel has its two parts, which are the figures under it, and come to the one over it', async () => {
    const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
    await desk.watch(2 * SEC)
    await desk.pass(16 * SEC)
    Object.assign(desk.takes, { net: 1_300, vms: 20 })
    const seen = new Set<number>()
    await desk.pass(10 * SEC, () => {
      const { at, figures, bars } = desk.card()!
      seen.add(at)
      assert.deepEqual(figures, [70, 30, 100])
      for (const bar of bars) assert.deepEqual(bar, figures)
    })
    assert.ok(seen.size > 3)
    await desk.stop()
  })

  test('never tells them while nobody knows how long its virtual machines have run, or it does not answer', async () => {
    for (const given of [{ knows: false }, { takes: { vms: 600 * SEC } }]) {
      const desk = await busyWindows({ programs: 80, windows: 10, guests: 10 })
      if (given.takes) Object.assign(desk.takes, given.takes)
      else desk.state.knows = false
      await desk.pass(30 * SEC, () => assert.equal(desk.points().at(-1)?.cs, undefined))
      assert.ok(desk.points().length > 4 && desk.elsewhere().length > 2)
      for (const point of [...desk.points(), ...desk.elsewhere()]) assert.equal('cs' in point, false)
      for (const beacon of desk.beacons()) assert.equal('cpuSystem' in beacon, false)
      await desk.stop()
    }
  })
})
