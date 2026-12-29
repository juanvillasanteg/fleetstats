// A Windows computer's network, disk, GPU, battery and thermal zone, read without elevation. All
// but the disk's space are asked of the one resident PowerShell (src/win-host.ts), which reads
// them from .NET:
//
//   network   `nic` every reading (5 s), for the adapter that is up and has a default gateway:
//             bytes in and out per second from the adapter's cumulative 64-bit counters. Which one
//             that is, `net` says in the same reading when its counters fail or go back, and within
//             10 s when they stop or when there are more or fewer adapters, addresses or routes than
//             there were, which `nic` counts; and every 10 minutes. Where they cannot be counted, about
//             once a minute, and with no network every 30 s
//   disk      `statfs` of the system drive about once a minute (no request): the volume's size,
//             and used = size − what is free to this user;
//             `disk` about every 20 s: bytes read and written per second over every physical
//             disk, from the PhysicalDisk counters' cumulative totals
//   (at the pace of a panel that shows this computer instead: the disk's traffic and the thermal zone from 1 s up,
//   and the battery and the GPU from 5; and the battery every 5 s for one that has to know when it is
//   unplugged: Showing)
//   GPU       `gpu` about every 30 s, which tells of all there are in one answer: the first is the one
//             with the most memory of its own. What is kept for one in the processor counts only when no
//             other has any. Its utilisation between two requests, from the "GPU Engine" counters (none before
//             Windows 10 1709); its name; and its memory, in use from the "GPU Adapter Memory"
//             counters, in all from what Windows writes in the registry about each GPU
//             (SOFTWARE\Microsoft\DirectX). All of it is Windows' own record, read without
//             nvidia-smi (see `temp`) and without waking a GPU, so on a laptop too: its second GPU
//             is at 0 while it sleeps, and nothing says that it does. The driver of a display that
//             is not there is in the registry too, as one more GPU of the kind it draws with, but has
//             no counters
//   battery   `bat` about once a minute: power line, charge, charging or not, the watts that go in or
//             out, what it holds when full, now and when it was new, how many times it has been
//             charged, and the time until it is empty, as Windows estimates it. Until it is full
//             Windows does not say, nor until it is empty for some minutes after it is unplugged:
//             then it is worked out from the rate the battery says it goes at (minutesAtRate).
//             With a UPS connected, or in a virtual machine, there is no more than the power line,
//             the charge, the state and the time
//   temp      `temp` about every 30 s: the hottest ACPI thermal zone, which may not be the CPU's
//             own sensor, and is left out when too cold to be one (HOST_ZONE_MIN_C); and, on a
//             computer with no battery, unless every GPU above is another maker's, nvidia-smi.exe
//             about every 30 s (0.1 s with one GPU, on a desktop with Windows 11), run by itself rather
//             than through PowerShell: the line about each GPU, found by where it is on the PCI bus, or
//             the only line there is when Windows does not say. While a panel shows this computer one is kept
//             running that says it at its pace, from 1 s up (StayingSmi). A laptop's is not asked: its NVIDIA GPU sleeps while the integrated one
//             works, and nvidia-smi would wake it, which Windows gives no plain way to tell
//             beforehand. Other GPUs' sensors are only reached through native code (see
//             src/win-host.ts)
//   power     `pow` with every reading, a second apart at least: the energy the CPU has used,
//             from which the watts between two answers; and each GPU's watts from its line of
//             nvidia-smi above
//   speed     `speed` with every reading, a second apart at least: how fast the processor goes, between two
//             answers, and its base speed (src/cpu-speed.ts)
//   guests    `vms` every reading: how long the virtual machines have run, WSL 2 among them, which the
//             sampler takes out of the system's part of the CPU's time (cpuDelta in src/sampler.ts).
//             It is asked before the rest and told as soon as it is known, for that time to be read
//             at the same moment
//   memory    `mem` every reading: what Task Manager's memory page shows besides "In use"
//             (available, committed, cached, paged and non-paged pool)
//
// What is read less often than every reading is carried until the next read, with its age; a
// read that fails carries the last value for a while longer, then the value is dropped. Every
// answer is parsed defensively: a figure out of shape is left out, never guessed.
//
// Cost (src/win-host.ts has the figures): once PowerShell is running, a refresh is answered in 10
// to 50 ms, on a desktop with an RTX 4090 too, where `gpu` reads about 1,300 engine counters. Of that, `speed` is
// half a millisecond, as are `disk` and `temp`, where `gpu` is 14. The GPU figure matched Windows' own counters and nvidia-smi under load there (50% against 50%).
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { BatteryMeter, wearOf, withWatts } from './battery.ts'
import { SPEED_RETRY_MS, speedCountOf, SpeedMeter } from './cpu-speed.ts'
import { HOST_ZONE_MIN_C } from './linux-system.ts'
import { biggestGpu, HeldGpus } from './gpus.ts'
import { aged, SYSTEM_MAX_AGE, young, type CpuTemp, type Held } from './held.ts'
import { createRunBounded, type ExecFile, type ExecResult } from './mac-memory.ts'
import { batteryCadenceOf, cadenceOf, cheapCadenceOf, diskSpaceOf, due, GPU_NAME_MAX, heldPower, heldTemp, interfaceLabel, isDiskDue, MAX_VOLUMES, paceOf, plausibleTemp, QUICK_MS, realStatfs, SYSTEM_CADENCE, systemSnapshot, tooSoonForRate, VOLUME_NAME_MAX, EnergyMeter, type EnergyCount, type HeldDiskIo, type HeldSystem, type StatFs } from './mac-system.ts'

