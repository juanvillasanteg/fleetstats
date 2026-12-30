// Local machine sampler: node:os, plus on a Mac its memory as Activity Monitor counts it
// (src/mac-memory.ts, one `vm_stat` and one `sysctl` per reading, read by `prepare()` just before
// each sample) and on Linux its cores (src/linux-cpus.ts). The core split, which needs `sysctl`, and the
// name of the processor are read once elsewhere (src/core-groups.ts, src/cpu-name.ts) and handed in.
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import type { AboutReader } from './about.ts'
import { groupsFit } from './core-groups.ts'
import { cpuNameOf } from './cpu-name.ts'
import { linuxCpus } from './linux-cpus.ts'
import { isWslRelease } from './linux-system.ts'
import type { HeldDiskIo } from './mac-system.ts'
import type { CoreGroup, LocalSample, MacMemory, MacSystem, NetCount } from './model.ts'
import { ownWslId } from './wsl-id.ts'

/** A Mac memory reading older than this (two sample intervals and a bit) is not attached. Until
 *  then, a sample whose own read failed carries the last one, marked with its age, so one failed
 *  read neither drops the figures nor reads as a new reading. */
export const MAC_MEMORY_MAX_AGE_MS = 12_000
/** A read that has not answered after this long is given up on, so the next sample starts a fresh
 *  one (each command has a 2 s timeout of its own; src/monitor.ts waits at most 3 s). */
export const PREPARE_DEADLINE_MS = 2_750
/** How long `prepare()` waits for the network, disk, GPU, battery and temperature reads, so that
 *  a sample carries this tick's reading and not the one before. They are quick (a file or a small
 *  command); past this they are left to finish on their own, and the sample takes what was read
 *  last. */
export const SYSTEM_WAIT_MS = 250

/** Reads a Mac's memory; src/mac-memory.ts's MacMemoryReader. */
export type MemoryReader = { read(): Promise<MacMemory | null> }
/** How long this computer's virtual machines have run, in ms, all added up. `set` is another number once one
 *  of them has gone: then how long they ran between two readings is not known. */
export type Guests = { ms: number; set: number }
/** How a panel is looking at a computer as it is read. `every`: how often it wants it, ms; absent while it does not
 *  show it. `power`: it goes by what powers this computer (Showing), whichever host it shows. */
export type Watched = { every?: number; power?: boolean }
/** Reads network, disk, GPU, battery and temperatures: src/mac-system.ts's MacSystemReader,
 *  src/linux-system.ts's LinuxSystemReader or src/win-system.ts's WindowsSystemReader. `refresh`
 *  runs what is due, more often for some parts while a panel is looking (`watched`);
 *  `snapshot` gives what is known now with its ages. On Windows a refresh calls `guests` as soon as it
 *  knows how long this computer's virtual machines have run, or with null if that is not known: with
 *  the answer of an earlier one, if that is still on its way. `netCount`: what the counters that the network's
 *  speed is worked out from said last. `diskRead`: the last read of the disk's traffic, another
 *  object each time. */
export type SystemReader = { refresh(watched?: Watched, guests?: (guests: Guests | null) => void): Promise<void>; snapshot(): MacSystem | null; netCount?(): NetCount | null; diskRead?(): HeldDiskIo | null }

/** In ms. `irq` is what it takes to serve interrupts; on Linux, those of software too (src/linux-cpus.ts). */
export type CpuTimes = { user: number; nice: number; sys: number; idle: number; irq: number }
export type CpuInfo = { model: string; times: CpuTimes }

/** What the sampler reads, so tests can feed it fixed numbers. */
export type OsSource = {
  cpus(): CpuInfo[]
  totalmem(): number
  freemem(): number
  /** Empty while it is not known. */
  loadavg(): number[]
  uptime(): number
  hostname(): string
  platform(): string
  arch(): string
  release(): string
  availableParallelism?(): number
  /** How long all the cores together have worked for the system, in ms, from one that does not say it of
   *  each: what `cpus` gives has it in `user` (a Mac over SSH, src/ssh-host.ts). */
  systemTime?(): number
  /** Of a WSL (src/wsl-id.ts). */
  wslId?(): string | null
  now(): number
}

let ownWsl: string | null = null

