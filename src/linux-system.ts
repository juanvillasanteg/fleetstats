// A Linux computer's network, disk, GPU, battery and temperatures, from files the kernel serves,
// read without privileges and without a shell:
//
//   network   /proc/net/dev every reading (5 s), for the interface the default route goes out of
//             (/proc/net/route, or /proc/net/ipv6_route where there is no IPv4 default; about
//             once a minute): bytes in and out per second from the interface's cumulative
//             64-bit counters
//   disk      `statfs` of `/` about once a minute (no file read): the volume's size, and used =
//             size − available, as `df` counts available; /proc/diskstats about every 20 s:
//             bytes read and written per second, summed over every whole physical disk (the
//             devices listed in /sys/block, less those that only pass traffic on to another:
//             loop, device mapper, md and the like, so traffic through LVM, LUKS or RAID is
//             counted once). While a panel shows this computer, at its pace from 1 s up; not over SSH, where it
//             costs the host a program each time
//   GPU       about every 30 s, each by itself. The first is that with the most memory of its own that
//             gives any figure (src/gpus.ts):
//             /sys/class/drm/card<N>/device/gpu_busy_percent (AMD's driver) or, only where
//             NVIDIA's driver is loaded, its line of `nvidia-smi`, which gives its name, its
//             memory and its watts too, of all of NVIDIA's in one run. None is in a processor whose
//             watts are read, so they are in no other figure. Which model a card is (`device/device`) tells it from
//             another that gets its number. Intel's driver gives no figure without privileges, so
//             there is none for it. A GPU the kernel has put to sleep (a laptop's second one) is
//             not asked: asking would wake it. It does nothing while it sleeps, so it is at 0.
//             How much memory it has does not wake it on AMD (`mem_info_vram_total`, a figure its
//             driver keeps); on NVIDIA it does, and so does its name in /proc on the drivers up to
//             550, so both are what they were when it was last awake. `nvidia-smi` would wake every
//             one of NVIDIA's, so while one sleeps none is asked. An AMD one that is awake, is not
//             the first and may be put to sleep (`power/control` is `auto`) is not asked more than every
//             30 s, or it would not be still for long enough (`isSpared`); nor are NVIDIA's when none of
//             them is the first, but when one is, they are asked with it, at the pace of a panel that shows
//             the machine, from 5 s up. So is every AMD one of a host over SSH that is awake: which GPU is the first is
//             not known there (src/ssh-scripts.ts). Each AMD one after the first costs five small files and
//             those of its sensor; each of NVIDIA's, nothing
//             WSL has `nvidia-smi`, but nothing there says whether the GPU sleeps: while the
//             computer is on battery it is not run, and there is no GPU.
//             While a panel shows this computer, not over SSH, one `nvidia-smi` stays running and says all of that at
//             its pace, from 1 s up (StayingSmi). It holds the GPU open, which would never go to sleep: so only on a computer
//             known to have no battery, and where the kernel may put none of NVIDIA's to sleep (`power/control` is
//             `on`; WSL does not say). Anywhere else it is started every 5 s, as above
//   battery   /sys/class/power_supply about once a minute or, if it is quick, at the pace of a panel
//             that shows the machine, from 5 s up, and every 5 s for one that has to know when it is
//             unplugged (Showing): power source, charge, state, the watts that go in or out,
//             the time remaining worked out from them, what it holds when full, now and when it was
//             new, and how many times it has been charged. That of a virtual machine, WSL among
//             them, is made up: it has the charge and the state of the real one, and so the time,
//             but its watts and what it holds are of a battery that there is not
//   temp      /sys/class/hwmon about every 30 s: the CPU's sensor (`coretemp`'s package,
//             `k10temp`'s or `zenpower`'s die, a SoC's CPU zones), else the CPU's thermal zone
//             in /sys/class/thermal; and that of each GPU above: its own chip (`amdgpu`'s edge), or
//             `nvidia-smi`'s `temperature.gpu`, asked in the run that reads its utilisation. Where
//             no GPU says how busy it is, the hottest chip that is one's (`nouveau`, `i915`, `xe`,
//             a SoC's GPU zone). A GPU that is asleep is not asked, as above
//   speed     only the one the processor is sold with, until it is known: cpu0's cpufreq/base_frequency (Intel) or
//             acpi_cppc/nominal_freq (AMD, and servers with ARM). In WSL, which has neither, its Windows says that
//             and how fast it goes now, beside the energy that the CPU has used (src/cpu-speed.ts)
//
// What is read less often than every reading is carried until the next read, with its age; a
// read that fails carries the last value for a while longer, then the value is dropped. Every
// file is parsed defensively: a figure out of shape is left out, never guessed.
//
// Cost: file reads only. Each is a small text the kernel writes on the spot (nothing waits for a
// disk), read to its end and refused past 1 MiB. A reading is one read of /proc/net/dev; the
// other parts are a handful of reads each on their cadence: 0.4 ms of processor for the disk's traffic, and from 2 to 10
// for the sensors, by how many there are. The one child process is
// `nvidia-smi`, and only on a computer that has NVIDIA's driver. In a Linux
// virtual machine on an Apple M1 Max (kernel 7.0, Node 24) a reading took about 1 ms of CPU, and
// about 4 ms when every part was due; no GPU or battery was there to be read. In WSL, how fast the processor goes
// takes its Windows a quarter of a millisecond of each reading, in an answer that comes anyway.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { close, open, read } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { BatteryMeter, HELD_W, wearOf, withWatts } from './battery.ts'
import { createRunBounded, type ExecFile } from './mac-memory.ts'
import { GPUS_MAX } from './bounds.ts'
import { NVIDIA_SMI_ARGS, NVIDIA_SMI_MAX_BYTES, parseNvidiaSmi, pciPlace, StayingSmi, type NvidiaGpu } from './nvidia-smi.ts'
import { plausibleMhz, READ_SPEED, SPEED_RETRY_MS, speedCountOf, SpeedMeter, type SpeedCount } from './cpu-speed.ts'
import { biggestGpu, HeldGpus } from './gpus.ts'
import { SYSTEM_MAX_AGE, young, type CpuTemp, type GpuTemp, type Held } from './held.ts'
import {
  batteryCadenceOf,
  cadenceOf,
  isQuick,
  QUICK_MS,
  diskSpaceOf,
  due,
  EnergyMeter,
  heldPower,
  heldTemp,
  heldVolumes,
  interfaceLabel,
  isDiskDue,
  MAX_VOLUMES,
  paceOf,
  plausibleTemp,
  readVolumes,
  realStatfs,
  realStatfsAsync,
  SYSTEM_CADENCE,
  systemSnapshot,
  tooSoonForRate,
  type EnergyCount,
  type HeldDiskIo,
  type HeldSystem,
  type StatFs,
  type StatFsAsync,
  type VolumePlace,
  VOLUME_DEADLINE_MS,
  VOLUME_READS_MAX
} from './mac-system.ts'
import type { BatteryReading, BatteryWear, MacSystem, MemoryPair, NetCount, NetReading, TempReading, VolumeReading } from './model.ts'
import type { Watched } from './sampler.ts'
import { spawn } from './start.ts'
import { READ_PC } from './win-about.ts'
import { OWN_MODULES } from './win-host.ts'

export const PROC_NET_ROUTE_PATH = '/proc/net/route'
export const PROC_NET_IPV6_ROUTE_PATH = '/proc/net/ipv6_route'
export const PROC_NET_DEV_PATH = '/proc/net/dev'
export const PROC_DISKSTATS_PATH = '/proc/diskstats'
export const PROC_MOUNTS_PATH = '/proc/self/mounts'
/** The same list with each mount's root within its filesystem; /proc/self/mounts where it is missing. */
export const PROC_MOUNTINFO_PATH = '/proc/self/mountinfo'
export const SYS_BLOCK_PATH = '/sys/block'
export const SYS_DRM_PATH = '/sys/class/drm'
export const SYS_PCI_DEVICES_PATH = '/sys/bus/pci/devices'
export const SYS_POWER_SUPPLY_PATH = '/sys/class/power_supply'
/** The base speed of the processor, in kHz and in MHz. */
export const BASE_PATHS = ['/sys/devices/system/cpu/cpu0/cpufreq/base_frequency', '/sys/devices/system/cpu/cpu0/acpi_cppc/nominal_freq'] as const
export const SYS_HWMON_PATH = '/sys/class/hwmon'
export const SYS_THERMAL_PATH = '/sys/class/thermal'
export const NVIDIA_VERSION_PATH = '/proc/driver/nvidia/version'
export const NVIDIA_GPUS_PATH = '/proc/driver/nvidia/gpus'
export const NVIDIA_SMI_PATH = '/usr/bin/nvidia-smi'
/** Where WSL puts what comes from its Windows, `nvidia-smi` among it. */
export const WSL_LIB_PATH = '/usr/lib/wsl/lib'
/** Where OpenZFS installs `zfs`, for each pool's size and use (`zfs list`). */
export const ZFS_PATHS = ['/usr/sbin/zfs', '/sbin/zfs', '/usr/local/sbin/zfs'] as const
const ZFS_MAX_BYTES = 16 * 1024
/** A ZFS pool's name: a letter, then letters, digits, spaces and _ - . : (never an option to zfs). */
const ZFS_POOL = /^[A-Za-z][A-Za-z0-9_.: -]{0,254}$/
/** The main volume: `/`, except where `/` is a small read-only image (Fedora Atomic and CoreOS
 *  mount a composefs of a few MB there, always full) and the real disk is under `/sysroot` and
 *  `/var`. The first of these with at least SPACE_MIN_BYTES is taken, else the first readable. */
export const LINUX_SPACE_PATHS = ['/', '/sysroot', '/var'] as const
export const SPACE_MIN_BYTES = 2 ** 30
/** A refresh still running after this long is no longer waited for (a read of a driver's file
 *  can hang in the kernel). The part that hung is not read again until that read returns. */
export const REFRESH_DEADLINE_MS = 5_000
/** `nvidia-smi` wakes the driver first on a server without persistence mode, which takes seconds. */
const TIMEOUT_MS = 5_000
/** This reader's own bounded runner, apart from the memory reads' (src/mac-memory.ts). */
export const linuxSystemRunBounded: ExecFile = createRunBounded()
/** The most a file read here may hold. The kernel's own are a few KB; /etc/passwd
 *  (src/linux-processes.ts) is the only one a person writes. */