export { interfaceLabel }
import type { BatteryReading, GpuMemory, GpuReading, MacSystem, MemoryPair, NetCount, NetReading, TempReading, WinMemory, VolumeReading } from './model.ts'
import { NVIDIA_SMI_ARGS, NVIDIA_SMI_MAX_BYTES, NVIDIA_SMI_TIMEOUT_MS, parseNvidiaSmi, StayingSmi, type NvidiaGpu } from './nvidia-smi.ts'
import type { Guests, Watched } from './sampler.ts'
import { NVIDIA_VENDOR, PowerShellHost, programFiles, readEnv, systemRoot } from './win-host.ts'

/** How long PowerShell has to answer one request. Long, because a slow answer costs nothing
 *  (readings are never waited for) while giving up kills PowerShell, and its first use of the
 *  performance counters can take seconds. */
const REQUEST_TIMEOUT_MS = 10_000
/** For how long the counters of the adapter in use have to stay as they were, after moving, for it to be looked
 *  for again: a reading of every 5 s, and some of those of a panel that asks for one a second. */
const STILL_MS = 4_500
/** How often the adapter in use is looked for, or one while there is none, when nothing says that there is another.
 *  The count stays the same when Windows only puts another of the same adapters first. It can too when one goes as
 *  another comes, but then the counters of the one that goes stop. */
const ADAPTER_MS = 10 * 60_000
/** The least there is between two lists made because the count is another or the counters stop. Virtual machines and
 *  containers can change that count again and again, and a quiet network stops now and then: at worst that is 6
 *  lists a minute, under 1% of one core with 11 adapters. A network that takes some seconds to connect, first its
 *  address and then its gateway, is seen whole by then. */
const LISTS_APART_MS = 10_000
/** How often it is looked for where they cannot be counted, while there is none. */
const OFFLINE_MS = 30_000
/** The memory figures are dropped once this old (a reading is every 5 s). */
const WIN_MEMORY_MAX_AGE_MS = 12_000
/** Longest adapter name kept to tell one adapter from another; Windows allows 255 characters. */
const ADAPTER_NAME_MAX = 256

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

/** A count as JSON carries it: a whole number from 0 up that a double holds exactly. */
export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** `net`'s answer, `{ n, rx, tx }`: the adapter's name as Windows has it and its cumulative
 *  bytes received and sent; null when out of shape. */
export function parseNetAnswer(answer: unknown): { name: string; rx: number; tx: number } | null {
  const a = record(answer)
  if (!a || typeof a.n !== 'string' || a.n === '' || !isCount(a.rx) || !isCount(a.tx)) return null
  return { name: a.n.slice(0, ADAPTER_NAME_MAX), rx: a.rx, tx: a.tx }
}

/** How many adapters, addresses and routes there are, as `net` and `nic` say it: only to tell it from another. */
function countIn(answer: unknown): string | null {
  const count = record(answer)?.k
  return typeof count === 'string' ? count : null
}

/** `disk`'s answer, `{ r, w }`: cumulative bytes read and written over every physical disk. */
export function parseDiskAnswer(answer: unknown): { read: number; write: number } | null {
  const a = record(answer)
  return a && isCount(a.r) && isCount(a.w) ? { read: a.r, write: a.w } : null
}

/** Where Windows does not say what kind a GPU is, one with less memory of its own than this is an
 *  integrated one, which works in the computer's: Intel's are given 128 MB. One that it says is in the
 *  processor is told with what it borrows when it has less. */
const OWN_MEMORY_MIN_BYTES = 2 ** 30
/** Two bits of `AdapterType`, which Windows writes in the registry beside the memory of a GPU: its driver says that it
 *  is in the processor, or that it is not. Microsoft does not document that value, so it may be missing, or be
 *  another thing in another Windows. As far as they have been compared its bits are those of D3DKMT_ADAPTERTYPE,
 *  which it does document, and these two are HybridIntegrated and HybridDiscrete there:
 *  https://learn.microsoft.com/windows-hardware/drivers/ddi/d3dkmthk/ns-d3dkmthk-_d3dkmt_adaptertype */
const IN_PROCESSOR = 0x20
const NOT_IN_PROCESSOR = 0x10
/** Which of the two it says. Both, neither, or no number of 32 bits say nothing. */
const kindOf = (value: unknown): number => (isCount(value) && value < 2 ** 32 ? value & (IN_PROCESSOR | NOT_IN_PROCESSOR) : 0)
/** The most rows of `gpu`'s answer looked at. */
const GPU_ROWS_MAX = 32
/** What the only GPU there is goes by where Windows does not say which it is. */
const NAMELESS = ''
/** How often WMI is asked again for a GPU it did not list, or for where one is. */
export const GPU_FIND_MS = 10 * 60_000

/** `[in use, in all]`, in bytes; null when out of shape. */
function usedOf(value: unknown): MemoryPair | null {
  if (!Array.isArray(value)) return null
  const [used, total] = value
  return isCount(used) && isCount(total) ? { used, total } : null
}

/** One GPU of `gpu`'s answer: what tells it from another (new with each start of Windows or of the
 *  driver), its memory without what it borrows (`own`) and whether it is taken as one that is not in the
 *  processor (`apart`); whether it is NVIDIA's and where it is on the PCI bus, as pciPlace has it; and its
 *  reading, null in the first answer, which has no utilisation. What Windows does not say is null. */
export type WindowsGpu = { id: string; own: number; apart: boolean; nvidia: boolean | null; place: number | null; reading: Omit<GpuReading, 'ageMs' | 'id'> | null }

/** `gpu`'s answer, a row `{ i, v, b, t, n, d, s, p }` for each GPU: its id (`i`), maker (`v`) and place
 *  (`b`); its kind (`t`, kindOf); its name (`n`); the memory of its own (`d`) and the part of the
 *  computer's it may use (`s`), each in use and in all; and its utilisation, 0 to 100 (`p`). An
 *  integrated GPU's memory is the two together, as Task Manager's "GPU memory" is, unless the computer
 *  keeps 1 GB or more for it. Where Windows does not say which is which there is one row, with only a
 *  utilisation. */