export const realOs: OsSource = {
  // `os.cpus()` is copied, to be read now: Orca runs the worker in Bun, where it reads nothing until something of
  // it is looked at. The first one, kept until there is another to compare it with, was of the same moment as
  // that other, and the CPU at 0. It can change how long it is too, as it is read, which `map` does not see.
  cpus: () => (os.platform() === 'linux' ? linuxCpus() : Array.from(os.cpus(), ({ model, times }) => ({ model, times: { ...times } }))),
  totalmem: () => os.totalmem(),
  freemem: () => os.freemem(),
  loadavg: () => os.loadavg(),
  uptime: () => os.uptime(),
  hostname: () => os.hostname(),
  platform: () => os.platform(),
  arch: () => os.arch(),
  release: () => os.release(),
  availableParallelism: () =>
    typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length,
  // It is the same for as long as this runs.
  wslId: () => (ownWsl ??= os.platform() === 'linux' && isWslRelease(os.release()) ? ownWslId() : null),
  now: () => Date.now()
}

function finite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function busyAndTotal(times: CpuTimes, platform: string): { busy: number; total: number; system: number } {
  const idle = finite(times.idle)
  // On Windows Node's `sys` is kernel time less idle time, which already holds interrupt time
  // (libuv: KernelTime - IdleTime), so adding `irq` would count it twice.
  const irq = platform === 'win32' ? 0 : finite(times.irq)
  const system = finite(times.sys) + irq
  const busy = finite(times.user) + finite(times.nice) + system
  return { busy, total: busy + idle, system }
}

/**
 * Percent busy per core between two `os.cpus()` readings; null when they cannot be compared.
 *
 * `elapsedMs` is the time between the two readings. Only Linux uses it: a core's time waiting for
 * disk and what a hypervisor takes are not in its times there (src/linux-cpus.ts), which can add up
 * to much less than the time that passed, and dividing by their sum alone would read a core that
 * mostly waited for disk as busy. A core's total is never taken as less than the time that passed.
 *
 * `system` is how much of `total` was the system's own work, interrupts included. The rest is of the
 * programs, at whatever priority (Linux and macOS count the ones with a low one apart, as `nice`), and
 * of those that run in a virtual machine: Linux counts it so, but Windows counts it as its own work, so
 * that WSL 2 would be most of it. `guestMs` is how long that was; with null it is not known, and neither
 * is `system`. What macOS does with it has not been seen. What is left out on Linux is in neither
 * part. `systemMs` is the system's time, where the cores do not say it.
 */
export function cpuDelta(
  previous: readonly CpuInfo[],
  current: readonly CpuInfo[],
  options: { platform?: string; elapsedMs?: number | null; systemMs?: number; guestMs?: number | null } = {}
): { total: number; perCore: number[]; system?: number } | null {
  const platform = options.platform ?? ''
  const elapsed = platform === 'linux' && typeof options.elapsedMs === 'number' && Number.isFinite(options.elapsedMs) ? options.elapsedMs : 0
  if (previous.length === 0 || previous.length !== current.length) {
    return null
  }
  const perCore: number[] = []
  let busySum = 0
  let totalSum = 0
  let systemSum = 0
  for (let i = 0; i < current.length; i += 1) {
    const before = busyAndTotal(previous[i]!.times, platform)
    const after = busyAndTotal(current[i]!.times, platform)
    const total = Math.max(after.total - before.total, elapsed)
    const busy = after.busy - before.busy
    if (total <= 0 || busy < 0) {
      perCore.push(0)
      continue
    }
    busySum += busy
    totalSum += total
    systemSum += after.system - before.system
    perCore.push(clampPercent((busy / total) * 100))
  }
  const share = (ms: number): number => (totalSum > 0 ? clampPercent((ms / totalSum) * 100) : 0)
  const { systemMs = systemSum, guestMs = 0 } = options
  // Counters that are not read at the same moment can say a little more than there was, or less than none.
  return { total: share(busySum), perCore, ...(guestMs !== null && { system: share(Math.min(systemMs - guestMs, busySum)) }) }
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.min(100, Math.max(0, value))
}

/** The cores at a moment. */
type Times = {
  cpus: CpuInfo[]
  /** On the monotonic clock. */
  at: number
  /** What `systemTime` said. */
  system: number
  /** What the virtual machines had run; null if not known. */
  guests: Guests | null
}

