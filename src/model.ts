// Shared data shapes for the worker, the panel bridge and the tests. Types only.
import type { EXTRA_HISTORY_KEYS } from './history.ts'

export type HealthLevel = 'ok' | 'busy' | 'strained' | 'critical'
export type Tier = 'full' | 'basic'
export type FleetMode = 'fast' | 'slow'

/** A run of `os.cpus()` entries of one kind: `perCore.slice(start, start + count)`. Only Apple
 *  silicon Macs report a split (see src/core-groups.ts); everywhere else there is none. */
export type CoreGroup = { kind: 'performance' | 'efficiency'; start: number; count: number }

/** macOS's own memory pressure (`kern.memorystatus_vm_pressure_level`): the green, yellow and red of
 *  Activity Monitor's pressure graph. */
export type PressureLevel = 'normal' | 'warning' | 'critical'

/**
 * One reading of a Mac's memory from `vm_stat` and `sysctl` (src/mac-memory.ts), counted as
 * Activity Monitor counts it. Bytes, except where it says pages.
 */
export type MacMemory = {
  /** `hw.memsize`. */
  total: number
  /** Activity Monitor's "Memory Used": app memory, wired (with what no page count accounts for)
   *  and compressed. */
  used: number
  /** Anonymous pages. */
  app: number
  /** Pages wired down, plus physical memory no page count accounts for. */
  wired: number
  /** Pages occupied by the compressor. */
  compressed: number
  /** Activity Monitor's "Cached Files": file-backed plus purgeable pages. The second, what an app says
   *  can be thrown away, are in `app` too. */
  cached: number
  /** The file-backed ones alone, which are in none of the others. Absent from a host with an earlier
   *  version. */
  files?: number
  /** `vm.swapusage`; null when it could not be read. */
  swapUsed: number | null
  swapTotal: number | null
  pressure: PressureLevel | null
  /** `kern.memorystatus_level`: percent of memory the kernel counts as still available. */
  availablePercent: number | null
  /** `vm_stat`'s page size, for the page rates below. */
  pageSize: number
  /** Pages per second since the previous reading; null on the first one. */
  swapInsPerSec: number | null
  swapOutsPerSec: number | null
  /** Average swap-outs, pages per second, over about the last 30 s, when every reading in that
   *  time saw some (see SUSTAINED_SWAP in src/mac-memory.ts); null otherwise. */
  sustainedSwapOutsPerSec: number | null
  /** How old the RAM figures (`vm_stat`'s: used and its parts, the swap rates) are, in ms, when a
   *  read failed and they were carried from an earlier one; absent when this reading read them. */
  ageMs?: number
  /** How old the kernel's figures (`sysctl`'s: pressure level, percent available, swap used) are,
   *  in ms, when carried from an earlier read; absent when this reading read them. */
  pressureAgeMs?: number
}

/** The default network interface's traffic: `netstat -ibn` on a Mac (src/mac-system.ts),
 *  `/proc/net/dev` on Linux (src/linux-system.ts), .NET's interface statistics on Windows
 *  (src/win-system.ts). */
export type NetReading = {
  /** The interface the default route goes out of (`en0`, `eth0`; on Windows the adapter's name
   *  made to fit the beacon's rule for one, `Ethernet-3`). */
  iface: string
  /** Bytes per second since the previous reading; null on the first one, or when the counters
   *  went back (the interface reset, or the default route moved to another one). */
  rxBytesPerSec: number | null
  txBytesPerSec: number | null
  /** How old these figures are, in ms, when carried over a failed read; absent when fresh. */
  ageMs?: number
}

/** What the counters of the network adapter in use said when they were read: bytes since they began, which
 *  is when the computer started or some later time. For src/daily-traffic.ts alone: it is in no beacon and no
 *  machine's state. */
export type NetCount = {
  /** Which adapter it is, by the name its system gives it. */
  of: string
  rx: number
  tx: number
  /** When, on the reader's clock: what is carried over a failed read has the same. */
  at: number
}

/** How much a computer has received and sent each day (src/daily-traffic.ts). A day is one of its own
 *  calendar, as a number: how many there are since the 1st of January of 1970. */
export type DayTotals = {
  /** The day it is there. */
  today: number
  /** The first one there is anything of, which can be before all of `days`. */
  since: number
  /** Bytes received and sent on each of the last DAYS_TOLD, oldest first. One that is not here was not
   *  counted, and nobody knows how much it was. */
  days: [day: number, rx: number, tx: number][]
}

/** The main volume's space (`statfs`) and every disk's traffic: on a Mac `ioreg`'s block storage
 *  statistics, as Activity Monitor's Disk tab sums them; on Linux `/proc/diskstats` over physical
 *  disks; on Windows the PhysicalDisk counters' total. */
/** One of a machine's local volumes: a mounted filesystem (a Mac's volumes, Linux's mounts) or a
 *  fixed drive (Windows), named as the machine shows it, with its size and what is used of it as
 *  `df` counts. `main` marks the one the machine runs from (DiskReading's own figures), and `readOnly`
 *  one that nothing can be written to, which only Linux lists. */
export type VolumeReading = { name: string; totalBytes: number; usedBytes: number; main?: boolean; readOnly?: true }