export function parseGpuAnswer(answer: unknown): WindowsGpu[] {
  return (Array.isArray(answer) ? answer.slice(0, GPU_ROWS_MAX) : []).flatMap((row) => {
    const a = record(row)
    if (!a) return []
    const name = typeof a.n === 'string' ? a.n.trim().slice(0, GPU_NAME_MAX) : ''
    const own = usedOf(a.d)
    const lent = usedOf(a.s)
    const kind = kindOf(a.t)
    const apart = own !== null && kind !== IN_PROCESSOR && own.total >= (kind === NOT_IN_PROCESSOR ? 1 : OWN_MEMORY_MIN_BYTES)
    let vram: GpuMemory | null = null
    if (apart) vram = own
    else if (own && own.total >= OWN_MEMORY_MIN_BYTES) vram = { ...own, reserved: true }
    else if (own && lent) vram = { used: own.used + lent.used, total: own.total + lent.total, shared: true }
    const reading = typeof a.p === 'number' && a.p >= 0 && a.p <= 100 && {
      percent: Math.round(a.p),
      ...(name ? { name } : {}),
      // The counter can pass the size by a little: Windows keeps some of the memory for itself.
      ...(vram && vram.total > 0 ? { vram: { ...vram, used: Math.min(vram.used, vram.total) } } : {})
    }
    return [{ id: typeof a.i === 'string' ? a.i : NAMELESS, own: own?.total ?? 0, apart, nvidia: isCount(a.v) ? a.v === NVIDIA_VENDOR : null, place: isCount(a.b) ? a.b : null, reading: reading || null }]
  })
}

/** The line of nvidia-smi about the NVIDIA GPU that is at `place`. Where either of them does not
 *  say where it is, the only line there is; never one of several, nor when Windows has several that it
 *  could be of (`alone` false). */
export function nvidiaAt<T extends NvidiaGpu>(gpus: readonly T[], place: number | null, alone = true): T | null {
  const may = gpus.filter((gpu) => (alone && (place === null || gpu.place === null)) || (place !== null && gpu.place === place))
  return may.length === 1 ? may[0]! : null
}

/** `temp`'s answer, `{ z }`: the hottest thermal zone, in kelvin, as a zone's figure (`cpuZone`);
 *  null when out of range, or too cold to be a CPU's (HOST_ZONE_MIN_C). Or `{ c }`: what the board's own sensor of the
 *  CPU says, in °C, which only the Windows of a WSL is asked for (src/ssh-windows.ts). */
export function parseTempAnswer(answer: unknown): CpuTemp | null {
  const a = record(answer)
  const own = a && typeof a.c === 'number' ? plausibleTemp(a.c) : null
  if (own !== null) return { cpuC: own }
  const zone = a && typeof a.z === 'number' ? plausibleTemp(a.z - 273.15, HOST_ZONE_MIN_C) : null
  return zone === null ? null : { cpuC: zone, cpuZone: true }
}

/** `pow`'s answer, `{ e, t }`: the energy every CPU package has used, in µWh, and when the meter
 *  took it, in ms; null when out of shape. */
export function parsePowAnswer(answer: unknown): EnergyCount | null {
  const a = record(answer)
  return a && isCount(a.e) && isCount(a.t) ? { e: a.e, t: a.t } : null
}

/** Where NVIDIA's driver puts nvidia-smi.exe: System32 (drivers since 2019), else NVSMI under
 *  Program Files (older ones). Run by its full path, so nothing on PATH can stand in for it. */
export function nvidiaSmiPaths(env: NodeJS.ProcessEnv): string[] {
  return [path.win32.join(systemRoot(env), 'System32', 'nvidia-smi.exe'), path.win32.join(programFiles(env), 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')]
}
/**
 * The environment nvidia-smi runs in: the worker's own, as qprocess has (a Windows program may
 * not start without SystemRoot), with `ProgramFiles` added when neither it nor `ProgramW6432`
 * has a value. Orca starts a plugin's worker with only a few variables (PATH, SystemRoot,
 * SystemDrive and the like), and without either of those NVML does not start: nvidia-smi
 * prints "Failed to initialize NVML: Unknown Error", run from the worker of a Windows 11
 * desktop with an RTX 4090, while from a terminal it answers.
 */
export function nvidiaSmiEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const own = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === 'string'))
  if (readEnv(env, 'ProgramFiles') || readEnv(env, 'ProgramW6432')) return own
  // Without a copy of the name in another case, which would leave two.
  for (const key of Object.keys(own)) if (key.toUpperCase() === 'PROGRAMFILES') delete own[key]
  return { ...own, ProgramFiles: programFiles(env) }
}
/** nvidia-smi's own runner, apart from every other reader's. */
export const nvidiaRunBounded: ExecFile = createRunBounded()
/** Runs in a row that gave no temperature before nvidia-smi is asked only every
 *  NVIDIA_RETRY_MS (a driver that cannot reach its GPU, or a run that times out). */
export const NVIDIA_TRIES = 3
export const NVIDIA_RETRY_MS = 10 * 60_000

/** `pow` answers in a row with no energy count before it is asked only every POWER_RETRY_MS: a
 *  computer without the meter never has one. */
export const POWER_TRIES = 3
export const POWER_RETRY_MS = 10 * 60_000
/** The same of `speed`, on one whose counters do not have it, and SPEED_RETRY_MS. */
export const SPEED_TRIES = 3

/** Whether nvidia-smi could not be started from `file` at all: it is not there (no NVIDIA
 *  driver), or not this user's to run. */
function isMissing(error: ExecResult['error']): boolean {
  const code = error?.code
  return code === 'ENOENT' || code === 'EACCES' || code === 'EPERM'
}

