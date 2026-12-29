// Saving energy: all that is on screen goes every 10 s, and nothing else changes for that. The worker as it is wired
// (src/monitor.ts), with this computer's own readers over invented files, and the panel's end of the line to it, with a
// clock that is moved by hand. The hosts are invented, and what they do is known at every moment.
import { assert, describe, test } from 'orca/testing'
import type { WorkerOrca } from '../src/monitor.ts'
import { BEACON_PREFIX, decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { MINUTE_MS } from '../src/history.ts'
import { LinuxSystemReader, PROC_DISKSTATS_PATH, SYS_BLOCK_PATH, SYS_POWER_SUPPLY_PATH } from '../src/linux-system.ts'
import type { FleetThresholds, FleetUpdate, LocalSample, MachineView, SshProblem } from '../src/model.ts'
import { startMonitor } from '../src/monitor.ts'
import { StayingSmi } from '../src/nvidia-smi.ts'
import { encodeProcessLine } from '../src/process-line.ts'
import type { ProcessTable } from '../src/processes.ts'
import { LocalSampler } from '../src/sampler.ts'
import { SshFailure } from '../src/ssh.ts'
import { createFleetBinding, type FleetOrca, type FleetReadyView } from '../dashboard/src/data/binding.ts'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { DEFAULTS } from '../dashboard/src/data/prefs.ts'
import { isOnBattery, isSaving, paceFor, SAVING_MS, type Saving } from '../dashboard/src/model/energy.ts'
import { seriesOf, type Fleet } from '../dashboard/src/model/fleet.ts'
import { divide, plainSpec } from '../dashboard/src/model/graph.ts'
import { summaryOf } from '../dashboard/src/model/history.ts'
import { asideOf } from '../dashboard/src/model/story.ts'
import type { ProcessAnswer } from '../dashboard/src/model/processes.ts'
import { dice, diagnosticsFor, envelope, errorResult, FakeCli, FakeTime, flush, gaps, localSample, machineOf, okResult, smiStarter, timeoutResult } from './helpers.ts'

const START = Date.UTC(2027, 0, 15, 8, 0, 3)
const KEY = 'example-owner.fleetstats'
/** The clocks of the other hosts are an hour ahead. */
const SKEW = 3_600_000
const GIB = 2 ** 30

/** How much every host has worked since the start, in % and ms: how busy they are goes up and down all the time. */
const worked = (at: number): number => 45 * (at - START) - 30 * 47_000 * Math.cos((at - START) / 47_000)
const busy = (from: number, to: number): number => (worked(to) - worked(from)) / (to - from)

/** What the disk of this computer has read since the start, in bytes: 1 MB a second, and 50 more in some of them. */
const readBy = (at: number): number => {
  let bytes = 0
  for (let second = 0; START + second * 1_000 < at; second += 1) bytes += (second % 7 === 3 || second % 11 === 5 ? 51e6 : 1e6) * Math.min(1, (at - START) / 1_000 - second)
  return bytes
}

/** One with the plugin, one without it, and one over SSH, with this computer. */
const PAIRED = [{ id: 'env-full', name: 'Full', runtimeId: 'rt-full' }, { id: 'env-other', name: 'Other', runtimeId: 'rt-other' }, { id: 'env-basic', name: 'Basic', runtimeId: 'rt-basic' }]
const OVER_SSH = 'env-ssh'

/** How this computer is powered, and how that is told: at once, late, or not at all. */
type Battery = { online: boolean; takesMs: number; fails: boolean; none: boolean }

async function world({ seed = 1, battery: how = {}, gpu = false, lists = false, isLate = false, reads = readBy }: { seed?: number; battery?: Partial<Battery>; gpu?: boolean; /** The paired hosts say their processes too, every 30 s. */ lists?: boolean; /** What is done every so often is up to 30 ms late each time, and the next is that long after it. */ isLate?: boolean; /** What the disk of this computer has read by then. */ reads?: typeof readBy } = {}) {
  const time = new FakeTime(START)
  const chance = dice(seed)
  const late = dice(9)
  const lateIntervals = {
    setInterval(fn: () => void, ms: number): unknown {
      const handle = { timer: null as unknown }
      const next = (): void => void (handle.timer = time.setTimeout(() => (next(), fn()), ms + late(30)))
      next()
      return handle
    },
    clearInterval: (handle: unknown): void => time.clearTimeout((handle as { timer: unknown } | null)?.timer)
  }
  const later = (ms: number): Promise<void> => new Promise((resolve) => time.setTimeout(resolve, ms))
  const battery: Battery = { online: true, takesMs: 0, fails: false, none: false, ...how }
  /** What was asked of each, and when. */
  const asked: Record<'battery' | 'gpu' | 'list' | 'sshList', number[]> = { battery: [], gpu: [], list: [], sshList: [] }
  /** Hosts that do not answer. */
  const lost = new Set<string>()
  /** What Orca knows: its hosts, unless it cannot say them just now, and which are without the plugin. */
  const known = { paired: [...PAIRED, { id: OVER_SSH, name: 'Over SSH', runtimeId: 'rt-ssh' }], fails: false, without: new Set(['env-basic']) }

  // As nvidia-smi says it, one that stays or one that is started for an answer.
  const SAYS = '17, 40, 61.25, 2100, 16376, Example GPU, 00000000:01:00.0\n'
  const program = smiStarter(time.now)
  const staying = new StayingSmi({
    mono: time.now,
    start: (file, args, env) => {
      const child = program.start(file, args, env)
      const { smi, every } = program.made.at(-1)!
      const says = (): void => {
        if (!smi.isAlive) return
        smi.says(SAYS)
        time.setTimeout(says, every)
      }
      time.setTimeout(says, 100)
      return child
    }
  })

  const files = (path: string): string | null => {
    if (path === PROC_DISKSTATS_PATH) return `   8       0 sda 1 0 ${Math.round(reads(time.now()) / 512)} 0 1 0 0 0 0 0 0\n`
    const name = path.slice(SYS_POWER_SUPPLY_PATH.length + 1)
    if (path === '/proc/sys/kernel/osrelease') return '6.6.0-microsoft-standard-WSL2\n'
    if (name === 'AC1/type') return 'Mains\n'
    if (name === 'AC1/online') return battery.online ? '1\n' : '0\n'
    if (name === 'BAT1/type') return 'Battery\n'
    if (name === 'BAT1/model_name') return 'Hyper-V Virtual Battery\n'
    if (name === 'BAT1/status') return battery.online ? 'Charging\n' : 'Discharging\n'
    return name === 'BAT1/capacity' ? '61\n' : null
  }
  const system = new LinuxSystemReader({
    readFile: async (path) => {
      if (path === `${SYS_POWER_SUPPLY_PATH}/AC1/type`) {
        asked.battery.push(time.now())
        if (battery.takesMs) await later(battery.takesMs)
      }
      return battery.fails && path.startsWith(SYS_POWER_SUPPLY_PATH) ? null : files(path)
    },
    readDir: async (path) => (path === SYS_BLOCK_PATH && gpu ? ['sda'] : path === SYS_POWER_SUPPLY_PATH ? (battery.none ? [] : ['AC1', 'BAT1']) : path === '/usr/lib/wsl/lib' && gpu ? ['nvidia-smi'] : null),
    exec: async () => {
      asked.gpu.push(time.now())
      return { error: null, stdout: SAYS }
    },
    staying,
    hostTemp: async () => null,
    mono: time.now,
    statfs: () => null,
    platform: 'linux'
  })
  const cpus = () => [1, 1].map(() => ({ model: 'Example', times: { user: worked(time.now()) / 100, nice: 0, sys: 0, idle: time.now() - START - worked(time.now()) / 100, irq: 0 } }))
  const sampler = new LocalSampler({ cpus, totalmem: () => 16 * GIB, freemem: () => 8 * GIB, loadavg: () => [1, 1, 1], uptime: () => 9_000, hostname: () => 'here', platform: () => 'linux', arch: () => 'x64', release: () => '6', now: time.now }, null, time.now, time, system)

  /** A reading of another host, of the time between those two moments. */
  const readingOf = (from: number, to: number): LocalSample => {
    const load = busy(from, to)
    return localSample({ t: to + SKEW, hostname: 'there', cpu: { total: load, perCore: [load, load] }, cores: 2 })
  }
  const table = (): ProcessTable => ({ takenAt: time.now(), total: 1, cpuWindowMs: 5_000, memAgeMs: null, energyWindowMs: null, rows: [{ pid: 1, ppid: 0, name: 'example', user: 'me', cpu: 10, mem: GIB, energy: null, start: 1 }] })
  /** The log of a host that writes a line every 5 s, at a moment of its own. */
  const logOf = (id: string): string => {
    const first = START - 40 * MINUTE_MS + (id === 'env-full' ? 1_700 : 3_300)
    const last = Math.floor((time.now() - first) / 5_000)
    const lines = Array.from({ length: Math.min(200, last) }, (_, i) => last - i).reverse().map((seq) => {
      const at = first + seq * 5_000
      return { ts: at + SKEW, level: 'info', line: encodeBeacon(readingOf(at - 5_000, at), { run: 'cafe02', seq, intervalMs: 5_000, processes: lists }) }
    })
    if (lists) {
      const seq = Math.floor(last / 6)
      const at = first + seq * 30_000
      lines.push({ ts: at + SKEW, level: 'info', line: encodeProcessLine({ ...table(), takenAt: at + SKEW }, { run: 'cafe02', seq, intervalMs: 30_000 }) })
    }
    return envelope({ pluginKey: KEY, lines, cursor: 'c:1' })
  }
  const answerTo = (args: string[]): string => {
    const id = machineOf(args)
    if (args[0] === 'environment') return envelope({ environments: known.paired }, { runtimeId: 'rt-here' })
    if (args[0] === 'diagnostics') return diagnosticsFor({ collectedAt: time.now() + (id === 'local' ? 0 : SKEW), runtimeId: id === 'local' ? 'rt-here' : id })
    if (args[1] === 'list') return envelope({ plugins: known.without.has(id) ? [] : [{ pluginKey: KEY, status: 'running', isDev: false }] })
    return args[1] === 'logs' ? logOf(id) : envelope(null)
  }

  const cli = new FakeCli(time, async (args) => {
    const isLost = lost.has(machineOf(args))
    const ms = isLost ? 15_000 : 250 + chance(900)
    await later(ms)
    if (known.fails && args[0] === 'environment') return errorResult('unavailable', 'not just now')
    return isLost ? timeoutResult() : okResult(answerTo(args), ms)
  })

  const handlers = new Map<string, (input: unknown) => unknown>()
  const listeners = new Set<(update: FleetUpdate) => void>()
  const logs: { line: string; at: number }[] = []
  // The person has chosen that one, a while ago.
  const kept = new Map<string, unknown>([['sshHosts', { rev: 1, hosts: { [OVER_SSH]: { alias: 'build' } } }]])
  const nothing = { dispose() {} }
  let settingsChanged = (): void => {}
  const settings: Record<string, unknown> = {}
  const orca = {
    settings: { get: async (key?: string) => (key ? (settings[key] ?? null) : settings), set: async (key: string, value: unknown) => void (settings[key] = value), onDidChange: (listener: () => void) => ((settingsChanged = listener), nothing) },
    storage: { get: async (key: string) => kept.get(key) ?? null, set: async (key: string, value: unknown) => void kept.set(key, value) },
    panels: { handle: (name: string, handler: (input: unknown) => unknown) => (handlers.set(name, handler), nothing), post: async (_event: string, update: FleetUpdate) => listeners.forEach((listener) => listener(structuredClone(update))) },
    host: { call: async () => ({}) },
    commands: { register: () => nothing },
    log: (line: string) => void logs.push({ line, at: time.now() })
  } as unknown as WorkerOrca

  let sshSeq = 0
  let sshAt = START - 5_000
  const monitor = await startMonitor(orca, {
    ...time, now: time.now, wall: time.now, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, setInterval: time.setInterval, clearInterval: time.clearInterval, ...(isLate && lateIntervals),
    sampler,
    resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }),
    createRunner: () => ({ run: cli.run, stop() {} }),
    localName: () => 'here',
    runId: () => 'cafe01',
    platform: 'linux',
    dispose: () => staying.stop(),
    processes: { supported: true, setPublishing() {}, stop() {}, localTable: async () => (asked.list.push(time.now()), table()), publishTable: async () => (asked.list.push(time.now()), table()) },
    ssh: {
      aliases: async () => ['build'],
      before: () => null,
      reader: () => ({
        async read(processes = true) {
          await later(150 + chance(300))
          if (lost.has(OVER_SSH)) throw new SshFailure('no-answer' satisfies SshProblem, 'nothing')
          const from = sshAt
          sshAt = time.now()
          const meta = { run: 'cafe03', seq: (sshSeq += 1), intervalMs: 5_000 }
          if (processes) asked.sshList.push(time.now())
          return [...(processes ? [{ line: encodeProcessLine({ ...table(), takenAt: time.now() + SKEW }, { ...meta, full: true })! }] : []), { line: encodeBeacon(readingOf(from, sshAt), { ...meta, processes: true })! }]
        },
        adapters: async () => [],
        close() {}
      })
    }
  })

  /** Moves the clock on, a little at a time for what waits for something to go on. */
  async function pass(ms: number): Promise<void> {
    for (const end = time.now() + ms; time.now() < end; ) {
      time.advance(Math.min(50, end - time.now()))
      await flush()
    }
  }
  const request = async (name: string, input?: unknown): Promise<any> => structuredClone(await handlers.get(name)!(structuredClone(input)))
  const plugin: FleetOrca['plugin'] = { request, on: (_event, listener) => (listeners.add(listener), { dispose: () => void listeners.delete(listener) }) }

  /** A panel, as far as this goes: what ui/panel.svelte.ts does with every reading and every choice. */
  function open({ rate = DEFAULTS.rate, saving = DEFAULTS.saving, host = null as string | null } = {}) {
    let onBattery = false
    const draws: { at: number; view: FleetReadyView }[] = []
    const cores = coreHistory()
    const watching = () => ({ id: host, intervalMs: paceFor(rate, isSaving(saving, onBattery)), ...(saving === 'battery' && { power: true }) })
    let told = JSON.stringify(watching())
    /** Every pace there has been, and since when. */
    const paces = [{ at: time.now(), ms: watching().intervalMs }]
    const binding = createFleetBinding({ plugin }, { ...time, now: time.now, isVisible: () => true, onVisibilityChange: () => () => {}, view: watching })
    function tell(): void {
      const { intervalMs } = watching()
      if (paces.at(-1)?.ms !== intervalMs) paces.push({ at: time.now(), ms: intervalMs })
      if (told === JSON.stringify(watching())) return
      told = JSON.stringify(watching())
      binding.heartbeat()
    }
    binding.subscribe((view) => {
      if (!view.ready) return
      onBattery = isOnBattery(view.machines, onBattery)
      cores.record(view.machines)
      draws.push({ at: time.now(), view })
      tell()
    })
    return {
      draws,
      paces,
      cores,
      choose(next: { rate?: number; saving?: Saving; host?: string | null }): void {
        rate = next.rate ?? rate
        saving = next.saving ?? saving
        if (next.host !== undefined) host = next.host
        tell()
      },
      watchProcesses: (id: string, onAnswer: (answer: ProcessAnswer) => void) => binding.watchProcesses(id, Math.max(1_000, watching().intervalMs), onAnswer),
      fleet: ({ at, view }: (typeof draws)[number]): Fleet => ({ machines: view.machines, now: at, period: 30 * MINUTE_MS, rate: watching().intervalMs, thresholds: view.thresholds as FleetThresholds, fahrenheit: false }),
      close: () => binding.dispose()
    }
  }

  await pass(20_000)

  return {
    time, battery, asked, program, calls: cli.calls, lost, known, logs, monitor, pass, open, request,
    set(key: string, value: unknown): void {
      settings[key] = value
      settingsChanged()
    },
    beacons: (from = START) => logs.filter(({ line, at }) => at >= from && line.startsWith(BEACON_PREFIX)),
    stop: () => monitor.stop()
  }
}
type World = Awaited<ReturnType<typeof world>>
const since = (times: readonly number[], from: number): number[] => times.filter((at) => at > from)
const machine = (view: FleetReadyView, id: string): MachineView => view.machines.find((one) => one.id === id)!

