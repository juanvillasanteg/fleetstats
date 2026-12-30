// A fleet for the tests of the status bar from end to end: the real wiring (src/monitor.ts) under Orca's mountWorker, with
// this computer, paired hosts with the plugin, one without it and one over SSH, on a clock that is moved by hand. Every host
// is invented.
import { mockHost, mountWorker } from 'orca/testing'
import { encodeBeacon } from '../src/beacon.ts'
import type { FleetSnapshot, LocalSample, SshProblem } from '../src/model.ts'
import { startMonitor, type Monitor, type WorkerOrca } from '../src/monitor.ts'
import { SshFailure } from '../src/ssh.ts'
import type { SshDeps } from '../src/ssh-hosts.ts'
import { STATUS_BAR, STATUS_BAR_HOSTS, type BarHost } from '../src/status-bar-shows.ts'
import { diagnosticsFor, envelope, errorResult, FakeCli, FakeTime, flush, localSample, machineOf, macMemory, okResult, timeoutResult } from './helpers.ts'

export const SEC = 1_000
export const MIN = 60 * SEC
const NAMES = { 'env-a': 'studio', 'env-b': 'render-box', 'env-c': 'plain-box' } as const
type Id = 'local' | keyof typeof NAMES | 'ssh-1'
export type Item = { visible: boolean; text?: string; tooltip?: string; tone?: string }
/** The settings with those hosts in the status bar. */
export const inStatusBar = (...hosts: BarHost[]) => ({ [STATUS_BAR]: 'local', [STATUS_BAR_HOSTS]: hosts })
/** What is kept of one that was chosen over SSH, which Orca does not have. */
export const OVER_SSH = { sshHosts: { rev: 1, hosts: { 'ssh-1': { alias: 'db', only: true, name: 'ssh-1' } } } }

type Options = {
  settings?: Record<string, unknown>
  storage?: Record<string, unknown>
  /** What the one over SSH calls itself. */
  overSshIs?: string
  /** One whose plugin writes nothing in its log, and how many copies of the plugin each has. */
  silent?: Id
  copies?: number
  /** Those that are a Mac, which says its own memory. */
  macs?: Id[]
  /** How busy some are at first. */
  loads?: Partial<Record<Id, number>>
  /** More hosts with the plugin: how busy each is, by its id, which is its name too. */
  more?: Record<string, number>
}