/** Physical memory or a commit limit beyond this is nonsense (Windows' limit is 128 TB). */
const MAX_MEMORY_BYTES = 2 ** 50

/** `vms`'s answer, `{ t, s }`: how long the virtual machines have run, in ms, and which set of them it
 *  is (Guests); null where that is not known. */
export function parseVmsAnswer(answer: unknown): Guests | null {
  const a = record(answer)
  return a && isCount(a.t) && isCount(a.s) ? { ms: a.t, set: a.s } : null
}

/** `mem`'s answer, `{ a, c, cl, pp, np, k }`: available bytes, the commit charge and limit, paged
 *  and non-paged pool, and the standby and modified lists; null without an available figure. */
export function parseMemAnswer(answer: unknown): WinMemory | null {
  const a = record(answer)
  const bytes = (value: unknown): number | null => (isCount(value) && value <= MAX_MEMORY_BYTES ? value : null)
  const available = a ? bytes(a.a) : null
  if (!a || available === null) return null
  const commitLimit = bytes(a.cl)
  const committed = bytes(a.c)
  return {
    available,
    committed: committed !== null && (commitLimit === null || committed <= commitLimit) ? committed : null,
    commitLimit,
    cached: bytes(a.k),
    pagedPool: bytes(a.pp),
    nonPagedPool: bytes(a.np)
  }
}

/** BatteryChargeStatus: flags, except that 255 is "unknown" and not all of them at once. */
const BATTERY_FLAG = { charging: 8, noBattery: 128, unknown: 255 } as const
/** More minutes than this is no estimate (a beacon carries no more either). */
const MAX_MINUTES = 100_000

/**
 * What .NET's PowerStatus has in `bat`'s answer, `{ line, flag, pct, secs }`: the power line
 * (0 offline, 1 online, 255 unknown), BatteryChargeStatus, the charge in percent and the seconds
 * the battery has left (−1 when Windows has no estimate). And from its report the rate it goes at,
 * in mW, negative while it discharges, and what it holds when full, now and when new, in mWh.
 * `own` false says that they are not of a battery of the computer's own, but of a UPS or of those of
 * both together, or of one that a virtual machine makes up: then only the level, the state and the
 * time go with it. Null when out of shape, or when Windows does not know the battery's status at
 * all: .NET reports the charge as 100% then.
 */
export function parseBatteryAnswer(answer: unknown): BatteryReading | null {
  const a = record(answer)
  if (!a) return null
  const { line, flag, pct, secs, rate, full, design, cycles, own } = a
  if (!isCount(flag) || flag >= BATTERY_FLAG.unknown) return null
  if (flag & BATTERY_FLAG.noBattery) return { present: false, percent: null, state: null, source: line === 1 ? 'ac' : null, minutesRemaining: null }
  const percent = typeof pct === 'number' && pct >= 0 && pct <= 100 ? Math.round(pct) : null
  // Windows has no "charged": on the power line and not charging is charged at 100%, and held
  // below it otherwise (a charge limit, or a charger too weak).
  let state: BatteryReading['state'] = null
  if (flag & BATTERY_FLAG.charging) state = 'charging'
  else if (line === 0) state = 'discharging'
  else if (line === 1) state = percent === 100 ? 'charged' : 'not-charging'
  const minutes = state === 'discharging' && typeof secs === 'number' && secs > 0 ? Math.round(secs / 60) : null
  const battery: BatteryReading = {
    present: true,
    percent,
    state,
    source: line === 1 ? 'ac' : line === 0 ? 'battery' : null,
    minutesRemaining: minutes !== null && minutes <= MAX_MINUTES ? minutes : null
  }
  if (own === false) return battery
  const wear = wearOf(isCount(full) && isCount(design) ? { now: full / 1_000, new: design / 1_000, unit: 'Wh' } : null, Array.isArray(cycles) ? cycles : [])
  return withWatts({ ...battery, ...(wear && { wear }) }, typeof rate === 'number' ? rate / 1_000 : null)
}

/** A rate that would take longer than this for the whole battery is next to none: one that is held
 *  where it is, or that only trickles. */
const WHOLE_BATTERY_MAX_HOURS = 24

/**
 * Minutes until the battery is full (charging) or empty (discharging), from the rest of `bat`'s
 * answer, `{ rate, left, full }`: the rate it goes at, in mW, negative while it discharges, and what
 * it holds and can hold, in mWh. What is to go over that rate, so too few near the end of a charge,
 * which slows down there. Null when Windows does not say, or when the figures do not add up: a rate
 * the other way, or more in it than it can hold.
 */
export function minutesAtRate(answer: unknown, state: BatteryReading['state']): number | null {
  const a = record(answer)
  if (!a || typeof a.rate !== 'number' || !isCount(a.left) || !isCount(a.full) || a.left > a.full) return null
  if (state !== 'charging' && state !== 'discharging') return null
  const [rate, toGo] = state === 'charging' ? [a.rate, a.full - a.left] : [-a.rate, a.left]
  if (rate * WHOLE_BATTERY_MAX_HOURS < a.full) return null
  const minutes = Math.round((toGo / rate) * 60)
  return minutes >= 1 ? minutes : null
}

/** How many rows of `vol`'s answer are looked at: the host sends at most this many. */
const VOL_ROWS_MAX = 32

/**
 * `vol`'s answer, [{ n, l, s, f }]: each local fixed volume, where it is mounted (a drive root,
 * `D:\`, or a folder, `C:\Mounts\Data\`), its label, size and free space, as volumes named as
 * Explorer names them ("Data (D:)", "C:" with no label; a volume in a folder by its label, else
 * its folder), the system drive (`systemRoot`) first and marked main, then at most MAX_VOLUMES.
 * Labels and folders are a person's text: bounded, one line.
 */