export const MAX_FILE_BYTES = 1024 * 1024
const MAX_DISKS = 256
const MAX_SUPPLIES = 32
/** WSL's kernel has no sensors and no energy counter, so a WSL machine's CPU temperature and the
 *  energy its CPU has used are asked of its Windows host, through WSL's interop and Windows' own
 *  PowerShell, by its full path. Starting PowerShell costs seconds of CPU, so one is kept running
 *  and answers a line for each line it is sent (createWslHostTemp). Sent `power`, it answers the
 *  energy and the speed alone; sent `about <n>`, which computer that is and what memory it has (see
 *  windowsOfWsl in src/linux-about.ts); sent anything else, the temperature and then those two:
 *    `cpu <°C>`   the board's own CPU sensor, where it has one that can be read: a Gigabyte
 *                 board's, from its ACPI method `ZFCGetCurrentTemp` (sensor 2 is the CPU's, the
 *                 one that follows its load), which answers only an elevated session; a board
 *                 without it, or a session it refuses, is not asked again by that PowerShell (the
 *                 failed call is most of what a question costs);
 *    `zone <K>`   else the hottest ACPI thermal zone, in kelvin, as src/win-host.ts reads it on
 *                 Windows, or 0 when there is none;
 *    `energy <µWh> <ms>`
 *                 the energy every CPU package has used and when the meter took it, as
 *                 src/win-host.ts reads them on Windows (`pow`); left out where Windows has no
 *                 such meter;
 *    `speed <GHz by time> <time> <MHz>`
 *                 what Windows counts of how fast the processor goes, and its base speed (READ_SPEED in
 *                 src/cpu-speed.ts); the first two are 0 where it only has the base one. */
export const PROC_OSRELEASE_PATH = '/proc/sys/kernel/osrelease'
export const WSL_POWERSHELL_PATH = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe'
/** How much there is in each piece of what is asked in pieces (inPieces, src/about.ts): over SSH one has to fit in a
 *  frame, with its mark and what it is of (src/ssh-scripts.ts). */
export const PIECE = 400
/** Asks for `cpu <C>`: it leaves in `$r` whether the board said it, and how much. On another board it fails. */
export const readBoard = (options = ''): string =>
  `$i = Get-CimInstance -Namespace root/wmi -ClassName GSA1_ACPIMethod -ErrorAction Stop${options}; $r = Invoke-CimMethod -InputObject $i -MethodName ZFCGetCurrentTemp -Arguments @{ id = [uint32]2 } -ErrorAction Stop${options};`
export const WSL_HOST_TEMP_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-Command',
  [
    `${OWN_MODULES};`,
    '$g = $true;',
    'while ($null -ne ($q = [Console]::In.ReadLine())) {',
    // It is read with the first piece. As base64, because what makers write can have any letter.
    `if ($q.StartsWith('about ')) { try { $b = [int]$q.Substring(6); if ($b -eq 0) { ${READ_PC.replace(/\n\s*/g, ' ')} $a = @([System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $r -Compress -Depth 4))) -split '(.{${PIECE}})' -ne '') };`,
    "[Console]::Out.WriteLine('about ' + $a.Count + ' ' + $a[$b]) } catch { [Console]::Out.WriteLine('about 0') }; continue };",
    "$t = ''; $w = ''; $v = '';",
    "if ($q -ne 'power') {",
    '$t = $null;',
    `if ($g) { try { ${readBoard()} if ($r.ReturnValue -and $r.value -gt 0) { $t = 'cpu ' + $r.value } } catch { $g = $false } }`,
    "if ($null -eq $t) { $z = 0; try { if ([System.Diagnostics.PerformanceCounterCategory]::Exists('Thermal Zone Information')) { $c = (New-Object System.Diagnostics.PerformanceCounterCategory('Thermal Zone Information')).ReadCategory()['temperature']; if ($null -ne $c) { foreach ($e in $c.GetEnumerator()) { if ($e.Value.RawValue -gt $z) { $z = $e.Value.RawValue } } } } } catch { }; $t = 'zone ' + $z }",
    '}',
    "try { if ([System.Diagnostics.PerformanceCounterCategory]::Exists('Energy Meter')) { $d = (New-Object System.Diagnostics.PerformanceCounterCategory('Energy Meter')).ReadCategory(); $e = [long]0; $m = $null; foreach ($x in $d['energy'].GetEnumerator()) { if ($x.Value.InstanceName -match '_pkg$') { $e = $e + $x.Value.RawValue; if ($null -eq $m) { $m = $d['time'][$x.Key].RawValue } } }; if ($null -ne $m) { $w = ' energy ' + [long][Math]::Floor($e / 1000000) + ' ' + $m } } } catch { }",
    `try { ${READ_SPEED.replace(/\n/g, ' ')} $v = ' speed ' + ($s -join ' ') } catch { };`,
    '[Console]::Out.WriteLine(($t + $w + $v).Trim()) }'
  ].join(' ')
] as const
/** PowerShell takes seconds to start, more on a busy machine. */
export const WSL_HOST_TEMP_TIMEOUT_MS = 25_000
const WSL_HOST_TEMP_MAX_BYTES = 256
/** The longest line that is taken for an answer. */
const WSL_HOST_LINE_MAX = 1_024
/** How long a reading waits for the host's answer, so that it carries this reading's figures: a
 *  PowerShell that is running answers in tens of ms. Shorter than the wait of the reading itself
 *  (SYSTEM_WAIT_MS in src/sampler.ts); one still starting is not waited for. */
const WSL_HOST_WAIT_MS = 200

/** Asks a WSL machine's Windows host for its CPU's energy count, and with `temp` for its
 *  temperature too, or for what that computer is: the answer's line, or null. */
export type AskWindows = (question?: 'temp' | 'power' | `about ${number}`) => Promise<string | null>

/**
 * An AskWindows over one PowerShell kept running (WSL_HOST_TEMP_ARGS), started with the first
 * question. One question after another; one unanswered after WSL_HOST_TEMP_TIMEOUT_MS, or answered
 * with too much, ends that PowerShell, and the next question starts another. PowerShell ends by
 * itself when this process does: its input closes.
 */
export function createWslHostTemp(start: () => ChildProcessWithoutNullStreams = () => spawn(WSL_POWERSHELL_PATH, WSL_HOST_TEMP_ARGS, { stdio: 'pipe' })): AskWindows {
  let child: ChildProcessWithoutNullStreams | null = null
  let settle: ((line: string | null) => void) | null = null
  let buffer = ''
  const end = (which: ChildProcessWithoutNullStreams): void => {
    if (child !== which) return
    child = null
    buffer = ''
    which.kill()
    settle?.(null)
  }
  const open = (): ChildProcessWithoutNullStreams => {
    const next = start()
    next.on('error', () => end(next))
    next.on('close', () => end(next))
    next.stdin.on('error', () => end(next))
    next.stderr.resume()
    next.stdout.setEncoding('utf8')
    next.stdout.on('data', (chunk: string) => {
      if (child !== next) return
      buffer += chunk
      const at = buffer.indexOf('\n')
      if (at < 0) {
        if (buffer.length > WSL_HOST_LINE_MAX) end(next)
        return
      }
      const line = buffer.slice(0, at)
      buffer = ''
      settle?.(line)
    })
    return next
  }
  const askNow = (question: string): Promise<string | null> =>
    new Promise((resolve) => {
      let asked: ChildProcessWithoutNullStreams
      try {
        asked = child ??= open()
      } catch {
        resolve(null)
        return
      }
      const timer = setTimeout(() => end(asked), WSL_HOST_TEMP_TIMEOUT_MS)
      timer.unref?.()
      settle = (line) => {
        clearTimeout(timer)
        settle = null
        resolve(line)
      }
      asked.stdin.write(`${question}\n`)
    })
  let last: Promise<string | null> = Promise.resolve(null)
  return (question = 'temp') => (last = last.then(() => askNow(question)))
}

/** Below this a zone is not a CPU's: some desktop boards report one fixed at about 17 °C. */
export const HOST_ZONE_MIN_C = 20
/** The most hwmon chips and thermal zones looked at, and temperature inputs read per chip. */
const MAX_HWMON = 128
const MAX_HWMON_INPUTS = 16

// --- reading files ---------------------------------------------------------------------------

export type ReadFile = (path: string) => Promise<string | null>
export type ReadDir = (path: string) => Promise<string[] | null>

/** Small enough to come out of Node's buffer pool: nearly every file read here fits in it. */
const FIRST_CHUNK_BYTES = 2_048
const NEXT_CHUNK_BYTES = 64 * 1024

// With plain descriptors: there are hundreds of files in a list of processes, and a FileHandle for
// each takes twice as long in the Node that Orca has.
const openFile = (path: string): Promise<number> => new Promise((resolve, reject) => open(path, 'r', (error, file) => (error ? reject(error) : resolve(file))))
const readChunk = (file: number, chunk: Buffer, from: number): Promise<number> => new Promise((resolve, reject) => read(file, chunk, from, chunk.length - from, null, (error, bytes) => (error ? reject(error) : resolve(bytes))))
const closeFile = (file: number): Promise<void> => new Promise((resolve) => close(file, () => resolve()))

/**
 * A file's bytes, read to its end, or null when it cannot be read or holds more than `maxBytes`.
 * It is read until a read gives nothing, because the kernel's files report no size and may hand
 * over a part at a time; no more than `maxBytes` and one chunk is ever held. With `oneLine`, for the
 * files that the kernel gives at once, a read that is not full is the last. Never throws.
 */
export async function readBytesBounded(path: string, maxBytes = MAX_FILE_BYTES, oneLine = false): Promise<Buffer | null> {
  let file: number | null = null
  try {
    file = await openFile(path)
    const full: Buffer[] = []
    let chunk = Buffer.allocUnsafe(FIRST_CHUNK_BYTES)
    let used = 0
    let total = 0
    for (;;) {
      if (used === chunk.length) {
        full.push(chunk)
        chunk = Buffer.allocUnsafe(NEXT_CHUNK_BYTES)
        used = 0
      }
      const bytesRead = await readChunk(file, chunk, used)
      if (bytesRead === 0) break
      used += bytesRead
      total += bytesRead
      if (total > maxBytes) return null
      if (oneLine && used < chunk.length) break
    }
    full.push(chunk.subarray(0, used))
    return Buffer.concat(full, total)
  } catch {
    return null
  } finally {
    if (file !== null) await closeFile(file)
  }
}

/** A file's text (UTF-8), or null: readBytesBounded. */
export async function readTextBounded(path: string, maxBytes = MAX_FILE_BYTES): Promise<string | null> {
  const bytes = await readBytesBounded(path, maxBytes)
  return bytes ? bytes.toString('utf8') : null
}

/**
 * The text of a file that is one short line of the kernel's own, or null. There are two for each process, and what
 * costs is not to read them but each trip to the threads that do. Bun reads a whole file in one; Node takes more
 * for that than to open, read and close it. For no other file: in Bun nothing limits its size.
 */
export async function readKernelLine(path: string): Promise<string | null> {
  if (process.versions.bun) return readFile(path, 'utf8').catch(() => null)
  const bytes = await readBytesBounded(path, MAX_FILE_BYTES, true)
  return bytes ? bytes.toString('utf8') : null
}

/** Whether a kernel's release (PROC_OSRELEASE_PATH) is WSL's. */
export function isWslRelease(release: string): boolean {
  return /microsoft/i.test(release)
}

/** One of /proc/meminfo's figures, in bytes; NaN when it is not there. */
export function meminfoBytes(text: string | null, key: string): number {
  return Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(text ?? '')?.[1]) * 1024
}

/** The names in a directory, in order, or null when it cannot be listed. Never throws. Node gives them in
 *  order, and Bun as the disk has them: which GPU comes first would depend on that. */
export async function listDir(path: string): Promise<string[] | null> {
  try {
    return (await readdir(path)).sort()
  } catch {
    return null
  }
}


// --- network ---------------------------------------------------------------------------------

