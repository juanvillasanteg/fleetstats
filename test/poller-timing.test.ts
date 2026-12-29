// The poller as the worker runs it: production concurrency limits, a tick every second, a panel
// heartbeat every 5 s, and CLI calls that take time (350 ms, or 15 s for a machine that hangs
// until the timeout). The fake clock only moves when told to. Every value here is invented.
import { assert, describe, test } from 'orca/testing'
import { encodeBeacon } from '../src/beacon.ts'
import { estimateCloneBytes, PanelBridge } from '../src/bridge.ts'
import type { CommandResult, CommandRunner } from '../src/cli.ts'
import { coreMinutes } from '../src/core-history.ts'
import { toColumns } from '../src/history.ts'
import type { MachineView, MacMemory, MacSystem } from '../src/model.ts'
import { FleetPoller, LOCAL_ID, type PollerDeps } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import { barOf } from '../src/status-bar-shows.ts'
import { statusBarView } from '../src/status-bar.ts'
import { FOUND_OUT_MS, moreOf } from '../dashboard/src/model/add.ts'
import { seriesOf } from '../dashboard/src/model/fleet.ts'
import { summaryOf } from '../dashboard/src/model/history.ts'
import { diagnosticsFor, envelope, errorResult, FakeTime, flush, gaps, localSample, machineOf, macMemory, okResult, timeoutResult } from './helpers.ts'

/** Remote clocks run an hour ahead of ours, so anything judged on the wrong clock shows up. */
const SKEW = 3_600_000
const START = 1_800_000_000_000
const KEY = 'example-owner.fleetstats'

type Env = { id: string; name: string; runtimeId: string }
/** A custom answer, or the usual one (no `result`) after `ms`; null for the usual one at 350 ms. */
type Answer = { result?: CommandResult; ms: number } | null

function simulate(options: {
  fastIntervalMs?: number
  envs: Env[]
  respond?: (args: string[]) => Answer
  settings?: Record<string, unknown>
  /** This computer's platform; Linux when not given. */
  localPlatform?: string
  /** Nothing is read while no panel is open. */
  idle?: true
  onMemoryReading?: PollerDeps['onMemoryReading']
  onMemoryLost?: PollerDeps['onMemoryLost']
}) {
  const time = new FakeTime(START)
  const plugins = new Map<string, unknown[]>()
  const logs = new Map<string, () => string>()
  const calls: { args: string[]; at: number }[] = []
  const fallback = (args: string[]): CommandResult => {
    const machine = machineOf(args)
    if (args[0] === 'environment') return okResult(envelope({ environments: options.envs }, { runtimeId: 'rt-local' }))
    if (args[0] === 'host') return okResult(envelope({ hosts: [{ kind: 'local', id: 'local', machineName: 'Desk' }] }))
    if (args[0] === 'diagnostics') {
      return okResult(
        machine === 'local'
          ? diagnosticsFor({ collectedAt: time.now(), runtimeId: 'rt-local' })
          : diagnosticsFor({ collectedAt: time.now() + SKEW, runtimeId: `rt-${machine}`, memoryPercent: 40 })
      )
    }
    if (args[0] === 'plugin' && args[1] === 'list') return okResult(envelope({ plugins: plugins.get(machine) ?? [] }))
    if (args[0] === 'plugin' && args[1] === 'logs') {
      const answer = logs.get(machine)
      return okResult(answer ? answer() : envelope({ pluginKey: args[2], lines: [], cursor: 'x:0' }))
    }
    return okResult(envelope(null))
  }
  const run: CommandRunner = (args) =>
    new Promise((resolve) => {
      const list = [...args]
      calls.push({ args: list, at: time.now() })
      const custom = options.respond?.(list) ?? null
      const ms = custom?.ms ?? 350
      time.setTimeout(() => resolve({ ...(custom?.result ?? fallback(list)), durationMs: ms }), ms)
    })
  const platform = options.localPlatform ?? 'linux'
  let sample = localSample({ t: time.now(), platform })
  // Production limits: no maxConcurrent, maxProbes or timeout passed.
  const poller = new FleetPoller(
    { run, now: time.now, localSample: () => sample, localName: () => 'desk', pluginIds: ['fleetstats', 'fleet-monitor'], log: () => {}, idleWhenSlow: () => options.idle === true, onMemoryReading: options.onMemoryReading, onMemoryLost: options.onMemoryLost },
    { ...readSettings(options.settings ?? {}), fastIntervalMs: options.fastIntervalMs ?? 5_000 }
  )
  time.setInterval(() => poller.tick(), 1_000)
  time.setInterval(() => {
    sample = localSample({ t: time.now(), platform })
    poller.onLocalSample()
  }, 5_000)
  let panelOpen = false
  time.setInterval(() => {
    if (panelOpen) poller.heartbeat()
  }, 5_000)
  const advance = async (ms: number) => {
    for (let done = 0; done < ms; done += 50) {
      time.advance(50)
      await flush()
    }
  }
  return {
    time,
    plugins,
    logs,
    calls,
    poller,
    openPanel() {
      panelOpen = true
      poller.heartbeat()
    },
    closePanel() {
      panelOpen = false
    },
    /** Moves the clock in 50 ms steps, letting promise chains run in between. */
    advance,
    /** Each machine's tier at the end of every second for `seconds`, or what `note` says of it. */
    async watch(ids: string[], seconds: number, note = (machine: ReturnType<typeof poller.entries>[number]): string => machine.state.tier) {
      const seen = new Map<string, string[]>(ids.map((id) => [id, []]))
      for (let s = 0; s < seconds; s += 1) {
        await advance(1_000)
        for (const id of ids) {
          const machine = poller.entries().find((e) => e.state.id === id)
          seen.get(id)!.push(machine ? note(machine) : 'gone')
        }
      }
      return seen
    },
    machine: (id: string) => poller.entries().find((e) => e.state.id === id)!,
    times: (predicate: (args: string[]) => boolean, from = 0) => calls.filter((c) => c.at >= from && predicate(c.args)).map((c) => c.at)
  }
}

/** A remote that has written a beacon every 5 s since `since` (on its clock, an hour ahead), with
 *  a real sequence, and keeps Orca's 200-line log ring. */
function beaconRing(time: FakeTime, platform = 'linux', since = START - 20 * 60_000, run = 'run-a', system: MacSystem | null = null, stopped = Infinity) {
  return () => {
    const total = Math.floor((Math.min(time.now(), stopped) - since) / 5_000)
    const lines = []
    for (let q = Math.max(1, total - 199); q <= total; q += 1) {
      const t = since + q * 5_000 + SKEW
      const line = encodeBeacon(localSample({ t, platform, cpu: { total: 30, perCore: [30, 30, 30, 30] }, system }), { run, seq: q, intervalMs: 5_000 })
      lines.push({ ts: t + 2, level: 'info', line })
    }
    return envelope({ pluginKey: KEY, lines, cursor: 'c:1' })
  }
}

/** A remote's plugin log: a beacon every 5 s (local time) from `since` until `stoppedAt()`
 *  (its worker stopped), but for when the machine is `asleep`, each stamped with the remote's clock when it was written (`clock`), in
 *  the order written, in Orca's 200-line ring. */
function beaconWriter(
  time: FakeTime,
  options: { clock?: (local: number) => number; stoppedAt?: () => number; since?: number; cpu?: number | ((local: number) => number); asleep?: (local: number) => boolean } = {}
) {
  const since = options.since ?? START - 20 * 60_000
  const clock = options.clock ?? ((local: number) => local + SKEW)
  return () => {
    const end = Math.min(time.now(), options.stoppedAt?.() ?? Number.POSITIVE_INFINITY)
    const total = Math.floor((end - since) / 5_000)
    const lines = []
    for (let q = Math.max(1, total - 199); q <= total; q += 1) {
      const local = since + q * 5_000
      if (options.asleep?.(local)) continue
      const t = clock(local)
      const cpu = typeof options.cpu === 'function' ? options.cpu(local) : (options.cpu ?? 30)
      const line = encodeBeacon(localSample({ t, platform: 'linux', cpu: { total: cpu, perCore: [cpu, cpu, cpu, cpu] } }), { run: 'run-a', seq: q, intervalMs: 5_000 })
      lines.push({ ts: t + 2, level: 'info', line })
    }
    return envelope({ pluginKey: KEY, lines, cursor: 'c:1' })
  }
}

