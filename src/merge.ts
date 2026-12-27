// Merges what we know about one machine (local sample, Orca diagnostics, remote beacon) into
// the single model the panel and status bar read.
import { isWslRelease } from './linux-system.ts'
import { assessHealth, macFiguresFresh, rank, type HealthSettings, type MemoryRules } from './health.ts'
import type {
  BeaconRecord,
  BeaconState,
  DiagnosticsSample,
  ExtraHistoryKey,
  HistoryPoint,
  LocalSample,
  LostReading,
  MacMemory,
  MacSystem,
  MachineState,
  ProcessAvailability
} from './model.ts'
import { clampPercent } from './sampler.ts'
import { t } from './i18n.ts'

export type MergeInput = {
  id: string
  name: string
  kind: 'local' | 'remote'
  now: number
  status: MachineState['status']
  lastSeenAt: number | null
  latencyMs: number | null
  error: string | null
  /** This machine's own sampler; only for the local machine. */
  local?: LocalSample | null
  /** The last good diagnostics, carried forward between polls. */
  diag?: DiagnosticsSample | null
  beacon?: {
    ssh?: boolean
    latest: BeaconRecord | null
    fresh: boolean
    ageMs: number | null
    pluginKey: string | null
    remotePlugin: BeaconState['remotePlugin']
    /** Its log has been read at least once (so a missing beacon is missing, not unread). */
    logRead?: boolean
    /** A Mac reading from one of the last two beacons, marked with its age, shown when the newest
     *  fresh beacon has none (Fleet Monitor 1.1 drops it on a failed read). Display only. */
    carriedMac?: MacMemory | null
  } | null
  /** The reading that carries its memory stopped arriving while memory was elevated. */
  lost?: LostReading | null
  health: HealthSettings
  /** RAM used busy threshold, for a machine that reports RAM in use; the default when absent. */
  memoryRules?: MemoryRules
  /** This computer's platform, which is known before its first sample (only for the local
   *  machine), so what it is is said from the first answer on. */
  platform?: string | null
  /** When its newest process list was taken (worker clock): a remote's top list, or this
   *  computer's own. Null before the first. */
  processesAt?: number | null
}

/** Where processes can be listed. */
export const PROCESS_PLATFORMS: ReadonlySet<string> = new Set(['darwin', 'linux', 'win32'])

/** What `fleet.processes` can give for a machine as merged. */
export function processAvailability(input: Pick<MergeInput, 'kind' | 'status' | 'local' | 'platform' | 'processesAt' | 'beacon'>, fresh: BeaconRecord | null): ProcessAvailability {
  const none = (reason: ProcessAvailability['reason']): ProcessAvailability => ({ state: 'unavailable', reason, takenAt: null })
  const takenAt = input.processesAt ?? null
  if (input.kind === 'local') {
    const platform = input.local?.platform || input.platform || null
    return platform && PROCESS_PLATFORMS.has(platform) ? { state: 'full', reason: null, takenAt } : none('not-mac')
  }
  if (input.status === 'connecting') return none('not-read-yet')
  if (input.status !== 'online') return none('offline')
  if (!fresh) {
    const plugin = input.beacon?.remotePlugin ?? 'unknown'
    if (plugin === 'unknown') return none('not-read-yet')
    if (plugin === 'running' || plugin === 'other') return none(input.beacon?.logRead ? 'publishing-off' : 'not-read-yet')
    return none('basic')
  }
  if (!PROCESS_PLATFORMS.has(fresh.platform)) return none('not-mac')
  if (fresh.cannotListProcesses) return none('no-reader')
  // A copy that lists processes there  and publishes its
  // readings always says it publishes its processes.
  if (!fresh.publishesProcesses) return none('outdated')
  return takenAt === null ? { state: 'waiting', reason: null, takenAt } : { state: 'top', reason: null, takenAt }
}

/** CPU estimated from the 1-minute load average when nothing measures it directly. Load is not
 *  CPU use (it counts waiting threads too), so this is shown labelled and never judged. */
