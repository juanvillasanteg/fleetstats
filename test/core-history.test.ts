// What the worker keeps of each core (src/core-history.ts): how it is kept, that every way of
// reading a machine fills it, and what travels when a panel asks. Every value is invented.
import { assert, describe, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { encodeBeacon } from '../src/beacon.ts'
import { estimateCloneBytes, PanelBridge, SNAPSHOT_MAX_BYTES } from '../src/bridge.ts'
import { CORE_STEP_MS, coreMinutes, CoreRing, LongCoreRing, MAX_CORES_KEPT } from '../src/core-history.ts'
import type { GpuMinutes, GpusUse, Minutes, PackedCoreMinutes, PackedCores } from '../src/model.ts'
import { HistoryRing } from '../src/history.ts'
import { startMonitor, type MonitorDeps } from '../src/monitor.ts'
import { FleetPoller, LOCAL_ID, type PollerDeps } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import { beaconLogs, diagnosticsFor, dice, envelope, FakeCli, FakeTime, flush, isEnvList, localSample, machineOf, okResult } from './helpers.ts'

const SEC = 1_000
const MIN = 60 * SEC
/** A moment at which a stretch ends. */
const NOW = 1_800_000_000_000

/** The averages from `from` to `to`, a stretch each, or null where nothing was read. */
function stretches(ring: CoreRing, from: number, to: number): (number[] | null)[] {
  const out: (number[] | null)[] = []
  for (let start = from; start < to; start += CORE_STEP_MS) out.push(ring.read(start) && [...ring.read(start)!])
  return out
}
function unpacked(packed: PackedCores | null): CoreRing {
  const ring = new CoreRing(packed!.count)
  ring.take(packed!)
  return ring
}

describe('CoreRing', () => {
  test('keeps an average for each core and stretch, however many readings there are in it', () => {
    const ring = new CoreRing(2)
    for (let ms = 100; ms <= 10 * SEC; ms += 100) ring.add([ms <= 5 * SEC ? 20 : (ms / 100) % 2 ? 60 : 80, 7.4], NOW + ms)
    assert.deepEqual(stretches(ring, NOW - 5 * SEC, NOW + 15 * SEC), [null, [20, 7], [70, 7], null])
    assert.equal(ring.since, NOW)
  })
  test('a reading that is not newer than the last is left out', () => {
    const ring = new CoreRing(1)
    ring.add([50], NOW + 3 * SEC)
    ring.add([90], NOW + 3 * SEC)
    ring.add([90], NOW + 2 * SEC)
    assert.deepEqual(stretches(ring, NOW, NOW + 5 * SEC), [[50]])
  })
  test('a reading stands for the time since the one before; a longer silence is a gap', () => {
    const ring = new CoreRing(1)
    ring.add([10], NOW)
    ring.add([40], NOW + 20 * SEC)
    assert.deepEqual(stretches(ring, NOW - 5 * SEC, NOW + 20 * SEC), [[10], [40], [40], [40], [40]])
    ring.add([90], NOW + 20 * SEC + 151 * SEC)
    assert.deepEqual(new Set(stretches(ring, NOW + 20 * SEC, NOW + 170 * SEC)), new Set([null]))
    assert.deepEqual(stretches(ring, NOW + 170 * SEC, NOW + 175 * SEC), [[90]])
  })
  test('holds the last half hour and nothing older, also after a long silence', () => {
    const ring = new CoreRing(1)
    for (let at = NOW; at <= NOW + 50 * MIN; at += CORE_STEP_MS) ring.add([30], at)
    assert.equal(ring.since, NOW + 20 * MIN - CORE_STEP_MS)
    assert.equal(ring.read(NOW + 10 * MIN), null)
    ring.add([60], NOW + 5 * 60 * MIN)
    assert.equal(ring.since, NOW + 5 * 60 * MIN - CORE_STEP_MS)
  })
  test('what is sent is what is kept, and another goes on with it', () => {
    const ring = new CoreRing(3)
    assert.equal(ring.pack(), null)
    for (let at = NOW; at <= NOW + 4 * MIN; at += CORE_STEP_MS) ring.add([(at / 1_000) % 100, 0, 100], at)
    ring.add([50, 50, 50], NOW + 10 * MIN)
    const copy = unpacked(JSON.parse(JSON.stringify(ring.pack())) as PackedCores)
    assert.deepEqual(stretches(copy, NOW - MIN, NOW + 10 * MIN), stretches(ring, NOW - MIN, NOW + 10 * MIN))
    assert.deepEqual([copy.since, copy.last], [ring.since, ring.last])
    for (const one of [ring, copy]) one.add([10, 10, 10], NOW + 10 * MIN + 2 * SEC)
    assert.deepEqual(copy.read(NOW + 10 * MIN), ring.read(NOW + 10 * MIN))
  })
  test('it is put in without losing what only this one has', () => {
    const [worker, panel] = [new CoreRing(1), new CoreRing(1)]
    for (let i = 0; i < 6; i += 1) worker.add([10], NOW + i * CORE_STEP_MS)
    // The panel saw the end of that, and one reading more.
    for (let i = 4; i < 7; i += 1) panel.add([20], NOW + i * CORE_STEP_MS)
    panel.take(worker.pack()!)
    assert.deepEqual(stretches(panel, NOW - CORE_STEP_MS, NOW + 6 * CORE_STEP_MS), [[10], [10], [10], [10], [10], [10], [20]])
    assert.equal(panel.last, NOW + 6 * CORE_STEP_MS)
  })
  test('is small: 6 kB for 16 cores, 46 kB for 128, and a third more to send', () => {
    const sizes = [16, 128, MAX_CORES_KEPT].map((count) => {
      const ring = new CoreRing(count)
      for (let at = NOW; at <= NOW + 31 * MIN; at += CORE_STEP_MS) ring.add(new Array<number>(count).fill(100), at)
      return estimateCloneBytes({ machineId: 'a', cores: ring.pack() })
    })
    assert.ok(sizes[0]! < 8_000 && sizes[1]! < 62_000, String(sizes))
    assert.ok(sizes[2]! < SNAPSHOT_MAX_BYTES, 'the most that are kept fit in an answer')
  })
})

describe('the last six hours of the cores, minute by minute', () => {
  const asked = (ring: LongCoreRing, now: number, since?: number) => {
    const packed = ring.packMinutes(now, since)
    const read = packed && coreMinutes(packed)
    return { packed, of: (minute: number) => { const found = read?.get(NOW + minute * MIN); return found ? [[...found.mean], [...found.high]] : null } }
  }

  test('of each core the average and the highest of every minute, whether it has left the half hour or not', () => {
    const ring = new LongCoreRing(2)
    for (let s = 5; s <= 50 * 60; s += 5) ring.add([s % 60 === 5 ? 92 : 20, s <= 60 ? s : 7], NOW + s * SEC)
    const { packed, of } = asked(ring, NOW + 50 * MIN)
    assert.deepEqual([packed!.start, packed!.count], [NOW, 2])
    assert.deepEqual([of(0), of(1), of(49), of(50), of(-1)], [[[26, 33], [92, 60]], [[26, 7], [92, 7]], [[26, 7], [92, 7]], null, null])
    assert.equal(ring.since, NOW + 20 * MIN - CORE_STEP_MS, 'the half hour is as it was')
    assert.deepEqual(asked(ring, NOW + 50 * MIN).packed, packed, 'asking changes nothing')
    assert.deepEqual(asked(ring, NOW + 50 * MIN, NOW + 20 * MIN).packed!.start, NOW + 20 * MIN)
  })

  test('is what comes of all there has been, with its holes, and no more than six hours of it', () => {
    const roll = dice(5)
    const ring = new LongCoreRing(3)
    const all: { at: number; loads: number[] }[] = []
    let at = NOW
    const silences: number[] = []
    // Up to the end of a minute.
    while (at < NOW + 12 * 60 * MIN || at % MIN) {
      // Now and then nobody reads it for some minutes, or for hours.
      const silence = roll(600) === 0 ? 151 * SEC + roll(roll(4) ? 20 * MIN : 2 * 60 * MIN) : 0
      if (silence) silences.push(silence)
      at = Math.ceil((at + silence + 1) / CORE_STEP_MS) * CORE_STEP_MS
      const loads = [roll(101), roll(101), roll(101)]
      ring.add(loads, at)
      all.push({ at, loads })
    }
    assert.ok(silences.length > 5 && silences.some((ms) => ms > 30 * MIN), 'there has been some of everything')
    const now = at
    const { packed, of } = asked(ring, now)
    assert.ok(packed!.start >= now - 6 * 60 * MIN && packed!.start < now - 6 * 60 * MIN + 3 * 60 * MIN)
    for (let minute = (now - NOW) / MIN - 360; minute < (now - NOW) / MIN; minute += 1) {
      const read = all.filter((one) => one.at > NOW + minute * MIN && one.at <= NOW + (minute + 1) * MIN)
      const each = (what: (loads: number[]) => number): number[] => [0, 1, 2].map((i) => what(read.map(({ loads }) => loads[i]!)))
      assert.deepEqual(of(minute), read.length ? [each((loads) => Math.round(loads.reduce((a, b) => a + b) / loads.length)), each((loads) => Math.max(...loads))] : null, `minute ${minute}`)
    }
  })

  test('is only of the minutes that are over, from when it is asked for, and all again when another number of cores takes their place', () => {
    const ring = new LongCoreRing(1)
    const told = (now: number, ...since: number[]) => {
      const packed = ring.packMinutes(now, ...since)
      return packed && [(packed.start - NOW) / MIN, atob(packed.mean).length]
    }
    // Read once a minute, half way through it: what there was in the rest is not known until the next.
    for (let m = 0; m < 5; m += 1) ring.add([m === 4 ? 75 : 20], NOW + (m + 0.5) * MIN)
    assert.deepEqual(told(NOW + 5 * MIN + SEC), [0, 4])
    assert.equal(asked(ring, NOW + 5 * MIN + SEC).of(3)![0]![0], 48, 'half of it was with the last one')
    assert.deepEqual([told(NOW + 7 * MIN), told(NOW + 7 * MIN + SEC)], [[0, 4], [0, 5]], 'it went away')
    assert.deepEqual([0, 1, 59_999, 60_000].map((ms) => told(NOW + 7 * MIN + SEC, NOW + MIN + ms)), [[1, 4], [2, 3], [2, 3], [2, 3]])
    const { rev } = ring.packMinutes(NOW + 8 * MIN)!
    const other = new LongCoreRing(2, ring)
    for (let m = 0; m < 2; m += 1) other.add([1, 2], NOW + (8 + m) * MIN)
    assert.deepEqual([other.packMinutes(NOW + 9 * MIN, NOW + 9 * MIN, rev)!.start, other.packMinutes(NOW + 9 * MIN, NOW + 9 * MIN)], [NOW + 7 * MIN, null])
  })

  test('has no holes when it is read more seldom than each half hour, as long as nothing is missing', () => {
    const [ring, cpu] = [new LongCoreRing(1), new HistoryRing()]
    const gap = 150 * MIN
    for (let hour = 1; hour <= 5; hour += 1) {
      ring.add([hour * 10], NOW + hour * 60 * MIN, gap)
      cpu.add({ t: NOW + hour * 60 * MIN, cpu: hour * 10, mem: null, gap }, NOW + hour * 60 * MIN)
    }
    const { of } = asked(ring, NOW + 5 * 60 * MIN)
    const { t, mean } = cpu.minutes(NOW + 5 * 60 * MIN)!
    // The first reading says nothing of before it.
    const minutes = t.map((at) => (at - NOW) / MIN - 0.5)
    assert.deepEqual(minutes.slice(1).map((minute) => of(minute)?.[0]![0]), mean.cpu!.slice(1), 'the same as the whole processor')
    assert.deepEqual([minutes.at(-1), of(60)![0], of(299)![0]], [299, [20], [50]])
    assert.equal(ring.read(NOW + 5 * 60 * MIN - 29 * MIN)![0], 50)
  })

  test('is all told again, with another `rev`, when something comes of a minute that had been told', () => {
    const ring = new LongCoreRing(1)
    for (let s = 5; s <= 5 * 60; s += 5) ring.add([20], NOW + s * SEC)
    // Nothing has come for so long that the minutes since are told as empty.
    const now = NOW + 12 * MIN
    const first = ring.packMinutes(now)!
    assert.equal(ring.packMinutes(now, NOW + 5 * MIN, first.rev), null)
    // Its log had what it did meanwhile.
    ring.add([80], NOW + 7 * MIN)
    const again = ring.packMinutes(now, NOW + 5 * MIN, first.rev)!
    assert.deepEqual([again.rev === first.rev, again.start, atob(again.mean).length], [false, NOW, 7])
    assert.deepEqual(coreMinutes(again).get(NOW + 6 * MIN)!.mean[0], 80)
    // And one after that is only what is new.
    ring.add([80], NOW + 13 * MIN)
    assert.equal(ring.packMinutes(NOW + 13 * MIN, NOW + 12 * MIN, again.rev)!.rev, again.rev)
  })

  test('is nothing once it is older than that, and begins again after it', () => {
    const ring = new LongCoreRing(1)
    assert.equal(ring.packMinutes(NOW), null)
    for (let s = 5; s <= 40 * 60; s += 5) ring.add([50], NOW + s * SEC)
    assert.ok(ring.packMinutes(NOW + 6 * 60 * MIN))
    assert.equal(ring.packMinutes(NOW + 7 * 60 * MIN), null)
    ring.add([9], NOW + 30 * 60 * MIN)
    const { packed, of } = asked(ring, NOW + 30 * 60 * MIN)
    assert.deepEqual([packed!.start, of(30 * 60 - 1)], [NOW + (30 * 60 - 1) * MIN, [[9], [9]]])
  })

  test('is a third more to send than to keep, and that of the most cores fits in what Orca lets an answer be', () => {
    const sizes = [16, 128, MAX_CORES_KEPT].map((count) => {
      const ring = new LongCoreRing(count)
      for (let at = NOW; at <= NOW + 7 * 60 * MIN; at += MIN) ring.add(new Array<number>(count).fill(100), at)
      return estimateCloneBytes({ machineId: 'a', minutes: ring.packMinutes(NOW + 7 * 60 * MIN) })
    })
    assert.ok(sizes[0]! < 16_000 && sizes[1]! < 124_000 && sizes[2]! < 2 ** 20, String(sizes))
  })
})

/** Remote clocks run an hour ahead. */
const SKEW = 60 * MIN

function setup(options: { ssh?: PollerDeps['ssh']; logs?: () => string; settings?: Record<string, unknown> } = {}) {
  const time = new FakeTime(NOW)
  const cli = new FakeCli(time, (args) => {
    if (isEnvList(args)) return okResult(envelope({ environments: options.ssh || options.logs ? [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] : [] }, { runtimeId: 'local' }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now() + (machineOf(args) === 'local' ? 0 : SKEW), load1: 2, cores: 8 }))
    if (args[0] === 'plugin' && args[1] === 'list') return okResult(envelope({ plugins: options.logs ? [{ pluginKey: 'local.fleetstats', status: 'running', isDev: true }] : [] }))
    if (args[0] === 'plugin' && args[1] === 'logs') return okResult(options.logs!())
    return okResult(envelope(null))
  })
  let sample = localSample({ t: time.now() })
  const poller = new FleetPoller({ ssh: options.ssh, run: cli.run, now: time.now, localSample: () => sample, localName: () => 'desk', pluginIds: ['fleetstats', 'fleet-monitor'] }, readSettings(options.settings ?? {}))
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 50; i += 1) {
      await flush()
      if (cli.held === 0 && poller.inFlight() === 0) return
      cli.release()
    }
  }
  return {
    time, poller, drain,
    ring: (id: string) => unpacked(poller.coresOf(id)),
    local: (loads: number[]) => {
      sample = localSample({ t: time.now(), cpu: { total: 10, perCore: loads } })
      poller.onLocalSample()
    }
  }
}
/** An SSH machine whose cores are all at `load()`. */
function sshMachine(now: () => number, load: () => number, fails: () => boolean = () => false, onRead = (): void => {}): NonNullable<PollerDeps['ssh']> {
  let seq = 0
  return new Map([['env-a', {
    read: async () => {
      if (fails()) throw new Error('ssh: connect to host a port 22: Connection timed out')
      seq += 1
      onRead()
      // Not short of memory, or it would be read more often.
      return [{ line: encodeBeacon(localSample({ t: now() + SKEW, platform: 'linux', memory: { total: 2 ** 34, free: 2 ** 33 }, cpu: { total: load(), perCore: [load(), load()] } }), { run: 'linux', seq, intervalMs: 5_000 })! }]
    },
    close: () => {}
  }]])
}

