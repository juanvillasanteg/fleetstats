// A Mac's network, disk, GPU, battery and temperatures, from tools macOS ships, read without
// privileges:
//
//   network   `netstat -ibn -I <iface>` every reading (5 s), for the interface the default route
//             goes out of (`route -n get default`, about once a minute): bytes in and out per
//             second from the interface's cumulative 64-bit counters
//   disk      `statfs` of the main volume about once a minute (no child process): the APFS
//             container's size, and used = size − available, as `df` counts available; `mount`
//             about once a minute, and `statfs` of each local volume it lists that Finder shows;
//             `ioreg -r -d 1 -c IOBlockStorageDriver` about every 20 s: bytes read and written
//             per second, summed over every disk, as Activity Monitor's Disk tab sums them
//   GPU       `ioreg -r -d 1 -c IOAccelerator` about every 30 s: "Device Utilization %", and of
//             one of AMD what is in use of its memory, its temperature and its watts too. It is of
//             all of them at once: an Intel Mac can have two, Intel's in the processor and another,
//             which is the first (parseGpus). What each is called is asked once, of an Intel Mac
//             only (MAC_GPU_SCRIPT)
//   battery   `pmset -g batt` about once a minute: power source, charge, state, time remaining. Of a
//             Mac with a battery, right after it, its AppleSmartBattery in the I/O registry, through
//             `osascript -l JavaScript` (MAC_BATTERY_SCRIPT): the watts that go in or out, what it holds
//             when full, now and when it was new, and how many times it has been charged. Each figure is
//             asked for by its name: `ioreg` would give all there is, its serial number too. Written from
//             what others say of it: no Mac has been at hand
//   temp      the SMC about every 30 s, through `osascript -l JavaScript` (MAC_TEMP_SCRIPT): the
//             hottest CPU core and GPU sensor, from the keys this Mac's chip has (SMC_KEYS),
//             about 90 ms on an M1 Max. A chip not in SMC_KEYS is not asked. The GPU's is this only
//             where its driver does not say it, and the one in the processor has a key of its own.
//             With two that are not in the processor it is of neither, because the SMC does not say
//             which is which
//   watts     an Intel processor's, from the SMC in the same run, and the GPU's of AMD, from its
//             driver. Both are what the chip counts for itself, and not what goes into its supply,
//             which the SMC has too and is more. Of an Apple chip there are none
//
// While a panel shows a Mac that is plugged in, what gives watts is read at its pace, from 5 s up, for them to go with
// the graph: the SMC, the GPU or both. On the one Mac with Intel where it was measured, that of the SMC takes
// 0.18 s, 0.15 of them of processor, and that of the GPU 0.03 s: some 3% of one core. Not if it takes longer
// than QUICK_MS, nor on battery, which `pmset` is asked as often: it is not known whether asking its driver
// keeps the GPU awake. It is asked every 5 s, whatever host is shown, for a panel that has to know when it is
// unplugged (Showing). Once what powers it is another, the battery is read again.
//
// What is read less often than every reading is carried until the next read, with its age; a
// read that fails carries the last value for a while longer, then the value is dropped. Every
// output is parsed defensively: a figure out of shape is left out, never guessed.
//
// Cost on an Apple M2 Max with about 1,000 processes (child CPU, user + system): netstat 1.5 ms,
// route 1.4 ms, ioreg 19 ms per class (it walks the whole I/O Kit registry), pmset 5 ms.
import { statfsSync } from 'node:fs'
import { cpus } from 'node:os'
import { performance } from 'node:perf_hooks'
import { ABOUT_RETRY_MS, saidOf } from './about.ts'
import { BatteryMeter, wearOf, withWatts } from './battery.ts'
import { GPUS_MAX } from './bounds.ts'
import { HeldGpus, type GpuSays } from './gpus.ts'
import { aged, SYSTEM_MAX_AGE, young, type CpuTemp, type GpuTemp, type Held } from './held.ts'
import { createRunBounded, type ExecFile } from './mac-memory.ts'
import { readdir, readlink, statfs as statfsAsync } from 'node:fs/promises'
import type { BatteryReading, BatteryWear, DiskReading, GpuMemory, GpuReading, MacSystem, NetCount, NetReading, OtherGpu, PowerReading, SpeedReading, TempReading, VolumeReading } from './model.ts'
import type { Watched } from './sampler.ts'

export const NETSTAT_PATH = '/usr/sbin/netstat'
export const ROUTE_PATH = '/sbin/route'
export const IOREG_PATH = '/usr/sbin/ioreg'
export const PMSET_PATH = '/usr/bin/pmset'
export const MOUNT_PATH = '/sbin/mount'
export const OSASCRIPT_PATH = '/usr/bin/osascript'
const TIMEOUT_MS = 2_000
/** A Mac whose SMC answers this many times in a row with no figure (a virtual machine's
 *  has none) is not asked again; one whose script fails this many times in a row (timed out, too
 *  many commands running, or stopped by security software) is asked every TEMP_RETRY_MS instead. */
export const TEMP_TRIES = 3
export const TEMP_RETRY_MS = 10 * 60_000
/** This reader's own bounded runner, apart from the memory reads' (src/mac-memory.ts). */
export const systemRunBounded: ExecFile = createRunBounded()
/** ioreg prints every property of each matching object: about 45 KB for one Apple GPU. */
const IOREG_MAX_BYTES = 1024 * 1024
const MAX_OUTPUT_BYTES = 64 * 1024

/** How often each part is read. */
export const SYSTEM_CADENCE = {
  routeMs: 60_000,
  diskIoMs: 20_000,
  gpuMs: 30_000,
  tempMs: 30_000,
  /** The CPU's watts are an average between two reads of its energy counter, so no closer; and so is its speed. */
  powerMs: 1_000,
  speedMs: 1_000,
  batteryMs: 60_000,
  spaceMs: 60_000
} as const
/** While a panel shows the machine, its GPU, its temperatures and its battery are read this often at most instead
 *  of every SYSTEM_CADENCE.gpuMs, tempMs and batteryMs, but for what is cheaper: figures half a minute old look stuck
 *  beside a graph that moves every second. Of a Mac, only what gives watts: the rest was not measured at this pace. */
export const WATCHED_CADENCE_MS = 5_000
/** The same of what costs next to nothing to read: the disk's traffic, but on a Mac, and the thermal zone of Windows. Half a
 *  millisecond or so for each, where a sensor of Linux takes from 2 to 10, and that of a WSL's Windows 8. */
const CHEAP_CADENCE_MS = 1_000
/** How much sooner than the pace of a panel a part may be read again: a reading starts up to a second late, and the
 *  next one is not too soon for that. Of a fast pace, no more than a part of it: the reading for the paired hosts comes
 *  0.9 s after the last one of a panel at a second. */
const EARLY_MS = 1_500
/** A part's cadence: its own or, while a panel shows the machine, `least`; or that of the panel, a little sooner, from there up. */
export function cadenceOf(ms: number, { every }: Watched, least = WATCHED_CADENCE_MS): number {
  return every === undefined ? ms : Math.min(ms, every < least ? least : every - Math.min(EARLY_MS, every / 4))
}
export const cheapCadenceOf = (ms: number, watched: Watched): number => cadenceOf(ms, watched, CHEAP_CADENCE_MS)
/** What the disk moves, and for how long it was measured, ms. */
export type HeldDiskIo = NonNullable<HeldSystem['diskIo']> & { over: number }
/** Whether the disk's traffic, which was `last` and was tried at `triedAt`, is due again. A rate is told of what comes until
 *  it is read again, and one of a second or two says little of the next twenty: once no panel shows the machine it is read
 *  again after twice as long each time, up to its own cadence. Not one that did not answer the last time. */
export function isDiskDue(now: number, watched: Watched, last: HeldDiskIo | null, triedAt: number): boolean {
  const answered = last !== null && last.at >= triedAt
  return due(triedAt, now, Math.min(cheapCadenceOf(SYSTEM_CADENCE.diskIoMs, watched), answered ? 2 * last.over : Number.POSITIVE_INFINITY))
}
/** How often a program that is kept running has to say something, ms: at the pace of the panel, or never while none
 *  shows the machine. */
export const paceOf = ({ every }: Watched): number | undefined => (every === undefined ? undefined : Math.round(Math.max(CHEAP_CADENCE_MS, every)))
/** What powers this computer is read again with the next reading there is anyway, for saving energy to begin and to
 *  end in some seconds. */
const POWER_CADENCE_MS = 4_500
/** The cadence of a battery that is quick to answer. */
export const batteryCadenceOf = (watched: Watched): number => (watched.power ? POWER_CADENCE_MS : cadenceOf(SYSTEM_CADENCE.batteryMs, watched))
/** A read of the GPU, of the battery or of a Mac's SMC slower than this is not made more often while a panel
 *  shows the machine. On a desktop, WSL included, nvidia-smi answers in 30 ms; some laptops take long to ask
 *  their battery, and hold the keyboard meanwhile. */
export const QUICK_MS = 250
/** Whether a read that took `ms` is one of those; `quickMs` is more where the answer comes from another
 *  computer. */
export const isQuick = (ms: number, quickMs = QUICK_MS): boolean => ms >= 0 && ms <= quickMs

/** Whether counters read at `at` are too fresh at `now` to measure a rate over, half a second at
 *  least: the last rate then stands (a panel may ask for readings faster than that). */
export function tooSoonForRate(at: number, now: number): boolean {
  return now >= at && now - at < 500
}

/** A network interface name `netstat -I` may be given: letters, digits, `.`, `_`, `-`. */
export function isInterfaceName(name: unknown): name is string {
  return typeof name === 'string' && /^[A-Za-z][A-Za-z0-9._-]{0,15}$/.test(name)
}

/**
 * A network interface's name in the shape a beacon carries (isInterfaceName), for the platforms
 * whose own names need not fit it: Windows' adapter names ("Ethernet 3", "Wi-Fi"), and a Linux
 * name that starts with a digit. Anything else than a letter, digit, `.`, `_` or `-` becomes `-`;
 * what comes before the first letter is dropped; a name with nothing left is `net`.
 */