export type DiskReading = {
  /** The volume's size, and what is used of it: size minus what is available to this user, as
   *  `df` counts available. On a Mac that is the APFS container (space macOS could purge is not
   *  counted as available); on Linux `/`, where blocks reserved for root count as used; on Windows
   *  the system drive. */
  totalBytes: number | null
  usedBytes: number | null
  /** How old the space figures are, in ms; they are read about once a minute. */
  spaceAgeMs?: number
  /** Bytes per second read and written, over the time since the previous traffic reading. */
  readBytesPerSec: number | null
  writeBytesPerSec: number | null
  /** How old the traffic figures are, in ms; they are read about every 20 s, or up to once a second while a panel shows
   *  this computer. */
  ioAgeMs?: number
  /** Every local volume, the main one first; absent where they are not read. Traffic above
   *  is over every disk together. */
  volumes?: VolumeReading[]
}

/** What a computer's GPU does. Of several it is the one with the most memory of its own (on a Mac,
 *  which does not say how much, the first that is not in the processor), and so are its temperature
 *  and its watts, below: a figure that one does not give is left out, never taken from another. The
 *  rest are in `gpus`. One that is asleep is at 0. A Mac: `ioreg`'s "Device Utilization %" (Apple silicon
 *  and most GPUs of a Mac with Intel). Linux: the driver's `gpu_busy_percent` (AMD) or `nvidia-smi`; Intel reports
 *  none. Windows: its busiest engine, from the "GPU Engine" counters, as Task Manager shows one
 *  figure. */
export type GpuReading = {
  percent: number
  /** What the GPU is called, and its memory: Windows' own figures, or NVIDIA's on Linux; of a Mac with
   *  Intel, its name, and the memory of one of AMD. Absent elsewhere. */
  name?: string
  vram?: GpuMemory
  /** Which one it is, by a number of its own (OtherGpu). Absent is 0, which the first one there was has. */
  id?: number
  /** How old it is, in ms; it is read about every 30 s. */
  ageMs?: number
}

/** Another GPU of the same computer, with all that is known of it: nothing here is of any other. */
export type OtherGpu = Pick<GpuReading, 'percent' | 'name' | 'vram' | 'ageMs'> & {
  /** The one it is for as long as whoever reads the computer goes on, and no other is it later: one that is
   *  unplugged and comes back is another, unless its system knows that it is not. It says nothing of which
   *  GPU or which computer it is. */
  id: number
  /** In whole °C, and in watts, which one in the processor never says: they are in the processor's. */
  celsius?: number
  watts?: number
  /** It is at rest and has not been asked anything: it is at 0. */
  asleep?: true
}

/** The CPU's and the GPU's temperature, in whole °C, each null where it could not be read.
 *  A Mac: the SMC, the hottest CPU core and the hottest GPU sensor of its chip's keys, or what a GPU of AMD
 *  says of itself. Linux:
 *  hwmon (`coretemp`, `k10temp`, a SoC's zones; `amdgpu`, `nouveau`, `i915`, `xe`) and
 *  `nvidia-smi`. Windows: the hottest ACPI thermal zone (`cpuZone`), and on a computer with no
 *  battery an NVIDIA GPU's, from `nvidia-smi`. Only TEMP_MIN_C to TEMP_MAX_C (src/mac-system.ts)
 *  is kept. */
export type TempReading = {
  cpuC: number | null
  gpuC: number | null
  /** The CPU figure is an ACPI thermal zone (Windows), which is often not the CPU's own sensor. */
  cpuZone?: true
  /** The GPU has sensors but they are off because it is at rest: an M2 Pro's switch off within a
   *  second of the GPU going idle (an M1 Max's do not), and read again as soon as it works. On
   *  Linux, the kernel has put it to sleep, and asking would wake it. On a Mac with two, macOS has turned
   *  it off. */
  gpuOff?: true
  /** How old it is, in ms; it is read about every 30 s. */
  ageMs?: number
}

/** The watts the CPU and the GPU draw, each null where it could not be read. The CPU's is its
 *  whole package (cores, cache and an integrated GPU), worked out from the processor's own energy
 *  counter (RAPL) between two reads: Windows serves it as the "Energy Meter" counters, which a
 *  WSL machine asks its Windows host for. A Mac with Intel says it at once, through the SMC, as it is at that
 *  moment. The GPU's is NVIDIA's, from `nvidia-smi`, or on such a Mac AMD's, from its driver. Neither is the
 *  computer's draw at the wall. */
export type PowerReading = {
  cpuW: number | null
  /** The first GPU's. */
  gpuW: number | null
  /** What all of its GPUs that say it draw together, where another than the first one does; null while one of them
   *  does not say it, as when it sleeps. No GPU that is in the processor is ever counted, in this or in `gpuW`: the
   *  processor's have what it draws. An earlier version has only that of the first, and does not say that it is. */
  gpusW?: number | null
  /** How old it is, in ms. */
  ageMs?: number
}

/** How fast the processor goes, in MHz (src/cpu-speed.ts). */
export type SpeedReading = {
  /** Now, or a moment ago: the average of its cores, each by how long it has worked. Only Windows says it, and a WSL by
   *  its Windows. Null where it is not known, and where it is always the same, as in a virtual machine. */
  mhz: number | null
  /** The one it is sold with, and of two kinds of core that of the fast ones; null where it is not told. */
  baseMhz: number | null
}

/** The power source, and the internal battery when there is one: `pmset -g batt` and the I/O registry
 *  on a Mac, `/sys/class/power_supply` on Linux, the system's power status and the battery's report on
 *  Windows. */