const tally = (tiers: string[]) => {
  const out: Record<string, number> = {}
  for (const tier of tiers) out[tier] = (out[tier] ?? 0) + 1
  return out
}

const isLogs = (machine: string) => (args: string[]) => args[0] === 'plugin' && args[1] === 'logs' && machineOf(args) === machine
const isDiag = (machine: string) => (args: string[]) => args[0] === 'diagnostics' && machineOf(args) === machine
const isList = (machine: string) => (args: string[]) => args[0] === 'plugin' && args[1] === 'list' && machineOf(args) === machine
const running = [{ pluginKey: KEY, status: 'running', isDev: false }]
/** The key of another copy of the plugin, which comes before that one. */
const STOPPED = 'another-owner.fleetstats'

describe('machines that hang', () => {
  test('two machines that time out do not slow the others (production limits)', async () => {
    const sim = simulate({
      envs: [
        { id: 'env-ok', name: 'Healthy', runtimeId: 'rt-ok' },
        { id: 'env-hang1', name: 'Asleep 1', runtimeId: 'rt-h1' },
        { id: 'env-hang2', name: 'Asleep 2', runtimeId: 'rt-h2' }
      ],
      respond: (args) => (machineOf(args).startsWith('env-hang') ? { result: timeoutResult(), ms: 15_000 } : null)
    })
    sim.plugins.set('env-ok', running)
    sim.logs.set('env-ok', beaconRing(sim.time))
    sim.openPanel()
    await sim.advance(20_000)
    const from = sim.time.now()
    await sim.advance(160_000)
    assert.equal(sim.machine('env-ok').state.tier, 'full')
    const beaconGaps = gaps(sim.times(isLogs('env-ok'), from))
    assert.ok(Math.max(...beaconGaps) <= 6_000, `healthy beacon reads every 5 s, not ${Math.max(...beaconGaps)} ms`)
    const localGaps = gaps(sim.times(isDiag('local'), from))
    assert.ok(Math.max(...localGaps) <= 16_000, `this computer's diagnostics every 15 s, not ${Math.max(...localGaps)} ms`)
    const points = sim.machine('env-ok').history.all().filter((p) => p.t > sim.time.now() - 160_000).length
    assert.ok(points >= 31, `${points} history points in 160 s at 5 s`)
    assert.equal(sim.machine('env-hang1').state.status, 'offline')
  })
})

describe('a beacon that stops arriving', () => {
  for (const [label, answer, minPoints] of [
    ['answers an error', { result: errorResult('runtime_error', 'boom'), ms: 350 }, 10],
    // Each hung read holds the machine for 15 s; failed reads back off, so diagnostics fit between.
    ['hangs until the timeout', { result: timeoutResult(), ms: 15_000 }, 5]
  ] as const) {
    test(`goes stale on time while the log ${label}, and diagnostics take over`, async () => {
      let failing = false
      const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], respond: (args) => (failing && isLogs('env-a')(args) ? answer : null) })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconRing(sim.time))
      sim.openPanel()
      await sim.advance(60_000)
      assert.equal(sim.machine('env-a').state.tier, 'full')
      failing = true
      await sim.advance(25_000)
      const m = sim.machine('env-a').state
      assert.equal(m.tier, 'basic', 'demoted within 25 s')
      assert.equal(m.beacon.state, 'stale')
      assert.equal(m.cpu.source, 'load')
      const before = sim.machine('env-a').history.size
      await sim.advance(60_000)
      const added = sim.machine('env-a').history.size - before
      assert.ok(added >= minPoints, `diagnostics make history points again (${added} in 60 s)`)
      if (minPoints >= 10) assert.ok(Math.max(...gaps(sim.times(isDiag('env-a'), sim.time.now() - 50_000))) <= 6_000, 'at the basic cadence')
    })
  }

  test('leaves no hole in what was measured once its log is read again, though there were estimates meanwhile', async () => {
    for (const fastIntervalMs of [2_000, 5_000]) {
      let failing = false
      const sim = simulate({ fastIntervalMs, envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], respond: (args) => (failing && isLogs('env-a')(args) ? { result: errorResult('runtime_error', 'boom'), ms: 350 } : null) })
      sim.plugins.set('env-a', running)
      // A megabyte a second.
      sim.logs.set('env-a', beaconRing(sim.time, 'linux', undefined, undefined, { net: { iface: 'eth0', rxBytesPerSec: 1e6, txBytesPerSec: 1e3 }, disk: null, gpu: null, battery: null }))
      sim.openPanel()
      await sim.advance(60_000)
      failing = true
      await sim.advance(8 * 60_000)
      const rev = sim.poller.historyRevision()
      const estimates = sim.machine('env-a').history.all().filter(({ cpuEst }) => cpuEst)
      assert.ok(estimates.length > 60, `${estimates.length} estimates`)
      failing = false
      await sim.advance(60_000)
      assert.equal(sim.machine('env-a').state.cpu.source, 'beacon')
      const all = sim.machine('env-a').history.all()
      const widest = Math.max(...gaps(all.filter(({ cpuEst }) => !cpuEst).map(({ t }) => t)))
      assert.ok(widest <= 10_000, `read every ${fastIntervalMs} ms, there is a hole of ${widest} ms`)
      assert.ok(gaps(all.map(({ t }) => t)).every((gap) => gap > 0), 'in order, and no two at the same moment')
      const kept = new Map(all.map((point) => [point.t, point]))
      assert.ok(estimates.every(({ t, mem }) => kept.get(t)?.mem === mem), 'and the memory that was read with them stays')
      assert.ok(sim.poller.historyRevision() > rev, 'and who had it before is to ask for it again')
      // Nor does an estimate beside a reading take any of its time.
      const machine = { ...sim.machine('env-a').state, history: toColumns(all) } as MachineView
      const [first, last] = [all.find(({ rx }) => typeof rx === 'number')!.t, all.at(-1)!.t]
      const short = summaryOf(seriesOf(machine, 'down')!, last - first, last)!
      const long = summaryOf(seriesOf({ ...machine, past: { kept: sim.machine('env-a').history.minutes(sim.time.now()), awaited: false } }, 'down')!, last - first, last)!
      for (const { sum } of [short, long]) assert.ok(Math.abs(sum / 1e6 - (last - first) / 1_000) < 10, `${Math.round(sum / 1e6)} MB in ${(last - first) / 1_000} s`)
    }
  })
})

describe('history', () => {
  test('after a brief outage, a Mac keeps every point it had; the back-fill only fills the gap', async () => {
    let offline = false
    const sim = simulate({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args) => (offline && machineOf(args) === 'env-a' ? { result: timeoutResult(), ms: 3_000 } : null)
    })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time, 'darwin'))
    sim.openPanel()
    await sim.advance(25 * 60_000)
    assert.equal(sim.machine('env-a').state.tier, 'full')
    const before = sim.machine('env-a').history.all().filter((p) => p.mem !== null && p.t > sim.time.now() - 25 * 60_000)
    assert.ok(before.length > 250, `${before.length} points with memory`)
    offline = true
    await sim.advance(25_000)
    assert.equal(sim.machine('env-a').state.status, 'offline')
    offline = false
    await sim.advance(90_000)
    assert.equal(sim.machine('env-a').state.tier, 'full')
    const after = new Map(sim.machine('env-a').history.all().map((p) => [p.t, p]))
    const cutoff = sim.time.now() - 30 * 60_000
    const lost = before.filter((p) => p.t > cutoff && after.get(p.t)?.mem !== p.mem)
    assert.equal(lost.length, 0, `${lost.length} points lost their memory reading`)
  })

  test('a first promotion back-fills around the readings already taken: none is replaced', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    sim.logs.set('env-a', beaconRing(sim.time, 'darwin'))
    sim.openPanel()
    // The plugin is not listed there yet: three minutes on the basic tier, from diagnostics.
    await sim.advance(180_000)
    assert.equal(sim.machine('env-a').state.tier, 'basic')
    const basic = sim.machine('env-a').history.all()
    assert.ok(basic.length >= 30 && basic.every((p) => p.mem !== null), 'diagnostics points carry memory')
    sim.plugins.set('env-a', running)
    await sim.advance(40_000)
    assert.equal(sim.machine('env-a').state.tier, 'full')
    const after = new Map(sim.machine('env-a').history.all().map((p) => [p.t, p]))
    const replaced = basic.filter((p) => after.get(p.t)?.mem !== p.mem || after.get(p.t)?.cpu !== p.cpu)
    assert.equal(replaced.length, 0, `${replaced.length} readings replaced by the back-fill`)
    assert.ok(after.size > basic.length + 100, 'the 16 minutes before were filled in')
  })

  test('a beacon written while a slow read was out still becomes a point', async () => {
    let reads = 0
    const sim = simulate({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      // Every third log read is slow, so two beacons can land between reads.
      respond: (args) => (isLogs('env-a')(args) && ++reads % 3 === 0 ? { result: okResult(beaconRing(sim.time)()), ms: 6_000 } : null)
    })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time))
    sim.openPanel()
    await sim.advance(60_000)
    const from = sim.time.now()
    await sim.advance(300_000)
    const points = sim.machine('env-a').history.all().filter((p) => p.t > from).length
    assert.ok(points >= 300_000 / 5_000 - 2, `${points} points for ${300_000 / 5_000} beacons`)
  })

  test('every beacon becomes a history point, and basic machines are read every 5 s', async () => {
    const sim = simulate({ envs: [{ id: 'env-full', name: 'F', runtimeId: 'rt-f' }, { id: 'env-basic', name: 'B', runtimeId: 'rt-b' }] })
    sim.plugins.set('env-full', running)
    sim.logs.set('env-full', beaconRing(sim.time))
    sim.openPanel()
    await sim.advance(60_000)
    const from = sim.time.now()
    await sim.advance(300_000)
    const written = 300_000 / 5_000
    const points = sim.machine('env-full').history.all().filter((p) => p.t > from).length
    assert.ok(points >= written - 1, `${points} history points for ${written} beacons`)
    const reads = sim.times(isDiag('env-basic'), from).length
    assert.ok(reads >= 59 && reads <= 61, `${reads} diagnostics reads of a basic machine in 5 minutes`)
  })
})

