// The real wiring (src/monitor.ts) under Orca's mountWorker, with a fake CLI and a fake clock, so
// no real `orca` command runs. The worker's default export is exercised for its shape only.
import { readFileSync } from 'node:fs'
import { mock } from 'node:test'
import { assert, describe, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { BEACON_PREFIX, decodeBeacon } from '../src/beacon.ts'
import type { About, BatteryWear, FleetSnapshot, LocalSample } from '../src/model.ts'
import { readOrcaVersion } from '../src/orca-version.ts'
import { startMonitor, type Monitor, type MonitorDeps } from '../src/monitor.ts'
import { StayingSmi } from '../src/nvidia-smi.ts'
import * as worker from '../src/worker.ts'
import type { JsonValue, OrcaWorkerApi } from 'orca/worker'
import type { CommandResult } from '../src/cli.ts'
import { diagnosticsFor, envelope, FakeCli, FakeTime, flush, gaps, isDiag, localSample, okResult } from './helpers.ts'

function fakeDeps(time: FakeTime, cli: FakeCli, override: { cliPath?: string | null; platform?: string; more?: Partial<MonitorDeps> } = {}): MonitorDeps {
  let reading = 0
  let last: ReturnType<typeof localSample> | null = null
  return {
    now: time.now,
    setInterval: time.setInterval,
    clearInterval: time.clearInterval,
    setTimeout: time.setTimeout,
    clearTimeout: time.clearTimeout,
    sampler: {
      sample: () => {
        reading += 1
        last = localSample({ t: time.now(), cpu: { total: 20 + reading, perCore: [20, 22, 24, 26] } })
        return last
      },
      latest: () => last
    },
    resolveCli: (cliPath) =>
      cliPath === '/bad/orca'
        ? { path: null, source: 'setting', tried: [cliPath], error: 'The CLI path in settings cannot be run: /bad/orca' }
        : { path: override.cliPath ?? '/fake/orca', source: 'bundled', tried: [], error: null },
    createRunner: () => ({ run: cli.run, stop: () => {} }),
    localName: () => 'this-desktop',
    runId: () => 'cafe01',
    workerFile: '/home/u/code/fleetstats/src/worker.ts',
    declaredCommands: ['fleet.show'],
    version: '9.9.9',
    platform: override.platform ?? 'darwin',
    ...override.more
  }
}

function fakeCli(time: FakeTime, options: { failList?: () => boolean } = {}): FakeCli {
  return new FakeCli(time, (args) => {
    if (args[0] === 'environment' && options.failList?.()) return { ...okResult(''), spawnError: 'spawn EACCES' }
    if (args[0] === 'environment') {
      return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box', runtimeId: 'rt-a' }] }, { runtimeId: 'local' }))
    }
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), load1: 4, cores: 8 }))
    if (args[0] === 'plugin' && args[1] === 'list' && !args.includes('--environment')) {
      return okResult(envelope({ plugins: [{ pluginKey: 'local.fleetstats', status: 'running', isDev: true, panels: [{ id: 'fleet' }] }] }))
    }
    if (args[0] === 'plugin' && args[1] === 'list') return okResult(envelope({ plugins: [] }))
    if (args[0] === 'plugin' && args[1] === 'open') return okResult(envelope({ pluginKey: args[2], panelId: 'fleet' }))
    return okResult(envelope(null))
  })
}

async function mount(
  settings: Record<string, JsonValue> = {},
  statusBar?: () => unknown,
  options: { time?: FakeTime; /** What Orca answers in another way. */ respond?: (host: ReturnType<typeof mockHost>) => void; platform?: string; failList?: () => boolean; /** Orca's command does not answer yet. */ hold?: boolean; more?: (time: FakeTime) => Partial<MonitorDeps> } = {}
) {
  const { time = new FakeTime() } = options
  const cli = fakeCli(time, { failList: options.failList })
  cli.hold = options.hold === true
  let monitor: Monitor | null = null
  let workerOrca: OrcaWorkerApi | null = null
  const host = mockHost(statusBar ? { settings, results: { 'statusBar.update': statusBar } } : { settings })
  options.respond?.(host)
  const mounted = await mountWorker(
    {
      default: async (orca) => {
        workerOrca = orca
        monitor = await startMonitor(orca, fakeDeps(time, cli, { platform: options.platform, more: options.more?.(time) }))
      },
      deactivate: async () => monitor?.stop()
    },
    { host }
  )
  const settle = async () => {
    for (let i = 0; i < 10; i += 1) {
      await flush()
      time.advance(0)
    }
  }
  return { time, cli, mounted, host, monitor: () => monitor!, orca: () => workerOrca!, settle }
}

test('the worker module has the shape Orca calls', () => {
  assert.equal(typeof worker.default, 'function')
  assert.equal(typeof worker.deactivate, 'function')
  assert.equal(worker.localMachineName('build-box.local'), 'build-box')
  assert.equal(worker.localMachineName('Example.localdomain'), 'Example')
  assert.equal(worker.localMachineName('192.0.2.7'), '192.0.2.7')
  assert.equal(worker.localMachineName(''), 'This machine')
})

test("the worker reads its version from its manifest, and only a plain version", () => {
  const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { version: string }
  assert.equal(worker.pluginVersion(), manifest.version)
  assert.equal(worker.pluginVersion(() => '{"version":"1.4.0-beta.2"}'), '1.4.0-beta.2')
  assert.equal(worker.pluginVersion(() => '{"version":"<b>1</b>"}'), null)
  assert.equal(worker.pluginVersion(() => 'not json'), null)
})

