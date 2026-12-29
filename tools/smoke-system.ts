// Runs this computer's real system and process readers for about 25 seconds, outside Orca, and
// prints what they read: the unit tests feed the parsers recorded text, so they cannot tell
// whether the real files and counters look the way the parsers expect. It exits 1 when a reading
// every machine has is missing or out of shape. On a busy computer it goes on until all has come.
//
//   node tools/smoke-system.ts
//   node tools/in-orca.ts tools/smoke-system.ts    in the program Orca runs the plugin in
//
// A battery, a GPU, temperatures and the speed of the processor are printed but never required: not every machine has
// them.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { aboutRunBounded, type Read } from '../src/about.ts'
import { ownAdapters } from '../src/addresses.ts'
import { readCpuName } from '../src/cpu-name.ts'
import { readLinuxAbout } from '../src/linux-about.ts'
import { LinuxProcessSampler } from '../src/linux-processes.ts'
import { createWslHostTemp, LinuxSystemReader, linuxSystemRunBounded } from '../src/linux-system.ts'
import { isAppleChip, readMacAbout } from '../src/mac-about.ts'
import { MacSystemReader, systemRunBounded } from '../src/mac-system.ts'
import type { LocalSample, MacSystem, NetCount } from '../src/model.ts'
import type { ProcessSource } from '../src/monitor.ts'
import { StayingSmi } from '../src/nvidia-smi.ts'
import { processRunBounded, ProcessSampler, type ProcessTable } from '../src/processes.ts'
import { LocalSampler, realOs, type SystemReader } from '../src/sampler.ts'
import { readWindowsAbout } from '../src/win-about.ts'
import { OWN_MODULES, PowerShellHost } from '../src/win-host.ts'
import { WindowsOwners } from '../src/win-owners.ts'
import { WindowsProcessSampler } from '../src/win-processes.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { until } from '../test/helpers.ts'
import { check, checkAll, LastTwo, ownCpu, ownMemory, patient, run, RUNTIME, settled, sleep, startChild, startOf, used, within, work, type Verdict } from './smoke.ts'

const platform = process.platform
const cores = (): number => os.cpus().length
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

/** The nvidia-smi that stays while a panel is open. */
const staying = new StayingSmi()
let host: PowerShellHost | null = null
let system: SystemReader
let processes: ProcessSource
/** What the computer is. */
let readAbout: () => Promise<Read | null>
if (platform === 'linux') {
  const askWindows = createWslHostTemp()
  system = new LinuxSystemReader({ exec: patient(linuxSystemRunBounded), staying, hostTemp: askWindows })
  processes = new LinuxProcessSampler({ cores, deadlineMs: 60_000 })
  readAbout = () => readLinuxAbout({ exec: patient(aboutRunBounded), askWindows })
} else if (platform === 'win32') {
  host = new PowerShellHost()
  system = new WindowsSystemReader({ host, staying })
  processes = new WindowsProcessSampler({ host, cores, owners: new WindowsOwners() })
  readAbout = () => readWindowsAbout(process.env, patient(aboutRunBounded))
} else if (platform === 'darwin') {
  system = new MacSystemReader({ exec: patient(systemRunBounded) })
  processes = new ProcessSampler({ cores, exec: patient(processRunBounded) })
  readAbout = () => readMacAbout({ exec: patient(aboutRunBounded), apple: isAppleChip(os.cpus()[0]?.model) })
} else {
  console.log(`nothing reads ${platform}`)
  process.exit(0)
}

/** Windows' display adapters as WMI lists them: name, device id and driver file. */
function displayAdapters(): string {
  try {
    const root = process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
    const command = `${OWN_MODULES}; Get-CimInstance Win32_VideoController | Select-Object Name, PNPDeviceID, InfFilename | ConvertTo-Json -Compress`
    return execFileSync(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', timeout: 30_000 }).trim() || 'none'
  } catch (error) {
    return `could not be listed (${error instanceof Error ? error.message.split('\n')[0] : 'error'})`
  }
}

/** Another process, whose start is known. */
const other = startChild()

async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const before = used()
  const value = await fn()
  const after = used()
  console.log(`     ${label}: ${Math.round(after.at - before.at)} ms (this process: ${Math.round(after.cpu - before.cpu)} ms of CPU)`)
  return value
}

type Lists = LastTwo<{ table: ProcessTable }>