describe('the minutes of a machine', () => {
  const MIN = 60_000
  /** The load of each minute is its number, so that one out of its place is seen. */
  const cpu = (local: number): number => Math.ceil(local / MIN) % 100
  const isAny = (args: string[]): boolean => machineOf(args) === 'env-a'
  /** What each minute says, by the time it began, and that each is there once, in order, and is its own. */
  function minutesOf(sim: ReturnType<typeof simulate>): Map<number, number | null> {
    const { t, mean } = sim.poller.minutesOf('env-a')!
    assert.ok(gaps(t).every((gap) => gap === MIN), 'none twice, missing or out of its place')
    t.forEach((at, i) => assert.ok(mean.cpu![i] === null || Math.abs(mean.cpu![i]! - cpu(at)) <= 0.5, `${mean.cpu![i]} at ${cpu(at)}`))
    return new Map(t.map((at, i) => [at - MIN / 2, mean.cpu![i]!]))
  }
  const holes = (minutes: Map<number, number | null>): number => [...minutes.values()].filter((value) => value === null).length

  test('that has just been found go as far back as its log, and no further', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { since: START - 5 * 60 * MIN, cpu }))
    assert.equal(sim.poller.minutesOf('env-a'), null)
    sim.openPanel()
    await sim.advance(MIN + 10_000)
    const minutes = minutesOf(sim)
    // Orca keeps 200 lines of a log, which are all beacons here: 16 minutes and 40 seconds. And one more has passed.
    assert.equal(minutes.size, 18)
    assert.equal(holes(minutes), 0)
    assert.equal(sim.poller.minutesOf('gone'), null)
  })

  for (const [name, by] of [['back', -60 * MIN], ['forward', 60 * MIN], ['right by some seconds', 40_000]] as const) {
    test(`are each in its place when the clock of the machine is set ${name}`, async () => {
      let stepAt = Number.POSITIVE_INFINITY
      const clock = (local: number): number => local + SKEW + (local >= stepAt ? by : 0)
      const sim: ReturnType<typeof simulate> = simulate({
        envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
        respond: (args) => (isDiag('env-a')(args) ? { result: okResult(diagnosticsFor({ collectedAt: clock(sim.time.now()), runtimeId: 'rt-env-a', load1: 0.001 })), ms: 350 } : null)
      })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconWriter(sim.time, { clock, cpu }))
      sim.openPanel()
      await sim.advance(10 * MIN)
      stepAt = sim.time.now() + 2_500
      await sim.advance(36 * MIN + 10_000)
      const { t, mean, ce } = sim.poller.minutesOf('env-a')!
      assert.ok(gaps(t).every((gap) => gap === MIN), 'none twice, missing or out of its place')
      // For some seconds what is known is an estimate from its load, or a beacon with the old clock.
      const wrong = t.filter((at, i) => ce?.[i] !== 1 && Math.abs((mean.cpu![i] ?? -100) - cpu(at)) > 0.5)
      assert.ok(wrong.length <= 1, `${wrong.length} minutes are not what they were`)
      assert.equal(t.length, 46 + 17, 'those that have passed, and those that were in its log')
    })
  }

  test('have a hole for as long as it was asleep, and none for a while in which it was only not asked', async () => {
    const sleeps = { from: START + 5 * MIN, to: START + 17 * MIN }
    const unasked = { from: START + 25 * MIN, to: START + 31 * MIN }
    const during = ({ from, to }: { from: number; to: number }, at: number): boolean => at > from && at <= to
    const sim: ReturnType<typeof simulate> = simulate({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args) => (isAny(args) && (during(sleeps, sim.time.now()) || during(unasked, sim.time.now())) ? { result: timeoutResult(), ms: 3_000 } : null)
    })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { cpu, asleep: (local) => during(sleeps, local) }))
    sim.openPanel()
    await sim.advance(60 * MIN)
    const minutes = minutesOf(sim)
    for (const [at, value] of minutes) assert.equal(value === null, at >= sleeps.from && at < sleeps.to, `${(at - START) / MIN}`)
  })

  test('have it too when it is read every few minutes and slept for less, as its log says', async () => {
    const sleeps = { from: START + 21 * MIN, to: START + 26 * MIN }
    const asleep = (local: number): boolean => local > sleeps.from && local <= sleeps.to
    const sim: ReturnType<typeof simulate> = simulate({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      settings: { slowIntervalSeconds: 300 },
      respond: (args) => (isAny(args) && asleep(sim.time.now()) ? { result: timeoutResult(), ms: 3_000 } : null)
    })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { cpu, asleep }))
    await sim.advance(45 * MIN)
    for (const [at, value] of minutesOf(sim)) assert.equal(value === null, asleep(at + MIN), `${(at - START) / MIN}`)
  })

  test('have it for all that its log does not reach back to, when it is read more seldom than that', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }], settings: { slowIntervalSeconds: 3_600 } })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { cpu }))
    await sim.advance(255 * MIN)
    const { t, mean, ce } = sim.poller.minutesOf('env-a')!
    const cores = coreMinutes(sim.poller.coreMinutesOf('env-a')!)
    // As it is found there is only an estimate from its load.
    const known = t.flatMap((at, i) => (mean.cpu![i] !== null && ce?.[i] !== 1 ? [at] : []))
    assert.ok(known.length >= 5 * 16 && t.length - known.length > 150, `${known.length} of ${t.length}`)
    // Each one that is there says its own load, and not that of the first one after a silence.
    for (const at of known) assert.ok(Math.abs(mean.cpu![t.indexOf(at)]! - cpu(at)) <= 0.5, `${mean.cpu![t.indexOf(at)]} at ${cpu(at)}`)
    assert.deepEqual(t.filter((at, i) => ce?.[i] !== 1 && cores.has(at - MIN / 2)), known, 'and so do its cores')
  })

  test('have it for as long as nobody was reading, however seldom a person has hosts read: this computer asleep, or nothing in the background', async () => {
    const ssh = new Map([['env-a', { read: async () => [{ line: encodeBeacon(localSample({ t: time.now(), platform: 'linux' }), { run: 'r', seq: (seq += 1), intervalMs: 5_000 })! }], close: () => {} }]])
    const time = new FakeTime(START)
    let seq = 0
    const run: CommandRunner = async (args) => okResult(envelope(args[0] === 'environment' ? { environments: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] } : null))
    const poller = new FleetPoller({ ssh, run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'desk', pluginIds: ['fleetstats'], idleWhenSlow: () => true }, readSettings({ slowIntervalSeconds: 300 }))
    const pass = async (minutes: number, awake = true, watched = awake): Promise<void> => {
      for (let s = 0; s < minutes * 60; s += 5) {
        time.advance(5_000)
        if (watched) poller.heartbeat()
        if (awake) {
          poller.onLocalSample()
          poller.tick()
        }
        await flush()
      }
    }
    await pass(5)
    await pass(6, true, false)
    await pass(6, false)
    await pass(5)
    const none = (id: string): number[] => {
      const { t, mean } = poller.minutesOf(id)!
      return t.flatMap((at, i) => (mean.cpu![i] === null ? [Math.floor((at - START) / MIN)] : []))
    }
    assert.deepEqual([none(LOCAL_ID), none('env-a')], [[11, 12, 13, 14, 15, 16], [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]])
  })

  test('are there from before the half hour too, if its log has them: a host that has slept', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    // All but the last minute of what is in its log was two hours before.
    const clock = (local: number): number => local + SKEW - (local <= START - MIN ? 120 * MIN : 0)
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { clock, cpu: 30 }))
    sim.openPanel()
    await sim.advance(2 * MIN + 10_000)
    const { t, mean } = sim.poller.minutesOf('env-a')!
    const cores = coreMinutes(sim.poller.coreMinutesOf('env-a')!)
    const wanted = [...Array.from({ length: 16 }, (_, i) => i - 137), -1, 0, 1]
    assert.deepEqual(t.flatMap((at, i) => (mean.cpu![i] === 30 ? [(at - START) / MIN - 0.5] : [])), wanted)
    assert.deepEqual(t.flatMap((at) => (cores.get(at - MIN / 2)?.mean[0] === 30 ? [(at - START) / MIN - 0.5] : [])), wanted)
    assert.deepEqual([sim.machine('env-a').history.all()[0]!.t >= START - MIN, mean.cpu!.filter((load) => load !== null).length], [true, wanted.length])
  })

  test('of a machine that is read once a minute, with no panel open, have no holes either', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconWriter(sim.time, { cpu }))
    await sim.advance(45 * MIN)
    assert.equal(holes(minutesOf(sim)), 0)
    assert.ok(sim.times(isLogs('env-a')).length < 50)
  })
})

