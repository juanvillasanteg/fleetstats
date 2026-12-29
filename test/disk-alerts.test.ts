// The alert of a disk that is nearly full, end to end: the real wiring (src/monitor.ts) under Orca's mountWorker, with
// this computer, a paired host and one over SSH, whose disks go up and down on a clock that is moved by hand. The panel
// is asked at every step whether it is red. Every host and every disk is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { cardOf } from '../dashboard/src/model/host.ts'
import { diskSize } from '../dashboard/src/text/figures.ts'
import { AlertCap } from '../src/alert-cap.ts'
import { MemoryAlerts, type AlertNotice, type MemoryReading } from '../src/alerts.ts'
import { BEACON_PREFIX, encodeBeacon } from '../src/beacon.ts'
import { DiskAlerts } from '../src/disk-alerts.ts'
import { disksOf, type Disk } from '../src/disk-room.ts'
import { DEFAULT_HEALTH, DEFAULT_MEMORY_RULES } from '../src/health.ts'
import { language, setLanguage } from '../src/i18n.ts'
import { LOCALES } from '../src/locales/index.ts'
import type { FleetSnapshot, LocalSample, MacSystem, VolumeReading } from '../src/model.ts'
import { startMonitor, type Monitor, type WorkerOrca } from '../src/monitor.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, fakeStore, FakeTime, flush, localSample, okResult } from './helpers.ts'

const GB = 1e9
const SEC = 1_000
const MIN = 60 * SEC
const HOUR = 60 * MIN

/** The alerts of the disks over this store, or an empty one. */
const alertsOver = (store: unknown = fakeStore().store, take: (id: string) => boolean = () => true): DiskAlerts => new DiskAlerts({ storage: (store as { storage: never }).storage, enabled: () => true, take, log: () => {} })

type Disks = { free: number | null; total?: number; others?: [name: string, free: number, total: number][] }
const systemOf = ({ free, total = 1_000, others = [] }: Disks): MacSystem => {
  const volumes: VolumeReading[] = [
    ...(free === null ? [] : [{ name: 'Holiday photos', totalBytes: total * GB, usedBytes: (total - free) * GB, main: true }]),
    ...others.map(([name, left, size]) => ({ name, totalBytes: size * GB, usedBytes: (size - left) * GB }))
  ]
  return { net: null, gpu: null, battery: null, disk: { totalBytes: free === null ? null : total * GB, usedBytes: free === null ? null : (total - free) * GB, readBytesPerSec: 1, writeBytesPerSec: 1, ...(volumes.length && { volumes }) } }
}
/** With room in its memory, which has alerts of its own. */
const sampleOf = (over: Partial<LocalSample>): LocalSample => localSample({ memory: { total: 16 * 2 ** 30, free: 12 * 2 ** 30 }, ...over })
/** The disks of each host now; null while it is asleep, off or away. */
type Hosts = { local: Disks; 'env-a': Disks | null; 'ssh-1': Disks | null }
type HostId = keyof Hosts
const WELL: Disks = { free: 500 }
const NAMES: Record<HostId, string> = { local: 'desk', 'env-a': 'Build Box', 'ssh-1': 'db-host' }

/** Three hosts. `write` makes a line of the paired one, as an earlier version would; `are`: what the other two say that
 *  they are, when it is something else. */