async function main(): Promise<void> {
  console.log(`${platform} ${os.release()} on ${os.machine()}, ${cores()} cores, ${RUNTIME}, for ${os.arch()}`)
  console.log(`     processor: ${(await readCpuName(platform, os.cpus()[0]?.model)) || 'neither Node nor lscpu knows its name'}`)
  // On Windows the part of the system is known only with the time of its virtual machines. Not every one
  // says it: then there is no such part, and nothing to wait for.
  let silent = 0
  const guests: SystemReader = {
    snapshot: () => system.snapshot(),
    refresh: (watched, tell) => system.refresh(watched, (ms) => ((silent = ms === null ? silent + 1 : 0), tell?.(ms)))
  }
  const sampler = new LocalSampler(realOs, null, undefined, {}, platform === 'win32' ? guests : null)
  // So that the first reading, of the time since the sampler was made, has something to say: it was always 0
  // where the times of the cores are not read until they are looked at (realOs in src/sampler.ts). The ones
  // after it are right even then.
  work(300)
  let first: Verdict | null = null
  let snapshot: MacSystem | null = null
  let table: ProcessTable | null = null
  const lists: Lists = new LastTwo()
  let verdicts: Verdict[] = []
  // Disk traffic is what is read the least often of what is checked, every 20 s: four readings 7 s apart.
  for (let round = 0; round < 4 || !settled(verdicts); round += 1) {
    if (round > 0) {
      // Something to see of this process.
      work(300)
      // Less while something is waited for: the `top` of a Mac ends when nobody asks for 20 s.
      await sleep(round < 4 ? 6_500 : 2_000)
    }
    await timed(`system refresh ${round + 1}`, () => system.refresh())
    snapshot = system.snapshot()
    const asked = used()
    table = await timed(`process list ${round + 1}`, () => processes.localTable())
    lists.add(asked, table && { table })
    await sampler.prepare()
    const { cpu } = sampler.sample()
    first ??= { ok: !!cpu && cpu.total > 0, what: `processor: something already in the first reading (${cpu?.total.toFixed(1)}%)` }
    verdicts = [first, ofCpu(cpu, silent >= 4), ...ofSystem(snapshot, system.netCount?.()), ...ofProcesses(lists)]
  }
  console.log('system:', JSON.stringify(snapshot, null, 1))
  if (snapshot?.gpus) console.log(`     other gpus: ${JSON.stringify(snapshot.gpus)}`)
  console.log(`     gpu: ${snapshot?.gpu ? `${snapshot.gpu.percent}%` : 'none reported'}; battery: ${snapshot?.battery ? JSON.stringify(snapshot.battery) : 'none reported'}`)
  console.log(`     temperature: ${snapshot?.temp ? JSON.stringify(snapshot.temp) : 'none reported'}`)
  // A virtual machine always goes at the same speed, which is not told: then there is only its base, or nothing.
  console.log(`     speed: ${snapshot?.speed ? JSON.stringify(snapshot.speed) : 'none reported'}`)
  // What the reader's "is there a real GPU" rule had to go on, for whoever reads this log.
  if (platform === 'win32') console.log(`     display adapters: ${displayAdapters()}`)
  if (table) {
    const rows = table.rows
    console.log(`     ${rows.length} processes, CPU over ${table.cpuWindowMs} ms`)
    const byCpu = [...rows].sort((a, b) => (b.cpu ?? -1) - (a.cpu ?? -1)).slice(0, 5)
    const byMem = [...rows].sort((a, b) => (b.mem ?? -1) - (a.mem ?? -1)).slice(0, 5)
    const show = (r: (typeof rows)[number]): string => `${r.name} pid ${r.pid} user ${r.user ?? '-'} cpu ${r.cpu ?? '-'} mem ${r.mem === null ? '-' : Math.round(r.mem / 2 ** 20) + ' MB'}`
    console.log('     busiest:', byCpu.map(show).join(' | '))
    console.log('     largest:', byMem.map(show).join(' | '))
    const self = rows.find((r) => r.pid === process.pid)
    console.log(`     this process: ${self ? show(self) : 'not found'}`)
  }
  checkAll(verdicts)
  if (platform !== 'darwin') await withPanel()
  const said = await timed('what the computer is', readAbout)
  console.log('about:', JSON.stringify(said?.about, null, 1))
  check(said?.whole === true && !!said.about.system, `about: all of it could be read, and its system says which it is (${said?.about.system})`)
  // How many, and not which: this may end up in a log that others read.
  const adapters = await timed('its addresses', async () => ownAdapters())
  check(adapters.length > 0 || !snapshot?.net, `addresses: ${adapters.length} adapters have one`)
}

/** What is read more often with a panel open, for some seconds, and that nothing of it goes on once that is closed. */
async function withPanel(): Promise<void> {
  const [lines, traffic] = [new Set<number>(), new Set<string>()]
  for (let i = 0; i < 6; i += 1) {
    await system.refresh({ every: 1_000 })
    const { disk } = system.snapshot()!
    if ((disk?.ioAgeMs ?? 0) < 1_000) traffic.add(`${i}: ${disk?.readBytesPerSec}, ${disk?.writeBytesPerSec}`)
    for (const { at } of staying.lines) lines.add(at)
    await sleep(1_000)
  }
  check(traffic.size > 2, `with a panel: what the disk moves, ${traffic.size} times in 6 s`)
  // Not where there is no GPU of NVIDIA, there is a battery or the GPU may sleep.
  console.log(`     with a panel: ${lines.size ? `nvidia-smi stays, and has said ${lines.size} times how the GPU is` : 'no nvidia-smi stays'}`)
  await system.refresh()
  check(await until(() => !staying.isThere), 'with it closed, no nvidia-smi is left')
}