test('what a panel is sent is the same after hours as after half an hour, and it is asked for the minutes apart', async () => {
  const sim = simulate({ envs: [] })
  const bridge = new PanelBridge({ source: sim.poller, post: () => {}, now: sim.time.now, cli: () => ({ path: null, source: null, error: null }), setTimeout: () => null, clearTimeout: () => {} })
  const sizes = (): number[] => {
    sim.poller.heartbeat()
    return [bridge.snapshot(), bridge.flush()].map(estimateCloneBytes)
  }
  const pass = (ms: number): void => {
    for (let done = 0; done < ms; done += 5_000) sim.time.advance(5_000)
  }
  pass(31 * 60_000)
  await flush()
  const before = sizes()
  pass(6 * 60 * 60_000)
  await flush()
  sizes().forEach((size, i) => assert.ok(Math.abs(size - before[i]!) < 200, `${before} and then ${size}`))
  assert.equal(sim.poller.minutesOf(LOCAL_ID)!.t.length, 360)
  assert.equal(sim.poller.minutesOf(LOCAL_ID, sim.time.now() - 60 * 60_000)!.t.length, 60)
})

describe('remote plugin lists', () => {
  test('a plugin list that keeps failing is read less and less often', async () => {
    const sim = simulate({
      envs: [{ id: 'env-old', name: 'Old', runtimeId: 'rt-o' }],
      respond: (args) => (isList('env-old')(args) ? { result: errorResult('unknown_method', 'no plugins here'), ms: 350 } : null)
    })
    sim.openPanel()
    await sim.advance(5 * 60_000)
    const reads = sim.times(isList('env-old')).length
    assert.ok(reads <= 8, `${reads} plugin list reads in 5 minutes`)
    assert.equal(sim.machine('env-old').state.status, 'online')
  })

  test('with several copies, a stale one gives way to one that is beaconing', async () => {
    // The development copy has its beacon off: its log holds only beacons from ten minutes ago.
    const frozen = beaconRing(new FakeTime(START - 10 * 60_000), 'linux', START - 30 * 60_000, 'run-old')
    const sim = simulate({
      envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
      respond: (args) => (isLogs('env-a')(args) && args[2] === 'local.fleetstats' ? { result: okResult(frozen()), ms: 350 } : null)
    })
    sim.plugins.set('env-a', [
      { pluginKey: 'local.fleetstats', status: 'running', isDev: true },
      { pluginKey: KEY, status: 'running', isDev: false }
    ])
    sim.logs.set('env-a', beaconRing(sim.time))
    sim.openPanel()
    await sim.advance(60_000)
    const m = sim.machine('env-a').state
    assert.equal(m.tier, 'full')
    assert.equal(m.beacon.pluginKey, KEY)
    assert.deepEqual(sim.calls.filter((c) => isLogs('env-a')(c.args)).slice(0, 4).map((c) => c.args[2]), ['local.fleetstats', 'local.fleetstats', 'local.fleetstats', KEY])
  })

  test('a malformed plugin key never reaches the CLI', async () => {
    const sim = simulate({ envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] })
    sim.plugins.set('env-a', [{ pluginKey: '--approve=x.fleetstats', status: 'running', isDev: false }])
    sim.openPanel()
    await sim.advance(30_000)
    assert.equal(sim.times(isLogs('env-a')).length, 0)
    assert.equal(sim.machine('env-a').state.beacon.remotePlugin, 'absent')
  })
})