async function fleet(disks: Hosts, { time = new FakeTime(), storage = {}, settings = {}, results = {}, write = encodeBeacon, are = {} }: { time?: FakeTime; storage?: Record<string, unknown>; settings?: Record<string, unknown>; results?: Record<string, unknown>; write?: typeof encodeBeacon; are?: Partial<Record<HostId, Partial<LocalSample>>> } = {}) {
  const shown: { at: number; title: string; body: string }[] = []
  const lines: { ts: number; level: string; line: string }[] = []
  let seq = 0
  /** A line of the paired one every five seconds, while it is awake. */
  const keepLog = (): void => {
    const reading = disks['env-a']
    if (!reading) return
    seq += 1
    lines.push({ ts: time.now(), level: 'info', line: write(sampleOf({ t: time.now(), hostname: 'build-box', platform: 'win32', system: systemOf(reading), ...are['env-a'] }), { run: 'run-a', seq, intervalMs: 5_000 })! })
  }
  time.setInterval(keepLog, 5_000)
  keepLog()
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
    const isPaired = args.includes('env-a')
    if (isPaired && !disks['env-a']) return errorResult('unreachable', 'no answer')
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), cores: 4 }))
    if (args[1] === 'list') return okResult(envelope({ plugins: isPaired ? [{ pluginKey: 'example.fleetstats', status: 'running', isDev: false }] : [] }))
    if (args[1] === 'logs') return okResult(envelope({ lines: lines.slice(-200) }))
    return okResult(envelope(null))
  })
  let sshSeq = 0
  const reader = () => ({
    read: async () => {
      const reading = disks['ssh-1']
      if (!reading) throw new Error('no answer')
      sshSeq += 1
      return [{ line: encodeBeacon(sampleOf({ t: time.now(), hostname: 'db-host', system: systemOf(reading), ...are['ssh-1'] }), { run: 'run-s', seq: sshSeq, intervalMs: 5_000 })! }]
    },
    adapters: async () => [],
    close: () => undefined
  })
  let last: LocalSample | null = null
  let monitor!: Monitor
  let own!: WorkerOrca
  const host = mockHost({
    storage: { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true, name: 'db-host' } } }, ...storage } as never,
    settings: settings as never,
    results: { 'notifications.show': ({ title, body }: { title: string; body: string }) => (shown.push({ at: time.now(), title, body }), { delivered: true }), ...results }
  })
  const mounted = await mountWorker({
    default: async (orca) => {
      own = orca
      monitor = await startMonitor(orca, {
        now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
        ssh: { reader, aliases: async () => ['db'], before: () => null },
        sampler: { sample: () => (last = sampleOf({ t: time.now(), hostname: 'desk', platform: 'win32', system: systemOf(disks.local) })), latest: () => last },
        resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: cli.run, stop: () => undefined }),
        localName: () => 'desk', runId: () => 'cafe01', platform: 'win32'
      })
    },
    deactivate: async () => monitor?.stop()
  }, { host })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await flush()
  }
  const snapshot = async (): Promise<FleetSnapshot> => (await mounted.request('fleet.snapshot')) as FleetSnapshot
  /** The hosts whose disk is red in the panel. */
  const red = async (): Promise<string[]> => {
    const { machines, thresholds } = await snapshot()
    const shownIn = { machines, now: time.now(), period: 30 * MIN, rate: 2_000, thresholds, fahrenheit: false }
    return machines.filter((machine) => cardOf(machine, shownIn).facts.some((fact) => fact?.red)).map(({ id }) => id)
  }
  const pass = async (ms: number, step = 1_000): Promise<void> => {
    for (let left = ms; left > 0; left -= step) {
      time.advance(Math.min(step, left))
      await settle()
    }
  }
  await settle()
  return {
    time, shown, host, mounted, cli, disks, monitor: () => monitor, pass, settle, red, snapshot,
    /** As the panel does. */
    set: (on: boolean) => own.settings.set('diskAlerts', on),
    of: (id: HostId) => shown.filter(({ title }) => title === NAMES[id]),
    /** The panel is open for this long. */
    look: async (ms: number, step = 1_000) => {
      for (let left = ms; left > 0; left -= step) {
        await mounted.request('fleet.heartbeat')
        await pass(Math.min(step, left), step)
      }
    }
  }
}
const ALL = ['local', 'env-a', 'ssh-1'] as const
const all = (disks: Disks): Hosts => ({ local: disks, 'env-a': disks, 'ssh-1': disks })

