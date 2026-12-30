// Invented hosts of every kind, as the worker describes them (src/model.ts): what the panel is
// developed, tested and measured with. Nothing here is a real machine.
import { dayOf } from '../../src/days.ts'
import { DEFAULT_HEALTH, DEFAULT_MEMORY_RULES, thresholdsOf } from '../../src/limits.ts'
import { restBy } from '../../src/wsl-rest.ts'
import type { About, Adapter, BatteryWear, BeaconState, DayTotals, GpuMemory, GpusUse, HealthLevel, HistoryColumns, MachineView, MacMemory, MemoryKind, MacSystem, Minutes, OtherGpu, ProcessAvailability, ProcessList, SshProblem, SshState, WinMemory, WslProblem, WslSetup, WslState } from '../../src/model.ts'

const GIB = 2 ** 30
const MIN = 60_000
const HOUR = 60 * MIN
export const THRESHOLDS = thresholdsOf({ health: DEFAULT_HEALTH, memoryRules: DEFAULT_MEMORY_RULES })

/** Numbers that look random and are the same every time. */
export const seedOf = (id: string): number => [...id].reduce((sum, letter) => sum * 31 + letter.charCodeAt(0), 7)
export function dice(seed: number): () => number {
  let state = seed
  return () => (state = (state * 1_664_525 + 1_013_904_223) >>> 0) / 2 ** 32
}
const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))

/** How a reading goes over the half hour: [minute, value] corners, and how much it shakes. Between two of
 *  zero it does nothing. */
type Course = { at: readonly (readonly [number, number])[]; noise?: number; spikes?: number; min?: number; max?: number }
const flat = (value: number, noise = value * 0.1, spikes = 0, max = 100): Course => ({ at: [[0, value], [30, value]], noise, spikes, max })

function column({ at, noise = 2, spikes = 0, min = 0, max = 100 }: Course, times: readonly number[], end: number, seed: number): number[] {
  const roll = dice(seed)
  let drift = 0
  return times.map((t) => {
    const minute = 30 - (end - t) / MIN
    const k = Math.max(0, Math.min(at.length - 2, at.findIndex(([m], i) => i > 0 && m >= minute) - 1))
    const [from, to] = [at[k]!, at[k + 1]!]
    const part = to[0] === from[0] ? 0 : within((minute - from[0]) / (to[0] - from[0]), 0, 1)
    drift = drift * 0.7 + (roll() - 0.5) * noise
    const spike = spikes && roll() < 0.04 ? spikes * (0.4 + roll() * 0.6) : 0
    return from[1] === 0 && to[1] === 0 ? 0 : within(from[1] + (to[1] - from[1]) * part + drift + spike, min, max)
  })
}

/** Another GPU of the same computer. */
type OtherKind = { load: Course; name?: string; vram?: [used: number, total: number, shared?: true]; celsius?: number; watts?: number; asleep?: true }

export type Kind = {
  id: string
  name: string
  local?: boolean
  platform: 'darwin' | 'linux' | 'win32' | null
  hostname?: string
  cpuModel?: string
  cores: number
  tier?: 'full' | 'basic'
  /** GB in all, and what is used of it, in %. */
  memory: [total: number, used: Course]
  memoryKind?: 'used' | 'pressure'
  cpu: Course
  /** How much of that is the system's own, in % of it; a little that goes up and down when not given. */
  system?: Course
  /** `slept`, from which minute to which it was asleep: nothing asks for its watts then. */
  gpu?: { load: Course; name?: string; vram?: [used: number, total: number, shared?: true]; /** How much of its memory was in use, in %, up to now. */ filled?: Course['at']; asleep?: true; slept?: [from: number, to: number]; others?: OtherKind[] }
  net?: [down: Course, up: Course]
  /** GB used and in all. */
  disk?: [used: number, total: number]
  temp?: [cpu: number | null, gpu: number | null]
  watts?: [cpu: number | null, gpu: number | null]
  /** How fast its processor goes now, which only Windows says, and the speed it is sold with, in MHz. */
  speed?: [now: number | null, base: number | null]
  battery?: [percent: number, state: 'charging' | 'discharging' | 'charged' | 'not-charging', minutes: number | null]
  /** How it got there; steady, or straight to it, when not given. */
  charge?: Course
  /** The watts that go into it, or out of it below zero, ending with those of now; one with an earlier version
   *  says none. */
  flow?: Course['at']
  wear?: BatteryWear
  /** Its charger gives less than it uses. */
  weak?: true
  uptime?: number
  /** How long it takes to answer, ms. */
  latency?: number
  /** An Apple chip's performance and efficiency cores. */
  split?: [performance: number, efficiency: number]
  /** The other disks: name, GB used and in all. */
  disks?: [name: string, used: number, total: number][]
  /** GB of swap used and in all. */
  swap?: [number, number]
  /** What it says of its processes; everything when not given. */
  processes?: ProcessAvailability['reason'] | 'top'
  /** What Orca says of its plugin, of one with only what Orca tells; that it is not there when not given. */
  plugin?: BeaconState['remotePlugin']
  /** It has an earlier version of the plugin, which does not say how much of its processor is the
   *  system's, nor what it is. */
  earlier?: true
  about?: About
  /** It is a WSL, by its kernel. */
  wsl?: true
  /** Its local addresses, which only this computer and a host over SSH tell of. */
  adapters?: [name: string, ...addresses: string[]][]
}

/** Modules of `gb` each in these places. */
const modules = (gb: number, at: number[], more: Omit<MemoryKind, 'at' | 'bytes'>): MemoryKind => ({ at, bytes: gb * GIB, ...more })
/** The local addresses of each host there is, by its id: they are not in what is known of it. */
const ADAPTERS = new Map<string, Adapter[]>()
/** Those of a host, as the worker says them. */
export const adaptersOf = ({ id, kind, ssh }: Pick<MachineView, 'id' | 'kind' | 'ssh'>): Adapter[] => (kind === 'local' || ssh ? (ADAPTERS.get(id) ?? []) : [])

/** What the other GPUs of each host did in the half hour, by its id. It is not in what is known of it either. */
const GPUS = new Map<string, GpusUse>()
export const gpusOf = (id: string): GpusUse | null => GPUS.get(id) ?? null

/** The processes of a system: name, % of one core, MB, and who runs it. */
type Running = [name: string, cpu: number, memory: number, user: string | null]
const RUNNING: Record<'darwin' | 'linux' | 'win32', Running[]> = {
  darwin: [['Google Chrome', 48, 1_434, 'ana'], ['Google Chrome', 21, 988, 'ana'], ['node', 86, 2_150, 'ana'], ['WindowServer', 33, 1_126, '_windowserver'], ['Xcode', 26, 3_277, 'ana'], ['swift-frontend', 18, 812, 'ana'], ['Finder', 1, 212, 'ana'], ['mds_stores', 3, 264, 'root'], ['kernel_task', 5, 942, 'root'], ['launchd', 0.3, 22, 'root'], ['Mail', 0.6, 388, 'ana'], ['Music', 4, 301, 'ana']],
  linux: [['python3.12', 486, 44_100, 'ml'], ['python3.12', 58, 2_140, 'ml'], ['node', 31, 1_220, 'dev'], ['postgres', 12, 940, 'postgres'], ['dockerd', 3, 188, 'root'], ['gnome-shell', 7, 410, 'dev'], ['nginx', 0.4, 18, 'www-data'], ['systemd', 0.04, 14, 'root'], ['sshd', 0, 9, 'root'], ['bash', 0, 6, 'dev'], ['redis-server', 1.4, 268, 'redis']],
  win32: [['MsMpEng', 131, 412, null], ['chrome', 62, 3_380, null], ['chrome', 24, 1_120, null], ['node', 48, 1_890, null], ['explorer', 9, 240, null], ['Teams', 22, 1_460, null], ['vmmemWSL', 14, 2_930, null], ['Code', 18, 1_080, null], ['svchost', 2, 96, null], ['System', 4, 12, null], ['Orca', 8, 230, null], ['claude', 7, 220, null], ['OneDrive', 1, 88, null], ['tailscaled', 0.5, 41, null], ['StartMenuExperienceHost', 0, 62, null]]
}