test('answers fleet.snapshot and fleet.heartbeat, and a heartbeat turns on fast polling', async () => {
  const t = await mount()
  const snap = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
  assert.equal(snap.v, 1)
  assert.equal(snap.mode, 'fast')
  assert.equal(snap.machines[0]?.id, 'local')
  assert.equal(snap.machines[0]?.name, 'this-desktop')
  assert.equal(snap.cli.source, 'bundled')
  assert.deepEqual(snap.thresholds.cpu, { busy: 70, strained: 85, critical: 95 }, 'thresholds travel with the snapshot')
  assert.equal(snap.thresholds.ramUsedBusy, 90, "and RAM in use's, which the memory chart bands")
  await t.settle()
  const beat = (await t.mounted.request('fleet.heartbeat')) as { ok: boolean; mode: string }
  assert.deepEqual([beat.ok, beat.mode], [true, 'fast'])
  const machines = t.monitor().poller.entries().map((e) => e.state.id)
  assert.deepEqual(machines, ['local', 'env-a'])
  assert.deepEqual(t.mounted.refusals, [])
  await t.mounted.deactivate()
})

test('what this computer is goes in the log as soon as it is known, and then once a minute', async () => {
  const time = new FakeTime()
  const cli = fakeCli(time)
  let about: About | undefined
  let monitor: Monitor | null = null
  const deps = fakeDeps(time, cli)
  const sample = deps.sampler.sample
  const mounted = await mountWorker({
    default: async (orca) => void (monitor = await startMonitor(orca, { ...deps, sampler: { ...deps.sampler, sample: () => ({ ...sample(), ...(about && { about }) }) } })),
    deactivate: async () => monitor?.stop()
  }, { host: mockHost({ settings: {} }) })
  const beacons = () => mounted.logs.flatMap((line) => decodeBeacon(line) ?? [])
  const pass = async (ms: number) => {
    for (let i = 0; i < ms; i += 1_000) {
      time.advance(1_000)
      await flush()
    }
  }
  await pass(10_000)
  assert.ok(beacons().length > 1 && beacons().every((one) => !one.about))
  about = { system: 'Example Linux 12' }
  const before = beacons().length
  await pass(180_000)
  const since = beacons().slice(before).map((one) => one.about?.system ?? '')
  assert.deepEqual([since.length, since[0], since.filter(Boolean).length], [36, 'Example Linux 12', 4])
  // Nothing else is left out with it.
  assert.ok(beacons().every((one) => one.cpu !== null && one.perCore?.length === 4))
  await mounted.deactivate()
})

test('the real worker, as it is turned off, ends the nvidia-smi that stays', () => {
  const stop = mock.method(StayingSmi.prototype, 'stop')
  worker.realDeps().dispose!()
  stop.mock.restore()
  assert.equal(stop.mock.callCount(), 1)
})

describe('the pace a panel asks for', () => {
  const everyHost = (intervalMs: number) => ({ view: { id: null, intervalMs } })
  /** The worker long after its own first reading, and when it has read the paired host since, in seconds. */
  async function running() {
    const t = await mount()
    await t.settle()
    await runFor(t, 20_000)
    const from = t.time.now()
    return { ...t, reads: () => t.cli.calls.filter(({ args, at }) => isDiag('env-a')(args) && at >= from).map(({ at }) => (at - from) / 1_000) }
  }

  test('counts from its first request, also when it is slower than the usual one', async () => {
    for (const [seconds, expected] of [[2, [0, 2, 4]], [10, [0]]] as const) {
      const t = await running()
      await t.mounted.request('fleet.snapshot', everyHost(seconds * 1_000))
      await runFor(t, 5_000)
      assert.deepEqual(t.reads(), expected, `every ${seconds} s, before the first heartbeat`)
      await t.mounted.deactivate()
    }
  })

  test('is that of this computer too', async () => {
    const t = await running()
    // The fake sampler's CPU climbs by one with every reading.
    const taken = (): number => t.monitor().poller.stateOf('local')!.cpu.percent!
    const before = taken()
    await t.mounted.request('fleet.snapshot', everyHost(500))
    await runFor(t, 4_000)
    assert.equal(taken() - before, 8)
    await t.mounted.deactivate()
  })

  test('is the last one said, by whichever of two panels, and one that does not say it changes it only with its heartbeat', async () => {
    const t = await running()
    const said: (number | null)[] = []
    for (const [name, input] of [['fleet.snapshot', everyHost(2_000)], ['fleet.snapshot', everyHost(10_000)], ['fleet.snapshot'], ['fleet.heartbeat', everyHost(2_000)], ['fleet.heartbeat']] as const) {
      await t.mounted.request(name, input)
      said.push(t.monitor().poller.viewIntervalOf('env-a'))
    }
    assert.deepEqual(said, [2_000, 10_000, 10_000, 2_000, null])
    await t.mounted.deactivate()
  })

  test('has a beat of its own, which ends when no panel is open, and is there again with the next', async () => {
    const t = await running()
    await runFor(t, 60_000)
    /** How many times something is done in a second, but for what is done with no panel. */
    const beats = async (): Promise<number> => {
      const tick = mock.method(t.monitor().poller, 'tick')
      await runFor(t, 1_000)
      tick.mock.restore()
      return tick.mock.callCount()
    }
    const least = t.time.pending
    assert.ok((await beats()) <= 2)
    for (let i = 0; i < 2; i += 1) {
      await t.mounted.request('fleet.snapshot', everyHost(500))
      await t.mounted.request('fleet.heartbeat', everyHost(500))
      assert.ok((await beats()) >= 20)
      await runFor(t, 30_000)
      assert.ok((await beats()) <= 2, 'it has closed')
      assert.ok(t.time.pending <= least)
    }
    // One slower than this computer reads itself has none, also when it comes after a faster one.
    for (const ms of [10_000, 500, 10_000]) {
      await t.mounted.request('fleet.heartbeat', everyHost(ms))
      // Each read that ends, of those that it begins with, looks for another.
      await runFor(t, 3_000)
      const times = await beats()
      assert.ok(ms === 500 ? times >= 20 : times <= 2, `${ms}: ${times}`)
    }
    await t.mounted.request('fleet.heartbeat', everyHost(500))
    await t.mounted.deactivate()
    assert.equal(t.time.pending, 0)
  })

  test('is the usual one for a panel that never says it', async () => {
    const t = await running()
    await t.mounted.request('fleet.snapshot')
    await runFor(t, 5_000)
    await t.mounted.request('fleet.heartbeat')
    await runFor(t, 5_000)
    assert.deepEqual(t.reads(), [0, 5, 10])
    await t.mounted.deactivate()
  })
})

