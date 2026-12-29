// The hosts of the status bar from end to end: the real wiring (src/monitor.ts) under Orca's mountWorker, with this
// computer, two paired hosts with the plugin, one without it and one over SSH, on a clock that is moved by hand. What is
// kept, how often each is read, and what the item says when one does not answer, goes or comes back. Every host is
// invented.
import { readFileSync } from 'node:fs'
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { encodeBeacon } from '../src/beacon.ts'
import type { FleetSnapshot, LocalSample } from '../src/model.ts'
import { startMonitor, type Monitor, type WorkerOrca } from '../src/monitor.ts'
import { barHosts, BAR_HOSTS_MAX, STATUS_BAR_HOSTS, type BarHost } from '../src/status-bar-shows.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, FakeTime, flush, gaps, isDiag, isLogs, localSample, machineOf, okResult, timeoutResult } from './helpers.ts'

const SEC = 1_000
const MIN = 60 * SEC
const NAMES = { 'env-a': 'studio', 'env-b': 'render-box', 'env-c': 'plain-box' } as const
type Id = 'local' | keyof typeof NAMES | 'ssh-1'
type Item = { visible: boolean; text?: string; tooltip?: string; tone?: string }

async function fleet({ settings = {}, storage = {}, time = new FakeTime(), overSshIs = 'ssh-1', silent }: { settings?: Record<string, unknown>; storage?: Record<string, unknown>; time?: FakeTime; /** What the one over SSH calls itself. */ overSshIs?: string; /** One whose plugin writes nothing in its log. */ silent?: Id } = {}) {
  /** How busy each is, null while it is off, and how they do not answer then. */
  const cpu: Record<Id, number | null> = { local: 10, 'env-a': 20, 'env-b': 30, 'env-c': 40, 'ssh-1': 50 }
  const memory: Record<Id, number> = { local: 50, 'env-a': 50, 'env-b': 50, 'env-c': 50, 'ssh-1': 50 }
  const world = { hangs: false, /** Those that Orca has. */ paired: Object.keys(NAMES) as (keyof typeof NAMES)[] }
  const sample = (id: Id): LocalSample =>
    localSample({ t: time.now(), hostname: id === 'ssh-1' ? overSshIs : id, platform: 'linux', cpu: { total: cpu[id] ?? 0, perCore: [cpu[id] ?? 0] }, memory: { total: 32 * 2 ** 30, free: 32 * 2 ** 30 * (1 - memory[id] / 100) }, system: { net: null, disk: null, battery: null, gpu: { percent: 77 } } })
  const logs = { 'env-a': [] as unknown[], 'env-b': [] as unknown[] }
  let seq = 0
  const write = (): void => {
    seq += 1
    for (const id of ['env-a', 'env-b'] as const) if (cpu[id] !== null && id !== silent) logs[id].push({ ts: time.now(), level: 'info', line: encodeBeacon(sample(id), { run: `run-${id}`, seq, intervalMs: 5_000 }) })
  }
  time.setInterval(write, 5_000)
  write()
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: world.paired.map((id) => ({ id, name: NAMES[id] })) }))
    const id = machineOf(args) as Id
    if (cpu[id] === null) {
      if (!world.hangs) return errorResult('unreachable', 'no answer')
      return new Promise((resolve) => time.setTimeout(() => resolve(timeoutResult()), 15 * SEC))
    }
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), cores: 4, load1: 1, memoryPercent: memory[id] }))
    if (args[1] === 'list') return okResult(envelope({ plugins: id in logs ? [{ pluginKey: 'example.fleetstats', status: 'running', isDev: false }] : [] }))
    if (args[1] === 'logs') return okResult(envelope({ lines: logs[id as keyof typeof logs].slice(-200) }))
    return okResult(envelope(null))
  })
  const overSsh: number[] = []
  const reader = () => ({
    read: async () => {
      if (cpu['ssh-1'] === null) throw new Error('no answer')
      overSsh.push(time.now())
      return [{ line: encodeBeacon(sample('ssh-1'), { run: 'run-s', seq: overSsh.length, intervalMs: 5_000 })! }]
    },
    adapters: async () => [],
    close: () => undefined
  })
  let last: LocalSample | null = null
  let monitor!: Monitor
  let own!: WorkerOrca
  const host = mockHost({ settings: settings as never, storage: storage as never, results: { 'notifications.show': { delivered: true } } })
  const mounted = await mountWorker({
    default: async (orca) => {
      own = orca
      monitor = await startMonitor(orca, {
        now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
        ssh: { reader, aliases: async () => ['db'], before: () => null },
        sampler: { sample: () => (last = sample('local')), latest: () => last },
        resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: cli.run, stop: () => undefined }),
        localName: () => 'desk', runId: () => 'cafe01', platform: 'linux'
      })
    },
    deactivate: async () => monitor?.stop()
  }, { host })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await flush()
  }
  await settle()
  const items = (): Item[] => host.callsOf('statusBar.update') as Item[]
  return {
    time, cpu, memory, world, cli, host, mounted, overSsh, settle, items,
    monitor: () => monitor,
    /** Lets time pass; `see` is told what the item says each second. */
    pass: async (ms: number, see: (item: Item) => void = () => undefined): Promise<void> => {
      for (let left = ms; left > 0; left -= SEC) {
        time.advance(SEC)
        await settle()
        see(items().at(-1) ?? { visible: true })
      }
    },
    item: (): Item => items().at(-1)!,
    says: (): string | undefined => items().at(-1)?.text,
    /** What the panel does with what is chosen. */
    choose: async (hosts: BarHost[]): Promise<void> => {
      await own.settings.set(STATUS_BAR_HOSTS, hosts as never)
      await settle()
    },
    set: async (key: string, value: string | boolean): Promise<void> => {
      await own.settings.set(key, value)
      await settle()
    },
    kept: (): unknown => host.data().settings[STATUS_BAR_HOSTS],
    ask: (name: string, input?: unknown): Promise<unknown> => mounted.request(name as 'fleet.snapshot', input as never),
    /** The times of what was asked of a host since `from`. */
    reads: (what: (args: string[]) => boolean, from = 0): number[] => cli.calls.filter(({ args, at }) => at >= from && what(args)).map(({ at }) => at)
  }
}
const here: BarHost = { id: 'local' }
const studio: BarHost = { id: 'env-a' }

