// Shared test doubles: a fake clock with timers, a scriptable fake Orca CLI and sample builders. And
// what waits for a real process.
// Every value here is invented.
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { mock } from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { encodeBeacon } from '../src/beacon.ts'
import type { CommandResult, CommandRunner } from '../src/cli.ts'
import type { LocalSample, MacMemory } from '../src/model.ts'
import type { SmiChild, StartSmi } from '../src/nvidia-smi.ts'
import type { Watched } from '../src/sampler.ts'
import { isListed } from '../src/start.ts'

const GIB = 2 ** 30

/** What a reader is told while a panel shows its computer, at the usual pace, and while none does. */
export const onScreen = (is = true): Watched => (is ? { every: 2_000 } : {})

/** When this computer is read from one moment to another, as src/monitor.ts does: every 5 s for the paired hosts and, with
 *  a panel at a faster pace (`every`), that long after the last one too. No timer is on time: each comes up to 30 ms late, or
 *  a few early, and the one for the paired hosts at a pace of a second comes 0.9 s after the last. */
export function readingTimes(from: number, to: number, every = Infinity): number[] {
  const chance = dice(5)
  const times: number[] = []
  let line = from
  for (let t = from; t < to; ) {
    times.push(t)
    if (t === line) line = from + Math.round((line - from) / 5_000 + 1) * 5_000 + chance(30)
    t = Math.min(line, t + every - 5 + chance(35))
  }
  return times
}

/** An invented Mac's memory reading: 16 GB, 12.5 GB of it in use, 1 GB of swap, pressure normal. */
export function macMemory(overrides: Partial<MacMemory> = {}): MacMemory {
  return {
    total: 16 * GIB,
    used: 12.5 * GIB,
    app: 7 * GIB,
    wired: 2.5 * GIB,
    compressed: 3 * GIB,
    cached: 2 * GIB,
    files: 1.5 * GIB,
    swapUsed: GIB,
    swapTotal: 2 * GIB,
    pressure: 'normal',
    availablePercent: 55,
    pageSize: 16_384,
    swapInsPerSec: 0,
    swapOutsPerSec: 0,
    sustainedSwapOutsPerSec: null,
    ...overrides
  }
}

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
}

export function fixtureText(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
}

/** A clock and timers that only move when told to. */
export class FakeTime {
  t: number
  private nextId = 1
  private timers = new Map<number, { at: number; fn: () => void; every: number | null }>()

  constructor(start = 1_800_000_000_000) {
    this.t = start
  }

  now = (): number => this.t

  setTimeout = (fn: () => void, ms: number): unknown => this.add(fn, ms, null)
  setInterval = (fn: () => void, ms: number): unknown => this.add(fn, ms, ms)
  clearTimeout = (handle: unknown): void => {
    this.timers.delete(handle as number)
  }
  clearInterval = (handle: unknown): void => {
    this.timers.delete(handle as number)
  }

  get pending(): number {
    return this.timers.size
  }

  /** Moves the clock forward, firing timers in time order. */
  advance(ms: number): void {
    const end = this.t + ms
    for (;;) {
      let nextId = -1
      let next: { at: number; fn: () => void; every: number | null } | null = null
      for (const [id, timer] of this.timers) {
        if (timer.at <= end && (!next || timer.at < next.at)) {
          next = timer
          nextId = id
        }
      }
      if (!next) break
      this.t = Math.max(this.t, next.at)
      if (next.every === null) this.timers.delete(nextId)
      else next.at += next.every
      next.fn()
    }
    this.t = end
  }

  private add(fn: () => void, ms: number, every: number | null): number {
    const id = this.nextId++
    this.timers.set(id, { at: this.t + Math.max(0, ms), fn, every })
    return id
  }
}

export function okResult(stdout: string, durationMs = 300): CommandResult {
  return { code: 0, stdout, stderr: '', timedOut: false, truncated: false, durationMs, spawnError: null }
}

export function envelope(result: unknown, meta: Record<string, unknown> = {}): string {
  return JSON.stringify({ id: 'req', ok: true, result, _meta: meta })
}

export function errorResult(code: string, message: string): CommandResult {
  return {
    code: 1,
    stdout: JSON.stringify({ id: 'req', ok: false, error: { code, message } }),
    stderr: '',
    timedOut: false,
    truncated: false,
    durationMs: 300,
    spawnError: null
  }
}