describe('an alert', () => {
  test('comes as the panel turns red, from this computer, a paired one and one over SSH, once', async () => {
    const sim = await fleet(all(WELL))
    await sim.look(30 * SEC)
    assert.deepEqual([sim.shown, await sim.red()], [[], []])
    for (const id of ALL) {
      // To the last byte over the limit there is nothing, and one more is too many.
      sim.disks[id] = { free: 25 }
      await sim.look(20 * SEC)
      assert.deepEqual([sim.of(id), (await sim.red()).includes(id)], [[], false], `${id}: at the limit`)
      sim.disks[id] = { free: 25 - 1e-9 }
      let red = false
      for (let second = 0; second < 20 && !red; second += 1) {
        await sim.look(SEC)
        red = (await sim.red()).includes(id)
        assert.equal(sim.of(id).length, red ? 1 : 0, `${id}: both, or none`)
      }
      assert.ok(red, id)
      await sim.look(2 * MIN)
      assert.deepEqual(sim.of(id).map(({ title, body }) => [title, body]), [[NAMES[id], 'Its disk is nearly full: 25 GB free of 1.0 TB']])
    }
    assert.equal(sim.shown.length, 3)
    await sim.mounted.deactivate()
  })

  test('says of another disk that it is one of its, and never which', async () => {
    const others: Disks['others'] = [['Tax papers (D:)', 9, 1_000], ['/srv/clients', 9, 1_000]]
    const sim = await fleet(all({ ...WELL, others }))
    await sim.pass(2 * MIN)
    assert.deepEqual(sim.shown.map(({ title }) => title).sort(), ['Build Box', 'Build Box', 'db-host', 'desk', 'desk'], 'both of a Windows one, and of Linux only what is a place')
    assert.deepEqual([...new Set(sim.shown.map(({ body }) => body))], ['One of its disks is nearly full: 9 GB free of 1.0 TB'])
    // Where a disk's name goes already, which is a reading and what the panel gets, it goes on going. Nowhere else.
    const logs = sim.mounted.logs.filter((line) => !line.includes(BEACON_PREFIX))
    assert.ok(logs.some((line) => line.includes('disk alert "Build Box" sent; Orca answered delivered: true')), logs.join('\n'))
    assert.ok(logs.some((line) => line.includes('disk alert about ssh-1 sent')), 'one that Orca does not have goes by its id')
    const said = JSON.stringify([logs, sim.shown, sim.host.data(), sim.host.callsOf('statusBar.update')])
    assert.equal(/Tax|clients|Holiday/.exec(said)?.[0], undefined)
    await sim.mounted.deactivate()
  })

  test('does not change how the host is, nor what is asked of any', async () => {
    const asked = async (disks: Disks) => {
      const sim = await fleet(all(disks))
      await sim.look(5 * MIN)
      const { machines } = await sim.snapshot()
      const calls = sim.cli.calls.length
      await sim.mounted.deactivate()
      return [machines.map(({ health }) => health.level), calls]
    }
    assert.deepEqual(await asked({ free: 1 }), await asked(WELL))
  })

  test('has the same size as the panel says', async () => {
    const alerts = alertsOver()
    await alerts.load()
    for (const [i, [free, total]] of ([[18.4, 1_000], [2.6, 31.9], [0.75, 64], [24.99, 1_960], [0, 256]] as const).entries()) {
      const disks = disksOf({ host: { platform: 'linux' } as never, system: systemOf({ free, total }) }, false)
      const [notice] = alerts.see({ id: `env-${i}`, name: 'box', disks })
      assert.equal(notice!.body, `Its disk is nearly full: ${diskSize(free * GB)} free of ${diskSize(total * GB)}`.replaceAll('\u00a0', ' '))
    }
  })
})