describe('the worker keeps what each core does', () => {
  test('of this computer, with every sample and with no panel open', () => {
    const t = setup()
    for (let i = 1; i <= 6; i += 1) {
      t.time.advance(5 * SEC)
      t.local([i * 10, 5])
      t.local([i * 10, 5]) // the same reading again adds nothing
    }
    assert.deepEqual(stretches(t.ring(LOCAL_ID), NOW + 10 * SEC, NOW + 30 * SEC), [[30, 5], [40, 5], [50, 5], [60, 5]])
  })
  test('of a machine with the plugin, back to the oldest beacon in its log, on this clock', async () => {
    const t = setup({ logs: () => beaconLogs({ key: 'local.fleetstats', lastT: NOW + SKEW - 1_000, count: 100, cpu: 37 }) })
    await t.poller.runOnce()
    const ring = t.ring('env-a')
    assert.ok(ring.since! <= NOW - 8 * MIN, 'a panel opened now has the last minutes of it')
    assert.ok(ring.last <= NOW)
    const read = stretches(ring, ring.since!, NOW - 5 * SEC)
    assert.equal(read.includes(null), false)
  })
  test('of an SSH machine read once a minute, as nobody is looking: with no holes, and one while it does not answer', async () => {
    let failing = false
    let load = 20
    const t: ReturnType<typeof setup> = setup({ ssh: sshMachine(() => t.time.now(), () => load, () => failing) })
    const run = async (ms: number): Promise<void> => {
      for (let s = 0; s < ms; s += SEC) {
        t.time.advance(SEC)
        t.poller.tick()
        await t.drain()
      }
    }
    await run(4 * MIN)
    const quiet = t.time.now()
    assert.equal(stretches(t.ring('env-a'), NOW + 5 * SEC, t.ring('env-a').last - 5 * SEC).includes(null), false)
    failing = true
    await run(8 * MIN)
    failing = false
    load = 70
    t.poller.retry('env-a')
    await run(3 * MIN)
    const ring = t.ring('env-a')
    assert.equal(ring.read(Math.floor((quiet + 4 * MIN) / 5_000) * 5_000), null, 'nothing is made up for the time it was silent')
    assert.deepEqual([...ring.read(Math.floor((ring.last - 10 * SEC) / 5_000) * 5_000)!], [70, 70])
    assert.deepEqual([...ring.read(NOW + 2 * MIN)!], [20, 20])
  })
  test('of one that a person has read every five minutes there are no holes, but for when it does not answer twice in a row', async () => {
    let failing = false
    let reads = 0
    const t: ReturnType<typeof setup> = setup({ ssh: sshMachine(() => t.time.now(), () => 20, () => failing, () => (reads += 1)), settings: { slowIntervalSeconds: 300 } })
    const run = async (minutes: number): Promise<void> => {
      for (let s = 0; s < minutes * 60; s += 5) {
        t.time.advance(5 * SEC)
        t.poller.tick()
        await t.drain()
      }
    }
    const holes = (): number[] => {
      const { t: at, ce } = t.poller.minutesOf('env-a')!
      const cores = coreMinutes(t.poller.coreMinutesOf('env-a')!)
      // Orca itself says something of its load meanwhile.
      const none = at.filter((one) => !cores.has(one - MIN / 2))
      at.forEach((one, i) => assert.ok(ce?.[i] !== 1 || none.includes(one), 'an estimate is not of its cores'))
      return none
    }
    await run(60)
    assert.ok(reads >= 11 && reads <= 14, `${reads} readings`)
    assert.ok(t.poller.minutesOf('env-a')!.t.length >= 50)
    assert.deepEqual([holes(), t.poller.minutesOf('env-a')!.mean.cpu!.includes(null)], [[], false])
    failing = true
    await run(20)
    failing = false
    t.poller.retry('env-a')
    await run(20)
    assert.ok(holes().length >= 15, `${holes().length} minutes`)
  })
  test('starts again when the machine has another number of cores, and keeps none without them', () => {
    const t = setup()
    assert.equal(t.poller.coresOf('nobody'), null)
    t.time.advance(5 * SEC)
    t.local([10, 20])
    t.time.advance(5 * SEC)
    t.local([10, 20, 30])
    assert.deepEqual([t.ring(LOCAL_ID).count, t.ring(LOCAL_ID).since], [3, NOW + 5 * SEC])
    t.time.advance(5 * SEC)
    t.local(new Array<number>(MAX_CORES_KEPT + 1).fill(1))
    assert.equal(t.ring(LOCAL_ID).last, NOW + 10 * SEC)
  })
  test('and sends none of it in a snapshot or a post', () => {
    const t = setup()
    const posts: unknown[] = []
    const bridge = new PanelBridge({ source: t.poller, post: (payload) => posts.push(payload), now: t.time.now, cli: () => ({ path: null, source: null, error: null }), setTimeout: t.time.setTimeout, clearTimeout: t.time.clearTimeout })
    t.poller.heartbeat()
    t.local([10, 20])
    const size = estimateCloneBytes(bridge.flush())
    for (let i = 0; i < 6; i += 1) {
      t.time.advance(5 * SEC)
      t.poller.heartbeat()
      t.local([10, 20])
    }
    assert.equal(JSON.stringify([bridge.snapshot(), bridge.flush()]).includes('"loads"'), false)
    assert.ok(estimateCloneBytes(bridge.flush()) - size < 600, 'a post grows only with the history it repeats')
  })
})