/** The answer to `fleet.processes`, with quiet ones enough to fill a list. */
export function processesFor(machine: MachineView, now: number): ProcessList {
  const { state, reason } = machine.processes ?? { state: 'waiting', reason: null }
  const none = { machineId: machine.id, scope: 'top' as const, takenAt: null, ageMs: null, cpuWindowMs: null, memAgeMs: null, energyWindowMs: null, total: null, columns: { pid: [], ppid: [], name: [], user: [], cpu: [], mem: [], energy: [], start: [] } }
  if (state === 'unavailable') return { ...none, state, reason }
  const platform = (machine.host.platform ?? 'linux') as keyof typeof RUNNING
  const roll = dice(Math.floor(now / 1_000) + machine.id.length)
  const fits = Math.min(1, (machine.memory?.used ?? 0) / (RUNNING[platform].reduce((sum, [, , size]) => sum + size, 0) * 2 ** 20 * 1.3))
  // Together they are nearly all that the processor does.
  const busy = ((machine.cpu.percent ?? 0) * (machine.host.cores ?? 1) * 0.94) / RUNNING[platform].reduce((sum, [, cpu]) => sum + cpu, 0)
  const quiet = Array.from({ length: state === 'top' ? 28 : 240 }, (_, i): Running => [`${platform === 'win32' ? 'svchost' : 'worker'}${platform === 'win32' ? '' : `-${i % 40}`}`, i % 9 ? 0 : roll() * 0.4, 2 + ((i * 7_919) % 23), platform === 'win32' ? null : 'root'])
  const rows = [...RUNNING[platform].map(([name, cpu, size, user]): Running => [name, cpu * busy * (0.9 + roll() * 0.2), size * fits, user]), ...quiet]
  const mac = platform === 'darwin'
  // The first time there is nothing to compare with for the processor, nor any memory of one that has just started.
  const first = machine.history.t.length < 2
  return {
    machineId: machine.id, state: 'ok', reason: null, scope: state === 'top' ? 'top' : 'full', takenAt: now, ageMs: 0, cpuWindowMs: 2_000, memAgeMs: 0, energyWindowMs: mac ? 5_000 : null, total: state === 'top' ? 412 : rows.length, ...(platform === 'linux' ? { own: true as const } : {}),
    columns: {
      pid: rows.map((_, i) => 400 + i * 37), ppid: rows.map((_, i) => (i ? 400 : null)), name: rows.map(([name]) => name), user: rows.map(([, , , user]) => user), cpu: rows.map(([, cpu]) => (first ? null : Math.round(cpu * 10) / 10)), mem: rows.map(([, , size], i) => (first && i === 0 ? null : size * 2 ** 20)),
      energy: rows.map(([, cpu]) => (mac ? cpu * 0.6 : null)), start: rows.map((_, i) => Math.floor(now / 1_000) - 3_600 * (i + 1))
    }
  }
}

const level = (value: number, limits: { busy: number; strained: number; critical: number }): HealthLevel =>
  value >= limits.critical ? 'critical' : value >= limits.strained ? 'strained' : value >= limits.busy ? 'busy' : 'ok'
const RANKS: HealthLevel[] = ['ok', 'busy', 'strained', 'critical']

export function healthOf(cpu: number | null, memory: number | null, estimated: boolean): MachineView['health'] {
  const a = cpu === null || estimated ? null : level(cpu, THRESHOLDS.cpu)
  const b = memory === null ? null : level(memory, THRESHOLDS.memory)
  const worst = RANKS[Math.max(RANKS.indexOf(a ?? 'ok'), RANKS.indexOf(b ?? 'ok'))]!
  return { level: worst, reasons: [], cpu: a, memory: b }
}

const memoryOf = ([used, total, shared]: [used: number, total: number, shared?: true]): GpuMemory => ({ used: used * GIB, total: total * GIB, ...(shared && { shared }) })

/** A host with half an hour of readings, one every `every` ms, the last one at `now`. */
export function host(kind: Kind, now: number, every = 5_000): MachineView {
  const seed = seedOf(kind.id)
  const t: number[] = []
  for (let at = now - 30 * MIN + every; at <= now; at += every) t.push(at)
  const basic = kind.tier === 'basic'
  const mac = kind.memoryKind === 'used'
  const cpu = column(kind.cpu, t, now, seed)
  const used = column(kind.memory[1], t, now, seed + 1)
  // A Mac's memory in use is nearly all of it; its pressure is what is short or not.
  const history: HistoryColumns = { t, cpu, mem: mac ? used.map((value) => value * 0.55) : used }
  if (mac) history.ram = used
  if (basic) history.ce = t.map(() => 1)
  else if (!kind.earlier) history.cs = column(kind.system ?? flat(12 + (seed % 18), 5), t, now, seed + 10).map((share, i) => (cpu[i]! * share) / 100)
  const gpu = kind.gpu && column(kind.gpu.load, t, now, seed + 2)
  if (gpu) history.gpu = gpu
  const vram = kind.gpu?.vram
  if (vram) history.vram = column(kind.gpu!.filled ? { at: kind.gpu!.filled, noise: 0 } : flat((vram[0] / vram[1]) * 100, 0), t, now, seed)
  if (kind.net) {
    history.rx = column(kind.net[0], t, now, seed + 3)
    history.tx = column(kind.net[1], t, now, seed + 4)
  }
  if (kind.disk) {
    history.dr = column({ at: [[0, 1.1e6], [30, 1.3e6]], noise: 9e5, spikes: 2.2e7, max: 1e9 }, t, now, seed + 5)
    history.dw = column({ at: [[0, 5e5], [30, 6e5]], noise: 4e5, spikes: 1.4e7, max: 1e9 }, t, now, seed + 6)
  }
  if (kind.watts?.[0]) history.cw = cpu.map((value) => kind.watts![0]! * (0.5 + value / 100))
  const [dozes, wakes] = kind.gpu?.slept ?? [0, 0]
  const isAsleep = (at: number): boolean => 30 - (now - at) / MIN > dozes && 30 - (now - at) / MIN < wakes
  /** A chip is as hot as it is busy, a while later, and ends as it is now. */
  const heat = (celsius: number, load: readonly number[]): number[] => {
    let warm = load[0]!
    const course = load.map((value) => (warm += (value - warm) * Math.min(1, every / 40_000)))
    return course.map((value) => Math.round(celsius + (value - course.at(-1)!) * 0.35))
  }
  if (typeof kind.temp?.[0] === 'number') history.ct = heat(kind.temp[0], cpu)
  if (gpu && (typeof kind.temp?.[1] === 'number' || kind.gpu?.asleep)) history.gt = heat(kind.temp![1] ?? 41, gpu).map((value, i) => (isAsleep(t[i]!) || (kind.gpu!.asleep && gpu[i] === 0) ? null : value)) as number[]
  if (kind.watts?.[1] && gpu) history.gw = gpu.map((value, i) => (isAsleep(t[i]!) ? null : 11 + kind.watts![1]! * (value / 100)))
  if (kind.battery) {
    const [level, state] = kind.battery
    const before = level + ({ discharging: 12, charging: -12 }[state as string] ?? 0)
    // It is read in whole points.
    history.bat = column(kind.charge ?? { at: [[0, before], [30, level]], noise: 0 }, t, now, seed + 7).map(Math.round)
    if (kind.flow) history.bw = column({ at: kind.flow, min: -500, max: 500 }, t, now, seed + 8)
  }

  const last = (values: readonly (number | null)[] | undefined): number | null => values?.at(-1) ?? null
  const ofFirst = last(history.gw)
  const others = (kind.gpu?.others ?? []).map((other, i) => ({ ...other, id: i + 1, use: column(other.load, t, now, seed + 20 + i) }))
  // What they all draw: of each of the others, more the more it does.
  const drawing = others.filter(({ watts }) => watts)
  if (drawing.length) history.gw = t.map((_, i) => drawing.reduce((sum, { watts, use }) => sum + watts! * ((8 + use[i]!) / (8 + use.at(-1)!)), history.gw?.[i] ?? 0))
  /** How full its memory has been: that of some was taken a while ago, and ends as it is now. */
  const filling = ({ id, vram }: (typeof others)[number]): number[] | undefined => {
    if (!vram) return undefined
    const full = (vram[0] / vram[1]) * 100
    const course = column(id % 2 && full > 5 ? { at: [[0, full * 0.2], [9, full * 0.25], [12, full], [30, full]], noise: 0.6 } : flat(full, 0.4), t, now, seed + 40 + id)
    return [...course.slice(0, -1), full]
  }
  if (others.length) GPUS.set(kind.id, { t: [...t], gpus: others.map((other) => ({ id: other.id, gpu: other.use, vram: filling(other) })) })

  // Each core has its own share of the load, always the same.
  const roll = dice(seed + 9)
  const skew = Array.from({ length: kind.cores }, () => 0.3 + roll() * 1.4)
  const total = kind.memory[0] * GIB
  const percent = used.at(-1)!
  const pressure = mac ? percent * 0.55 : percent
  const system: MacSystem = {
    net: kind.net ? { iface: kind.adapters?.[0]?.[0] ?? { darwin: 'en0', win32: 'Ethernet', linux: 'eth0' }[kind.platform ?? 'linux'], rxBytesPerSec: last(history.rx), txBytesPerSec: last(history.tx) } : null,
    disk: kind.disk ? { totalBytes: kind.disk[1] * 1e9, usedBytes: kind.disk[0] * 1e9, readBytesPerSec: last(history.dr), writeBytesPerSec: last(history.dw), volumes: [{ name: { darwin: 'Macintosh HD', win32: 'Windows (C:)', linux: '/' }[kind.platform ?? 'linux'], totalBytes: kind.disk[1] * 1e9, usedBytes: kind.disk[0] * 1e9, main: true }, ...(kind.disks ?? []).map(([name, used, size]) => ({ name, usedBytes: used * 1e9, totalBytes: size * 1e9 }))] } : null,
    gpu: gpu
      ? {
          percent: last(gpu)!,
          ...(kind.gpu!.name ? { name: kind.gpu!.name } : {}),
          ...(vram ? { vram: memoryOf(vram) } : {})
        }
      : null,
    ...(others.length && { gpus: others.map(({ id, use, name, vram, celsius, watts, asleep }): OtherGpu => ({ id, percent: use.at(-1)!, ...(name && { name }), ...(vram && { vram: memoryOf(vram) }), ...(celsius && { celsius }), ...(watts && { watts }), ...(asleep && { asleep }) })) }),
    battery: kind.battery
      ? { present: true, percent: kind.battery[0], state: kind.battery[1], source: kind.battery[1] === 'discharging' && !kind.weak ? 'battery' : 'ac', minutesRemaining: kind.battery[2], ...(history.bw && { watts: last(history.bw)! }), ...(kind.wear && { wear: kind.wear }) }
      : { present: false, percent: null, state: null, source: 'ac', minutesRemaining: null },
    temp: kind.temp ? { cpuC: kind.temp[0], gpuC: kind.temp[1], ...(kind.gpu?.asleep ? { gpuOff: true } : {}) } : null,
    power: kind.watts ? { cpuW: last(history.cw), gpuW: ofFirst, ...(drawing.length && { gpusW: last(history.gw) }) } : null,
    ...(kind.speed && !kind.earlier && { speed: { mhz: kind.speed[0], baseMhz: kind.speed[1] } }),
    ...(kind.swap ? { swap: { used: kind.swap[0] * GIB, total: kind.swap[1] * GIB } } : {}),
    ...(kind.platform === 'win32' ? { winMemory: { available: (1 - percent / 100) * total, committed: total * 0.9, commitLimit: total * 1.4, cached: total * 0.18, pagedPool: 0.9 * GIB, nonPagedPool: 0.7 * GIB } satisfies WinMemory } : {})
  }
  const used0 = (percent / 100) * total
  const macMemory: MacMemory | null = mac
    ? { total, used: used0, app: used0 * 0.62, wired: used0 * 0.2, compressed: used0 * 0.18, cached: (total - used0) * 0.8, files: (total - used0) * 0.7, swapUsed: 1.4 * GIB, swapTotal: 3 * GIB, pressure: 'normal', availablePercent: 100 - pressure, pageSize: 16_384, swapInsPerSec: 0, swapOutsPerSec: 0, sustainedSwapOutsPerSec: null }
    : null
  const processes: ProcessAvailability = { state: 'full', reason: null, takenAt: now }
  ADAPTERS.set(kind.id, (kind.adapters ?? []).map(([name, ...addresses]) => ({ name, addresses })))
  if (basic) Object.assign(processes, { state: 'unavailable', reason: ({ running: 'publishing-off', unknown: 'not-read-yet' } as Record<string, string>)[kind.plugin ?? ''] ?? 'basic', takenAt: null })
  else if (kind.processes === 'top') processes.state = 'top'
  else if (kind.processes) Object.assign(processes, { state: 'unavailable', reason: kind.processes, takenAt: null })
  return {
    id: kind.id,
    name: kind.name,
    kind: kind.local ? 'local' : 'remote',
    tier: kind.tier ?? 'full',
    status: 'online',
    online: true,
    lastSeenAt: now,
    latencyMs: kind.local ? null : (kind.latency ?? 38),
    error: null,
    host: { hostname: kind.hostname ?? kind.id, platform: kind.platform, arch: kind.split ? 'arm64' : 'x64', cpuModel: kind.cpuModel ?? null, cores: kind.cores, uptimeSec: basic ? null : (kind.uptime ?? 4 * 86_400), ...(kind.wsl && { wsl: true as const }), ...(kind.about && !basic && !kind.earlier && { about: kind.about }) },
    cpu: { percent: last(cpu), ...(history.cs && { system: last(history.cs)! }), source: basic ? 'load' : kind.local ? 'sampler' : 'beacon', perCore: basic ? null : skew.map((share) => within(last(cpu)! * share, 0, 100)), groups: kind.split ? [{ kind: 'performance', start: kind.split[1], count: kind.split[0] }, { kind: 'efficiency', start: 0, count: kind.split[1] }] : null },
    memory: {
      total, used: (percent / 100) * total, available: (1 - percent / 100) * total, percent, source: basic ? 'orca' : 'beacon', reliable: true,
      ...(kind.memoryKind ? { kind: kind.memoryKind, pressurePercent: pressure, ...(macMemory ? { mac: macMemory } : {}) } : {})
    },
    // Windows has none.
    load: kind.platform === null || kind.platform === 'win32' ? null : { one: 2.04, five: 2.52, fifteen: 3.91 },
    health: healthOf(last(cpu), pressure, basic),
    beacon: { state: basic ? 'absent' : 'fresh', ageMs: 1_000, seq: 1, pluginKey: null, remotePlugin: basic ? (kind.plugin ?? 'absent') : 'running' },
    ...(basic && { basicSince: now - 30 * MIN }),
    system: basic ? null : system,
    processes,
    updatedAt: now,
    history
  }
}