describe('that there is more to see of a machine', () => {
  const env = { id: 'env-a', name: 'A', runtimeId: 'rt-a' }
  const others = Array.from({ length: 9 }, (_, i) => ({ id: `env-${i}`, name: `Box ${i}`, runtimeId: `rt-${i}` }))
  /** What is known of its plugin at the end of every second for `seconds`, once that is said. */
  const saidFor = async (sim: ReturnType<typeof simulate>, seconds: number): Promise<string[]> =>
    (await sim.watch(['env-a'], seconds, ({ state, history }) => moreOf({ ...state, history: toColumns(history.all()) }, sim.time.now())?.plugin ?? '')).get('env-a')!.map((one) => (one === 'gone' ? '' : one))
  /** What is said in turn, and from which second. */
  const turns = (all: string[]): [string, number][] => all.flatMap((one, i) => (one === (all[i - 1] ?? '') ? [] : [[one, i + 1] as [string, number]]))
  /** The timers of this desktop stop while it sleeps, and then all that it knows is old. */
  const sleep = (sim: ReturnType<typeof simulate>): number => (sim.time.t += 20 * 60_000)

  test('is never said of one with the plugin: not at the start, nor when a read of its log fails, nor after this desktop has slept or nobody was looking', async () => {
    let fails = 0
    const respond = (args: string[]): Answer => {
      if (!isLogs('env-a')(args) || !fails) return { ms: 1_500 }
      fails -= 1
      return { result: timeoutResult(), ms: 15_000 }
    }
    const sim = simulate({ envs: [...others, env], respond, idle: true })
    for (const { id } of [env, ...others]) sim.plugins.set(id, running)
    for (const { id } of [env, ...others]) sim.logs.set(id, beaconRing(sim.time))
    sim.openPanel()
    const start = await saidFor(sim, 120)
    fails = 1
    const failed = await saidFor(sim, 120)
    sleep(sim)
    fails = 1
    const slept = await saidFor(sim, 120)
    sim.closePanel()
    await sim.advance(5 * 60_000)
    assert.equal(sim.machine('env-a').state.tier, 'basic', 'nothing is read')
    sim.openPanel()
    fails = 1
    const opened = await saidFor(sim, 120)
    assert.deepEqual([fails, sim.machine('env-a').state.tier], [0, 'full'])
    assert.deepEqual([start, failed, slept, opened].map(turns), [[], [], [], []])
  })

  test('is said at once of one whose Orca says that it is not there or that it has no plugins, and of any other after a minute, and from then on', async () => {
    const service = 'Plugin service is not available on this runtime'
    const cases: [plugin: string, plugins: unknown[], list?: CommandResult][] = [
      ['absent', []],
      ['unsupported', [], errorResult('runtime_error', service)],
      ['installed', [{ pluginKey: KEY, status: 'disabled', isDev: false }]],
      ['running', running],
      ['unknown', [], errorResult('unknown_method', 'Unknown method: plugins.list')],
      ['unknown', [], timeoutResult()]
    ]
    for (const [plugin, plugins, list] of cases) {
      const sim = simulate({ envs: [env], respond: (args) => (list && isList('env-a')(args) ? { result: list, ms: 350 } : null) })
      sim.plugins.set('env-a', plugins)
      sim.openPanel()
      const [[what, since] = ['', 0], ...rest] = turns(await saidFor(sim, 180))
      assert.deepEqual([what, rest], [plugin, []])
      const isKnown = plugin === 'absent' || plugin === 'unsupported'
      assert.ok(isKnown ? since <= 2 : since >= 60 && since <= 62, `${plugin}: ${since}`)
      // One that has no plugins has said so, and is a host as any other: it is only asked again now and then.
      if (plugin === 'unsupported') assert.deepEqual([sim.times(isList('env-a')).length, gaps(sim.times(isDiag('env-a'), START + 60_000)).every((gap) => gap < 6_000)], [1, true])
    }
  })

  test('is said that it is not there, with what installs it, of one with only Fleet Monitor: at once if that does not run, and after a minute if its readings may be on their way', async () => {
    const other = 'example-owner.fleet-monitor'
    for (const status of ['disabled', 'idle', 'running']) {
      const sim = simulate({ envs: [env] })
      sim.plugins.set('env-a', [{ pluginKey: other, status, isDev: false }])
      sim.openPanel()
      const [[what, since] = ['', 0], ...rest] = turns(await saidFor(sim, 180))
      assert.deepEqual([what, rest], ['absent', []], status)
      assert.ok(status === 'disabled' ? since <= 2 : since >= 60 && since <= 62, `${status}: ${since}`)
      assert.equal(sim.times((args) => args[1] === 'logs' && args[2] === other).length > 0, status !== 'disabled', `${status}: its log`)
    }
    const well = simulate({ envs: [...others, env], respond: () => ({ ms: 1_500 }) })
    well.plugins.set('env-a', [{ pluginKey: other, status: 'running', isDev: false }])
    well.logs.set('env-a', beaconRing(well.time))
    well.openPanel()
    assert.deepEqual(turns(await saidFor(well, 120)), [])
    sleep(well)
    assert.deepEqual([turns(await saidFor(well, 120)), well.machine('env-a').state.tier], [[], 'full'])
  })

  test('is not said of one with the plugin when a panel is opened after reads of its log that failed in the background, and is at once of one known to be without it', async () => {
    let fails = 0
    const sim = simulate({
      envs: [...others, env],
      respond: (args) => {
        if (!isLogs('env-a')(args) || !fails) return { ms: 1_500 }
        fails -= 1
        return { result: errorResult('runtime_error', 'boom'), ms: 1_500 }
      }
    })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time))
    // Without a panel it is read once a minute.
    await sim.advance(3 * 60_000)
    fails = 2
    while (fails) await sim.advance(1_000)
    await sim.advance(50_000)
    const { tier, basicSince } = sim.machine('env-a').state
    assert.ok(tier === 'basic' && sim.time.now() - basicSince! > FOUND_OUT_MS, `${tier}, ${sim.time.now() - basicSince!} ms`)
    sim.openPanel()
    const known = sim.machine('env-0').state
    assert.equal(moreOf({ ...known, history: toColumns([]) }, sim.time.now())?.plugin, 'absent', 'in the first that the panel is given')
    assert.deepEqual([turns(await saidFor(sim, 120)), sim.machine('env-a').state.tier], [[], 'full'])
  })

  /** One without the plugin, once that is said. Its list answers as `list` says from when that is set. */
  const without = async (more: { idle?: true } = {}) => {
    const its: { list: Answer; isAway: boolean } = { list: null, isAway: false }
    const sim = simulate({
      envs: [env],
      respond: (args) => (its.isAway && machineOf(args) === 'env-a' ? { result: errorResult('unreachable', 'It does not answer'), ms: 350 } : isList('env-a')(args) ? its.list : null),
      ...more
    })
    sim.openPanel()
    assert.equal((await saidFor(sim, 90)).at(-1), 'absent')
    return { sim, its }
  }

  for (const [when, lose] of [
    ['it has been away', async ({ sim, its }) => {
      its.isAway = true
      assert.deepEqual([(await saidFor(sim, 60)).at(-1), sim.machine('env-a').state.online], ['', false])
      its.isAway = false
    }],
    ['this desktop has slept', async ({ sim }) => void sleep(sim)],
    ['nobody was looking and nothing was read', async ({ sim }) => {
      sim.closePanel()
      await sim.advance(5 * 60_000)
      sim.openPanel()
    }]
  ] as [string, (one: Awaited<ReturnType<typeof without>>) => Promise<void>][]) {
    test(`is not said from what was known before: when ${when}, it is once its Orca says so again, or after a minute`, async () => {
      const again = await without({ idle: true })
      again.its.list = { ms: 8_000 }
      await lose(again)
      const back = again.sim.time.now()
      const [[what, since] = ['', 0], ...rest] = turns(await saidFor(again.sim, 90))
      assert.deepEqual([what, rest], ['absent', []])
      const tookMs = back + since * 1_000 - again.sim.times(isList('env-a'), back)[0]!
      assert.ok(tookMs >= 8_000 && tookMs <= 9_000, `as soon as it answers: ${tookMs} ms`)

      const silent = await without({ idle: true })
      silent.its.list = { result: timeoutResult(), ms: 15_000 }
      await lose(silent)
      const all = turns(await saidFor(silent.sim, 120))
      assert.deepEqual(all.map(([what]) => what), ['unknown'])
      assert.ok(all[0]![1] >= 60, `${all[0]![1]} s`)
    })
  }

  test('is not said from an answer that was on its way while this desktop slept', async () => {
    const { sim, its } = await without()
    its.list = { result: okResult(envelope({ plugins: [] })), ms: 8_000 }
    const asked = sim.times(isList('env-a')).length
    while (sim.times(isList('env-a')).length === asked) await sim.advance(50)
    its.list = null
    // Before that answer is here it goes to sleep, and the plugin is installed meanwhile.
    const wokeAt = sleep(sim)
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time))
    assert.deepEqual(turns(await saidFor(sim, 90)), [])
    assert.ok(sim.times(isList('env-a'), wokeAt).length > 0)
    assert.equal(sim.machine('env-a').state.tier, 'full')
  })

  test('is said no more once the plugin is installed there, while its first readings are on their way', async () => {
    const { sim } = await without()
    const since = sim.time.now()
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time, 'linux', since + 25_000))
    const [first, ...rest] = turns(['absent', ...(await saidFor(sim, 120))]).slice(1)
    assert.deepEqual([first?.[0], rest, sim.machine('env-a').state.tier], ['', [], 'full'])
  })
})