test('what this computer is is known from the first answer, before the sampler has read it', async () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    const t = await mount({}, undefined, { platform })
    const snap = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
    assert.equal(t.monitor().poller.entries()[0]?.state.host.hostname, null, 'no sample yet')
    assert.equal(snap.machines[0]?.host.platform, platform)
    await t.mounted.deactivate()
  }
})

test('writes a beacon line every 5 s that decodes back', async () => {
  const t = await mount()
  t.time.advance(5_000)
  t.time.advance(5_000)
  const beacons = t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX))
  assert.equal(beacons.length, 2)
  const decoded = beacons.map((line) => decodeBeacon(line))
  assert.deepEqual(decoded.map((b) => [b?.run, b?.seq]), [['cafe01', 1], ['cafe01', 2]])
  assert.ok(beacons.every((line) => line.length < 4_096))
  await t.mounted.deactivate()
})

describe('the line that paired hosts read, every 5 s', () => {
  const TURN = 5_000
  /** A worker whose own readings take `takes()` ms, fail or never end. `pass` lets time go by with a panel open at
   *  `rate`, or with none. */
  async function writing(takes: () => number | 'fails' | 'never') {
    const lines: { at: number; t: number; seq: number }[] = []
    /** When each reading began, and when each ended. */
    const began: number[] = []
    const ended: number[] = []
    let last: LocalSample | null = null
    let slept = 0
    const more = (time: FakeTime): Partial<MonitorDeps> => ({
      now: () => time.now() + slept,
      sampler: {
        prepare: () => {
          began.push(time.now())
          const ms = takes()
          if (ms === 'fails') return Promise.reject(new Error('no reading'))
          return new Promise((resolve) => void (ms !== 'never' && time.setTimeout(resolve, ms)))
        },
        sample: () => {
          ended.push(time.now())
          return (last = localSample({ t: time.now() + slept }))
        },
        latest: () => last
      }
    })
    const t = await mount({}, undefined, { more })
    const start = t.time.now()
    let read = 0
    const pass = async (ms: number, rate: number | null = null): Promise<void> => {
      for (let gone = 0; gone < ms; gone += 10) {
        if (rate !== null && gone % TURN === 0) await t.mounted.request('fleet.heartbeat', { view: { id: null, intervalMs: rate } })
        t.time.advance(10)
        await flush()
        for (const line of t.mounted.logs.slice(read)) {
          const beacon = decodeBeacon(line)
          if (beacon) lines.push({ at: t.time.now(), t: beacon.t, seq: beacon.seq })
        }
        read = t.mounted.logs.length
      }
    }
    /** The turn of each line. One that is written up to 3 s late is still of its own. */
    const turns = (): number[] => lines.map(({ at }) => Math.floor((at - start) / TURN))
    return { ...t, start, lines, began, ended, pass, turns, sleep: (ms: number) => void (slept += ms) }
  }
  const upTo = (last: number): number[] => Array.from({ length: last }, (_, i) => i + 1)

  test('is written at each turn with the panel open at any pace, with a reading that there is anyway', async () => {
    for (const rate of [null, 100, 500, 2_000]) {
      const t = await writing(() => 60)
      await t.pass(120_000, rate)
      await t.pass(1_000)
      assert.deepEqual(t.turns(), upTo(24), `a panel at ${rate} ms`)
      assert.deepEqual(t.lines.map(({ seq }) => seq), upTo(24))
      assert.ok(t.lines.every((line) => t.ended.includes(line.t) && line.at - line.t < 80), 'with the time of its reading')
      const readFor = t.lines.filter(({ at }, i) => t.began.some((began) => began > t.start + (i + 1) * TURN && began < at))
      assert.deepEqual(readFor, [], 'no reading begins between a turn and its line')
      await t.mounted.deactivate()
    }
  })

  test('is one for each turn too with readings that are slow, fail or never end', async () => {
    for (const takes of [900, 2_900, 7_000, 'fails', 'never'] as const) {
      for (const rate of [null, 100, 500]) {
        const t = await writing(() => takes)
        await t.pass(60_000, rate)
        await t.pass(4_000)
        assert.deepEqual(t.turns(), upTo(12), `${takes}, a panel at ${rate} ms`)
        await t.mounted.deactivate()
      }
    }
  })

  test('is one for each turn while the panel opens, closes and changes its pace', async () => {
    let i = 0
    const t = await writing(() => [60, 700, 10, 1_900, 'fails' as const][i++ % 5]!)
    for (const [ms, rate] of [[4_930, null], [7_110, 100], [13_050, 500], [21_340, null], [3_570, 100], [4_990, 2_000], [30_010, 100], [35_000, null]] as const) await t.pass(ms, rate)
    assert.deepEqual(t.turns(), upTo(23))
    await t.mounted.deactivate()
  })

  test('is not made up for after a sleep, in which the timers stand still', async () => {
    const t = await writing(() => 60)
    await t.pass(14_500, 100)
    // With a reading for the panel under way.
    while (t.began.length === t.ended.length) await t.pass(10)
    t.sleep(3_600_000)
    await t.pass(20_000, 100)
    assert.deepEqual(t.turns(), upTo(6))
    assert.deepEqual(gaps(t.lines.map(({ t }) => t)).map((ms) => Math.round(ms / TURN)), [1, 721, 1, 1, 1])
    await t.mounted.deactivate()
  })

  test('is not written while the setting is off, nor made up for once it is on', async () => {
    const t = await writing(() => 60)
    await t.pass(11_000, 100)
    await t.orca().settings.set('beacon', false)
    await t.pass(20_000, 100)
    await t.orca().settings.set('beacon', true)
    await t.pass(11_000, 100)
    assert.deepEqual(t.turns(), [1, 2, 7, 8])
    await t.mounted.deactivate()
  })
})