/** For how many days each host has been counting what it moves, some GB in a usual one of them, and what those
 *  days were like. Any other says nothing of it. */
const COUNTS: Readonly<Record<string, { days: number; usual: number; like?: 'work' | 'uneven' }>> = {
  // It stays at the office: nobody counted at weekends.
  'DESK-4': { days: 40, usual: 5.4, like: 'work' },
  'desk-wsl': { days: 1, usual: 0.3 },
  'render-box': { days: 40, usual: 46, like: 'uneven' },
  'Anas-MacBook': { days: 40, usual: 3.1 },
  'editing-imac': { days: 12, usual: 88 },
  'mac-studio': { days: 2, usual: 61 },
  'tower-nvidia': { days: 24, usual: 9, like: 'uneven' },
  'epyc-node-1': { days: 40, usual: 5_600 },
  'field-laptop': { days: 5, usual: 1.2 }
}
/** What it is told each day of one. Today has what the graphs say of the hours they go back, and before those as
 *  much as in any other. */
export function trafficFor({ name, id }: Pick<MachineView, 'name' | 'id'>, now: number, minutes: Minutes | null): DayTotals | null {
  const counts = COUNTS[name]
  if (!counts) return null
  const today = dayOf(now)
  const roll = dice(seedOf(id) + today)
  const gone = (now - new Date(now).getTimezoneOffset() * MIN) % (24 * HOUR)
  const read = (minutes?.t ?? []).flatMap((at, i) => (at > now - gone ? [i] : []))
  const before = (read.length ? minutes!.t[read[0]!]! - (now - gone) : gone) / (24 * HOUR)
  const moved = (figure: 'rx' | 'tx'): number => read.reduce((sum, i) => sum + (minutes!.mean[figure]?.[i] ?? 0) * 60, 0)
  const days = Array.from({ length: Math.min(30, counts.days) }, (_, back): DayTotals['days'][number] | null => {
    const day = today - back
    const [rolled, share] = [0.35 + roll() * 1.3, 0.04 + roll() * 0.3]
    let gb = counts.usual * rolled
    if (!back) return [day, Math.round(gb * before * 1e9 + moved('rx')), Math.round(gb * share * before * 1e9 + moved('tx'))]
    if (counts.like === 'work' && [2, 3].includes(day % 7)) return null
    // A copy of everything, a day with hardly any and one with none.
    if (counts.like === 'uneven') gb = { 9: counts.usual * 31, 13: 0.000_4, 14: 0, 20: counts.usual * 6 }[back] ?? gb
    return [day, Math.round(gb * 1e9), Math.round(gb * share * 1e9)]
  }).filter((day) => day !== null).reverse()
  return { today, since: today - counts.days + 1, days }
}

/** Why a host cannot be read over SSH: every reason there is. */
export const PROBLEMS = ['key-unknown', 'key-changed', 'denied', 'no-answer', 'key-denied', 'refused', 'no-alias', 'no-ssh', 'bad-config', 'bad-key', 'waiting', 'unclear', 'not-supported', 'broken'] as const satisfies readonly SshProblem[]

/** The names in an invented SSH configuration. */
export const ALIASES = ['bastion', 'ci-07', 'db02', 'gitea', 'nas', 'pi', 'render', 'staging-eu']