const DIGITS = /^\d{1,20}$/
/** Route flags, as <linux/route.h> names them: the route is usable; it rejects what it matches. */
const RTF_UP = 0x0001
const RTF_REJECT = 0x0200

/** A name the kernel accepts for a network interface: 15 bytes at most, no space, `/` or `:`,
 *  and not `.` or `..`. Wider than what a beacon carries (interfaceLabel makes it fit). */
export function isLinuxInterfaceName(name: unknown): name is string {
  // `*` is what the route table prints for a route with no device (a blackhole or throw route).
  return typeof name === 'string' && /^[^\s/:\u0000-\u001f\u007f]{1,15}$/.test(name) && name !== '.' && name !== '..' && name !== '*'
}

/**
 * The interface of the IPv4 default route in /proc/net/route: the row whose Destination and Mask
 * are both 00000000, is up, and has the lowest Metric (the one the kernel uses; the first of
 * equals). The columns are Iface, Destination, Gateway, Flags, RefCnt, Use, Metric, Mask, MTU,
 * Window and IRTT; addresses and flags are hexadecimal, the metric decimal. Only the main routing
 * table is listed here, so a VPN that routes by policy rule still shows the interface it runs over.
 */
export function parseProcNetRoute(text: unknown): string | null {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES) return null
  let best: { name: string; metric: number } | null = null
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length < 8 || f[1] !== '00000000' || f[7] !== '00000000') continue
    if (!/^[0-9A-Fa-f]{1,8}$/.test(f[3]!) || !/^\d{1,10}$/.test(f[6]!)) continue
    const flags = Number.parseInt(f[3]!, 16)
    const name = f[0]
    // A route that rejects everything has no interface (`*`), and is not a way out.
    if ((flags & RTF_UP) === 0 || (flags & RTF_REJECT) !== 0 || !isLinuxInterfaceName(name)) continue
    const metric = Number(f[6])
    if (!best || metric < best.metric) best = { name, metric }
  }
  return best?.name ?? null
}

/**
 * The interface of the IPv6 default route in /proc/net/ipv6_route, for a computer with no IPv4
 * one. Each row is the destination and its prefix length, the source and its prefix length, the
 * next hop, the metric, a reference count, a use count, the flags and the device, all but the
 * device in hexadecimal. The default is the all-zero destination with prefix length 00; the
 * kernel also keeps one on `lo` that rejects everything, which is not a way out.
 */
export function parseProcNetIpv6Route(text: unknown): string | null {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES) return null
  let best: { name: string; metric: number } | null = null
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/)
    if (f.length !== 10 || !/^0{32}$/.test(f[0]!) || f[1] !== '00') continue
    if (!/^[0-9a-f]{8}$/i.test(f[5]!) || !/^[0-9a-f]{8}$/i.test(f[8]!)) continue
    const flags = Number.parseInt(f[8]!, 16)
    const name = f[9]
    if ((flags & RTF_UP) === 0 || (flags & RTF_REJECT) !== 0 || name === 'lo' || !isLinuxInterfaceName(name)) continue
    const metric = Number.parseInt(f[5]!, 16)
    if (!best || metric < best.metric) best = { name, metric }
  }
  return best?.name ?? null
}

/**
 * Cumulative bytes in and out of `iface` from /proc/net/dev: its row is `iface:` and sixteen
 * numbers, eight received then eight sent, bytes first in each. Old kernels leave no space after
 * the colon when a count is wide, so the row is cut at the colon, not at a space.
 */
export function parseProcNetDev(text: unknown, iface: string): { rx: number; tx: number } | null {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES) return null
  for (const line of text.split('\n')) {
    const colon = line.indexOf(':')
    if (colon === -1 || line.slice(0, colon).trim() !== iface) continue
    const fields = line.slice(colon + 1).trim().split(/\s+/)
    const rx = fields[0]
    const tx = fields[8]
    if (rx === undefined || tx === undefined || !DIGITS.test(rx) || !DIGITS.test(tx)) return null
    const rxN = Number(rx)
    const txN = Number(tx)
    return Number.isSafeInteger(rxN) && Number.isSafeInteger(txN) ? { rx: rxN, tx: txN } : null
  }
  return null
}

// --- disk traffic ----------------------------------------------------------------------------

/** /proc/diskstats counts sectors of 512 bytes, whatever the disk's own sector size. */
const SECTOR_BYTES = 512
/**
 * Block devices that are not a physical disk of their own. Loop devices, device mapper (LVM,
 * LUKS), md (RAID), bcache, DRBD and ZFS volumes pass their traffic on to the disks under them,
 * and one path of a multipath NVMe disk (nvme0c0n1) repeats its disk's (nvme0n1): counting them
 * would count that traffic twice. RAM disks and compressed swap in RAM touch no disk; optical
 * and floppy drives are not what anyone means by disk traffic.
 */
const NOT_A_DISK = /^(?:loop|ram|zram|dm-|md|md_d|sr|fd|zd|bcache|drbd)\d|^nvme\d+c\d+n\d+$/

/** The whole physical disks in a listing of /sys/block, by the name /proc/diskstats gives them.
 *  Partitions are not listed there at all (they sit inside their disk's directory). */
export function physicalDisks(entries: unknown): Set<string> {
  const disks = new Set<string>()
  if (!Array.isArray(entries)) return disks
  for (const entry of entries) {
    if (disks.size >= MAX_DISKS) break
    if (typeof entry !== 'string' || !/^[A-Za-z][A-Za-z0-9!._-]{0,31}$/.test(entry) || NOT_A_DISK.test(entry)) continue
    // /sys/block writes the `/` of a name such as cciss/c0d0 as `!`.
    disks.add(entry.replace(/!/g, '/'))
  }
  return disks
}

/**
 * Cumulative bytes read and written by each of `disks`, from /proc/diskstats. A row is the
 * device's major and minor numbers, its name, then at least eleven figures (every kernel since
 * 2.6; later ones add more at the end): sectors read is the 3rd of them, sectors written the 7th.
 * A row out of shape is left out.
 */
export function parseDiskstats(text: unknown, disks: ReadonlySet<string>): Map<string, { read: number; write: number }> | null {
  if (typeof text !== 'string' || text.length > MAX_FILE_BYTES) return null
  const out = new Map<string, { read: number; write: number }>()
  for (const line of text.split('\n')) {
    const f = line.trim().split(/\s+/)
    const name = f[2]
    if (f.length < 14 || name === undefined || !disks.has(name) || out.has(name)) continue
    const read = f[5]!
    const write = f[9]!
    if (!DIGITS.test(read) || !DIGITS.test(write)) continue
    const r = Number(read) * SECTOR_BYTES
    const w = Number(write) * SECTOR_BYTES
    if (Number.isSafeInteger(r) && Number.isSafeInteger(w)) out.set(name, { read: r, write: w })
  }
  return out
}

// --- GPU -------------------------------------------------------------------------------------

/** A DRM card's `device/gpu_busy_percent`: one whole number, 0 to 100. */
export function parseGpuBusyPercent(text: unknown): number | null {
  if (typeof text !== 'string' || text.length > 16 || !/^\d{1,3}\s*$/.test(text)) return null
  const value = Number(text)
  return value <= 100 ? value : null
}

/** The whole number that a file of /sys has, or null for anything else. */
const numberIn = (text: string | null): number | null => (text !== null && /^\d{1,15}\s*$/.test(text) ? Number(text) : null)

// --- temperature -----------------------------------------------------------------------------

/** What there is of this `shape` among the parts of an answer to WSL_HOST_TEMP_ARGS. Each is by itself: one out of shape
 *  takes no other with it. */
function hostPart(text: unknown, shape: RegExp): string[] {
  const parts = typeof text === 'string' && text.length <= WSL_HOST_TEMP_MAX_BYTES ? text.trim().split(/ (?=energy|speed)/) : []
  return parts.flatMap((part) => shape.exec(part)?.slice(1) ?? [])
}

/** The CPU's temperature in whole °C, and whether it is a thermal zone's rather than the CPU's own sensor; null for
 *  none, or a zone too cold to be a CPU's (HOST_ZONE_MIN_C). */
export function parseHostTemp(text: unknown): CpuTemp | null {
  const [of, degrees] = hostPart(text, /^(cpu|zone) (\d{1,4})$/)
  if (!of) return null
  const zone = of === 'zone'
  const cpuC = zone ? plausibleTemp(Number(degrees) - 273.15, HOST_ZONE_MIN_C) : plausibleTemp(Number(degrees))
  return cpuC === null ? null : { cpuC, ...(zone ? { cpuZone: true as const } : {}) }
}

/** The energy count, or null where the host gave none. */
export function parseHostEnergy(text: unknown): EnergyCount | null {
  const [e, t] = hostPart(text, /^energy (\d{1,15}) (\d{1,15})$/)
  return e ? { e: Number(e), t: Number(t) } : null
}

/** What Windows had counted of the processor's speed, or null where it gave nothing of it. */
export function parseHostSpeed(text: unknown): SpeedCount | null {
  return speedCountOf(hostPart(text, /^speed (\d{1,16}) (\d{1,16}) (\d{1,16})$/).map(Number))
}

/** One hwmon chip as read: its driver's `name`, and each temperature input's label (null when it
 *  has none) and value in millidegrees. */
export type HwmonChip = { name: string; inputs: { label: string | null; milli: string | null }[] }

/** A SoC's thermal zone (device tree names, as `cpu-thermal` on a Raspberry Pi or Allwinner;
 *  `soc-thermal`, `bigcore0-thermal`, `littlecore-thermal` on a Rockchip RK3588; and on a Snapdragon
 *  a few for each core, for what the cores share and for the GPU: `cpu0-3-top-thermal`,
 *  `cpuss1-btm-thermal`, `gpuss-0-thermal`), and the hwmon chip the kernel makes of it, named the
 *  same with `_` for `-`. */
const WHERE = '(?:[-_](?:\\d{1,2}|top|middle|bottom|btm))*'
const SOC_CPU_ZONE = new RegExp(`^(?:cpu(?:ss)?\\d{0,2}${WHERE}|soc|bigcore\\d|littlecore)[-_]thermal$`)
const SOC_GPU_ZONE = new RegExp(`^gpu(?:ss)?\\d?${WHERE}[-_]thermal$`)
/** Chips whose temperatures are the CPU's: Intel's package and cores, AMD's die, a SoC's. */
export const CPU_CHIPS = new Set(['coretemp', 'k10temp', 'zenpower'])
/** Chips whose temperatures are a GPU's. NVIDIA's own driver has none: `nvidia-smi` gives it. */
export const GPU_CHIPS = new Set(['amdgpu', 'radeon', 'nouveau', 'i915', 'xe'])
const isCpuChip = (name: string) => CPU_CHIPS.has(name) || SOC_CPU_ZONE.test(name)
const isGpuChip = (name: string) => GPU_CHIPS.has(name) || SOC_GPU_ZONE.test(name)

/** A `temp<N>_input` file's millidegrees, as °C, or null. */
export function parseMilliC(text: unknown): number | null {
  if (typeof text !== 'string' || text.length > 16 || !/^-?\d{1,7}\s*$/.test(text)) return null
  return plausibleTemp(Number(text) / 1000)
}