export function parseVolAnswer(answer: unknown, systemRoot: string): VolumeReading[] {
  if (!Array.isArray(answer)) return []
  const out: VolumeReading[] = []
  const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()
  for (const row of answer.slice(0, VOL_ROWS_MAX)) {
    if (!row || typeof row !== 'object') continue
    const { n, l, s, f } = row as Record<string, unknown>
    if (typeof n !== 'string' || n.length > 260 || !/^[A-Za-z]:\\(?:[^\\\u0000-\u001f][^\u0000-\u001f]*\\)?$/.test(n)) continue
    if (typeof s !== 'number' || !Number.isSafeInteger(s) || s <= 0 || typeof f !== 'number' || !Number.isSafeInteger(f) || f < 0 || f > s) continue
    const root = n.length === 3
    const label = typeof l === 'string' ? oneLine(l) : ''
    const where = root ? n.slice(0, 2).toUpperCase() : oneLine(n.slice(0, -1))
    const name = root ? (label ? `${label.slice(0, VOLUME_NAME_MAX - 5)} (${where})` : where) : label || where
    if (!name) continue
    const main = n.toUpperCase() === systemRoot.toUpperCase()
    out.push({ name: name.slice(0, VOLUME_NAME_MAX), totalBytes: s, usedBytes: s - f, ...(main ? { main: true } : {}) })
  }
  return out.sort((a, b) => Number(b.main === true) - Number(a.main === true)).slice(0, MAX_VOLUMES)
}

/** The root of the drive Windows is on (`SystemDrive`), `C:\` when the variable is not a drive. */
export function systemDriveRoot(env: NodeJS.ProcessEnv): string {
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'SYSTEMDRIVE')
  const drive = key === undefined ? undefined : env[key]
  return `${drive !== undefined && /^[A-Za-z]:$/.test(drive) ? drive : 'C:'}\\`
}



/**
 * Reads a Windows computer's network, disk, GPU, battery and thermal zone, each on its own
 * cadence. `refresh()` asks PowerShell for what is due (with every reading); `snapshot()` gives
 * what is known now, with ages. Never throws; on any other platform it asks nothing and
 * `snapshot()` is null. The PowerShell host is shared with the process list
 * (src/win-processes.ts), so it is handed in and never stopped here.
 */
export class WindowsSystemReader {
  private readonly host: Pick<PowerShellHost, 'request'>
  private readonly mono: () => number
  /** Null for another computer, whose disks are only read with `vol`. */
  private readonly statfs: StatFs | null
  private readonly platform: string
  private readonly spacePath: string
  /** False while optional work should wait: disk traffic, the GPU and the thermal zone are not
   *  asked for then, and what they last read is carried until it is too old. */
  private readonly heavyAllowed: () => boolean
  private netCounters: { name: string; rx: number; tx: number; at: number } | null = null
  /** When the adapter in use was last looked for, whether there was one, and countIn then. */
  private adapter: { at: number; found: boolean; count: string | null } = { at: Number.NEGATIVE_INFINITY, found: false, count: null }
  /** When `net` was last asked, whether it answered or not. */
  private listedAt = Number.NEGATIVE_INFINITY
  /** When its counters were last seen to move. */
  private movedAt = Number.NEGATIVE_INFINITY
  private net: Held<NetReading> | null = null
  private diskCounters: { read: number; write: number; at: number } | null = null
  private diskIo: HeldDiskIo | null = null
  private diskIoTriedAt = Number.NEGATIVE_INFINITY
  /** What is held of each GPU: from `gpu`, and of those of NVIDIA from nvidia-smi, unless the computer has a
   *  battery. And how Windows told of them last. */
  private readonly gpus = new HeldGpus()
  private found: readonly WindowsGpu[] = []
  private gpuTriedAt = Number.NEGATIVE_INFINITY
  private gpuAsked = false
  /** When WMI was last asked what `gpu` needs of it. */
  private gpuFoundAt = Number.NEGATIVE_INFINITY
  private temp: Held<CpuTemp> | null = null
  private tempTriedAt = Number.NEGATIVE_INFINITY
  /** The places nvidia-smi may be that are still worth trying, and its runs in a row that gave no
   *  temperature. */
  private nvidiaTriedAt = Number.NEGATIVE_INFINITY
  private nvidiaPaths: string[]
  private nvidiaFailures = 0
  /** The one that stays while a panel shows this computer; and whether nvidia-smi has ever said something of a GPU here, as
   *  it has to for one to stay. */
  private readonly staying: StayingSmi | null
  private readonly heard: () => readonly Held<NvidiaGpu>[]
  private nvidiaAnswers = false
  /** The CPU's energy counts, the watts worked out from them, and `pow`'s answers in a row that
   *  had no count. */
  private readonly energy = new EnergyMeter()
  private cpuPower: Held<number> | null = null
  private powerTriedAt = Number.NEGATIVE_INFINITY
  private powerFailures = 0
  private readonly speed = new SpeedMeter()
  private speedTriedAt = Number.NEGATIVE_INFINITY
  private speedFailures = 0
  private readonly exec: ExecFile
  private readonly childEnv: Record<string, string>
  private battery: Held<BatteryReading> | null = null
  private readonly batteryMeter = new BatteryMeter()
  private batteryTriedAt = Number.NEGATIVE_INFINITY
  /** Whether there is one, and its last report took no longer than QUICK_MS. */
  private batteryQuick = false
  /** The last minutes Windows itself gave, while the battery is in use. */
  private estimate: Held<number> | null = null
  private space: Held<{ total: number; used: number }> | null = null
  private volumes: Held<VolumeReading[]> | null = null
  private volumesTriedAt = Number.NEGATIVE_INFINITY
  private memory: Held<WinMemory> | null = null
  private spaceTriedAt = Number.NEGATIVE_INFINITY
  private running: Promise<void> | null = null
  /** How long the virtual machines have run, while the answer is on its way. */
  private guests: Promise<Guests | null> | null = null