describe('a full-tier machine read less often than its beacon is written', () => {
  const env = { id: 'env-a', name: 'A', runtimeId: 'rt-a' }

  test('with no panel open (slow interval, 60 s) it stays full between reads', async () => {
    const sim = simulate({ envs: [env] })
    sim.plugins.set('env-a', running)
    sim.logs.set('env-a', beaconRing(sim.time))
    await sim.advance(3 * 60_000)
    const from = sim.time.now()
    const tiers = (await sim.watch(['env-a'], 5 * 60)).get('env-a')!
    assert.deepEqual(tally(tiers), { full: 300 })
    const reads = gaps(sim.times(isLogs('env-a'), from))
    assert.ok(reads.length >= 4 && Math.min(...reads) >= 55_000, `its log is read once a minute (${reads.join(', ')} ms)`)
    assert.equal(sim.machine('env-a').state.cpu.source, 'beacon', 'judged on its measured CPU, not memory alone')
  })

  for (const fast of [15, 60]) {
    test(`with a panel open that is read every ${fast} s it stays full`, async () => {
      const sim = simulate({ envs: [env], fastIntervalMs: fast * 1_000 })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconRing(sim.time))
      sim.openPanel()
      await sim.advance(3 * 60_000)
      const from = sim.time.now()
      const tiers = (await sim.watch(['env-a'], 5 * 60)).get('env-a')!
      assert.deepEqual(tally(tiers), { full: 300 })
      const reads = gaps(sim.times(isLogs('env-a'), from))
      assert.ok(Math.min(...reads) >= fast * 1_000 - 1_000, `read every ${fast} s (${reads.join(', ')} ms)`)
    })
  }

  test('a round of reads longer than 15 s (many machines, slow answers) keeps every one full from its first reading', async () => {
    const envs = Array.from({ length: 12 }, (_, i) => ({ id: `env-${i}`, name: `Box ${i}`, runtimeId: `rt-${i}` }))
    const sim = simulate({ envs, respond: (args) => (machineOf(args).startsWith('env-') ? { ms: 2_500 } : null) })
    for (const e of envs) {
      sim.plugins.set(e.id, running)
      sim.logs.set(e.id, beaconRing(sim.time))
    }
    sim.openPanel()
    const seen = await sim.watch(envs.map((e) => e.id), 4 * 60)
    for (const [id, tiers] of seen) {
      const first = tiers.indexOf('full')
      assert.ok(first !== -1 && first < 90, `${id} reaches the full tier (after ${first} s)`)
      assert.deepEqual(tally(tiers.slice(first)), { full: tiers.length - first }, `${id} stays full from then on`)
    }
    const reads = gaps(sim.times(isLogs('env-0'), START + 90_000))
    assert.ok(Math.max(...reads) > 15_000, `the round takes longer than 15 s (gaps up to ${Math.max(...reads)} ms)`)
  })

  for (const [label, answer] of [
    ['answers an error', { result: errorResult('runtime_error', 'boom'), ms: 350 }],
    ['hangs until the timeout', { result: timeoutResult(), ms: 15_000 }]
  ] as const) {
    test(`a log that ${label} is still demoted within 20 s with the panel open`, async () => {
      let failing = false
      const sim = simulate({ envs: [env], respond: (args) => (failing && isLogs('env-a')(args) ? answer : null) })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconRing(sim.time))
      sim.openPanel()
      await sim.advance(60_000)
      assert.equal(sim.machine('env-a').state.tier, 'full')
      failing = true // the last good read starts before this moment
      const tiers = (await sim.watch(['env-a'], 30)).get('env-a')!
      const demotedAfter = tiers.indexOf('basic') + 1
      assert.ok(demotedAfter > 0 && demotedAfter <= 21, `demoted ${demotedAfter} s after the log stopped answering`)
      assert.deepEqual(tally(tiers.slice(demotedAfter)), { basic: tiers.length - demotedAfter })
    })
  }

  test('a beacon that stops moving is demoted within about 20 s with the panel open, and by the next read without one', async () => {
    for (const panel of [true, false]) {
      let stoppedAt = Number.POSITIVE_INFINITY
      const sim = simulate({ envs: [env] })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconWriter(sim.time, { stoppedAt: () => stoppedAt }))
      if (panel) sim.openPanel()
      await sim.advance(3 * 60_000)
      assert.equal(sim.machine('env-a').state.tier, 'full')
      // Its worker stops; the log still answers, with the last beacon it wrote.
      stoppedAt = sim.time.now()
      const tiers = (await sim.watch(['env-a'], 90)).get('env-a')!
      const demotedAfter = tiers.indexOf('basic') + 1
      // Without a panel: the next read, 60 s on, which may wait behind that machine's
      // diagnostics and plugin list (one call per machine at a time).
      const limit = panel ? 21 : 65
      assert.ok(demotedAfter > 0 && demotedAfter <= limit, `${panel ? 'panel open' : 'no panel'}: demoted ${demotedAfter} s after the last beacon`)
      assert.deepEqual(tally(tiers.slice(demotedAfter)), { basic: tiers.length - demotedAfter })
    }
  })
})

/** A host that writes when it is told to, by a clock of its own, and what it takes to see each line of it: asked
 *  what a panel that shows it at `rate` has it asked, on the beat of the worker (VIEW_TICK_MS). */
function awaiting(options: {
  rate?: number | null
  /** When it writes each line, ms from the start; null for none. */
  writes?: (k: number) => number | null
  clock?: (local: number) => number
  /** What each line says of who writes it. */
  run?: (k: number) => string
  interval?: number
  mac?: (local: number) => MacMemory
  answers?: (local: number) => Answer
  /** Nothing is read while no panel is open. */
  idle?: true
  /** There is another copy of the plugin before this one, which stopped an hour ago. */
  copy?: true
}) {
  const { rate = 2_000, writes = (k) => k * 5_000 + 1_300, clock = (local) => local + SKEW, run = () => 'run-a', interval = 5_000, mac, answers = () => null } = options
  const seen = new Map<number, number>()
  const lines: { at: number; ts: number; line: string }[] = []
  const seqs = new Map<string, number>()
  for (let k = -60; k < 800; k += 1) {
    const at = writes(k)
    if (at === null) continue
    const seq = (seqs.get(run(k)) ?? 0) + 1
    seqs.set(run(k), seq)
    const t = clock(START + at)
    const line = encodeBeacon(localSample({ t, platform: mac ? 'darwin' : 'linux', cpu: { total: 30, perCore: [30, 30] }, ...(mac && { macMemory: mac(at) }) }), { run: run(k), seq, intervalMs: interval })!
    lines.push({ at, ts: t + 2, line })
  }
  let nothing = 0
  const alerts: { at: number; level: string | null }[] = []
  const lost: number[] = []
  const sim: ReturnType<typeof simulate> = simulate({
    envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
    idle: options.idle,
    respond: (args) => {
      const at = sim.time.now() - START
      if (machineOf(args) !== 'env-a') return null
      const custom = answers(at)
      if (custom) return custom
      if (isDiag('env-a')(args)) return { result: okResult(diagnosticsFor({ collectedAt: clock(sim.time.now()), runtimeId: 'rt-env-a' })), ms: 200 }
      if (!isLogs('env-a')(args)) return null
      if (args[2] === STOPPED) return { result: okResult(beaconRing(sim.time, 'linux', START - 5 * 3_600_000, 'run-old', null, START - 3_600_000)()), ms: 200 }
      const written = lines.filter((line) => line.at <= at).slice(-200)
      const fresh = written.filter((line) => !seen.has(line.at))
      if (fresh.length === 0) nothing += 1
      for (const line of fresh) seen.set(line.at, at + 200)
      return { result: okResult(envelope({ pluginKey: KEY, lines: written.map(({ ts, line }) => ({ ts, level: 'info', line })), cursor: 'c:1' })), ms: 200 }
    },
    onMemoryReading: ({ id, level }) => void (id === 'env-a' && alerts.push({ at: sim.time.now() - START, level })),
    onMemoryLost: () => void lost.push(sim.time.now() - START)
  })
  sim.plugins.set('env-a', options.copy ? [{ ...running[0]!, pluginKey: STOPPED }, ...running] : running)
  const look = (): void => {
    if (rate === null) return
    sim.openPanel()
    sim.poller.setView({ id: null, intervalMs: rate })
  }
  look()
  if (rate !== null) sim.time.setInterval(() => sim.poller.tick(), 50)
  /** How many times it is asked from one moment to another, for nothing and in all; and how long its lines take. */
  const during = async (from: number, to: number) => {
    await sim.advance(from - (sim.time.now() - START))
    const before = nothing
    const asked = sim.times(isLogs('env-a')).length
    await sim.advance(to - from)
    const late = lines.filter(({ at }) => at >= from && at < to - 3_000).map(({ at }) => (seen.get(at) ?? Infinity) - at)
    return { asked: sim.times(isLogs('env-a')).length - asked, nothing: nothing - before, late: Math.max(...late), mean: late.reduce((a, b) => a + b, 0) / late.length }
  }
  return { ...sim, lines, alerts, lost, during, look }
}