describe('when it saves energy', () => {
  const powered = (source: 'ac' | 'battery' | 'ups' | null, state: string | null = null, present = true) => [{ kind: 'local', system: { battery: { present, source, state } } }] as never
  const after = (...readings: Parameters<typeof isOnBattery>[0][]): boolean => readings.reduce((onBattery, machines) => isOnBattery(machines, onBattery), false)

  test('goes by whether this computer is on battery, and never by another host', () => {
    assert.equal(after(powered('battery', 'discharging')), true)
    assert.equal(after(powered('ac', 'charging')), false)
    // A charger that gives too little: it is plugged in all the same, as its card says.
    assert.equal(after(powered('ac', 'discharging')), false)
    const other = { kind: 'remote', system: { battery: { present: true, source: 'battery', state: 'discharging' } } }
    assert.equal(after([other] as never), false)
    assert.equal(after([...(powered('ac') as object[]), other] as never), false)
    for (const onBattery of [false, true]) assert.deepEqual([isSaving('never', onBattery), isSaving('battery', onBattery), isSaving('always', onBattery)], [false, onBattery, true])
  })

  test('a computer with no battery is not on it, nor one that has not said yet, but one whose UPS gives is', () => {
    for (const one of [powered('ac', null, false), powered(null, null, false), powered(null), [], [{ kind: 'local', system: null }] as never, [{ kind: 'local', system: { battery: null } }] as never]) assert.equal(after(one), false)
    // As a Mac says it, and as Windows does.
    for (const one of [powered('ups', null, false), powered('battery', 'discharging')]) assert.equal(after(one), true)
  })

  test('what a reading does not say is as it was, and one that charges is plugged in though it does not say so', () => {
    assert.equal(after(powered('battery'), powered(null), []), true)
    assert.equal(after(powered('battery'), powered(null), powered('ac'), powered(null)), false)
    assert.equal(after(powered('battery'), powered(null, 'charging')), false)
  })

  test('is never faster than the rate that is chosen', () => {
    for (const rate of [100, 2_000, 10_000, 60_000]) assert.deepEqual([paceFor(rate, false), paceFor(rate, true)], [rate, Math.max(rate, SAVING_MS)])
  })
})