const M = 1e6
const K = 1e3
const quiet: [Course, Course] = [flat(24 * K, 2e4, 9e5, 1e9), flat(14 * K, 1e4, 2e5, 1e9)]
const busyNet: [Course, Course] = [flat(42 * M, 1.6e7, 0, 1e9), flat(1.1 * M, 5e5, 0, 1e9)]
/** Somebody works with large files. */
const workNet: [Course, Course] = [flat(0.9 * M, 4e5, 2.4e7, 1e9), flat(0.2 * M, 1e5, 4e6, 1e9)]

export const KINDS = {
  macbook: { id: 'local', name: 'Anas-MacBook', local: true, platform: 'darwin', cpuModel: 'Apple M4 Pro', cores: 14, split: [10, 4], memory: [24, flat(81, 0.6)], memoryKind: 'used', cpu: flat(17, 9, 24), gpu: { load: flat(12, 6, 18) }, net: quiet, disk: [612, 994], temp: [58, 47], battery: [82, 'charging', 38], flow: [[0, 19], [30, 17]], wear: { capacity: { now: 5_906, new: 6_249, unit: 'mAh' }, cycles: [87] }, about: { system: 'macOS 27.2', model: 'MacBook Pro (14-inch, 2024)', memory: { slots: 0, kinds: [modules(24, [0], { type: 'LPDDR5', maker: 'Example', fixed: true })] } }, adapters: [['en0', '192.0.2.61']] },
  macIntel: { id: 'mac-intel', name: 'editing-imac', platform: 'darwin', cpuModel: 'Intel(R) Core(TM) i7-10700K CPU @ 3.80GHz', cores: 16, memory: [64, { at: [[0, 52], [30, 63]], noise: 0.5 }], memoryKind: 'used', cpu: { at: [[0, 22], [16, 24], [17, 63], [30, 58]], noise: 9, spikes: 12 }, gpu: { load: flat(41, 14, 20), name: 'AMD Radeon Pro 5700 XT', vram: [6.2, 15.98] }, net: workNet, disk: [1_420, 2_000], temp: [71, 66], watts: [62, 48], about: { system: 'macOS 15.7', model: 'iMac 20,1', memory: { slots: 4, kinds: [modules(32, [1, 3], { type: 'DDR4', speed: 2_667, maker: 'Example', part: 'AB32G26S19' })] } } },
  windows: { id: 'local', name: 'DESK-4', local: true, platform: 'win32', hostname: 'DESK-4', cpuModel: '12th Gen Intel(R) Core(TM) i7-1260P', cores: 16, memory: [31.7, { at: [[0, 68], [30, 73]], noise: 0.5 }], cpu: { at: [[0, 34], [25, 52], [26, 93], [30, 91]], noise: 6, spikes: 6, max: 99 }, gpu: { load: flat(4, 4, 14), name: 'Intel(R) Iris(R) Xe Graphics', vram: [1.1, 15.9, true] }, net: quiet, disk: [518, 1_015], disks: [['Data (D:)', 1_850, 1_999]], temp: [76, null], watts: [21, null], speed: [3_870, 2_100], battery: [17, 'discharging', 15], charge: { at: [[0, 24], [8, 18], [16, 33], [30, 17]], noise: 0 }, flow: [[0, -24], [8, -25], [8.1, 62], [16, 57], [16.1, -34], [30, -36]], wear: { capacity: { now: 52.4, new: 57, unit: 'Wh' } }, about: { system: 'Windows 11 Pro 24H2', model: 'Example Book 14 Gen 3', memory: { slots: 2, kinds: [modules(16, [0, 1], { type: 'DDR4', speed: 3_200, maker: 'Example', part: 'AB16G32S22' })] } }, adapters: [['Wi-Fi', '192.0.2.24'], ['WSL', '192.0.2.193']] },
  wsl: { id: 'wsl', name: 'desk-wsl', platform: 'linux', hostname: 'desk-4', cpuModel: '12th Gen Intel(R) Core(TM) i7-1260P', cores: 16, memory: [15.5, flat(11, 0.4)], cpu: flat(3, 3, 12), net: [flat(3 * K, 2e3, 4e4, 1e9), flat(1.2 * K, 800, 9e3, 1e9)], latency: 2, disk: [108, 1_081], temp: [76, null], watts: [21, null], speed: [3_870, 2_100], wsl: true, about: { system: 'Ubuntu 24.04.3 LTS', windows: { model: 'Example Book 14 Gen 3', memory: { slots: 2, kinds: [modules(16, [0, 1], { type: 'DDR4', speed: 3_200, maker: 'Example', part: 'AB16G32S22' })] } } } },
  /** Its Windows is in no list: what is known of that is what it says. */
  wslAlone: { id: 'wsl-alone', name: 'build-wsl', platform: 'linux', hostname: 'tower-7', cpuModel: 'AMD Ryzen 9 7950X 16-Core Processor', cores: 32, memory: [31.2, flat(38, 0.4)], cpu: flat(9, 5, 20), net: quiet, disk: [231, 1_081], temp: [64, null], watts: [58, null], speed: [5_140, 4_500], wsl: true, about: { system: 'Debian GNU/Linux 13 (trixie)', windows: { model: 'Example X670 CREATOR WIFI', board: true, memory: { slots: 4, kinds: [modules(32, [1, 3], { type: 'DDR5', speed: 4_800, top: 6_000, maker: 'Example', part: 'AB32G60C36' })] } } }, adapters: [['eth0', '192.0.2.77']] },
  linuxAmd: { id: 'linux-amd', name: 'render-box', platform: 'linux', cpuModel: 'AMD Ryzen 9 7950X 16-Core Processor', cores: 32, memory: [62.7, { at: [[0, 34], [9, 36], [13, 72], [24, 87], [30, 90]], noise: 0.6 }], cpu: { at: [[0, 6], [9, 6], [10, 44], [30, 40]], noise: 9, spikes: 16 }, gpu: { load: { at: [[0, 1], [9, 1], [9.6, 97], [30, 98]], noise: 3 }, name: 'NVIDIA GeForce RTX 4090', vram: [21.4, 24], filled: [[0, 3], [9, 3], [9.6, 71], [12, 21.4 / 0.24], [30, 21.4 / 0.24]] }, net: [{ at: [[0, 2e5], [9.4, 2e5], [10, 41 * M], [30, 43 * M]], noise: 1.4e7, max: 1e9 }, { at: [[0, 3e4], [9.4, 3e4], [10, 1.1 * M], [30, 1.1 * M]], noise: 4e5, max: 1e9 }], disk: [1_310, 1_900], temp: [78, 71], watts: [null, 318], speed: [null, 4_500], swap: [1.8, 12], about: { system: 'Fedora Linux 43 (Workstation Edition)', model: 'Example X670 CREATOR WIFI', board: true, memory: { slots: 4, kinds: [modules(32, [1, 3], { type: 'DDR5', speed: 4_800, top: 6_000, maker: 'Example', part: 'AB32G60C36' })] } }, adapters: [['enp6s0', '192.0.2.7'], ['docker0', '192.0.2.129']] },
  server: { id: 'server', name: 'db-02', platform: 'linux', cpuModel: 'Intel(R) Xeon(R) Gold 6330 CPU @ 2.00GHz', cores: 56, memory: [251, flat(64, 0.3)], cpu: flat(31, 8, 14), net: busyNet, disk: [6_100, 7_600], uptime: 212 * 86_400, earlier: true },
  small: { id: 'small', name: 'pi-garage', platform: 'linux', cpuModel: 'Cortex-A76', cores: 4, memory: [1.9, flat(38, 1)], cpu: flat(5, 3, 9), net: quiet, disk: [14, 62], temp: [51, null], about: { system: 'Debian GNU/Linux 13 (trixie)', model: 'Raspberry Pi 5 Model B Rev 1.0' }, adapters: [['eth0', '192.0.2.31']] },
  /** Many of everything. */
  many: { id: 'many', name: 'epyc-node-1', platform: 'linux', cpuModel: 'AMD EPYC 9554 64-Core Processor', cores: 128, memory: [1_007, flat(57, 0.3)], cpu: { at: [[0, 41], [30, 58]], noise: 7 }, gpu: { load: flat(88, 6), name: 'NVIDIA H200', vram: [118, 141] }, net: busyNet, disk: [388, 960], disks: [['/data', 24_300, 30_720], ['/scratch', 7_100, 7_680], ['/home', 610, 3_840], ['/mnt/a-backup-with-a-long-name', 11_000, 16_000]], temp: [69, 63], watts: [null, 611], swap: [0, 8], about: { system: 'Red Hat Enterprise Linux 10.1 (Coughlan)', model: 'Example Rack Server R7625 with a name that goes on and on for longer than any card is wide', memory: { slots: 24, kinds: [modules(64, Array.from({ length: 16 }, (_, i) => i), { type: 'DDR5', speed: 4_800, maker: 'Example', part: 'AB64G48R40-LONG-PART-NUMBER-32X' })] } }, adapters: [['bond0', '192.0.2.90', '192.0.2.91'], ['a-bridge-with-15', '192.0.2.161']] },
  laptop: { id: 'laptop', name: 'field-laptop', platform: 'linux', cpuModel: 'AMD Ryzen 7 PRO 7840U w/ Radeon 780M Graphics', cores: 16, memory: [30.6, { at: [[0, 41], [22, 43], [30, 71]], noise: 0.3 }], cpu: flat(14, 6, 16), gpu: { load: { at: [[0, 38], [11, 52], [11.5, 0], [30, 0]], noise: 0 }, name: 'NVIDIA GeForce RTX 4060 Laptop GPU', asleep: true }, net: quiet, disk: [210, 512], temp: [54, null], speed: [null, 3_300], battery: [96, 'charged', null], about: { system: 'Arch Linux', model: 'Example Laptop 13', memory: { slots: 1, kinds: [modules(8, [0], { type: 'DDR5', speed: 5_600, maker: 'Example', part: 'AB8G56S46' }), modules(8, [0, 1, 2], { type: 'LPDDR5', speed: 6_400, maker: 'Other', fixed: true })] } }, adapters: [['wlan0', '192.0.2.52']] },
  blocked: { id: 'blocked', name: 'kiosk-3', platform: 'win32', cpuModel: 'Intel(R) Celeron(R) J4125 CPU @ 2.00GHz', cores: 4, memory: [7.8, flat(63, 0.5)], cpu: flat(22, 9), net: quiet, disk: [71, 119], processes: 'no-reader', about: { system: 'Windows 10 IoT Enterprise LTSC 21H2', memory: { slots: null, kinds: [modules(8, [0], { type: 'DDR4', top: 2_400 })] } } },
  top: { id: 'top', name: 'mac-studio', platform: 'darwin', cpuModel: 'Apple M2 Ultra', cores: 24, split: [16, 8], memory: [128, flat(58, 0.4)], memoryKind: 'used', cpu: flat(34, 9), gpu: { load: flat(61, 12) }, net: workNet, disk: [1_420, 2_000], disks: [['Media', 3_100, 4_000]], temp: [71, null], processes: 'top', about: { system: 'macOS 26.4.1', model: 'Mac Studio (2023)', memory: { slots: 0, kinds: [modules(128, [0], { type: 'LPDDR5', fixed: true })] } } },
  basic: { id: 'basic', name: 'ci-runner-07', platform: 'linux', cores: 8, tier: 'basic', memory: [15.6, flat(47, 1)], cpu: flat(26, 12) },
  /** What Orca tells of one with Windows: not its system, nor anything of its processor (`silent`). A name like that is
   *  not for a terminal, so its command has its id. */
  basicWindows: { id: '3f6c2b1e-93b4-4f0e-8a55-2c6b1f7d9e30', name: 'Lab & "kiosk" 100%', platform: null, cores: 4, tier: 'basic', memory: [7.8, flat(58, 1)], cpu: flat(0, 0) },
  basicMac: { id: 'basic-mac', name: 'mac-mini-build', platform: 'darwin', cores: 10, tier: 'basic', memory: [16, flat(44, 1)], memoryKind: 'pressure', cpu: flat(18, 10) },
  /** An earlier version: it does not say how long its battery takes to charge, nor its watts, and only its
   *  processor says what it draws. */
  charging: { id: 'charging', name: 'travel-laptop', platform: 'win32', cpuModel: 'Intel(R) Core(TM) Ultra 7 155H', cores: 22, memory: [31.5, flat(48, 0.4)], cpu: flat(9, 4, 14), gpu: { load: flat(3, 3, 9), name: 'Intel(R) Arc(TM) Graphics', vram: [0.9, 15.8, true] }, net: quiet, disk: [402, 951], watts: [14, null], speed: [1_860, 1_400], battery: [60, 'charging', null], charge: { at: [[0, 40], [30, 60]], noise: 0 }, about: { system: 'Windows 11 Home 25H2', model: 'Example Slim 7', memory: { slots: 0, kinds: [modules(4, [0, 1, 2, 3, 4, 5, 6, 7], { type: 'LPDDR5', speed: 6_400, maker: 'Example', part: 'AB4G64L', fixed: true })] } }, adapters: [['WLAN', '192.0.2.44']] },
  /** It runs on its battery, which Windows has not worked out yet, and whose level is read a point higher for a moment. */
  unplugged: { id: 'unplugged', name: 'meeting-room', platform: 'win32', cpuModel: '11th Gen Intel(R) Core(TM) i5-1135G7 @ 2.40GHz', cores: 8, memory: [15.7, flat(66, 0.4)], cpu: flat(13, 5, 12), gpu: { load: flat(5, 3, 9), name: 'Intel(R) Iris(R) Xe Graphics', vram: [0.7, 7.9, true] }, net: quiet, disk: [188, 475], watts: [9, null], battery: [71, 'discharging', null], charge: { at: [[0, 80], [12, 76.4], [12.1, 77], [14, 77], [14.1, 76], [30, 71]], noise: 0 } },
  /** Its GPU goes to sleep and wakes up, and it has a little in its swap. Linux does not say what a processor draws:
   *  it is here for what the panel does when only one of two is known. */
  dozing: { id: 'dozing', name: 'thesis-laptop', platform: 'linux', cpuModel: 'AMD Ryzen 9 7940HS w/ Radeon 780M Graphics', cores: 16, memory: [30.6, flat(52, 0.4)], cpu: { at: [[0, 24], [6, 26], [7, 6], [26, 6], [27, 30], [30, 32]], noise: 5, spikes: 9 }, gpu: { load: { at: [[0, 60], [6, 64], [6.1, 0], [26, 0], [26.1, 58], [30, 71]], noise: 0 }, name: 'NVIDIA GeForce RTX 4070 Laptop GPU', vram: [2.1, 8], slept: [6, 26] }, net: quiet, disk: [340, 1_003], temp: [61, 57], watts: [34, 82], swap: [0.012, 2], battery: [64, 'discharging', 95] },
  /** Plugged in some minutes ago. */
  plugged: { id: 'plugged', name: 'desk-laptop', platform: 'linux', cpuModel: '12th Gen Intel(R) Core(TM) i5-1240P', cores: 16, memory: [15.4, flat(46, 0.4)], cpu: flat(8, 4, 14), net: quiet, disk: [188, 512], temp: [47, null], speed: [null, 1_700], battery: [62, 'charging', 31], charge: { at: [[0, 38], [11, 33], [30, 62]], noise: 0 }, flow: [[0, -12], [11, -13], [11.1, 46], [30, 42]], wear: { capacity: { now: 46.2, new: 57, unit: 'Wh' }, cycles: [193] } },
  roaming: { id: 'roaming', name: 'travel-notebook', platform: 'linux', cpuModel: 'AMD Ryzen 7 PRO 7840U w/ Radeon 780M Graphics', cores: 16, memory: [30.6, flat(38, 0.4)], cpu: flat(7, 4, 12), net: quiet, disk: [240, 1_000], temp: [44, null], battery: [47, 'discharging', 130], charge: { at: [[0, 58], [30, 47]], noise: 0 }, flow: [[0, -13.5], [30, -14]], wear: { capacity: { now: 64.5, new: 75, unit: 'Wh' }, cycles: [212] } },
  topped: { id: 'topped', name: 'office-laptop', platform: 'linux', cpuModel: 'Intel(R) Core(TM) Ultra 7 155H', cores: 22, memory: [31.2, flat(51, 0.4)], cpu: flat(6, 3, 12), net: quiet, disk: [402, 951], temp: [43, null], speed: [null, 1_400], battery: [100, 'charged', null], charge: { at: [[0, 78], [9, 92], [16, 100], [30, 100]], noise: 0 }, flow: [[0, 62], [9, 48], [16, 9], [16.1, 0], [30, 0]], wear: { capacity: { now: 58.6, new: 57, unit: 'Wh' }, cycles: [4] } },
  /** Full and plugged in for as long as anybody remembers. */
  docked: { id: 'docked', name: 'docked-laptop', platform: 'win32', cpuModel: 'Intel(R) Core(TM) Ultra 5 125U', cores: 14, memory: [15.6, flat(54, 0.4)], cpu: flat(7, 4, 12), net: quiet, disk: [230, 475], watts: [8, null], battery: [100, 'charged', null], flow: [[0, 0], [30, 0]], wear: { capacity: { now: 52.1, new: 54, unit: 'Wh' } } },
  /** Windows, whose battery says neither how many times it has been charged nor what it held. */
  untold: { id: 'untold', name: 'loan-laptop', platform: 'win32', cpuModel: 'Intel(R) Core(TM) i5-1335U', cores: 12, memory: [15.7, flat(58, 0.4)], cpu: flat(8, 4, 12), net: quiet, disk: [120, 475], watts: [6, null], battery: [47, 'discharging', 130], charge: { at: [[0, 58], [30, 47]], noise: 0 }, flow: [[0, -13], [30, -14]] },
  twoBatteries: { id: 'two', name: 'field-notebook', platform: 'linux', cpuModel: 'Intel(R) Core(TM) i7-8650U CPU @ 1.90GHz', cores: 8, memory: [15.5, flat(44, 0.4)], cpu: flat(9, 4, 14), net: quiet, disk: [96, 512], temp: [49, null], battery: [68, 'discharging', 402], charge: { at: [[0, 73], [30, 68]], noise: 0 }, flow: [[0, -9], [30, -9.4]], wear: { capacity: { now: 92.9, new: 114, unit: 'Wh' }, cycles: [193, 45] } },
  /** On a charger of a phone. */
  weak: { id: 'weak', name: 'hotel-laptop', platform: 'win32', cpuModel: '13th Gen Intel(R) Core(TM) i7-1360P', cores: 16, memory: [31.7, flat(63, 0.4)], cpu: flat(38, 8, 12), net: quiet, disk: [612, 951], watts: [24, null], speed: [2_710, 2_200], battery: [71, 'discharging', 268], charge: { at: [[0, 86], [12, 76], [30, 71]], noise: 0 }, flow: [[0, -26], [12, -27], [12.1, -8], [30, -8]], wear: { capacity: { now: 50.4, new: 57, unit: 'Wh' } }, weak: true },
  /** At its limit for most of the time: first of its programs, and then of Windows too. */
  limit: { id: 'limit', name: 'LAB-2', platform: 'win32', hostname: 'LAB-2', cpuModel: 'Intel(R) Core(TM) i5-9500T CPU @ 2.20GHz', cores: 6, memory: [15.7, flat(71, 0.4)], cpu: { at: [[0, 44], [6, 51], [7, 99], [30, 100]], noise: 2 }, system: { at: [[0, 22], [6, 20], [7, 4], [17, 5], [18, 36], [30, 41]], noise: 2 }, net: quiet, disk: [301, 475], temp: [94, null], watts: [28, null], speed: [1_790, 2_200] },
  gamer: { id: 'gamer', name: 'tower-nvidia', platform: 'win32', cpuModel: 'AMD Ryzen 7 7800X3D 8-Core Processor', cores: 16, memory: [31.8, flat(42, 0.4)], cpu: flat(12, 6, 20), gpu: { load: { at: [[0, 1], [9, 1], [9.6, 84], [30, 88]], noise: 9 }, name: 'NVIDIA GeForce RTX 4070 Ti SUPER', vram: [6.8, 16] }, net: quiet, disk: [1_640, 1_999], temp: [62, 54], watts: [48, 210], speed: [4_830, 4_200], about: { system: 'Windows 11 Pro 25H2', model: 'Example B650 GAMING WIFI', board: true, memory: { slots: 4, kinds: [modules(8, [0, 2], { type: 'DDR5', speed: 4_800, top: 5_600, maker: 'Example', part: 'AB8G56C46' }), modules(8, [1], { type: 'DDR5', speed: 4_800, maker: 'Other', part: 'CD8G48C40' }), modules(8, [3], { type: 'DDR5', speed: 4_800 })] } }, adapters: [['Ethernet', '192.0.2.12']] }
} satisfies Record<string, Kind>