export type BatteryReading = {
  /** False on a machine without a battery (a desktop): the other battery fields are then null. */
  present: boolean
  percent: number | null
  state: 'charging' | 'discharging' | 'charged' | 'not-charging' | null
  /** `ac` (AC power), `battery`, or `ups`; null when pmset did not say. */
  source: 'ac' | 'battery' | 'ups' | null
  /** Minutes until full (charging) or empty (discharging): the system's estimate, or what is to go
   *  over the rate it goes at. */
  minutesRemaining: number | null
  /** The watts that go into it, or out of it when below zero, of several all together; absent where that is
   *  not told, or does not go with the rest (src/battery.ts). Only while the computer is on battery is it what
   *  the whole of it draws. Plugged in, it is what the battery takes, or what it gives all the same. */
  watts?: number
  /** Absent where nothing is known of it; null only in a beacon, for that. */
  wear?: BatteryWear | null
  /** How old it is, in ms; it is read about once a minute. */
  ageMs?: number
}
/** How much of a battery is left, which is the same from one reading to the next. */
export type BatteryWear = {
  /** What it holds when it is full, now and when it was new, of several all together. In mAh only where it
   *  does not say at what voltage. */
  capacity?: { now: number; new: number; unit: 'Wh' | 'mAh' }
  /** How many times each has been charged. */
  cycles?: number[]
}

/** A Windows computer's memory as Task Manager's memory page shows it, from the "Memory"
 *  performance counters (src/win-system.ts). Bytes. In use is the machine's total less `available`. */
export type WinMemory = {
  /** "Available": free, zeroed and standby pages. */
  available: number
  /** "Committed": the commit charge and the commit limit (physical memory plus page files). */
  committed: number | null
  commitLimit: number | null
  /** "Cached": the standby lists and the modified list. */
  cached: number | null
  /** "Paged pool" and "Non-paged pool": the kernel's own allocations. */
  pagedPool: number | null
  nonPagedPool: number | null
  /** How old these figures are, in ms, when carried over a failed read; absent when fresh. */
  ageMs?: number
}
/** A machine's network, disk, GPU, battery and temperature readings (named when
 *  only a Mac had them). Each part is
 *  null when it could not be read or the machine has no such thing. */
export type MemoryPair = { used: number; total: number }
/** A GPU's memory in use, and in all. `shared`: the GPU has next to none of its own (an integrated
 *  one) and borrows the computer's; `total` is then the most Windows lets it take. `reserved`: the GPU
 *  is in the processor, and this part of the computer's memory is kept for it alone. */
export type GpuMemory = MemoryPair & { shared?: true; reserved?: true }

export type MacSystem = {
  swap?: MemoryPair
  net: NetReading | null
  disk: DiskReading | null
  gpu: GpuReading | null
  /** The other GPUs it has, always in the same order; absent with one. */
  gpus?: OtherGpu[]
  battery: BatteryReading | null
  /** CPU and GPU temperature; absent where none could be read. */
  temp?: TempReading | null
  /** The watts the CPU and the GPU draw; absent where neither could be read. */
  power?: PowerReading | null
  /** Absent where neither figure of it is known. */
  speed?: SpeedReading | null
  /** Windows only: its memory as Task Manager shows it. Absent elsewhere. */
  winMemory?: WinMemory | null
}

/** What a computer is, which does not change while it is on: read once (src/about.ts). What it does not
 *  say is absent. Where it can be reached is not here, nor may it be: see src/addresses.ts. */
export type About = {
  /** Its system, with the version: "Windows 11 Pro 24H2", "macOS 27.2". */
  system?: string
  /** Which one it is, with its maker's name. With `board` it is only its board's: a computer built from
   *  parts is no model of anybody's. */
  model?: string
  board?: true
  memory?: MemoryKit
  /** Of a WSL: which computer its Windows is on, and all the memory that has. WSL has only a part of it,
   *  and is no computer of its own. */
  windows?: Omit<About, 'system' | 'windows'>
}

/** The memory a computer has, by its modules. */
export type MemoryKit = {
  /** How many modules there is a place for; null where that is not known, and 0 where all of it is built in. */
  slots: number | null
  /** Those that are the same go together, by their first place. */
  kinds: MemoryKind[]
}
export type MemoryKind = {
  /** The place of each among the slots, from 0. Where the computer does not say which each is in, one
   *  after another. */
  at: number[]
  /** What one holds. */
  bytes: number
  /** "DDR5", "LPDDR4". */
  type?: string
  /** What it runs at, and the most it can when that is more or is all that is known, in millions of
   *  transfers a second. */
  speed?: number
  top?: number
  maker?: string
  part?: string
  /** It is soldered, or in the chip: it has no slot, and `at` only says how many there are. */
  fixed?: true
}

/** One reading of the machine this worker runs on, from `node:os` only. */
export type LocalSample = {
  /** Epoch ms on this machine's clock. */
  t: number
  hostname: string
  platform: string
  arch: string
  release: string
  cpuModel: string
  cores: number
  uptimeSec: number
  /** Percent busy since the previous reading, 0..100; null on the first reading. On Windows this is
   *  CPU time over elapsed time, the figure Task Manager shows on Windows 11 since 2025. `system`
   *  is how much of `total` was the system's own work, where that is known (cpuDelta in
   *  src/sampler.ts). */
  cpu: { total: number; perCore: number[]; system?: number } | null
  /** `os.freemem()` is not "available" memory on macOS, so this is a fallback only. */
  memory: { total: number; free: number }
  /** NaN when the host has not said it, and not null: what an earlier version wrote its lines with, which the tests keep
   *  as it was, takes three numbers. */
  load: [number, number, number]
  /** How `cpu.perCore` splits into performance and efficiency cores; absent when unknown. */
  coreGroups?: CoreGroup[] | null
  /** On a Mac, its memory as Activity Monitor counts it; absent elsewhere or when it could not be read. */
  macMemory?: MacMemory | null
  /** On a Mac, its network, disk, GPU and battery; absent elsewhere. */
  system?: MacSystem | null
  /** Absent while there is no adapter with a way out. */
  netCount?: NetCount
  /** For how long the disk's traffic was measured, ms, in the first reading that has it: those until it is read again have
   *  the same. With this each measure counts once and for its own time, in what is told to the paired hosts and in the
   *  history. Not on a Mac. */
  diskOverMs?: number
  /** Absent until it has been read, and where nothing of it can be. */
  about?: About
  /** Of a WSL: what tells it from any other (src/wsl-id.ts). */
  wslId?: string
}

