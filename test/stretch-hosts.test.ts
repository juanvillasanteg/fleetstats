// A stretch of a graph (dashboard/src/model/stretch.ts) of hosts that are read as they really are: the whole worker with a
// panel open, this computer as one with Windows, a paired host and one over SSH. All three do the same, so what is said of
// a stretch has to be the same too, however often each is asked, and is compared with what they did. Everything is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { THRESHOLDS } from '../dashboard/dev/samples.ts'
import { isIn, type Span } from '../dashboard/src/charts/slots.ts'
import type { Machine } from '../dashboard/src/model/fleet.ts'
import { counted, readIn } from '../dashboard/src/model/history.ts'
import { hostOf, panelOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import { chosenOf } from '../dashboard/src/model/stretch.ts'
import { encodeBeacon } from '../src/beacon.ts'
import { GAP_MS } from '../src/history.ts'
import type { FleetSnapshot, LocalSample, MacSystem, Minutes } from '../src/model.ts'
import { startMonitor, type Monitor, type MonitorDeps } from '../src/monitor.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, FakeTime, flush, localSample, okResult } from './helpers.ts'

const [SEC, MIN] = [1_000, 60_000]
const START = Date.UTC(2027, 0, 12, 9)
/** The clock of the paired host is an hour ahead. */
const SKEW = 60 * MIN
const plain = (text: string): string => text.replaceAll('\u00a0', ' ')

/** What every host does: how busy it is, in %, another figure every ten seconds; and for each point, so many bytes a
 *  second that come in. */
const STEP = 10 * SEC
const BYTES = 10_000
const MOST = 70
const busyAt = (step: number): number => 10 + ((step * 37) % (MOST - 9))
/** All that it has come to since the start, in points of a second. */
function doneBy(at: number): number {
  const steps = Math.floor((at - START) / STEP)
  let all = 0
  for (let i = Math.min(0, steps); i < Math.max(0, steps); i += 1) all += (i < 0 ? -1 : 1) * busyAt(Math.abs(i)) * (STEP / SEC)
  return all + (busyAt(Math.abs(steps)) * (at - START - steps * STEP)) / SEC
}

const [HERE, PAIRED, SSH] = ['local', 'env-a', 'ssh-1'] as const
const IDS = [HERE, PAIRED, SSH]
type Id = (typeof IDS)[number]
type Said = { time: string; isPart: boolean; read: number; mean: number | null; total: number }

/** So many minutes with a panel open that wants a reading every `pace` ms, or null while none is. */
async function fleet({ minutes, pace, sleeps, away, wifi = Infinity }: {
  minutes: number
  pace: (at: number) => number | null
  /** This computer sleeps, and with it the worker. */
  sleeps?: Span
  /** Neither of the others is there. */
  away?: Span
  /** When this computer goes from its cable to its Wi-Fi. */
  wifi?: number
}) {
  const time = new FakeTime(START)
  /** When each reading there is of a host was taken. */
  const taken: Record<Id, number[]> = { [HERE]: [], [PAIRED]: [], [SSH]: [] }
  /** What there was since the one before, as the system of each says it. */
  const since = (id: Id, at: number): number => {
    const before = taken[id].at(-1) ?? at - 5 * SEC
    taken[id].push(at)
    return at > before ? ((doneBy(at) - doneBy(before)) * SEC) / (at - before) : busyAt(0)
  }
  const sampleOf = (id: Id, at: number, t: number, platform: string, system?: MacSystem | null): LocalSample => {
    const busy = since(id, at)
    const net = { iface: 'eth0', rxBytesPerSec: busy * BYTES, txBytesPerSec: 0 }
    return localSample({ t, hostname: id, platform, cpu: { total: busy, perCore: [busy, busy, busy, busy] }, system: system === undefined ? { net, disk: null, gpu: null, battery: null } : system })
  }
  const isAway = (): boolean => away !== undefined && isIn([away], time.now())

  // The paired host writes a line every 5 s, since long before.
  const lines: { at: number; ts: number; level: string; line: string }[] = []
  let written = START - 10 * MIN + 1_300
  const write = (): void => {
    for (; written <= time.now(); written += 5 * SEC) {
      if (away && isIn([away], written)) continue
      const line = encodeBeacon(sampleOf(PAIRED, written, written + SKEW, 'linux'), { run: 'run-a', seq: Math.round((written - START) / (5 * SEC)) + 1_000, intervalMs: 5 * SEC })!
      lines.push({ at: written, ts: written + SKEW + 2, level: 'info', line })
    }
  }
  const cli = new FakeCli(time, async (args) => {
    await new Promise<void>((done) => time.setTimeout(done, 200))
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: PAIRED, name: 'Build Box', runtimeId: 'rt-a' }] }))
    if (!args.includes('--environment')) return okResult(args[0] === 'diagnostics' ? diagnosticsFor({ collectedAt: time.now() }) : envelope({}))
    if (isAway()) return errorResult('runtime_unavailable', 'no')
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now() + SKEW, runtimeId: 'rt-a' }))
    if (args[1] === 'list') return okResult(envelope({ plugins: [{ pluginKey: 'example.fleetstats', status: 'running' }] }))
    write()
    return okResult(envelope({ pluginKey: 'example.fleetstats', lines: lines.slice(-200).map(({ ts, level, line }) => ({ ts, level, line })), cursor: 'x' }))
  })

  // This computer goes by the reader of Windows, which seldom looks for the adapter in use.
  const listed = { net: 0, nic: 0 }
  const adapter = (): string => (time.now() > wifi ? 'Wi-Fi' : 'Ethernet')
  let found = ''
  const request = async (command: string): Promise<unknown> => {
    if (command !== 'net' && command !== 'nic') return null
    listed[command] += 1
    if (command === 'net') found = adapter()
    // The cable is not there any more.
    if (found !== adapter()) return { k: '1 2 9' }
    const base = found === 'Ethernet' ? 5e12 : 9e12
    return { n: found, rx: Math.round(base + doneBy(time.now()) * BYTES), tx: 7, k: found === 'Ethernet' ? '2 4 18' : '1 2 9' }
  }
  const reader = new WindowsSystemReader({ platform: 'win32', env: {}, mono: time.now, statfs: () => null, host: { request } })
  let last: LocalSample | null = null
  let seq = 0
  let monitor: Monitor | null = null
  const deps: MonitorDeps = {
    now: time.now, wall: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
    sampler: { prepare: () => reader.refresh(), sample: () => (last = sampleOf(HERE, time.now(), time.now(), 'win32', reader.snapshot())), latest: () => last },
    ssh: {
      aliases: async () => ['box'],
      before: () => null,
      reader: () => ({
        read: async () => {
          await new Promise<void>((done) => time.setTimeout(done, 40))
          if (isAway()) throw new Error('it is not there')
          seq += 1
          return [{ line: encodeBeacon(sampleOf(SSH, time.now(), time.now(), 'linux'), { run: 'abcd12', seq, intervalMs: 5 * SEC })! }]
        },
        adapters: async () => [],
        close: () => undefined
      })
    },
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop: () => undefined }),
    localName: () => 'desk', runId: () => 'cafe01', platform: 'win32'
  }
  const host = mockHost({ storage: { sshHosts: { rev: 1, hosts: { [SSH]: { alias: 'box', only: true } } } }, settings: {} })
  const mounted = await mountWorker({ default: async (orca) => void (monitor = await startMonitor(orca, deps)), deactivate: async () => monitor?.stop() }, { host })
  const ask = (name: string, input?: unknown): Promise<unknown> => mounted.request(name as never, input as never)

  let beat = START
  for (const end = START + minutes * MIN; time.now() < end; ) {
    // One that sleeps does nothing meanwhile, and what was due is done as it wakes.
    if (sleeps && isIn([{ from: sleeps.from, to: sleeps.from + 50 }], time.now())) time.t = sleeps.to
    const intervalMs = pace(time.now())
    if (time.now() >= beat) {
      if (intervalMs !== null) await ask(beat === START ? 'fleet.snapshot' : 'fleet.heartbeat', { view: { id: null, intervalMs } })
      beat = time.now() + 5 * SEC
    }
    time.advance(50)
    await flush()
  }
  write()
  const now = time.now()
  const { machines } = (await ask('fleet.snapshot')) as FleetSnapshot
  const kept = new Map<string, Minutes | null>()
  for (const id of IDS) kept.set(id, ((await ask('fleet.minutes', { id, since: 0 })) as { minutes: Minutes | null }).minutes)
  await mounted.deactivate()

  /** For how long there are readings of a host in a stretch, and what it did meanwhile: by when they were taken. */
  const truth = (id: Id, { from, to }: Span): { read: number; bytes: number } => {
    const all = [...taken[id].filter((at) => at <= now), now]
    return all.reduce(({ read, bytes }, at, i) => {
      const before = all[i - 1] ?? at
      const [a, b] = [Math.max(before, from), Math.min(at, to)]
      return at - before > GAP_MS || b <= a ? { read, bytes } : { read: read + b - a, bytes: bytes + (doneBy(b) - doneBy(a)) * BYTES }
    }, { read: 0, bytes: 0 })
  }
  /** What the panel says of a stretch of a host, in the graphs of its processor and of its network. */
  const told = (id: Id, stretch: Span, period = 30) => {
    const machine: Machine = { ...machines.find((one) => one.id === id)!, ...(period > 30 && { past: { kept: kept.get(id) ?? null, awaited: false } }) }
    const page = hostOf(machine, { machines: [machine], now, period: period * MIN, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false }, null, processesOf(machine, null, 'machine'))
    const cpu = panelOf('cpu', page).blocks.flatMap((block) => (block.kind === 'load' ? [block.chart] : []))[0]!
    const net = panelOf('network', page).blocks.flatMap((block) => (block.kind === 'pair' ? [block.pair.halves[0]] : []))[0]!
    // What it comes to, as it is: its text would hide what is missing.
    return [cpu, { ...net, sum: String }].map((chart) => {
      const { time, isPart, been } = chosenOf(chart, stretch)!
      return { time: plain(time.text), isPart, read: readIn(counted(chart.series), stretch, chart.over), mean: been[0]!.mean, total: Number(been[0]!.total) }
    }) as [Said, Said]
  }
  return { now, taken, truth, told, listed }
}