describe('there is one for each time', () => {
  test('and none while the room goes up and down around the limit', async () => {
    const sim = await fleet(all(WELL))
    for (let round = 0; round < 60; round += 1) {
      for (const id of ALL) sim.disks[id] = { free: round % 2 ? 37 : 24 }
      await sim.look(10 * SEC, 5_000)
    }
    assert.deepEqual(ALL.map((id) => sim.of(id).length), [1, 1, 1])
    // With room to spare it has ended, and the next time is another.
    for (const id of ALL) sim.disks[id] = { free: 37.5 }
    await sim.look(20 * SEC)
    assert.equal(sim.shown.length, 3)
    for (const id of ALL) sim.disks[id] = { free: 24 }
    await sim.look(20 * SEC)
    assert.deepEqual(ALL.map((id) => sim.of(id).length), [2, 2, 2])
    await sim.mounted.deactivate()
  })

  test('of a disk that was so before anything was read there is one too, and none more for the worker starting again', async () => {
    const time = new FakeTime()
    const first = await fleet(all({ free: 10 }), { time })
    await first.pass(2 * MIN)
    assert.deepEqual(ALL.map((id) => first.of(id).length), [1, 1, 1])
    await first.mounted.deactivate()
    const { storage } = first.host.data()
    for (let start = 0; start < 3; start += 1) {
      await new Promise((resolve) => setImmediate(resolve))
      const again = await fleet(all({ free: 9 }), { time, storage: structuredClone(storage) })
      await again.pass(2 * MIN)
      assert.deepEqual([again.shown, (await again.red()).length], [[], 3], 'it is red all the same')
      await again.mounted.deactivate()
    }
    // What ended while it was not running did end.
    const later = await fleet(all(WELL), { time, storage: structuredClone(storage) })
    await later.pass(MIN)
    for (const id of ALL) later.disks[id] = { free: 9 }
    await later.pass(2 * MIN)
    assert.deepEqual(ALL.map((id) => later.of(id).length), [1, 1, 1])
    await later.mounted.deactivate()
  })

  test('nor for a host that goes and comes back, or sleeps, with its disk as it was', async () => {
    const sim = await fleet(all({ free: 10 }))
    await sim.pass(2 * MIN)
    assert.equal(sim.shown.length, 3)
    for (let night = 0; night < 3; night += 1) {
      sim.disks['env-a'] = null
      sim.disks['ssh-1'] = null
      await sim.pass(20 * MIN, 5_000)
      assert.deepEqual(await sim.red(), ['local'], 'of one that is not there nothing is said')
      for (const id of ['env-a', 'ssh-1'] as const) sim.disks[id] = { free: 10 }
      await sim.pass(10 * MIN, 5_000)
      // This computer sleeps: no timer goes on, and then all are late at once.
      sim.time.t += 9 * HOUR
      await sim.pass(2 * MIN)
    }
    assert.equal(sim.shown.length, 3)
    await sim.mounted.deactivate()
  })

  test('nor for a disk that could not be read for some time, or that is taken out and put back', async () => {
    const D: [string, number, number] = ['Data (D:)', 9, 1_000]
    const sim = await fleet({ ...all(WELL), local: { free: 10, others: [D] } })
    await sim.pass(MIN)
    assert.equal(sim.of('local').length, 2)
    for (let round = 0; round < 3; round += 1) {
      sim.disks.local = { free: null }
      await sim.pass(MIN)
      assert.deepEqual(await sim.red(), [])
      sim.disks.local = { free: 10, others: [D] }
      await sim.pass(MIN)
    }
    assert.equal(sim.of('local').length, 2)
    await sim.mounted.deactivate()
  })

  test('and none of what a paired host wrote before it was asked, when it is not so any more', async () => {
    const sim = await fleet(all(WELL))
    await sim.pass(2 * MIN)
    // Its log is read once a minute with no panel open.
    sim.disks['env-a'] = { free: 1 }
    await sim.pass(5 * SEC)
    sim.disks['env-a'] = WELL
    await sim.pass(3 * MIN)
    assert.deepEqual(sim.shown, [])
    await sim.mounted.deactivate()
  })
})

describe('a host over SSH', () => {
  const told = (sim: Awaited<ReturnType<typeof fleet>>): string[] => Object.keys(sim.host.data().storage.disksTold as object).sort()
  const ask = (sim: Awaited<ReturnType<typeof fleet>>, name: string, id: string): Promise<unknown> => sim.mounted.request(name as never, { id } as never)

  test('that is the WSL of a Windows that is there has none, with nothing but its name to tell', async () => {
    for (const [hostname, alerts] of [['DESK', 0], ['other', 1]] as const) {
      const sim = await fleet(all(WELL), { are: { 'ssh-1': { hostname } } })
      await sim.pass(MIN)
      sim.disks['ssh-1'] = { free: 1 }
      await sim.pass(2 * MIN)
      assert.deepEqual([sim.shown.length, await sim.red()], [alerts, alerts ? ['ssh-1'] : []], hostname)
      await sim.mounted.deactivate()
    }
  })

  test('takes what was told of it as it is taken out, and gives it to the paired one that it is', async () => {
    // As much memory as Orca says that the paired one has.
    const same = { hostname: 'build-box', platform: 'linux', memory: { total: 32 * 2 ** 30, free: 20 * 2 ** 30 } }
    const sim = await fleet(all({ free: 10 }), { are: { 'env-a': same, 'ssh-1': same } })
    await sim.look(MIN)
    assert.deepEqual(told(sim), ['env-a', 'local', 'ssh-1'])
    assert.deepEqual(await ask(sim, 'fleet.joinSsh', 'ssh-1'), { ok: true, id: 'env-a' })
    await sim.look(MIN)
    assert.deepEqual(told(sim), ['env-a', 'local'])
    // It is still paired, and its disk as it was.
    assert.deepEqual(await ask(sim, 'fleet.removeSsh', 'env-a'), { ok: true })
    await sim.look(MIN)
    assert.deepEqual([told(sim), sim.shown.length], [['env-a', 'local'], 3])
    await sim.mounted.deactivate()

    const other = await fleet(all({ free: 10 }))
    await other.look(MIN)
    assert.deepEqual(await ask(other, 'fleet.removeSsh', 'ssh-1'), { ok: true })
    await other.settle()
    assert.deepEqual(told(other), ['env-a', 'local'])
    await other.mounted.deactivate()
  })
})