export function interfaceLabel(name: string): string {
  const label = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 16)
    .replace(/-+$/, '')
  return isInterfaceName(label) ? label : 'net'
}

/** The interface of the default route, from `route -n get default`, or null. */
export function parseDefaultRoute(text: unknown): string | null {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_BYTES) return null
  const match = /^[ \t]*interface:[ \t]*(\S{1,16})[ \t]*$/m.exec(text)
  return match && isInterfaceName(match[1]) ? match[1] : null
}

const DIGITS = /^\d{1,20}$/

/**
 * Cumulative bytes in and out of `iface` from `netstat -ibn -I <iface>`: its `<Link#n>` row,
 * which carries the interface's own counters (the address rows repeat them). The columns are
 * found by the header, counted from the right, because a row without a hardware address (a VPN
 * tunnel) has one field fewer in the middle.
 */
export function parseNetstat(text: unknown, iface: string): { rx: number; tx: number } | null {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_BYTES) return null
  const lines = text.split('\n')
  const header = (lines[0] ?? '').trim().split(/\s+/)
  const rxAt = header.indexOf('Ibytes')
  const txAt = header.indexOf('Obytes')
  if (header[0] !== 'Name' || rxAt === -1 || txAt === -1) return null
  const rxFromEnd = header.length - 1 - rxAt
  const txFromEnd = header.length - 1 - txAt
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/)
    // `en1*` is an interface that is down.
    if (fields[0]?.replace(/\*$/, '') !== iface || !/^<Link#\d+>$/.test(fields[2] ?? '')) continue
    const rx = fields[fields.length - 1 - rxFromEnd]
    const tx = fields[fields.length - 1 - txFromEnd]
    if (rx === undefined || tx === undefined || !DIGITS.test(rx) || !DIGITS.test(tx)) return null
    const rxN = Number(rx)
    const txN = Number(tx)
    return Number.isSafeInteger(rxN) && Number.isSafeInteger(txN) ? { rx: rxN, tx: txN } : null
  }
  return null
}

/** The line `ioreg` starts each object with: its class and its registry id. */
const IOREG_OBJECT = /^[ |]*\+-o [^<]*<class ([A-Za-z0-9_]{1,128}), id (0x[0-9a-f]{1,16})\b/

/** Cumulative bytes read and written per block storage driver, keyed by its registry id, from
 *  `ioreg -r -d 1 -c IOBlockStorageDriver`. A driver without readable statistics is left out. */
export function parseDiskStats(text: unknown): Map<string, { read: number; write: number }> | null {
  if (typeof text !== 'string' || text.length > IOREG_MAX_BYTES) return null
  const out = new Map<string, { read: number; write: number }>()
  let id: string | null = null
  for (const line of text.split('\n')) {
    const object = IOREG_OBJECT.exec(line)
    if (object) {
      id = object[2]!
      continue
    }
    if (id === null || !/^\s*"Statistics" = \{/.test(line)) continue
    const read = /"Bytes \(Read\)"=(\d{1,20})\b/.exec(line)
    const write = /"Bytes \(Write\)"=(\d{1,20})\b/.exec(line)
    const r = read ? Number(read[1]) : Number.NaN
    const w = write ? Number(write[1]) : Number.NaN
    if (Number.isSafeInteger(r) && Number.isSafeInteger(w) && !out.has(id)) out.set(id, { read: r, write: w })
    id = null
  }
  return out
}

/** Intel's drivers, whose GPUs are all in the processor. That of 2011's, in Macs with another GPU
 *  too, is Gen6Accelerator. */
const INTEL_DRIVER = /intel|^Gen\d+Accelerator/i

/** AMD's, which say more than the others: "AMDRadeonX5000_…". ATI is what it was called before. */
const AMD_DRIVER = /^(?:AMD|ATI)/

/** What is in use of the memory of a GPU of AMD; and with what is free and what waits to be used again, `sum`. */
type AmdMemory = { used: number; sum: number }

function amdMemory(figure: (name: string) => number | null): AmdMemory | null {
  const [used, free, waiting] = [figure('inUseVidMemoryBytes'), figure('vramFreeBytes'), figure('orphanedReusableVidMemoryBytes')]
  // All of them at zero is that it does not know.
  return used !== null && free !== null && waiting !== null && used + free + waiting > 0 ? { used, sum: used + free + waiting } : null
}

/** The most that may be missing from the sum for it to be of a whole number of GB. On the one card where it has
 *  been seen it falls short by some 16 MB, and not always by the same: this is twice as much. On an iMac where
 *  the sum is of more than its card has, there were 411. */
const VRAM_MISSING_MAX = 32 * 2 ** 20
/** What makes a sum be of another size than what a card has: a quarter of what there is from one to the next. */
const VRAM_FAR = 2 ** 28

/**
 * All the memory that a card of AMD has, which nothing says (it has neither `VRAM,totalMB` nor `VRAM,totalsize`, as
 * others do): the whole number of GB that the sum comes just short of. What does not fit in the card can be in use
 * too, so the sum may be of more, and never of less: a size counts only if no sum has been far below it. Once it is
 * known it stays, because the sum is not the same each time. While that is far above it nothing is told, because not
 * all that is in use is in there.
 */
export class CardMemory {
  private total = Number.POSITIVE_INFINITY
  private least = Number.POSITIVE_INFINITY

  told({ used, sum }: AmdMemory): GpuMemory | null {
    this.least = Math.min(this.least, sum)
    const size = Math.ceil(sum / 2 ** 30) * 2 ** 30
    if (size - sum <= VRAM_MISSING_MAX) this.total = Math.min(this.total, size)
    const { total } = this
    return this.least >= total - VRAM_FAR && sum <= total + VRAM_FAR ? { used: Math.min(used, total), total } : null
  }
}

/** A GPU, as its driver tells of it. */
type MacGpu = Omit<GpuSays, 'name' | 'vram'> & {
  /** Its driver's in the I/O registry, the same while the Mac is on. */
  id: string
  /** Null when it reports none (some Intel GPUs, virtual machines). */
  percent: number | null
  /** It is in the processor, an Intel one. */
  builtIn: boolean
  /** macOS has turned it off (its automatic graphics switching), and what it says is of before. That it says
   *  so is known from Stats, and has not been seen on a Mac that does. Only with another to go on with. */
  asleep?: true
  memory?: AmdMemory
}

/** One of them as `ioreg` writes it, once. */
type Found = { id: string; driver: string; stats: string; asleep: boolean }

/** The GPUs, from `ioreg -r -d 1 -c IOAccelerator`. Before the rest goes the first that is not in the
 *  processor, whether it works or not: how much memory each has is not said here. One with an id that has
 *  come already is the same one, read again a moment later: `ioreg` writes it once for each way there is to it,
 *  and there can be several. Only what it said first is taken, all of it: its figures are then of one moment, and
 *  of before it was asked again, which may be what the later ones show (busier, and drawing more). */
export function parseGpus(text: unknown): MacGpu[] {
  const gpus = new Map<string, Found>()
  let gpu: Found | null = null
  for (const line of typeof text === 'string' && text.length <= IOREG_MAX_BYTES ? text.split('\n') : []) {
    const [, driver, id] = IOREG_OBJECT.exec(line) ?? []
    if (driver && id) {
      gpu = gpus.has(id) || gpus.size >= GPUS_MAX ? null : { id, driver, stats: '', asleep: false }
      if (gpu) gpus.set(id, gpu)
    } else if (gpu && /^\s*"PerformanceStatistics" = \{/.test(line)) gpu.stats = line
    else if (gpu && /^\s*"AGCInfo" = \{.*"poweredOffByAGC"=(?:Yes|1)\b/.test(line)) gpu.asleep = true
  }
  return [...gpus.values()].map((gpu) => says(gpu, gpus.size > 1)).sort((one, other) => Number(one.builtIn) - Number(other.builtIn))
}

function says({ id, driver, stats, asleep }: Found, hasOther: boolean): MacGpu {
  const builtIn = INTEL_DRIVER.test(driver)
  // One of AMD, which is never in the processor of a Mac, says its watts while it is on.
  if (asleep && hasOther) return { id, percent: 0, builtIn, asleep, ...(AMD_DRIVER.test(driver) && { watts: null }) }
  const figure = (name: string): number | null => {
    const at = stats.indexOf(`"${name}"=`)
    const value = at < 0 ? null : /^\d{1,15}(?=[,}])/.exec(stats.slice(at + name.length + 3))
    return value && Number(value[0])
  }
  const share = (name: string): number | null => {
    const percent = figure(name)
    return percent !== null && percent <= 100 ? percent : null
  }
  const percent = share('Device Utilization %')
  if (!AMD_DRIVER.test(driver)) return { id, percent, builtIn }
  const memory = amdMemory(figure)
  const tempC = plausibleTemp(figure('Temperature(C)'))
  // Whole watts, of all the chip. A zero is one that it does not know.
  const watts = plausibleWatts(figure('Total Power(W)'))
  return { id, percent: percent ?? share('GPU Activity(%)'), builtIn, ...(memory && { memory }), ...(tempC !== null && { tempC }), ...(watts && { watts }) }
}

/** The lowest and highest temperature kept, in °C, on every platform: a sensor that reads 0 is
 *  not there, and a key that is not a temperature can read anything. */
export const TEMP_MIN_C = 1
export const TEMP_MAX_C = 125

/** A temperature in the range a CPU or GPU can be at, as a whole °C, or null. */
export function plausibleTemp(value: unknown, min = TEMP_MIN_C): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= TEMP_MAX_C ? Math.round(value) : null
}

/** The most watts kept for a CPU or a GPU: beyond it the figure is not a reading (a counter that
 *  jumped). */
export const POWER_MAX_W = 5_000

/** Watts a CPU or GPU can draw, or several of them (`most`), to one decimal, or null. */
export function plausibleWatts(value: unknown, most = POWER_MAX_W): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= most ? Math.round(value * 10) / 10 : null
}

/** One read of a processor's energy counter: `e`, the energy used since it started, in µWh, and
 *  `t`, when the meter took it, in ms on the meter's own clock. */