  constructor(
    options: {
      host?: Pick<PowerShellHost, 'request'>
      mono?: () => number
      statfs?: StatFs | null
      platform?: string
      env?: NodeJS.ProcessEnv
      heavyAllowed?: () => boolean
      /** Runs nvidia-smi (a test seam). */
      exec?: ExecFile
      /** The one that stays; without it, it is only started for each answer. */
      staying?: StayingSmi
      /** What `nvidia-smi` has said to another that asks it: the WSL of a Windows that is read through it. */
      heard?: () => readonly Held<NvidiaGpu>[]
    } = {}
  ) {
    this.platform = options.platform ?? process.platform
    this.host = options.host ?? new PowerShellHost({ platform: this.platform })
    this.mono = options.mono ?? (() => performance.now())
    this.statfs = options.statfs === undefined ? realStatfs : options.statfs
    this.spacePath = systemDriveRoot(options.env ?? process.env)
    this.heavyAllowed = options.heavyAllowed ?? (() => true)
    this.exec = options.exec ?? nvidiaRunBounded
    this.staying = options.staying ?? null
    this.heard = options.heard ?? (() => this.staying?.lines ?? [])
    const env = options.env ?? process.env
    this.nvidiaPaths = nvidiaSmiPaths(env)
    this.childEnv = nvidiaSmiEnv(env)
  }

  /** Reads what is due. A refresh still running is joined, not started again; but how long the virtual
   *  machines have run is asked for each time that somebody wants to know (`guests`), unless that is on its way. */
  refresh(watched: Watched = {}, guests?: (guests: Guests | null) => void): Promise<void> {
    if (this.platform !== 'win32') return Promise.resolve()
    // With each of them, also while the one before goes on: it does not outlast the panel for that.
    this.keepNvidia(watched)
    // PowerShell answers one request at a time. This one, which the sampler waits for, takes 3 ms and goes
    // before all the rest: with the processor at its limit, finding the network adapter can take over a second.
    if (guests) {
      this.guests ??= this.ask('vms', true).then((answer) => {
        this.guests = null
        return parseVmsAnswer(answer)
      })
    }
    const told = guests && this.guests!.then(guests)
    this.running ??= this.readDue(watched)
      .catch(() => undefined)
      .finally(() => {
        this.running = null
      })
    return Promise.all([told, this.running]).then(() => undefined)
  }

  /** What is known now: each part with its age, or null where there is nothing young enough. */
  snapshot(): MacSystem | null {
    if (this.platform !== 'win32') return null
    const now = this.mono()
    const { gpu, temp, watts, drawn, others } = this.gpus.told(now)
    const system = systemSnapshot({ net: this.net, diskIo: this.diskIo, space: this.space, volumes: this.volumes, gpu, gpus: others, battery: this.battery, temp: heldTemp(this.temp, temp, now), power: heldPower(this.cpuPower, watts, now, drawn), speed: this.speed.told(now) }, now)
    const memory = young(this.memory, WIN_MEMORY_MAX_AGE_MS, now)
    return memory ? { ...system, winMemory: aged(memory, now) } : system
  }


  netCount(): NetCount | null {
    const last = this.netCounters
    return last && { of: last.name, rx: last.rx, tx: last.tx, at: last.at }
  }

  diskRead(): HeldDiskIo | null {
    return this.diskIo
  }

  private async readDue(watched: Watched): Promise<void> {
    const now = this.mono()
    const heavy = this.heavyAllowed()
    // PowerShell answers one request at a time, in the order asked: first what is read every time.
    const jobs: Promise<void>[] = [this.readNet(), this.readMemory()]
    // While a panel shows this computer, the disk's traffic, the GPU, the thermal zone and a battery that is quick to
    // answer are read more often: not every second those of a computer that does not have them.
    if (heavy && isDiskDue(now, this.diskCounters ? watched : {}, this.diskIo, this.diskIoTriedAt)) jobs.push(this.readDiskIo(now))
    if (heavy && due(this.gpuTriedAt, now, cadenceOf(SYSTEM_CADENCE.gpuMs, watched))) jobs.push(this.readGpu(now))
    if (due(this.batteryTriedAt, now, batteryCadenceOf(this.batteryQuick ? watched : {}))) jobs.push(this.readBattery(now))
    if (this.statfs && due(this.spaceTriedAt, now, SYSTEM_CADENCE.spaceMs)) this.readSpace(this.statfs, now)
    if (due(this.volumesTriedAt, now, SYSTEM_CADENCE.spaceMs)) jobs.push(this.readVolumes(now))
    // Asked last, so no other reading waits behind a thermal zone that is slow to answer.
    if (heavy && due(this.tempTriedAt, now, (this.temp ? cheapCadenceOf : cadenceOf)(SYSTEM_CADENCE.tempMs, watched))) jobs.push(this.readTemp(now))
    // After the thermal zone, for the same reason: the first look for its counters can be slow.
    if (heavy && due(this.powerTriedAt, now, this.powerFailures >= POWER_TRIES ? POWER_RETRY_MS : SYSTEM_CADENCE.powerMs)) jobs.push(this.readPower(now))
    if (heavy && due(this.speedTriedAt, now, this.speedFailures >= SPEED_TRIES ? SPEED_RETRY_MS : SYSTEM_CADENCE.speedMs)) jobs.push(this.readSpeed(now))
    // nvidia-smi is started on its own cadence, watched or not: each run starts its driver library.
    // Not through PowerShell, so it holds up none of its answers. Not while there is one that stays.
    const nvidiaEvery = this.nvidiaFailures >= NVIDIA_TRIES ? NVIDIA_RETRY_MS : SYSTEM_CADENCE.tempMs
    if (this.mayAskNvidia && !this.staying?.isThere && due(this.nvidiaTriedAt, now, nvidiaEvery)) jobs.push(this.readNvidia(now))
    await Promise.all(jobs)
  }