describe('a host with an earlier version', () => {
  test('is judged by what it says: its own disk, with no list of them, and nothing that says no disk', async () => {
    const only = (keep: (dk: Record<string, unknown>) => unknown): typeof encodeBeacon => (sample, options) => {
      const line = encodeBeacon(sample, options)!
      const wire = JSON.parse(line.slice(line.indexOf('{')))
      return line.slice(0, line.indexOf('{')) + JSON.stringify({ ...wire, dk: keep(wire.dk) })
    }
    for (const [write, alerts] of [[only(({ v, ...dk }) => dk), 1], [only(() => undefined), 0]] as const) {
      const sim = await fleet({ ...all(WELL), 'env-a': { free: 10, others: [['Data (D:)', 1, 500]] } }, { write })
      await sim.pass(2 * MIN)
      assert.equal(sim.of('env-a').length, alerts)
      assert.deepEqual(await sim.red(), alerts ? ['env-a'] : [])
      await sim.mounted.deactivate()
    }
  })
})

describe('they can be turned off', () => {
  test('in a setting that the worker follows at once, and a disk that is so when they are turned on is told of', async () => {
    const sim = await fleet(all({ free: 10 }), { settings: { diskAlerts: false } })
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.shown, (await sim.red()).length], [[], 3])
    await sim.set(true)
    await sim.pass(2 * MIN)
    assert.equal(sim.shown.length, 3)
    await sim.set(false)
    for (const free of [500, 10]) {
      for (const id of ALL) sim.disks[id] = { free }
      await sim.pass(2 * MIN)
    }
    assert.equal(sim.shown.length, 3)
    await sim.mounted.deactivate()
  })

  test('and only the person does: not what Orca cannot read, nor anything else in its place, nor the alerts of the memory', async () => {
    const broken = { 'settings.get': () => { throw new Error('busy') } }
    for (const options of [{ results: broken }, { settings: {} }, { settings: { diskAlerts: null } }, { settings: { diskAlerts: 'off' } }, { settings: { memoryAlerts: false } }]) {
      const sim = await fleet(all({ free: 10 }), options)
      await sim.pass(2 * MIN)
      assert.equal(sim.shown.length, 3, JSON.stringify(options))
      await sim.mounted.deactivate()
    }
  })
})

const LOW: Disk = { name: null, isMain: true, free: 1 * GB, total: 1_000 * GB, low: true, clear: false }
const CLEAR: Disk = { name: null, isMain: true, free: 500 * GB, total: 1_000 * GB, low: false, clear: true }