export function timeoutResult(): CommandResult {
  return { code: null, stdout: '', stderr: '', timedOut: true, truncated: false, durationMs: 15_000, spawnError: null }
}

/** Which machine a CLI call is about: the `--environment` value, or `local`. The environment
 *  and host lists read this machine's pairing store and are about no machine in particular. */
export function machineOf(args: readonly string[]): string {
  if (args[0] === 'environment' || args[0] === 'host') return '(pairing store)'
  const index = args.indexOf('--environment')
  return index === -1 ? 'local' : (args[index + 1] ?? 'local')
}

export type Reply = CommandResult | Promise<CommandResult>

/**
 * A fake Orca CLI. `respond` decides each answer; with `hold` set, calls wait until `release()`,
 * so tests can see what runs at the same time.
 */
export class FakeCli {
  calls: { args: string[]; at: number }[] = []
  maxInFlight = 0
  maxPerMachine = 0
  hold = false
  private inFlight = 0
  private perMachine = new Map<string, number>()
  private waiting: (() => void)[] = []
  private readonly time: FakeTime
  respond: (args: string[]) => Reply

  constructor(time: FakeTime, respond: (args: string[]) => Reply) {
    this.time = time
    this.respond = respond
  }

  run: CommandRunner = async (args) => {
    const list = [...args]
    // The real one is refused before it starts, and answers as if there were no Orca.
    if (!isListed('/opt/orca/orca', list)) throw new Error(`src/programs.ts does not list: orca ${list.join(' ')}`)
    this.calls.push({ args: list, at: this.time.now() })
    const machine = machineOf(list)
    this.inFlight += 1
    this.perMachine.set(machine, (this.perMachine.get(machine) ?? 0) + 1)
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)
    this.maxPerMachine = Math.max(this.maxPerMachine, this.perMachine.get(machine)!)
    try {
      if (this.hold) await new Promise<void>((resolve) => this.waiting.push(resolve))
      return await this.respond(list)
    } finally {
      this.inFlight -= 1
      this.perMachine.set(machine, this.perMachine.get(machine)! - 1)
    }
  }

  /** Lets every held call answer. */
  release(): void {
    const waiting = this.waiting
    this.waiting = []
    for (const resolve of waiting) resolve()
  }

  get held(): number {
    return this.waiting.length
  }

  count(predicate: (args: string[]) => boolean): number {
    return this.calls.filter((c) => predicate(c.args)).length
  }
}

export const isDiag = (machine: string) => (args: string[]) => args[0] === 'diagnostics' && machineOf(args) === machine
export const isLogs = (machine: string) => (args: string[]) => args[0] === 'plugin' && args[1] === 'logs' && machineOf(args) === machine
export const isEnvList = (args: string[]) => args[0] === 'environment'

/** Lets queued promise callbacks run, and all that they queue: twice, as the first may come before
 *  them. Not with `setImmediate`: the simulations come here hundreds of thousands of times, and a turn
 *  of the event loop takes a Mac with an Intel processor some 0.3 ms. What comes from outside, a
 *  program or a file, is not waited for. */
export async function flush(): Promise<void> {
  for (let i = 0; i < 2; i += 1) await new Promise<void>((resolve) => process.nextTick(resolve))
}

/** The name of everything a panel can ask of the worker: for a test that asks for it all, a request that is added is
 *  one more. */