/** The hottest of `inputs`, or of those whose label `pick` accepts; null when none reads. */
function hottest(inputs: HwmonChip['inputs'], pick?: (label: string) => boolean): number | null {
  let best: number | null = null
  for (const i of inputs) {
    if (pick && (i.label === null || !pick(i.label.trim()))) continue
    const c = parseMilliC(i.milli)
    if (c !== null) best = best === null ? c : Math.max(best, c)
  }
  return best
}

/**
 * The CPU's and the GPU's temperature from the hwmon chips: `coretemp`'s "Package id N" (else its
 * cores), `k10temp`'s or `zenpower`'s "Tdie" (else "Tctl"), a SoC's sensor; `amdgpu`'s "edge"
 * (the figure AMD's own tools show), and the other GPU drivers' hottest. The hottest chip of each
 * kind when there are several (two sockets, two GPUs).
 */
export function hwmonTemps(chips: readonly HwmonChip[]): { cpuC: number | null; gpuC: number | null } {
  let cpu: number | null = null
  let gpu: number | null = null
  const max = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b))
  for (const chip of chips) {
    const name = chip.name.trim()
    if (isCpuChip(name)) {
      const c =
        name === 'coretemp'
          ? hottest(chip.inputs, (l) => /^Package id \d+$/.test(l))
          : name === 'k10temp' || name === 'zenpower'
            ? (hottest(chip.inputs, (l) => l === 'Tdie') ?? hottest(chip.inputs, (l) => l === 'Tctl'))
            : null
      cpu = max(cpu, c ?? hottest(chip.inputs))
    } else if (isGpuChip(name)) {
      gpu = max(gpu, (name === 'amdgpu' ? hottest(chip.inputs, (l) => l === 'edge') : null) ?? hottest(chip.inputs))
    }
  }
  return { cpuC: cpu, gpuC: gpu }
}

/** Whether a thermal zone's `type` is the CPU's: Intel's package (`x86_pkg_temp`) or a SoC's. */
export function isCpuZone(type: unknown): boolean {
  if (typeof type !== 'string') return false
  const name = type.trim()
  return name === 'x86_pkg_temp' || SOC_CPU_ZONE.test(name)
}

/** A device's `power/runtime_status` when the kernel has put it to sleep, or is doing so. */
export function isRuntimeSuspended(text: unknown): boolean {
  return typeof text === 'string' && /^suspend(?:ed|ing)\s*$/.test(text)
}

// --- battery ---------------------------------------------------------------------------------

/** One entry of /sys/class/power_supply: the text of the attribute files read from it, by file
 *  name. A file that is not there, or was not read, is null or absent. */
export type PowerSupply = Readonly<Record<string, string | null | undefined>>

/** What is read of a battery that powers the computer. Never its `serial_number`, which is beside these. Its
 *  maker and its model are only for isVirtual. */
export const BATTERY_FILES = [
  'manufacturer', 'model_name',
  'present', 'status', 'capacity', 'energy_now', 'energy_full', 'energy_full_design', 'power_now', 'charge_now', 'charge_full', 'charge_full_design', 'current_now', 'voltage_now', 'voltage_min_design', 'cycle_count'
] as const

const STATE_OF: Record<string, BatteryReading['state']> = {
  charging: 'charging',
  discharging: 'discharging',
  full: 'charged',
  'not charging': 'not-charging'
}
/** Supply types that bring power in from outside: the charger socket, a USB port in any of its
 *  roles, a charging pad. */
const EXTERNAL_POWER = /^(?:Mains|USB(?:_[A-Z_]{1,8})?|BrickID|Wireless)$/
/** A time remaining of 100 hours or more is no estimate (a power figure near zero). */
const MAX_MINUTES = 100 * 60

function attribute(supply: PowerSupply, file: string): string | null {
  const value = Object.hasOwn(supply, file) ? supply[file] : null
  return typeof value === 'string' && value.length <= 64 ? value.trim() : null
}

/** A figure from an attribute file. Some drivers sign the current and power drawn while discharging;
 *  with `signed`, a sign is taken and dropped, since only the size is wanted. */
function figureOf(battery: PowerSupply, file: string, signed = false): number | null {
  const text = attribute(battery, file)
  return text !== null && (signed ? /^-?\d{1,15}$/ : /^\d{1,15}$/).test(text) ? Math.abs(Number(text)) : null
}

/** Whether a battery is one that a virtual machine makes up, by what it calls itself: "Microsoft Hyper-V Virtual
 *  Battery" in WSL and Hyper-V, "VMware Virtual Battery", and only VirtualBox's first maker in its own. */
const isVirtual = (battery: PowerSupply): boolean => /\b(?:virtual|innotek)\b/i.test(`${attribute(battery, 'manufacturer')} ${attribute(battery, 'model_name')}`)

/** What `of` gives of every battery added up, or null when it gives nothing of one of them. */
function sumOver(batteries: readonly PowerSupply[], of: (battery: PowerSupply) => number | null): number | null {
  let total = 0
  for (const battery of batteries) {
    const value = of(battery)
    if (value === null) return null
    total += value
  }
  return total
}

const sumOf = (batteries: readonly PowerSupply[], file: string, signed = false): number | null => sumOver(batteries, (battery) => figureOf(battery, file, signed))

function stateOf(battery: PowerSupply): BatteryReading['state'] {
  const status = (attribute(battery, 'status') ?? '').toLowerCase()
  return Object.hasOwn(STATE_OF, status) ? STATE_OF[status]! : null
}

/** One battery's own `capacity`; several batteries' charge as one, by what they hold of what
 *  they can hold (energy where every battery gives it, else charge). */
function percentOf(batteries: readonly PowerSupply[]): number | null {
  const capacity = batteries.length === 1 ? attribute(batteries[0]!, 'capacity') : null
  if (capacity !== null) return /^\d{1,3}$/.test(capacity) && Number(capacity) <= 100 ? Number(capacity) : null
  for (const unit of ['energy', 'charge'] as const) {
    const now = sumOf(batteries, `${unit}_now`)
    const full = sumOf(batteries, `${unit}_full`)
    if (now === null || full === null) continue
    // A battery a little over its last full charge is full; far over it, the figures are wrong.
    return full > 0 && now <= full * 1.05 ? Math.min(100, Math.round((now / full) * 100)) : null
  }
  return null
}

/** Minutes until empty (discharging) or full (charging): what is left to go, over the rate it is
 *  going at. Energy in µWh over power in µW, or charge in µAh over current in µA, is hours. */
function minutesOf(batteries: readonly PowerSupply[], state: BatteryReading['state']): number | null {
  if (state !== 'charging' && state !== 'discharging') return null
  for (const [unit, rateFile] of [['energy', 'power_now'], ['charge', 'current_now']] as const) {
    const now = sumOf(batteries, `${unit}_now`)
    const rate = sumOf(batteries, rateFile, true)
    const full = state === 'charging' ? sumOf(batteries, `${unit}_full`) : 0
    if (now === null || rate === null || full === null) continue
    const left = state === 'charging' ? full - now : now
    if (!(rate > 0) || !(left > 0)) return null
    const minutes = Math.round((left / rate) * 60)
    return minutes >= 1 && minutes < MAX_MINUTES ? minutes : null
  }
  return null
}

/** The watts that go into a battery, or out of it when below zero: µW, or µA by µV. Which way they go
 *  is in its state. */
function wattsOf(battery: PowerSupply): number | null {
  const current = figureOf(battery, 'current_now', true)
  const voltage = figureOf(battery, 'voltage_now')
  const power = figureOf(battery, 'power_now', true) ?? (current === null || voltage === null ? null : (current * voltage) / 1e6)
  if (power === null) return null
  const watts = power / 1e6
  const state = stateOf(battery)
  if (state === 'charging') return watts
  if (state === 'discharging') return -watts
  // Of two, the one that waits for the other says "Unknown" on some kernels.
  return watts < HELD_W ? 0 : null
}

/** What every battery holds together when it is full, now or when new: µWh, or µAh at the voltage they are
 *  made for, which is how what is written on a battery is worked out. Only one can be told in charge alone:
 *  that of two with another voltage is not of the same size. */
function wearIn(batteries: readonly PowerSupply[]): BatteryWear | undefined {
  const energy = (kind: 'full' | 'full_design'): number | null =>
    sumOver(batteries, (battery) => {
      const voltage = figureOf(battery, 'voltage_min_design')
      const charge = figureOf(battery, `charge_${kind}`)
      return figureOf(battery, `energy_${kind}`) ?? (charge === null || !voltage ? null : (charge * voltage) / 1e6)
    })
  const charge = (kind: 'full' | 'full_design'): number | null => (batteries.length === 1 ? figureOf(batteries[0]!, `charge_${kind}`) : null)
  const capacityIn = (of: typeof energy, scale: number, unit: 'Wh' | 'mAh'): BatteryWear['capacity'] | null => {
    const [now, first] = [of('full'), of('full_design')]
    return now === null || first === null ? null : { now: now / scale, new: first / scale, unit }
  }
  return wearOf(capacityIn(energy, 1e6, 'Wh') ?? capacityIn(charge, 1e3, 'mAh'), batteries.map((battery) => figureOf(battery, 'cycle_count')))
}

/**
 * The power source and the internal battery, from the entries of /sys/class/power_supply. A
 * supply of type `Battery` is the computer's own unless its `scope` is `Device` (a mouse's, a
 * keyboard's, a headset's) or its bay is empty (`present` 0). A laptop with two batteries is
 * given as one. On external power when a charger socket, USB port or charging pad says it is
 * `online`; on battery when a battery is discharging and none does; otherwise not known.
 */
export function parsePowerSupplies(supplies: readonly PowerSupply[]): BatteryReading {
  const batteries: PowerSupply[] = []
  let external = false
  for (const supply of supplies) {
    const type = attribute(supply, 'type')
    if (type === 'Battery') {
      if (attribute(supply, 'scope') !== 'Device' && attribute(supply, 'present') !== '0') batteries.push(supply)
    } else if (type !== null && EXTERNAL_POWER.test(type)) {
      // 1 is a fixed supply, 2 one whose voltage is negotiated (USB Power Delivery).
      const online = attribute(supply, 'online')
      if (online === '1' || online === '2') external = true
    }
  }
  const states = batteries.map(stateOf)
  const discharging = states.includes('discharging')
  const source: BatteryReading['source'] = external ? 'ac' : discharging ? 'battery' : null
  if (batteries.length === 0) return { present: false, percent: null, state: null, source, minutesRemaining: null }
  const state: BatteryReading['state'] = discharging
    ? 'discharging'
    : states.includes('charging')
      ? 'charging'
      : states.every((s) => s === 'charged')
        ? 'charged'
        : states.includes('not-charging')
          ? 'not-charging'
          : null
  const reading: BatteryReading = { present: true, percent: percentOf(batteries), state, source, minutesRemaining: minutesOf(batteries, state) }
  if (batteries.some(isVirtual)) return reading
  const wear = wearIn(batteries)
  return withWatts({ ...reading, ...(wear && { wear }) }, sumOver(batteries, wattsOf))
}