/** It answered until two hours ago. */
function offline(kind: Kind, now: number): MachineView {
  const seen = now - 2 * HOUR - 14 * MIN
  const machine = host(kind, seen)
  return { ...machine, status: 'offline', online: false, lastSeenAt: seen, error: 'ssh: connect to host lab-gpu-3 port 22: Connection timed out', cpu: { ...machine.cpu, percent: null }, memory: null, system: null, health: { level: 'unknown', reasons: ['offline'], cpu: null, memory: null }, updatedAt: now }
}

/** Nothing of it has been read yet: it answers, or is being reached for the first time. Not even what it calls itself is
 *  known, nor its system but of this computer. */
export function unread(machine: MachineView, connecting = false): MachineView {
  const host = { hostname: null, platform: machine.kind === 'local' ? machine.host.platform : null, arch: null, cpuModel: null, cores: null, uptimeSec: null }
  return { ...machine, host, ...(connecting && { status: 'connecting' as const, online: false }), cpu: { percent: null, source: null, perCore: null, groups: null }, memory: null, system: null, health: { level: 'unknown', reasons: ['no data yet'], cpu: null, memory: null }, history: { t: [], cpu: [], mem: [] } }
}

/** How much room its disks have could not be read, and what they read and write could. */
function withoutRoom(machine: MachineView): MachineView {
  const { volumes, ...disk } = machine.system!.disk!
  return { ...machine, system: { ...machine.system!, disk: { ...disk, totalBytes: null, usedBytes: null } } }
}