  /** Whether nvidia-smi may be run: only on a computer known to have no battery, whose NVIDIA GPU never sleeps for the
   *  integrated one, and unless every GPU is another maker's. */
  private get mayAskNvidia(): boolean {
    return this.heavyAllowed() && this.mayBeNvidia.length > 0 && this.battery?.value.present === false && this.nvidiaPaths.length > 0
  }

  /** While a panel shows this computer one stays running, and what it has said is told; or nothing, if it has failed, until
   *  one that is started now for that answers. */
  private keepNvidia(watched: Watched): void {
    const every = this.nvidiaAnswers && this.mayAskNvidia ? paceOf(watched) : undefined
    // One that is started for an answer runs only while something is being read.
    if (this.staying?.keep(every ? { file: this.nvidiaPaths[0]!, every, env: this.childEnv } : null, this.running !== null)) {
      for (const { id } of this.mayBeNvidia) this.gpus.unsay(id, 'temp', 'watts')
      this.nvidiaTriedAt = Number.NEGATIVE_INFINITY
    }
    const lines = this.heard()
    if (lines.length === 0) return
    this.tellNvidia(lines)
    this.nvidiaTriedAt = this.mono()
  }

  /** Every fixed volume (parseVolAnswer), the system drive first. Kept as it was only when the
   *  host gave no list: a drive taken out goes at once. */
  private async readVolumes(now: number): Promise<void> {
    this.volumesTriedAt = now
    const answer = await this.ask('vol')
    if (!Array.isArray(answer)) return
    this.volumes = { value: parseVolAnswer(answer, this.spacePath), at: now }
    const main = this.statfs === null && this.volumes.value.find((volume) => volume.main)
    if (main) this.space = { value: { total: main.totalBytes, used: main.usedBytes }, at: now }
  }

  private async ask(command: string, ahead = false): Promise<unknown> {
    try {
      return await this.host.request(command, REQUEST_TIMEOUT_MS, ahead)
    } catch {
      return null
    }
  }

  private async readMemory(): Promise<void> {
    const memory = parseMemAnswer(await this.ask('mem'))
    if (memory) this.memory = { value: memory, at: this.mono() }
  }

  private async readNet(): Promise<void> {
    const last = this.netCounters
    const now = this.mono()
    if (last && tooSoonForRate(last.at, now)) return
    // Finding the adapter costs far more than its counters (src/win-host.ts), and it is nearly always the same.
    const { at: soughtAt, found, count } = this.adapter
    const isDue = due(soughtAt, now, count !== null ? ADAPTER_MS : found ? SYSTEM_CADENCE.routeMs : OFFLINE_MS)
    if (!found && !isDue && count === null) return
    const told = isDue ? null : await this.ask('nic')
    let counters = parseNetAnswer(told)
    // One that is not connected any more is not said to be: its counters stop.
    const hasStopped = counters?.rx === last?.rx && counters?.tx === last?.tx && this.movedAt > soughtAt && now - this.movedAt >= STILL_MS
    const isAnother = told !== null && count !== null && countIn(told) !== count
    const wentBack = counters && last && (counters.rx < last.rx || counters.tx < last.tx)
    if (isDue || (found && !counters) || wentBack || ((hasStopped || isAnother) && due(this.listedAt, now, LISTS_APART_MS))) {
      this.listedAt = now
      const answer = await this.ask('net')
      // One that failed is asked again. Meanwhile the counters that `nic` gave are good, unless they are of another.
      if (answer !== null || wentBack) counters = parseNetAnswer(answer)
      if (answer !== null) this.adapter = { at: now, found: counters !== null, count: countIn(answer) }
    }
    const at = this.mono()
    // There is nothing to show, and what was shown grows old.
    if (!counters) return
    if (last?.name === counters.name && (last.rx !== counters.rx || last.tx !== counters.tx)) this.movedAt = at
    let rates: { rx: number; tx: number } | null = null
    // By the name Windows has, not the label made of it: two adapters can share a label.
    if (last && last.name === counters.name && counters.rx >= last.rx && counters.tx >= last.tx) {
      const seconds = (at - last.at) / 1000
      if (seconds >= 0.5) rates = { rx: Math.round((counters.rx - last.rx) / seconds), tx: Math.round((counters.tx - last.tx) / seconds) }
    }
    this.netCounters = { ...counters, at }
    this.net = { value: { iface: interfaceLabel(counters.name), rxBytesPerSec: rates?.rx ?? null, txBytesPerSec: rates?.tx ?? null }, at }
  }

  private async readDiskIo(now: number): Promise<void> {
    this.diskIoTriedAt = now
    const counters = parseDiskAnswer(await this.ask('disk'))
    const at = this.mono()
    if (!counters) return
    const last = this.diskCounters
    this.diskCounters = { ...counters, at }
    if (!last) return
    const seconds = (at - last.at) / 1000
    if (!(seconds >= 0.5)) return
    // The totals are over the disks there are now, so one falls when a disk is taken out: no
    // rate from a total that went back.
    const rate = (before: number, after: number): number | null => (after >= before ? Math.round((after - before) / seconds) : null)
    const read = rate(last.read, counters.read)
    const write = rate(last.write, counters.write)
    this.diskIo = read === null && write === null ? null : { value: { read, write }, at, over: at - last.at }
  }