/** What src/daily-traffic.ts takes of a reading. `who`: of a host over SSH, what it was reached as and what it
 *  calls itself, to know another computer from it. It has its address, and goes nowhere else. */
export type Counted = Pick<LocalSample, 'netCount' | 'uptimeSec'> & { who?: string }

/** A beacon read back from a remote worker's log. Times are on the remote's clock. */
export type BeaconRecord = {
  /** Random id of the worker run that wrote it; a new id means the worker restarted. */
  run: string
  seq: number
  t: number
  intervalMs: number
  hostname: string
  platform: string
  arch: string
  release: string
  cpuModel: string
  cores: number
  uptimeSec: number
  cpu: number | null
  /** How much of `cpu` was the system's own work; only from a writer that tells it apart. */
  cpuSystem?: number
  perCore: number[] | null
  memTotal: number
  memFree: number
  /** Null when the host has not said it. */
  load: [number, number, number] | null
  /** Only from a writer that knows its core split. */
  coreGroups: CoreGroup[] | null
  /** Only from a Mac; absent or null otherwise. */
  macMemory?: MacMemory | null
  /** From a machine whose plugin reads them;
   *  absent or null otherwise. */
  system?: MacSystem | null
  /** Only in one of every so many, from a writer that counts it. */
  traffic?: DayTotals
  /** Only from a writer that reads it, and that has done so. */
  about?: About
  /** Only from a WSL whose writer says it. */
  wslId?: string
  /** The beacon says its writer also publishes process lines (publishing on; from Fleet Monitor
   *  1.2 on a Mac, 1.3 on
   *  Linux and Windows). */
  publishesProcesses?: boolean
  /** The beacon says its writer cannot list its processes at all (a Windows machine whose
   *  PowerShell cannot run the reader). */
  cannotListProcesses?: boolean
  /** Its writer's version; absent from a Fleet Monitor before 1.4. */
  version?: string
  /** Its writer could not give a usable version: not to be taken for an old one. */
  versionUnknown?: true
  /** When the remote Orca appended the log line (remote clock). */
  loggedAt: number
}

// --- Processes ------------------------------------------------------------------------------

/** One process, as the worker reads it (src/processes.ts on a Mac, src/linux-processes.ts,
 *  src/win-processes.ts). */
export type ProcessRow = {
  pid: number
  ppid: number | null
  /** The program's name, never a path or an argument, so nothing secret it was started with can
   *  show up here. A Mac: the kernel's short name (`ps -o ucomm`), the executable's file name cut
   *  to 16 characters (`Google Chrome He`). Linux: the executable's file name where this user may
   *  read it, else the kernel's short name (15 characters, which a process can set itself).
   *  Windows: the image's file name without `.exe`. */
  name: string
  /** The owner's user name; on Windows from `qprocess` (src/win-owners.ts), null where it has none. */
  user: string | null
  /** Percent of one core over the list's `cpuWindowMs` (Activity Monitor's "% CPU"): it can pass 100. */
  cpu: number | null
  /** Bytes, as the system's own tool shows a process's memory. A Mac: physical footprint, Activity
   *  Monitor's "Memory" column (`top`'s MEM). Windows: private working set, Task Manager's
   *  "Memory" column. Linux: what it has in RAM without files and shared memory, when its
   *  list says `own`; if not, its resident set size (`top`'s RES), which counts shared pages in every
   *  process that maps them. */
  mem: number | null
  /** Its resident set size, on Linux: what is published for the hosts with an earlier version, which
   *  know no other. */
  rss?: number | null
  /** `top`'s POWER, which is meant to be Activity Monitor's "Energy Impact" (not checked). A Mac
   *  only; null elsewhere. */
  energy: number | null
  /** Start time, epoch seconds. */
  start: number | null
}

/** A process list in columns (each the same length), as it crosses the panel bridge: one object
 *  per column rather than per process, far inside Orca's 10,000-object limit. */
export type ProcessColumns = {
  pid: number[]
  ppid: (number | null)[]
  name: string[]
  user: (string | null)[]
  cpu: (number | null)[]
  mem: (number | null)[]
  energy: (number | null)[]
  start: (number | null)[]
}

/** Why there is no process list for a machine. */
export type ProcessUnavailable =
  | 'not-mac' // a platform with no way to list them (named when only macOS had one)
  | 'basic' // the plugin is not installed there, or installed but not running
  | 'outdated' // a Fleet Monitor from before it listed them: 1.2 on a Mac, 1.3 elsewhere
  | 'no-reader' // the machine cannot read its own list (Windows, when PowerShell cannot run the reader)
  | 'publishing-off' // it runs there, but its readings are not arriving (publishing off)
  | 'not-read-yet' // not known yet: still connecting, or its plugins or log not read yet
  | 'offline'
  | 'unknown-machine'
  | 'failed' // this computer's list could not be read just now