export const panelRequests = (): string[] => [...readFileSync(new URL('../src/protocol.ts', import.meta.url), 'utf8').matchAll(/'(fleet\.\w+)': \{ input/g)].map(([, name]) => name!)

/** The time from each to the next. */
export const gaps = (times: readonly number[]): number[] => times.slice(1).map((t, i) => t - times[i]!)

/** Whole numbers under the one asked for that look random, and are the same every time. By the high bits:
 *  the low ones go round in a few turns, and one roll would tell the next. */
export function dice(seed: number): (under: number) => number {
  let state = seed
  return (under) => Math.floor(((state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0) / 2 ** 32) * under)
}

/** What a promise has given by now; null if it is still waiting for something. */
export const answered = <T>(promise: Promise<T>): Promise<T | null> => Promise.race([promise, flush().then(() => null)])

/** The time of a test, which goes on only when it says so. */
type StoppedTime = {
  /** Lets `ms` pass, a `step` at a time. */
  pass(ms: number, step?: number): Promise<void>
  /** What comes of `promise`, with as much time as it needs. */
  through<T>(promise: Promise<T>): Promise<T>
}

/** Runs `use` with the time of this computer stopped, for what cannot be given a FakeTime. One at a
 *  time: it replaces what the whole process shares. Real programs go on meanwhile, so with no time
 *  passed none can be late, however slow this computer is: what they answer is waited for with `come`, or
 *  before each step of the time where `settled` waits for them. */
export async function inStoppedTime(use: (time: StoppedTime) => Promise<void>, settled: () => Promise<void> = flush): Promise<void> {
  // Whole, or what is added to it is rounded, and a minute can come out as a little less.
  let now = Math.ceil(performance.now())
  const clock = mock.method(performance, 'now', () => now)
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  // What is under way goes as far as it can before each step: what comes at once takes no time.
  const pass = async (ms: number, step = 50): Promise<void> => {
    await settled()
    for (let left = ms; left > 0; left -= step) {
      now += step
      mock.timers.tick(step)
      await settled()
    }
  }
  const through = async <T>(promise: Promise<T>): Promise<T> => {
    let over = false
    const end = (): void => void (over = true)
    promise.then(end, end)
    await settled()
    for (let i = 0; i < 600 && !over; i += 1) await pass(100, 100)
    if (!over) throw new Error('it has not ended in a minute')
    return promise
  }
  try {
    await use({ pass, through })
  } finally {
    // What it has closed ends in this time: Node takes a timer of the next one away when one of this is cleared there.
    await flush()
    mock.timers.reset()
    clock.mock.restore()
  }
}

/** What works on a text is given a long one, and as much again in sixteen short ones. What looks at a text once
 *  takes the same with both; what looks at all of it again from each place, sixteen times as long with the
 *  long one. That holds on any computer, and a limit of time does not. */
const PIECES = 16
const TOO_MANY = 4
/** The steps in which Windows counts what a thread has worked, in ms. */
const STEP = 16

/** For how long this thread works at `run`, in ms: not what it waits while a busy computer does something else. */
async function worked(run: () => unknown): Promise<number> {
  const before = process.threadCpuUsage()
  await run()
  const { user, system } = process.threadCpuUsage(before)
  return (user + system) / 1_000
}

/** What is wrong with how `run` grows up to `size`, if something is. Of less than `least` ms nothing has to be
 *  said. It has to be so ten times: once can be the runtime, which compiles it or tidies its memory. */
export async function growsTooFast(run: (size: number) => unknown, size: number, least = TOO_MANY * STEP): Promise<string | undefined> {
  let long = Number.POSITIVE_INFINITY
  let short = Number.POSITIVE_INFINITY
  for (let i = 0; i < 10; i += 1) {
    long = Math.min(long, await worked(() => run(size)))
    if (long < least) return undefined
    short = Math.min(short, await worked(async () => {
      for (let i = 0; i < PIECES; i += 1) await run(size / PIECES)
    }))
    if (long <= TOO_MANY * Math.max(short, STEP)) return undefined
  }
  return `it takes ${Math.round(long)} ms, and ${Math.round(short)} in ${PIECES} pieces`
}

/** False if the process is gone. Signal 0 only asks. */
export function signal(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    return process.kill(pid, name)
  } catch {
    return false
  }
}

/** Whether a process is running. One that has ended and nobody has asked about (Z) is not: some
 *  containers leave them so. */
export function alive(pid: number): boolean {
  if (!signal(pid, 0)) return false
  if (process.platform !== 'linux') return true
  try {
    return !/\) Z [^)]*$/.test(readFileSync(`/proc/${pid}/stat`, 'utf8'))
  } catch {
    return false
  }
}

/** Whether something outside, a process or a file, comes to be so, however long a busy computer needs:
 *  only what is broken takes this long. It is looked at every so many ms of the real time, also while
 *  a test has it stopped. */
export async function until(so: () => boolean | Promise<boolean>, every = 10): Promise<boolean> {
  for (const end = Date.now() + 60_000; !(await so()); await setTimeout(every)) if (Date.now() > end) return false
  return true
}

/** What comes of `promise`, which waits for something outside. What has no limit of its own, or has it stopped, ends
 *  here when it is broken, as with `until`. */
export async function come<T>(promise: Promise<T>): Promise<T> {
  let over = false
  const end = (): void => void (over = true)
  promise.then(end, end)
  if (!(await until(() => over))) throw new Error('it has not ended in a minute')
  return promise
}