/** It has only been read for the last `ms`: nothing before that, as after the worker starts. */
export function young(kind: Kind, now: number, ms: number): MachineView {
  const machine = host(kind, now)
  const from = machine.history.t.findIndex((t) => t > now - ms)
  const history = Object.fromEntries(Object.entries(machine.history).map(([key, values]) => [key, values.slice(from)])) as HistoryColumns
  return { ...machine, history }
}

/** The first reading of its processor was only an estimate from its load, and a high one, as when Orca opens. */
function guessed(machine: MachineView): MachineView {
  const { history } = machine
  const first = <T>(values: readonly T[], value: T): T[] => [value, ...values.slice(1)]
  return { ...machine, history: { ...history, cpu: first(history.cpu, 97), ce: history.t.map((_, i) => (i ? null : 1)), ...(history.cs && { cs: first(history.cs, null) }) } }
}

/** Its slower readings stopped a while ago. */
function old(kind: Kind, now: number): MachineView {
  const machine = host(kind, now)
  const ageMs = 7 * MIN
  const { system } = machine
  return { ...machine, system: { ...system!, gpu: system!.gpu && { ...system!.gpu, ageMs }, disk: { ...system!.disk!, spaceAgeMs: ageMs }, temp: { ...system!.temp!, ageMs, gpuOff: true, gpuC: null }, power: null } }
}

/** Its processor says nothing. */
function silent(machine: MachineView): MachineView {
  const { ce: _, ...history } = machine.history
  return { ...machine, cpu: { ...machine.cpu, percent: null }, history: { ...history, cpu: history.t.map(() => null) } }
}

/** Read over SSH, and how that goes. One that is not paired with Orca has nothing else. */
const overSsh = (machine: MachineView, ssh: Partial<SshState> = {}): MachineView => ({ ...machine, ssh: { problem: null, retryAt: null, ...ssh } })

/** What the pictures show (media.ts), with a WSL of the first one, and nothing of it over a limit: a laptop that builds
 *  something on its battery, a Mac that has exported a video and a workstation that has begun to train a model. */
const DESK: Kind[] = [
  { ...KINDS.windows, disks: undefined, uptime: 2 * 86_400 + 7 * 3_600, memory: [31.7, { at: [[0, 54], [12, 56], [16, 63], [30, 61]], noise: 0.5 }], cpu: { at: [[0, 14], [8, 17], [9, 58], [17, 66], [18, 21], [24, 24], [25, 41], [30, 38]], noise: 9, spikes: 12 }, gpu: { load: { at: [[0, 9], [8, 12], [18, 22], [30, 15]], noise: 9, spikes: 22 }, name: 'Intel(R) Iris(R) Xe Graphics', vram: [1.1, 15.9, true] }, net: [flat(90 * K, 5e4, 3e6, 1e9), flat(30 * K, 2e4, 7e5, 1e9)], temp: [61, null], watts: [16, null], battery: [68, 'discharging', 103], charge: { at: [[0, 65], [10, 84], [30, 68]], noise: 0 }, flow: [[0, 61], [10, 56], [10.1, -29], [18, -30], [19, -19], [30, -21]] },
  { ...KINDS.top, uptime: 11 * 86_400 + 4 * 3_600, latency: 6, memory: [128, { at: [[0, 41], [5, 43], [7, 58], [19, 61], [21, 47], [30, 46]], noise: 0.5 }], cpu: { at: [[0, 11], [5, 13], [6, 47], [19, 52], [20, 16], [30, 14]], noise: 8, spikes: 14 }, gpu: { load: { at: [[0, 7], [5, 9], [6, 78], [19, 83], [20, 11], [30, 9]], noise: 9, spikes: 10 } }, temp: [48, 44] },
  { ...KINDS.linuxAmd, uptime: 23 * 86_400 + 5 * 3_600, latency: 12, memory: [62.7, { at: [[0, 31], [9, 32], [11, 58], [16, 69], [30, 72]], noise: 0.6 }] }
]
/** One of several that are the same, each with work of its own. */
const alike = (name: string, vram: number, loads: readonly number[]): OtherKind[] => loads.map((load) => ({ load: load ? flat(load, 5) : flat(0, 0), name, vram: [load ? vram * (0.3 + load / 160) : 0.4, vram], celsius: Math.round(31 + load * 0.42), watts: Math.round(24 + load * 2.6) }))
const several = (kind: Kind, others: OtherKind[], more: Partial<Kind> = {}): Kind => ({ ...kind, ...more, gpu: { ...kind.gpu!, ...more.gpu, others } })
/** Computers with more than one GPU: a laptop whose own sleeps until something needs it, a desktop, another with two of
 *  its own, a Mac with an Intel processor, and workstations with four and with eight that are the same. */