export type EnergyCount = { e: number; t: number }
/** Two reads of the energy counter closer than this give no figure: too little time to average. */
export const ENERGY_MIN_GAP_MS = 500

/** The watts drawn between two reads of the energy counter, or null when they are too close, or
 *  the counter went back (the computer restarted). */
export function wattsBetween(before: EnergyCount, after: EnergyCount): number | null {
  const ms = after.t - before.t
  if (!(ms >= ENERGY_MIN_GAP_MS) || after.e < before.e) return null
  // 1 µWh is 3.6 mJ.
  return plausibleWatts(((after.e - before.e) * 3.6) / ms)
}

/** A CPU's watts from successive reads of its energy counter. */
export class EnergyMeter {
  private last: EnergyCount | null = null

  /** The watts between the last count kept and `count`, or null when there is none to give. A
   *  count too soon after the last is passed over, so the next is measured over long enough. */
  note(count: EnergyCount): number | null {
    const last = this.last
    const watts = last ? wattsBetween(last, count) : null
    if (!last || watts !== null || count.t < last.t || count.e < last.e) this.last = count
    return watts
  }
}

/** Below this an Apple silicon sensor is off, not cold: its block is powered down (an M2 Pro's GPU
 *  reads about 6 within a second of going idle). Stats leaves out a CPU core under 10 too. */
export const SMC_SENSOR_OFF_C = 10

/** The keys of one kind of Mac: the CPU's cores and the GPU's sensors, each read as the hottest.
 *  `cpuSpare` and `gpuSpare` are read only for a figure the main keys do not give. `builtIn` is the
 *  one of `gpu` that is of the graphics in the processor. `watts` is the CPU's. */
export type SmcKeys = { cpu: readonly string[]; gpu: readonly string[]; cpuSpare?: readonly string[]; gpuSpare?: readonly string[]; builtIn?: string; watts?: string }

const digits = (pattern: string) => Array.from({ length: 10 }, (_, i) => pattern.replace('%', String(i)))

/**
 * The SMC's temperature keys for each kind of Mac, as Stats lists them (github.com/exelban/stats,
 * MIT, Modules/Sensors/values.swift, November 2026): for Apple silicon, the keys it averages for
 * "CPU" and "GPU"; for an Intel Mac, its CPU and GPU keys, and that of the CPU's watts.
 * The SMC has others with the same letters that are not a core's (an M1 Max's Tp0I reads 8 °C
 * above its hottest core, and an Intel Mac's Tp0P is its power board), so only these are read.
 */