/** The answer to `fleet.processes`. */
export type ProcessList = {
  machineId: string
  /** `ok` with a list; `waiting` while the first one is on its way (a remote publishes every 30 s);
   *  `unavailable` with a `reason`. */
  state: 'ok' | 'waiting' | 'unavailable'
  reason: ProcessUnavailable | null
  /** `full`: every process on this computer. `top`: the remote's own top list, about 40 by memory
   *  and 20 by CPU, out of `total`. */
  scope: 'full' | 'top'
  /** When the list was taken, on the worker's clock (a remote's time moved onto it). */
  takenAt: number | null
  /** On Linux: `mem` leaves out files and shared memory. When absent there, what several share is
   *  counted in each of them: the host has an earlier version, or its system does not tell. */
  own?: true
  /** How old it was when this answer was made. */
  ageMs: number | null
  /** What `cpu` is averaged over (the time between two process readings). */
  cpuWindowMs: number | null
  /** How old the memory figures were at `takenAt`: `top` reads them on its own beat. */
  memAgeMs: number | null
  /** What `energy` is averaged over (`top`'s interval); null when there is none. */
  energyWindowMs: number | null
  /** Processes on the machine; more than the list holds when `scope` is `top`. */
  total: number | null
  columns: ProcessColumns
  /** Set when this computer has more processes than an answer carries (the busiest are kept). */
  truncated?: true
}

/** What `fleet.processes` can give for a machine, without fetching it (on each machine state). */
export type ProcessAvailability = {
  state: 'full' | 'top' | 'waiting' | 'unavailable'
  reason: ProcessUnavailable | null
  /** When the newest list was taken (worker clock); null before the first. */
  takenAt: number | null
}

/** What `orca diagnostics memory --json` tells us about one Orca host. */
export type DiagnosticsSample = {
  /** Remote clock, epoch ms. */
  collectedAt: number
  runtimeId: string | null
  host: {
    totalMemory: number
    availableMemory: number
    usedMemory: number
    memoryPercent: number
    availableMemorySource: string
    cores: number
    load1: number
  }
}

/** `mem` is the memory figure Orca measures (memory pressure on a Mac, MemAvailable on Linux), or
 *  the same pressure from a Mac's own reading. `ram` is RAM in use as Activity Monitor counts it,
 *  present only where a Mac reported it, so the two never mix on one chart. */
export type HistoryPoint = {
  t: number
  cpu: number | null
  mem: number | null
  ram?: number | null
  /** How much of `cpu` was the system's own work. */
  cs?: number | null
  /** A Mac's network bytes per second received and sent. */
  rx?: number | null
  tx?: number | null
  /** A Mac's disk bytes per second read and written. */
  dr?: number | null
  dw?: number | null
  /** A Mac's GPU utilisation %, and its battery charge %. */
  gpu?: number | null
  bat?: number | null
  /** The GPU's memory in use, in % of what there is. */
  vram?: number | null
  /** The watts that go into the battery, or out of it when below zero. */
  bw?: number | null
  /** The watts the CPU (`cw`) and the GPU (`gw`) draw: of several GPUs, all of them together. */
  cw?: number | null
  gw?: number | null
  /** The temperature of the CPU (`ct`) and of the GPU (`gt`), in °C: none while a GPU is at rest. */
  ct?: number | null
  gt?: number | null
  /** `cpu` is an estimate from the load average (a basic-tier machine), never judged. */
  cpuEst?: boolean
  /** Which GPU `gpu`, `vram` and `gt` are of (GpuReading `id`), and what is kept of each of the others, by its
   *  number. Not sent with the rest. */
  gpuId?: number
  gpus?: ReadonlyMap<number, GpuUse>
  /** How long after the one before it this may come with nothing missing between them, in ms, when the
   *  person has the host read so seldom that it is more than GAP_MS (src/history.ts). Not sent. */
  gap?: number
  /** The figures of which nothing here says what there was until now. Those of the network, when there was none
   *  before or it has another adapter; and the watts of the CPU of a Mac, which are those of this moment. Not
   *  sent. */
  begins?: readonly ExtraHistoryKey[]
}

/** The optional history keys, each present in columns only when some point has it. */
export type ExtraHistoryKey = (typeof EXTRA_HISTORY_KEYS)[number]

/** The load of each core over the last half hour (src/core-history.ts), in stretches of 5 s from
 *  `start`: `loads` is a byte for each core of each stretch, in base64, 0 to 100 or 255 where nothing
 *  was read. `last`: when the newest reading was. Times are the worker's. */
export type PackedCores = { count: number; start: number; last: number; loads: string }

/** The same of its last six hours, in minutes from `start` with none missing: the average of each core in
 *  each, and the highest it was at in 5 s of it. `rev` is as in Minutes. */
export type PackedCoreMinutes = { rev: number; count: number; start: number; mean: string; high: string }

/** What is kept over time of each GPU of a machine but the first: how busy it is and how full its memory, as the first has
 *  them (HistoryPoint `gpu` and `vram`). */
export type GpuUse = { gpu: number; vram?: number | null }

/** The same at each reading of the last half hour. */
export type GpusUse = { t: number[]; gpus: { id: number; gpu: (number | null)[]; vram?: (number | null)[] }[] }

/** Column form of a history ring, which is what crosses the panel bridge. `ram` and the optional
 *  columns are there only when some point has them. */
export type HistoryColumns = {
  t: number[]
  cpu: (number | null)[]
  mem: (number | null)[]
  ram?: (number | null)[]
  /** 1 where `cpu` is an estimate from the load average, else null; present only when some point
   *  is one, so a panel can leave estimates out of a measured CPU chart. */
  ce?: (1 | null)[]
} & { [K in ExtraHistoryKey]?: (number | null)[] }

/** What is told of each minute: every figure of the history, and two that come of two others at a moment.
 *  `user` is what is left of the CPU without the system's, and `watts` what the CPU and the GPU draw
 *  between them. How high those got cannot be known from how high each one did, which was at its own time. */