describe('what is chosen for the status bar', () => {
  test('is understood as it was kept: this computer for who has chosen nothing, and nothing for who has chosen that', () => {
    for (const nothing of [undefined, null, 'local', 7, true, {}, { id: 'local' }]) assert.deepEqual(barHosts(nothing), [here], String(nothing))
    assert.deepEqual(barHosts([]), [])
    assert.deepEqual(barHosts([studio, here]), [studio, here], 'in its order')
    const all = [{ id: 'env-a', gpu: true, name: ' My\nbox\u202e ', was: 'studio', more: 1 }, { id: '--env' }, null, 'local', { id: 'env-a', name: 'again' }, { id: 'local', gpu: 'yes', name: 7 }, { id: 'env-b' }]
    assert.deepEqual(barHosts(all), [{ id: 'env-a', gpu: true, name: 'My box', was: 'studio' }, here])
    assert.equal(barHosts(all).length, BAR_HOSTS_MAX)
  })

  test('is said at once, and as it was after starting again', async () => {
    const sim = await fleet()
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), '10% · 50%', 'this computer, with nothing kept')
    assert.equal(sim.kept(), undefined)
    await sim.choose([{ id: 'env-a', gpu: true }, { id: 'local', name: 'me' }])
    assert.equal(sim.says(), 'studio 20% · 50% · GPU 77% | me 10% · 50%')
    const { settings, storage } = sim.host.data()
    await sim.mounted.deactivate()
    const again = await fleet({ settings, storage })
    await again.pass(30 * SEC)
    assert.equal(again.says(), 'studio 20% · 50% · GPU 77% | me 10% · 50%')
    await again.mounted.deactivate()
  })

  test('can be nothing: there is no item then, not even after starting again, until a host is over a limit', async () => {
    const sim = await fleet()
    await sim.pass(30 * SEC)
    await sim.choose([])
    assert.deepEqual(sim.item(), { id: 'fleet', visible: false })
    const { settings, storage } = sim.host.data()
    assert.deepEqual(settings[STATUS_BAR_HOSTS], [])
    await sim.mounted.deactivate()
    const again = await fleet({ settings, storage })
    assert.deepEqual(again.items(), [{ id: 'fleet', visible: false }], 'from the start, without waiting')
    await again.pass(2 * MIN, (item) => assert.equal(item.visible, false))
    again.cpu['env-a'] = 97
    await again.pass(70 * SEC)
    assert.deepEqual([again.says(), again.item().tone], ['studio CPU 97%', 'danger'])
    again.cpu['env-a'] = 20
    await again.pass(70 * SEC)
    assert.deepEqual(again.item(), { id: 'fleet', visible: false })
    // Which Off never does.
    await again.set('statusBar', 'off')
    again.cpu['env-a'] = 97
    await again.pass(2 * MIN, (item) => assert.equal(item.visible, false))
    await again.mounted.deactivate()
  })

  test('is not known to an earlier version, which goes on with this computer, and what somebody had is as it was', async () => {
    for (const [statusBar, text] of [['local', '10% · 50%'], ['all', '4 hosts · render-box CPU 30%'], [undefined, '10% · 50%']] as const) {
      const sim = await fleet({ settings: statusBar ? { statusBar } : {} })
      await sim.pass(2 * MIN)
      assert.equal(sim.says(), text, String(statusBar))
      await sim.mounted.deactivate()
    }
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
    assert.deepEqual(sim.host.data().settings, { [STATUS_BAR_HOSTS]: [studio] }, 'nothing else is written, and the setting that the other knows is as it was')
    await sim.mounted.deactivate()
  })
})