export const SMC_KEYS: Readonly<Record<string, SmcKeys>> = Object.freeze({
  m1: {
    cpu: ['Tp09', 'Tp0T', 'Tp01', 'Tp05', 'Tp0D', 'Tp0H', 'Tp0L', 'Tp0P', 'Tp0X', 'Tp0b'],
    gpu: ['Tg05', 'Tg0D', 'Tg0L', 'Tg0T']
  },
  // An M2 Max's cores (Mac14,6, macOS 27.2) all read under SMC_SENSOR_OFF_C while it is quiet,
  // E-cores too, and a core's figure only while it works; its Tf0 keys read the whole time and
  // follow the cores (35 °C at rest, 52 under load on every core, with the cores at 49 to 53).
  // So these are the spares. They were checked on that one Mac only.
  m2: {
    cpu: ['Tp1h', 'Tp1t', 'Tp1p', 'Tp1l', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0X', 'Tp0b', 'Tp0f', 'Tp0j'],
    cpuSpare: ['Tf04', 'Tf08', 'Tf09', 'Tf0A', 'Tf0B', 'Tf0E'],
    gpu: ['Tg0f', 'Tg0j']
  },
  m3: {
    cpu: ['Te05', 'Te0L', 'Te0P', 'Te0S', 'Tf04', 'Tf09', 'Tf0A', 'Tf0B', 'Tf0D', 'Tf0E', 'Tf44', 'Tf49', 'Tf4A', 'Tf4B', 'Tf4D', 'Tf4E'],
    gpu: ['Tf14', 'Tf18', 'Tf19', 'Tf1A', 'Tf24', 'Tf28', 'Tf29', 'Tf2A']
  },
  m4: {
    cpu: ['Te05', 'Te0S', 'Te09', 'Te0H', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0V', 'Tp0Y', 'Tp0b', 'Tp0e'],
    gpu: ['Tg0G', 'Tg0H', 'Tg0K', 'Tg0L', 'Tg0d', 'Tg0e', 'Tg0j', 'Tg0k']
  },
  // An M4 Pro's and an M4 Max's first two GPU keys are not a plain M4's.
  m4Pro: {
    cpu: ['Te05', 'Te0S', 'Te09', 'Te0H', 'Tp01', 'Tp05', 'Tp09', 'Tp0D', 'Tp0V', 'Tp0Y', 'Tp0b', 'Tp0e'],
    gpu: ['Tg1U', 'Tg1k', 'Tg0K', 'Tg0L', 'Tg0d', 'Tg0e', 'Tg0j', 'Tg0k']
  },
  m5: {
    cpu: ['Tp00', 'Tp04', 'Tp08', 'Tp0C', 'Tp0G', 'Tp0K', 'Tp0O', 'Tp0R', 'Tp0U', 'Tp0X', 'Tp0a', 'Tp0d', 'Tp0g', 'Tp0j', 'Tp0m', 'Tp0p', 'Tp0u', 'Tp0y'],
    gpu: ['Tg0U', 'Tg0X', 'Tg0d', 'Tg0g', 'Tg0j', 'Tg1Y', 'Tg1c', 'Tg1g']
  },
  m6: {
    cpu: ['Tp0j', 'Tp0g', 'Tp09', 'Tp07', 'Tp0m', 'Tp0L', 'Tp0I', 'Tp0d', 'Tp0E', 'Tp0G', 'Tp0b', 'Tp05', 'Te07', 'Te08', 'Te09', 'Te0c', 'Te0h', 'Te0i'],
    gpu: ['Tg1e', 'Tg0d', 'Tg0c', 'Tg0b', 'Tg1c', 'Tg1d', 'Tg07', 'Tg1f', 'Tg09', 'Tg0a', 'Tg1g', 'Tg1h']
  },
  a18Pro: {
    cpu: ['Te05', 'Te0S', 'Tp05', 'Tp0D'],
    gpu: ['Tg05', 'Tg0D', 'Tg0L', 'Tg0e']
  },
  // An Intel Mac: its cores (two CPUs' on a Mac Pro), else its package, die or proximity; Intel
  // graphics, an AMD GPU, else the GPU's diode or proximity.
  //
  // Its watts are those of the whole package, as the processor counts them (PCPT, "CPU Package total"
  // for Stats): the same as Windows' energy meter gives, and RAPL on Linux. On the one Mac where they have
  // been seen they are a little over those of the cores (PCPC) and of the graphics in it (PCPG) together, at
  // rest and at work, which leaves the rest of the package. Others are not that: PC0R is what goes into the
  // processor's supply, which is more, and PSTR what the whole computer draws, with its screen.
  intel: {
    cpu: [...digits('TC%C'), ...digits('TC%c'), 'TCAC', 'TCBC'],
    cpuSpare: ['TCAD', 'TC0D', 'TC0E', 'TC0F', 'TC0P'],
    gpu: ['TCGC', 'TGDD', 'TG0D'],
    gpuSpare: ['TG0P'],
    builtIn: 'TCGC',
    watts: 'PCPT'
  }
})

/** The keys for a Mac whose CPU is `model` (`os.cpus()[0].model`, as "Apple M1 Max" or
 *  "Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz"); null for a chip SMC_KEYS does not have. */
export function smcKeysFor(model: unknown): SmcKeys | null {
  if (typeof model !== 'string') return null
  const text = model.trim()
  if (/\bIntel\b/i.test(text)) return SMC_KEYS.intel!
  if (/^Apple A18 Pro$/.test(text)) return SMC_KEYS.a18Pro!
  const apple = /^Apple M(\d{1,2})(?: (Pro|Max|Ultra))?$/.exec(text)
  if (!apple) return null
  const generation = `m${apple[1]}`
  if (generation === 'm4' && apple[2]) return SMC_KEYS.m4Pro!
  return Object.hasOwn(SMC_KEYS, generation) ? SMC_KEYS[generation]! : null
}

/** Every key `keys` reads, each once, main keys first. */
export function smcKeyList(keys: SmcKeys): string[] {
  return [...new Set([...keys.cpu, ...keys.gpu, ...(keys.cpuSpare ?? []), ...(keys.gpuSpare ?? []), ...(keys.watts ? [keys.watts] : [])])]
}

const ANSWER_MAX_BYTES = 64 * 1024

/** The JSON object that a script of `osascript` answers, or `system_profiler`; null for anything else. */
export function answerIn(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string' || text.length > ANSWER_MAX_BYTES) return null
  try {
    const raw: unknown = JSON.parse(text)
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/**
 * The CPU's and the GPU's temperature from MAC_TEMP_SCRIPT's answer, `{ "Tp01": 62.5, … }`, for
 * a Mac with `keys`: the hottest of the CPU keys and of the GPU keys, each from SMC_SENSOR_OFF_C to
 * TEMP_MAX_C (the spare keys when the main ones give none). A GPU with no figure in that range but
 * a key that reads from 0 to SMC_SENSOR_OFF_C is at rest, its sensors off (`gpuOff`). Null when
 * neither is known.
 */
export function parseMacTemps(text: unknown, keys: SmcKeys): TempReading | null {
  const answer = answerIn(text)
  if (!answer) return null
  const hottest = (list: readonly string[] | undefined) => {
    let best: number | null = null
    let off = 0
    for (const key of list ?? []) {
      const value = Object.hasOwn(answer, key) ? answer[key] : undefined
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      if (value >= 0 && value < SMC_SENSOR_OFF_C) off += 1
      const c = plausibleTemp(value, SMC_SENSOR_OFF_C)
      if (c !== null) best = best === null ? c : Math.max(best, c)
    }
    return { best, off }
  }
  const cpu = hottest(keys.cpu).best ?? hottest(keys.cpuSpare).best
  const main = hottest(keys.gpu)
  const gpu = main.best ?? hottest(keys.gpuSpare).best
  const gpuOff = gpu === null && main.off > 0
  if (cpu === null && gpu === null && !gpuOff) return null
  return { cpuC: cpu, gpuC: gpu, ...(gpuOff ? { gpuOff: true as const } : {}) }
}

/** The CPU's watts from the same answer, for a Mac with `keys`. A zero is a key that measures nothing. */
export function parseMacWatts(text: unknown, { watts }: SmcKeys): number | null {
  const answer = answerIn(text)
  return (watts && answer && Object.hasOwn(answer, watts) && plausibleWatts(answer[watts])) || null
}

/** What the scripts below begin with: the I/O registry, where the SMC, the battery and the GPUs are found. */
const IOKIT = `ObjC.import('Foundation'); ObjC.import('IOKit');
ObjC.bindFunction('IOServiceMatching', ['id', ['char *']]);
ObjC.bindFunction('IOServiceGetMatchingService', ['unsigned int', ['unsigned int', 'id']]);
ObjC.bindFunction('IOObjectRelease', ['int', ['unsigned int']]);`

/**
 * Reads SMC keys without privileges, as JavaScript for Automation (macOS 10.10 and later) through
 * IOKit: `IOServiceOpen` on AppleSMC, then `IOConnectCallStructMethod` with the 80-byte
 * SMCKeyData_t (key at 0, key info at 28, result at 40, command at 42, value at 48). It asks the
 * SMC only two things, a key's type and size (command 9) and its value (command 5), for each key
 * in its first argument, a JSON list of at most 64. Prints `{ key: °C or watts }`; a key the SMC does
 * not have, or of a type that is not such a figure's, is left out. Those are `flt `, and on Intel numbers
 * of 16 bits too, whose type says in hexadecimal how many are of the whole part and how many of the rest:
 * `sp78`, a temperature's, has a sign, 7 and 8, and `fpe2` no sign, 14 and 2. A function of the name it is
 * given: `run` is what `osascript` starts, and the helper of a Mac read over SSH (src/ssh-scripts.ts) has
 * one of its own.
 */
export const macTempFunction = (name: string): string => `function ${name}(argv) {
${IOKIT}
ObjC.bindFunction('mach_task_self', ['unsigned int', []]);
ObjC.bindFunction('IOServiceOpen', ['int', ['unsigned int', 'unsigned int', 'unsigned int', 'void *']]);
ObjC.bindFunction('IOServiceClose', ['int', ['unsigned int']]);
ObjC.bindFunction('IOConnectCallStructMethod', ['int', ['unsigned int', 'unsigned int', 'void *', 'unsigned long', 'void *', 'void *']]);
var keys = [];
try { keys = JSON.parse(argv[0]); } catch (e) { return '{}'; }
if (!Array.isArray(keys)) return '{}';
var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function enc(a) { var s = ''; for (var i = 0; i < a.length; i += 3) { var n = (a[i] << 16) | ((a[i + 1] || 0) << 8) | (a[i + 2] || 0); s += A[n >> 18 & 63] + A[n >> 12 & 63] + (i + 1 < a.length ? A[n >> 6 & 63] : '=') + (i + 2 < a.length ? A[n & 63] : '='); } return s; }
function dec(s) { var o = []; s = s.replace(/=+$/, ''); for (var i = 0; i < s.length; i += 4) { var n = 0; for (var j = 0; j < 4; j++) n = (n << 6) | (i + j < s.length ? A.indexOf(s[i + j]) : 0); o.push(n >> 16 & 255); if (i + 2 < s.length) o.push(n >> 8 & 255); if (i + 3 < s.length) o.push(n & 255); } return o; }
function data(bytes) { return $.NSData.alloc.initWithBase64EncodedStringOptions($(enc(bytes)), 0).mutableCopy; }
function bytes(d) { return dec(ObjC.unwrap(d.base64EncodedStringWithOptions(0))); }
function u32(a, at) { return (a[at] | a[at + 1] << 8 | a[at + 2] << 16 | a[at + 3] << 24) >>> 0; }
function fcc(n) { return String.fromCharCode(n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255); }
var svc = $.IOServiceGetMatchingService(0, $.IOServiceMatching('AppleSMC'));
if (!svc) return '{}';
var cd = data([0, 0, 0, 0]);
var opened = $.IOServiceOpen(svc, $.mach_task_self(), 0, cd.mutableBytes);
$.IOObjectRelease(svc);
if (opened !== 0) return '{}';
var conn = u32(bytes(cd), 0);
function call(cmd, key, size) {
  var a = []; for (var i = 0; i < 80; i++) a.push(0);
  for (var k = 0; k < 4; k++) a[3 - k] = key.charCodeAt(k) & 255;
  a[28] = size; a[42] = cmd;
  var input = data(a); var output = data(a); var length = data([80, 0, 0, 0, 0, 0, 0, 0]);
  if ($.IOConnectCallStructMethod(conn, 2, input.mutableBytes, 80, output.mutableBytes, length.mutableBytes) !== 0) return null;
  var r = bytes(output); return r[40] === 0 ? r : null;
}
function read(key) {
  var info = call(9, key, 0); if (!info) return null;
  var size = u32(info, 28); var type = fcc(u32(info, 32));
  var parts = /^([sf])p([0-9a-f])([0-9a-f])$/.exec(type); var bits = parts ? parseInt(parts[3], 16) : 0;
  if (!(type === 'flt ' && size === 4) && !(parts && size === 2 && parseInt(parts[2], 16) + bits === (parts[1] === 's' ? 15 : 16))) return null;
  var r = call(5, key, size); if (!r) return null;
  if (parts) { var n = r[48] << 8 | r[49]; return (parts[1] === 's' ? n << 16 >> 16 : n) / Math.pow(2, bits); }
  var v = new DataView(new ArrayBuffer(4)); for (var q = 0; q < 4; q++) v.setUint8(q, r[48 + q]); return v.getFloat32(0, true);
}
var out = {};
for (var y = 0; y < keys.length && y < 64; y++) {
  var key = String(keys[y]); if (!/^[A-Za-z0-9#]{4}$/.test(key)) continue;
  var value = read(key); if (value !== null && isFinite(value)) out[key] = Math.round(value * 10) / 10;
}
$.IOServiceClose(conn);
return JSON.stringify(out);
}`
/** The script by itself, for `osascript`. */
export const MAC_TEMP_SCRIPT = macTempFunction('run')

/** For a script of `osascript`: `room` to be given a number in, and `view` to read what it holds. */
export const VIEW = `var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function view(d) { var s = ObjC.unwrap(d.base64EncodedStringWithOptions(0)).replace(/=+$/, ''), v = new DataView(new ArrayBuffer(s.length * 6 >> 3)); for (var i = 0, n = 0, at = 0; i < s.length; i++) { n = (n << 6 | A.indexOf(s[i])) & 65535; if (i % 4) v.setUint8(at++, n >> 6 - i % 4 * 2 & 255); } return v; }
function room(size) { return $.NSMutableData.dataWithLength(size); }`

/**
 * JavaScript for Automation: a function `name` that says what each GPU of an Intel Mac is called, by the id that `ioreg` gives its driver: `{ "0x…": <name> }`. It
 * is the `model` of the PCI card that the driver is on, which is over it in the I/O registry. It asks for
 * that property by its name and looks at no other: `ioreg` would write all there is of every card, the
 * network's too. One that is on no card has none: over them all is the Mac, which has a `model` of its own.
 */
export const macGpuFunction = (name: string): string => `function ${name}() {
${IOKIT}
ObjC.bindFunction('IOServiceGetMatchingServices', ['int', ['unsigned int', 'id', 'void *']]);
ObjC.bindFunction('IOIteratorNext', ['unsigned int', ['unsigned int']]);
ObjC.bindFunction('IOObjectConformsTo', ['int', ['unsigned int', 'char *']]);
ObjC.bindFunction('IORegistryEntryGetRegistryEntryID', ['int', ['unsigned int', 'void *']]);
ObjC.bindFunction('IORegistryEntryGetParentEntry', ['int', ['unsigned int', 'char *', 'void *']]);
ObjC.bindFunction('IORegistryEntryCreateCFProperty', ['id', ['unsigned int', 'id', 'void *', 'unsigned int']]);
${VIEW}
function given(call, size) { var to = room(size); return call(to.mutableBytes) === 0 ? view(to) : null; }
var found = given(function (to) { return $.IOServiceGetMatchingServices(0, $.IOServiceMatching('IOAccelerator'), to); }, 4), out = {};
if (!found) return '{}';
var all = found.getUint32(0, true);
for (var at = $.IOIteratorNext(all); at; at = $.IOIteratorNext(all)) {
  var id = given(function (to) { return $.IORegistryEntryGetRegistryEntryID(at, to); }, 8);
  while (at && !$.IOObjectConformsTo(at, 'IOPCIDevice')) {
    var over = given(function (to) { return $.IORegistryEntryGetParentEntry(at, 'IOService', to); }, 4);
    $.IOObjectRelease(at);
    at = over ? over.getUint32(0, true) : 0;
  }
  if (!at) continue;
  var model = $.IORegistryEntryCreateCFProperty(at, $('model'), null, 0), name = ObjC.unwrap(model);
  if (typeof name !== 'string') name = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(model, 4));
  if (id && name) out['0x' + (id.getUint32(4, true) * 4294967296 + id.getUint32(0, true)).toString(16)] = name;
  $.IOObjectRelease(at);
}
$.IOObjectRelease(all);
return JSON.stringify(out);
}`
/** The script by itself, for `osascript`. */
export const MAC_GPU_SCRIPT = macGpuFunction('run')

/** What MAC_GPU_SCRIPT gives; null when it has not answered. */
export function parseGpuNames(text: unknown): ReadonlyMap<string, string> | null {
  const answer = answerIn(text)
  return answer && new Map(Object.entries(answer).flatMap(([id, model]) => {
    const name = saidOf(model, GPU_NAME_MAX)
    return /^0x[0-9a-f]{1,16}$/.test(id) && name !== null ? [[id, name] as const] : []
  }))
}

const STATE_OF: Record<string, BatteryReading['state']> = {
  charging: 'charging',
  'finishing charge': 'charging',
  discharging: 'discharging',
  charged: 'charged',
  'ac attached': 'not-charging',
  'not charging': 'not-charging'
}

/**
 * `pmset -g batt`:
 *   Now drawing from 'AC Power'
 *    -InternalBattery-0 (id=1234567)	81%; charging; 1:05 remaining present: true
 * A Mac without a battery has the first line only. Time remaining is "(no estimate)" while
 * macOS works it out, and "0:00" once charged; neither is an estimate.
 */
export function parsePmset(text: unknown): BatteryReading | null {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_BYTES) return null
  const from = /Now drawing from '([^']{1,40})'/.exec(text)
  if (!from) return null
  const sourceText = from[1]!.toLowerCase()
  const source: BatteryReading['source'] = sourceText.startsWith('ac') ? 'ac' : sourceText.startsWith('battery') ? 'battery' : sourceText.startsWith('ups') ? 'ups' : null
  const line = text.split('\n').find((l) => /^\s*-InternalBattery-\d+/.test(l))
  const none: BatteryReading = { present: false, percent: null, state: null, source, minutesRemaining: null }
  if (!line || /present:\s*false/.test(line)) return none
  const match = /\s(\d{1,3})%;([^;]*);(.*)$/s.exec(line)
  if (!match) return { ...none, present: true }
  const percent = Number(match[1])
  const said = match[2]!.trim().toLowerCase()
  let state = Object.hasOwn(STATE_OF, said) ? STATE_OF[said]! : null
  const rest = match[3]!
  if (/not charging/i.test(rest)) state = 'not-charging'
  const time = /\b(\d{1,3}):(\d{2}) remaining/.exec(rest)
  let minutes = time ? Number(time[1]) * 60 + Number(time[2]) : null
  if (minutes !== null && (Number(time![2]) > 59 || (minutes === 0 && state !== 'discharging') || (state !== 'charging' && state !== 'discharging'))) minutes = null
  return { present: true, percent: percent <= 100 ? percent : null, state, source, minutesRemaining: minutes }
}

/** What is asked of the battery in the I/O registry, and nothing else there: its serial number is beside
 *  these. */
export const MAC_BATTERY_KEYS = ['Amperage', 'Voltage', 'AppleRawMaxCapacity', 'MaxCapacity', 'DesignCapacity', 'CycleCount'] as const

/** JavaScript for Automation: a function `name` that says those that are there, `{ <key>: <number> }`. */
export const macBatteryFunction = (name: string): string => `function ${name}() {
${IOKIT}
ObjC.bindFunction('IORegistryEntryCreateCFProperty', ['id', ['unsigned int', 'id', 'void *', 'unsigned int']]);
var svc = $.IOServiceGetMatchingService(0, $.IOServiceMatching('AppleSmartBattery'));
if (!svc) return '{}';
var keys = ${JSON.stringify(MAC_BATTERY_KEYS).replaceAll('"', "'")}, out = {};
for (var i = 0; i < keys.length; i++) {
  var value = ObjC.unwrap($.IORegistryEntryCreateCFProperty(svc, $(keys[i]), null, 0));
  if (typeof value === 'number') out[keys[i]] = value;
}
$.IOObjectRelease(svc);
return JSON.stringify(out);
}`
/** The script by itself, for `osascript`. */
export const MAC_BATTERY_SCRIPT = macBatteryFunction('run')

/**
 * What MAC_BATTERY_SCRIPT gives: mA (below zero while it gives), mV and mAh. `watts` go into the battery,
 * or out of it when below zero. What it holds is in `AppleRawMaxCapacity`, or in `MaxCapacity` on a Mac that
 * does not have that: on one with an Apple chip this is a percentage, of which `wearOf` makes nothing.
 * Nothing says at what voltage those are, so they are not turned into Wh. Null when it has not answered.
 */
export function parseMacBattery(text: unknown): { watts: number | null; wear?: BatteryWear } | null {
  const answer = answerIn(text)
  if (!answer) return null
  const figure = (key: (typeof MAC_BATTERY_KEYS)[number]): number | null => {
    const value = Object.hasOwn(answer, key) ? answer[key] : null
    return typeof value === 'number' ? value : null
  }
  const [amperage, voltage, design] = [figure('Amperage'), figure('Voltage'), figure('DesignCapacity')]
  // One below zero may come as if it had no sign.
  const current = amperage !== null && amperage >= 2 ** 31 && amperage < 2 ** 32 ? amperage - 2 ** 32 : amperage
  const now = figure('AppleRawMaxCapacity') ?? figure('MaxCapacity')
  const wear = wearOf(now === null || design === null ? null : { now, new: design, unit: 'mAh' }, [figure('CycleCount')])
  return { watts: current === null || voltage === null || voltage <= 0 ? null : (current * voltage) / 1e6, ...(wear && { wear }) }
}

/** What `fs.statfs` gives, or null when it cannot read the volume. */
export type StatFs = (path: string) => { bsize: number; blocks: number; bavail: number } | null

export const realStatfs: StatFs = (path) => {
  try {
    const s = statfsSync(path)
    return { bsize: Number(s.bsize), blocks: Number(s.blocks), bavail: Number(s.bavail) }
  } catch {
    return null
  }
}

/** The main volume: on macOS 10.15 and later the Data volume, which shares its APFS container's
 *  size and free space with the system volume; `/` before that, or should it not be there. */
export const SPACE_PATHS = ['/System/Volumes/Data', '/'] as const

/** The container's size and what is used of it, or null for figures out of shape. */
export function diskSpaceOf(s: { bsize: number; blocks: number; bavail: number } | null): { total: number; used: number } | null {
  if (!s) return null
  const { bsize, blocks, bavail } = s
  if (![bsize, blocks, bavail].every((n) => Number.isSafeInteger(n) && n >= 0) || bsize === 0 || blocks === 0 || bavail > blocks) return null
  const total = bsize * blocks
  const used = bsize * (blocks - bavail)
  return Number.isSafeInteger(total) ? { total, used } : null
}

/** The most volumes read and carried for one machine, and the longest name kept for one. */
export const MAX_VOLUMES = 8
export const VOLUME_NAME_MAX = 40
/** The longest GPU name kept: "NVIDIA RTX 6000 Ada Generation Laptop GPU" has 41 characters. */
export const GPU_NAME_MAX = 64

/** One volume's reading from its statfs figures, or null for figures out of shape. */
export function volumeOf({ name, main, readOnly }: Omit<VolumePlace, 'path'>, s: { bsize: number; blocks: number; bavail: number } | null): VolumeReading | null {
  const space = diskSpaceOf(s)
  if (!space || !name) return null
  return { name: name.slice(0, VOLUME_NAME_MAX), totalBytes: space.total, usedBytes: space.used, ...(main && { main }), ...(readOnly && { readOnly }) }
}

/** A place to read a disk's space at: where it is mounted, and its name; on Linux, the ZFS pool
 *  it is (whose space `zfs list` gives), and whether nothing can be written to it. */
export type VolumePlace = { path: string; name: string; main?: boolean; pool?: string; readOnly?: true }
/** statfs that does not hold the worker while a disk answers (fs.promises.statfs). */
export type StatFsAsync = (path: string) => Promise<{ bsize: number; blocks: number; bavail: number } | null>

export const realStatfsAsync: StatFsAsync = async (path) => {
  try {
    const s = await statfsAsync(path)
    return { bsize: Number(s.bsize), blocks: Number(s.blocks), bavail: Number(s.bavail) }
  } catch {
    return null
  }
}

/** How long one disk may take to say how full it is before this reading goes on without it. */
export const VOLUME_DEADLINE_MS = 2_000
/** The most disk reads outstanding at once, a stuck one included. Node runs file-system work on a
 *  pool of four threads that every other file read in the worker shares: two always stay free. */
export const VOLUME_READS_MAX = 2

/** `promise`'s outcome when it settles within `ms`, else `{ done: false }`. The work goes on
 *  either way; only the wait for it ends. */
export async function withDeadline<T>(promise: Promise<T>, ms: number): Promise<{ done: true; value: T } | { done: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<{ done: false }>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), ms)
    ;(timer as { unref?: () => void }).unref?.()
  })
  try {
    return await Promise.race([promise.then((value) => ({ done: true as const, value })), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reads each of `places` (at most MAX_VOLUMES) off the worker's thread: the volumes that answer
 * within VOLUME_DEADLINE_MS each, main first. Those that miss it are noted in `slow`. At most VOLUME_READS_MAX reads are outstanding at
 * once, across readings: a disk still answering an earlier read (in `pending`; a drive spinning
 * up, or one that has stopped answering) holds its place and is not asked again, and while that
 * many are stuck, the rest wait for the next reading. A failing disk can never take every one of
 * Node's file-system threads.
 */
export async function readVolumes(
  places: readonly VolumePlace[],
  statfs: StatFsAsync,
  pending: Set<string> = new Set(),
  deadlineMs = VOLUME_DEADLINE_MS,
  limit = VOLUME_READS_MAX,
  slow: Set<string> = new Set()
): Promise<VolumeReading[]> {
  // A disk that missed its deadline is asked after the others, and the slow ones in turn, the one
  // that missed it longest ago first: two slow disks cannot keep a healthy one, or one that has
  // recovered, from ever being read.
  const listed = places.slice(0, MAX_VOLUMES).filter((p) => !pending.has(p.path))
  const slowOnes = [...slow].flatMap((path) => listed.filter((p) => p.path === path))
  const queue = [...listed.filter((p) => !slow.has(p.path)), ...slowOnes]
  const out: VolumeReading[] = []
  const lane = async (): Promise<void> => {
    while (queue.length > 0 && pending.size < limit) {
      const place = queue.shift()!
      pending.add(place.path)
      const read = statfs(place.path)
        .catch(() => null)
        .finally(() => pending.delete(place.path))
      const got = await withDeadline(read, deadlineMs)
      // Missed again: to the back of the slow ones.
      slow.delete(place.path)
      if (!got.done) slow.add(place.path)
      try {
        const v = got.done ? volumeOf(place, got.value) : null
        if (v) out.push(v)
      } catch {
        // Figures out of shape: left out.
      }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, limit) }, lane))
  // In the order they were asked for, main first.
  const order = new Map(places.map((p, i) => [p.name, i]))
  return out.sort((a, b) => Number(b.main === true) - Number(a.main === true) || (order.get(a.name) ?? 0) - (order.get(b.name) ?? 0))
}

/** `mount`'s lines: `<device> on <path> (<type>, <option>, …)`. A path may hold spaces. */
export function parseMacMounts(text: unknown): { device: string; path: string; options: string[] }[] {
  if (typeof text !== 'string') return []
  const out: { device: string; path: string; options: string[] }[] = []
  for (const line of text.split('\n')) {
    const text = line.trim()
    const on = text.indexOf(' on /')
    const options = text.lastIndexOf(' (')
    if (on < 1 || options < on + 5 || !/^[^()]*\)$/.test(text.slice(options + 2))) continue
    out.push({ device: text.slice(0, on), path: text.slice(on + 4, options), options: text.slice(options + 2, -1).split(',').map((o) => o.trim()) })
    if (out.length >= 256) break
  }
  return out
}

