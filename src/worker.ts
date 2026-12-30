// FleetStats' worker. Orca runs it as a resident worker (the plugin has a status bar item),
// so it keeps sampling, beaconing and polling for as long as the plugin is enabled.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import type { OrcaWorkerApi } from 'orca/worker'
import { AboutReader } from './about.ts'
import { ownAdapters } from './addresses.ts'
import { isPluginVersion } from './bounds.ts'
import { createProcessRunner, resolveCli, workerCliEnvironment } from './cli.ts'
import { readCoreGroups } from './core-groups.ts'
import { readCpuName } from './cpu-name.ts'
import { readLinuxAbout } from './linux-about.ts'
import { LinuxProcessSampler } from './linux-processes.ts'
import { createWslHostTemp, LinuxSystemReader } from './linux-system.ts'
import { isAppleChip, readMacAbout } from './mac-about.ts'
import { MacMemoryReader } from './mac-memory.ts'
import { MacSystemReader } from './mac-system.ts'
import { ProcessSampler } from './processes.ts'
import { StayingSmi } from './nvidia-smi.ts'
import { startMonitor, type Monitor, type MonitorDeps, type ProcessSource } from './monitor.ts'
import { LocalSampler, realOs, type SystemReader } from './sampler.ts'
import { osLocales } from './language.ts'
import { sshReader } from './ssh.ts'
import { sshAliases } from './ssh-aliases.ts'
import { readBefore, type SshDeps } from './ssh-hosts.ts'
import { windowsReader } from './ssh-windows.ts'
import { readWindowsAbout } from './win-about.ts'
import { PowerShellHost } from './win-host.ts'
import { WindowsOwners } from './win-owners.ts'
import { WindowsProcessSampler } from './win-processes.ts'
import { WindowsSystemReader } from './win-system.ts'
import { ownWsls, Wsls } from './wsl.ts'
import { WslReader } from './wsl-reader.ts'

/** What to call this computer until Orca's own name for it arrives (`orca host list`): the
 *  hostname up to its first dot (`build-box.local` and `desk.localdomain` lose their suffix). */
export function localMachineName(hostname = os.hostname()): string {
  const trimmed = hostname.trim()
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(trimmed) || trimmed.includes(':')) return trimmed || 'This machine'
  return trimmed.split('.')[0] || 'This machine'
}

/** How far the wall clock may run ahead of the monotonic one between two readings before it is
 *  taken for a real jump (the machine slept, or the clock was set forward) and followed. */
const WALL_JUMP_MS = 1_000

/**
 * The worker's clock: wall time when it starts, then moved on by the monotonic clock, so it never
 * goes back. Polling is scheduled on it and history is stamped with it, so a wall clock set back
 * (by NTP or by hand) neither stops polling until the old time comes round again nor folds new
 * readings in among old ones. When the wall clock runs ahead of the monotonic one by more than a
 * second (sleep pauses the monotonic clock; or the clock was set forward) it follows, so readings
 * from before a sleep are as old as they should. Panels work out its offset from
 * their own clock from each answer's `generatedAt`.
 */
export function steadyClock(wall: () => number = Date.now, mono: () => number = () => performance.now()): () => number {
  let lastWall = wall()
  let lastMono = mono()
  let current = lastWall
  return () => {
    const w = wall()
    const m = mono()
    const dWall = w - lastWall
    const dMono = Math.max(0, m - lastMono)
    lastWall = w
    lastMono = m
    current += dWall - dMono > WALL_JUMP_MS ? dWall : dMono
    return Math.floor(current)
  }
}

/** `wsls`: those of this computer, when it is a Windows. */
export const realSsh = (wsls: Wsls | undefined): SshDeps => ({
  reader: (to) => sshReader(to, pluginVersion()),
  windowsReader,
  ...(wsls && { wsls: { list: () => wsls.list(), distros: () => wsls.distros(), stop: () => wsls.stop(), reader: (id) => new WslReader(id, wsls, pluginVersion()) } }),
  aliases: () => sshAliases(),
  before: () => readBefore()
})

/** Node, and the Bun that Orca runs this in, keep the time zone there was when they started, and only ask for it
 *  again when this variable changes: taking it out counts, also where it was not (seen on Linux, in both). It
 *  costs less than 0.1 ms, or 20 where the system has a copy of its zone and not a link to it, as some containers
 *  do. One that somebody has set is the one they want. */
function followZone(): void {
  if (process.env.TZ === undefined) delete process.env.TZ
}