test('how worn the battery is goes in a beacon as soon as it is known or is another, and once a minute', async () => {
  const wears: Record<number, BatteryWear | undefined> = { 3: { cycles: [193] }, 20: { cycles: [194] }, 30: undefined }
  let seq = 0
  const more = (time: FakeTime): Partial<MonitorDeps> => {
    let wear: BatteryWear | undefined
    const sample = (): LocalSample => {
      seq += 1
      if (seq in wears) wear = wears[seq]
      return localSample({ t: time.now(), system: { net: null, disk: null, gpu: null, battery: { present: true, percent: 47, state: 'discharging', source: 'battery', minutesRemaining: 130, watts: -14 - seq / 10, ...(wear && { wear }) } } })
    }
    return { sampler: { sample, latest: () => null } }
  }
  const t = await mount({}, undefined, { more })
  for (let i = 0; i < 50; i += 1) t.time.advance(5_000)
  const beacons = t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).map((line) => decodeBeacon(line)!)
  assert.equal(beacons.length, 50)
  assert.deepEqual(beacons.flatMap(({ seq, system }) => ('wear' in system!.battery! ? [[seq, system!.battery.wear]] : [])), [[1, null], [3, { cycles: [193] }], [12, { cycles: [193] }], [20, { cycles: [194] }], [24, { cycles: [194] }], [30, null], [36, null], [48, null]])
  assert.ok(beacons.every(({ system }) => system!.battery!.watts! < -14), 'and the watts in every one')
  await t.mounted.deactivate()
})

test('the beacon can be turned off in settings', async () => {
  const t = await mount({ beacon: false })
  t.time.advance(10_000)
  assert.equal(t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).length, 0)
  await t.mounted.deactivate()
})

test('posts fleet.update to open panels and keeps the status bar item current', async () => {
  const t = await mount()
  await t.mounted.request('fleet.heartbeat')
  await t.settle()
  t.time.advance(1_000)
  await t.settle()
  const posts = t.mounted.posts.filter((p) => p.event === 'fleet.update')
  assert.ok(posts.length >= 1)
  const last = posts[posts.length - 1]!.payload as { machines: { id: string }[]; seq: number }
  assert.deepEqual(last.machines.map((m) => m.id), ['local', 'env-a'])
  const statusCalls = t.host.callsOf('statusBar.update') as { id: string; text: string; tone: string }[]
  assert.ok(statusCalls.length >= 1)
  assert.equal(statusCalls[statusCalls.length - 1]!.id, 'fleet')
  assert.match(statusCalls[statusCalls.length - 1]!.text, /^~?\d+% · \d+%$/)
  assert.deepEqual(t.mounted.refusals, [])
  await t.mounted.deactivate()
})

test('reads settings, and follows a change', async () => {
  const t = await mount({ slowIntervalSeconds: 30, cpuBusyPercent: 40 })
  assert.equal(t.monitor().settings().slowIntervalMs, 30_000)
  assert.equal(t.monitor().settings().health.cpu.busy, 40)
  assert.equal(t.monitor().poller.intervalMs(), 30_000)
  await t.orca().settings.set('slowIntervalSeconds', 45)
  await t.settle()
  assert.equal(t.monitor().settings().slowIntervalMs, 45_000)
  assert.equal(t.monitor().poller.intervalMs(), 45_000)
  await t.orca().settings.set('cliPath', '/bad/orca')
  await t.settle()
  const snap = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
  assert.match(snap.cli.error ?? '', /cannot be run/)
  assert.deepEqual(t.mounted.refusals, [])
  await t.mounted.deactivate()
})

