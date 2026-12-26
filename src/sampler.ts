// Local machine sampler: node:os, plus on a Mac its memory as Activity Monitor counts it
// (src/mac-memory.ts, one `vm_stat` and one `sysctl` per reading, read by `prepare()` just before
// each sample). The core split, which needs `sysctl`, and the name of a processor that Node does not
// know are read once elsewhere (src/core-groups.ts, src/cpu-name.ts) and handed in.
import os from 'node:os'
import { performance } from 'node:perf_hooks'
import { groupsFit } from './core-groups.ts'
import { cpuNameOf } from './cpu-name.ts'
import type { CoreGroup, LocalSample, MacMemory, MacSystem } from './model.ts'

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

/** How long after it was last known how long the virtual machines have run a reading may still go by that:
 *  the longest that there is between two readings, and the wait. Then nobody knows it any more. */
export const GUESTS_MAX_AGE_MS = 7_000

/** Reads a Mac's memory; src/mac-memory.ts's MacMemoryReader. */
export type MemoryReader = { read(): Promise<MacMemory | null> }
/** Reads network, disk, GPU, battery and temperatures: src/mac-system.ts's MacSystemReader,
 *  src/linux-system.ts's LinuxSystemReader or src/win-system.ts's WindowsSystemReader. `refresh`
 *  runs what is due, more often for some parts while a panel shows the machine (`watched`);
 *  `snapshot` gives what is known now with its ages. On Windows, `listener` is told with each refresh, as
 *  soon as it is known, how long this computer's virtual machines have run, in ms, or null if nobody knows:
 *  once for two of them when the second begins before that. */
export type SystemReader = { refresh(watched?: boolean): Promise<void>; snapshot(): MacSystem | null; onGuests?(listener: (ms: number | null) => void): void }

export type CpuTimes = { user: number; nice: number; sys: number; idle: number; irq: number }
export type CpuInfo = { model: string; times: CpuTimes }

/** What the sampler reads, so tests can feed it fixed numbers. */
export type OsSource = {
  cpus(): CpuInfo[]
  totalmem(): number
  freemem(): number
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
  now(): number
}

export const realOs: OsSource = {
  cpus: () => os.cpus(),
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
 * `elapsedMs` is the time between the two readings. Only Linux uses it: Node leaves a core's time
 * waiting for disk, serving soft interrupts and taken by a hypervisor out of `os.cpus()` there, so
 * the times it does give can add up to much less than the time that passed, and dividing by their
 * sum alone would read a core that mostly waited for disk as busy. A core's total is never taken
 * as less than the time that passed.
 *
 * `system` is how much of `total` was the system's own work, interrupts included. The rest is of the
 * programs, at whatever priority (Linux and macOS count the ones with a low one apart, as `nice`), and
 * of those that run in a virtual machine: Linux counts it so, but Windows counts it as its own work, so
 * that WSL 2 would be most of it. `guestMs` is how long that was; with null it is not known, and neither
 * is `system`. What macOS does with it has not been seen. What Node leaves out on Linux is in neither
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
  /** How long the virtual machines had run; null if not known. */
  guests: number | null
}

/** How long Windows has worked for itself and for its virtual machines, which it does not tell apart. */
const kernelOf = ({ cpus }: Times): number => cpus.reduce((sum, { times }) => sum + finite(times.sys), 0)

/** How long the virtual machines have run between two moments. Null when it is not known at both, or when it
 *  is less than it was: one of them has ended, and took its time with it. */
const guestsBetween = (from: Times, to: Times): number | null => (from.guests === null || to.guests === null || to.guests < from.guests ? null : to.guests - from.guests)

/** The same as a part of what the kernel has worked, from 0 to 1. */
function guestShare(from: Times, to: Times): number | null {
  const ran = guestsBetween(from, to)
  if (ran === null) return null
  const worked = kernelOf(to) - kernelOf(from)
  return worked > 0 ? Math.min(1, ran / worked) : 0
}

/** How long they had run at a moment, taking that part of the kernel's time since `from` for theirs. */
const guestsAt = (times: Times, from: Times, share: number): number => from.guests! + share * (kernelOf(times) - kernelOf(from))

/**
 * Keeps the previous `os.cpus()` reading so each `sample()` reports CPU since the last one.
 *
 * On Windows, telling the system's part takes how long the virtual machines have run, and a reading does not
 * wait for an answer that comes late. That hardly ever happens: with every core of a desktop busy, in none of
 * 38 readings a second or more apart, and in 7 of 70 of those read five or ten times a second, which had it
 * a fifth of a second later at most. Such a reading goes out with its total, which is measured, shared out by the part that they had
 * of the kernel's time the last time that was, and marked (`unsure`). Once the answer comes it has the part that
 * they had between the answer before it and this one; and if none comes, or it is that nobody knows, its total
 * alone (`onParts`).
 */