/** The disk an APFS volume lives on: its container (`/dev/disk5s2` → disk5), whose space every
 *  volume in it shares; any other volume is a disk of its own. */
function macDiskOf(mount: { device: string; options: string[] }): string {
  const apfs = mount.options[0] === 'apfs' ? /^\/dev\/(disk\d+)s\d+(?:s\d+)?$/.exec(mount.device) : null
  return apfs ? apfs[1]! : mount.device
}

/**
 * Which of a Mac's mounts are disks a person thinks of as its own: the start-up disk (its Data
 * volume, named `mainName`, "Macintosh HD"), then each local volume under /Volumes that Finder
 * shows (not `nobrowse`) and can be written to (not `read-only`: a mounted installer image, a
 * recovery volume). APFS volumes in one container share its space, so they are one disk, named
 * after them all ("Media · Scratch") and read once; one in the start-up disk's container joins it.
 * Network shares are not `local`, so a stale one is never asked about.
 */
export function macVolumePlaces(mounts: readonly { device?: string; path: string; options: string[] }[], mainName: string | null): VolumePlace[] {
  const groups = new Map<string, { path: string; names: string[]; main: boolean }>()
  const disk = (m: { device?: string; path: string; options: string[] }) => macDiskOf({ device: m.device ?? m.path, options: m.options })
  const data = mounts.find((m) => m.path === SPACE_PATHS[0]) ?? mounts.find((m) => m.path === '/')
  if (data) groups.set(disk(data), { path: data.path, names: [mainName || 'Macintosh HD'], main: true })
  for (const m of mounts) {
    if (!m.path.startsWith('/Volumes/')) continue
    if (!m.options.includes('local') || m.options.includes('nobrowse') || m.options.includes('read-only')) continue
    const name = m.path.slice('/Volumes/'.length)
    if (!name || name.includes('/') || name === mainName) continue
    const key = disk(m)
    const group = groups.get(key)
    if (group) group.names.push(name)
    else groups.set(key, { path: m.path, names: [name], main: false })
  }
  return [...groups.values()].map((g) => ({ path: g.path, name: g.names.join(' · '), ...(g.main ? { main: true } : {}) }))
}

