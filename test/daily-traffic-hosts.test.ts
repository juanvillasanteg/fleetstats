// How much each host moves a day, all the way: from the counters its adapter has, by its beacon or over SSH, to
// what a panel is told; how often it is written, and where the adapter's name does not go. Everything is invented.
import { assert, describe, hostError, mockHost, mountWorker, test } from 'orca/testing'
import { BEACON_MAX_CHARS, BEACON_PREFIX, decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { DailyTraffic, DAY_MAX_BYTES } from '../src/daily-traffic.ts'
import { DAYS_TOLD, dayOf } from '../src/days.ts'
import { LinuxSystemReader } from '../src/linux-system.ts'
import { MacSystemReader } from '../src/mac-system.ts'
import type { About, DayTotals, FleetSnapshot, LocalSample, NetCount } from '../src/model.ts'
import { startMonitor, type Monitor, type MonitorDeps } from '../src/monitor.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'
import type { RemoteReader } from '../src/ssh.ts'
import type { SshDeps } from '../src/ssh-hosts.ts'
import { addressOf } from '../src/ssh-to.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { linuxHost, MAC, macHost, reading } from './fake-hosts.ts'
import * as v100 from './fixtures/beacon-1.0.0.ts'
import * as v110 from './fixtures/beacon-1.1.0.ts'
import { diagnosticsFor, envelope, FakeCli, FakeTime, flush, inStoppedTime, localSample, okResult } from './helpers.ts'

const [MINUTE, HOUR] = [60_000, 3_600_000]
const [MB, GB] = [1e6, 1e9]
/** 9:00 of a Tuesday, wherever this is, and that day. */
const NINE = new Date(2027, 0, 12, 9).getTime()
const TUESDAY = dayOf(NINE)

const meta = { run: 'run-a', seq: 7, intervalMs: 5_000 }
const totals = (over: Partial<DayTotals> = {}): DayTotals => ({ today: TUESDAY, since: TUESDAY - 3, days: [[TUESDAY - 3, 2 * GB, 300 * MB], [TUESDAY - 1, 0, 0], [TUESDAY, 40 * MB, 5 * MB]], ...over })

describe('the counters', () => {
  test('are those the speed is worked out from, by the name the system has for the adapter', async () => {
    let t = 0
    const clock = { mono: () => t, statfs: () => null }
    const mac = new MacSystemReader({ ...clock, platform: 'darwin', cpuModel: '', volumeName: () => null, exec: async (file) => ({ error: null, stdout: file.endsWith('route') ? '  interface: en0\n' : file.endsWith('netstat') ? `Name Mtu Network Address Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll\nen0 1500 <Link#5> 02:00:00:00:00:01 1 0 ${7_000 + t} 1 0 ${70 + t} 0\n` : '' }) })
    const linux = new LinuxSystemReader({ ...clock, platform: 'linux', readDir: async () => null, readFile: async (path) => (path === '/proc/net/route' ? 'Iface Destination Gateway Flags RefCnt Use Metric Mask\n9lives 00000000 0100000A 0003 0 0 0 00000000\n' : path === '/proc/net/dev' ? `9lives: ${7_000 + t} 0 0 0 0 0 0 0 ${70 + t} 0\n` : null) })
    const windows = new WindowsSystemReader({ ...clock, platform: 'win32', env: {}, host: { request: async (command: string) => (command === 'net' ? { n: 'Example Wi-Fi 2', rx: 7_000 + t, tx: 70 + t } : null) } })
    for (const [reader, of] of [[mac, 'en0'], [linux, '9lives'], [windows, 'Example Wi-Fi 2']] as const) {
      t = 0
      assert.equal(reader.netCount(), null)
      // Its limit never comes: a sample that did not wait for the reader would have the count of the one before.
      const sampler = new LocalSampler(realOs, null, undefined, new FakeTime(), reader)
      await sampler.prepare()
      assert.deepEqual(sampler.sample().netCount, { of, rx: 7_000, tx: 70, at: 0 })
      t = 5_000
      await sampler.prepare()
      assert.deepEqual(sampler.sample().netCount, { of, rx: 12_000, tx: 5_070, at: 5_000 })
    }
  })

  test('of a host over SSH come beside its reading, and are in no line of it', () =>
    inStoppedTime(async ({ through }) => {
      const clock = { up: 5_000 }
      const linux = reading(linuxHost(clock).answers).reader
      const lines = await through(linux.read())
      assert.deepEqual(lines.at(-1)!.counted, { who: 'build-box box', netCount: { of: 'eth0', rx: 5_000_000, tx: 500_000, at: 5_000_000 }, uptimeSec: 5_000 })
      clock.up += 5
      lines.push(...(await through(linux.read())))
      assert.deepEqual(lines.at(-1)!.counted, { who: 'build-box box', netCount: { of: 'eth0', rx: 5_005_000, tx: 500_500, at: 5_005_000 }, uptimeSec: 5_005 })
      const mac = reading(macHost().answers, MAC).reader
      lines.push(...(await through(mac.read())))
      assert.equal(lines.at(-1)!.counted!.netCount!.of, 'en0')
      for (const { line } of lines) assert.equal(/netCount|"td"|"who"|build-box/.test(line), false, line.slice(0, 200))
      linux.close()
      mac.close()
    }))
})

for (const counts of [true, false]) describe(`on Windows, which looks for its adapter ${counts ? 'when there is one more or one less' : 'once a minute where it cannot count them'} and reads only its counters in between`, () => {
  /** A computer whose adapters all go on, whichever is in use, with a reading every 5 s. */
  async function windows() {
    let t = 0
    const adapters: Record<string, { rx: number; tx: number }> = { 'Ethernet 2': { rx: 5 * GB, tx: GB }, 'Wi-Fi': { rx: 9 * GB, tx: 2 * GB }, 'Example VPN': { rx: 700 * GB, tx: 70 * GB } }
    let [inUse, found] = ['Ethernet 2', '']
    const asked = { net: 0, nic: 0 }
    const request = async (command: string): Promise<unknown> => {
      if (command !== 'net' && command !== 'nic') return null
      asked[command] += 1
      if (command === 'net') found = inUse
      const k = counts ? `${Object.keys(adapters).length} 9 30` : null
      return found in adapters ? { n: found, ...adapters[found]!, k } : command === 'net' ? { k } : null
    }
    const reader = new WindowsSystemReader({ platform: 'win32', env: {}, mono: () => t, statfs: () => null, host: { request } })
    const traffic = new DailyTraffic({ storage: { get: async () => null, set: async () => undefined }, now: () => NINE + t, log: () => undefined })
    await traffic.load()
    /** So many readings, with what each adapter receives in each. */
    const read = async (times: number, moves: Record<string, number> = {}): Promise<void> => {
      for (let i = 0; i < times; i += 1) {
        t += 5_000
        for (const [name, bytes] of Object.entries(moves)) adapters[name]!.rx += bytes
        await reader.refresh()
        traffic.see('local', { netCount: reader.netCount() ?? undefined, uptimeSec: 9_000 + t / 1_000 })
      }
    }
    return { adapters, asked, read, use: (name: string) => void (inUse = name), received: () => traffic.of('local')?.days[0]![1] ?? 0 }
  }

  test('the day has all that the adapter in use moves, and nothing of the others', async () => {
    const pc = await windows()
    await pc.read(1)
    await pc.read(120, { 'Ethernet 2': MB, 'Wi-Fi': 7 * MB })
    await pc.read(2)
    assert.equal(pc.received(), 120 * MB)
    assert.ok(pc.asked.nic > 100 && pc.asked.net < 15, JSON.stringify(pc.asked))
  })

  test('another adapter begins from where it is, and so does the first when it is used again', async () => {
    const pc = await windows()
    await pc.read(1)
    await pc.read(20, { 'Ethernet 2': MB, 'Wi-Fi': 7 * MB })
    // The one before stops, and it is seen at once.
    pc.use('Wi-Fi')
    await pc.read(40, { 'Wi-Fi': MB })
    const after = pc.received()
    assert.ok(after <= 60 * MB && after >= 55 * MB, `${after / MB} of 60 MB`)
    // It goes on, as with the two connected: until it is looked for what it moves is still counted, which it did move.
    pc.use('Ethernet 2')
    await pc.read(40, { 'Ethernet 2': MB, 'Wi-Fi': MB })
    const back = pc.received() - after
    assert.ok(back <= 41 * MB && back >= 36 * MB, `${back / MB} of 40 MB`)
  })

  test('what goes through a VPN and through the adapter under it is there once, also as it comes and goes', async () => {
    const pc = await windows()
    await pc.read(1)
    for (let i = 0; i < 3; i += 1) {
      pc.use('Example VPN')
      await pc.read(30, { 'Example VPN': MB, 'Ethernet 2': MB })
      // It is not there any more, and there is another one the next time, which counts from zero.
      pc.use('Ethernet 2')
      delete pc.adapters['Example VPN']
      await pc.read(30, { 'Ethernet 2': MB })
      pc.adapters['Example VPN'] = { rx: 0, tx: 0 }
    }
    await pc.read(2)
    assert.ok(pc.received() <= 180 * MB && pc.received() >= 160 * MB, `${pc.received() / MB} of 180 MB`)
  })
})

describe('the beacon', () => {
  const read = (line: string | null): DayTotals | undefined => decodeBeacon(line)?.traffic
  const wire = (td: unknown): DayTotals | undefined => read(BEACON_PREFIX + JSON.stringify({ ...JSON.parse(encodeBeacon(localSample(), meta)!.slice(BEACON_PREFIX.length)), td }))

  test('says each day that was counted, today\'s calendar and since when, and nothing when it is not the line for it', () => {
    assert.deepEqual(read(encodeBeacon(localSample(), { ...meta, traffic: totals() })), totals())
    assert.deepEqual(read(encodeBeacon(localSample(), { ...meta, traffic: totals({ today: TUESDAY + 2, since: TUESDAY - 38 }) })), totals({ today: TUESDAY + 2, since: TUESDAY - 38 }), 'also with nothing yet of today')
    for (const none of [undefined, null]) assert.equal(encodeBeacon(localSample(), { ...meta, traffic: none })!.includes('"td"'), false)
  })

  test('is read as always by the versions that know nothing of it, and one of theirs has none', () => {
    const line = encodeBeacon(localSample(), { ...meta, traffic: totals() })!
    for (const old of [v100, v110]) {
      assert.equal(old.decodeBeacon(line)!.memTotal, localSample().memory.total)
      assert.equal('traffic' in decodeBeacon(old.encodeBeacon(localSample(), meta))!, false)
    }
  })

  test('fits with all the rest of a computer with many of everything, and is the first thing that goes', () => {
    const most: DayTotals = { today: TUESDAY, since: TUESDAY - 39, days: Array.from({ length: DAYS_TOLD }, (_, i) => [TUESDAY - DAYS_TOLD + 1 + i, 9.87654321e12 + i, 1.23456789e12 + i]) }
    const large = localSample({ cores: 256, cpu: { total: 50, perCore: Array.from({ length: 256 }, () => 100) }, hostname: 'h'.repeat(64) })
    const line = encodeBeacon(large, { ...meta, traffic: most })!
    assert.ok(line.length < BEACON_MAX_CHARS)
    assert.equal(read(line)!.days.length, DAYS_TOLD)
    const own = line.length - encodeBeacon(large, meta)!.length
    assert.ok(own < 900, `${own} letters, once a minute`)
    // Nor does it take the place of what the computer is, which is in the same line, with twice as many cores.
    const about: About = { system: 'Example Linux 12 (long term support)', model: 'Example B650 WIFI rev 1.2', board: true, memory: { slots: 4, kinds: [0, 1, 2, 3].map((at) => ({ at: [at], bytes: 32 * 2 ** 30, type: 'DDR5', speed: 6_000, top: 6_400, maker: 'Example Memory', part: `EX32G60C30-${at}` })) } }
    const all = encodeBeacon({ ...large, about, cores: 512, cpu: { total: 50, perCore: Array.from({ length: 512 }, () => 100) } }, { ...meta, traffic: most })!
    const told = decodeBeacon(all)!
    assert.deepEqual([told.traffic!.days.length, told.about, told.perCore!.length], [DAYS_TOLD, about, 512], `${all.length} letters`)
    // Where both do not fit, what it is goes first: whoever reads this one has it from another line.
    const less = decodeBeacon(encodeBeacon({ ...large, about }, { ...meta, traffic: most }, encodeBeacon({ ...large, about }, { ...meta, traffic: most })!.length - 1))!
    assert.deepEqual([less.traffic!.days.length, less.about, less.perCore!.length], [DAYS_TOLD, undefined, 256])
    const tight = decodeBeacon(encodeBeacon(large, { ...meta, traffic: most }, line.length - 1))!
    assert.deepEqual([tight.traffic, tight.perCore!.length], [undefined, 256])
  })

  test('from a host that says anything is only what can be', () => {
    for (const odd of [7, 'x', {}, [], [TUESDAY], [TUESDAY, TUESDAY], [TUESDAY, TUESDAY, 0], ['x', 1, [1, 1]], [TUESDAY, null, [1, 1]], [TUESDAY + 0.5, 1, [1, 1]], [-3, -9, [1, 1]], [1e300, 1, [1, 1]], [TUESDAY, 1, [1]], [TUESDAY, 1, [-1, 2]], [TUESDAY, 1, [1e300, 2]], [TUESDAY, 1, ['1', 2]]]) {
      assert.equal(wire(odd), undefined, JSON.stringify(odd))
    }
    assert.deepEqual(wire([TUESDAY, TUESDAY + 9, [5, 6], 'x', [7, 8, 9]]), { today: TUESDAY, since: TUESDAY - 2, days: [[TUESDAY - 2, 7_000, 8_000], [TUESDAY, 5_000, 6_000]] })
    assert.deepEqual(wire([1, 0, [1, 1], [2, 2], [3, 3]])!.days, [[0, 2_000, 2_000], [1, 1_000, 1_000]], 'none from before the first there is')
    const long = wire([TUESDAY, 0, ...Array.from({ length: 300 }, () => [DAY_MAX_BYTES / 1_000, 1])])!
    assert.deepEqual([long.days.length, long.days[0]![0], long.days[0]![1]], [DAYS_TOLD, TUESDAY - DAYS_TOLD + 1, DAY_MAX_BYTES])
  })
})

/** The log of a host that writes a beacon every 5 s, and says it every so many. `run` and `says` are what
 *  was so at a time, because the last lines of a run are still there when the next one writes. */
function paired({ run = () => 'feed34', says = () => totals(), length = 12, about }: { /** What it is, in one of as many, and never in the same. */ about?: About; run?: (t: number) => string; says?: (t: number) => DayTotals | undefined; length?: number } = {}) {
  let stopped = Number.POSITIVE_INFINITY
  const respond = (args: string[], time: FakeTime): string | null => {
    if (args[0] !== 'plugin' || !args.includes('--environment')) return null
    if (args[1] === 'list') return envelope({ plugins: [{ pluginKey: 'example.fleetstats', status: 'running' }] })
    const lines = Array.from({ length }, (_, i) => length - 1 - i).map((back) => {
      const t = Math.floor(Math.min(stopped, time.now()) / 5_000 - back) * 5_000
      const seq = (t - NINE) / 5_000 + 1_000
      return { ts: t, level: 'info', line: encodeBeacon(localSample({ t, hostname: 'build', ...(seq % 12 === 0 && { about }) }), { run: run(t), seq, intervalMs: 5_000, version: '1.0.0', traffic: seq % 12 === 6 ? says(t) : null }) }
    })
    return envelope({ pluginKey: 'example.fleetstats', lines, cursor: 'x' })
  }
  return { respond, stop: (at: number) => void (stopped = at) }
}

/** The worker of this computer, whose adapter moves 1 MB in and 100 kB out in each reading. */
async function worker({ time = new FakeTime(NINE), storage = {}, settings = {}, ssh, respond, isDown }: { /** Whether the store does not answer now. */ isDown?: () => boolean; time?: FakeTime; storage?: Record<string, unknown>; settings?: Record<string, unknown>; ssh?: SshDeps; respond?: (args: string[], time: FakeTime) => string | null } = {}) {
  const count: NetCount = { of: 'Wi-Fi of the Bakery', rx: 80 * GB, tx: 9 * GB, at: 0 }
  const cli = new FakeCli(time, (args) => {
    const own = respond?.(args, time)
    if (own) return okResult(own)
    if (args[0] === 'environment') return okResult(envelope({ environments: respond ? [{ id: 'env-a', name: 'Build Box' }] : [] }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), cores: 8 }))
    return okResult(envelope({}))
  })
  let monitor: Monitor | null = null
  let last: LocalSample | null = null
  let zones = 0
  const deps: MonitorDeps = {
    now: time.now, wall: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    ...(ssh && { ssh }),
    sampler: {
      sample: () => {
        count.rx += MB
        count.tx += 100_000
        count.at = time.now()
        return (last = localSample({ t: time.now(), uptimeSec: Math.round((time.now() - NINE) / 1_000) + 90_000, netCount: { ...count } }))
      },
      latest: () => last
    },
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop: () => undefined }),
    localName: () => 'desk', runId: () => 'cafe01', platform: 'linux',
    followZone: () => void (zones += 1)
  }
  const host = mockHost({ storage: storage as never, settings: settings as never })
  const shaky = <T extends { get: (...of: never[]) => Promise<unknown>; set: (...of: never[]) => Promise<unknown> }>(store: T): T => {
    const unlessDown = (ask: (...of: never[]) => Promise<unknown>) => async (...of: never[]) => {
      if (isDown?.()) throw hostError('unavailable')
      return ask(...of)
    }
    return { ...store, get: unlessDown(store.get), set: unlessDown(store.set) }
  }
  const mounted = await mountWorker({ default: async (orca) => void (monitor = await startMonitor({ ...orca, storage: shaky(orca.storage), settings: shaky(orca.settings) }, deps)), deactivate: async () => monitor?.stop() }, { host })
  const settle = async (ms = 0): Promise<void> => {
    for (let left = ms; left >= 0; left -= 5_000) {
      time.advance(left > 0 ? 5_000 : 0)
      for (let i = 0; i < 10; i += 1) await flush()
    }
  }
  await settle()
  /** The same with a panel open, for so many readings. */
  const watch = async (times: number): Promise<void> => {
    for (let i = 0; i < times; i += 1) {
      await settle(5_000)
      await mounted.request('fleet.heartbeat' as never)
    }
  }
  const told = async (id = 'local'): Promise<DayTotals | null> => ((await mounted.request('fleet.traffic' as never, { id } as never)) as { machineId: string; traffic: DayTotals | null }).traffic
  const lines = (): { seq: number; t: number; traffic?: DayTotals }[] => mounted.logs.filter((line) => line.startsWith(BEACON_PREFIX)).map((line) => decodeBeacon(line)!)
  const kept = (): { traffic: unknown } => ({ traffic: host.data().storage.traffic })
  return { time, count, mounted, host, monitor: () => monitor!, settle, watch, told, lines, kept, zones: () => zones }
}