describe('while Orca does not say the settings', () => {
  /** Whether it says them, and with what is kept there. */
  async function unsaid(settings: Record<string, JsonValue>, says = false) {
    let isSaid = says
    let asked = 0
    const time = new FakeTime()
    const t = await mount(settings, undefined, {
      time,
      respond: (host) =>
        host.respond('settings.get', () => {
          asked += 1
          if (!isSaid) throw hostError('unavailable')
          return { settings: host.data().settings }
        })
    })
    const beacons = (): number => t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).length
    return { ...t, beacons, asked: () => asked, say: (on: boolean) => void (isSaid = on) }
  }

  test('nothing of this computer is published, for one that has that off; and it is asked again until it does', async () => {
    for (const beacon of [false, true]) {
      const t = await unsaid({ beacon, cpuBusyPercent: 40 })
      await runFor(t, 21_000)
      assert.deepEqual([t.beacons(), t.monitor().settings().health.cpu.busy], [0, 70])
      assert.ok(t.asked() >= 4, String(t.asked()))
      t.say(true)
      await runFor(t, 11_000)
      const asked = t.asked()
      assert.deepEqual([t.beacons() > 0, t.monitor().settings().beacon, t.monitor().settings().health.cpu.busy], [beacon, beacon, 40])
      await runFor(t, 20_000)
      assert.equal(t.asked(), asked, 'and no more, once it has')
      await t.mounted.deactivate()
    }
  })

  test('when it does not say what has changed they stay as they were, but nothing is published until it does', async () => {
    for (const [before, after] of [[true, false], [false, false], [true, true]] as const) {
      const t = await unsaid({ beacon: before, slowIntervalSeconds: 45 }, true)
      await runFor(t, 11_000)
      assert.equal(t.beacons() > 0, before)
      t.say(false)
      await t.orca().settings.set('beacon', after)
      await t.settle()
      const last = t.beacons()
      await runFor(t, 60_000)
      assert.deepEqual([t.monitor().settings().slowIntervalMs, t.beacons() - last], [45_000, 0], `${before}, ${after}`)
      t.say(true)
      await runFor(t, 11_000)
      assert.deepEqual([t.monitor().settings().beacon, t.beacons() > last], [after, after])
      await t.mounted.deactivate()
    }
  })

  test('what it says of before a change does not count when it comes after what it says of that', async () => {
    const answers: (() => void)[] = []
    let isSlow = false
    const t = await mount({ beacon: true }, undefined, {
      respond: (host) =>
        host.respond('settings.get', () => {
          const said = { settings: { ...host.data().settings } }
          return isSlow ? new Promise((resolve) => answers.push(() => resolve(said))) : said
        })
    })
    await t.settle()
    isSlow = true
    await t.orca().settings.set('cpuBusyPercent', 40)
    await t.orca().settings.set('beacon', false)
    await t.settle()
    assert.equal(answers.length, 2)
    for (const answer of answers.reverse()) {
      answer()
      await t.settle()
    }
    const { beacon, health } = t.monitor().settings()
    assert.deepEqual([beacon, health.cpu.busy], [false, 40])
    await t.mounted.deactivate()
  })
})

test('a host that had its readings off before the manifest had no settings has them off', async () => {
  const t = await mount({ language: 'auto', statusBar: 'local', slowIntervalSeconds: 60, cliPath: '', beacon: false, backgroundMonitoring: true, memoryAlerts: true })
  await runFor(t, 31_000)
  assert.deepEqual(t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)), [])
  await t.mounted.deactivate()
})

test('a host whose setting for its readings makes no sense publishes none', async () => {
  for (const beacon of [null, 'true', 1, 0, 'off', {}]) {
    const t = await mount({ beacon })
    await runFor(t, 11_000)
    assert.deepEqual([t.monitor().settings().beacon, t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX))], [false, []], JSON.stringify(beacon))
    await t.mounted.deactivate()
  }
})

describe('where a person says that the command of Orca is', () => {
  const written = '/home/ana/secret-project/bin/orca'

  test('is said in the panel when it cannot be run, and never in the log, which paired computers read', async () => {
    const cannot = (cliPath: string | null) => (cliPath ? { path: null, source: 'setting', tried: [cliPath], error: `The CLI path in settings cannot be run: ${cliPath}` } : { path: '/fake/orca', source: 'bundled', tried: [], error: null })
    for (const isThere of [true, false]) {
      const t = await mount(isThere ? { cliPath: written } : {}, undefined, { more: () => ({ resolveCli: cannot }) })
      if (!isThere) await t.orca().settings.set('cliPath', written)
      await runFor(t, 6_000)
      const { cli } = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
      assert.ok(cli.error?.includes(written))
      const lines = t.mounted.logs.filter((line) => /command of Orca/.test(line))
      assert.deepEqual([lines, t.mounted.logs.some((line) => line.includes('secret-project'))], [['fleetstats: the command of Orca that is written in the settings cannot be run'], false])
      await t.mounted.deactivate()
    }
  })

  test('nor is it there when it runs and fails, in what the system or the command say of that', async () => {
    const failures: CommandResult[] = [{ ...okResult(''), spawnError: `spawn ${written} EACCES` }, { ...okResult(''), code: 1, stderr: `${written}: line 3: node: command not found` }]
    for (const [i, failure] of failures.entries()) {
      const t = await mount({ cliPath: written })
      t.cli.respond = () => failure
      // For the hosts to be asked for again.
      await runFor(t, 61_000)
      const { cli } = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
      assert.ok(cli.runError?.includes(written), String(cli.runError))
      assert.deepEqual([t.mounted.logs.filter((line) => /environment list/.test(line)), t.mounted.logs.some((line) => line.includes('secret-project'))], [[`fleetstats: environment list failed: ${['spawn_failed', 'bad_output'][i]}`], false])
      await t.mounted.deactivate()
    }
  })

  test('what is not found by itself is said in the log too, for it has nothing of the person', async () => {
    const t = await mount({}, undefined, { more: () => ({ resolveCli: () => ({ path: null, source: null, tried: [], error: 'Could not find the Orca CLI' }) }) })
    await t.settle()
    assert.ok(t.mounted.logs.some((line) => line.includes('Could not find the Orca CLI')))
    await t.mounted.deactivate()
  })
})