/** The start-up disk's name as Finder shows it: the entry in /Volumes that links to `/`. */
export async function macMainVolumeName(
  list: () => Promise<{ name: string; link: boolean }[]> = async () => (await readdir('/Volumes', { withFileTypes: true })).map((d) => ({ name: d.name, link: d.isSymbolicLink() })),
  link: (path: string) => Promise<string> = (path) => readlink(path)
): Promise<string | null> {
  // Only the links: a mounted volume is never asked about, so a slow one cannot hold this up. A
  // /Volumes that cannot be listed, or a link that cannot be read, rejects rather than say there
  // is no name, so the last name found can stand.
  let unread: unknown = null
  for (const entry of (await list()).slice(0, 64)) {
    if (!entry.link) continue
    try {
      if ((await link(`/Volumes/${entry.name}`)) === '/') return entry.name
    } catch (error) {
      unread ??= error
    }
  }
  if (unread !== null) throw unread
  return null
}

/** The disks to hold after a reading of `places` that read `volumes`: those read; or, when it
 *  listed disks but could read none of them (all still answering), what was held of the disks
 *  still listed, so a disk taken out goes at once. Null: keep what is held as it is. */
export function heldVolumes(places: readonly VolumePlace[], volumes: VolumeReading[], held: Held<VolumeReading[]> | null, now: number): Held<VolumeReading[]> | null {
  if (volumes.length > 0 || places.length === 0) return { value: volumes, at: now }
  if (!held) return null
  const names = new Set(places.map((p) => p.name.slice(0, VOLUME_NAME_MAX)))
  const still = held.value.filter((v) => names.has(v.name))
  return still.length === held.value.length ? held : { value: still, at: held.at }
}

/** What a system reader holds between reads, on any platform. Disk traffic may know only one of
 *  read and write (a counter that went back gives none for that reading). */
export type HeldSystem = {
  net: Held<NetReading> | null
  diskIo: Held<{ read: number | null; write: number | null }> | null
  space: Held<{ total: number; used: number }> | null
  /** Every local volume, where the platform's reader lists them. */
  volumes?: Held<VolumeReading[]> | null
  gpu: Held<Omit<GpuReading, 'ageMs'>> | null
  /** The others it has, each with its age already. */
  gpus?: OtherGpu[]
  battery: Held<BatteryReading> | null
  /** CPU and GPU temperature, where the platform's reader reads them. */
  temp?: Held<TempReading> | null
  /** The watts the CPU and the GPU draw, where the platform's reader reads them. */
  power?: Held<PowerReading> | null
  /** How fast the CPU goes, where the platform's reader reads it. */
  speed?: SpeedReading | null
}

/** What is known at `now`: each part with its age (from a second on), or null where there is
 *  nothing young enough (SYSTEM_MAX_AGE). The same for every platform's reader. */
export function systemSnapshot(held: HeldSystem, now: number): MacSystem {
  const age = (part: { at: number } | null, max: number): number | null => {
    if (!part) return null
    const a = Math.max(0, Math.round(now - part.at))
    return a <= max ? a : null
  }
  const withAge = <T extends object>(value: T, a: number, key: string): T => (a >= 1_000 ? { ...value, [key]: a } : value)
  const netAge = age(held.net, SYSTEM_MAX_AGE.netMs)
  const net = held.net && netAge !== null ? withAge(held.net.value, netAge, 'ageMs') : null
  const ioAge = age(held.diskIo, SYSTEM_MAX_AGE.diskIoMs)
  const spaceAge = age(held.space, SYSTEM_MAX_AGE.spaceMs)
  const volumesAge = age(held.volumes ?? null, SYSTEM_MAX_AGE.spaceMs)
  const volumes = volumesAge !== null && held.volumes && held.volumes.value.length > 0 ? held.volumes.value : null
  let disk: DiskReading | null = null
  if (ioAge !== null || spaceAge !== null || volumes) {
    const io = ioAge !== null && held.diskIo ? held.diskIo.value : null
    const space = spaceAge !== null && held.space ? held.space.value : null
    disk = {
      totalBytes: space?.total ?? null,
      usedBytes: space?.used ?? null,
      ...(space && spaceAge! >= 1_000 ? { spaceAgeMs: spaceAge! } : {}),
      readBytesPerSec: io?.read ?? null,
      writeBytesPerSec: io?.write ?? null,
      ...(io && ioAge! >= 1_000 ? { ioAgeMs: ioAge! } : {}),
      ...(volumes ? { volumes } : {})
    }
  }
  const gpuAge = age(held.gpu, SYSTEM_MAX_AGE.gpuMs)
  const gpu: GpuReading | null = held.gpu && gpuAge !== null ? withAge(held.gpu.value, gpuAge, 'ageMs') : null
  const batteryAge = age(held.battery, SYSTEM_MAX_AGE.batteryMs)
  const battery = held.battery && batteryAge !== null ? withAge(held.battery.value, batteryAge, 'ageMs') : null
  const tempAge = age(held.temp ?? null, SYSTEM_MAX_AGE.tempMs)
  const temp = held.temp && tempAge !== null ? withAge(held.temp.value, tempAge, 'ageMs') : null
  const powerAge = age(held.power ?? null, SYSTEM_MAX_AGE.powerMs)
  const power = held.power && powerAge !== null ? withAge(held.power.value, powerAge, 'ageMs') : null
  return { net, disk, gpu, ...(held.gpus?.length ? { gpus: held.gpus } : {}), battery, ...(temp ? { temp } : {}), ...(power ? { power } : {}), ...(held.speed ? { speed: held.speed } : {}) }
}

/** The CPU's and the GPU's part of one reading, read apart: each left out once older than `max`, and
 *  the two as old as the older of those that are left. */
function heldPair<C, G>(cpu: Held<C> | null, gpu: Held<G> | null, max: number, now: number): { cpu: C | undefined; gpu: G | undefined; at: number } | null {
  const c = young(cpu, max, now)
  const g = young(gpu, max, now)
  return c || g ? { cpu: c?.value, gpu: g?.value, at: Math.min(c?.at ?? Number.POSITIVE_INFINITY, g?.at ?? Number.POSITIVE_INFINITY) } : null
}

/** The watts drawn at `now`. `all`: by all of its GPUs, where another than the first one says it (src/gpus.ts). */
export function heldPower(cpu: Held<number> | null, gpu: Held<number> | null, now: number, all: Held<number | null> | null = null): Held<PowerReading> | null {
  const held = heldPair(cpu, gpu, SYSTEM_MAX_AGE.powerMs, now)
  if (!held && all?.value == null) return null
  return { value: { cpuW: held?.cpu ?? null, gpuW: held?.gpu ?? null, ...(all && { gpusW: all.value }) }, at: Math.min(held?.at ?? now, all?.at ?? now) }
}