describe('this computer', () => {
  test('counts by itself, with no panel open, and tells the one that asks', async () => {
    const w = await worker()
    assert.equal(await w.told(), null)
    await w.settle(10 * MINUTE)
    // 120 readings: the first is where it begins, and the last is waiting for the next.
    assert.deepEqual(await w.told(), { today: TUESDAY, since: TUESDAY, days: [[TUESDAY, 118 * MB, 11.8 * MB]] })
    assert.deepEqual(w.mounted.refusals, [])
    await w.mounted.deactivate()
  })

  test('writes it every five minutes and as it stops, and goes on from there when it is opened again', async () => {
    const w = await worker()
    let writes = 0
    let before = JSON.stringify(w.kept().traffic)
    for (let left = HOUR; left > 0; left -= 5_000) {
      await w.settle(5_000)
      const now = JSON.stringify(w.kept().traffic)
      if (now !== before) writes += 1
      before = now
    }
    assert.deepEqual([writes, w.zones()], [12, 12], 'of 720 readings, and asking each time where in the world this is')
    await w.settle(2 * MINUTE)
    const { days } = (await w.told())!
    await w.mounted.deactivate()
    const again = await worker({ time: new FakeTime(w.time.now() + 3 * HOUR), storage: w.host.data().storage, settings: w.host.data().settings })
    assert.deepEqual((await again.told())!.days, days, 'before its first reading')
    again.count.rx = w.count.rx + 7 * GB
    again.count.tx = w.count.tx
    await again.settle(10_000)
    assert.equal((await again.told())!.days[0]![1], days[0]![1] + 7 * GB + 2 * MB, 'with what was moved while it was closed')
    await again.mounted.deactivate()
  })

  test('says it in a beacon as soon as it has something, once a minute, and at once when the day changes', async () => {
    const w = await worker({ time: new FakeTime(new Date(2027, 0, 12, 23, 50).getTime()) })
    await w.settle(20 * MINUTE)
    const all = w.lines()
    const saying = all.filter(({ traffic }) => traffic)
    assert.equal(all.length, 240)
    const midnight = new Date(2027, 0, 13).getTime()
    const [early, late] = [saying.filter(({ t }) => t < midnight), saying.filter(({ t }) => t >= midnight)]
    assert.deepEqual([early[0]!.seq, early.slice(1).map(({ seq }) => seq), late[0]!.t - midnight], [3, Array.from({ length: 9 }, (_, i) => 12 + 12 * i), 0])
    assert.deepEqual([late.length, late.at(-1)!.traffic!.days.map(([day]) => day - TUESDAY)], [11, [0, 1]])
    assert.deepEqual(w.mounted.refusals, [])
    await w.mounted.deactivate()
  })

  test('says it to no other computer when its readings are not published, and still counts', async () => {
    const w = await worker({ settings: { beacon: false } })
    await w.settle(5 * MINUTE)
    assert.deepEqual([w.lines(), (await w.told())!.days[0]![1]], [[], 58 * MB])
    await w.mounted.deactivate()
  })

  test('says the name of its adapter to nobody, nor is it kept', async () => {
    const w = await worker()
    await w.mounted.request('fleet.heartbeat' as never)
    await w.settle(11 * MINUTE)
    const snapshot = (await w.mounted.request('fleet.snapshot' as never)) as FleetSnapshot
    const all = JSON.stringify([snapshot, await w.told(), w.mounted.posts, w.mounted.logs, w.host.data()])
    assert.ok(all.length > 10_000)
    assert.equal(all.includes('Bakery'), false)
    assert.equal(/netCount|traffic/i.test(JSON.stringify([snapshot, w.mounted.posts])), false, 'nor does any of it go with every reading')
    await w.mounted.deactivate()
  })
})