/** The real clock, timers, sampler and CLI. Timers are unref'd so they never hold Node open. */
export function realDeps(): MonitorDeps {
  const unref = (handle: ReturnType<typeof setTimeout>): ReturnType<typeof setTimeout> => {
    handle.unref?.()
    return handle
  }
  // On a Mac, each sample also reads memory as Activity Monitor counts it (one vm_stat, one sysctl).
  // On a Mac, Linux and Windows it reads network, disk, GPU, battery and temperatures on their own
  // cadences, and the process list when asked: each platform has its own readers
  // (src/mac-system.ts and src/processes.ts, src/linux-*.ts, src/win-*.ts). Any other platform has
  // neither.
  const platform = os.platform()
  const mac = platform === 'darwin'
  const memory = mac ? new MacMemoryReader({ osTotal: () => os.totalmem() }) : null
  const own: { sampler: LocalSampler | null } = { sampler: null }
  const cores = (): number => os.cpus().length
  // Windows: one PowerShell process answers both readers (src/win-host.ts); nothing starts until
  // the first reading is asked for.
  const host = platform === 'win32' ? new PowerShellHost() : null
  // On a Mac nobody asks it for anything, and it starts nothing.
  const staying = new StayingSmi()
  let system: SystemReader | null = null
  let processes: ProcessSource | null = null
  let about: AboutReader | null = null
  let wsls: Wsls | undefined
  if (mac) {
    // The I/O Kit reads wait while macOS memory pressure is critical.
    system = new MacSystemReader({ heavyAllowed: () => own.sampler?.latest()?.macMemory?.pressure !== 'critical' })
    processes = new ProcessSampler({ cores })
    about = new AboutReader(() => readMacAbout({ apple: isAppleChip(os.cpus()[0]?.model) }))
  } else if (platform === 'linux') {
    // One PowerShell for both, where this is a WSL.
    const askWindows = createWslHostTemp()
    system = new LinuxSystemReader({ hostTemp: askWindows, staying })
    processes = new LinuxProcessSampler({ cores })
    about = new AboutReader((tell) => readLinuxAbout({ askWindows, tell }))
  } else if (host) {
    system = new WindowsSystemReader({ host, staying })
    const all = new WindowsProcessSampler({ host, cores, owners: new WindowsOwners() })
    processes = all
    wsls = new Wsls(ownWsls(host, all))
    about = new AboutReader(() => readWindowsAbout())
  }
  const sampler = new LocalSampler(realOs, memory, undefined, {}, system, about)
  own.sampler = sampler
  const cpus = os.cpus()
  // Once per worker start; until it answers (and wherever there is no split) cores are one group.
  void readCoreGroups(os.platform(), cpus.length).then((groups) => sampler.setCoreGroups(groups))
  void readCpuName(os.platform(), cpus[0]?.model).then((name) => sampler.setCpuName(name))
  const ownFile = workerFile()
  return {
    now: steadyClock(),
    ssh: realSsh(wsls),
    setInterval: (fn, ms) => unref(setInterval(fn, ms)),
    clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
    setTimeout: (fn, ms) => unref(setTimeout(fn, ms)),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    sampler,
    resolveCli: () => resolveCli(workerCliEnvironment()),
    createRunner: (cliPath) => createProcessRunner(cliPath, { pluginFile: ownFile }),
    localName: () => localMachineName(),
    runId: () => randomBytes(4).toString('hex'),
    workerFile: ownFile,
    declaredCommands: declaredCommands(),
    version: pluginVersion(),
    processes,
    adapters: () => ownAdapters(),
    dispose: () => {
      host?.stop()
      staying.stop()
    },
    wall: Date.now,
    followZone,
    osLocales
  }
}

function workerFile(): string | null {
  try {
    return fileURLToPath(import.meta.url)
  } catch {
    return null
  }
}

/** The worker commands this copy's manifest declares. Orca stops a worker that registers any
 *  other, so registering follows the manifest; anything unreadable means none. */
export function declaredCommands(read: () => string = () => readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')): string[] {
  try {
    const manifest = JSON.parse(read()) as { contributes?: { commands?: unknown } }
    const list = manifest.contributes?.commands
    return Array.isArray(list)
      ? list
          .filter((c): c is { id: string } => !!c && typeof c === 'object' && typeof c.id === 'string' && !('action' in c))
          .map((c) => c.id)
      : []
  } catch {
    return []
  }
}

/** This copy's version, from its manifest, which goes with each beacon; null when
 *  the manifest cannot be read or its version is not a semantic version (isPluginVersion). */
export function pluginVersion(read: () => string = () => readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')): string | null {
  try {
    const version = (JSON.parse(read()) as { version?: unknown }).version
    return isPluginVersion(version) ? version : null
  } catch {
    return null
  }
}

let monitor: Monitor | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  await monitor?.stop()
  monitor = await startMonitor(orca, realDeps())
}

export async function deactivate(): Promise<void> {
  const current = monitor
  monitor = null
  await current?.stop()
}
