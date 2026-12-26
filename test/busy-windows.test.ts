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
  /** How many of them get to the other computer. */
  let heardElsewhere = Number.POSITIVE_INFINITY

  // The other computer, which asks this one for its log.
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'desk', name: 'desk', runtimeId: 'rt-desk' }] }, { runtimeId: 'other' }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), runtimeId: args.includes('desk') ? 'rt-desk' : 'other' }))
    if (args[1] === 'list') return okResult(envelope({ plugins: [{ pluginKey: KEY, status: 'running' }] }))
    return okResult(envelope({ pluginKey: KEY, lines: beacons().slice(0, heardElsewhere).map((line) => ({ line, ts: time.now(), level: 'info' })), cursor: 'c:1' }))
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
    snapshot: async () => ((await mounted.request('fleet.snapshot')) as FleetSnapshot).machines[0]!,
    /** What the panel says of the processor: the programs' part, the system's and all of it, in the figures of
     *  its card and in the last bar of its graph, whichever its style and its width; null while it has no parts. */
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
    /** Nothing more that it writes gets to the other one. */
    cut: (): void => void (heardElsewhere = beacons().length),
    elsewhere: () => entry(paired, 'desk').history.all().filter(({ cpuEst }) => !cpuEst),
    posts: () => mounted.posts.filter(({ event }) => event === 'fleet.update').map(({ payload }) => payload as unknown as FleetUpdate),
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
  test('tells the programs from the system in every reading, however long the network takes to answer', async () => {
    const desk = await busyWindows({ programs: 20, windows: 5, guests: 10 })
    await desk.pass(16 * SEC)
    desk.doing({ programs: 85, windows: 5, guests: 10 })
    Object.assign(desk.takes, { net: 1_300, mem: 40, vms: 20 })
    // With a panel that reads it so often that what one reading asks is not over when the next begins.
    for (const every of [2 * SEC, SEC]) {
      const from = desk.points().length
      await desk.watch(every)
      await desk.pass(20 * SEC, () => assert.notEqual(desk.now().system, undefined, 'nor is it ever missing now'))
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

  test('the last bar of the panel has its two parts, which are the figures under it, and come to the one over it', async () => {
    const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
    await desk.watch(2 * SEC)
    await desk.pass(16 * SEC)
    Object.assign(desk.takes, { net: 1_300, vms: 20 })
    /** What the card has said of each reading, one thing after another. */
    const said = new Map<number, string[]>()
    const look = (): void => {
      const { at, figures, bars } = desk.card()!
      const [user, system, total] = figures as [number, number, number]
      assert.ok(system !== null && user + system === total, String(figures))
      for (const bar of bars) assert.deepEqual(bar, figures, 'the bar is what they say, also while it is put right')
      const all = said.get(at) ?? []
      if (all.at(-1) !== String(figures)) said.set(at, [...all, String(figures)])
    }
    await desk.pass(10 * SEC, look)
    assert.deepEqual([said.size > 3, [...said.values()].every((all) => String(all) === '70,30,100')], [true, true], 'and nothing moves while nothing changes')
    // Windows works for itself, just as its answers come a second late.
    said.clear()
    desk.doing({ programs: 10, windows: 80, guests: 10 })
    desk.takes.vms = 1_100
    await desk.pass(15 * SEC, look)
    const all = [...said.values()].map((figures) => figures.map((one) => one.split(',').map(Number)))
    assert.ok(all.length > 5)
    for (const one of all) {
      assert.ok(one.length <= 2, 'it is put right once')
      assert.equal(new Set(one.map(([, , total]) => total)).size, 1, 'in what each part has, and not in how high it is')
    }
    assert.ok(all.some(([first, then]) => then && Math.abs(first![1]! - then[1]!) > 5), 'when all of it changes')
    for (const [first, then] of all.slice(3)) assert.ok(!then || Math.abs(first![1]! - then[1]!) <= 1, 'and hardly else')
    await desk.stop()
  })

  test('an answer that never comes leaves nothing as if it had been measured, here or in the paired one', async () => {
    const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
    await desk.pass(21 * SEC)
    const from = desk.points().at(-1)!.t
    const parts = (points: HistoryPoint[]): unknown[] => points.filter(({ t }) => t > from + SEC).map(({ cs }) => cs)
    // PowerShell stops answering, and is ended in the end.
    desk.takes.vms = 600 * SEC
    await desk.pass(5 * SEC)
    assert.deepEqual([parts(desk.points()).length, desk.beacons().at(-1)!.systemUnsure], [1, true])
    near(parts(desk.points())[0] as number, 30, 0.1, 'while the answer may come')
    await desk.pass(6 * SEC)
    assert.deepEqual([parts(desk.points()), desk.now().system], [[undefined, undefined], undefined], 'and not once another reading has')
    await desk.pass(25 * SEC)
    assert.ok(parts(desk.points()).length > 5 && parts(desk.elsewhere()).length > 5)
    for (const points of [desk.points(), desk.elsewhere()]) assert.ok(parts(points).every((cs) => cs === undefined), String(parts(points)))
    assert.ok(desk.points().filter(({ t }) => t <= from).some(({ cs }) => cs !== undefined), 'what was measured stays')
    await desk.stop()
  })

  test('nor does the last thing that is heard of a computer, or an answer that comes when nobody waits for it any more', async () => {
    const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
    await desk.pass(21 * SEC)
    const from = desk.points().at(-1)!.t
    desk.takes.vms = 5_600
    await desk.pass(5 * SEC)
    desk.takes.vms = 3
    await desk.pass(15 * SEC)
    for (const points of [desk.points(), desk.elsewhere()]) assert.equal(points.find(({ t }) => t > from + SEC)!.cs, undefined)
    near(desk.elsewhere().at(-1)!.cs, 30, 0.1, 'and then it goes on')
    desk.takes.vms = 1_500
    await desk.pass(5 * SEC)
    assert.equal(desk.beacons().at(-1)!.systemUnsure, true)
    const { t } = desk.elsewhere().at(-1)!
    near(desk.elsewhere().at(-1)!.cs, 30, 0.1, 'it is what there is for now')
    desk.cut()
    await desk.pass(30 * SEC)
    assert.equal(desk.elsewhere().find((point) => point.t === t)!.cs, undefined)
    await desk.stop()
  })

  test('what comes late is told to a panel at once, unless the next reading would have to wait for its turn', async () => {
    for (const [every, vms] of [[SEC, 1_100], [2 * SEC, 600], [2 * SEC, 1_100], [5 * SEC, 1_100], [5 * SEC, 4_600]] as const) {
      const desk = await busyWindows({ programs: 60, windows: 30, guests: 10 })
      await desk.watch(every)
      await desk.pass(10 * SEC)
      // Each reading has another share than the one before, for what is put right to be seen.
      desk.takes.vms = vms
      const from = desk.posts().length
      for (let i = 0; i < 20; i += 1) {
        desk.doing(i % 2 ? { programs: 60, windows: 30, guests: 10 } : { programs: 20, windows: 20, guests: 60 })
        await desk.pass(SEC)
      }
      const posts = desk.posts().slice(from).map(({ generatedAt, appended }) => ({ at: generatedAt, cs: new Map(appended[LOCAL_ID]!.t.map((t, i) => [t, appended[LOCAL_ID]!.cs?.[i] ?? null])) }))
      const readings = desk.points().map(({ t }) => t)
      let alone = 0
      let together = 0
      for (const [i, { at, cs }] of posts.entries()) {
        const before = posts[i - 1]?.cs
        if (!before || ![...cs].some(([t, system]) => before.has(t) && before.get(t) !== system)) continue
        if ([...cs.keys()].some((t) => !before.has(t))) together += 1
        else {
          alone += 1
          const next = readings.find((t) => t > at)
          assert.ok(!next || next - at >= SEC, `each ${every}: ${next! - at} ms before the next one`)
        }
      }
      const said = `each ${every}, ${vms} ms late: ${alone} alone and ${together} with a reading`
      if (every === SEC || vms > 4 * SEC) assert.ok(alone === 0 && together > 0, said)
      else assert.ok(alone > 1, said)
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