/** The worker with no panel for a while, as it nearly always is before one opens. */
async function settled(options?: Parameters<typeof world>[0]): Promise<World> {
  const all = await world(options)
  await all.pass(3 * MINUTE_MS)
  return all
}

/** What is on screen of a host at one moment: how it is, what is said beside that, and its graphs. */
function check({ draws, fleet }: ReturnType<World['open']>, from: number): void {
  for (const draw of draws.filter(({ at }) => at >= from)) {
    const now = fleet(draw)
    for (const one of draw.view.machines) {
      const about = `${one.id}, ${(draw.at - from) / 1_000} s on`
      assert.deepEqual([one.online, one.status, one.tier], [true, 'online', one.id === 'env-basic' ? 'basic' : 'full'], about)
      assert.equal(asideOf(one, now), '', about)
      assert.notEqual(one.beacon.state, 'stale', about)
      for (const [style, width] of [['bars', 406], ['bars', 80], ['lines', 406], ['pixels', 406]] as const) for (const minutes of [5, 30]) {
        const { slots } = divide(plainSpec(seriesOf(one, 'tot')!), style, width, minutes * MINUTE_MS, draw.at)
        assert.ok(slots.slice(slots.findIndex(Boolean)).every(Boolean), `no hole in the ${minutes} minutes of ${about}`)
      }
    }
  }
}