/** A name that is one path segment, so a listing can never lead a read out of its directory. */
function isEntryName(name: string): boolean {
  return /^[^/\u0000-\u001f]{1,128}$/.test(name) && name !== '.' && name !== '..'
}

// --- volumes -------------------------------------------------------------------------------

/** Filesystems that hold a person's files on a disk of this machine. Network (nfs, cifs), virtual
 *  (proc, tmpfs, overlay, squashfs of a snap) and FUSE ones are left out: statfs of a stale network
 *  mount can block. */
export const DISK_FS = new Set(['ext2', 'ext3', 'ext4', 'xfs', 'btrfs', 'zfs', 'f2fs', 'jfs', 'reiserfs', 'bcachefs', 'vfat', 'exfat', 'ntfs', 'ntfs3', 'hfsplus', 'apfs'])
/** Mounts no one counts as a disk of theirs: the system's own, boot partitions, snaps, containers,
 *  and the files a container is given by bind mounts (/etc/hostname, /etc/hosts). Disks a desktop
 *  mounts for a person under /run/media are theirs, though the rest of /run is not. */
const SKIPPED_MOUNTS = ['/proc', '/sys', '/dev', '/run', '/etc', '/boot', '/snap', '/var/snap', '/var/lib/docker', '/var/lib/containers', '/var/lib/kubelet']
const PERSONAL_MOUNTS = ['/run/media/', '/media/', '/mnt/']

function skippedMount(path: string): boolean {
  if (PERSONAL_MOUNTS.some((p) => path.startsWith(p))) return false
  return SKIPPED_MOUNTS.some((p) => path === p || path.startsWith(`${p}/`))
}

/** A path from /proc/self/mounts, where a space, tab, newline and backslash are octal escapes. */
function unescapeMount(path: string): string {
  return path.replace(/\\([0-7]{3})/g, (_, code: string) => String.fromCharCode(parseInt(code, 8)))
}

/** Where `path` comes in LINUX_SPACE_PATHS: after them all when it is not one. */
function spaceRank(path: string): number {
  const i = (LINUX_SPACE_PATHS as readonly string[]).indexOf(path)
  return i < 0 ? LINUX_SPACE_PATHS.length : i
}

/** One mount: its source, where it is mounted, its filesystem type, and (from mountinfo) the
 *  folder or file of that filesystem it shows, `/` for the whole of it. `readOnly`: nothing can be
 *  written to it or, from mountinfo, to its filesystem, whatever this mount of it says. */
type MountEntry = { source: string; path: string; type: string; root: string; readOnly: boolean }

/** /proc/self/mountinfo's lines, or /proc/self/mounts' (`<source> <path> <type> <options> 0 0`),
 *  with their octal escapes undone; at most 4,096. */
export function mountEntries(text: unknown): MountEntry[] {
  if (typeof text !== 'string') return []
  const out: MountEntry[] = []
  const isReadOnly = (options: string | undefined): boolean => options?.split(',').includes('ro') === true
  for (const line of text.split('\n').slice(0, 4096)) {
    const f = line.split(' ')
    if (/^\d+$/.test(f[0] ?? '') && /^\d+:\d+$/.test(f[2] ?? '')) {
      // mountinfo: <id> <parent> <major:minor> <root> <path> <options> [<optional>…] - <type> <source> <super options>
      const sep = f.indexOf('-', 6)
      if (sep < 0 || !f[3] || !f[4] || !f[sep + 1] || !f[sep + 2]) continue
      out.push({ source: unescapeMount(f[sep + 2]!), path: unescapeMount(f[4]), type: f[sep + 1]!, root: unescapeMount(f[3]), readOnly: isReadOnly(f[sep + 3]) })
    } else if (f[0] && f[1] && f[2]) {
      out.push({ source: unescapeMount(f[0]), path: unescapeMount(f[1]), type: f[2], root: '/', readOnly: isReadOnly(f[3]) })
    }
  }
  return out
}

/** Which of two mounts of one disk names it better: the one at `mainPath`; one of LINUX_SPACE_PATHS; else the one that
 *  shows more of the filesystem (its own root, not a folder or a file bound in from it, such as a
 *  container's /config.yaml); else the one nearer the root; else the one listed first. */
function namesBetter(a: MountEntry, than: MountEntry, mainPath: string | null): boolean {
  // Where the machine's own figures were read names its disk, so one disk is never two rows.
  if (mainPath !== null && (a.path === mainPath) !== (than.path === mainPath)) return a.path === mainPath
  const depth = (p: string) => p.split('/').filter(Boolean).length
  const rank = spaceRank(a.path) - spaceRank(than.path)
  if (rank !== 0) return rank < 0
  if (depth(a.root) !== depth(than.root)) return depth(a.root) < depth(than.root)
  return depth(a.path) < depth(than.path)
}

/** A mount's name as a person knows it: a desktop's removable disk by its label (the last part of
 *  /run/media/<user>/<label>, /media/<label>), anything else by where it is mounted. */
function mountName(path: string): string {
  if (PERSONAL_MOUNTS.slice(0, 2).some((p) => path.startsWith(p))) {
    const last = path.split('/').filter(Boolean).pop()
    if (last) return last
  }
  return path
}

/**
 * The volumes a person thinks of as this machine's disks, from /proc/self/mounts: each local
 * filesystem on a block device (not a loop device), and each ZFS pool, once per disk (a btrfs disk
 * mounted at several subvolumes, a pool's datasets: one space), at the mount that names it best
 * (namesBetter). A pool is marked with its name: its space is the pool's (`zfs list`), never one
 * dataset's. The main one is the disk mounted at `mainPath`, the path the machine's own disk
 * figures were read at (LINUX_SPACE_PATHS); when no disk is mounted there (a container's root is
 * an overlay), none is, and the machine's own figures stand for it. Takes /proc/self/mountinfo or
 * /proc/self/mounts.
 */
export function linuxVolumePlaces(text: unknown, mainPath: string | null = null): VolumePlace[] {
  const disks = new Map<string, MountEntry & { pool?: string }>()
  for (const entry of mountEntries(text)) {
    const { source, path, type } = entry
    if (!DISK_FS.has(type)) continue
    const zfs = type === 'zfs'
    if (!zfs && (!source.startsWith('/dev/') || /^\/dev\/(loop|zram|ram)\d/.test(source))) continue
    if (!path.startsWith('/') || skippedMount(path)) continue
    const pool = zfs ? source.split('/')[0]! : undefined
    if (pool !== undefined && !ZFS_POOL.test(pool)) continue
    const key = pool !== undefined ? `zfs:${pool}` : source
    const held = disks.get(key)
    const named = held === undefined || namesBetter(entry, held, mainPath) ? { ...entry, ...(pool !== undefined ? { pool } : {}) } : held
    // It can be written to if it can at any of its mounts.
    disks.set(key, { ...named, readOnly: entry.readOnly && held?.readOnly !== false })
  }
  const places: VolumePlace[] = [...disks.values()].map(({ path, pool, readOnly }) => ({ path, name: mountName(path), ...(pool !== undefined ? { pool } : {}), ...(readOnly && { readOnly }) }))
  const main = mainPath === null ? undefined : places.find((v) => v.path === mainPath)
  if (main) main.main = true
  return [...(main ? [main] : []), ...places.filter((v) => v !== main)]
}

/** `zfs list -Hp -o name,used,available -d 0 <pools>`: each pool's bytes used (its datasets and
 *  snapshots together) and available, by name. */
export function parseZfsList(text: unknown): Map<string, { used: number; available: number }> {
  const out = new Map<string, { used: number; available: number }>()
  if (typeof text !== 'string' || text.length > ZFS_MAX_BYTES) return out
  for (const line of text.split('\n')) {
    const [name, used, available] = line.split('\t')
    if (!name || !ZFS_POOL.test(name) || !/^\d{1,19}$/.test(used ?? '') || !/^\d{1,19}$/.test(available ?? '')) continue
    const u = Number(used)
    const a = Number(available)
    if (Number.isSafeInteger(u) && Number.isSafeInteger(a) && Number.isSafeInteger(u + a) && u + a > 0) out.set(name, { used: u, available: a })
  }
  return out
}

// --- the reader ------------------------------------------------------------------------------

/** A GPU of this computer: what tells it from the others (`id`); the memory of its own in bytes, as
 *  far as it matters to choose one; its folder in /sys, null for NVIDIA's, whose driver has no
 *  figures there; and what nvidia-smi says of it, or said of what does not change. */
type FoundGpu = { id: string; own: number; asleep: boolean; device: string | null; says: Partial<NvidiaGpu> }
/** What tells one of NVIDIA's from the others. Those that are in /sys begin with `card`. */
const idOf = (place: number | null): string => `nvidia ${place}`
const isNvidia = (id: string | null): boolean => id?.startsWith('nvidia ') ?? false

export type LinuxSystemOptions = {
  readFile?: ReadFile
  readDir?: ReadDir
  exec?: ExecFile
  /** A WSL machine's Windows host, asked for the CPU's temperature and energy count. */
  hostTemp?: AskWindows
  mono?: () => number
  /** What times a program, where `mono` is the clock of another computer, which stands still
   *  while its answers come. */
  timer?: () => number
  statfs?: StatFs | StatFsAsync
  /** For the list of disks: statfs off the worker's thread. */
  statfsAsync?: StatFsAsync
  platform?: string
  heavyAllowed?: () => boolean
  /** QUICK_MS, or more where the answer comes from another computer. */
  quickMs?: number
  /** VOLUME_DEADLINE_MS, or more where it waits behind others. */
  volumeMs?: number
  /** The `nvidia-smi` that stays; without it, it is only started for each answer. */
  staying?: StayingSmi
  /** Is told what `nvidia-smi` has said, each time that it is asked. */
  onNvidia?: (gpus: NvidiaGpu[]) => void
  /** It is another computer: its disk is read no more often while a panel shows it. */
  isRemote?: boolean
}

/**
 * Reads a Linux computer's network, disk, GPU, battery and temperatures, each on its own cadence
 * (the same as a Mac's: src/mac-system.ts). `refresh()` reads what is due (with every reading),
 * side by side; `snapshot()` gives what is known now, with ages. Never throws; on any other
 * platform it reads nothing and `snapshot()` is null.
 */