  private async readGpu(now: number): Promise<void> {
    this.gpuTriedAt = now
    // Once it is known which there are, a row that does not say whose it is adds nothing.
    const found = parseGpuAnswer(await this.ask('gpu')).filter(({ id }) => id !== NAMELESS || this.found.every(({ id }) => id === NAMELESS))
    const at = this.mono()
    if (found.length > 0) {
      this.found = found
      this.gpus.there(found.map(({ id }) => id))
      for (const { id, reading } of found) if (reading) this.gpus.says({ id, ...reading }, at)
      const apart = found.filter((gpu) => gpu.apart)
      this.gpus.first = biggestGpu(apart.length > 0 ? apart : found, this.gpus.first)!.id
    }
    // The first request has WMI asked. What it did not have then it may have later.
    if (!this.gpuAsked) this.gpuFoundAt = now
    else if ((found.length === 0 || found.some(({ nvidia, place }) => nvidia && place === null)) && due(this.gpuFoundAt, now, GPU_FIND_MS)) {
      this.gpuFoundAt = now
      await this.ask('find')
    }
    // PowerShell's first answer has no utilisation: it has only then taken the samples the next is
    // worked out from. So the second is asked for with the next reading, not half a minute on.
    // Once only: a computer without these counters answers null every time.
    if (!this.gpuAsked && !found.some(({ reading }) => reading)) this.gpuTriedAt = Number.NEGATIVE_INFINITY
    this.gpuAsked = true
  }

  private async readTemp(now: number): Promise<void> {
    this.tempTriedAt = now
    const answer = await this.ask('temp')
    // No answer carries the last figure until it is too old. A zone that is not the CPU's does
    // not: what it said before is dropped at once.
    if (answer === null) return
    const temp = parseTempAnswer(answer)
    this.temp = temp ? { value: temp, at: this.mono() } : null
  }

  /** The CPU's watts between `pow`'s energy counts (EnergyMeter). */
  private async readPower(now: number): Promise<void> {
    this.powerTriedAt = now
    const count = parsePowAnswer(await this.ask('pow'))
    this.powerFailures = count ? 0 : this.powerFailures + 1
    const watts = count ? this.energy.note(count) : null
    if (watts !== null) this.cpuPower = { value: watts, at: this.mono() }
  }

  /** How fast the processor has gone between `speed`'s answers. */
  private async readSpeed(now: number): Promise<void> {
    this.speedTriedAt = now
    const count = speedCountOf(await this.ask('speed'))
    this.speedFailures = count ? 0 : this.speedFailures + 1
    if (count) this.speed.note(count, this.mono())
  }

  /** Those that nvidia-smi may tell of. Until Windows has said which there are, one is supposed. */
  private get mayBeNvidia(): readonly Pick<WindowsGpu, 'id' | 'place'>[] {
    return this.found.length > 0 ? this.found.filter(({ nvidia }) => nvidia !== false) : [{ id: NAMELESS, place: null }]
  }

  /** The temperature and the watts of each GPU of NVIDIA, from the first place nvidia-smi is. One that is
   *  not there is not tried again; with none left, nvidia-smi is never run. */
  private async readNvidia(now: number): Promise<void> {
    this.nvidiaTriedAt = now
    while (this.nvidiaPaths.length > 0) {
      const out = await this.exec(this.nvidiaPaths[0]!, NVIDIA_SMI_ARGS, { timeout: NVIDIA_SMI_TIMEOUT_MS, maxBuffer: NVIDIA_SMI_MAX_BYTES, env: this.childEnv })
      if (isMissing(out.error)) {
        this.nvidiaPaths.shift()
        continue
      }
      const at = this.mono()
      const lines = out.error ? [] : parseNvidiaSmi(out.stdout).map((value) => ({ value, at }))
      if (lines.length > 0) this.nvidiaAnswers = true
      // A run that gives nothing carries the last figure until it is too old.
      this.nvidiaFailures = this.tellNvidia(lines) ? 0 : this.nvidiaFailures + 1
      return
    }
  }

  /** Holds what nvidia-smi says of each GPU. Whether there is a temperature among it. */
  private tellNvidia(lines: readonly Held<NvidiaGpu>[]): boolean {
    if (this.found.length === 0) {
      this.gpus.there([NAMELESS])
      this.gpus.first = NAMELESS
    }
    const nvidia = this.mayBeNvidia
    const said = lines.map(({ value, at }) => ({ ...value, at }))
    const told = nvidia.flatMap(({ id, place }) => {
      const line = nvidiaAt(said, place, nvidia.length === 1)
      return line ? [{ ...line, id }] : []
    })
    for (const { id, tempC, watts, at } of told) this.gpus.says({ id, tempC, watts }, at)
    return told.some(({ tempC }) => tempC !== null)
  }

  private async readBattery(now: number): Promise<void> {
    this.batteryTriedAt = now
    const answer = await this.ask('bat')
    const battery = parseBatteryAnswer(answer)
    const ms = record(answer)?.ms
    this.batteryQuick = typeof ms === 'number' && ms <= QUICK_MS
    if (!battery) return
    const { state, minutesRemaining } = battery
    // The rate is that of the moment, and what comes of it can be hours away from Windows' estimate.
    // So that the two do not take turns, that estimate is carried when Windows misses one, for as
    // long as any reading of the battery is.
    if (state !== 'discharging') this.estimate = null
    else if (minutesRemaining !== null) this.estimate = { value: minutesRemaining, at: now }
    const estimate = young(this.estimate, SYSTEM_MAX_AGE.batteryMs, now)
    this.battery = { value: this.batteryMeter.read({ ...battery, minutesRemaining: estimate?.value ?? null }, now, (state) => minutesAtRate(answer, state)), at: this.mono() }
  }

  private readSpace(statfs: StatFs, now: number): void {
    this.spaceTriedAt = now
    let space: { total: number; used: number } | null = null
    try {
      space = diskSpaceOf(statfs(this.spacePath))
    } catch {
      space = null
    }
    if (space) this.space = { value: space, at: now }
  }
}