describe('while it saves energy', () => {
  test('everything on screen is read, asked for and drawn once every 10 s', async () => {
    // With this seed, what is drawn every 10 s without waiting for what is on its way has nothing new of a host at times.
    const all = await settled({ seed: 5, gpu: true })
    const panel = all.open({ saving: 'always' })
    await all.pass(20_000)
    const from = all.time.now()
    await all.pass(10 * MINUTE_MS)
    const draws = since(panel.draws.map(({ at }) => at), from)
    assert.ok(draws.length >= 58 && draws.length <= 61, `${draws.length} times`)
    assert.ok(Math.max(...gaps(draws)) <= 14_000, `${Math.max(...gaps(draws))}`)
    for (const [what, args] of [['env-full', 'logs'], ['env-other', 'logs'], ['env-basic', 'memory']] as const) {
      const times = all.calls.filter((call) => call.at > from && machineOf(call.args) === what && call.args[1] === args).map(({ at }) => at)
      assert.ok(times.length >= 59 && times.length <= 61, `${what} ${times.length} times`)
    }
    assert.ok(since(all.asked.gpu, from).length <= 61)
    // Each time there is something new of all of them.
    const newest = (view: FleetReadyView): number[] => view.machines.map(({ history }) => history.t.at(-1)!)
    panel.draws.filter(({ at }) => at > from).slice(1).forEach((draw, i, all) => i && newest(draw.view).forEach((at, k) => assert.ok(at > newest(all[i - 1]!.view)[k]!)))
    panel.close()
    await all.stop()
  })

  test('no host looks old or lost, and no graph has a hole', async () => {
    // Every line of the ones with the plugin is there, though two come at once.
    const longest = { local: 6_000, 'env-full': 6_000, 'env-other': 6_000, 'env-basic': 14_000, [OVER_SSH]: 14_000 }
    for (const seed of [1, 2]) {
      const all = await settled({ seed })
      const panel = all.open({ saving: 'always' })
      const opened = all.time.now()
      await all.pass(6 * MINUTE_MS)
      const from = all.time.now()
      await all.pass(12 * MINUTE_MS)
      check(panel, from)
      const { view } = panel.draws.at(-1)!
      for (const [id, most] of Object.entries(longest)) assert.ok(Math.max(...gaps(since(machine(view, id).history.t, opened + 15_000))) <= most, id)
      panel.close()
      await all.stop()
    }
  })

  test('the averages are those there would be at any rate', async () => {
    const means: Record<string, number[]> = {}
    for (const saving of ['never', 'always'] as const) {
      const all = await settled()
      const panel = all.open({ saving })
      await all.pass(32 * MINUTE_MS)
      const last = panel.draws.at(-1)!
      for (const one of last.view.machines) {
        if (one.id === 'env-basic') continue
        for (const minutes of [5, 15, 30]) {
          const series = seriesOf(one, 'tot')!
          const said = summaryOf(series, minutes * MINUTE_MS, last.at)!.mean
          const real = busy(Math.max(last.at - minutes * MINUTE_MS, series.t[0]!), series.t.at(-1)!)
          assert.ok(Math.abs(said - real) < 0.6, `${saving}, ${one.id}, ${minutes} min: ${said}, and it was ${real}`)
        }
        for (const [k, load] of panel.cores.of(one.id)!.each().entries()) (means[`${one.id} ${k}`] ??= []).push(summaryOf(load, 25 * MINUTE_MS, last.at)!.mean)
      }
      panel.close()
      await all.stop()
    }
    for (const [what, [usual, saved]] of Object.entries(means)) assert.ok(Math.abs(usual! - saved!) < 1, `${what}: ${usual} and ${saved}`)
  })
})