/** Every system works a little for itself in some seconds, and this process does for its own. `whole`: this
 *  one does not tell its own part. */
function ofCpu(cpu: LocalSample['cpu'], whole: boolean): Verdict {
  const { total = 0, system } = cpu ?? {}
  if (whole) return { ok: (total > 0 && system === undefined) || null, what: `processor: ${total.toFixed(1)}% busy; this Windows does not say for how long its virtual machines run, so nobody knows how much of it is the system's` }
  return { ok: (system !== undefined && system > 0 && system < total) || null, what: `processor: ${total.toFixed(1)}% busy, and ${system?.toFixed(1) ?? 'nobody knows how many'}% of it for the system` }
}

function ofSystem(snapshot: MacSystem | null, count: NetCount | null | undefined): Verdict[] {
  const { net, disk } = snapshot ?? { net: null, disk: null }
  const rates = isCount(net?.rxBytesPerSec) && isCount(net?.txBytesPerSec)
  const space = isCount(disk?.totalBytes) && isCount(disk?.usedBytes)
  const traffic = isCount(disk?.readBytesPerSec) && isCount(disk?.writeBytesPerSec)
  return [
    { ok: snapshot !== null || null, what: 'the system reader gives a snapshot' },
    { ok: net ? !!net.iface : null, what: `network: an interface (${net?.iface ?? 'none'})` },
    { ok: rates || null, what: `network: bytes per second in and out (${net?.rxBytesPerSec}, ${net?.txBytesPerSec})` },
    { ok: count ? isCount(count.rx) && isCount(count.tx) && count.rx + count.tx > 0 : null, what: `network: what its adapter has counted (${count?.rx}, ${count?.tx})` },
    { ok: space ? disk!.totalBytes! > 2 ** 30 && disk!.usedBytes! <= disk!.totalBytes! : null, what: `disk: space used and total (${disk?.usedBytes}, ${disk?.totalBytes})` },
    { ok: traffic || null, what: `disk: bytes per second read and written (${disk?.readBytesPerSec}, ${disk?.writeBytesPerSec})` }
  ]
}

function ofProcesses({ both }: Lists): Verdict[] {
  if (!both) return [{ ok: null, what: 'the process list could be read, twice in a row' }]
  const [before, last] = both
  const { rows, cpuWindowMs } = last.table
  const between = [last.asked.at - before.come.at, last.come.at - before.asked.at]
  const withMemory = rows.filter((r) => isCount(r.mem)).length >= rows.length / 2
  // macOS allows a `/` inside a process's short name, and all but Windows a `\`: a unit test that runs beside this
  // starts one with it. Nowhere does a name hold a directory.
  const pathLike = (name: string): boolean => (platform === 'win32' && name.includes('\\')) || name.startsWith('/') || (platform !== 'darwin' && name.includes('/'))
  const verdicts: Verdict[] = [
    { ok: rows.length >= 5, what: `processes: at least a handful (${rows.length})` },
    { ok: cpuWindowMs === null ? null : within(cpuWindowMs, between, 0, 500), what: `processes: CPU measured over the time between two readings (${cpuWindowMs} ms; from ${between.map(Math.round).join(' to ')})` },
    { ok: cpuWindowMs === null ? null : rows.filter((r) => r.cpu !== null).length >= rows.length / 2, what: 'processes: most have a CPU figure' },
    // It may be nothing: some kernels count so roughly that a small process comes to that.
    { ok: withMemory || null, what: 'processes: most have a memory figure' },
    { ok: rows.every((r) => r.name.length > 0 && !pathLike(r.name)), what: 'processes: every one has a name, and none is a path' }
  ]
  const self = rows.find((r) => r.pid === process.pid)
  if (!self) return [...verdicts, { ok: false, what: 'processes: this process is in the list' }]
  verdicts.push(ownMemory(self.mem), ownCpu(self.cpu, both), startOf(rows.find(({ pid }) => pid === other.child.pid)?.start, other.started))
  // Windows names owners through qprocess, which not every edition has: checked where it is.
  const qprocess = platform === 'win32' && existsSync(path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'qprocess.exe'))
  if (platform !== 'win32' || qprocess) verdicts.push({ ok: self.user === null ? null : self.user === os.userInfo().username, what: `processes: its owner is this user (${self.user})` })
  else console.log('     owners: none (qprocess is not on this Windows)')
  return verdicts
}

await run(main, () => {
  other.child.kill()
  processes.stop()
  staying.stop()
  host?.stop()
})