export class LinuxSystemReader {
  private readonly readFile: ReadFile
  private readonly readDir: ReadDir
  private readonly exec: ExecFile
  private readonly askHostTemp: AskWindows
  private readonly mono: () => number
  private readonly timer: () => number
  /** At once for this computer's own; a promise for a host's over SSH. */
  private readonly statfs: StatFs | StatFsAsync
  private readonly platform: string
  /** False while optional work should wait: the GPU read (the only one that may start a child
   *  process) and the temperatures are skipped then, and what they last read is carried until it
   *  is too old. */
  private readonly heavyAllowed: () => boolean
  private readonly quickMs: number
  private readonly volumeMs: number
  private iface: { name: string; at: number } | null = null
  private netCounters: { iface: string; rx: number; tx: number; at: number } | null = null
  private net: Held<NetReading> | null = null
  private diskCounters: { byName: Map<string, { read: number; write: number }>; at: number } | null = null
  private diskIo: HeldDiskIo | null = null
  private diskIoTriedAt = Number.NEGATIVE_INFINITY
  /** What is held of each GPU; and which of `chips` are its own: null for all of them, when there is no
   *  other GPU. None for NVIDIA's, whose temperature nvidia-smi gives. */
  private readonly gpus = new HeldGpus({ reused: true })
  private readonly chipsOf = new Map<string, readonly string[] | null>()
  /** When each of `chipsOf` was last asked how busy it is, and each of `chips` how hot; and when nvidia-smi was
   *  last run. */
  private readonly askedAt = new Map<string, number>()
  private nvidiaAskedAt = Number.NEGATIVE_INFINITY
  /** The one that stays while a panel shows this computer; the file of it, while it keeps no GPU from its sleep; when it
   *  last failed; and whether the GPUs are to be read for that as soon as it has gone. */
  private readonly staying: StayingSmi | null
  private readonly onNvidia: ((gpus: NvidiaGpu[]) => void) | undefined
  private stayingFile: string | null = null
  private stayingFailedAt = Number.NEGATIVE_INFINITY
  private isGpuOwed = false
  private readonly isRemote: boolean
  /** The memory and the name of each NVIDIA GPU, by its place, as nvidia-smi last said them: while
   *  one sleeps it is not asked. */
  private readonly nvidiaKnown = new Map<number | null, { own?: number; name: string | null }>()
  private swap?: MemoryPair
  private gpuTriedAt = Number.NEGATIVE_INFINITY
  /** Whether the last GPU read took no longer than `quickMs`. */
  private gpuQuick = true
  /** The CPU's temperature, from the hwmon chips and thermal zones or from a WSL machine's Windows
   *  host (askHost); and each GPU chip's, in °C, by its name in /sys/class/hwmon. */
  private cpuTemp: Held<CpuTemp> | null = null
  private chips: ReadonlyMap<string, Held<number>> = new Map()
  private tempTriedAt = Number.NEGATIVE_INFINITY
  /** Whether a WSL machine's Windows host is being asked. */
  private hostBusy = false
  /** The temperature is to come with the next question to the host (readTemp found no sensor). */
  private hostTempWanted = false
  /** Whether this is WSL, once /proc has said. */
  private wsl: boolean | null = null
  /** The host's energy counts and the CPU's watts worked out from them; nvidia-smi's watts, from
   *  the GPU part. */
  private readonly hostEnergy = new EnergyMeter()
  private hostAskedAt = Number.NEGATIVE_INFINITY
  private cpuPower: Held<number> | null = null
  private readonly speed = new SpeedMeter()
  private baseTriedAt = Number.NEGATIVE_INFINITY
  private battery: Held<BatteryReading> | null = null
  private readonly batteryMeter = new BatteryMeter()
  private batteryTriedAt = Number.NEGATIVE_INFINITY
  /** The same of the last read of the battery; and there is one. */
  private batteryQuick = false
  /** Whether NVIDIA's GPU is that of a WSL machine's Windows host. */
  private hostGpu = false
  private space: Held<{ total: number; used: number }> | null = null
  private spaceTriedAt = Number.NEGATIVE_INFINITY
  private volumes: Held<VolumeReading[]> | null = null
  private volumesTriedAt = Number.NEGATIVE_INFINITY
  private readonly statfsVolume: StatFsAsync
  private readonly volumesPending = new Set<string>()
  private readonly volumesSlow = new Set<string>()
  /** Where the machine's own disk figures were last read (readSpace), the main disk's mount. */
  private spacePath: string | null = null
  private running: Promise<void> | null = null
  private runningSince = 0
  /** Parts whose last read has not returned. */
  private readonly busy = new Set<string>()

  constructor(options: LinuxSystemOptions = {}) {
    this.readFile = options.readFile ?? ((path) => readTextBounded(path))
    this.readDir = options.readDir ?? listDir
    this.exec = options.exec ?? linuxSystemRunBounded
    this.askHostTemp = options.hostTemp ?? createWslHostTemp()
    this.mono = options.mono ?? (() => performance.now())
    this.timer = options.timer ?? this.mono
    this.statfs = options.statfs ?? realStatfs
    const sync = options.statfs
    this.statfsVolume = options.statfsAsync ?? (sync ? async (path) => sync(path) : realStatfsAsync)
    this.platform = options.platform ?? process.platform
    this.heavyAllowed = options.heavyAllowed ?? (() => true)
    this.quickMs = options.quickMs ?? QUICK_MS
    this.volumeMs = options.volumeMs ?? VOLUME_DEADLINE_MS
    this.staying = options.staying ?? null
    this.onNvidia = options.onNvidia
    this.isRemote = options.isRemote ?? false
  }

  /** Reads what is due. A refresh still running is joined, not started again, until
   *  REFRESH_DEADLINE_MS: one stuck on a file that never answers is then left behind, so the
   *  parts that do answer are read again. */
  refresh(watched: Watched = {}): Promise<void> {
    if (this.platform !== 'linux') return Promise.resolve()
    const now = this.mono()
    this.keepNvidia(watched, now)
    if (this.running && (now - this.runningSince >= REFRESH_DEADLINE_MS || now < this.runningSince)) this.running = null
    if (!this.running) {
      this.runningSince = now
      const run: Promise<void> = this.readDue(watched).finally(() => {
        if (this.running === run) this.running = null
      })
      this.running = run
    }
    return this.running
  }

  /** Runs one part's read, unless its last one has not returned: a read hung in the kernel holds
   *  one of Node's few file threads, and a second and a third would leave none for anything else. */
  private part(name: string, job: () => Promise<void>): Promise<void> | null {
    if (this.busy.has(name)) return null
    this.busy.add(name)
    return job()
      .catch(() => undefined)
      .finally(() => {
        this.busy.delete(name)
      })
  }

  /** What is known now: each part with its age, or null where there is nothing young enough. */
  snapshot(): MacSystem | null {
    if (this.platform !== 'linux') return null
    const now = this.mono()
    for (const [id, chips] of this.chipsOf) this.gpus.senses(id, this.chipsTemp(chips))
    const { gpu, temp, watts, drawn, others } = (this.sparesGpu() ? new HeldGpus() : this.gpus).told(now)
    // Where no GPU says how busy it is none is shown, and it is the hottest's: there is nothing to show it beside.
    const heat = temp ?? (this.gpus.first === null ? this.chipsTemp(null) : null)
    const snapshot = systemSnapshot({ net: this.net, diskIo: this.diskIo, space: this.space, volumes: this.volumes, gpu, gpus: others, battery: this.battery, temp: heldTemp(this.cpuTemp, heat, now), power: heldPower(this.cpuPower, watts, now, drawn), speed: this.speed.told(now) }, now)
    if (snapshot && this.swap) snapshot.swap = this.swap
    return snapshot
  }

  netCount(): NetCount | null {
    const last = this.netCounters
    return last && { of: last.iface, rx: last.rx, tx: last.tx, at: last.at }
  }

  diskRead(): HeldDiskIo | null {
    return this.diskIo
  }

  /** While a panel shows this computer one `nvidia-smi` stays running, where it can keep no GPU from its sleep, and what it
   *  has said is told; or nothing, if it has failed, until one that is started now for that answers. */
  private keepNvidia(watched: Watched, now: number): void {
    if (!this.staying) return
    // One that takes long to start is not started more often than without a panel; one that stays has started already.
    const may = isNvidia(this.gpus.first) && this.battery?.value.present === false && (this.gpuQuick || this.staying.isThere) && this.heavy()
    const [file, every] = [may && this.stayingFile, paceOf(watched)]
    if (this.staying.keep(file && every ? { file, every } : null, this.busy.has('gpu'))) {
      for (const place of this.nvidiaKnown.keys()) this.gpus.unsay(idOf(place), 'gpu', 'temp', 'watts')
      this.stayingFailedAt = now
      this.isGpuOwed = true
    }
    if (this.isGpuOwed && !this.staying.isThere) {
      this.isGpuOwed = false
      this.gpuTriedAt = Number.NEGATIVE_INFINITY
    }
    for (const { value, at } of this.staying.lines) {
      const { id, says } = this.noteNvidia(value)
      if (this.gpus.has(id)) this.gpus.says({ ...says, id }, at)
    }
  }

  private async readDue(watched: Watched): Promise<void> {
    const now = this.mono()
    const jobs: (Promise<void> | null)[] = [this.part('swap', () => this.readSwap())]
    const route = !this.iface || now - this.iface.at >= SYSTEM_CADENCE.routeMs || now < this.iface.at
    jobs.push(this.part('net', () => (route ? this.readRoute().then(() => this.readNet()) : this.readNet())))
    if (isDiskDue(now, this.diskCounters && !this.isRemote ? watched : {}, this.diskIo, this.diskIoTriedAt)) jobs.push(this.part('disk', () => this.readDiskIo(now)))
    if (this.speed.base === null && due(this.baseTriedAt, now, SPEED_RETRY_MS)) jobs.push(this.part('base', () => this.readBase(now)))
    // On WSL the GPU waits for this one, which says whether it is to be asked.
    const battery = due(this.batteryTriedAt, now, batteryCadenceOf(this.batteryQuick ? watched : {})) ? this.part('battery', () => this.readBattery(now)) : null
    jobs.push(battery)
    // While a panel shows this machine, the battery, the GPU and the temperatures are read more often:
    // the first two only if their last read was quick (nvidia-smi takes seconds where it has to wake the
    // driver).
    if (due(this.gpuTriedAt, now, cadenceOf(SYSTEM_CADENCE.gpuMs, this.gpuQuick ? watched : {})) && this.heavy()) jobs.push(this.part('gpu', () => this.readGpu(now, battery)))
    // Its own part, so a sensor that never answers holds up no other reading, and no other holds
    // it up: nvidia-smi's figure comes from the GPU part, and the two meet in snapshot().
    if (due(this.tempTriedAt, now, cadenceOf(SYSTEM_CADENCE.tempMs, watched)) && this.heavy()) jobs.push(this.part('temp', () => this.readTemp(now)))
    // On WSL the CPU's energy count is the host's to give, with every reading: asked here unless
    // the temperature part is about to ask for both at once.
    else if (due(this.hostAskedAt, now, SYSTEM_CADENCE.powerMs) && this.heavy()) jobs.push(this.askHost())
    const space = due(this.spaceTriedAt, now, SYSTEM_CADENCE.spaceMs) ? this.readSpace(now) : Promise.resolve()
    jobs.push(space)
    // After the space: the disk it was read at is the main one of the list.
    if (due(this.volumesTriedAt, now, SYSTEM_CADENCE.spaceMs)) jobs.push(this.part('volumes', () => space.then(() => this.readVolumes(now))))
    await Promise.all(jobs)
  }