describe('what somebody waits for does not wait 10 s', () => {
  /** How long after `from` each host that the panel shows has a newer reading on screen than any from before that. */
  const seenAfter = ({ draws }: ReturnType<World['open']>, from: number, ids: readonly string[]): number[] => {
    const before = draws.filter(({ at }) => at < from).at(-1)
    return ids.map((id) => {
      const newest = (view: FleetReadyView): number => machine(view, id).lastSeenAt!
      return draws.find(({ at, view }) => at >= from && newest(view) >= Math.max(from, before ? newest(before.view) + 1 : 0))!.at - from
    })
  }
  /** A call to one of these takes up to 1.2 s here, and two are made at a time. */
  const SOON = 5_000
  const FAR = ['env-basic', OVER_SSH]

  test('the panel as it opens', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    const from = all.time.now()
    await all.pass(15_000)
    assert.ok(panel.draws[0]!.at - from <= 100, 'with what was known')
    const waits = seenAfter(panel, from, FAR)
    assert.ok(Math.max(...waits) <= SOON, `${waits}`)
    panel.close()
    await all.stop()
  })

  test('a host that is opened, the overview after it, and another rate or way to save', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    await all.pass(47_000)
    for (const [change, ids] of [[{ host: OVER_SSH }, [OVER_SSH]], [{ host: 'env-basic' }, ['env-basic']], [{ host: null }, FAR], [{ saving: 'never' }, FAR], [{ saving: 'always' }, FAR]] as const) {
      const from = all.time.now()
      panel.choose(change)
      await all.pass(20_000)
      const waits = seenAfter(panel, from, ids)
      assert.ok(Math.max(...waits) <= SOON, `${JSON.stringify(change)}: ${waits}`)
      await all.pass(17_000)
    }
    panel.close()
    await all.stop()
  })

  test('the processes of a host over SSH, as it opens, with a reading on its way, or when they are wanted later', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    for (const [wait, open] of [[40_000, 0], [33_000, 0], [41_000, 17_000], [33_000, 23_000]] as const) {
      await all.pass(wait)
      panel.choose({ host: OVER_SSH })
      await all.pass(open)
      const from = all.time.now()
      /** How long after that there was a list from after it, and how many times one was asked for. */
      let fresh = Infinity
      let times = 0
      const stop = panel.watchProcesses(OVER_SSH, (answer) => {
        times += 1
        if (answer.state === 'ok' && answer.takenAt! >= from) fresh = Math.min(fresh, all.time.now() - from)
      })
      await all.pass(12_000)
      assert.ok(fresh <= 2_500, `${wait} and ${open}: ${fresh} ms`)
      const lists = since(all.asked.sshList, from).length
      assert.ok(lists <= 3, `${lists} lists`)
      await all.pass(40_000)
      assert.ok(since(all.asked.sshList, from).length <= lists + 4, 'and then with every reading')
      assert.ok(times <= 8, `asked for ${times} times in 52 s`)
      stop()
      panel.choose({ host: null })
      await all.pass(20_000)
    }
    panel.close()
    await all.stop()
  })

  test('and the first list of a paired host', async () => {
    const all = await settled({ lists: true })
    const panel = all.open({ saving: 'always', host: 'env-full' })
    await all.pass(25_000)
    const answers: ProcessAnswer[] = []
    const from = all.time.now()
    const stop = panel.watchProcesses('env-full', (answer) => answers.push(answer))
    await all.pass(45_000)
    const waited = answers.find((answer) => answer.state === 'ok' && answer.takenAt! >= from)
    assert.ok(waited)
    // Once there is one, it is asked for at its pace.
    assert.ok(answers.length <= 7, `${answers.length} times`)
    stop()
    panel.close()
    await all.stop()
  })

  test('what is tried again, a limit that is another, and a host that goes or comes back', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    await all.pass(43_000)
    const shows = async (what: (view: FleetReadyView) => boolean, within: number): Promise<number> => {
      const from = all.time.now()
      await all.pass(within)
      const seen = panel.draws.find(({ at, view }) => at >= from && what(view))
      return seen ? seen.at - from : Infinity
    }
    all.set('cpuBusyPercent', 61)
    assert.ok(await shows((view) => view.thresholds.cpu.busy === 61, 15_000) <= 1_500)
    // It is known to be gone when it does not answer twice, and is on screen as soon as that is known.
    all.lost.add('env-basic')
    assert.ok(await shows((view) => !machine(view, 'env-basic').online, 90_000) <= 50_000)
    const goneAt = panel.draws.find(({ view }) => !machine(view, 'env-basic').online)!.at
    const isOffline = all.monitor.poller.stateOf('env-basic')!.online
    assert.equal(isOffline, false)
    assert.ok(all.calls.some(({ args, at }) => machineOf(args) === 'env-basic' && Math.abs(at + 15_000 - goneAt) <= 1_500), 'with no wait after the call that says it')
    all.lost.clear()
    void all.request('fleet.retry', { id: 'env-basic' })
    // A call that is out has to end first.
    assert.ok(await shows((view) => machine(view, 'env-basic').online, 40_000) <= 18_000)
    panel.close()
    await all.stop()
  })
})

