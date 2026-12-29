// `nvidia-smi`, on Windows, Linux and WSL: what it is asked, what it says of each GPU, and the one that is kept
// running while a panel shows this computer. When it may be asked at all is for the readers to say (src/win-system.ts,
// src/linux-system.ts), because asking wakes a GPU that is asleep.
//
// Starting it is what costs: some 25 ms of processor each time in WSL, and from 50 to 110 on Windows. One that stays, and
// writes a line of each GPU every so often, takes less than half a millisecond for each time. It holds some 30 MB. The GPU
// rests as if nobody asked: as slow as it goes, and with the same watts, asked every second or never.
//
// It never outlives the worker, however that ends:
//   the panel is closed          the next reading ends it (`keep`): within 20 s, for a panel that says no more counts as
//                                open for 15, and then there is a reading every 5
//   the plugin is turned off     `stop`, at once
//   the worker dies              on Windows it goes with it, because Node and Bun put what they start in a job that ends
//                                when they do. Anywhere else nobody reads its next line, and writing it ends it: that is
//                                one more time of its pace at most
// It is ended with SIGKILL: it only hears a SIGTERM when it is time for its next line. And another is never started
// before the last one has gone.
import { performance } from 'node:perf_hooks'
import type { ChildProcess } from 'node:child_process'
import { GPUS_MAX } from './bounds.ts'
import { young, type Held } from './held.ts'
import { GPU_NAME_MAX, plausibleTemp, plausibleWatts } from './mac-system.ts'
import type { MemoryPair } from './model.ts'
import { spawn } from './start.ts'

export const NVIDIA_SMI_ARGS = ['--query-gpu=utilization.gpu,temperature.gpu,power.draw,memory.used,memory.total,name,pci.bus_id', '--format=csv,noheader,nounits'] as const
/** It prints one short line for each GPU. */
export const NVIDIA_SMI_MAX_BYTES = 4 * 1024
/** It starts its driver library each run: a few hundred ms, more the first time. One that stays may be this late with a line. */
export const NVIDIA_SMI_TIMEOUT_MS = 5_000
/** How much later than its time a line may come when nothing is wrong. */
const LINE_LATE_MS = 250

const MIB = 2 ** 20
/** The columns NVIDIA_SMI_ARGS asks for, one line a GPU: `<percent>, <°C>, <W>, <MiB used>,
 *  <MiB in all>, <name>, <PCI address>`. */
const SMI_COLUMNS = { percent: 0, temp: 1, watts: 2, used: 3, total: 4, name: 5, address: 6 } as const
const COLUMNS = Object.keys(SMI_COLUMNS).length

/** One GPU as nvidia-smi has it: what it does not report is null. `place` is pciPlace's. */
export type NvidiaGpu = { place: number | null; percent: number | null; tempC: number | null; watts: number | null; vram: MemoryPair | null; name: string | null }

/** Where a PCI address (`0000:01:00.0`, or with a longer domain as nvidia-smi writes it) is, as one
 *  number, which Windows gives too (src/win-host.ts); null for anything else. */
export function pciPlace(address: string): number | null {
  const found = /^([0-9a-f]{4,8}):([0-9a-f]{2}):([0-9a-f]{2})\.[0-7]$/i.exec(address)
  if (!found) return null
  const [domain, bus, device] = found.slice(1).map((part) => Number.parseInt(part, 16)) as [number, number, number]
  return (domain * 256 + bus) * 32 + device
}

/** Each GPU in nvidia-smi's answer. Every figure is read on its own: a GPU that does not report one
 *  prints `[N/A]` or `[Not Supported]` there, which leaves the others as they are. */
export function parseNvidiaSmi(text: unknown): NvidiaGpu[] {
  if (typeof text !== 'string' || text.length > NVIDIA_SMI_MAX_BYTES) return []
  return text
    .split('\n')
    .slice(0, GPUS_MAX)
    .map((line) => line.split(',').map((cell) => cell.trim()))
    .filter((cells) => cells.length <= COLUMNS)
    .map((cells) => {
      const figure = (column: keyof typeof SMI_COLUMNS): number | null => {
        const cell = cells[SMI_COLUMNS[column]]
        return cell && /^\d{1,7}(?:\.\d+)?$/.test(cell) ? Number(cell) : null
      }
      const [percent, used, total, name] = [figure('percent'), figure('used'), figure('total'), cells[SMI_COLUMNS.name]]
      return {
        place: pciPlace(cells[SMI_COLUMNS.address] ?? ''),
        percent: percent !== null && percent <= 100 ? Math.round(percent) : null,
        tempC: plausibleTemp(figure('temp')),
        watts: plausibleWatts(figure('watts')),
        vram: used !== null && total !== null && total > 0 && used <= total ? { used: used * MIB, total: total * MIB } : null,
        name: name && !name.startsWith('[') ? name.slice(0, GPU_NAME_MAX) : null
      }
    })
    .filter((gpu) => Object.values(gpu).some((value) => value !== null))
}

// --- the one that stays ----------------------------------------------------------------------

/** From the start of one to that of the next there is this at least. After one that ended by itself or went silent the
 *  wait is twice as long each time, up to the most, and as short as at first once one has lasted for that most. */
export const SMI_RESTART_MIN_MS = 5_000
export const SMI_RESTART_MAX_MS = 5 * 60_000