describe('a paired host', () => {
  test('tells its own, by its own calendar, which is not counted again here', async () => {
    // What it says grows, and its log is too short for there always to be a line that says it.
    const own = (t: number): DayTotals => totals({ today: TUESDAY + 1, days: [[TUESDAY, 40 * MB, 5 * MB], [TUESDAY + 1, t - NINE + HOUR, 0]] })
    let last = 0
    const about = { system: 'Example Linux 12' }
    const { respond } = paired({ says: (t) => own((last = t)), length: 4, about })
    let knows = false
    const w = await worker({ respond })
    await w.mounted.request('fleet.snapshot' as never)
    for (let i = 0; i < 20; i += 1) {
      await w.watch(1)
      if (i > 2) assert.deepEqual(await w.told('env-a'), own(last), 'also between two lines that say it')
      // What it is comes in another line, and neither takes the place of the other.
      const known = w.monitor().poller.stateOf('env-a')!.host.about
      knows ||= known !== undefined
      if (knows) assert.deepEqual(known, about)
    }
    assert.ok(knows)
    await w.settle(6 * MINUTE)
    assert.deepEqual(Object.keys(w.kept().traffic as object), ['local'])
    await w.mounted.deactivate()
  })

  test('with an earlier version tells nothing, also one that goes back to it', async () => {
    const back = NINE + 11_000
    const { respond } = paired({ run: (t) => (t < back ? 'feed34' : 'feed35'), says: (t) => (t < back ? totals() : undefined) })
    const w = await worker({ respond })
    await w.mounted.request('fleet.snapshot' as never)
    await w.settle(10_000)
    assert.deepEqual(await w.told('env-a'), totals())
    await w.settle(10_000)
    assert.equal(await w.told('env-a'), null)
    await w.mounted.deactivate()
  })

  test('that is not being read tells nothing: its last day is not today for ever', async () => {
    const { respond, stop } = paired()
    const w = await worker({ respond })
    await w.mounted.request('fleet.snapshot' as never)
    await w.settle(10_000)
    assert.ok(await w.told('env-a'))
    stop(w.time.now())
    await w.watch(12)
    assert.equal(await w.told('env-a'), null)
    assert.equal(await w.told('nobody'), null)
    await w.mounted.deactivate()
  })
})