test('says which Orca this is, asked of its command once and only when a panel wants to know', async () => {
  const t = await mount()
  const asked = () => t.cli.count((args) => args[0] === 'status')
  const about = () => t.mounted.request('fleet.about')
  await t.settle()
  assert.equal(asked(), 0)
  const usual = t.cli.respond
  const says = (answer: () => ReturnType<typeof usual>): void => void (t.cli.respond = (args) => (args[0] === 'status' ? answer() : usual(args)))
  const version = (appVersion: string) => (): CommandResult => okResult(envelope({ runtime: { appVersion } }))
  // One that fails is not kept, in whatever way it does, and two panels at once are one question.
  says(() => ({ ...okResult(''), spawnError: 'spawn EACCES' }))
  assert.deepEqual([await Promise.all([about(), about()]), asked()], [[{ orca: null }, { orca: null }], 1])
  says(() => Promise.reject(new Error('it broke')))
  assert.deepEqual([await about(), asked()], [{ orca: null }, 2])
  says(version('1.4.300'))
  assert.deepEqual([await about(), await about(), asked()], [{ orca: '1.4.300' }, { orca: '1.4.300' }, 3])
  says(version('1.4.301'))
  await t.orca().settings.set('cliPath', '/another/orca')
  await t.settle()
  assert.deepEqual([await about(), asked()], [{ orca: '1.4.301' }, 4], 'that is of another command')
  await t.mounted.deactivate()
})

test('the version of Orca is a version, or it is not known', async () => {
  const read = (stdout: string, spawnError: string | null = null) => readOrcaVersion(async () => ({ ...okResult(stdout), spawnError }))
  assert.equal(await read(envelope({ runtime: { state: 'ready', appVersion: '1.4.300' } })), '1.4.300')
  for (const status of [null, {}, { runtime: { appVersion: 7 } }, { runtime: { appVersion: 'one of /home/ana' } }]) assert.equal(await read(envelope(status)), null)
  assert.equal(await read('', 'spawn EACCES'), null)
})

test('fleet.retry reads a machine now, and refuses a request without an id', async () => {
  const t = await mount()
  await t.mounted.request('fleet.heartbeat')
  await t.settle()
  const before = t.cli.count((a) => a[0] === 'diagnostics' && a.includes('env-a'))
  const answer = (await t.mounted.request('fleet.retry', { id: 'env-a' })) as { ok: boolean }
  assert.equal(answer.ok, true)
  await t.settle()
  assert.ok(t.cli.count((a) => a[0] === 'diagnostics' && a.includes('env-a')) > before)
  assert.deepEqual(await t.mounted.request('fleet.retry', { id: 'no-such-machine' }), { ok: false })
  let code: unknown = null
  try {
    await t.mounted.request('fleet.retry', {} as { id: string }) // deliberately without the id
  } catch (error) {
    code = (error as { code?: unknown }).code
  }
  assert.equal(code, 'invalid_params')
  await t.mounted.deactivate()
})

test('the status bar command shows the panel through the CLI, on this machine only', async () => {
  const t = await mount()
  await t.mounted.command('fleet.show')
  const opens = t.cli.calls.filter((c) => c.args[0] === 'plugin' && c.args[1] === 'open').map((c) => c.args)
  assert.deepEqual(opens, [['plugin', 'open', 'local.fleetstats', '--panel', 'fleet', '--json']])
  assert.deepEqual(t.mounted.refusals, [])
  await t.mounted.deactivate()
})

test('declaredCommands follows the manifest and fails closed', () => {
  const manifest = (commands: unknown) => () => JSON.stringify({ contributes: { commands } })
  assert.deepEqual(worker.declaredCommands(manifest([{ id: 'fleet.show', title: 'Show' }, { id: 'x', title: 'X', action: 'view.tasks' }])), ['fleet.show'])
  assert.deepEqual(worker.declaredCommands(manifest(undefined)), [])
  assert.deepEqual(worker.declaredCommands(() => 'not json'), [])
  assert.deepEqual(worker.declaredCommands(() => {
    throw new Error('no file')
  }), [])
  assert.ok(worker.declaredCommands().includes('fleet.show'), 'this repository declares it')
})