const SEVERAL: Kind[] = [
  several(KINDS.laptop, [{ load: flat(14, 7, 22), name: 'AMD Radeon 780M', celsius: 49 }], { local: true }),
  several(KINDS.gamer, [{ load: flat(3, 3, 9), name: 'AMD Radeon(TM) Graphics', vram: [0.6, 17.3, true] }]),
  several(KINDS.gamer, [{ load: flat(34, 6, 20), name: 'NVIDIA GeForce RTX 3060', vram: [3.1, 12], celsius: 58, watts: 74 }], { id: 'two', name: 'edit-tower', gpu: { load: flat(61, 9, 22), name: 'NVIDIA GeForce RTX 4090', vram: [13.7, 24] }, temp: [64, 66], watts: [92, 402] }),
  several(KINDS.macIntel, [{ load: flat(5, 4, 11), name: 'Intel HD Graphics 530', celsius: 56 }], {
    id: 'mac-two', name: 'studio-macbook', cpuModel: 'Intel(R) Core(TM) i7-6700HQ CPU @ 2.60GHz', cores: 8, memory: [16, flat(39, 1)], gpu: { load: flat(23, 8, 19), name: 'AMD Radeon Pro 450', vram: [0.9, 2] },
    disk: [212, 500], temp: [67, 59], watts: [19, 13], battery: [36, 'discharging', 96], about: { system: 'macOS 12.7', model: 'MacBook Pro 13,3', memory: { slots: null, kinds: [modules(8, [0, 1], { type: 'LPDDR3', speed: 2_133 })] } }
  }),
  several(KINDS.linuxAmd, alike('NVIDIA RTX 6000 Ada Generation', 48, [88, 0, 41]), { id: 'four', name: 'render-4', gpu: { load: flat(93, 4), name: 'NVIDIA RTX 6000 Ada Generation', vram: [39.2, 48] }, watts: [null, 271] }),
  several(KINDS.many, alike('NVIDIA H200', 141, [97, 91, 12, 95, 0, 88, 93]), { id: 'eight', disks: [] })
]
/** A WSL and its Windows, with one GPU that both see. */
const WORKSTATION: Kind = { ...KINDS.wslAlone, id: 'workstation', name: 'render-wsl', hostname: 'tower-9', gpu: { load: { at: [[0, 61], [8, 74], [12, 96], [30, 97]], noise: 4 }, name: 'NVIDIA GeForce RTX 5090', vram: [21.4, 32] }, temp: [71, 68], watts: [88, 412] }
const ITS_WINDOWS: Kind = { ...WORKSTATION, id: 'its-windows', name: 'Windows', platform: 'win32', memory: [63.7, flat(65, 0.4)], cpu: flat(41, 7, 12), net: busyNet, disk: [1_240, 1_999], wsl: undefined, about: { system: 'Windows 11 Pro 25H2' } }
/** The Windows of a WSL that is read over SSH, read through it. */
export const windowsOf = (wsl: Pick<MachineView, 'id' | 'host'>, now: number, every?: number): MachineView =>
  overSsh(host({ ...ITS_WINDOWS, id: `${wsl.id}-windows`, hostname: wsl.host.hostname ?? undefined }, now, every), { only: true, wsl: wsl.id })
/** Nothing of it has been read since the worker started, and it does not answer. */
const never = (machine: MachineView): MachineView => ({ ...unread(machine), online: false, status: 'offline', lastSeenAt: null, error: null })
/** One that has never been read, with its WSL: for a problem of its own, or for that of its WSL when neither can be. */
function unreadWindows(wsl: MachineView, problem: SshProblem, retryAt: number, now: number): MachineView[] {
  const its = windowsOf(wsl, now)
  const isIts = problem === 'no-windows'
  return [
    { ...wsl, ssh: { ...wsl.ssh!, windows: its.id, ...(!isIts && { problem, retryAt }) } },
    { ...never(its), ssh: { ...its.ssh!, problem, retryAt } }
  ]
}
/** That WSL over SSH and the Windows that is read through it. */
const pair = (now: number, every?: number): MachineView[] => [overSsh(host(WORKSTATION, now, every), { windows: ITS_WINDOWS.id }), overSsh(host(ITS_WINDOWS, now, every), { only: true, wsl: WORKSTATION.id })]

/** What each of the two WSLs of this Windows can be in the scene `wsls`: chosen, and read (`read`), at rest or with
 *  something wrong; or not chosen, and on or not (`free`, `closed`). `paired`: it is not chosen, and is paired with the
 *  plugin. `twin`: the same, and chosen, so it is there once. `like`: chosen, and paired with no plugin, which cannot say
 *  that it is the same. */
export const WSL_STATES = ['read', 'off', 'unused', 'gone', 'forbidden', 'no-interop', 'broken', 'free', 'closed', 'paired', 'twin', 'like'] as const
export type WslIs = (typeof WSL_STATES)[number]
/** How they are until somebody says so. */
export const AS_THEY_COME: readonly WslIs[] = ['read', 'free']
const WSL_WRONG: Partial<Record<WslIs, WslProblem>> = { off: 'wsl-off', unused: 'wsl-idle', gone: 'wsl-gone', forbidden: 'wsl-forbidden', 'no-interop': 'wsl-no-interop', broken: 'broken' }
/** They say the same of the computer that they are on, and each has its own system. */
const WSLS = [
  { ...KINDS.wsl, id: 'ubuntu', name: 'Ubuntu', temp: undefined, watts: undefined, speed: undefined, about: { system: 'Ubuntu 24.04.3 LTS' } },
  { ...KINDS.wsl, id: 'debian', name: 'Debian', temp: undefined, watts: undefined, speed: undefined, memory: [15.5, flat(34, 0.5)], cpu: flat(12, 6, 18), disk: [41, 1_081], about: { system: 'Debian GNU/Linux 13 (trixie)' } }
] satisfies Kind[]
/** What Windows calls each of them by itself. */
export const DISTROS = ['6f0f4e8a-0000-4000-8000-000000000001', '6f0f4e8a-0000-4000-8000-000000000002'] as const
/** Which of them a host is. */
const isWsl = (which: number): WslState => ({ windows: 'local', distro: DISTROS[which]!, name: WSLS[which]!.name })
/** One of the two, chosen, as a host: read, or not read since a while ago. */
export function wslHere(which: number, is: WslIs, now: number, every?: number): MachineView {
  const problem = WSL_WRONG[is] ?? null
  const machine = problem ? offline(WSLS[which]!, now) : host(WSLS[which]!, now, every)
  return { ...machine, error: null, wsl: { ...isWsl(which), only: true, problem, retryAt: problem && !restBy(problem) ? now + 9 * MIN : null } }
}
/** This Windows with its two WSLs, each as it is said, and what Orca has of them. */
export function withWsls(states: readonly WslIs[], now: number, every?: number): MachineView[] {
  const own = states.flatMap((is, which): MachineView[] => {
    const kind = WSLS[which]!
    const paired = { ...kind, id: `${kind.id}-paired`, name: `desk-${kind.id}` }
    if (is === 'free' || is === 'closed') return []
    if (is === 'paired') return [host(paired, now, every)]
    if (is === 'twin') return [{ ...host(paired, now, every), wsl: isWsl(which) }]
    if (is !== 'like') return [wslHere(which, is, now, every)]
    const machine = wslHere(which, 'read', now, every)
    return [host({ ...KINDS.basic, id: paired.id, name: paired.name, cores: kind.cores, memory: kind.memory }, now, every), { ...machine, wsl: { ...machine.wsl!, like: paired.id } }]
  })
  return [host(KINDS.windows, now, every), ...own]
}
/** What that Windows says of them, where they are chosen. */
export const wslsTold = (states: readonly WslIs[]): WslSetup => ({
  distros: states.map((is, i) => {
    const { id, name } = WSLS[i]!
    return { distro: DISTROS[i]!, name, running: !['off', 'closed', 'gone'].includes(is), ...(!['free', 'closed', 'paired'].includes(is) && { host: id }), ...(is === 'gone' && { gone: true as const }) }
  })
})

const lab: Kind = { ...KINDS.server, id: 'lab', name: 'lab-gpu-3' }
const fresh: Kind = { ...KINDS.server, id: 'new', name: 'new-host' }