/** The temperatures at `now`. */
export function heldTemp(cpu: Held<CpuTemp> | null, gpu: Held<GpuTemp> | null, now: number): Held<TempReading> | null {
  const held = heldPair(cpu, gpu, SYSTEM_MAX_AGE.tempMs, now)
  return held && { value: { cpuC: null, gpuC: null, ...held.cpu, ...held.gpu }, at: held.at }
}

/** Whether a part last tried at `triedAt` is due again (also when the clock went back). */
export function due(triedAt: number, now: number, interval: number): boolean {
  return now - triedAt >= interval || now < triedAt
}

/** For how long what has taken longer than QUICK_MS is taken to be slow, so that one on the edge does not go from
 *  one cadence to the other. */
const SLOW_FOR_MS = 5 * 60_000

/**
 * Reads a Mac's network, disk, GPU, battery and temperatures, each on its own cadence. `refresh()`
 * runs the commands that are due (with every reading), side by side, each with a timeout;
 * `snapshot()` gives what is known now, with ages. Never throws; on any other platform it runs
 * nothing and `snapshot()` is null.
 */
export class MacSystemReader {
  private readonly exec: ExecFile
  private readonly mono: () => number
  /** Times the reads: `mono`, unless that is another computer's, which stands still meanwhile. */
  private readonly timer: () => number
  private readonly quickMs: number
  private readonly volumeMs: number
  /** At once for this Mac's own; a promise for a host's over SSH. */
  private readonly statfs: StatFs | StatFsAsync
  private readonly platform: string
  /** False while optional work should wait (macOS memory pressure critical): the I/O Kit and SMC
   *  reads are skipped then, and what they last read is carried until it is too old. */
  private readonly heavyAllowed: () => boolean
  private iface: { name: string; at: number } | null = null
  private netCounters: { iface: string; rx: number; tx: number; at: number } | null = null
  private net: Held<NetReading> | null = null
  private diskCounters: { byId: Map<string, { read: number; write: number }>; at: number } | null = null
  private diskIo: Held<{ read: number; write: number }> | null = null
  private diskIoTriedAt = Number.NEGATIVE_INFINITY
  /** The GPUs as last read, the first one first; what is held of each; and the memory of each. */
  private found: readonly MacGpu[] = []
  private readonly gpus = new HeldGpus()
  private cards = new Map<string, CardMemory>()
  /** What the SMC says of a GPU, of a Mac whose GPUs are not known. */
  private sensor: Held<GpuTemp> | null = null
  private gpuTriedAt = Number.NEGATIVE_INFINITY
  /** When each last took long, and when it was last asked what powers the Mac. */
  private gpuSlowAt = Number.NEGATIVE_INFINITY
  private smcSlowAt = Number.NEGATIVE_INFINITY
  private sourceAskedAt = Number.NEGATIVE_INFINITY
  /** What each GPU is called, by its id, or null for one that has no name, as last answered; when they may be
   *  asked for again; and how many times in a row that was in vain. */
  private gpuNames: ReadonlyMap<string, string | null> = new Map()
  private namesDue = Number.NEGATIVE_INFINITY
  private nameFailures = 0
  private battery: Held<BatteryReading> | null = null
  private readonly batteryMeter = new BatteryMeter()
  private batteryTriedAt = Number.NEGATIVE_INFINITY
  private cpuTemp: Held<CpuTemp> | null = null
  private cpuWatts: Held<number> | null = null
  private tempTriedAt = Number.NEGATIVE_INFINITY
  /** Its processor is Intel's. */
  private readonly intel: boolean
  /** The SMC keys this Mac's chip has (smcKeysFor); null for a chip that has none known, and
   *  after TEMP_TRIES answers in a row with no figure. */
  private smcKeys: SmcKeys | null
  /** Answers in a row that had no figure, and runs in a row that gave no answer. */
  private tempMisses = 0
  private tempFailures = 0
  private space: Held<{ total: number; used: number }> | null = null
  private spaceTriedAt = Number.NEGATIVE_INFINITY
  private volumes: Held<VolumeReading[]> | null = null
  private volumesTriedAt = Number.NEGATIVE_INFINITY
  private readonly askTemps: (keys: string) => Promise<string | null>
  private readonly askBattery: () => Promise<string | null>
  private readonly askGpuNames: () => Promise<string | null>
  private readonly volumeName: () => Promise<string | null> | string | null
  private readonly statfsVolume: StatFsAsync
  private readonly volumesPending = new Set<string>()
  private readonly volumesSlow = new Set<string>()
  /** The start-up disk's name being looked up, while it is, and the last one found. */
  private nameLookup: Promise<string | null> | null = null
  private lastName: string | null = null
  private running: Promise<void> | null = null