test('fleet.cores and those of the minutes answer for one machine, null for one that gives none, and refuse a request with no id', async () => {
  const time = new FakeTime(NOW)
  const handlers = new Map<string, (input: unknown) => unknown>()
  const none = { dispose() {} }
  const orca = {
    settings: { get: async () => ({}), onDidChange: () => none },
    host: { call: async () => null },
    panels: { handle: (name: string, handler: (input: unknown) => unknown) => (handlers.set(name, handler), none), post: () => {} },
    commands: { register: () => none },
    log: () => {}
  } as unknown as OrcaWorkerApi
  const cli = new FakeCli(time, () => okResult(envelope(null)))
  let last: ReturnType<typeof localSample> | null = null
  const deps: MonitorDeps = {
    now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    sampler: { sample: () => (last = localSample({ t: time.now(), cpu: { total: 20, perCore: [20, 40] }, system: { net: null, disk: null, battery: null, gpu: { percent: 7 }, gpus: [{ id: 1, percent: 33 }] } })), latest: () => last },
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop: () => {} }),
    localName: () => 'desk', runId: () => 'cafe01', platform: 'linux'
  }
  const monitor = await startMonitor(orca, deps)
  time.advance(MIN)
  const ask = handlers.get('fleet.cores')!
  const { machineId, cores } = ask({ id: LOCAL_ID }) as { machineId: string; cores: PackedCores }
  assert.equal(machineId, LOCAL_ID)
  assert.deepEqual(stretches(unpacked(cores), NOW, NOW + MIN), Array.from({ length: 12 }, () => [20, 40]))
  assert.deepEqual(ask({ id: 'gone' }), { machineId: 'gone', cores: null })
  assert.throws(() => ask(undefined), /needs \{ id \}/)
  time.advance(3 * MIN)
  const [minutes, ofCores] = [handlers.get('fleet.minutes')!, handlers.get('fleet.coreMinutes')!]
  const told = minutes({ id: LOCAL_ID }) as { machineId: string; minutes: Minutes }
  assert.deepEqual([told.machineId, told.minutes.t.length, told.minutes.mean.cpu], [LOCAL_ID, 4, [20, 20, 20, 20]])
  const [use, ofGpus] = [handlers.get('fleet.gpus')!, handlers.get('fleet.gpuMinutes')!]
  assert.deepEqual((use({ id: LOCAL_ID }) as { gpus: GpusUse }).gpus.gpus.map(([id, values]) => [id, new Set(values)]), [[1, new Set([33])]])
  assert.deepEqual([use({ id: 'gone' }), told.minutes.mean.gpu], [{ machineId: 'gone', gpus: null }, [7, 7, 7, 7]])
  assert.deepEqual((ofGpus({ id: LOCAL_ID, since: NOW + 2 * MIN }) as { minutes: GpuMinutes }).minutes.gpus.map(({ id, mean }) => [id, mean.gpu]), [[1, [33, 33]]])
  const read = coreMinutes((ofCores({ id: LOCAL_ID }) as { minutes: PackedCoreMinutes }).minutes)
  assert.deepEqual([...read.get(NOW + 3 * MIN)!.mean], [20, 40])
  for (const [request, since, count] of [[minutes, NOW + 2 * MIN, 2], [minutes, 'yesterday', 4], [minutes, 1e300, 4], [minutes, -1, 4], [ofCores, NOW + 2 * MIN, 2]] as const) {
    const { minutes: some } = request({ id: LOCAL_ID, since }) as { minutes: Minutes | PackedCoreMinutes }
    assert.equal('t' in some ? some.t.length : atob(some.mean).length / some.count, count, String(since))
  }
  for (const request of [minutes, ofCores, ofGpus]) {
    assert.deepEqual(request({ id: 'gone' }), { machineId: 'gone', minutes: null })
    assert.throws(() => request(undefined), /needs \{ id \}/)
  }
  await monitor.stop()
})