/** Whether a process that was told to end does. One that does not is ended here. */
export const gone = async (pid: number): Promise<boolean> => (await until(() => !alive(pid), 25)) || !signal(pid, 'SIGKILL')

/** Runs `use` as if this computer were in another time zone. */
export async function inZone(zone: string, use: () => void | Promise<void>): Promise<void> {
  const own = process.env.TZ
  process.env.TZ = zone
  try {
    await use()
  } finally {
    if (own === undefined) delete process.env.TZ
    else process.env.TZ = own
  }
}

/** Orca's two files for a plugin, and how many times each was written. */
export function fakeStore(storage: Record<string, unknown> = {}, settings: Record<string, unknown> = {}) {
  const files = { storage, settings }
  const writes = { storage: 0, settings: 0 }
  /** What Orca cannot do for a moment with each. */
  const refuses: Record<keyof typeof files, false | 'reading' | 'writing' | 'both'> = { storage: false, settings: false }
  const api = (name: keyof typeof files) => ({
    get: async (key: string) => {
      if (refuses[name] && refuses[name] !== 'writing') throw new Error('busy')
      return structuredClone(files[name][key]) ?? null
    },
    set: async (key: string, value: unknown) => {
      if (refuses[name] && refuses[name] !== 'reading') throw new Error('busy')
      writes[name] += 1
      files[name][key] = JSON.parse(JSON.stringify(value))
    }
  })
  return { files, writes, refuses, store: { storage: api('storage'), settings: api('settings') } as never }
}

export function localSample(overrides: Partial<LocalSample> = {}): LocalSample {
  return {
    t: 1_800_000_000_000,
    hostname: 'test-host',
    platform: 'linux',
    arch: 'x64',
    release: '6.1.0-test',
    cpuModel: 'Example CPU 8-Core',
    cores: 4,
    uptimeSec: 3_600,
    cpu: { total: 42.5, perCore: [40, 45, 41.2, 43.8] },
    memory: { total: 16 * 2 ** 30, free: 4 * 2 ** 30 },
    load: [1.5, 1.25, 1],
    ...overrides
  }
}

export function diagnosticsFor(options: {
  collectedAt: number
  load1?: number
  cores?: number
  memoryPercent?: number
  runtimeId?: string
  workspaces?: { id: string; name: string; repo: string; cpu: number; memory: number }[]
  /** How Orca measured available memory: `memory-pressure` on a Mac. `proc-meminfo` when not given. */
  memorySource?: string
}): string {
  const total = 32 * 2 ** 30
  const percent = options.memoryPercent ?? 40
  const used = Math.round((total * percent) / 100)
  return envelope(
    {
      app: { cpu: 4, memory: 600_000_000, main: { cpu: 1, memory: 1 }, renderer: { cpu: 2, memory: 1 }, other: { cpu: 1, memory: 1 }, history: [] },
      worktrees: (options.workspaces ?? []).map((w) => ({
        worktreeId: w.id,
        worktreeName: w.name,
        repoId: 'repo',
        repoName: w.repo,
        cpu: w.cpu,
        memory: w.memory,
        sessions: [],
        history: []
      })),
      host: {
        totalMemory: total,
        freeMemory: 2 ** 30,
        availableMemory: total - used,
        availableMemorySource: options.memorySource ?? 'proc-meminfo',
        usedMemory: used,
        memoryUsagePercent: percent,
        cpuCoreCount: options.cores ?? 8,
        loadAverage1m: options.load1 ?? 2
      },
      processMemoryMetric: 'rss',
      totalCpu: 10,
      totalMemory: 1_000_000_000,
      collectedAt: options.collectedAt
    },
    { runtimeId: options.runtimeId ?? 'rt-remote' }
  )
}

/** A `plugin logs` answer holding beacons written every `intervalMs` up to `lastT`. */
export function beaconLogs(options: {
  key: string
  lastT: number
  count: number
  intervalMs?: number
  run?: string
  platform?: string
  cpu?: number
  noise?: boolean
}): string {
  const interval = options.intervalMs ?? 5_000
  const lines: { ts: number; level: string; line: string }[] = []
  if (options.noise) lines.push({ ts: options.lastT - 1, level: 'error', line: '[frame] panel/view.mjs:1 something went wrong' })
  for (let i = options.count - 1; i >= 0; i -= 1) {
    const t = options.lastT - i * interval
    const line = encodeBeacon(
      localSample({ t, platform: options.platform ?? 'linux', cpu: { total: options.cpu ?? 30, perCore: [30, 30, 30, 30] } }),
      { run: options.run ?? 'run-a', seq: options.count - i, intervalMs: interval }
    )!
    lines.push({ ts: t + 3, level: 'info', line })
  }
  return envelope({ pluginKey: options.key, lines, cursor: 'abc:1' })
}