/**
 * Keeps the previous `os.cpus()` reading so each `sample()` reports CPU since the last one.
 *
 * On Windows, telling the system's part takes how long the virtual machines have run at the start of that time
 * and at its end. A reading does not wait for an answer that comes late: it has its total and no more. The next
 * one is of the time since that answer came, and not of all since the last reading, for it to have both.
 */
export class LocalSampler {
  private readonly source: OsSource
  private readonly memory: MemoryReader | null
  private readonly system: SystemReader | null
  private readonly about: AboutReader | null
  private readonly mono: () => number
  /** That of the last sample. */
  private diskRead: HeldDiskIo | null = null
  private readonly later: (fn: () => void, ms: number) => unknown
  private readonly cancel: (handle: unknown) => void
  private previous: Times
  /** The same for the next sample, taken as soon as `prepare` was told of the virtual machines. */
  private taken: Times | null = null
  /** The same since the last sample, when that was told too late for it. */
  private late: Times | null = null
  private last: LocalSample | null = null
  private coreGroups: CoreGroup[] | null = null
  private cpuName = ''
  /** The last good reading, and whether the next sample is the first to carry it. */
  private mac: { value: MacMemory; at: number; fresh: boolean } | null = null
  private reading: Promise<void> | null = null
  private readingSince = 0
  private generation = 0

  /** `memory` reads a Mac's memory (null elsewhere); `mono` is a monotonic clock in ms; `timers`
   *  are for the reads' deadlines (test seams); `system` reads network, disk, GPU, battery and
   *  temperatures (null on a platform without a reader), started with each prepare() and waited
   *  for SYSTEM_WAIT_MS at most; `about` reads what the computer is, once, after the first sample. */
  constructor(
    source: OsSource = realOs,
    memory: MemoryReader | null = null,
    mono: () => number = () => performance.now(),
    timers: { setTimeout?: (fn: () => void, ms: number) => unknown; clearTimeout?: (handle: unknown) => void } = {},
    system: SystemReader | null = null,
    about: AboutReader | null = null
  ) {
    this.source = source
    this.memory = memory
    this.system = system
    this.about = about
    this.mono = mono
    this.later = timers.setTimeout ?? ((fn, ms) => setTimeout(fn, ms).unref?.())
    this.cancel = timers.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.previous = this.readTimes(null)
  }

  latest(): LocalSample | null {
    return this.last
  }

  /** Reads the Mac's memory for the next `sample()`; resolves once it has (at once without a
   *  reader). A read still running is joined, not started again, until PREPARE_DEADLINE_MS: then
   *  it is given up on (what it answers later is dropped) and the next call starts a fresh one. A
   *  failed read keeps the last good reading for `sample()` to carry. Never rejects. */
  prepare(watched: Watched = {}): Promise<void> {
    const system = this.systemRead(watched)
    const memory = this.memoryRead()
    return memory === null ? system : Promise.all([memory, system]).then(() => undefined)
  }