export function loadEstimate(load1: number, cores: number): number {
  return clampPercent((load1 / Math.max(1, cores)) * 100)
}

/**
 * Whether a machine's diagnostics carry a real load average. Windows has none: Node reports 0 there,
 * and so does Orca. Orca's diagnostics do not name the platform, but they do say how available
 * memory was measured, and only Windows (or a Unix host whose own measure failed) reports
 * `free-memory`. So a load of exactly 0 from such a host, or from a machine whose last beacon said
 * win32, is "not reported" rather than idle.
 */
export function loadReported(host: DiagnosticsSample['host'], platformHint: string | null = null): boolean {
  if (host.load1 > 0) return true
  return platformHint !== 'win32' && host.availableMemorySource !== 'free-memory'
}

export function mergeMachine(input: MergeInput): MachineState {
  const { local, diag } = input
  const beacon = input.beacon ?? null
  const fresh = beacon?.fresh && beacon.latest ? beacon.latest : null
  const known = local ?? beacon?.latest ?? null

  let cpu: MachineState['cpu'] = { percent: null, source: null, perCore: null, groups: null }
  if (local?.cpu) {
    cpu = { percent: local.cpu.total, ...systemShare(local.cpu.system), source: 'sampler', perCore: local.cpu.perCore, groups: local.coreGroups ?? null }
  } else if (fresh && fresh.cpu !== null) {
    cpu = {
      percent: fresh.cpu,
      ...systemShare(fresh.cpuSystem),
      source: 'beacon',
      perCore: fresh.perCore,
      groups: fresh.perCore ? fresh.coreGroups : null
    }
  } else if (diag) {
    const reported = loadReported(diag.host, beacon?.latest?.platform ?? null)
    cpu = { percent: reported ? loadEstimate(diag.host.load1, diag.host.cores) : null, source: 'load', perCore: null, groups: null }
  }

  // Memory, best first: a Mac's own reading (this computer's sampler, or a fresh beacon from a Mac
  // with the plugin), which is RAM in use as Activity Monitor counts it; then Orca's
  // diagnostics, which on a Mac are memory pressure; then os.freemem().
  let memory: MachineState['memory'] = null
  const mac = local ? (local.macMemory ?? null) : (fresh?.macMemory ?? (fresh ? (beacon?.carriedMac ?? null) : null))
  // Off a Mac, this computer's sampler reads the same figure Orca's diagnostics do (memory
  // available, as the system counts it), but every 5 seconds instead of once an interval, so it
  // comes first: the diagnostics can be minutes old with no panel open, too far apart for an alert.
  // Not when Orca says only free memory could be read on Linux, which the sampler would share.
  const ownReading =
    !!local &&
    local.platform !== 'darwin' &&
    local.memory.total > 0 &&
    !(diag && diag.host.availableMemorySource === 'free-memory' && local.platform !== 'win32')
  if (fresh && beacon?.ssh) {
    memory = beaconMemoryOf(fresh, diag, true)
  } else if (mac && mac.total > 0) {
    memory = macMemoryState(mac, local ? 'sampler' : 'beacon', diag)
  } else if (diag && !ownReading) {
    const pressure = diag.host.availableMemorySource === 'memory-pressure'
    // Orca falls back to free memory on a Mac for the rest of its run after one slow
    // `memory_pressure` call (and on Linux when /proc/meminfo fails). Free memory is neither RAM in
    // use nor pressure, so it is shown as unavailable and never judged; only on Windows is it
    // Orca's usual figure.
    const unavailable = diag.host.availableMemorySource === 'free-memory' && !windowsHost(input, diag)
    memory = {
      total: diag.host.totalMemory,
      used: diag.host.usedMemory,
      available: diag.host.availableMemory,
      percent: diag.host.memoryPercent,
      source: 'orca',
      reliable: !unavailable,
      // On a Mac, Orca's figure is the kernel's memory pressure, not RAM in use.
      ...(pressure ? { kind: 'pressure' as const, pressurePercent: diag.host.memoryPercent } : unavailable ? { kind: 'unavailable' as const } : {})
    }
  } else {
    const os = local
      ? { total: local.memory.total, free: local.memory.free, platform: local.platform }
      : fresh
        ? { total: fresh.memTotal, free: fresh.memFree, platform: fresh.platform }
        : null
    if (os && os.total > 0) {
      memory = {
        total: os.total,
        used: os.total - os.free,
        available: os.free,
        percent: clampPercent(((os.total - os.free) / os.total) * 100),
        source: 'os',
        // os.freemem() on macOS leaves out reclaimable cache, so it reads near full.
        reliable: os.platform !== 'darwin'
      }
    }
  }

  let load: MachineState['load'] = null
  const loadSource = local?.load ?? fresh?.load ?? null
  // Windows has no load average; Node reports 0s there, which are not readings.
  if (loadSource && (local?.platform ?? fresh?.platform) !== 'win32') {
    load = { one: loadSource[0], five: loadSource[1], fifteen: loadSource[2] }
  } else if (diag && loadReported(diag.host, beacon?.latest?.platform ?? null)) {
    load = { one: diag.host.load1, five: null, fifteen: null }
  }

  const online = input.kind === 'local' ? true : input.status === 'online'
  const state: MachineState = {
    id: input.id,
    name: input.name,
    kind: input.kind,
    tier: input.kind === 'local' || fresh ? 'full' : 'basic',
    status: input.kind === 'local' ? 'online' : input.status,
    online,
    // The local machine is always reachable; its readings are as new as its last sample (the
    // poller passes when it saw that sample, on its own clock).
    lastSeenAt: input.kind === 'local' ? (input.lastSeenAt ?? input.now) : input.lastSeenAt,
    latencyMs: input.latencyMs,
    error: input.error,
    host: {
      hostname: known?.hostname || null,
      platform: known?.platform || (input.kind === 'local' ? input.platform || null : null),
      arch: known?.arch || null,
      cpuModel: known?.cpuModel || null,
      cores: known?.cores ?? diag?.host.cores ?? null,
      uptimeSec: local ? local.uptimeSec : fresh ? fresh.uptimeSec : null,
      ...(known?.platform === 'linux' && isWslRelease(known.release) && { wsl: true as const }),
      ...(known?.about && { about: known.about })
    },
    cpu,
    memory,
    load,
    health: { level: 'unknown', reasons: [], cpu: null, memory: null },
    beacon: {
      state: input.kind === 'local' ? 'fresh' : fresh ? 'fresh' : beacon?.latest ? 'stale' : 'absent',
      ageMs: input.kind === 'local' ? 0 : (beacon?.ageMs ?? null),
      seq: beacon?.latest?.seq ?? null,
      pluginKey: beacon?.pluginKey ?? null,
      remotePlugin: input.kind === 'local' ? 'running' : (beacon?.remotePlugin ?? 'unknown'),
      ...remoteVersionOf(input.kind === 'local' ? null : (beacon?.latest ?? null))
    },
    updatedAt: input.now
  }
  // Network, disk, GPU and battery: this computer's sampler, or a fresh beacon from a machine
  // whose plugin reads them.
  const system = local ? (local.system ?? null) : fresh ? (fresh.system ?? null) : null
  if (system) state.system = system
  state.processes = processAvailability(input, fresh)
  state.health = assessHealth({ online, cpu, memory }, input.health, input.memoryRules)
  const lost = input.kind === 'remote' ? (input.lost ?? null) : null
  if (lost) {
    state.lost = lost
    state.health = withLost(state.health, lost, online)
  }
  return state
}