describe('what is kept', () => {
  function kept(storage: Record<string, unknown> = {}) {
    const { files, writes, refuses, store } = fakeStore(storage)
    return { files, writes, refuses, make: () => alertsOver(store) }
  }
  const see = async (alerts: DiskAlerts, id: string, ...disks: Disk[]): Promise<number> => {
    const { length } = alerts.see({ id, name: id, disks })
    await flush()
    return length
  }

  test('is written only when it changes, however many readings there are', async () => {
    const { writes, files, make } = kept()
    const alerts = make()
    await alerts.load()
    for (let i = 0; i < 500; i += 1) await see(alerts, 'env-a', CLEAR)
    assert.equal(writes.storage, 0)
    for (let i = 0; i < 500; i += 1) await see(alerts, 'env-a', LOW)
    assert.equal(writes.storage, 1)
    assert.deepEqual(files.storage, { disksTold: { 'env-a': ['main'] } })
    await see(alerts, 'env-a', CLEAR)
    assert.deepEqual([writes.storage, files.storage], [2, { disksTold: {} }])
  })

  test('is not written again with every reading while Orca cannot, as when that disk is the one that is full', async () => {
    const { writes, files, refuses, store } = fakeStore()
    let tried = 0
    const storage = (store as { storage: { get: (key: string) => Promise<unknown>; set: (key: string, value: unknown) => Promise<void> } }).storage
    const alerts = alertsOver({ storage: { get: storage.get, set: (key: string, value: unknown) => ((tried += 1), storage.set(key, value)) } })
    await alerts.load()
    refuses.storage = 'writing'
    for (let i = 0; i < 200; i += 1) await see(alerts, 'env-a', LOW)
    assert.equal(tried, 1)
    refuses.storage = false
    // The worker does it every five minutes, and as it stops.
    await alerts.save()
    assert.deepEqual([tried, writes.storage, files.storage], [2, 1, { disksTold: { 'env-a': ['main'] } }])
  })

  test('has a mark for another disk and not its name, and two with the same name are told of once', async () => {
    const { files, make } = kept()
    const alerts = make()
    await alerts.load()
    const [low, clear] = [LOW, CLEAR].map((disk) => ({ ...disk, name: 'Clients', isMain: false })) as [Disk, Disk]
    for (let i = 0; i < 5; i += 1) assert.equal(await see(alerts, 'local', low, clear), i ? 0 : 1)
    assert.match(JSON.stringify(files.storage), /^\{"disksTold":\{"local":\["[0-9a-f]{8}"\]\}\}$/)
    assert.deepEqual([await see(alerts, 'local', clear, clear), await see(alerts, 'local', low, clear)], [0, 1])
  })

  test('that Orca cannot read for a moment is waited for, and if it never can the disk is told of all the same', async () => {
    const one = kept({ disksTold: { 'env-a': ['main'] } })
    one.refuses.storage = 'reading'
    const alerts = one.make()
    await alerts.load()
    assert.equal(await see(alerts, 'env-a', LOW), 0)
    one.refuses.storage = false
    for (let i = 0; i < 5; i += 1) assert.equal(await see(alerts, 'env-a', LOW), 0, 'it had been')
    const other = kept()
    other.refuses.storage = 'both'
    const never = other.make()
    await never.load()
    const told = []
    for (let i = 0; i < 6; i += 1) told.push(await see(never, 'env-a', LOW))
    assert.deepEqual(told, [0, 0, 1, 0, 0, 0])
    // What could not be written is, as soon as it can be.
    other.refuses.storage = false
    await never.save()
    assert.deepEqual(other.files.storage, { disksTold: { 'env-a': ['main'] } })
  })

  test('that is not understood is none, and there is a most of hosts and of disks of each', async () => {
    for (const disksTold of [null, 7, [], { 'env-a': 'main' }, { 'env-a': [7, null] }, { '../x': ['main'] }]) {
      const alerts = kept({ disksTold }).make()
      await alerts.load()
      assert.equal(await see(alerts, 'env-a', LOW), 1, JSON.stringify(disksTold))
    }
    const { files, make } = kept()
    const alerts = make()
    await alerts.load()
    for (let i = 0; i < 300; i += 1) await see(alerts, `env-${i}`, LOW)
    for (let i = 0; i < 40; i += 1) await see(alerts, 'env-many', { ...LOW, name: `/disk-${i}`, isMain: false })
    const all = files.storage.disksTold as Record<string, string[]>
    assert.deepEqual([Object.keys(all).length, all['env-many']!.length, all['env-0'], all['env-299']], [192, 24, undefined, ['main']])
  })

  test('goes with a host that is taken out, and with one that is another from now on', async () => {
    const { files, make } = kept()
    const alerts = make()
    await alerts.load()
    for (const id of ['ssh-1', 'ssh-2']) await see(alerts, id, LOW)
    await alerts.forget('ssh-1')
    alerts.move('ssh-2', 'env-a')
    await flush()
    assert.deepEqual(files.storage, { disksTold: { 'env-a': ['main'] } })
    assert.deepEqual([await see(alerts, 'env-a', LOW), await see(alerts, 'ssh-1', LOW)], [0, 1])
  })

  test('and does not come back with what is only read after that', async () => {
    const { files, refuses, make } = kept({ disksTold: { 'ssh-1': ['main'], 'env-a': ['main'] } })
    refuses.storage = 'reading'
    const alerts = make()
    await alerts.load()
    await alerts.forget('ssh-1')
    refuses.storage = false
    await alerts.save()
    assert.deepEqual(files.storage, { disksTold: { 'env-a': ['main'] } })
  })
})