/** What is needed of a child process (a test seam). */
export type SmiChild = Pick<ChildProcess, 'pid' | 'kill' | 'on' | 'stdout'>
export type StartSmi = (file: string, args: readonly string[], env: Record<string, string>) => SmiChild

const startSmi: StartSmi = (file, args, env) => spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], env, windowsHide: true })

/** Which is to be running: `every` how many ms it writes. */
export type SmiWanted = { file: string; every: number; env?: Record<string, string> }

export class StayingSmi {
  private readonly startChild: StartSmi
  private readonly mono: () => number
  private child: SmiChild | null = null
  /** It has been told to end, and has not yet. */
  private isEnding = false
  private every = 0
  private startedAt = 0
  /** When it last said something of a GPU, or was started; and since when that is known to be too long ago, if it is. */
  private heardAt = 0
  private lateSince: number | null = null
  /** What has come of a line that is not whole yet. */
  private rest = ''
  /** What it said last of each GPU, by its place. */
  private readonly gpus = new Map<number | null, Held<NvidiaGpu>>()
  private hasFailed = false
  private wait = SMI_RESTART_MIN_MS
  private notBefore = Number.NEGATIVE_INFINITY
  private isStopped = false

  constructor(options: { start?: StartSmi; mono?: () => number } = {}) {
    this.startChild = options.start ?? startSmi
    this.mono = options.mono ?? (() => performance.now())
  }

  /** Whether there is one, also if it is only about to end. */
  get isThere(): boolean {
    return this.child !== null
  }

  /** What it says now, each GPU with when it did. What it says no more of is left out. */
  get lines(): Held<NvidiaGpu>[] {
    const now = this.mono()
    return [...this.gpus.values()].filter((held) => young(held, this.every + NVIDIA_SMI_TIMEOUT_MS, now))
  }

  /**
   * With each reading: which one there has to be, or null for none. It is started, ended or started again for that,
   * but not while `isBusy`, when one that was started for a single answer is running. Whether it has failed since the
   * last time: what it said is not to be told as if it were of now.
   */
  keep(wanted: SmiWanted | null, isBusy = false): boolean {
    const now = this.mono()
    if (this.child && !this.isEnding) {
      if (wanted?.every !== this.every) this.end()
      else {
        // It is given the time of another line since that is known: after one in which nothing ran here, as when the
        // computer slept, what it wrote is yet to come, or it is yet to write.
        const isLate = now - this.heardAt > this.every + NVIDIA_SMI_TIMEOUT_MS
        if (isLate && now - (this.lateSince ??= now) >= this.every + LINE_LATE_MS) this.fail()
      }
    }
    if (wanted && !isBusy && !this.child && !this.isStopped && now >= this.notBefore) this.start(wanted, now)
    const { hasFailed } = this
    this.hasFailed = false
    return hasFailed
  }

  /** Ends it for good: one that is asked for later is not started. */
  stop(): void {
    this.isStopped = true
    this.end()
  }

  private start({ file, every, env = {} }: SmiWanted, now: number): void {
    this.every = every
    this.startedAt = this.heardAt = now
    this.notBefore = now + SMI_RESTART_MIN_MS
    this.isEnding = false
    this.lateSince = null
    let child: SmiChild
    try {
      child = this.startChild(file, [...NVIDIA_SMI_ARGS, '-lms', String(every)], env)
    } catch {
      this.fail()
      return
    }
    this.child = child
    const gone = (): void => {
      if (this.child !== child) return
      this.child = null
      if (!this.isEnding) this.fail()
    }
    child.on('exit', gone)
    // One that could not be started has no `exit`. One that could not be ended is still there.
    child.on('error', () => {
      if (child.pid === undefined) gone()
    })
    // Its end says it.
    child.stdout?.on('error', () => undefined)
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (text: string) => {
      if (this.child === child && !this.isEnding) this.take(text)
    })
  }

  /** What comes can end anywhere in a line, or have several. */
  private take(text: string): void {
    const lines = (this.rest + text).split('\n')
    this.rest = lines.pop()!
    if (this.rest.length > NVIDIA_SMI_MAX_BYTES) {
      this.fail()
      return
    }
    for (const line of lines) {
      // One of an error, or cut short, has not all the columns, and could be of any GPU.
      const [gpu] = line.split(',').length === COLUMNS ? parseNvidiaSmi(line) : []
      if (!gpu || (this.gpus.size >= GPUS_MAX && !this.gpus.has(gpu.place))) continue
      this.heardAt = this.mono()
      this.lateSince = null
      this.gpus.set(gpu.place, { value: gpu, at: this.heardAt })
    }
  }

  /** This one is of no more use: it has ended by itself, says nothing, or what is not a line. */
  private fail(): void {
    const now = this.mono()
    if (now - this.startedAt >= SMI_RESTART_MAX_MS) this.wait = SMI_RESTART_MIN_MS
    this.notBefore = now + this.wait
    this.wait = Math.min(SMI_RESTART_MAX_MS, this.wait * 2)
    this.hasFailed = true
    this.end()
  }

  private end(): void {
    this.rest = ''
    this.gpus.clear()
    if (!this.child) return
    this.isEnding = true
    try {
      this.child.kill('SIGKILL')
    } catch {
      // It has gone already.
    }
  }
}