/** Has `put` write what the files of a Linux computer say of its GPUs. */
export function gpuFiles(put: (path: string, text: string) => void) {
  return {
    /** AMD's card `n`, whose sensor is hwmon `n + 1`. */
    amd(n: number, gib: number, percent: number | null, celsius: number, status = 'active'): void {
      const device = `/sys/class/drm/card${n}/device`
      const hwmon = `/sys/class/hwmon/hwmon${n + 1}`
      put(`${device}/power/runtime_status`, `${status}\n`)
      put(`${device}/mem_info_vram_total`, `${gib * 2 ** 30}\n`)
      put(`${device}/gpu_busy_percent`, `${percent ?? ''}\n`)
      put(`${device}/hwmon/hwmon${n + 1}/name`, 'amdgpu\n')
      put(`${hwmon}/name`, 'amdgpu\n')
      put(`${hwmon}/temp1_input`, `${celsius * 1000}\n`)
      put(`${hwmon}/device/power/runtime_status`, `${status}\n`)
    },
    /** NVIDIA's on that bus. */
    nvidia(bus: string, status = 'active'): void {
      put('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  999.99\n')
      put(`/proc/driver/nvidia/gpus/0000:${bus}:00.0/information`, 'Model: \t\t Example\n')
      put(`/sys/bus/pci/devices/0000:${bus}:00.0/power/runtime_status`, `${status}\n`)
    }
  }
}

/** Runs a script of `osascript` for real, with what that has and with the `functions` that are asked, which are
 *  made up: its numbers go in and out in buffers. */
export function inOsascript(functions: Record<string, unknown>) {
  const data = (b: Buffer): object => ({ mutableBytes: b, base64EncodedStringWithOptions: () => b.toString('base64'), get mutableCopy() { return data(Buffer.from(b)) } })
  const $ = Object.assign((text: string) => text, {
    NSData: { alloc: { initWithBase64EncodedStringOptions: (text: string) => data(Buffer.from(text, 'base64')) } },
    NSMutableData: { dataWithLength: (size: number) => data(Buffer.alloc(size)) },
    NSString: { alloc: { initWithDataEncoding: (text: Buffer | null) => text?.toString('utf8') ?? '' } },
    IOServiceMatching: (name: string) => name,
    ...functions
  })
  return (script: string, ...args: unknown[]): string => runInNewContext(`${script}\nrun`, { $, ObjC: { import: () => undefined, bindFunction: () => undefined, unwrap: (value: unknown) => value } })(...args) as string
}

/** An invented nvidia-smi that stays, and says and does what it is told to. */
export class FakeSmi extends EventEmitter {
  pid: number | undefined = 4242
  readonly stdout = Object.assign(new EventEmitter(), { setEncoding() {} })
  isAlive = true
  /** What it was told to end with. It does so a moment later, unless it is `deaf`. */
  signals: unknown[] = []
  deaf = false

  says(text: string): void {
    this.stdout.emit('data', text)
  }

  ends(): void {
    if (!this.isAlive) return
    this.isAlive = false
    this.emit('exit', 0, null)
  }

  kill(signal: unknown): boolean {
    this.signals.push(signal)
    if (!this.deaf) process.nextTick(() => this.ends())
    return true
  }
}

/** Those that have been started, when `now` was that, and how. Never two at once: with one still there, it fails. */
export function smiStarter(now: () => number) {
  const made: { smi: FakeSmi; at: number; file: string; every: number; args: readonly string[]; env: Record<string, string> }[] = []
  const start: StartSmi = (file, args, env) => {
    if (made.some(({ smi }) => smi.isAlive)) throw new Error('two at once')
    if (!isListed(file, args)) throw new Error(`src/programs.ts does not list: ${file} ${args.join(' ')}`)
    const smi = new FakeSmi()
    made.push({ smi, at: now(), file, every: Number(args.at(-1)), args, env })
    return smi as unknown as SmiChild
  }
  /** The one there is now, if any. */
  const running = (): FakeSmi | undefined => made.find(({ smi }) => smi.isAlive)?.smi
  return { made, start, running }
}