describe('a host over SSH', () => {
  /** Hosts that move 2 MB in each reading, by the names they are connected to with. */
  function hosts(time: FakeTime) {
    const counts = new Map<string, number>()
    /** What each calls itself. */
    const names = new Map<string, string>()
    const read: string[] = []
    let seq = 0
    let held = Promise.resolve()
    const deps: SshDeps = {
      aliases: async () => ['build', 'db'],
      before: () => null,
      reader: (to): RemoteReader => ({
        read: async () => {
          const alias = addressOf(to)
          read.push(alias)
          counts.set(alias, (counts.get(alias) ?? 30 * GB) + 2 * MB)
          seq += 1
          await held
          const hostname = names.get(alias) ?? alias
          return [{ line: encodeBeacon(localSample({ t: time.now(), hostname }), { run: 'abcd12', seq, intervalMs: 5_000 })!, counted: { who: `${alias} ${hostname}`, netCount: { of: 'eth0', rx: counts.get(alias)!, tx: 5 * GB, at: seq }, uptimeSec: Math.round((time.now() - NINE) / 1_000) + 500_000 } }]
        },
        adapters: async () => [],
        close: () => undefined
      })
    }
    /** The next readings do not end until what it gives is called. */
    const hold = (): (() => void) => {
      let release = (): void => undefined
      held = new Promise((done) => (release = done))
      return () => release()
    }
    return { deps, read, counts, names, hold }
  }
  const chosen = (ids: Record<string, object>) => ({ sshHosts: { rev: 1, hosts: ids } })
  async function sshWorker(ids: Record<string, object>, respond?: (args: string[], time: FakeTime) => string | null, storage: Record<string, unknown> = {}, isDown?: () => boolean) {
    const time = new FakeTime(NINE)
    const ssh = hosts(time)
    const w = await worker({ time, ssh: ssh.deps, storage: { ...storage, ...chosen(ids) }, respond, isDown })
    await w.mounted.request('fleet.snapshot' as never)
    return { ...w, ssh }
  }

  test('is counted here while it is read, since it first was, and by this computer\'s calendar', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } })
    await w.watch(12)
    const [day, rx, tx] = (await w.told('ssh-1'))!.days[0]!
    assert.deepEqual([day, tx, rx % (2 * MB)], [TUESDAY, 0, 0])
    assert.ok(rx >= 18 * MB && rx <= 2 * MB * w.ssh.read.length, `${rx} in ${w.ssh.read.length} readings`)
    await w.mounted.deactivate()
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['local', 'ssh-1'])
  })

  test('that is paired too is counted once: what it says of itself is not added', async () => {
    const w = await sshWorker({ 'env-a': { alias: 'build' } }, paired().respond)
    await w.watch(8)
    const { days } = (await w.told('env-a'))!
    assert.equal(days.length, 1)
    assert.ok(days[0]![1] <= 2 * MB * w.ssh.read.length)
    await w.mounted.deactivate()
  })

  test('that Orca has now goes on as the paired one, with what it had', async () => {
    const before = { 'ssh-1': { days: [[TUESDAY - 2, 7 * GB, GB]], from: null } }
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, (args, time) => (args[0] === 'diagnostics' && args.includes('--environment') ? diagnosticsFor({ collectedAt: time.now(), cores: 4 }) : null), { traffic: before })
    await w.watch(6)
    const { poller } = w.monitor()
    // As when both look the same (test/ssh-hosts.test.ts).
    poller.stateOf('ssh-1')!.ssh!.like = 'env-a'
    const had = (await w.told('ssh-1'))!
    assert.deepEqual(await w.mounted.request('fleet.joinSsh' as never, { id: 'ssh-1' } as never), { ok: true, id: 'env-a' })
    await w.watch(3)
    const now = (await w.told('env-a'))!
    assert.deepEqual([now.since, now.days[0]], [TUESDAY - 2, had.days[0]])
    assert.ok(now.days[1]![1] > had.days[1]![1] && now.days[1]![1] < 2 * MB * w.ssh.read.length)
    assert.equal(await w.told('ssh-1'), null)
    await w.mounted.deactivate()
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['env-a', 'local'])
  })

  test('loses nothing if the days are written while it is being joined', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, () => null, { traffic: { 'ssh-1': { days: [[TUESDAY - 2, 7 * GB, GB]], from: null } } })
    await w.watch(6)
    w.monitor().poller.stateOf('ssh-1')!.ssh!.like = 'env-a'
    let written = (): void => undefined
    const slow = new Promise<void>((done) => (written = done))
    w.host.respond('settings.set', () => slow)
    const joined = w.mounted.request('fleet.joinSsh' as never, { id: 'ssh-1' } as never)
    await w.settle(6 * MINUTE)
    assert.ok(w.time.now() > NINE + 6 * MINUTE)
    written()
    assert.deepEqual(await joined, { ok: true, id: 'env-a' })
    await w.watch(3)
    assert.equal((await w.told('env-a'))?.since, TUESDAY - 2)
    await w.mounted.deactivate()
  })

  test('that cannot be joined with the paired one keeps its count', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, () => null)
    await w.watch(6)
    w.monitor().poller.stateOf('ssh-1')!.ssh!.like = 'env-a'
    const [had] = (await w.told('ssh-1'))!.days
    for (const method of ['storage.set', 'settings.set']) w.host.respond(method, () => { throw hostError('unavailable') })
    assert.deepEqual(await w.mounted.request('fleet.joinSsh' as never, { id: 'ssh-1' } as never), { ok: false })
    await w.watch(2)
    assert.ok((await w.told('ssh-1'))!.days[0]![1] > had![1])
    await w.mounted.deactivate()
  })

  test('keeps the days it had however its connection is edited, and goes on counting', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, () => null, { traffic: { 'ssh-1': { days: [[TUESDAY - 2, 7 * GB, GB]], from: null } } })
    await w.watch(8)
    let had = (await w.told('ssh-1'))!
    for (const to of [{ alias: 'build', key: '~/.ssh/key' }, { alias: 'build' }, { alias: 'me@build', port: 2222, key: '~/.ssh/key' }, { alias: 'db' }]) {
      assert.ok(((await w.mounted.request('fleet.testSsh' as never, { id: 'ssh-1', ...to } as never)) as { ok: boolean }).ok)
      assert.deepEqual(await w.mounted.request('fleet.saveSsh' as never, { id: 'ssh-1', ...to } as never), { ok: true })
      // Nor does it go by what it is called.
      assert.deepEqual(await w.mounted.request('fleet.rename' as never, { id: 'ssh-1', name: `Name ${to.alias}` } as never), { ok: true })
      await w.watch(8)
      const now = (await w.told('ssh-1'))!
      assert.deepEqual([now.since, now.days.length, now.days[0]], [TUESDAY - 2, 2, [TUESDAY - 2, 7 * GB, GB]], JSON.stringify(to))
      assert.ok(now.days[1]![1] > had.days[1]![1] && now.days[1]![1] <= had.days[1]![1] + 2 * MB * 10, JSON.stringify(to))
      had = now
    }
    // Added again as it is now, it is the same one: with another key too.
    await w.mounted.request('fleet.testSsh' as never, { id: null, alias: 'db', key: '~/other' } as never)
    assert.deepEqual(await w.mounted.request('fleet.saveSsh' as never, { id: null, alias: 'db', key: '~/other' } as never), { ok: true })
    assert.equal((await w.told('ssh-1'))!.days.length, 2)
    await w.mounted.deactivate()
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['local', 'ssh-1'])
  })

  test('that is another computer from now on begins again from what that one says, and keeps the days it had', async () => {
    const w = await sshWorker({ 'env-a': { alias: 'build' } }, () => null)
    await w.watch(8)
    const had = (await w.told('env-a'))!.days[0]![1]
    assert.ok(had >= 10 * MB)
    // One that has been on for as long, with an adapter of the same name that has moved much more.
    w.ssh.counts.set('db', 100 * GB)
    await w.mounted.request('fleet.testSsh' as never, { id: 'env-a', alias: 'db' } as never)
    assert.deepEqual(await w.mounted.request('fleet.saveSsh' as never, { id: 'env-a', alias: 'db', anyway: true } as never), { ok: true })
    await w.watch(8)
    const after = (await w.told('env-a'))!.days[0]![1]
    assert.ok(after > had && after <= had + 2 * MB * 8, `${had / MB} MB, and then ${after / MB}`)
    // The same alias, which the configuration of `ssh` now takes to another one.
    w.ssh.names.set('db', 'other')
    w.ssh.counts.set('db', 300 * GB)
    await w.watch(8)
    const last = (await w.told('env-a'))!.days[0]![1]
    assert.ok(last > after && last <= after + 2 * MB * 8, `${after / MB} MB, and then ${last / MB}`)
    await w.mounted.deactivate()
    assert.match(JSON.stringify(w.kept().traffic), /"env-a":\{.*"who":"[0-9a-f]{8}"/, 'and neither its alias nor its name are kept with them')
  })

  test('keeps its days while the store does not answer, however long, and goes on from them', async () => {
    const before = { 'ssh-1': { days: [[TUESDAY - 2, 7 * GB, GB], [TUESDAY - 1, 3 * GB, GB]], from: null } }
    let down = true
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, () => null, { traffic: before }, () => down)
    await w.settle(12 * MINUTE)
    down = false
    await w.settle(6 * MINUTE)
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['local', 'ssh-1'])
    // The hosts are read from the store again when the panel asks for them.
    await w.mounted.request('fleet.ssh' as never)
    await w.watch(6)
    const { since, days } = (await w.told('ssh-1'))!
    assert.deepEqual([since, days.slice(0, 2), days.length], [TUESDAY - 2, before['ssh-1'].days, 3])
    await w.mounted.deactivate()
  })

  test('is forgotten when the person takes it out, and only then', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true }, 'env-a': { alias: 'db' } }, () => null, { traffic: { 'env-b': { days: [[TUESDAY - 1, 5, 5]], from: null } } })
    await w.watch(6)
    await w.settle(6 * MINUTE)
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['env-a', 'env-b', 'local', 'ssh-1'])
    // A reading that ends once it is not there any more is not counted.
    const release = w.ssh.hold()
    await w.watch(1)
    assert.deepEqual(await w.mounted.request('fleet.removeSsh' as never, { id: 'env-a' } as never), { ok: true })
    release()
    await w.settle()
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['env-b', 'local', 'ssh-1'], 'at once')
    await w.mounted.deactivate()
    assert.deepEqual(Object.keys(w.kept().traffic as object).sort(), ['env-b', 'local', 'ssh-1'])
  })

  test('that could not be taken out keeps its days', async () => {
    const w = await sshWorker({ 'ssh-1': { alias: 'build', only: true } }, () => null)
    await w.watch(6)
    for (const method of ['storage.set', 'settings.set']) w.host.respond(method, () => { throw hostError('unavailable') })
    assert.deepEqual(await w.mounted.request('fleet.removeSsh' as never, { id: 'ssh-1' } as never), { ok: false })
    await w.watch(1)
    assert.ok((await w.told('ssh-1'))!.days[0]![1] > 0)
    await w.mounted.deactivate()
  })
})