export type MinuteFigure = 'cpu' | 'mem' | 'ram' | ExtraHistoryKey | 'user' | 'watts'
type MinuteColumns = { [K in MinuteFigure]?: (number | null)[] }

/** Each minute of a machine's last six hours that is over, oldest first and with none missing: one in
 *  which nothing was read is null in every column. A figure is there only when it was read in some of
 *  them. */
export type Minutes = {
  /** Another when some minute that had been told has changed since (`fleet.minutes` in src/protocol.ts). */
  rev: number
  /** The middle of each, on the worker's clock. */
  t: number[]
  /** 1 where `cpu` is an estimate from the load, as nothing measured it in that minute. Present only when
   *  there is one. */
  ce?: (1 | null)[]
  /** Its average over the time it was read in it. There is none of `user`: it is `cpu` less `cs`, so that
   *  the two add up. */
  mean: Omit<MinuteColumns, 'user'>
  high: MinuteColumns
  low: MinuteColumns
  /** For how much of a minute it was read, in ms, where that is not all of it. Only of a figure that has such a
   *  minute, and present only when there is one. */
  read?: MinuteColumns
}

/** The same of each of its other GPUs, with what is kept of them (GpuUse), of those of which something was read in some
 *  of those minutes. */
export type GpuMinutes = Pick<Minutes, 'rev' | 't'> & { gpus: ({ id: number } & Pick<Minutes, 'mean' | 'high' | 'low' | 'read'>)[] }

export type HealthThresholds = { busy: number; strained: number; critical: number }

/** `level` is the worse of the CPU and memory levels; each is null when it cannot be judged. */
export type Health = {
  level: HealthLevel | 'unknown'
  reasons: string[]
  cpu: HealthLevel | null
  memory: HealthLevel | null
}

export type BeaconState = {
  state: 'fresh' | 'stale' | 'absent'
  /** Age of the newest beacon on the remote's clock, when it can be judged. */
  ageMs: number | null
  seq: number | null
  pluginKey: string | null
  /** What `orca plugin list` said about the plugin on that machine: `other` where only Fleet Monitor may be read,
   *  `unsupported` where its Orca has no plugins, and `unknown` until it says something, or when it cannot. */
  remotePlugin: 'running' | 'installed' | 'other' | 'absent' | 'unsupported' | 'unknown'
  /** The version its newest beacon names; null when it names none, and absent when it is not
   *  known. */
  version?: string | null
}

export type MachineState = {
  id: string
  /** What Orca calls it or, when Orca does not have it or has not said yet, how it is connected to over SSH: that is
   *  never for the log, a beacon or an alert. */
  name: string
  /** What the person calls it here, when they have given it a name (src/host-label.ts). It is only there in what goes
   *  to the panel and to the status bar of this computer. */
  called?: string
  /** Orca's command does not take that name for it, only its id: to Orca another host has it too, it is not
   *  written quite so there, or it is a word that stands for something else. */
  idOnly?: true
  /** Since when, on this clock, it answers and there is only what Orca tells of it: since it was reached, its own
   *  readings stopped, its plugin was installed or, if later, a panel was opened or this desktop woke up. Absent otherwise. */
  basicSince?: number
  kind: 'local' | 'remote'
  tier: Tier
  status: 'connecting' | 'online' | 'offline'
  online: boolean
  /** Local clock, epoch ms, of the last successful read. */
  lastSeenAt: number | null
  /** Wall time of the last CLI round trip to this machine, CLI start-up included. */
  latencyMs: number | null
  error: string | null
  host: {
    hostname: string | null
    platform: string | null
    arch: string | null
    cpuModel: string | null
    cores: number | null
    uptimeSec: number | null
    /** It is a WSL, by its kernel. */
    wsl?: true
    about?: About
  }
  cpu: {
    /** Whole-machine busy percent: measured (`sampler`, `beacon`) or estimated from load (`load`).
     *  An estimate is never used to judge health. With `load` and null, the machine reports no
     *  load average (Windows), so there is no estimate either. */
    percent: number | null
    /** How much of `percent` was the system's own work, never more than it. The rest is the user's
     *  programs, which is always worked out as what is left: of the two figures as they are shown, or
     *  rounding each on its own could have them add up to another. Absent where they are not told
     *  apart: an estimate, a host with an earlier version, or a Windows that does not say how long its
     *  virtual machines have worked. */
    system?: number
    source: 'sampler' | 'beacon' | 'load' | null
    perCore: number[] | null
    /** How `perCore` splits by core kind; null means one group. */
    groups: CoreGroup[] | null
  }
  memory: {
    total: number
    /** With `kind: 'used'`, RAM in use as Activity Monitor counts it. Otherwise what Orca reports,
     *  which on a Mac is memory pressure (`total × (1 − available %)`), not RAM in use. */
    used: number
    available: number
    /** `used` as a percentage of `total`: the figure shown for the machine. */
    percent: number
    /** `orca`: Orca's own measure (memory pressure / MemAvailable). `os`: `os.freemem()`.
     *  `sampler` / `beacon`: a Mac's own reading (`mac`), here or in a remote's beacon. */
    source: 'orca' | 'os' | 'sampler' | 'beacon'
    /** False for `os` memory on macOS, which counts reclaimable cache as used. */
    reliable: boolean
    /** `used`: a Mac's own reading (`mac` is set). `pressure`: Orca's memory pressure reading of a
     *  Mac (its `availableMemorySource` is `memory-pressure`), never to be called "used".
     *  `unavailable`: Orca reports only free memory (`free-memory`) for a machine that is not
     *  Windows, which is neither RAM in use nor pressure; never judged (`reliable` is false).
     *  Absent: any other (Linux MemAvailable, Windows free memory, `os.freemem()`). */
    kind?: 'used' | 'pressure' | 'unavailable'
    /** Memory pressure, 100 − percent available, which the memory thresholds judge. */
    pressurePercent?: number | null
    mac?: MacMemory | null
  } | null
  load: { one: number; five: number | null; fifteen: number | null } | null
  health: Health
  beacon: BeaconState
  /** Set when the reading that carries this machine's memory stopped arriving while its memory was
   *  elevated (src/health.ts `memoryElevated`): what the last one said. It clears once that reading
   *  comes again (src/poller.ts). */
  lost?: LostReading
  /** Network, disk, GPU and battery: this Mac's own (sampler), or a fresh beacon's from a
   *  machine that runs the plugin. Absent or null for every other machine. */
  system?: MacSystem | null
  /** Whether `fleet.processes` has a list for this machine, and what kind. */
  processes?: ProcessAvailability
  /** Set on a machine the person chose to read over SSH. How it is connected to is not here: only the
   *  answers about SSH have it (SshSetup). */
  ssh?: SshState
  /** Set on a WSL of this Windows: one that the person chose here, or a host that has turned out to be it. */
  wsl?: WslState
  /** The hosts that have turned out to be this one: they are not there by themselves for as long as they are. */
  also?: string[]
  updatedAt: number
  /** Set by the panel bridge on a machine it sent without its per-core values, to fit
   *  Orca's size caps; a panel keeps the ones it already holds for it. */
  lean?: true
}