  constructor(
    options: {
      exec?: ExecFile
      mono?: () => number
      timer?: () => number
      /** QUICK_MS, or more where the answer comes from another computer. */
      quickMs?: number
      /** VOLUME_DEADLINE_MS, or more where it waits behind others. */
      volumeMs?: number
      statfs?: StatFs | StatFsAsync
      statfsAsync?: StatFsAsync
      platform?: string
      heavyAllowed?: () => boolean
      volumeName?: () => Promise<string | null> | string | null
      /** Asks MAC_TEMP_SCRIPT's question some other way: `keys` is its argument. */
      temps?: (keys: string) => Promise<string | null>
      /** The same for MAC_BATTERY_SCRIPT's, and for MAC_GPU_SCRIPT's. */
      battery?: () => Promise<string | null>
      gpuNames?: () => Promise<string | null>
      /** The CPU's name, as `os.cpus()` gives it: which SMC keys are its temperatures. */
      cpuModel?: string
    } = {}
  ) {
    this.exec = options.exec ?? systemRunBounded
    this.mono = options.mono ?? (() => performance.now())
    this.timer = options.timer ?? this.mono
    this.quickMs = options.quickMs ?? QUICK_MS
    this.volumeMs = options.volumeMs ?? VOLUME_DEADLINE_MS
    this.statfs = options.statfs ?? realStatfs
    const sync = options.statfs
    this.statfsVolume = options.statfsAsync ?? (sync ? async (path) => sync(path) : realStatfsAsync)
    this.platform = options.platform ?? process.platform
    this.heavyAllowed = options.heavyAllowed ?? (() => true)
    this.volumeName = options.volumeName ?? (() => macMainVolumeName())
    this.askTemps = options.temps ?? ((keys) => this.run(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', MAC_TEMP_SCRIPT, keys]))
    this.askBattery = options.battery ?? (() => this.run(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', MAC_BATTERY_SCRIPT]))
    this.askGpuNames = options.gpuNames ?? (() => this.run(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', MAC_GPU_SCRIPT]))
    this.smcKeys = smcKeysFor(options.cpuModel ?? cpus()[0]?.model)
    this.intel = this.smcKeys === SMC_KEYS.intel
  }

  /** Reads what is due. A refresh still running is joined, not started again. */
  refresh(watched: Watched = {}): Promise<void> {
    if (this.platform !== 'darwin') return Promise.resolve()
    this.running ??= this.readDue(watched).finally(() => {
      this.running = null
    })
    return this.running
  }

  /** What is known now: each part with its age, or null where there is nothing young enough. */
  snapshot(): MacSystem | null {
    if (this.platform !== 'darwin') return null
    const now = this.mono()
    const { gpu, temp, watts, drawn, others } = this.gpus.told(now, this.gpuNames)
    return systemSnapshot({ net: this.net, diskIo: this.diskIo, space: this.space, volumes: this.volumes, gpu, gpus: others, battery: this.battery, temp: heldTemp(this.cpuTemp, this.found.length > 0 ? temp : this.sensor, now), power: heldPower(this.cpuWatts, watts, now, drawn) }, now)
  }

  netCount(): NetCount | null {
    const last = this.netCounters
    return last && { of: last.iface, rx: last.rx, tx: last.tx, at: last.at }
  }

  private async readDue(watched: Watched): Promise<void> {
    const now = this.mono()
    const heavy = this.heavyAllowed()
    const jobs: Promise<void>[] = []
    if (!this.iface || now - this.iface.at >= SYSTEM_CADENCE.routeMs || now < this.iface.at) {
      jobs.push(this.readRoute().then(() => this.readNet()))
    } else {
      jobs.push(this.readNet())
    }
    if (heavy && due(this.diskIoTriedAt, now, SYSTEM_CADENCE.diskIoMs)) jobs.push(this.readDiskIo(now))
    // What gave watts the last time, so one that fails goes back to its own cadence.
    const soon = (watts: Held<number> | null, triedAt: number, slowAt: number): boolean =>
      watched.every !== undefined && watts !== null && watts.at >= triedAt && due(slowAt, now, SLOW_FOR_MS) && due(triedAt, now, cadenceOf(SYSTEM_CADENCE.gpuMs, watched))
    const gpuSoon = soon(this.gpus.told(now).watts, this.gpuTriedAt, this.gpuSlowAt)
    const smcSoon = soon(this.cpuWatts, this.tempTriedAt, this.smcSlowAt)
    const batteryDue = due(this.batteryTriedAt, now, SYSTEM_CADENCE.batteryMs)
    const source = (watched.power && !batteryDue) || (heavy && (gpuSoon || smcSoon)) ? this.sourceNow(now) : null
    const when = (isDue: boolean, isSoon: boolean, read: () => Promise<void>): Promise<void> =>
      heavy && isDue ? read() : heavy && isSoon && source ? source.then((by) => (by === 'ac' ? read() : undefined)) : Promise.resolve()
    const gpu = when(due(this.gpuTriedAt, now, SYSTEM_CADENCE.gpuMs), gpuSoon, () => this.readGpu(now))
    const tempEvery = this.tempFailures >= TEMP_TRIES ? TEMP_RETRY_MS : SYSTEM_CADENCE.tempMs
    const { smcKeys } = this
    jobs.push(gpu)
    if (smcKeys) jobs.push(when(due(this.tempTriedAt, now, tempEvery), smcSoon, () => this.readTemp(now, smcKeys, gpu)))
    if (batteryDue) jobs.push(this.readBattery(now, heavy))
    // Unplugged or plugged in since: its watts and its time are others too.
    else if (watched.power && source && this.battery?.value.present !== false) jobs.push(source.then((by) => (by && by !== this.battery?.value.source ? this.readBattery(now, heavy) : undefined)))
    if (due(this.spaceTriedAt, now, SYSTEM_CADENCE.spaceMs)) jobs.push(this.readSpace(now))
    if (due(this.volumesTriedAt, now, SYSTEM_CADENCE.spaceMs)) jobs.push(this.readVolumes(now))
    await Promise.all(jobs)
  }

  /** What powers it, or null when that is not known: asked again, some 5 ms, because its battery is read only once a
   *  minute; but not with every reading, nor of a Mac that has none. */
  private async sourceNow(now: number): Promise<BatteryReading['source']> {
    if (this.battery?.value.present === false) return 'ac'
    if (!due(this.sourceAskedAt, now, POWER_CADENCE_MS)) return null
    this.sourceAskedAt = now
    return (await this.askPower())?.source ?? null
  }

  private async askPower(): Promise<BatteryReading | null> {
    return parsePmset(await this.run(PMSET_PATH, ['-g', 'batt']))
  }

  /** The SMC's CPU and GPU temperatures and the CPU's watts, from the keys this Mac's chip has. Whose the GPU's
   *  are, `gpu`, read meanwhile, says. */
  private async readTemp(now: number, keys: SmcKeys, gpu: Promise<void>): Promise<void> {
    this.tempTriedAt = now
    const started = this.timer()
    const answer = await this.askTemps(JSON.stringify(smcKeyList(keys)))
    if (!isQuick(this.timer() - started, this.quickMs)) this.smcSlowAt = now
    await gpu
    // An answer the script did not give is no sign that the SMC has none: tried again, less often.
    this.tempFailures = answerIn(answer) ? 0 : this.tempFailures + 1
    if (this.tempFailures > 0) return
    const outside = this.found.filter(({ builtIn }) => !builtIn)
    const inside = outside.length > 0 ? this.found.find(({ builtIn }) => builtIn) : undefined
    const reading = parseMacTemps(answer, inside ? { ...keys, gpu: keys.gpu.filter((key) => key !== keys.builtIn) } : keys)
    const watts = parseMacWatts(answer, keys)
    const at = this.mono()
    if (watts !== null) this.cpuWatts = { value: watts, at }
    if (reading) {
      const { cpuC, gpuC, gpuOff } = reading
      this.cpuTemp = cpuC === null ? null : { value: { cpuC }, at }
      this.sensor = gpuC === null && !gpuOff ? null : { value: { gpuC, ...(gpuOff ? { gpuOff } : {}) }, at }
      // Of two that are not in the processor, it does not say which it is of.
      if (outside.length < 2 && this.found[0]) this.gpus.senses(this.found[0].id, this.sensor)
    }
    if (inside && keys.builtIn) {
      const gpuC = parseMacTemps(answer, { cpu: [], gpu: [keys.builtIn] })?.gpuC ?? null
      this.gpus.senses(inside.id, gpuC === null ? null : { value: { gpuC }, at })
    }
    this.tempMisses = reading || watts !== null ? 0 : this.tempMisses + 1
    if (this.tempMisses >= TEMP_TRIES) this.smcKeys = null
  }

  /** The volumes a person thinks of as this Mac's disks (macVolumePlaces), each with its space. */
  private async readVolumes(now: number): Promise<void> {
    this.volumesTriedAt = now
    const [name, listed] = await Promise.all([this.mainVolumeName(), this.run(MOUNT_PATH, [])])
    // Kept as it was only when the list could not be read: a disk taken out goes at once.
    if (listed === null) return
    const places = macVolumePlaces(parseMacMounts(listed), name)
    const volumes = await readVolumes(places, this.statfsVolume, this.volumesPending, this.volumeMs, VOLUME_READS_MAX, this.volumesSlow)
    this.volumes = heldVolumes(places, volumes, this.volumes, now)
  }

  /** The start-up disk's name, off the worker's thread and within `volumeMs`; the last
   *  one found while a lookup is slow. One lookup at a time: a slow one is waited on, not repeated. */
  private async mainVolumeName(): Promise<string | null> {
    if (!this.nameLookup) {
      let lookup: Promise<string | null>
      try {
        lookup = Promise.resolve(this.volumeName())
      } catch {
        lookup = Promise.resolve(null)
      }
      // A lookup that fails keeps the last name found; one that finds no link says there is none.
      this.nameLookup = lookup
        .then(
          (name) => {
            this.lastName = name
            return name
          },
          () => this.lastName
        )
        .finally(() => {
          this.nameLookup = null
        })
    }
    const got = await withDeadline(this.nameLookup, this.volumeMs)
    return got.done ? got.value : this.lastName
  }

  private async run(file: string, args: readonly string[], maxBuffer = MAX_OUTPUT_BYTES): Promise<string | null> {
    try {
      const out = await this.exec(file, args, { timeout: TIMEOUT_MS, maxBuffer })
      return out.error ? null : out.stdout
    } catch {
      return null
    }
  }

  private async readRoute(): Promise<void> {
    const name = parseDefaultRoute(await this.run(ROUTE_PATH, ['-n', 'get', 'default']))
    // No default route (offline): nothing to read until there is one again.
    this.iface = name ? { name, at: this.mono() } : null
    if (!name) this.netCounters = null
  }

  private async readNet(): Promise<void> {
    if (this.netCounters && tooSoonForRate(this.netCounters.at, this.mono())) return
    const iface = this.iface?.name
    if (!iface) return
    const counters = parseNetstat(await this.run(NETSTAT_PATH, ['-ibn', '-I', iface]), iface)
    const at = this.mono()
    if (!counters) {
      // The interface went away: find the default route again with the next reading.
      this.iface = null
      return
    }
    const last = this.netCounters
    let rates: { rx: number; tx: number } | null = null
    if (last && last.iface === iface && counters.rx >= last.rx && counters.tx >= last.tx) {
      const seconds = (at - last.at) / 1000
      if (seconds >= 0.5) rates = { rx: Math.round((counters.rx - last.rx) / seconds), tx: Math.round((counters.tx - last.tx) / seconds) }
    }
    this.netCounters = { iface, ...counters, at }
    this.net = { value: { iface, rxBytesPerSec: rates?.rx ?? null, txBytesPerSec: rates?.tx ?? null }, at }
  }

  private async readDiskIo(now: number): Promise<void> {
    this.diskIoTriedAt = now
    const stats = parseDiskStats(await this.run(IOREG_PATH, ['-r', '-d', '1', '-w', '0', '-c', 'IOBlockStorageDriver'], IOREG_MAX_BYTES))
    const at = this.mono()
    if (!stats || stats.size === 0) return
    const last = this.diskCounters
    this.diskCounters = { byId: stats, at }
    if (!last) return
    const seconds = (at - last.at) / 1000
    if (!(seconds >= 0.5)) return
    // Per disk, so a disk that appears, goes or resets its counters costs only its own share.
    let read = 0
    let write = 0
    for (const [id, now] of stats) {
      const before = last.byId.get(id)
      if (!before || now.read < before.read || now.write < before.write) continue
      read += now.read - before.read
      write += now.write - before.write
    }
    this.diskIo = { value: { read: Math.round(read / seconds), write: Math.round(write / seconds) }, at }
  }

  private async readGpu(now: number): Promise<void> {
    this.gpuTriedAt = now
    const started = this.timer()
    const found = parseGpus(await this.run(IOREG_PATH, ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'], IOREG_MAX_BYTES))
    if (!isQuick(this.timer() - started, this.quickMs)) this.gpuSlowAt = now
    if (found.length === 0) return
    this.found = found
    const ids = found.map(({ id }) => id)
    this.gpus.there(ids)
    this.cards = new Map(ids.map((id) => [id, this.cards.get(id) ?? new CardMemory()]))
    const at = this.mono()
    for (const gpu of found) this.gpus.says({ ...gpu, vram: gpu.memory && this.cards.get(gpu.id)!.told(gpu.memory) }, at)
    this.gpus.first = ids[0]!
    this.findNames(ids)
  }

  /** Asks what every GPU is called, unless these have been told already: again when there is one that was not
   *  there, and a few times when no answer comes. Nothing waits for it. */
  private findNames(ids: readonly string[]): void {
    if (!this.intel || ids.every((id) => this.gpuNames.has(id)) || this.mono() < this.namesDue) return
    // Until it is known what came of this one.
    this.namesDue = Number.POSITIVE_INFINITY
    void this.askGpuNames().catch(() => null).then((answer) => {
      const names = parseGpuNames(answer)
      if (!names) {
        this.namesDue = this.mono() + (ABOUT_RETRY_MS[this.nameFailures++] ?? Number.POSITIVE_INFINITY)
        return
      }
      this.namesDue = Number.NEGATIVE_INFINITY
      this.nameFailures = 0
      this.gpuNames = new Map([...ids.map((id): [string, null] => [id, null]), ...names])
    })
  }

  private async readBattery(now: number, heavy: boolean): Promise<void> {
    this.batteryTriedAt = now
    const battery = await this.askPower()
    if (!battery) return
    // One without a battery is not asked what it holds.
    const said = battery.present && heavy ? parseMacBattery(await this.askBattery()) : null
    // How worn it is does not change while it is not asked, or does not answer.
    const wear = said ? said.wear : battery.present && this.battery?.value.wear
    const at = this.mono()
    this.battery = { value: this.batteryMeter.read(withWatts({ ...battery, ...(wear && { wear }) }, said?.watts ?? null), at), at }
  }

  private async readSpace(now: number): Promise<void> {
    this.spaceTriedAt = now
    for (const path of SPACE_PATHS) {
      const space = diskSpaceOf(await this.statfs(path))
      if (space) {
        this.space = { value: space, at: now }
        return
      }
    }
  }
}