const systemShare = (system: number | undefined): { system?: number } => (system === undefined ? {} : { system })

/** Is the machine Windows, where free memory is Orca's usual figure? Its own platform when known;
 *  for a basic machine, whose diagnostics do not name one, a load average of exactly 0 (only
 *  Windows has none). */
function windowsHost(input: MergeInput, diag: DiagnosticsSample): boolean {
  const platform = input.local?.platform || input.beacon?.latest?.platform || (input.kind === 'local' ? input.platform : null) || null
  if (platform) return platform === 'win32'
  return diag.host.load1 === 0
}

/** "Stopped answering; last reading: …", in words the status bar, the panel and the notification
 *  share. */
export function lostReason(lost: LostReading): string {
  return t('reason.lost', { what: t(lost.how === 'stale' ? 'lost.stale' : 'lost.gone'), summary: lost.summary })
}

/** The level a machine that stopped answering while its memory was elevated is ranked at: its last
 *  memory level, and never below strained. */
export function lostLevel(lost: LostReading): MachineState['health']['level'] {
  return rank(lost.level) >= rank('strained') ? lost.level : 'strained'
}

/** Health with a lost reading said in it. Offline, it stays unknown, with the reason after
 *  "offline". Online (Orca still answers, the machine's own readings stopped), its level is at
 *  least the lost one, and the reason comes first. */