// Windows: the PowerShell process the readers share is stopped by nothing else.
test('stopping the monitor stops the process list and whatever the readers keep running', async () => {
  const time = new FakeTime()
  const cli = fakeCli(time)
  const stopped: string[] = []
  const processes = { supported: true, setPublishing: () => {}, localTable: async () => null, publishTable: async () => null, stop: () => void stopped.push('processes') }
  const mounted = await mountWorker(
    {
      default: async (orca) => {
        const monitor = await startMonitor(orca, fakeDeps(time, cli, { platform: 'win32', more: { processes, dispose: () => void stopped.push('dispose') } }))
        await monitor.stop()
      },
      deactivate: async () => {}
    },
    { host: mockHost({ settings: {} }) }
  )
  assert.deepEqual(stopped, ['processes', 'dispose'])
  await mounted.deactivate()
})

// Windows, where PowerShell cannot run the reader: said in the answer and in the beacon.
test('a process list that cannot be read here is answered and published as that, not as waiting', async () => {
  const time = new FakeTime()
  const cli = fakeCli(time)
  let asked = 0
  const processes = {
    supported: true,
    setPublishing: () => {},
    localTable: async () => {
      asked += 1
      return null
    },
    publishTable: async () => null,
    stop: () => {},
    unavailable: () => true
  }
  let monitor: Monitor | null = null
  const mounted = await mountWorker(
    {
      default: async (orca) => {
        monitor = await startMonitor(orca, fakeDeps(time, cli, { platform: 'win32', more: { processes } }))
      },
      deactivate: async () => monitor?.stop()
    },
    { host: mockHost({ settings: {} }) }
  )
  const answer = (await mounted.request('fleet.processes', { id: 'local' })) as { state: string; reason: string }
  assert.deepEqual([answer.state, answer.reason], ['unavailable', 'no-reader'])
  assert.equal(asked, 0, 'nothing is read')
  time.advance(5_000)
  await flush()
  const beacons = mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX))
  assert.ok(beacons.length > 0)
  assert.ok(beacons.every((line) => line.includes('"pl":2')), 'the beacon says it cannot list them')
  await mounted.deactivate()
})

test('deactivate stops every timer', async () => {
  const t = await mount()
  assert.ok(t.time.pending > 0)
  await t.mounted.deactivate()
  await t.settle()
  assert.equal(t.time.pending, 0)
  const before = t.cli.calls.length
  t.time.advance(120_000)
  assert.equal(t.cli.calls.length, before)
})

/** Moves the fake clock in 1 s steps, letting host calls answer in between. */
async function runFor(t: Awaited<ReturnType<typeof mount>>, ms: number): Promise<void> {
  for (let elapsed = 0; elapsed < ms; elapsed += 1_000) {
    t.time.advance(1_000)
    await flush()
  }
}

test('a status bar that is briefly unavailable is not taken for a headless host', async () => {
  let calls = 0
  const t = await mount({}, () => {
    calls += 1
    if (calls <= 2) throw hostError('unavailable', 'not ready')
    return { ok: true }
  })
  await runFor(t, 180_000)
  assert.equal(t.monitor().headless(), false)
  assert.ok(t.monitor().statusBar(), 'the item was set once it became available')
  const before = t.cli.calls.length
  await runFor(t, 120_000)
  assert.ok(t.cli.calls.length > before, 'slow polling carries on')
  await t.mounted.deactivate()
})

test('a status bar unavailable for two minutes stops slow polling, but not the beacon or a panel', async () => {
  let attempts = 0
  const t = await mount({}, () => {
    attempts += 1
    throw hostError('unavailable', 'this Orca has no status bar')
  })
  await runFor(t, 130_000)
  assert.equal(t.monitor().headless(), true)
  const attemptsAtHeadless = attempts
  const callsAtHeadless = t.cli.calls.length
  await runFor(t, 300_000)
  assert.equal(t.cli.calls.length, callsAtHeadless, 'no CLI calls in slow mode')
  assert.ok(attempts - attemptsAtHeadless <= 6, 'the status bar is retried about once a minute')
  assert.ok(t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).length > 80, 'the beacon keeps going')
  await t.mounted.request('fleet.heartbeat')
  await t.settle()
  assert.ok(t.cli.calls.length > callsAtHeadless, 'an open panel still polls')
  await t.mounted.deactivate()
})

test('with background monitoring off, a machine only publishes its beacon until a panel opens', async () => {
  const t = await mount({ backgroundMonitoring: false })
  assert.equal(t.monitor().settings().backgroundMonitoring, false)
  await runFor(t, 300_000)
  assert.equal(t.cli.calls.length, 0, 'no CLI calls with no panel open')
  assert.ok(t.mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).length >= 59, 'the beacon keeps going')
  await t.mounted.request('fleet.heartbeat')
  await t.settle()
  assert.ok(t.cli.count((a) => a[0] === 'diagnostics' && a.includes('env-a')) >= 1, 'an open panel reads every machine')
  await runFor(t, 30_000) // the panel closes: fast mode lingers 15 s, then nothing
  const afterPanel = t.cli.calls.length
  await runFor(t, 300_000)
  assert.equal(t.cli.calls.length, afterPanel)
  const status = t.host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
  const last = status[status.length - 1]!
  // (The fake sampler's CPU climbs with every reading, so this computer's own level varies.)
  assert.ok(!/Build Box/.test(last.text) && !/Build Box/.test(last.tooltip), 'paired machines are not summed up from stale readings')
  assert.match(last.tooltip, /background monitoring is off/)
  await t.mounted.deactivate()
})