describe('what Orca says that is another', () => {
  /** How long after it was asked, first since `from`, it was on screen. */
  const told = ({ calls }: World, { draws }: ReturnType<World['open']>, from: number, command: string, shows: (view: FleetReadyView) => boolean): number => {
    const { at } = calls.find(({ args, at }) => at >= from && args.join(' ').startsWith(command))!
    return (draws.find((draw) => draw.at >= at && shows(draw.view))?.at ?? Infinity) - at
  }
  /** For the call and what goes a second after the one before. */
  const AT_ONCE = 2_500

  test('a warning goes as soon as it is over, which is asked as often as ever', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    await all.pass(43_000)
    all.known.fails = true
    await all.pass(40_000)
    assert.equal(panel.draws.at(-1)!.view.cli?.runError, 'not just now')
    const from = all.time.now()
    const tries = all.calls.filter(({ args, at }) => at > from - 25_000 && args[0] === 'environment').map(({ at }) => at)
    assert.ok(Math.max(...gaps(tries)) <= 8_000, `${gaps(tries)}`)
    all.known.fails = false
    await all.pass(25_000)
    const waited = told(all, panel, from, 'environment list', ({ cli }) => !cli?.runError)
    assert.ok(waited <= AT_ONCE, `on screen ${waited} ms later`)
    panel.close()
    await all.stop()
  })

  test('a host that is paired, one with the plugin since, and one that is taken out', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'always' })
    await all.pass(43_000)
    let from = all.time.now()
    all.known.paired.push({ id: 'env-new', name: 'New', runtimeId: 'rt-new' })
    await all.pass(50_000)
    const waited = told(all, panel, from, 'environment list', ({ machines }) => machines.some(({ id }) => id === 'env-new'))
    assert.ok(waited <= AT_ONCE, `the host ${waited} ms later`)
    from = all.time.now()
    all.known.without.clear()
    await all.pass(6 * MINUTE_MS)
    const read = told(all, panel, from, 'plugin list --environment env-basic', (view) => machine(view, 'env-basic').tier === 'full')
    // Its first reading is another call.
    assert.ok(read <= 2 * AT_ONCE, `what it says ${read} ms later`)
    from = all.time.now()
    all.known.paired.pop()
    await all.pass(50_000)
    const gone = told(all, panel, from, 'environment list', ({ machines }) => machines.every(({ id }) => id !== 'env-new'))
    assert.ok(gone <= AT_ONCE, `without it ${gone} ms later`)
    panel.close()
    await all.stop()
  })
})

describe('unplugging this computer and plugging it in', () => {
  const paces = (panel: ReturnType<World['open']>): number[] => panel.paces.map(({ ms }) => ms)

  test('is noticed in some seconds, whatever host is on screen, and the rate is the one that was chosen', async () => {
    for (const host of [null, 'local', 'env-full', OVER_SSH]) for (const rate of [500, 2_000, 5_000]) {
      const all = await settled()
      const panel = all.open({ saving: 'battery', rate, host })
      await all.pass(31_000)
      for (const [online, ms] of [[false, SAVING_MS], [true, rate], [false, SAVING_MS]] as const) {
        const from = all.time.now()
        all.battery.online = online
        await all.pass(20_000 + 1_700)
        const { at, ms: pace } = panel.paces.at(-1)!
        assert.equal(pace, ms)
        assert.ok(at - from <= 7_000, `${host}, ${rate}: ${at - from} ms`)
      }
      assert.deepEqual(paces(panel), [rate, SAVING_MS, rate, SAVING_MS])
      panel.close()
      await all.stop()
    }
  })

  test('is noticed once, though the battery takes long to answer, or does not', async () => {
    for (const how of [{ takesMs: 400 }, { takesMs: 3_000 }, { fails: true }]) {
      const all = await settled()
      const panel = all.open({ saving: 'battery' })
      await all.pass(20_000)
      all.battery.online = false
      await all.pass(70_000)
      assert.deepEqual(paces(panel), [2_000, SAVING_MS])
      Object.assign(all.battery, how)
      // For longer than what is read of it is kept.
      await all.pass(5 * MINUTE_MS)
      assert.deepEqual(paces(panel), [2_000, SAVING_MS], JSON.stringify(how))
      Object.assign(all.battery, { takesMs: 0, fails: false, online: true })
      await all.pass(70_000)
      assert.deepEqual(paces(panel), [2_000, SAVING_MS, 2_000], JSON.stringify(how))
      panel.close()
      await all.stop()
    }
  })

  test('begins by itself with a battery that is read late, or that was not there', async () => {
    for (const how of [{ fails: true }, { none: true }]) {
      const all = await settled({ battery: { online: false, ...how } })
      const panel = all.open({ saving: 'battery' })
      await all.pass(70_000)
      assert.deepEqual(paces(panel), [2_000])
      Object.assign(all.battery, { fails: false, none: false })
      await all.pass(70_000)
      assert.deepEqual(paces(panel), [2_000, SAVING_MS], JSON.stringify(how))
      panel.close()
      await all.stop()
    }
  })

  test('leaves no hole, and no host looks old meanwhile', async () => {
    const all = await settled()
    const panel = all.open({ saving: 'battery' })
    await all.pass(6 * MINUTE_MS)
    const from = all.time.now()
    for (let i = 0; i < 12; i += 1) {
      all.battery.online = !all.battery.online
      await all.pass(13_000 + i * 1_900)
    }
    check(panel, from)
    panel.close()
    await all.stop()
  })
})