function withLost(health: MachineState['health'], lost: LostReading, online: boolean): MachineState['health'] {
  const reason = lostReason(lost)
  if (!online) return { ...health, reasons: [...health.reasons, reason] }
  const lostAt = lostLevel(lost)
  if (rank(lostAt) > rank(health.level)) return { ...health, level: lostAt, reasons: [reason] }
  return { ...health, reasons: [reason, ...health.reasons] }
}

/** A beacon's own Mac reading as a machine's memory, for judging that one beacon; null without one. */
export function beaconMemoryOf(r: BeaconRecord, diag: DiagnosticsSample | null | undefined, ssh = false): NonNullable<MachineState['memory']> | null {
  if (ssh && r.platform === 'linux' && r.memTotal > 0) {
    const used = r.memTotal - r.memFree
    return { total: r.memTotal, available: r.memFree, used, percent: clampPercent(100 * used / r.memTotal), source: 'beacon', reliable: true }
  }
  return r.macMemory && r.macMemory.total > 0 ? macMemoryState(r.macMemory, 'beacon', diag) : null
}

/** Memory pressure from a Mac's own reading: 100 − the percent the kernel counts as available. */
function macPressure(mac: MacMemory): number | null {
  return mac.availablePercent === null ? null : clampPercent(100 - mac.availablePercent)
}

/** A Mac's own reading as the machine's memory. Pressure falls back on Orca's figure (the same
 *  measure) when the kernel's percentage could not be read. */
function macMemoryState(mac: MacMemory, source: 'sampler' | 'beacon', diag: DiagnosticsSample | null | undefined): NonNullable<MachineState['memory']> {
  const orcaPressure = diag && diag.host.availableMemorySource === 'memory-pressure' ? diag.host.memoryPercent : null
  return {
    total: mac.total,
    used: mac.used,
    available: Math.max(0, mac.total - mac.used),
    percent: clampPercent((mac.used / mac.total) * 100),
    source,
    reliable: true,
    kind: 'used',
    pressurePercent: macPressure(mac) ?? orcaPressure,
    mac
  }
}

/** The optional history fields, from a machine's network, disk, GPU, battery, power and temperature
 *  readings: each only where there is a figure, so a machine without them adds nothing. */
export function systemPointOf(system: MacSystem | null | undefined, platform?: string | null): Partial<HistoryPoint> {
  if (!system) return {}
  const out: Partial<HistoryPoint> = {}
  const put = (key: ExtraHistoryKey, value: number | null | undefined): void => {
    if (typeof value === 'number' && Number.isFinite(value)) out[key] = value
  }
  put('rx', system.net?.rxBytesPerSec)
  put('tx', system.net?.txBytesPerSec)
  if (system.net && out.rx === undefined) out.begins = ['rx', 'tx']
  put('dr', system.disk?.readBytesPerSec)
  put('dw', system.disk?.writeBytesPerSec)
  put('gpu', system.gpu?.percent)
  if (system.gpu?.id) out.gpuId = system.gpu.id
  if (system.gpus) out.gpus = new Map(system.gpus.map(({ id, percent }) => [id, percent]))
  const vram = system.gpu?.vram
  if (vram && vram.total > 0) put('vram', clampPercent((vram.used / vram.total) * 100))
  if (system.battery?.present) {
    put('bat', system.battery.percent)
    put('bw', system.battery.watts)
  }
  put('cw', system.power?.cpuW)
  if (platform === 'darwin' && out.cw !== undefined) out.begins = [...(out.begins ?? []), 'cw']
  const { gpuW, gpusW = gpuW } = system.power ?? {}
  put('gw', gpusW)
  put('ct', system.temp?.cpuC)
  put('gt', system.temp?.gpuC)
  return out
}