describe('a chosen host', () => {
  test('that Orca does not have any more is left out and goes on being chosen, for when it comes back', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [here, studio] } })
    await sim.pass(MIN)
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    sim.world.paired = ['env-b']
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.says(), sim.kept()], ['10% · 50%', [here, studio]])
    sim.world.paired = ['env-a', 'env-b']
    await sim.pass(2 * MIN)
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    await sim.mounted.deactivate()
  })

  test('that the person takes out of the hosts over SSH is not chosen any more, and one that is another from now on still is', async () => {
    const storage = { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true, name: 'ssh-1' } } } }
    const chosen = [{ id: 'ssh-1', gpu: true, name: 'db' }, here]
    const sim = await fleet({ storage, settings: { [STATUS_BAR_HOSTS]: chosen } })
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), 'db 50% · 50% · GPU 77% | 10% · 50%')
    assert.deepEqual(await sim.ask('fleet.removeSsh', { id: 'ssh-1' }), { ok: true })
    await sim.settle()
    assert.deepEqual([sim.kept(), sim.says()], [[here], '10% · 50%'])
    await sim.mounted.deactivate()
    // One that Orca has too is still there, read in another way.
    const paired = await fleet({ storage: { sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'db', only: false, name: null } } } }, settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await paired.pass(30 * SEC)
    assert.deepEqual(await paired.ask('fleet.removeSsh', { id: 'env-a' }), { ok: true })
    await paired.settle()
    assert.deepEqual(paired.kept(), [studio])
    // Once it does not, it is taken out as any other.
    await paired.mounted.deactivate()
    const gone = await fleet({ storage: { sshHosts: { rev: 1, hosts: { 'env-z': { alias: 'db', only: false, name: null } } } }, settings: { [STATUS_BAR_HOSTS]: [{ id: 'env-z' }, here] } })
    await gone.pass(30 * SEC)
    assert.deepEqual(await gone.ask('fleet.removeSsh', { id: 'env-z' }), { ok: true })
    await gone.settle()
    assert.deepEqual(gone.kept(), [here])
    await gone.mounted.deactivate()
    // The same computer is there twice, and the person says that it is.
    for (const [before, after] of [[[here, { id: 'ssh-1', gpu: true, name: 'db' }], [here, { id: 'env-a', gpu: true, name: 'db' }]], [[studio, { id: 'ssh-1' }], [studio]]]) {
      const twice = await fleet({ storage, overSshIs: 'env-a', settings: { [STATUS_BAR_HOSTS]: before } })
      await twice.pass(MIN)
      assert.deepEqual(await twice.ask('fleet.joinSsh', { id: 'ssh-1' }), { ok: true, id: 'env-a' })
      await twice.settle()
      assert.deepEqual(twice.kept(), after)
      await twice.mounted.deactivate()
    }
  })

  test('that does not answer has no figure from before that for long, whether it refuses or hangs, and then says that it is off', async () => {
    for (const [id, name] of [['env-a', 'studio'], ['env-c', 'plain-box']] as const) {
      for (const hangs of [false, true]) {
        const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [{ id, gpu: true }] } })
        await sim.pass(3 * MIN)
        assert.match(sim.says()!, /%/)
        sim.world.hangs = hangs
        sim.cpu[id] = null
        const off = sim.time.now()
        const seen: string[] = []
        await sim.pass(4 * MIN, ({ text }) => {
          if (/%/.test(text!)) seen.push(`${(sim.time.now() - off) / SEC} s: ${text}`)
        })
        assert.ok(seen.length <= 80, `${name}, ${hangs}: ${seen.at(-1)}`)
        assert.deepEqual([sim.says(), sim.item().tone], [`${name} offline`, 'neutral'])
        sim.cpu[id] = 33
        await sim.pass(5 * MIN)
        assert.match(sim.says()!, /%/, 'and comes back by itself')
        await sim.mounted.deactivate()
      }
    }
  })

  test('is not said to be as it was before this computer slept', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await sim.pass(3 * MIN)
    const before = sim.items().length
    sim.cpu['env-a'] = 60
    sim.time.t += 60 * MIN
    await sim.pass(2 * MIN)
    const after = sim.items().slice(before).map(({ text }) => text)
    assert.ok(after.length > 0 && !after.some((text) => text!.includes(' 20%')), after.join('\n'))
    assert.equal(sim.says(), 'studio 60% · 50%')
    await sim.mounted.deactivate()
  })

  test('is only read while the panel is open for who does not want them read in the background, and says so', async () => {
    const sim = await fleet({ settings: { backgroundMonitoring: false, [STATUS_BAR_HOSTS]: [here, studio] } })
    await sim.pass(10 * MIN)
    assert.deepEqual([sim.cli.calls.length, sim.says()], [0, '10% · 50%'], 'nothing is read for it, not even to know which hosts there are')
    for (let i = 0; i < 12; i += 1) {
      await sim.ask('fleet.heartbeat')
      await sim.pass(5 * SEC)
    }
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), '10% · 50% | studio paused')
    const calls = sim.cli.calls.length
    sim.cpu['env-a'] = 60
    await sim.pass(10 * MIN, ({ text }) => assert.equal(text, '10% · 50% | studio paused'))
    assert.equal(sim.cli.calls.length, calls)
    assert.match(sim.item().tooltip!, /studio: paused .*background monitoring is off/)
    await sim.mounted.deactivate()
  })

  test('has its name for the bar there and in nothing that leaves this computer', async () => {
    const NAME = /nickname|my own/i
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [{ id: 'env-a', name: 'Nickname', was: 'Nickname' }, { id: 'local', name: 'My own' }] } })
    await sim.pass(MIN)
    assert.equal(sim.says(), 'Nickname 20% · 50% | My own 10% · 50%')
    // It runs short of memory, which is an alert, and stops answering then.
    for (const id of ['local', 'env-a'] as const) sim.memory[id] = 97
    await sim.pass(2 * MIN)
    assert.match(sim.says()!, /^(Nickname|My own) memory 97% · 1 more$/)
    sim.cpu['env-a'] = null
    await sim.pass(10 * MIN)
    const snapshot = await sim.ask('fleet.snapshot')
    const [alerts, bar] = [sim.host.callsOf('notifications.show'), sim.host.callsOf('statusBar.update')]
    assert.ok(alerts.length >= 2 && sim.mounted.logs.length > 100)
    assert.equal(NAME.exec(JSON.stringify([sim.mounted.logs, alerts, sim.cli.calls, snapshot, sim.host.data().storage]))?.[0], undefined)
    assert.match(JSON.stringify(bar), NAME)
    assert.ok((bar as Item[]).filter(({ tooltip }) => tooltip).every(({ tooltip }) => !NAME.test(tooltip!)), 'the tooltip has the one of the panel')
    await sim.mounted.deactivate()
  })
})