const span = (from: number, to: number): Span => ({ from: START + from * MIN, to: START + to * MIN })

/** That what is told of these stretches is what each host did in them. A reading is of the stretch in which it was
 *  taken, with all the time since the one before: at each end there can be as much as that more or less. */
function isTrue(all: Awaited<ReturnType<typeof fleet>>, stretches: readonly Span[], every: (id: Id) => number, period?: number): void {
  for (const stretch of stretches) for (const id of IDS) {
    const { read, bytes } = all.truth(id, stretch)
    const long = stretch.to - stretch.from
    const [used, moved] = all.told(id, stretch, period)
    const what = `${id}, from ${(stretch.from - START) / MIN} to ${(stretch.to - START) / MIN}: ${JSON.stringify([used, moved])}, with ${read} ms read and ${bytes} bytes`
    for (const { time, isPart, read: said, mean } of [used, moved]) {
      assert.ok(Math.abs(said - read) <= SEC, what)
      assert.equal(isPart, read < long, what)
      if (!isPart) assert.equal(time, `${long / MIN} min`, what)
      assert.equal(mean === null, read < long / 2, what)
    }
    if (used.mean === null) continue
    const most = 2 * every(id) * (MOST / SEC)
    assert.ok(Math.abs(moved.total - bytes) <= most * BYTES, what)
    assert.ok(Math.abs(used.mean - bytes / BYTES / (read / SEC)) <= most / (read / SEC), what)
    assert.ok(Math.abs(moved.mean! / BYTES - used.mean) <= 0.5, what)
  }
}