/** The version of the plugin a paired machine runs, as its newest beacon gives it. Nothing compares
 *  it: FleetStats and Fleet Monitor count theirs apart. Null for a beacon that gives none (Fleet
 *  Monitor before 1.4); nothing when it cannot be told (no beacon, or one
 *  from a writer that could not read its own version). */
function remoteVersionOf(latest: BeaconRecord | null): { version?: string | null } {
  if (!latest || latest.versionUnknown) return {}
  return { version: latest.version ?? null }
}

/** The history point a merged state contributes; memory only when it can be trusted. `mem` is
 *  memory pressure (or Orca's figure); `ram` is RAM in use, only where a Mac reported it; the
 *  optional fields only where a Mac reported its network, disk, GPU or battery. */
export function historyPointOf(state: MachineState, t: number): HistoryPoint | null {
  if (!state.online) return null
  const memory = state.memory && state.memory.reliable ? state.memory : null
  const used = memory?.kind === 'used'
  const mem = memory ? (used ? (memory.pressurePercent ?? null) : memory.percent) : null
  // RAM in use carried over failed reads for too long to be judged is not a reading of that moment:
  // it stays out of history, so a chart never colours it as a level health did not give it.
  const ram = used && macFiguresFresh(memory!.mac).ram ? memory!.percent : null
  if (state.cpu.percent === null && mem === null && ram === null) return null
  const base: HistoryPoint = ram === null ? { t, cpu: state.cpu.percent, mem } : { t, cpu: state.cpu.percent, mem, ram }
  // An estimate is marked, so a chart drawn once the machine is measured can leave it out.
  if (state.cpu.source === 'load' && state.cpu.percent !== null) base.cpuEst = true
  if (state.cpu.system !== undefined) base.cs = state.cpu.system
  return { ...base, ...systemPointOf(state.system, state.host.platform) }
}

/** Memory from a beacon itself, when it can be trusted: a Mac's own pressure reading, or
 *  `os.freemem()` elsewhere; on macOS that leaves out reclaimable cache, so it is never used. */
export function beaconMemoryPercent(r: BeaconRecord): number | null {
  if (r.macMemory) return macPressure(r.macMemory)
  return r.platform === 'darwin' || r.memTotal <= 0 ? null : clampPercent(((r.memTotal - r.memFree) / r.memTotal) * 100)
}

/** RAM in use from a Mac's beacon, as a percentage; null for any other beacon. */
export function beaconRamPercent(r: BeaconRecord): number | null {
  const mac = r.macMemory
  return mac && mac.total > 0 && macFiguresFresh(mac).ram ? clampPercent((mac.used / mac.total) * 100) : null
}

/** A history point from an older beacon, on the local clock (`offsetMs` = remote minus local). */
export function beaconPoint(r: BeaconRecord, offsetMs: number, fallbackMem: number | null = null): HistoryPoint {
  const ram = beaconRamPercent(r)
  const mem = beaconMemoryPercent(r) ?? fallbackMem
  const base: HistoryPoint = ram === null ? { t: r.t - offsetMs, cpu: r.cpu, mem } : { t: r.t - offsetMs, cpu: r.cpu, mem, ram }
  if (r.cpuSystem !== undefined) base.cs = r.cpuSystem
  return { ...base, ...systemPointOf(r.system, r.platform) }
}

/** Older beacons as history points on the local clock (`offsetMs` = remote minus local). */
export function backfillPoints(records: readonly BeaconRecord[], offsetMs: number): HistoryPoint[] {
  return records.filter((r) => r.cpu !== null).map((r) => beaconPoint(r, offsetMs))
}