test('the snapshot says why paired machines cannot be listed', async () => {
  let failing = true
  const t = await mount({}, undefined, { platform: 'linux', failList: () => failing })
  await t.mounted.request('fleet.snapshot')
  await t.settle()
  const again = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
  assert.equal(again.cli.runError, 'spawn EACCES')
  failing = false
  await runFor(t, 31_000)
  const later = (await t.mounted.request('fleet.snapshot')) as FleetSnapshot
  assert.equal(later.cli.runError, null)
  await t.mounted.deactivate()
})

describe('what the status bar says', () => {
  type Item = { id: string; visible: boolean; text?: string }
  const items = (t: Awaited<ReturnType<typeof mount>>): Item[] => t.host.callsOf('statusBar.update') as Item[]
  const last = (t: Awaited<ReturnType<typeof mount>>): Item => items(t).at(-1)!
  const choose = async (t: Awaited<ReturnType<typeof mount>>, statusBar: string): Promise<void> => {
    await t.orca().settings.set('statusBar', statusBar)
    await t.settle()
  }

  /** How many more timers than usual there are at each second of two minutes with no panel open. */
  async function waiting(t: Awaited<ReturnType<typeof mount>>): Promise<number[]> {
    const seen: number[] = []
    for (let i = 0; i < 120; i += 1) {
      await runFor(t, 1_000)
      seen.push(t.time.pending)
    }
    const least = Math.min(...seen)
    return [...new Set(seen.map((count) => count - least))].sort()
  }

  test('is what is chosen, at once: Off takes the item away, and it comes back as it is then', async () => {
    const t = await mount()
    await runFor(t, 10_000)
    assert.match(last(t).text!, /^\d+% · \d+%$/, 'this computer, when nobody has chosen')
    await choose(t, 'all')
    assert.match(last(t).text!, /^this-desktop \d+% · \d+%$/)
    await choose(t, 'off')
    assert.deepEqual(last(t), { id: 'fleet', visible: false })
    await choose(t, 'local')
    assert.deepEqual([last(t).visible, /^\d+% · \d+%$/.test(last(t).text!)], [true, true])
    assert.deepEqual(t.mounted.refusals, [])
    await t.mounted.deactivate()
  })

  test('is nothing with Off, for which nothing is done any more, but the hosts are read for their alerts', async () => {
    const t = await mount({ statusBar: 'off' })
    await t.settle()
    assert.deepEqual(items(t), [{ id: 'fleet', visible: false }], 'from the start, without waiting')
    const reads = t.cli.count(isDiag('env-a'))
    assert.deepEqual(await waiting(t), [0], 'no reading leaves anything for later')
    await t.mounted.request('fleet.heartbeat', { locale: 'es' })
    await runFor(t, 30_000)
    assert.equal(items(t).length, 1)
    assert.ok(t.cli.count(isDiag('env-a')) - reads >= 2)
    await t.mounted.request('fleet.heartbeat', { locale: 'en' })
    await choose(t, 'local')
    await runFor(t, 30_000)
    assert.deepEqual(await waiting(t), [0, 1], 'as each one does when there is an item')
    await t.mounted.deactivate()
  })

  test('is tried again when it could not be hidden, and a host with no status bar is still told apart', async () => {
    let refused = 3
    const t = await mount({ statusBar: 'off' }, () => {
      if (refused-- > 0) throw hostError('unavailable', 'not ready')
      return { ok: true }
    })
    await runFor(t, 30_000)
    assert.deepEqual([items(t).length, t.monitor().statusBar()], [4, { visible: false }])
    await t.mounted.deactivate()
    const server = await mount({ statusBar: 'off' }, () => {
      throw hostError('unavailable', 'this Orca has no status bar')
    })
    await runFor(server, 130_000)
    assert.equal(server.monitor().headless(), true)
    await server.mounted.deactivate()
  })

  test('does not count the hosts before Orca has said which it has, but does once it has', async () => {
    let failing = true
    const t = await mount({}, undefined, { failList: () => failing, hold: true })
    const first = (): string => (last(t) as { tooltip?: string }).tooltip!.split(' | ')[0]!
    await runFor(t, 10_000)
    assert.equal(first(), 'FleetStats')
    t.cli.hold = false
    t.cli.release()
    await runFor(t, 5_000)
    assert.equal(first(), 'FleetStats', 'one alone needs no count')
    failing = false
    await runFor(t, 65_000)
    assert.equal(first(), 'FleetStats · 2 hosts')
    await t.mounted.deactivate()
  })
})

test("the status bar follows Orca's language as a panel reports it, and the language setting over it", async () => {
  const { setLanguage } = await import('../src/i18n.ts')
  const t = await mount()
  try {
    const lastText = () => {
      const calls = t.host.callsOf('statusBar.update') as { text: string; tooltip: string }[]
      return calls[calls.length - 1]!
    }
    await t.mounted.request('fleet.heartbeat', { locale: 'zh-CN' })
    await t.settle()
    t.time.advance(1_000)
    await t.settle()
    assert.match(lastText().tooltip, /^FleetStats · 2 台机器 \|/)
    await t.orca().settings.set('language', 'en')
    await t.settle()
    t.time.advance(1_000)
    await t.settle()
    assert.match(lastText().tooltip, /^FleetStats · 2 hosts \|/)
    await t.orca().settings.set('language', 'auto')
    await t.settle()
    t.time.advance(1_000)
    await t.settle()
    assert.match(lastText().tooltip, /^FleetStats · 2 台机器 \|/, 'back to following Orca')
    assert.deepEqual(t.mounted.refusals, [])
  } finally {
    await t.mounted.deactivate()
    setLanguage('en')
  }
})