describe('the limit an hour', () => {
  let now = 0
  /** Alerts of the memory and of the disks of one host, as the worker has them. */
  function both() {
    now = 0
    const logs: string[] = []
    const cap = new AlertCap(() => now, (line) => logs.push(line))
    const memory = new MemoryAlerts({ now: () => now, enabled: () => true, health: () => DEFAULT_HEALTH, memoryRules: () => DEFAULT_MEMORY_RULES, cap })
    const disks = alertsOver(undefined, (id) => cap.take(id, 'disk'))
    const read = (level: MemoryReading['level']): AlertNotice | null => memory.observe({ id: 'env-a', name: 'box', level, at: now, memory: null })
    const again = (): number => disks.see({ id: 'env-a', name: 'box', disks: [CLEAR] }).length + disks.see({ id: 'env-a', name: 'box', disks: [LOW] }).length
    const lost = () => memory.stopped({ id: 'env-a', name: 'box', how: 'unanswered', since: now, lastReadingAt: now, level: 'critical', summary: 'memory 97%' })
    return { memory, disks, read, again, lost, logs }
  }

  test('has room for two of the disks of a host, and one that does not fit comes later', async () => {
    const { disks, again, logs } = both()
    await disks.load()
    const at: number[] = []
    for (; now < 3 * HOUR; now += 5 * MIN) if (again()) at.push(now / MIN)
    assert.deepEqual(at, [0, 5, 60, 65, 120, 125])
    assert.match(logs[0]!, /^disk alert for env-a held back: 2 sent in the last hour$/)
  })

  test('never keeps one of memory that is critical from being shown, nor its reminders, nor that it stopped answering', async () => {
    const plays = async (withDisks: boolean): Promise<string[]> => {
      const { disks, again, read, lost } = both()
      await disks.load()
      const sent: string[] = []
      for (; now < 65 * MIN; now += MIN) {
        if (withDisks) again()
        const notice = read('critical')
        if (notice) sent.push(`${notice.kind} ${now / MIN}`)
        if (now === 55 * MIN && lost()) sent.push('lost 55')
      }
      return sent
    }
    const alone = await plays(false)
    assert.deepEqual(alone.slice(0, 6), ['critical 0', 'reminder 10', 'reminder 20', 'reminder 30', 'reminder 40', 'lost 55'])
    assert.deepEqual(await plays(true), alone)
  })

  test('and gives none to the disks once the memory has taken it all, until it has passed', async () => {
    const { disks, read, again, lost } = both()
    await disks.load()
    for (; now <= 40 * MIN; now += 10 * MIN) assert.ok(read('critical'))
    assert.ok(lost())
    assert.equal(again(), 0)
    now = 61 * MIN
    assert.equal(again(), 1)
  })
})

test('it is said in every language, with its figures', async () => {
  const before = language()
  try {
    for (const id of Object.keys(LOCALES)) {
      setLanguage(id)
      const alerts = alertsOver()
      await alerts.load()
      const bodies = alerts.see({ id: 'env-a', name: 'box', disks: [LOW, { ...LOW, name: '/home', isMain: false }] }).map(({ body }) => body)
      assert.equal(new Set(bodies).size, 2, id)
      for (const body of bodies) assert.ok(body.includes('1 GB') && body.includes('1.0 TB') && !/[{}]/.test(body), `${id}: ${body}`)
    }
  } finally {
    setLanguage(before)
  }
})