/** Why a host cannot be read over SSH. Only this leaves the worker, and the panel has the words
 *  for each: what `ssh` and the host wrote about it can be anything, and is never shown. */
export type SshProblem =
  /** Its key is not in `known_hosts`, or that of a host on the way to it. */
  | 'key-unknown'
  /** It is, and is another one; or it has been revoked. */
  | 'key-changed'
  | 'denied'
  /** The same with the key that the host was given: it does not take it, that has a passphrase and is not in
   *  the agent, or it is a host on the way that lets nobody in. `ssh` does not say which. */
  | 'key-denied'
  | 'no-answer'
  /** The computer is there, and nothing listens at that port. */
  | 'refused'
  /** Neither the network nor the SSH configuration knows the name or the address. */
  | 'no-alias'
  /** `ssh` does not get to its end: it waits for the person, to log in in a browser or to touch a key,
   *  or for the network to find the name. It says nothing that tells one from the other. */
  | 'waiting'
  | 'no-ssh'
  /** `ssh` does not accept its own configuration. */
  | 'bad-config'
  /** `ssh` cannot use the key that the host was given: it is not there, it is not one, or others can read it. */
  | 'bad-key'
  /** Neither Linux nor a Mac, or a user with no shell. */
  | 'not-supported'
  /** It connects, and what comes then is cut short, too long or not what was asked for. */
  | 'broken'
  /** The WSL is read, but it cannot start the programs of its Windows: they are turned off there, or Windows' disk is
   *  not at /mnt/c. */
  | 'no-windows'
  /** It starts PowerShell, which ends without a word: it is not allowed there, or not to run what it is given. */
  | 'no-powershell'
  /** None of these: `ssh` says why, and only the person can read it. */
  | 'unclear'

export type SshState = {
  /** Orca does not have it, so SSH is all there is: it was added without Orca, or Orca has said which
   *  hosts it has and this is not one of them. */
  only?: true
  /** Why the last try failed, or null; and when the next one is, on the worker's clock. */
  problem: SshProblem | null
  retryAt: number | null
  /** The id of a paired host that this one, which Orca does not have, looks the same as. */
  like?: string
  /** What it called itself when it was chosen, when it calls itself something else now. */
  was?: string
  /** Of a WSL: the id of its Windows, when that is read too; or that of the same computer, when it is in the fleet by
   *  itself. */
  windows?: string
  /** Of such a Windows: the id of its WSL. */
  wsl?: string
}

/** Why a WSL of this Windows is not read. With the first two nothing is wrong: it is read again by itself. */
export type WslProblem =
  /** It is off, and FleetStats never turns it on. */
  | 'wsl-off'
  /** It is on and nobody is using it: whoever reads it would keep it on. */
  | 'wsl-idle'
  /** It is not among the ones that can be read any more: it was taken out of Windows, or made a WSL 1. */
  | 'wsl-gone'
  /** Whoever manages this computer does not allow WSL. */
  | 'wsl-forbidden'
  /** The programs of Windows are turned off in it, and without that it cannot be known whether anybody is using it. */
  | 'wsl-no-interop'
  /** Any other thing: it does not answer, or not what it was asked for. */
  | 'broken'

export type WslState = {
  /** The id of its Windows: this computer. */
  windows: string
  /** What Windows calls it by itself, and its name there. */
  distro: string
  name: string
  /** Orca does not have it: it is there because it was chosen here. */
  only?: true
  /** Of one that is read from here, why the last try failed, or null; and when the next one is, on the worker's clock,
   *  where that is not at once. Neither is there of a host that is read in another way. */
  problem?: WslProblem | null
  retryAt?: number | null
  /** The id of a paired host that this one looks the same as, which does not say its mark: it has no plugin, or
   *  an earlier version. */
  like?: string
}

/** The WSLs of this Windows that there are to choose from, and those that were chosen. Private to this computer: it goes
 *  only to its own panel, when that asks for it. */