export class LocalSampler {
  private readonly source: OsSource
  private readonly memory: MemoryReader | null
  private readonly system: SystemReader | null
  private readonly mono: () => number
  private readonly later: (fn: () => void, ms: number) => unknown
  private readonly cancel: (handle: unknown) => void
  private previous: Times
  /** The same for the next sample, taken as soon as `prepare` was told of the virtual machines. */
  private taken: Times | null = null
  /** The last moment at which it was known how long they had run, and the part they had had of the kernel's
   *  time since the one before it, if that is known. */
  private known: { times: Times; share: number | null } | null = null
  /** The samples since then, which went out by that part (`unsure`). */
  private unsure: { sample: LocalSample; from: Times; to: Times }[] = []
  private partsListener: ((samples: readonly LocalSample[]) => void) | null = null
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
   *  for SYSTEM_WAIT_MS at most. */
  constructor(
    source: OsSource = realOs,
    memory: MemoryReader | null = null,
    mono: () => number = () => performance.now(),
    timers: { setTimeout?: (fn: () => void, ms: number) => unknown; clearTimeout?: (handle: unknown) => void } = {},
    system: SystemReader | null = null
  ) {
    this.source = source
    this.memory = memory
    this.system = system
    this.mono = mono
    this.later = timers.setTimeout ?? ((fn, ms) => setTimeout(fn, ms).unref?.())
    this.cancel = timers.clearTimeout ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
    this.previous = this.readTimes(null)
    system?.onGuests?.((ms) => this.hearGuests(ms))
  }

  latest(): LocalSample | null {
    return this.last
  }

  /** Reads the Mac's memory for the next `sample()`; resolves once it has (at once without a
   *  reader). A read still running is joined, not started again, until PREPARE_DEADLINE_MS: then
   *  it is given up on (what it answers later is dropped) and the next call starts a fresh one. A
   *  failed read keeps the last good reading for `sample()` to carry. Never rejects. `watched`:
   *  a panel is showing this machine (SystemReader). */
  prepare(watched = false): Promise<void> {
    const system = this.systemRead(watched)
    const memory = this.memoryRead()
    return memory === null ? system : Promise.all([memory, system]).then(() => undefined)
  }

  /** Starts the optional reads (network, disk, GPU, battery) and waits for them at most
   *  SYSTEM_WAIT_MS: the memory reading, and so the beacon and this computer's alerts, are never
   *  held up longer than that by a slow one. sample() takes what they last read, with its age. */
  private systemRead(watched: boolean): Promise<void> {
    this.taken = null
    if (!this.system) return Promise.resolve()
    let refresh: Promise<void>
    try {
      refresh = this.system.refresh(watched).catch(() => undefined)
    } catch {
      return Promise.resolve()
    }
    return new Promise((resolve) => {
      const done = (): void => {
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

  /** How long the virtual machines have run is known now, or that nobody knows it: for the sample that is
   *  being prepared, if one is, and for those that went out without it. */
  private hearGuests(ms: number | null): void {
    const now = (this.taken = this.readTimes(ms))
    const share = this.known && guestShare(this.known.times, now)
    this.settle(share)
    this.known = ms === null ? null : { times: now, share }
  }

  /** The samples that went out unsure have this part of the kernel's time for the virtual machines, or nobody
   *  will know it. */
  private settle(share: number | null): void {
    const late = this.unsure
    if (late.length === 0) return
    this.unsure = []
    // Where one of them ends the next begins: it is the same moment, and is set once for both.
    for (const { sample, from, to } of late) {
      to.guests = share === null ? null : guestsAt(to, this.known!.times, share)
      sample.cpu = this.loadBetween(from, to)
    }
    this.partsListener?.(late.map(({ sample }) => sample))
  }

  /** `listener` is given the samples that went out unsure, once their `cpu.system` is what was measured, or is
   *  there no more. */
  onParts(listener: (samples: readonly LocalSample[]) => void): void {
    this.partsListener = listener
  }

  /** How the cores split by kind, once known. Ignored by any reading it does not fit. */
  setCoreGroups(groups: CoreGroup[] | null): void {
    this.coreGroups = groups
  }

  /** What the processor is called, for where Node does not know it (src/cpu-name.ts). */
  setCpuName(name: string): void {
    this.cpuName = name
  }

  sample(): LocalSample {
    const src = this.source
    const from = this.previous
    const to = (this.previous = this.taken ?? this.readTimes(null))
    this.taken = null
    const { cpus } = to
    if (to.guests === null && this.known && to.at - this.known.times.at > GUESTS_MAX_AGE_MS) {
      this.settle(null)
      this.known = null
    }
    const { times: last, share = null } = this.known ?? {}
    const isUnsure = to.guests === null && share !== null
    if (isUnsure) to.guests = guestsAt(to, last!, share)
    const platform = this.platform()
    const load = this.loadBetween(from, to)
    const delta = load && isUnsure ? { ...load, unsure: true as const } : load
    const loads = src.loadavg()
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
      load: [finite(loads[0]), finite(loads[1]), finite(loads[2])],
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
    }
    if (isUnsure) this.unsure.push({ sample, from, to })
    this.last = sample
    return sample
  }

  private platform(): string {
    return String(this.source.platform() ?? '')
  }

  private loadBetween(from: Times, to: Times): LocalSample['cpu'] {
    const platform = this.platform()
    const guestMs = platform === 'win32' ? guestsBetween(from, to) : 0
    return cpuDelta(from.cpus, to.cpus, { platform, elapsedMs: to.at - from.at, guestMs, ...(this.source.systemTime && { systemMs: to.system - from.system }) })
  }

  private readTimes(guests: number | null): Times {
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