  /** Starts the optional reads (network, disk, GPU, battery) and waits for them at most
   *  SYSTEM_WAIT_MS: the memory reading, and so the beacon and this computer's alerts, are never
   *  held up longer than that by a slow one. sample() takes what they last read, with its age. */
  private systemRead(watched: Watched): Promise<void> {
    this.taken = null
    if (!this.system) return Promise.resolve()
    let waiting = true
    let refresh: Promise<void>
    try {
      refresh = this.system.refresh(watched, (guests) => {
        if (waiting) this.taken = this.readTimes(guests)
        else if (guests !== null) this.late = this.readTimes(guests)
      }).catch(() => undefined)
    } catch {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const done = (): void => {
        waiting = false
        this.cancel(handle)
        resolve()
      }
      const handle = this.later(done, SYSTEM_WAIT_MS)
      void refresh.then(done)
    })
  }

  /** The Mac's memory read `prepare()` waits for; null without a reader. */
  private memoryRead(): Promise<void> | null {
    if (!this.memory) return null
    // A read older than the deadline on this sampler's own clock is given up on here too, should
    // its timer not have fired (a host that froze timers, say).
    if (this.reading && this.mono() - this.readingSince >= PREPARE_DEADLINE_MS) {
      this.generation += 1
      this.reading = null
    }
    if (this.reading) return this.reading
    const reader = this.memory
    const generation = ++this.generation
    this.readingSince = this.mono()
    this.reading = new Promise<void>((resolve) => {
      let handle: unknown = null
      const done = (): void => {
        if (generation !== this.generation || this.reading === null) return
        this.cancel(handle)
        this.reading = null
        resolve()
      }
      handle = this.later(() => {
        if (generation !== this.generation) return
        this.generation += 1 // what this read answers from now on is dropped
        this.reading = null
        resolve()
      }, PREPARE_DEADLINE_MS)
      void (async () => {
        try {
          const value = await reader.read()
          if (generation === this.generation && value) this.mac = { value, at: this.mono(), fresh: true }
        } catch {
          // A failed read: the last good one stays, to be carried while it is young enough.
        }
        done()
      })()
    })
    return this.reading
  }

  /** How the cores split by kind, once known. Ignored by any reading it does not fit. */
  setCoreGroups(groups: CoreGroup[] | null): void {
    this.coreGroups = groups
  }

  /** What the processor is called, for where its cores do not say it (src/cpu-name.ts). */
  setCpuName(name: string): void {
    this.cpuName = name
  }

  sample(): LocalSample {
    const src = this.source
    const times = this.taken ?? this.readTimes(null)
    const { cpus, at, system, guests } = times
    const { previous, late } = this
    // Not if that leaves out most of the time.
    const before = late && guests !== null && at - late.at >= (at - previous.at) / 2 ? late : previous
    // Without cores there is nothing to compare the next ones with: they are, with those of before.
    if (cpus.length > 0) this.previous = times
    this.taken = this.late = null
    const platform = String(src.platform() ?? '')
    const ran = guests && guests.set === before.guests?.set ? guests.ms - before.guests.ms : null
    const guestMs = platform === 'win32' ? ran : 0
    const delta = cpuDelta(before.cpus, cpus, { platform, elapsedMs: at - before.at, guestMs, ...(src.systemTime && { systemMs: system - before.system }) })
    const load = src.loadavg()
    const total = Math.max(0, finite(src.totalmem()))
    const cores = cpus.length > 0 ? cpus.length : Math.max(1, finite(src.availableParallelism?.(), 1))
    const sample: LocalSample = {
      t: src.now(),
      hostname: String(src.hostname() ?? ''),
      platform,
      arch: String(src.arch() ?? ''),
      release: String(src.release() ?? ''),
      cpuModel: cpuNameOf(cpus[0]?.model) || this.cpuName,
      cores,
      uptimeSec: Math.max(0, Math.round(finite(src.uptime()))),
      cpu: delta,
      memory: { total, free: Math.min(total, Math.max(0, finite(src.freemem()))) },
      load: load.length > 0 ? [finite(load[0]), finite(load[1]), finite(load[2])] : [NaN, NaN, NaN],
      coreGroups: delta && groupsFit(this.coreGroups, delta.perCore.length) ? this.coreGroups : null
    }
    const mac = this.mac
    if (mac) {
      const age = Math.max(0, this.mono() - mac.at)
      if (age > MAC_MEMORY_MAX_AGE_MS) {
        this.mac = null
      } else if (mac.fresh) {
        sample.macMemory = mac.value
        mac.fresh = false
      } else {
        // Carried: this sample's own read failed. Every figure is that much older than it was.
        const carried = Math.round(age)
        sample.macMemory = { ...mac.value, ageMs: (mac.value.ageMs ?? 0) + carried, pressureAgeMs: (mac.value.pressureAgeMs ?? 0) + carried }
      }
    }
    if (this.system) {
      let system: MacSystem | null = null
      try {
        system = this.system.snapshot()
      } catch {
        system = null
      }
      if (system) sample.system = system
      const netCount = this.system.netCount?.()
      if (netCount) sample.netCount = netCount
      const diskRead = this.system.diskRead?.() ?? null
      if (diskRead && diskRead !== this.diskRead) sample.diskOverMs = diskRead.over
      this.diskRead = diskRead
    }
    const wslId = src.wslId?.()
    if (wslId) sample.wslId = wslId
    if (this.about?.value) sample.about = this.about.value
    this.about?.look()
    this.last = sample
    return sample
  }

  private readTimes(guests: Guests | null): Times {
    return { cpus: this.readCpus(), at: this.mono(), system: this.source.systemTime?.() ?? 0, guests }
  }

  private readCpus(): CpuInfo[] {
    try {
      const list = this.source.cpus()
      return Array.isArray(list) ? list : []
    } catch {
      return []
    }
  }
}