export type WslSetup = {
  /** Why they cannot be read, or not be told of. Without it and without any there is nothing to offer. */
  problem?: Extract<WslProblem, 'wsl-forbidden' | 'broken'>
  distros: {
    /** What Windows calls it by itself: another each time that it is installed. */
    distro: string
    name: string
    /** Whether it is on. Absent when that is not known. */
    running?: boolean
    /** The id of the host that it is read as, once it has been chosen. */
    host?: string
    /** It was chosen, and is not in this Windows any more. */
    gone?: true
  }[]
}

/** How the person connects to a host (src/ssh-to.ts). Private to this computer, as all of SshSetup. */
export type SshTo = {
  /** A name of their SSH configuration, or a name or an address, with the username before it or not. */
  alias: string
  /** Of what is not here, `ssh` does what it does by itself, with the person's configuration. */
  port?: number
  /** Where the key is. */
  key?: string
}

/** How the person connects to each host, and the names there are to choose from. Private to this
 *  computer: it goes only to its own panel, when that asks for it. */
export type SshSetup = {
  /** `called`: the name that the person gave it. */
  chosen: (SshTo & { id: string; called?: string; /** The id of its Windows, when that is read too. */ windows?: string })[]
  /** The names in `~/.ssh/config`, and nothing else of it. */
  aliases: string[]
}

/** A network adapter, by the name its system gives it, and its local addresses. Private too: only this
 *  computer's and those of the hosts read over SSH are known, and they go only in the answer to a panel of
 *  this Orca that asks for them (src/addresses.ts). */
export type Adapter = { name: string; addresses: string[] }

/** How much of a computer there is: what it is told by. */
export type SshSize = { cores: number; memory: number }

/** What came of trying to connect. `same`: whether it is the machine Orca has paired, going by its
 *  cores and its memory; `unknown` when Orca does not say them, and null for one it does not have. */
export type SshTest =
  | { ok: false; problem: SshProblem }
  | { ok: true; same: 'yes' | 'no' | 'unknown' | null; found: SshSize; known: SshSize | null; /** What it calls itself. */ name: string | null; /** Its Windows can be read too. */ wsl?: true }

/** A machine that stopped answering, or whose own readings stopped arriving, while its memory was
 *  elevated. Times are on the worker's clock. */
export type LostReading = {
  /** `unanswered`: a call to it failed or timed out, or it went offline: it stopped answering.
   *  `stale`: it still answers, but its own readings stopped moving. */
  how: 'unanswered' | 'stale'
  /** When that was noticed. */
  since: number
  /** When the last reading was taken. */
  lastReadingAt: number | null
  /** The memory level that reading gave (`ok` or `busy` when only elevated). */
  level: HealthLevel
  /** That reading in words, for example "memory pressure critical, 15.8 of 16 GB used, swap 9.1 GB". */
  summary: string
}

export type MachineView = MachineState & { history: HistoryColumns }

export type CliInfo = {
  path: string | null
  source: string | null
  /** The CLI could not be found. */
  error: string | null
  /** The CLI was found, but listing paired machines with it failed: why. */
  runError?: string | null
  /** Orca has said which hosts it has: until then, none can be said to be missing. */
  listed?: true
}

/** The person's thresholds, so a panel can colour each metric and core the way health is judged.
 *  `ramUsedBusy`: RAM in use (a Mac's own reading) at which it counts as busy; a panel that is not
 *  sent it (an older worker) takes the default. */
export type FleetThresholds = { cpu: HealthThresholds; memory: HealthThresholds; ramUsedBusy?: number }

/** What a panel is showing (one machine, or with a null `id` every machine) and how often it wants
 *  it read. `power`: it goes by what powers this computer too, and has to know in some seconds that it is another. */
export type Showing = { id: string | null; intervalMs: number; power?: boolean }

export type FleetSnapshot = {
  v: 1
  seq: number
  generatedAt: number
  mode: FleetMode
  intervalMs: number
  historyWindowMs: number
  cli: CliInfo
  thresholds: FleetThresholds
  /** Temperatures in °F (the person's setting); °C otherwise. */
  fahrenheit: boolean
  /** Rises whenever history older than a post's recent window changes (a back-fill). */
  historyRev: number
  /** Random id of this worker run; `seq` starts again when it changes. */
  run: string
  machines: MachineView[]
  /** Machines left out because even without their detail they would not fit Orca's answer cap. */
  omitted?: number
  /** Set when some machines came without their per-core values, to fit the cap (each is
   *  marked `lean`); a panel keeps the ones it already holds (dashboard/src/data/binding.ts). */
  lean?: true
}

/** Posted as `fleet.update`: current states without history, plus each machine's most recent
 *  points (`recentMs` of them), which the panel merges by time. A gap in `seq` that spans more
 *  than `recentMs` means the panel missed points and should ask for a snapshot. */
export type FleetUpdate = {
  v: 1
  seq: number
  generatedAt: number
  mode: FleetMode
  intervalMs: number
  cli: CliInfo
  thresholds: FleetThresholds
  /** Temperatures in °F (the person's setting); °C otherwise. */
  fahrenheit: boolean
  /** A different value from the panel's snapshot means older history changed: re-fetch. */
  historyRev: number
  /** A different run from the panel's snapshot means the worker restarted: re-fetch. */
  run: string
  machines: MachineState[]
  recentMs: number
  appended: Record<string, HistoryColumns>
  /** Set when a full update would be too large to post; the panel should re-fetch. */
  resync?: true
  /** Set when some states came without their per-core values, to fit the cap (each is
   *  marked `lean`); a panel keeps the ones it already holds rather than drop them. */
  lean?: true
}