export type Scene = keyof typeof SCENES
/** The hosts that a scene begins with in one line: all those of one. */
export const turnedIn = (scene: Scene | 'real'): string[] => (scene === 'lines' ? SCENES.lines(0).map(({ id }) => id) : [])
export const SCENES = {
  /** A desk like many: a laptop with Windows, its WSL and a workstation. */
  three: (now: number, every?: number) => [KINDS.windows, KINDS.wsl, KINDS.linuxAmd].map((kind) => host(kind, now, every)),
  desk: (now: number, every?: number) => [...DESK.map((kind) => host(kind, now, every)), wslHere(0, 'read', now, every)],
  one: (now: number, every?: number) => [host(KINDS.macbook, now, every)],
  macs: (now: number, every?: number) => [KINDS.macbook, KINDS.macIntel, KINDS.basicMac].map((kind) => host(kind, now, every)),
  linux: (now: number, every?: number) => [host({ ...KINDS.gamer, local: true, id: 'local' }, now, every), host(KINDS.linuxAmd, now, every), host(KINDS.server, now, every)],
  /** What can be missing: no GPU, hardly anything, not answering, not read yet. */
  sparse: (now: number, every?: number) => [host({ ...KINDS.small, local: true, id: 'local' }, now, every), host(KINDS.basic, now, every), offline(lab, now), unread(host(fresh, now))],
  ten: (now: number, every?: number) => [
    ...[KINDS.windows, KINDS.wsl, KINDS.linuxAmd, KINDS.macIntel, KINDS.server, KINDS.gamer, KINDS.small, KINDS.basic].map((kind) => host(kind, now, every)),
    offline(lab, now),
    unread(host(fresh, now))
  ],
  /** Many cores, many disks; and what goes wrong with each: a short history, no permission, only
   *  the busiest processes, readings that stopped. */
  odd: (now: number, every?: number) => [host({ ...KINDS.many, local: true, id: 'local' }, now, every), young({ ...KINDS.gamer, id: 'started', name: 'just-paired' }, now, 5_000), host(KINDS.blocked, now, every), host(KINDS.top, now, every), old({ ...KINDS.gamer, id: 'old', name: 'old-tower' }, now), host(KINDS.laptop, now, every)],
  /** A WSL under its Windows, one whose Windows is not there, and one with an earlier version. */
  wsl: (now: number, every?: number) => [host(KINDS.windows, now, every), host(KINDS.wsl, now, every), overSsh(host(KINDS.wslAlone, now, every)), host({ ...KINDS.wslAlone, id: 'wsl-earlier', name: 'old-wsl', hostname: 'tower-8', earlier: true }, now, every)],
  /** Computers with their two systems: a Windows and its WSL, both paired, and a WSL over SSH with the Windows that is read
   *  through it. With them, one of each other kind, and one that is off. */
  computers: (now: number, every?: number) => [
    host(KINDS.windows, now, every),
    host(KINDS.wsl, now, every),
    ...pair(now, every),
    host(KINDS.macIntel, now, every),
    offline({ ...KINDS.small, id: 'nas', name: 'nas' }, now)
  ],
  /** What there can be of the Windows of a WSL that is read over SSH: it is this computer, and so it is there once; it is
   *  read; its WSL cannot start it; it waits for its WSL, which lets nobody in; and nobody has asked for it. */
  windows: (now: number, every?: number) => [
    host(KINDS.windows, now, every),
    overSsh(host(KINDS.wsl, now, every), { windows: 'local' }),
    ...pair(now, every),
    ...unreadWindows(overSsh(host({ ...KINDS.wslAlone, id: 'closed', name: 'ci-wsl', hostname: 'ci-3' }, now, every)), 'no-windows', now + 9 * MIN, now),
    ...unreadWindows(overSsh(never(host({ ...KINDS.wslAlone, id: 'locked', name: 'lab-wsl', hostname: 'lab-5' }, now)), { only: true }), 'denied', now + 40 * MIN, now),
    overSsh(host(KINDS.wslAlone, now, every))
  ],
  /** This Windows and its two WSLs: one that is read from here, and one that is on and could be (withWsls). */
  wsls: (now: number, every?: number) => withWsls(AS_THEY_COME, now, every),
  /** The same ten as in the next one, each in one line until somebody opens it (turnedIn). */
  lines: (now: number, every?: number): MachineView[] => SCENES.ten(now, every),
  /** What comes and goes in a laptop: its power, and a GPU that sleeps. */
  laptops: (now: number, every?: number) => [{ ...KINDS.charging, local: true, id: 'local' }, KINDS.dozing, KINDS.unplugged, KINDS.laptop].map((kind) => host(kind, now, every)),
  /** More than one GPU. */
  gpus: (now: number, every?: number) => SEVERAL.map((kind) => host(kind, now, every)),
  /** What a battery can be doing: charging, in use, full, full all the time, in use with no more to say, two of them, and in use
   *  while it is plugged in. */
  batteries: (now: number, every?: number) => [{ ...KINDS.plugged, local: true, id: 'local' }, KINDS.roaming, KINDS.topped, KINDS.docked, KINDS.untold, KINDS.twoBatteries, KINDS.weak].map((kind) => host(kind, now, every)),
  /** At their limit: one that tells its programs from its system, and one that does not. */
  limit: (now: number, every?: number) => [host({ ...KINDS.limit, local: true, id: 'local' }, now, every), host({ ...KINDS.server, cpu: flat(96, 4) }, now, every)],
  /** Disks that are nearly full: another one than the one it runs from; that of its WSL; and the one it runs from. Then one
   *  just over the limit, one that could not be read, and one that is always so: the copies of a Mac. */
  disks: (now: number, every?: number) => [
    host({ ...DESK[0]!, disks: [['Data (D:)', 991, 1_000], ['RECOVERY (E:)', 15, 16]] }, now, every),
    host({ ...KINDS.wsl, disk: [1_076, 1_081] }, now, every),
    host({ ...DESK[2]!, disk: [982, 1_000] }, now, every),
    host({ ...KINDS.server, disk: [974, 1_000] }, now, every),
    withoutRoom(host({ ...KINDS.laptop, disk: [500, 512] }, now, every)),
    host({ ...KINDS.top, disk: [1_310, 1_995], disks: [['Copies', 7_990, 8_000]] }, now, every)
  ],
  /** Every way of reading a host, and what can go wrong with SSH. */
  ssh: (now: number, every?: number) => [
    host(KINDS.windows, now, every),
    overSsh(host(KINDS.linuxAmd, now, every)),
    overSsh(host({ ...KINDS.basic, id: 'server', name: 'db-02', cores: 56, memory: [251, flat(64, 0.3)] }, now, every), { problem: 'key-changed', retryAt: now + 9 * MIN }),
    overSsh({ ...offline({ ...KINDS.small, name: 'pi' }, now), error: null }, { only: true, problem: 'no-answer', retryAt: now + 2 * MIN }),
    host(KINDS.basic, now, every),
    host(KINDS.gamer, now, every),
    { ...overSsh(host({ ...KINDS.server, id: 'ssh-1', name: 'git@192.0.2.30:2222' }, now, every), { only: true, like: 'server' }), called: 'gitea' },
    overSsh(host({ ...KINDS.laptop, name: 'web' }, now, every), { was: 'web-1' }),
    overSsh(unread(host(fresh, now), true), { only: true })
  ],
  /** Paired, and with only what Orca tells of them, for each reason there is. */
  basic: (now: number, every?: number) => [
    host(KINDS.windows, now, every),
    host(KINDS.basic, now, every),
    host({ ...KINDS.basicMac, name: 'Ana’s Mac mini' }, now, every),
    silent(host(KINDS.basicWindows, now, every)),
    host({ ...KINDS.basic, id: 'unsupported', name: 'build-server', plugin: 'unsupported' }, now, every),
    host({ ...KINDS.basic, id: 'silent', name: 'backup-2', plugin: 'running' }, now, every),
    silent(host({ ...KINDS.basicWindows, id: 'silent-windows', name: 'front-desk', plugin: 'running' }, now, every)),
    host({ ...KINDS.basic, id: 'stopped', name: 'lab-3', plugin: 'installed' }, now, every),
    host({ ...KINDS.basic, id: 'unknown', name: 'attic', plugin: 'unknown' }, now, every)
  ],
  /** The worker started 20 seconds ago. */
  restarted: (now: number) => [KINDS.windows, KINDS.wsl, KINDS.linuxAmd].map((kind) => guessed(young(kind, now, 20_000))),
  /** Ten hosts with everything to draw, for measuring. */
  full: (now: number, every?: number) =>
    Array.from({ length: 10 }, (_, i) => host(i === 0 ? KINDS.windows : { ...[KINDS.linuxAmd, KINDS.gamer, KINDS.macIntel][i % 3]!, id: `host-${i}`, name: `host-${i}` }, now, every)),
  none: () => []
}