describe('nothing else changes', () => {
  test('with no panel open: neither what is read, nor what is written for the other hosts', async () => {
    const minutes = 12
    const [never, after] = [await settled(), await settled()]
    for (const all of [never, after]) all.battery.online = false
    const panel = after.open({ saving: 'battery' })
    await after.pass(3 * MINUTE_MS)
    assert.equal(panel.paces.at(-1)!.ms, SAVING_MS)
    panel.close()
    // For as long as a panel that has closed is still taken to be there, and a turn of the slowest.
    await after.pass(2 * MINUTE_MS)
    await never.pass(5 * MINUTE_MS)
    const from = never.time.now()
    for (const all of [never, after]) await all.pass(minutes * MINUTE_MS)
    const count = ({ asked, logs, calls }: World): Record<string, number> => {
      const times = { ...asked, lines: logs.map(({ at }) => at), calls: calls.map(({ at }) => at) }
      return Object.fromEntries(Object.entries(times).map(([what, all]) => [what, since(all, from).length]))
    }
    const [usual, saved] = [count(never), count(after)]
    for (const [what, times] of Object.entries(usual)) assert.ok(Math.abs(times - saved[what]!) <= 2, `${what}: ${times} and ${saved[what]}`)
    assert.equal(usual.battery, minutes)
    for (const all of [never, after]) await all.stop()
  })

  test('the lines for other hosts go on every 5 s while it saves, and say the same', async () => {
    const lines: string[][] = []
    for (const saving of [null, 'always'] as const) {
      const all = await settled()
      const from = all.time.now()
      const panel = saving && all.open({ saving })
      await all.pass(5 * MINUTE_MS)
      const beacons = all.beacons(from)
      assert.ok(gaps(beacons.map(({ at }) => at)).every((ms) => ms === 5_000))
      // But for how old what is read more seldom is, which is less with a panel open.
      lines.push(beacons.map(({ line }) => line.replace(/"a":\d+,?|,"a":\d+/g, '')))
      panel?.close()
      await all.stop()
    }
    const [none, saved] = lines
    assert.ok(none!.length >= 59)
    assert.equal(saved!.find((line, i) => line !== none![i]), undefined)
  })

  test('the processes and the dedicated GPU are never asked for more often than at the rate that was chosen', async () => {
    for (const host of [null, 'local', 'env-full', OVER_SSH]) {
      const count = async (saving: Saving, rate = 2_000): Promise<Record<string, number>> => {
        const all = await settled({ gpu: true })
        const panel = all.open({ saving, rate, host })
        const stop = host && panel.watchProcesses(host, () => {})
        await all.pass(20_000)
        const from = all.time.now()
        await all.pass(5 * MINUTE_MS)
        if (stop) stop()
        panel.close()
        await all.stop()
        return Object.fromEntries((['gpu', 'list', 'sshList', 'battery'] as const).map((what) => [what, since(all.asked[what], from).length]))
      }
      const [usual, saved] = [await count('never'), await count('always')]
      for (const [what, times] of Object.entries(saved)) assert.ok(times <= usual[what]!, `${what} with ${host} on screen: ${times}, and ${usual[what]} at the usual rate`)
    }
  })

  test('nor is the GPU of a laptop asked in WSL while it is on battery', async () => {
    const all = await settled({ gpu: true, battery: { online: false } })
    const panel = all.open({ saving: 'battery' })
    await all.pass(3 * MINUTE_MS)
    assert.deepEqual([panel.paces.at(-1)!.ms, all.asked.gpu], [SAVING_MS, []])
    panel.close()
    await all.stop()
  })
})