  /** Every local volume (linuxVolumePlaces), each with its space. */
  private async readVolumes(now: number): Promise<void> {
    this.volumesTriedAt = now
    const mounts = (await this.file(PROC_MOUNTINFO_PATH)) ?? (await this.file(PROC_MOUNTS_PATH))
    // Kept as it was only when the list could not be read: a disk taken out goes at once.
    if (mounts === null) return
    const places = linuxVolumePlaces(mounts, this.spacePath)
    const pools = [...new Set(places.flatMap((p) => (p.pool ? [p.pool] : [])))]
    const sizes = pools.length > 0 ? await this.zfsPools(pools) : new Map<string, { used: number; available: number }>()
    // A pool's space is the pool's, from zfs; with no answer from it, the pool is left out.
    const statfs: StatFsAsync = (path) => {
      const place = places.find((p) => p.path === path)
      if (!place?.pool) return this.statfsVolume(path)
      const size = sizes.get(place.pool)
      return Promise.resolve(size ? { bsize: 1, blocks: size.used + size.available, bavail: size.available } : null)
    }
    const volumes = await readVolumes(places, statfs, this.volumesPending, this.volumeMs, VOLUME_READS_MAX, this.volumesSlow)
    this.volumes = heldVolumes(places, volumes, this.volumes, now)
  }

  /** Each of `pools`' use, from the first `zfs` that answers; empty when none does. */
  private async zfsPools(pools: readonly string[]): Promise<Map<string, { used: number; available: number }>> {
    for (const file of ZFS_PATHS) {
      const out = await this.run(file, ['list', '-Hp', '-o', 'name,used,available', '-d', '0', ...pools.slice(0, MAX_VOLUMES)], ZFS_MAX_BYTES)
      if (out !== null) return parseZfsList(out)
    }
    return new Map()
  }

  private heavy(): boolean {
    try {
      return this.heavyAllowed()
    } catch {
      return false
    }
  }

  private async file(path: string): Promise<string | null> {
    try {
      const text = await this.readFile(path)
      return typeof text === 'string' ? text : null
    } catch {
      return null
    }
  }

  private async dir(path: string): Promise<string[] | null> {
    try {
      const names = await this.readDir(path)
      return Array.isArray(names) ? names.filter((name): name is string => typeof name === 'string' && isEntryName(name)) : null
    } catch {
      return null
    }
  }

  private async run(file: string, args: readonly string[], maxBuffer: number): Promise<string | null> {
    try {
      const out = await this.exec(file, args, { timeout: TIMEOUT_MS, maxBuffer })
      return out.error ? null : out.stdout
    } catch {
      return null
    }
  }

  private async readRoute(): Promise<void> {
    const name = parseProcNetRoute(await this.file(PROC_NET_ROUTE_PATH)) ?? parseProcNetIpv6Route(await this.file(PROC_NET_IPV6_ROUTE_PATH))
    // No default route (offline): nothing to read until there is one again.
    this.iface = name ? { name, at: this.mono() } : null
    if (!name) this.netCounters = null
  }

  private async readNet(): Promise<void> {
    const iface = this.iface?.name
    if (!iface) return
    if (this.netCounters && tooSoonForRate(this.netCounters.at, this.mono())) return
    const counters = parseProcNetDev(await this.file(PROC_NET_DEV_PATH), iface)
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
    // The kernel's name finds the counters; what is shown and published is that name in the
    // shape a beacon carries, which nearly every one already has (`9lives` becomes `lives`).
    this.net = { value: { iface: interfaceLabel(iface), rxBytesPerSec: rates?.rx ?? null, txBytesPerSec: rates?.tx ?? null }, at }
  }

  private async readDiskIo(now: number): Promise<void> {
    this.diskIoTriedAt = now
    // The listing is read each time, so a disk plugged in since is counted from its second read.
    const [listing, text] = await Promise.all([this.dir(SYS_BLOCK_PATH), this.file(PROC_DISKSTATS_PATH)])
    const stats = parseDiskstats(text, physicalDisks(listing))
    const at = this.mono()
    if (!stats || stats.size === 0) return
    const last = this.diskCounters
    this.diskCounters = { byName: stats, at }
    if (!last) return
    const seconds = (at - last.at) / 1000
    if (!(seconds >= 0.5)) return
    // Per disk, so a disk that appears, goes or resets its counters costs only its own share.
    let read = 0
    let write = 0
    for (const [name, now] of stats) {
      const before = last.byName.get(name)
      if (!before || now.read < before.read || now.write < before.write) continue
      read += now.read - before.read
      write += now.write - before.write
    }
    this.diskIo = { value: { read: Math.round(read / seconds), write: Math.round(write / seconds) }, at, over: at - last.at }
  }

  /** The base speed, until it is known: over SSH there may be no answer. In WSL it is askHost that brings it. */
  private async readBase(now: number): Promise<void> {
    this.baseTriedAt = now
    const [khz, mhz] = await Promise.all(BASE_PATHS.map(async (path) => numberIn(await this.file(path))))
    this.speed.base ??= plausibleMhz(khz && khz / 1_000) ?? plausibleMhz(mhz)
  }

  private async readSwap(): Promise<void> {
    const mem = await this.file('/proc/meminfo')
    const total = meminfoBytes(mem, 'SwapTotal')
    const free = meminfoBytes(mem, 'SwapFree')
    this.swap = total >= free && free >= 0 ? { total, used: total - free } : undefined
  }

  /** How busy each GPU is that is awake, and which is the first: the biggest that says something, or that is
   *  asleep. `battery`: the read of what powers the computer, if it goes with this one. */
  private async readGpu(now: number, battery: Promise<void> | null): Promise<void> {
    this.gpuTriedAt = now
    const started = this.timer()
    // One after the other, as every read of a driver's file here is: see `readSupply`.
    const nvidia = await this.findNvidia(battery)
    this.stayingFile = nvidia?.stayAwake ? nvidia.smi : null
    if (this.sparesGpu()) return
    const { cards, only } = await this.findCards(nvidia === null)
    // They could not be listed, which is not that there are none.
    if (cards === null && (nvidia === null || this.chipsOf.size > 0)) return
    let gpus = nvidia?.gpus ?? []
    // It answers for all of NVIDIA's at once, says how big each is, and wakes those that sleep. None of them the
    // first, it is not worth a program every few seconds, nor would they be still for long enough to go to sleep.
    const isUnasked = gpus.some(({ asleep }) => asleep)
    if (nvidia && !isUnasked && !this.staying?.isThere && (gpus.some(({ id }) => id === this.gpus.first) || due(this.nvidiaAskedAt, now, SYSTEM_CADENCE.gpuMs))) {
      this.nvidiaAskedAt = now
      const asked = new Map((await this.askNvidia(nvidia.smi)).map((gpu) => [gpu.id, gpu]))
      // One that it says nothing of this time is still there. Where it does not say which is which, there is one.
      if (gpus.some(({ id }) => asked.has(id))) for (const gpu of gpus) if (!asked.has(gpu.id)) asked.set(gpu.id, gpu)
      if (asked.size > 0) gpus = [...asked.values()]
    }
    const found = [...gpus, ...(cards ?? [])].slice(0, GPUS_MAX)
    this.gpus.there(found.map(({ id }) => id))
    for (const id of this.chipsOf.keys()) if (!found.some((gpu) => gpu.id === id)) this.chipsOf.delete(id)
    for (const gpu of found) if (gpu.asleep || !(await this.isSpared(gpu.id, gpu.device, gpu.id, now))) await this.hear(gpu, only, now)
    const { first } = this.gpus
    // The first is not another because one that sleeps keeps it from being asked, nor because what it said was dropped: it
    // may still answer for as long as that would have been carried.
    const isAwaited = isUnasked || !due(this.stayingFailedAt, now, SYSTEM_MAX_AGE.gpuMs)
    const told = found.filter(({ id, asleep, device }) => this.gpus.isKnown(id, this.mono()) || (id === first && device === null && !asleep && isAwaited))
    this.gpus.first = biggestGpu(told, first)?.id ?? null
    this.gpuQuick = isQuick(this.timer() - started, this.quickMs)
  }

  /** Whether a card that is not the first is left alone this time: one that the kernel may put to sleep, and that
   *  was asked less than half a minute ago. Asked every few seconds, as while a panel shows this machine, it would
   *  never be still for long enough. `device`: its folder in /sys. `what`: the card itself, or its sensor. */
  private async isSpared(id: string, device: string | null, what: string, now: number): Promise<boolean> {
    const askedAt = this.askedAt.get(what)
    if (device === null || id === this.gpus.first || askedAt === undefined || due(askedAt, now, SYSTEM_CADENCE.gpuMs)) return false
    return (await this.file(`${device}/power/control`))?.trim() === 'auto'
  }

  /** Holds what this GPU says of itself. `only`: there is no other. */
  private async hear({ id, asleep, device, says }: FoundGpu, only: boolean, now: number): Promise<void> {
    const percent = asleep ? 0 : device ? parseGpuBusyPercent(await this.file(`${device}/gpu_busy_percent`)) : (says.percent ?? null)
    if (device && !asleep) this.askedAt.set(id, now)
    if (device && percent !== null) this.chipsOf.set(id, only ? null : ((await this.dir(`${device}/hwmon`)) ?? []))
    this.gpus.says({ ...says, id, asleep, percent }, this.mono())
  }

  /** The hottest of some chips, or of them all. */
  private chipsTemp(own: readonly string[] | null): Held<GpuTemp> | null {
    const hot = [...this.chips].flatMap(([chip, celsius]) => (!own || own.includes(chip) ? [celsius] : []))
    return hot.length > 0 ? { value: { gpuC: Math.max(...hot.map(({ value }) => value)) }, at: Math.min(...hot.map(({ at }) => at)) } : null
  }

  /** The CPU's and the GPU's temperature from the hwmon chips (hwmonTemps), else the CPU's
   *  thermal zone, else on WSL what the Windows host gives (askHost). */
  private async readTemp(now: number): Promise<void> {
    this.tempTriedAt = now
    const cpuChips: HwmonChip[] = []
    const gpus = new Map<string, Held<number>>()
    // With only one GPU, or none that says how busy it is, whose each is does not matter.
    const isAny = this.gpus.first === null || [...this.chipsOf.values()].includes(null)
    for (const entry of ((await this.dir(SYS_HWMON_PATH)) ?? []).filter((n) => /^hwmon\d{1,4}$/.test(n)).sort().slice(0, MAX_HWMON)) {
      const dir = `${SYS_HWMON_PATH}/${entry}`
      const name = (await this.file(`${dir}/name`))?.trim()
      if (!name || !(isCpuChip(name) || isGpuChip(name))) continue
      // Nor is a GPU asked that is asleep, or of which nothing is told: reading its sensor would wake it, or
      // keep it awake.
      const [owner] = [...this.chipsOf].find(([, chips]) => chips?.includes(entry)) ?? []
      if (isGpuChip(name) && ((!isAny && owner === undefined) || isRuntimeSuspended(await this.file(`${dir}/device/power/runtime_status`)))) continue
      const before = this.chips.get(entry)
      if (before && owner !== undefined && (await this.isSpared(owner, `${dir}/device`, entry, now))) {
        gpus.set(entry, before)
        continue
      }
      const files = ((await this.dir(dir)) ?? []).filter((f) => /^temp\d{1,2}_input$/.test(f)).sort().slice(0, MAX_HWMON_INPUTS)
      const inputs: HwmonChip['inputs'] = []
      for (const file of files) {
        const label = await this.file(`${dir}/${file.replace(/_input$/, '_label')}`)
        inputs.push({ label, milli: await this.file(`${dir}/${file}`) })
      }
      const chip = { name, inputs }
      const { gpuC } = hwmonTemps([chip])
      if (gpuC !== null) {
        this.askedAt.set(entry, now)
        gpus.set(entry, { value: gpuC, at: this.mono() })
      } else cpuChips.push(chip)
    }
    const { cpuC } = hwmonTemps(cpuChips)
    const cpu = cpuC ?? (await this.cpuZoneTemp())
    if (cpu !== null || gpus.size > 0) this.chips = gpus
    if (cpu !== null) {
      this.cpuTemp = { value: { cpuC: cpu }, at: this.mono() }
      return
    }
    this.hostTempWanted = true
    await this.askHost()
  }