export async function fleet({ settings = {}, storage = {}, overSshIs = 'ssh-1', silent, copies = 1, macs = [], loads = {}, more = {} }: Options = {}) {
  const time = new FakeTime()
  /** How busy each is, null while it is off, and how they do not answer then. */
  const cpu: Record<string, number | null> = { local: 10, 'env-a': 20, 'env-b': 30, 'env-c': 40, 'ssh-1': 50, ...loads, ...more }
  const memory: Record<string, number> = {}
  const names: Record<string, string> = { ...NAMES, ...Object.fromEntries(Object.keys(more).map((id) => [id, id])) }
  const world = {
    hangs: false,
    /** Those that Orca has. */
    paired: Object.keys(names),
    /** How many of the next reads of its log go wrong. */
    noLog: {} as Record<string, number>,
    /** Why the one over SSH does not answer while it is off. */
    problem: 'no-answer' as SshProblem
  }
  const isMac = (id: string): boolean => macs.some((mac) => mac === id)
  const sample = (id: string): LocalSample =>
    localSample({ ...(isMac(id) && { macMemory: macMemory() }), t: time.now(), hostname: id === 'ssh-1' ? overSshIs : id, platform: isMac(id) ? 'darwin' : 'linux', cpu: { total: cpu[id] ?? 0, perCore: [cpu[id] ?? 0] }, memory: { total: 32 * 2 ** 30, free: 32 * 2 ** 30 * (1 - (memory[id] ?? 50) / 100) }, system: { net: null, disk: null, battery: null, gpu: { percent: 77 } } })
  const logs: Record<string, unknown[]> = Object.fromEntries(['env-a', 'env-b', ...Object.keys(more)].map((id) => [id, []]))
  let seq = 0
  const write = (): void => {
    seq += 1
    for (const [id, lines] of Object.entries(logs)) {
      if (cpu[id] !== null && id !== silent) lines.push({ ts: time.now(), level: 'info', line: encodeBeacon(sample(id), { run: `run-${id}`, seq, intervalMs: 5_000 }) })
      if (lines.length > 400) lines.splice(0, 200)
    }
  }
  time.setInterval(write, 5_000)
  write()
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: world.paired.map((id) => ({ id, name: names[id] })) }))
    const id = machineOf(args)
    if (cpu[id] === null) {
      if (!world.hangs) return errorResult('unreachable', 'no answer')
      return new Promise((resolve) => time.setTimeout(() => resolve(timeoutResult()), 15 * SEC))
    }
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now(), cores: 4, load1: 1, memoryPercent: memory[id] ?? 50 }))
    if (args[1] === 'list') return okResult(envelope({ plugins: id in logs ? Array.from({ length: copies }, (_, i) => ({ pluginKey: `${i ? 'local' : 'example'}.fleetstats`, status: 'running', isDev: i > 0 })) : [] }))
    if (args[1] === 'logs') {
      if ((world.noLog[id] ?? 0) > 0) {
        world.noLog[id]! -= 1
        return errorResult('timeout', 'no answer')
      }
      return okResult(envelope({ lines: logs[id]!.slice(-200) }))
    }
    return okResult(envelope(null))
  })
  const overSsh: number[] = []
  const reader = () => ({
    read: async () => {
      if (cpu['ssh-1'] === null) throw new SshFailure(world.problem, '')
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
    /** What the panel does with one of the settings. */
    set: async (key: string, value: unknown): Promise<void> => {
      await own.settings.set(key, value as never)
      await settle()
    },
    kept: (): Record<string, unknown> => host.data().settings,
    ask: (name: string, input?: unknown): Promise<unknown> => mounted.request(name as 'fleet.snapshot', input as never),
    /** The times of what was asked of a host since `from`. */
    reads: (what: (args: string[]) => boolean, from = 0): number[] => cli.calls.filter(({ args, at }) => at >= from && what(args)).map(({ at }) => at)
  }
}

/** A whole worker with a fleet that a test invents: what `cli` and `ssh` say, and `sample` of this computer, on a clock that
 *  is moved by hand; and what its panel can do. `prepare`: this computer is asked for a reading. */
export async function mountFleet({ time, cli, ssh, sample, prepare, platform, settings, storage }: Pick<Options, 'settings' | 'storage'> & { time: FakeTime; cli: FakeCli; ssh: SshDeps; sample: () => LocalSample; prepare?: () => void; platform: string }) {
  let last: LocalSample | null = null
  let monitor!: Monitor
  /** The alerts that have been shown. */
  const shown: { title: string; body: string }[] = []
  const host = mockHost({
    settings: settings as never,
    storage: storage as never,
    results: { 'notifications.show': ({ title, body }: { title: string; body: string }) => (shown.push({ title, body }), { delivered: true }) }
  })
  const mounted = await mountWorker({
    default: async (orca) => void (monitor = await startMonitor(orca, {
      now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout, wall: time.now,
      ssh,
      sampler: { ...(prepare && { prepare: async () => prepare() }), sample: () => (last = sample()), latest: () => last },
      resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: cli.run, stop: () => undefined }),
      localName: () => 'this one', runId: () => 'cafe01', platform
    })),
    deactivate: async () => monitor?.stop()
  }, { host })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await flush()
  }
  await settle()
  const ask = async <T>(what: string, input?: object): Promise<T> => {
    const answer = (await mounted.request(what as never, input as never)) as T
    await settle()
    return answer
  }
  const pass = async (ms: number, isOpen: boolean): Promise<void> => {
    for (let left = ms; left > 0; left -= SEC) {
      if (isOpen) await ask('fleet.heartbeat')
      time.advance(SEC)
      await settle()
    }
  }
  return {
    host, shown, ask,
    logs: () => mounted.logs,
    /** Time passes with the panel open, or closed. */
    look: (ms: number) => pass(ms, true),
    wait: (ms: number) => pass(ms, false),
    ids: async () => (await ask<FleetSnapshot>('fleet.snapshot')).machines.map(({ id }) => id).sort(),
    state: (id: string) => monitor.poller.stateOf(id),
    poller: () => monitor.poller,
    /** What the status bar says. */
    says: () => (host.callsOf('statusBar.update') as Item[]).at(-1)?.text,
    end: () => mounted.deactivate()
  }
}