describe('what is read more often while a panel is open', () => {
  /** With a GPU of NVIDIA and no battery. */
  const desktop = (more: Parameters<typeof world>[0] = {}): Promise<World> => settled({ gpu: true, battery: { none: true }, ...more })

  test('one nvidia-smi stays, at the pace of what is on screen, and goes with the panel or with the plugin', async () => {
    const all = await desktop()
    const { made, running } = all.program
    assert.equal(made.length, 0, 'without a panel, as ever')
    const panel = all.open({ rate: 2_000 })
    await all.pass(5_000)
    const from = all.time.now()
    await all.pass(MINUTE_MS)
    assert.deepEqual([made.map(({ every }) => every), since(all.asked.gpu, from)], [[2_000], []])
    for (const { view } of panel.draws.filter(({ at }) => at > from)) {
      const { gpu, temp, power } = machine(view, 'local').system!
      assert.deepEqual([gpu?.percent, temp?.gpuC, power?.gpuW], [17, 40, 61.3])
      assert.ok((gpu!.ageMs ?? 0) <= 4_000, `${gpu!.ageMs} ms old`)
    }
    // Saving energy it goes as all the rest does.
    panel.choose({ saving: 'always' })
    await all.pass(MINUTE_MS)
    assert.deepEqual(made.map(({ every }) => every), [2_000, 10_000])
    panel.choose({ saving: 'never', rate: 100 })
    await all.pass(MINUTE_MS)
    assert.equal(made.at(-1)!.every, 1_000)
    // Of another host, this computer is read as without a panel.
    panel.choose({ host: OVER_SSH })
    await all.pass(6_000)
    assert.equal(running(), undefined)
    panel.choose({ host: 'local' })
    await all.pass(6_000)
    assert.ok(running())
    panel.close()
    await all.pass(21_000)
    assert.equal(running(), undefined, 'some seconds after it is closed')
    const last = all.open()
    await all.pass(20_000)
    assert.ok(running())
    await all.stop()
    await all.pass(1_000)
    assert.equal(running(), undefined, 'at once')
    last.close()
  })

  test('the computer sleeps with the panel open: there is never more than one, and there is one again', async () => {
    const all = await desktop()
    const panel = all.open()
    await all.pass(20_000)
    // Nothing runs here for eight hours.
    all.time.t += 8 * 60 * MINUTE_MS
    await all.pass(MINUTE_MS)
    assert.ok(all.program.running())
    assert.ok(all.program.made.length <= 2, String(all.program.made.length))
    panel.close()
    await all.pass(21_000)
    assert.equal(all.program.running(), undefined)
    await all.stop()
  })

  /** The paces that a panel may have. */
  const PACES = [[100, 'never'], [500, 'never'], [1_000, 'never'], [2_000, 'never'], [5_000, 'never'], [2_000, 'always']] as const
  /** What the lines for the paired hosts say that the disk read, each of the time since the one before. */
  const linesOf = (all: World, from: number) => {
    const lines = all.beacons(from).map(({ line, at }) => ({ at, read: decodeBeacon(line)!.system!.disk!.readBytesPerSec! }))
    return lines.slice(1).map(({ at, read }, i) => ({ from: lines[i]!.at, at, read, bytes: (read * (at - lines[i]!.at)) / 1_000 }))
  }

  test('each thing the disk has read is told once and when it was, at any pace', async () => {
    for (const [rate, saving] of PACES) {
      const all = await desktop({ isLate: true })
      // Not at the same moment as what is done every 5 s.
      await all.pass(1_310)
      const panel = all.open({ rate, saving })
      await all.pass(20_000)
      const from = all.time.now()
      await all.pass(3 * MINUTE_MS)
      const here = machine(panel.draws.at(-1)!.view, 'local')
      const about = `every ${rate}, ${saving}`
      assert.ok(here.history.t.length <= 3_600)
      const { t, v } = seriesOf(here, 'dr')!
      // The last ones may be of what is not known yet: it is as it was the last time.
      const [first, last] = [t.findIndex((at) => at > from), t.findIndex((at) => at >= panel.draws.at(-1)!.at - 10_000)]
      // It does at most 51 MB in a second, and is read at most once in one: no more than that is out of its place.
      const most = 1.1 * 51e6 * Math.max(1, panel.paces.at(-1)!.ms / 1_000)
      let told = 0
      for (let i = first + 1; i <= last; i += 1) {
        told += (v[i]! * (t[i]! - t[i - 1]!)) / 1_000
        assert.ok(Math.abs(told - (readBy(t[i]!) - readBy(t[first]!))) <= most, `${about}, ${i}`)
      }
      const { sum } = summaryOf(seriesOf(here, 'dr')!, 3 * MINUTE_MS, t.at(-1)!)!
      assert.ok(Math.abs(sum - (readBy(t.at(-1)!) - readBy(t.at(-1)! - 3 * MINUTE_MS))) <= most, `${about}: ${sum}`)
      // At the pace at which it is read with each reading, each line says all that there was since the last one.
      if (rate === 1_000) for (const line of linesOf(all, from)) assert.ok(Math.abs(line.bytes - (readBy(line.at) - readBy(line.from))) <= 3e6, `to a paired host: ${line.bytes} of ${readBy(line.at) - readBy(line.from)}`)
      panel.close()
      await all.stop()
    }
  })

  test('with another host on screen, what the disk of this one does is put in its place without all of the history being sent again', async () => {
    const all = await desktop({ isLate: true })
    const panel = all.open({ host: 'env-full' })
    await all.pass(30_000)
    const from = panel.draws.length
    await all.pass(4 * MINUTE_MS)
    // Once a minute, as ever, for what the hosts that are not on screen had in their logs.
    const times = new Set(panel.draws.slice(from).map(({ view }) => view.historyRev)).size
    assert.ok(times <= 5, `${times} times in four minutes`)
    panel.close()
    await all.stop()
  })

  test('without a panel a paired host is told one rate for every 20 s, as ever', async () => {
    const all = await desktop()
    await all.pass(2 * MINUTE_MS)
    const rates = linesOf(all, all.time.now() - 2 * MINUTE_MS).map(({ read }) => read)
    for (let i = 3; i < rates.length; i += 1) assert.ok(new Set(rates.slice(i - 3, i + 1)).size <= 2, String(rates))
    await all.stop()
  })

  test('what the disk does in one second is told once, whichever it is: here, and to a paired host', async () => {
    const BURSTS = Array.from({ length: 5 }, (_, i) => START + 4 * MINUTE_MS + i * 51_000)
    const reads = (at: number): number => BURSTS.reduce((sum, from) => sum + 100e6 * Math.min(1, Math.max(0, (at - from) / 1_000)), 0)
    // One of 100 ms is as one of 500, and takes longer to try than all the others.
    for (const [rate, saving] of [[null, 'never'], ...PACES.slice(1)] as const) {
      const all = await desktop({ isLate: true, reads })
      await all.pass(1_310)
      const panel = rate && all.open({ rate, saving })
      await all.pass(BURSTS.at(-1)! + 50_000 - all.time.now())
      const lines = linesOf(all, BURSTS[0]! - 10_000)
      const { t, v } = seriesOf(machine(panel ? panel.draws.at(-1)!.view : await all.request('fleet.snapshot'), 'local'), 'dr')!
      if (panel) panel.close()
      for (const [i, from] of BURSTS.entries()) {
        // It can have been read with what there was 20 s before or after.
        const here = t.reduce((sum, at, n) => sum + (at > from - 25_000 && at <= from + 26_000 ? (v[n]! * (at - t[n - 1]!)) / 1_000 : 0), 0)
        assert.ok(Math.abs(here - 100e6) < 1e6, `${i}, every ${rate}, ${saving}: ${here}`)
        const told = lines.reduce((sum, { at, bytes }) => sum + (at > from && at <= from + 51_000 ? bytes : 0), 0)
        // A line has what was measured, which at a pace faster than the disk's is of 4 to 6 s, and without a panel of 20,
        // and is told until it is read again: after 25 at times, as ever.
        assert.ok(Math.abs(told - 100e6) < (!rate || rate < 1_000 ? 26e6 : 3e6), `${i}, every ${rate}, ${saving}, to a paired host: ${told}`)
      }
      await all.stop()
    }
  })
})