describe('a stretch says what each host did in it, and for how much of it that is known', () => {
  // This computer sleeps from 8 to 12, when the paired one goes on and has it in its log; and the others are not there
  // from 16 to 20.
  const holes = { sleeps: span(8, 12), away: span(16, 20) }
  const stretches = [span(2, 6), span(7, 13), span(6, 15), span(13, 15), span(15, 21), span(22, 25), span(2, 25)]

  for (const pace of [500, 1_000, 2_000, 5_000, 10_000]) test(`with a reading wanted every ${pace / SEC} s`, async () => {
    const all = await fleet({ minutes: 26, pace: () => pace, ...holes })
    isTrue(all, stretches, (id) => (id === SSH ? pace : 5 * SEC))
    const partly = (id: Id): boolean[] => stretches.map((stretch) => all.told(id, stretch)[1].isPart)
    assert.deepEqual(partly(HERE), [false, true, true, false, false, false, true])
    assert.deepEqual(partly(PAIRED), [false, false, false, false, true, false, true])
    assert.deepEqual(partly(SSH), [false, true, true, false, true, false, true])
  })

  test('and with the panel closed for a while, or another pace chosen', async () => {
    const paces = [500, 10_000, null, 2_000, 100, null, 5_000]
    const all = await fleet({ minutes: 27, pace: (at) => paces[Math.floor((at - START) / (4 * MIN))]!, ...holes })
    isTrue(all, [span(1, 7), span(3, 7), span(13, 15), span(22, 25), span(1, 26)], (id) => (id === SSH ? 65 * SEC : 5 * SEC))
  })

  test('and once it is told by its minutes', async () => {
    const all = await fleet({ minutes: 50, pace: () => 2_000, ...holes })
    // What is left of a minute that was cut short is of all of it.
    isTrue(all, [span(2, 6), span(13, 15), span(23, 40), span(35, 48)], () => 30 * SEC, 60)
  })
})

test('one in which this computer goes from its cable to its Wi-Fi has no gap, and comes to hardly less and never to more', async () => {
  for (const pace of [500, 2_000, 10_000]) {
    const all = await fleet({ minutes: 15, pace: () => pace, wifi: START + 7 * MIN + 2_100 })
    const stretch = span(4, 12)
    const { bytes } = all.truth(HERE, stretch)
    const [, { isPart, time, total }] = all.told(HERE, stretch)
    assert.deepEqual([isPart, time], [false, '8 min'])
    const missing = (bytes - total) / BYTES / MOST
    assert.ok(missing >= 0 && missing <= 15, `${missing} s of what it can move at most are missing, every ${pace} ms`)
    assert.ok(all.listed.net <= 6, `it looked for its adapter ${all.listed.net} times`)
  }
})