describe('a paired host is asked when its next line should be there', () => {
  const MIN = 60_000

  test('whatever the pace of the panel, once for each line and hardly any more, and no line takes over a second', async () => {
    for (const rate of [100, 5_000]) {
      const host = awaiting({ rate })
      const { asked, nothing, late, mean } = await host.during(MIN, 11 * MIN)
      assert.ok(asked <= 126 && nothing <= 6, `every ${rate} ms: asked ${asked} times in 10 minutes for 120 lines, ${nothing} for nothing`)
      assert.ok(late <= 1_000 && mean <= 700, `every ${rate} ms: a line takes ${mean} ms, and ${late} at worst`)
    }
  })

  test('and at a slower pace, or with no panel open, as often as that', async () => {
    assert.equal((await awaiting({ rate: 10_000 }).during(MIN, 11 * MIN)).asked, 60)
    assert.equal((await awaiting({ rate: null }).during(MIN, 11 * MIN)).asked, 10)
  })

  test('wherever in the interval it writes, with lines that are not quite even, and with a clock that is slow or fast', async () => {
    const cases: [string, Parameters<typeof awaiting>[0], number][] = [0, 1_100, 2_600, 4_900].map((from) => [`${from} ms after`, { writes: (k: number) => k * 5_000 + from }, 1_000])
    cases.push(['uneven', { writes: (k) => k * 5_000 + ((k * 7_919) % 400) }, 1_500], ['a timer that is late each time', { writes: (k) => k * 5_020 }, 1_000])
    // By half a second in ten minutes, which is far more than any goes.
    for (const way of [1, -1]) cases.push([`a clock out by ${way}`, { clock: (local) => local + SKEW + (way * (local - START)) / 1_200 }, 1_500])
    for (const [name, options, most] of cases) {
      const { asked, late } = await awaiting(options).during(MIN, 11 * MIN)
      assert.ok(asked <= 132, `${name}: asked ${asked} times in 10 minutes`)
      assert.ok(late <= most, `${name}: a line takes ${late} ms`)
    }
  })

  test('one that writes at another pace is asked at that of the panel', async () => {
    for (const every of [3_000, 8_000]) {
      const { asked, late } = await awaiting({ writes: (k) => k * every + 700, interval: every }).during(MIN, 6 * MIN)
      assert.equal(asked, 150, `every ${every} ms`)
      assert.ok(late <= 2_600, `every ${every} ms: ${late} ms`)
    }
  })

  test('a line that is there before it was thought to be has the next ones asked for sooner, and not little by little', async () => {
    // Its clock goes on by less than can be told from a line that is uneven, and then all are asked for too late.
    const host = awaiting({ clock: (local) => local + SKEW + (local - START >= 2 * MIN ? 950 : 0) })
    const { mean } = await host.during(2 * MIN + 10_000, 2 * MIN + 40_000)
    assert.ok(mean >= 1_100, `${mean} ms`)
    // A person asks again just after it writes one: that is asked for after its diagnostics and its plugins.
    await host.advance(3 * MIN + 1_400 - (2 * MIN + 40_000))
    host.poller.retry('env-a')
    const after = await host.during(3 * MIN + 15_000, 4 * MIN)
    assert.ok(after.late <= 400, `a line takes ${after.late} ms`)
  })

  test('one that always has a new line is let be for half an interval after each', async () => {
    // Its clock runs away: it says that 5 s have gone by when it has been a third of one.
    const host = awaiting({ writes: (k) => k * 300, clock: (local) => START + SKEW + (local - START) * (5_000 / 300) })
    const { asked } = await host.during(MIN, 3 * MIN)
    assert.ok(asked <= 105, `asked ${asked} times in two minutes`)
  })

  test('a clock that is set, back or on, by an hour or by less than a second, leaves nothing unasked', async () => {
    for (const by of [-3_600_000, 3_600_000, -700, 700, -20_000]) {
      const host = awaiting({ clock: (local) => local + SKEW + (local - START >= 2 * MIN ? by : 0) })
      const { asked, late } = await host.during(2 * MIN, 3 * MIN)
      assert.ok(late <= 2_600, `by ${by} ms: a line takes ${late} ms`)
      assert.ok(asked <= 30, `by ${by} ms: asked ${asked} times in the minute`)
      const later = await host.during(4 * MIN, 6 * MIN)
      assert.ok(later.asked <= 27 && later.late <= 1_000, `by ${by} ms: ${JSON.stringify(later)} afterwards`)
    }
  })

  describe('and what was known of when it writes is of no use once it was not awaited', () => {
    /** Its clock is set between two lines that nobody sees, or that are not seen by themselves: from 2 minutes to 6. */
    const cases: [string, Parameters<typeof awaiting>[0], (host: ReturnType<typeof awaiting>) => void][] = [
      ['no panel is open', {}, (host) => host.closePanel()],
      ['nothing is read with no panel open', { idle: true }, (host) => host.closePanel()],
      ['another host is shown alone', {}, (host) => host.poller.setView({ id: LOCAL_ID, intervalMs: 2_000 })],
      ['it is wanted every 10 s', {}, (host) => host.poller.setView({ id: null, intervalMs: 10_000 })],
      ['its answers hang', { answers: (at) => (at > 2 * MIN && at < 6 * MIN ? { result: timeoutResult(), ms: 15_000 } : null) }, () => {}],
      ['it refuses', { answers: (at) => (at > 2 * MIN && at < 6 * MIN ? { result: errorResult('runtime_unavailable', 'no'), ms: 200 } : null) }, () => {}],
      ['it is short of memory', { mac: (at) => macMemory({ pressure: at > 2 * MIN && at < 6 * MIN ? 'critical' : 'normal' }) }, () => {}]
    ]
    for (const [name, options, away] of cases) for (const by of [3_000, 60_000, -3_000]) {
      test(`${name}, and its clock is set by ${by / 1_000} s meanwhile`, async () => {
        const host = awaiting({ ...options, clock: (local) => local + SKEW + (local - START >= 3.5 * MIN ? by : 0) })
        await host.during(MIN, 2 * MIN)
        away(host)
        // Just before a line, so that the first question says little of when they are written.
        await host.advance(4 * MIN)
        host.look()
        host.poller.retry('env-a')
        const first = await host.during(6 * MIN + 5_000, 7 * MIN)
        assert.ok(first.late <= 2_600 && first.mean <= 1_200, `a line takes ${first.mean} ms at first, and ${first.late} at worst`)
        const { asked, late, mean } = await host.during(7 * MIN, 9 * MIN)
        assert.ok(late <= 1_000 && mean <= 700, `then ${mean} ms, and ${late} at worst`)
        assert.ok(asked <= 27, `asked ${asked} times in two minutes`)
      })
    }

    test('nor of another copy of the plugin', async () => {
      const host = awaiting({ copy: true })
      const { asked, late, mean } = await host.during(2 * MIN, 4 * MIN)
      assert.equal(host.machine('env-a').state.tier, 'full')
      assert.ok(late <= 1_000 && mean <= 700, `a line takes ${mean} ms, and ${late} at worst`)
      assert.ok(asked <= 27, `asked ${asked} times in two minutes`)
    })
  })

  test('one that stops writing is asked as often as ever, is not taken for live any longer, and its next line is seen as soon', async () => {
    // Its worker stops, and starts again at another moment and as another run; or the same goes on.
    for (const run of [(k: number) => (k < 24 ? 'run-a' : 'run-b'), () => 'run-a']) {
      const host = awaiting({ run, writes: (k) => (k < 24 ? k * 5_000 : k * 5_000 + 40_000 + 3_100) })
      await host.during(MIN, 2 * MIN)
      const { asked } = await host.during(2 * MIN + 5_000, 2 * MIN + 38_000)
      assert.ok(asked >= 15 && asked <= 18, `asked ${asked} times in 33 s with nothing new`)
      assert.equal(host.machine('env-a').state.tier, 'basic')
      const { late } = await host.during(2 * MIN + 40_000, 3 * MIN + 40_000)
      assert.ok(late <= 2_600, `a line takes ${late} ms`)
      assert.equal(host.machine('env-a').state.tier, 'full')
    }
  })

  test('a host that goes is not live 17 s after its last line, whether its answers hang or it refuses', async () => {
    for (const answer of [{ result: timeoutResult(), ms: 15_000 }, { result: errorResult('runtime_unavailable', 'no'), ms: 200 }]) {
      for (const goes of [120_100, 121_600, 123_200, 124_700]) {
        const host = awaiting({ writes: (k) => (k * 5_000 < goes ? k * 5_000 : null), answers: (at) => (at >= goes ? answer : null) })
        await host.advance(goes)
        const tiers = (await host.watch(['env-a'], 25)).get('env-a')!
        const after = goes + 1_000 * (tiers.indexOf('basic') + 1) - 120_000
        assert.ok(tiers.includes('basic') && after <= 18_500, `goes ${goes - 120_000} ms after its last line: not live ${after} ms after it`)
      }
    }
  })

  test('every line is in its history once, and what it says of its memory is told once, in order', async () => {
    const host = awaiting({ mac: (at) => macMemory({ pressure: at > 5 * MIN && at < 7 * MIN ? 'critical' : 'normal' }) })
    await host.during(MIN, 10 * MIN)
    const points = host.machine('env-a').history.all().map(({ t }) => t - START)
    const written = host.lines.filter(({ at }) => at > MIN && at < 10 * MIN - 1_000)
    assert.deepEqual(written.map(({ at }) => points.filter((t) => Math.abs(t - at) < 1_000).length), written.map(() => 1))
    const levels = host.alerts.filter(({ at }) => at > MIN)
    assert.equal(levels.length, 108)
    assert.equal(levels.filter(({ level }) => level === 'critical').length, 24)
    const first = levels.find(({ level }) => level === 'critical')!.at - 5 * MIN - 1_300
    assert.ok(first <= 1_000, `the first of them ${first} ms after it was written`)
  })

  test('one that is short of memory is asked as often as ever, and it is told as soon that it has gone', async () => {
    const host = awaiting({ mac: () => macMemory({ pressure: 'critical' }), writes: (k) => (k < 36 ? k * 5_000 : null), answers: (at) => (at >= 3 * MIN ? { result: errorResult('runtime_unavailable', 'no'), ms: 200 } : null) })
    assert.equal((await host.during(MIN, 2 * MIN)).asked, 30)
    await host.advance(2 * MIN)
    assert.equal(host.lost.length, 1)
    assert.ok(host.lost[0]! - 175_000 <= 18_000, `told ${host.lost[0]! - 175_000} ms after its last line`)
  })

  test('a person who asks again, or opens the panel, does not wait for the next line', async () => {
    const host = awaiting({})
    await host.during(MIN, 2 * MIN + 2_500)
    const asked = (): number => host.times(isLogs('env-a')).length
    const before = asked()
    host.poller.retry('env-a')
    // Its diagnostics and its plugins go first, one call at a time.
    await host.advance(700)
    assert.equal(asked() - before, 1)
    await host.advance(500)
    host.poller.setView({ id: LOCAL_ID, intervalMs: 2_000 })
    const alone = asked()
    host.poller.setView({ id: 'env-a', intervalMs: 2_000 })
    await host.advance(700)
    assert.equal(asked() - alone, 1)
    // While another is shown alone nobody looks at it, and then when it writes is looked for anew.
    host.poller.setView({ id: LOCAL_ID, intervalMs: 2_000 })
    await host.advance(3 * MIN)
    host.poller.setView({ id: null, intervalMs: 2_000 })
    const back = await host.during(host.time.now() - START, host.time.now() - START + MIN)
    assert.ok(back.asked <= 15 && back.late <= 2_000, JSON.stringify(back))
    // What was asked in between does not have it asked more afterwards, nor its lines seen later.
    const later = await host.during(7 * MIN, 9 * MIN)
    assert.ok(later.asked <= 27 && later.late <= 1_000, JSON.stringify(later))
  })
})