describe('how often a host in the status bar is read with no panel open', () => {
  /** What was read of a host in the last ten minutes, and how long passed between one and the next. */
  const between = (sim: Awaited<ReturnType<typeof fleet>>, what: (args: string[]) => boolean): number[] => [...new Set(gaps(sim.reads(what, sim.time.now() - 10 * MIN)))].map((ms) => ms / SEC)

  test('is every 15 s, and what only Orca tells of it every 45; the others and this computer are read as ever', async () => {
    for (const slow of [60, 3_600]) {
      const sim = await fleet({ settings: { slowIntervalSeconds: slow, [STATUS_BAR_HOSTS]: [studio, { id: 'env-c' }] } })
      await sim.pass(75 * MIN)
      for (const [what, every] of [[isLogs('env-a'), 15], [isDiag('env-a'), 45], [isDiag('env-c'), 15]] as const) assert.ok(between(sim, what).every((gap) => Math.abs(gap - every) <= 1), `${between(sim, what)}, and not ${every}`)
      for (const what of [isLogs('env-b'), isDiag('env-b'), isDiag('local')]) assert.ok(gaps(sim.reads(what, sim.time.now() - 65 * MIN)).every((gap) => gap >= (slow - 1) * SEC), 'no more than before')
      await sim.mounted.deactivate()
    }
  })

  test('is that too over SSH, and no more for who has it read more often', async () => {
    const storage = { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true, name: 'ssh-1' } } } }
    for (const chosen of [true, false]) {
      const sim = await fleet({ storage, settings: { [STATUS_BAR_HOSTS]: chosen ? [{ id: 'ssh-1' }] : [here] } })
      await sim.pass(10 * MIN)
      const every = gaps(sim.overSsh.slice(5)).map((ms) => Math.round(ms / SEC))
      assert.ok(every.length >= 5 && every.every((gap) => Math.abs(gap - (chosen ? 15 : 60)) <= 1), every.join())
      await sim.mounted.deactivate()
    }
    const often = await fleet({ settings: { slowIntervalSeconds: 15, [STATUS_BAR_HOSTS]: [studio] } })
    await often.pass(10 * MIN)
    assert.ok(often.reads(isLogs('env-a')).length <= 42 && often.reads(isDiag('env-a')).length <= 42)
    await often.mounted.deactivate()
  })

  test('changes as soon as it is chosen, and goes back once it is not', async () => {
    const sim = await fleet({ settings: { slowIntervalSeconds: 3_600 } })
    await sim.pass(20 * MIN)
    sim.cpu['env-a'] = 60
    const at = sim.time.now()
    await sim.choose([studio])
    assert.equal(sim.says(), 'studio connecting', 'what is known of it is from long ago')
    await sim.pass(2 * SEC)
    assert.deepEqual([sim.reads(isLogs('env-a'), at).length, sim.says()], [1, 'studio 20% · 50%'], 'it is asked at once, and says the last that it wrote')
    await sim.pass(20 * SEC)
    assert.equal(sim.says(), 'studio 60% · 50%')
    await sim.choose([here])
    await sim.pass(MIN)
    const later = sim.time.now()
    await sim.pass(30 * MIN)
    assert.equal(sim.reads(isLogs('env-a'), later).length, 0)
    await sim.mounted.deactivate()
  })

  test('is that of what tells its figures: the log of one whose plugin writes nothing is read as ever', async () => {
    const sim = await fleet({ silent: 'env-a', settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await sim.pass(20 * MIN)
    assert.equal(sim.says(), 'studio ~25% · 50%')
    assert.ok(between(sim, isDiag('env-a')).every((gap) => gap <= 16) && between(sim, isLogs('env-a')).every((gap) => gap >= 59))
    await sim.mounted.deactivate()
  })

  test('is not of anybody once there is no item', async () => {
    for (const statusBar of ['all', 'local'] as const) {
      const sim = await fleet({ settings: { statusBar, [STATUS_BAR_HOSTS]: [{ id: 'env-b' }] } })
      await sim.pass(5 * MIN)
      assert.match(sim.says()!, /render-box/)
      await sim.set('statusBar', 'off')
      await sim.pass(12 * MIN)
      assert.ok(between(sim, isLogs('env-b')).every((gap) => gap >= 59), `${statusBar}: ${between(sim, isLogs('env-b'))}`)
      await sim.mounted.deactivate()
    }
  })

  test('is that of one that is over a limit too, while it takes the place of the rest', async () => {
    const sim = await fleet({ settings: { slowIntervalSeconds: 600 } })
    await sim.pass(5 * MIN)
    sim.cpu['env-b'] = 97
    await sim.pass(11 * MIN)
    assert.equal(sim.says(), 'render-box CPU 97%')
    sim.cpu['env-b'] = 30
    await sim.pass(21 * SEC)
    assert.equal(sim.says(), '10% · 50%', 'it does not go on saying it until the next one of the background')
    await sim.mounted.deactivate()
  })

  test('with all of them, is that of the one that works the most, and of who may take its place', async () => {
    const sim = await fleet({ settings: { statusBar: 'all' } })
    await sim.pass(10 * MIN)
    assert.equal(sim.says(), '4 hosts · render-box CPU 30%', 'one with only an estimate does not count')
    assert.ok(between(sim, isLogs('env-b')).every((gap) => gap <= 16) && between(sim, isLogs('env-a')).every((gap) => gap >= 59))
    sim.cpu['env-a'] = 80
    const from = sim.time.now()
    let took = 0
    await sim.pass(4 * MIN, ({ text }) => {
      if (!took && text === '4 hosts · studio CPU 80%') took = sim.time.now() - from
    })
    assert.ok(took >= MIN && took <= 2.5 * MIN, `${took / SEC} s`)
    // It goes: the next one is said as soon as that is known, and that it is off.
    sim.cpu['env-a'] = null
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.says(), sim.item().tone], ['3 of 4 hosts · render-box CPU 30%', 'neutral'])
    assert.match(sim.item().tooltip!, /^FleetStats \| studio: offline \| /)
    await sim.mounted.deactivate()
  })
})

test('the manifest has no setting for them, so Orca holds no update until somebody approves it', () => {
  const { contributes } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { key: string }[] } }
  assert.ok(!contributes.settings.some(({ key }) => key === STATUS_BAR_HOSTS))
})

test('the state of the panel does not say which hosts the status bar has', async () => {
  const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
  const { machines } = (await sim.ask('fleet.snapshot')) as FleetSnapshot
  assert.ok(machines.length > 0 && !JSON.stringify(machines).includes(STATUS_BAR_HOSTS))
  await sim.mounted.deactivate()
})