  /** On WSL, asks the Windows host for the CPU's energy count and its speed, and for its temperature when
   *  readTemp wants it. One question at a time: a temperature wanted while one is out goes with
   *  the next. The answers are the CPU's watts, speed and temperature from then on. Waited for only
   *  WSL_HOST_WAIT_MS: no reading waits behind PowerShell starting. */
  private askHost(): Promise<void> {
    if (this.hostBusy || this.wsl === false) return Promise.resolve()
    this.hostBusy = true
    this.hostAskedAt = this.mono()
    const answered = (async () => {
      if (this.wsl === null) {
        const release = await this.file(PROC_OSRELEASE_PATH)
        if (release !== null) this.wsl = isWslRelease(release)
      }
      if (!this.wsl) return
      const withTemp = this.hostTempWanted
      this.hostTempWanted = false
      const answer = await this.askHostTemp(withTemp ? 'temp' : 'power')
      const count = parseHostEnergy(answer)
      const watts = count ? this.hostEnergy.note(count) : null
      if (watts !== null) this.cpuPower = { value: watts, at: this.mono() }
      const speed = parseHostSpeed(answer)
      if (speed) this.speed.note(speed, this.mono())
      // No answer carries the last figure until it is too old. A zone that is not the CPU's does
      // not: what it said before is dropped at once, as on Windows (src/win-system.ts).
      if (!withTemp || answer === null) return
      const temp = parseHostTemp(answer)
      this.cpuTemp = temp && { value: temp, at: this.mono() }
    })()
      .catch(() => undefined)
      .finally(() => {
        this.hostBusy = false
      })
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, WSL_HOST_WAIT_MS)
      void answered.then(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  /** The hottest thermal zone that is the CPU's (isCpuZone), for a CPU without a hwmon chip. */
  private async cpuZoneTemp(): Promise<number | null> {
    let best: number | null = null
    for (const zone of ((await this.dir(SYS_THERMAL_PATH)) ?? []).filter((n) => /^thermal_zone\d{1,3}$/.test(n)).sort().slice(0, MAX_HWMON)) {
      if (!isCpuZone(await this.file(`${SYS_THERMAL_PATH}/${zone}/type`))) continue
      const c = parseMilliC(await this.file(`${SYS_THERMAL_PATH}/${zone}/temp`))
      if (c !== null) best = best === null ? c : Math.max(best, c)
    }
    return best
  }

  /** The cards in /sys, of which AMD's say how busy they are. How much memory each has of its own does
   *  not wake one that is asleep. It is not read when a card is the `only` GPU, with nothing to
   *  choose from (`alone`: there is none of NVIDIA's). */
  private async findCards(alone: boolean): Promise<{ cards: FoundGpu[] | null; only: boolean }> {
    // card0, card1: not their connectors (card0-DP-1) or render nodes (renderD128).
    const listed = await this.dir(SYS_DRM_PATH)
    const names = (listed ?? []).filter((name) => /^card\d{1,3}$/.test(name)).slice(0, GPUS_MAX)
    const only = alone && names.length === 1
    const cards: FoundGpu[] = []
    for (const card of names) {
      const device = `${SYS_DRM_PATH}/${card}/device`
      // The number of one that is taken out is given to the next.
      const id = `${card} ${(await this.file(`${device}/device`))?.trim() ?? ''}`
      const asleep = isRuntimeSuspended(await this.file(`${device}/power/runtime_status`))
      // In bytes: the memory that AMD's driver says it has of its own.
      const own = only && !asleep ? null : numberIn(await this.file(`${device}/mem_info_vram_total`))
      // One that sleeps and does not say it is another driver's: there would be nothing to show of
      // it awake. One that is awake may be AMD's on an old kernel, and is tried after the others.
      if (own !== null || !asleep) cards.push({ id, own: own ?? 0, asleep, device, says: {} })
    }
    return { cards: listed && cards, only }
  }

  /** Whether the GPU is left alone to save battery: WSL does not say whether it sleeps, and asking it
   *  would wake it. What powers the computer is read about once a minute. */
  private sparesGpu(): boolean {
    return this.hostGpu && young(this.battery, SYSTEM_MAX_AGE.batteryMs, this.mono())?.value.source === 'battery'
  }

  /** NVIDIA's GPUs, as far as is known without waking them, and where `nvidia-smi` is; null where
   *  its driver is not loaded (the driver makes this /proc file), or the GPU is left alone. `stayAwake`: the
   *  kernel says of every one that it does not put it to sleep. */
  private async findNvidia(battery: Promise<void> | null): Promise<{ smi: string; gpus: FoundGpu[]; stayAwake: boolean } | null> {
    const asleep = new Map<number | null, boolean>()
    let smi: string = NVIDIA_SMI_PATH
    let stayAwake = true
    if ((await this.file(NVIDIA_VERSION_PATH)) === null) {
      // WSL exposes NVIDIA through /dev/dxg, not the native Linux driver.
      if (!(await this.dir(WSL_LIB_PATH))?.includes('nvidia-smi')) return null
      this.hostGpu = true
      await battery
      if (this.sparesGpu()) return null
      smi = `${WSL_LIB_PATH}/nvidia-smi`
    } else {
      for (const address of ((await this.dir(NVIDIA_GPUS_PATH)) ?? []).slice(0, GPUS_MAX)) {
        const place = pciPlace(address)
        const power = `${SYS_PCI_DEVICES_PATH}/${address}/power`
        const sleeps = isRuntimeSuspended(await this.file(`${power}/runtime_status`))
        if (place !== null) asleep.set(place, sleeps)
        if (this.staying) stayAwake &&= !sleeps && (await this.file(`${power}/control`))?.trim() === 'on'
      }
      stayAwake &&= asleep.size > 0
    }
    // Where they are not listed, those that nvidia-smi has told of; until it has, one is supposed.
    if (asleep.size === 0) for (const place of this.nvidiaKnown.size > 0 ? this.nvidiaKnown.keys() : [null]) asleep.set(place, false)
    // One whose size is not known is taken for the biggest: awake, it is then asked. All asleep, it
    // is a laptop's, because unless told otherwise NVIDIA's driver lets no other sleep, and there
    // the other GPU is the processor's own. With some awake and some not, none can be asked: last.
    const unknown = new Set(asleep.values()).size > 1 ? -1 : Number.POSITIVE_INFINITY
    const gpus = [...asleep].map(([place, sleeps]): FoundGpu => {
      const { own = unknown, name = null } = this.nvidiaKnown.get(place) ?? {}
      return { id: idOf(place), own, asleep: sleeps, device: null, says: { name, ...(sleeps && { watts: null }) } }
    })
    return { smi, gpus, stayAwake }
  }

  /** What `nvidia-smi` says of each of NVIDIA's GPUs. It asks every one, and wakes those that
   *  sleep: only for when none does. */
  private async askNvidia(smi: string): Promise<FoundGpu[]> {
    const gpus = parseNvidiaSmi(await this.run(smi, NVIDIA_SMI_ARGS, NVIDIA_SMI_MAX_BYTES))
    this.onNvidia?.(gpus)
    return gpus.map((gpu) => this.noteNvidia(gpu))
  }

  /** One of them as it says it is. What a line does not say of what does not change is what an earlier one said. */
  private noteNvidia(gpu: NvidiaGpu): FoundGpu {
    const id = idOf(gpu.place)
    let before = this.nvidiaKnown.get(gpu.place)
    if (before?.name && gpu.name && before.name !== gpu.name) {
      // Another in its place.
      this.gpus.forget(id)
      before = undefined
    }
    const own = gpu.vram?.total ?? before?.own
    const name = gpu.name ?? before?.name ?? null
    this.nvidiaKnown.set(gpu.place, { ...(own === undefined ? {} : { own }), name })
    return { id, own: own ?? 0, asleep: false, device: null, says: { ...gpu, name } }
  }

  private async readBattery(now: number): Promise<void> {
    this.batteryTriedAt = now
    const started = this.timer()
    const names = await this.dir(SYS_POWER_SUPPLY_PATH)
    // No such directory: this kernel has no power supplies to ask about, which is not the same
    // as a computer without a battery.
    if (!names) return
    const supplies: PowerSupply[] = []
    for (const name of names.sort().slice(0, MAX_SUPPLIES)) supplies.push(await this.readSupply(name))
    // Entries, but not one whose type could be read: the read failed; it says nothing.
    if (supplies.length > 0 && supplies.every((supply) => attribute(supply, 'type') === null)) return
    const reading = parsePowerSupplies(supplies)
    this.batteryQuick = reading.present && isQuick(this.timer() - started, this.quickMs)
    const at = this.mono()
    // Linux has no estimate of its own: all there is comes from the watts.
    this.battery = { value: this.batteryMeter.read({ ...reading, minutesRemaining: null }, at, () => reading.minutesRemaining), at }
  }

  /** One supply's files, and no more of them than its kind needs. A mouse's or a headset's
   *  battery is asked only what it is (`type`, `scope`): asked for its charge, its driver may
   *  put the question to the device itself, over Bluetooth, and wait for the answer. The files
   *  are read one at a time. A driver that hangs holds its lock, so every other read of that
   *  battery would wait behind it, each on one of Node's four file threads: all at once would
   *  leave none for /proc, and so for the process list and the network. */
  private async readSupply(name: string): Promise<PowerSupply> {
    const dir = `${SYS_POWER_SUPPLY_PATH}/${name}`
    const type = await this.file(`${dir}/type`)
    if (type === null) return {}
    if (type.trim() !== 'Battery') return { type, online: await this.file(`${dir}/online`) }
    const scope = await this.file(`${dir}/scope`)
    if (scope !== null && scope.trim() === 'Device') return { type, scope }
    const supply: Record<string, string | null> = { type, scope }
    for (const file of BATTERY_FILES) supply[file] = await this.file(`${dir}/${file}`)
    return supply
  }

  private async readSpace(now: number): Promise<void> {
    this.spaceTriedAt = now
    let first: { total: number; used: number } | null = null
    let firstPath: string | null = null
    for (const path of LINUX_SPACE_PATHS) {
      let space: { total: number; used: number } | null = null
      try {
        space = diskSpaceOf(await this.statfs(path))
      } catch {
        space = null
      }
      if (!space) continue
      if (!first) {
        first = space
        firstPath = path
      }
      if (space.total >= SPACE_MIN_BYTES) {
        this.space = { value: space, at: now }
        this.spacePath = path
        return
      }
    }
    if (first) {
      this.space = { value: first, at: now }
      this.spacePath = firstPath
    }
  }
}