describe('machines that stop answering together', () => {
  const full = (id: string) => ({ id, name: id, runtimeId: `rt-${id}` })

  test('cost the others one timeout at most, and a full-tier machine stays full', async () => {
    let dropped = false
    const lost = new Set(['env-x', 'env-y'])
    const sim = simulate({
      envs: [full('env-h'), full('env-x'), full('env-y')],
      respond: (args) => (dropped && lost.has(machineOf(args)) ? { result: timeoutResult(), ms: 15_000 } : null)
    })
    for (const id of ['env-h', 'env-x', 'env-y']) {
      sim.plugins.set(id, running)
      sim.logs.set(id, beaconRing(sim.time))
    }
    sim.openPanel()
    await sim.advance(60_000)
    assert.equal(sim.machine('env-x').state.tier, 'full')
    dropped = true // a VPN drops: both stop answering at once
    const from = sim.time.now()
    const tiers = (await sim.watch(['env-h'], 120)).get('env-h')!
    assert.deepEqual(tally(tiers), { full: 120 }, 'the machine that still answers stays full')
    const healthy = gaps(sim.times(isLogs('env-h'), from - 5_000))
    assert.ok(Math.max(...healthy) <= 16_000, `its log waits one timeout at most (${Math.max(...healthy)} ms)`)
    const later = gaps(sim.times(isLogs('env-h'), from + 20_000))
    assert.ok(Math.max(...later) <= 6_000, `then it is read every 5 s again (${Math.max(...later)} ms)`)
    const local = gaps(sim.times(isDiag('local'), from - 15_000))
    assert.ok(Math.max(...local) <= 31_000, `this computer's diagnostics wait one timeout at most (${Math.max(...local)} ms)`)
    assert.equal(sim.machine('env-x').state.status, 'offline')
  })

  test('a log read that hangs while diagnostics work is retried in the probe lane, not the shared one', async () => {
    const hung = new Set(['env-l1', 'env-l2'])
    const sim = simulate({
      envs: [full('env-h'), full('env-l1'), full('env-l2')],
      respond: (args) => (args[1] === 'logs' && hung.has(machineOf(args)) ? { result: timeoutResult(), ms: 15_000 } : null)
    })
    for (const id of ['env-h', 'env-l1', 'env-l2']) {
      sim.plugins.set(id, running)
      sim.logs.set(id, beaconRing(sim.time))
    }
    sim.openPanel()
    await sim.advance(20_000)
    const from = sim.time.now()
    const tiers = (await sim.watch(['env-h'], 4 * 60)).get('env-h')!
    assert.deepEqual(tally(tiers), { full: 240 })
    const healthy = gaps(sim.times(isLogs('env-h'), from))
    assert.ok(Math.max(...healthy) <= 6_000, `the healthy machine's log is read every 5 s (${Math.max(...healthy)} ms)`)
    assert.ok(sim.times(isLogs('env-l1'), from).length >= 3, 'the hung log is still retried')
    assert.equal(sim.machine('env-l1').state.status, 'online', 'its diagnostics still come')
  })
})

test("this computer's memory stays measured between slow reads, whatever the slow interval", async () => {
  // A Mac, whose own os.freemem() cannot be trusted: without Orca's diagnostics, memory is unknown.
  const sim = simulate({ envs: [], settings: { slowIntervalSeconds: 600 }, localPlatform: 'darwin' })
  await sim.advance(30_000)
  const misses: number[] = []
  for (let s = 0; s < 30 * 6; s += 1) {
    await sim.advance(10_000)
    const m = sim.machine(LOCAL_ID).state
    if (m.memory?.source !== 'orca' || m.health.memory === null) misses.push(s * 10)
  }
  assert.equal(misses.length, 0, `memory unknown at ${misses.slice(0, 5).join(', ')} s …`)
  const reads = gaps(sim.times(isDiag('local')))
  assert.ok(Math.min(...reads) >= 590_000, 'diagnostics are read every 10 minutes')
  const item = statusBarView(sim.poller.entries().map((e) => e.state), { bar: barOf({}), listed: true, now: sim.time.now() })
  assert.match(item.visible ? item.tooltip : '', /mem 40%/)
})

describe('a remote clock set back', () => {
  for (const panel of [true, false]) {
    test(`an hour does not demote it until its old beacons leave the log (${panel ? 'panel open' : 'no panel'})`, async () => {
      let stepAt = Number.POSITIVE_INFINITY
      const clock = (local: number) => local + SKEW - (local >= stepAt ? 3_600_000 : 0)
      const sim: ReturnType<typeof simulate> = simulate({
        envs: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }],
        respond: (args) =>
          isDiag('env-a')(args)
            ? { result: okResult(diagnosticsFor({ collectedAt: clock(sim.time.now()), runtimeId: 'rt-env-a', memoryPercent: 40 })), ms: 350 }
            : null
      })
      sim.plugins.set('env-a', running)
      sim.logs.set('env-a', beaconWriter(sim.time, { clock }))
      if (panel) sim.openPanel()
      await sim.advance(3 * 60_000)
      assert.equal(sim.machine('env-a').state.tier, 'full')
      stepAt = sim.time.now() + 2_500
      const tiers = (await sim.watch(['env-a'], 5 * 60)).get('env-a')!
      assert.ok((tally(tiers).basic ?? 0) <= 2, `basic for ${tally(tiers).basic} s of the 5 minutes after`)
      assert.equal(tiers[tiers.length - 1], 'full')
      const now = sim.time.now()
      assert.ok(sim.machine('env-a').history.all().every((p) => p.t <= now), 'no history point lands in the future')
    })
  }
})

test('this computer keeps its history on the poller clock', async () => {
  const sim = simulate({ envs: [] })
  sim.openPanel()
  await sim.advance(60_000)
  const local = sim.machine(LOCAL_ID)
  assert.ok(local.history.size >= 11)
  assert.ok(Math.abs(local.history.last()!.t - sim.time.now()) <= 5_000)
})
