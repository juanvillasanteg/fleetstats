// A host read over SSH, with the readers this computer uses for itself: LinuxSystemReader and
// LinuxProcessSampler, or their Mac ones. They decide what is read and when, and understand it;
// here their files and programs are the host's, asked for over the connection (src/ssh.ts), with
// the questions that src/ssh-scripts.ts answers.
//
// Many small files are asked for in one question, so that a reading takes two trips over the
// network and not one for each file.
//
// Rates are worked out on the host's own clock, read beside its counters: over a network, the time
// between two answers is not the time between two readings.
import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { readCoreGroups } from './core-groups.ts'
import { CLOCK_TICKS_PER_SECOND, exeName, FALLBACK_PAGE_BYTES, LinuxProcessSampler, PASSWD_PATH, PROC_UPTIME_PATH, type FoundProcess, type ProcStat } from './linux-processes.ts'
import {
  isWslRelease,
  LinuxSystemReader,
  meminfoBytes,
  NVIDIA_GPUS_PATH,
  NVIDIA_VERSION_PATH,
  PROC_DISKSTATS_PATH,
  PROC_MOUNTINFO_PATH,
  PROC_MOUNTS_PATH,
  PROC_NET_IPV6_ROUTE_PATH,
  PROC_NET_ROUTE_PATH,
  PROC_OSRELEASE_PATH,
  SYS_BLOCK_PATH,
  SYS_DRM_PATH,
  SYS_HWMON_PATH,
  SYS_PCI_DEVICES_PATH,
  SYS_POWER_SUPPLY_PATH,
  SYS_THERMAL_PATH,
  WSL_HOST_TEMP_TIMEOUT_MS,
  WSL_LIB_PATH
} from './linux-system.ts'
import { MacMemoryReader, SYSCTL_PATH, type ExecFile } from './mac-memory.ts'
import { MacSystemReader, withDeadline, type StatFsAsync } from './mac-system.ts'
import type { LocalSample } from './model.ts'
import { MAX_PROCESSES, ProcessSampler, type ProcessTable, type SpawnTop, type TopChild } from './processes.ts'
import { LocalSampler, type CpuInfo, type OsSource } from './sampler.ts'
import { linuxScript, MAC_SCRIPT } from './ssh-scripts.ts'
import { isListed } from './start.ts'

/** What a host prints for a question, and how what printed it ended. */
export type Answer = { text: string; status: number }

/** What a host is asked through, whichever connection is open. Null: there is no answer. */
export interface HostLink {
  ask(question: string, max?: number): Promise<Answer | null>
  askHelper(question: string, deadlineMs: number): Promise<string | null>
  /** Hands on what `top` says from now on, a line at a time. */
  listenTop(listener: ((line: string) => void) | null): void
}

export interface Host {
  read(processes: boolean, watched: boolean): Promise<{ sample: LocalSample; table: ProcessTable | null }>
  /** The connection has ended: nothing of it is running on the host. */
  disconnected(): void
}

/** How to read a host that says it is `about` (`uname -snrm`); null for a system nothing reads. */
export function hostFor(about: string): { script: string; host: (link: HostLink) => Host } | null {
  const [system, name = '', release = '', machine = ''] = about.split(' ')
  const is = { name, release, arch: ARCH[machine] ?? machine }
  if (system === 'Linux') return { script: linuxScript(isWslRelease(release)), host: (link) => new LinuxHost(link, is) }
  if (system === 'Darwin') return { script: MAC_SCRIPT, host: (link) => new MacHost(link, is) }
  return null
}

type Is = { name: string; release: string; arch: string }

/** The processors `uname` names otherwise than Node does. */
const ARCH: Record<string, string> = { x86_64: 'x64', amd64: 'x64', i686: 'ia32', i386: 'ia32', aarch64: 'arm64', armv7l: 'arm', armv6l: 'arm', ppc64le: 'ppc64' }

/** A program's answer, network included, is waited for at least this long. */
const PROGRAM_DEADLINE_MS = 5_000
/** nvidia-smi answers a question asked over a network within this, or it had to wake the driver. */
const GPU_QUICK_OVER_SSH_MS = 1_000
const MAC_HELPER_DEADLINE_MS = 5_000
/** A Mac works out when it started from its clock, which is set right now and then. */
const BOOT_MARGIN_MS = 60_000
/** How long `top` has to be quiet for its sample to be whole: one cut in two by the network would
 *  lose its second half. */
const TOP_QUIET_OVER_SSH_MS = 1_000
/** The most a list of processes may hold: 500 bytes for each of the most that are kept. */
const LIST_MAX = 500 * MAX_PROCESSES
/** Whose a process is and what it runs are asked once, and of every one again after this long:
 *  a process can change both. */
const WHO_MAX_AGE_MS = 5 * 60_000

/** The programs src/programs.ts lists, run on the host. One of its words cannot have a space. */
function programsOf(link: HostLink): ExecFile {
  return async (file, args, options) => {
    const words = [file, ...args]
    if (!isListed(file, args) || words.some((word) => word === '' || /\s/.test(word))) return { error: new Error(`${file} was not asked for`), stdout: '' }
    const got = await withDeadline(link.ask(words.join(' '), options.maxBuffer), Math.max(options.timeout, PROGRAM_DEADLINE_MS))
    if (!got.done || !got.value) return { error: Object.assign(new Error(`${file} did not answer`), { killed: true }), stdout: '' }
    const { text, status } = got.value
    return { error: status === 0 ? null : Object.assign(new Error(`${file} ended with ${status}`), { code: status }), stdout: text }
  }
}

/** A volume's size and what is free of it, from `df -Pk <path>`: its last line, counted from the
 *  right, because the name of a device can have spaces. */
export function parseDf(text: string): { bsize: number; blocks: number; bavail: number } | null {
  const found = /\s(\d{1,15})\s+\d+\s+(\d{1,15})\s+(?:\d+%|-)\s+\/.*$/.exec(text.trimEnd().split('\n').at(-1) ?? '')
  return found ? { bsize: 1024, blocks: Number(found[1]), bavail: Number(found[2]) } : null
}

const spaceOf = (link: HostLink): StatFsAsync => async (path) => parseDf((await link.ask(`df ${path}`))?.text ?? '')

// --- Linux ---------------------------------------------------------------------------------------

/** The files in an answer, by their path, as linuxScript gives them. */
export class HostFiles {
  private readonly files = new Map<string, string>()

  constructor(text = '') {
    for (const line of text.split('\n')) {
      const found = /^=(\/[^\t]*)\t(.*)$/.exec(line) ?? /^(\/[^:]*):(.*)$/.exec(line)
      if (found) this.files.set(found[1]!, `${this.files.get(found[1]!) ?? ''}${found[2]}\n`)
    }
  }

  file(path: string): string | null {
    return this.files.get(path) ?? null
  }

  /** The names in a directory, as far as the answer shows them. */
  dir(path: string): string[] | null {
    const names = new Set<string>()
    for (const file of this.files.keys()) if (file.startsWith(`${path}/`)) names.add(file.slice(path.length + 1).split('/')[0]!)
    return names.size > 0 || this.files.has(path) ? [...names] : null
  }
}

/** The questions that bring files, and where those are. Each is asked once a reading at most, when
 *  the first of its paths is wanted. */
const FILES: readonly (readonly [question: string, ...paths: string[]])[] = [
  ['route', PROC_NET_ROUTE_PATH, PROC_NET_IPV6_ROUTE_PATH],
  ['disk', SYS_BLOCK_PATH, PROC_DISKSTATS_PATH],
  ['mounts', PROC_MOUNTINFO_PATH, PROC_MOUNTS_PATH],
  ['gpu', SYS_DRM_PATH, NVIDIA_VERSION_PATH, NVIDIA_GPUS_PATH, SYS_PCI_DEVICES_PATH, WSL_LIB_PATH],
  ['temp', SYS_HWMON_PATH, SYS_THERMAL_PATH],
  ['battery', SYS_POWER_SUPPLY_PATH]
]

const MS_PER_TICK = 1000 / CLOCK_TICKS_PER_SECOND

/** `cpu<N>` in /proc/stat, as `os.cpus()` gives it: user, nice, system, idle and interrupts, in ms. */
export function parseCpus(text: string | null, model: string): CpuInfo[] {
  return [...(text ?? '').matchAll(/^cpu\d+ (\d+) (\d+) (\d+) (\d+) \d+ (\d+)/gm)].map((found) => {
    const [user, nice, sys, idle, irq] = found.slice(1).map((ticks) => Number(ticks) * MS_PER_TICK) as [number, number, number, number, number]
    return { model, times: { user, nice, sys, idle, irq } }
  })
}

/** A line of `processes`: `<pid> (<name>) <state> <parent> <user time> <system time> <start>
 *  <address space> <resident pages>`, as /proc/<pid>/stat has them. */
export function parseProcessLine(line: string): ProcStat | null {
  const found = /^(\d{1,10}) \((.*)\) ([A-Za-z]) (\d{1,10}) (\d{1,16}) (\d{1,16}) (\d{1,16}) (\d{1,20}) (\d{1,16})$/.exec(line)
  if (!found) return null
  const [ppid, user, system, startTicks, vsize, rssPages] = found.slice(4).map(Number) as [number, number, number, number, number, number]
  const cpuTicks = user + system
  if (![cpuTicks, startTicks, rssPages].every(Number.isSafeInteger)) return null
  return { pid: Number(found[1]), comm: found[2]!, state: found[3]!, ppid, cpuTicks, startTicks, vsize, rssPages }
}

type Who = Pick<FoundProcess, 'uid' | 'exe'>

class LinuxHost implements Host {
  private readonly link: HostLink
  private readonly is: Is
  /** What every reading brings: /proc/stat, meminfo, loadavg, uptime and net/dev. */
  private now = new HostFiles()
  /** The host's uptime when it gave `now`, in ms, and when that came here. */
  private stamp = 0
  private stampedAt = performance.now()
  private readonly answers = new Map<string, Promise<HostFiles>>()
  private model = ''
  private pageBytes: number | null = null
  /** /proc/uptime as last read: with every reading, and again after a list of processes. */
  private uptime: string | null = null
  /** Whose each process of the last list is and what it runs; `key` tells it from another with the
   *  same id. */
  private who = new Map<number, Who & { key: string }>()
  private whoAt = Number.NEGATIVE_INFINITY
  private sampler!: LocalSampler
  private list!: LinuxProcessSampler

  constructor(link: HostLink, is: Is) {
    this.link = link
    this.is = is
    this.begin()
  }

  /** New readers, which know nothing yet: at the start, and when the host has started again. */
  private begin(): void {
    this.now = new HostFiles()
    const mono = (): number => this.stamp + (performance.now() - this.stampedAt)
    const readFile = (path: string): Promise<string | null> => this.readFile(path)
    const readDir = (path: string): Promise<string[] | null> => this.readDir(path)
    const system = new LinuxSystemReader({
      platform: 'linux',
      readFile,
      readDir,
      exec: programsOf(this.link),
      hostTemp: (question = 'temp') => this.link.askHelper(question, WSL_HOST_TEMP_TIMEOUT_MS),
      mono,
      statfs: spaceOf(this.link),
      gpuQuickMs: GPU_QUICK_OVER_SSH_MS
    })
    const memory = (key: string): number => meminfoBytes(this.now.file('/proc/meminfo'), key)
    const source: OsSource = {
      cpus: () => parseCpus(this.now.file('/proc/stat'), this.model),
      totalmem: () => memory('MemTotal'),
      freemem: () => memory('MemAvailable') || memory('MemFree'),
      loadavg: () => (this.now.file('/proc/loadavg') ?? '').split(' ').slice(0, 3).map(Number),
      uptime: () => this.stamp / 1000,
      hostname: () => this.is.name,
      platform: () => 'linux',
      arch: () => this.is.arch,
      release: () => this.is.release,
      now: Date.now
    }
    // Its cores are counted over the host's own time, exactly: the counters and the uptime are
    // read together.
    this.sampler = new LocalSampler(source, null, () => this.stamp, {}, system)
    this.list = new LinuxProcessSampler({
      platform: 'linux',
      readFile,
      readProcesses: () => this.readProcesses(),
      readPageBytes: async () => this.pageBytes,
      mono,
      cores: () => source.cpus().length
    })
  }

  async read(processes: boolean, watched: boolean): Promise<{ sample: LocalSample; table: ProcessTable | null }> {
    this.answers.clear()
    const once = this.pageBytes === null ? this.link.ask('once') : null
    const now = await this.link.ask('now')
    const files = new HostFiles(now?.text)
    this.uptime = files.file(PROC_UPTIME_PATH)
    const uptime = Number(/^[\d.]+/.exec(this.uptime ?? '')?.[0] ?? Number.NaN) * 1000
    if (!Number.isFinite(uptime) || parseCpus(files.file('/proc/stat'), '').length === 0) throw new Error('the host gave no reading')
    if (uptime < this.stamp) this.begin()
    this.now = files
    this.stamp = uptime
    this.stampedAt = performance.now()
    if (once) {
      const known = new HostFiles((await once)?.text)
      this.model = /:\s*(.+)/.exec(known.file('/proc/cpuinfo') ?? '')?.[1]?.trim() ?? ''
      const kib = /(\d+) kB/.exec(known.file('/proc/self/smaps') ?? '')?.[1]
      this.pageBytes = kib ? Number(kib) * 1024 : FALLBACK_PAGE_BYTES
    }
    const [table] = await Promise.all([processes ? this.list.publishTable() : null, this.sampler.prepare(watched)])
    return { sample: this.sampler.sample(), table }
  }

  disconnected(): void {}

  private async readFile(path: string): Promise<string | null> {
    if (path === PASSWD_PATH) return (await this.link.ask('users'))?.text ?? null
    if (path === PROC_OSRELEASE_PATH) return this.is.release
    if (path === PROC_UPTIME_PATH) return this.uptime
    return this.now.file(path) ?? (await this.answerWith(path))?.file(path) ?? null
  }

  private async readDir(path: string): Promise<string[] | null> {
    return (await this.answerWith(path))?.dir(path) ?? null
  }

  /** The answer that has `path` in it. */
  private answerWith(path: string): Promise<HostFiles> | undefined {
    const question = FILES.find(([, ...roots]) => roots.some((root) => path === root || path.startsWith(`${root}/`)))?.[0]
    if (!question) return undefined
    let answer = this.answers.get(question)
    if (!answer) this.answers.set(question, (answer = this.link.ask(question).then((got) => new HostFiles(got?.text))))
    return answer
  }

  private async readProcesses(): Promise<FoundProcess[] | null> {
    const answer = await this.link.ask('processes', LIST_MAX)
    if (!answer) return null
    this.uptime = new HostFiles(answer.text).file(PROC_UPTIME_PATH)
    const stats = answer.text.split('\n').flatMap((line) => parseProcessLine(line) ?? [])
    const keyOf = (stat: ProcStat): string => `${stat.startTicks} ${stat.comm}`
    const all = performance.now() - this.whoAt >= WHO_MAX_AGE_MS
    if (all) this.whoAt = performance.now()
    const who = new Map<number, Who & { key: string }>()
    const unknown: ProcStat[] = []
    for (const stat of stats) {
      const known = this.who.get(stat.pid)
      if (!all && known?.key === keyOf(stat)) who.set(stat.pid, known)
      else unknown.push(stat)
    }
    if (unknown.length > 0) {
      const found = parseWho((await this.link.ask(`who ${unknown.map(({ pid }) => pid).join(' ')}`, LIST_MAX))?.text ?? '')
      // One there was no answer for is asked again with the next list.
      for (const stat of unknown) who.set(stat.pid, { uid: null, exe: null, ...found.get(stat.pid), key: found.has(stat.pid) ? keyOf(stat) : '' })
    }
    this.who = who
    return stats.map((stat) => ({ stat, ...who.get(stat.pid)! }))
  }
}

/** `ls -ldn <pid>… <pid>/exe…`: whose each process is, and the name of what it runs. The host
 *  leaves out the folder it is in. */
export function parseWho(text: string): Map<number, Who> {
  const all = new Map<number, Who>()
  for (const line of text.split('\n')) {
    const found = /^[dl]\S*\s+\d+\s+(\d{1,10})\s.*?\s(\d{1,10})(?:\/exe(?: -> (\/.*))?)?$/.exec(line)
    if (!found) continue
    const one = all.get(Number(found[2])) ?? { uid: null, exe: null }
    if (line.startsWith('d')) one.uid = Number(found[1])
    else one.exe = exeName(found[3])
    all.set(Number(found[2]), one)
  }
  return all
}

// --- Mac -----------------------------------------------------------------------------------------

const MAC_ONCE_ARGS = ['-n', 'hw.logicalcpu', 'hw.memsize', 'kern.boottime', 'machdep.cpu.brand_string'] as const

/** What MAC_HELPER_SCRIPT answers to `now`: when, the load, and each core's time busy and idle. */
export function parseMacNow(text: string | null): { at: number; load: number[]; cores: { busy: number; idle: number }[] } | null {
  const [word, at, one, five, fifteen, ...cores] = (text ?? '').split(' ')
  if (word !== 'now' || !/^\d{13}$/.test(at ?? '') || cores.length === 0 || !cores.every((core) => /^[0-9a-z]{1,8}\.[0-9a-z]{1,8}$/.test(core))) return null
  return {
    at: Number(at),
    load: [one, five, fifteen].map(Number),
    cores: cores.map((core) => {
      const [busy, idle] = core.split('.').map((ticks) => Number.parseInt(ticks, 36) * MS_PER_TICK)
      return { busy: busy!, idle: idle! }
    })
  }
}

class MacHost implements Host {
  private readonly link: HostLink
  private readonly is: Is
  private readonly programs: ExecFile
  /** What the helper said last. */
  private now: ReturnType<typeof parseMacNow> = null
  /** The host's clock when it gave `now` (this computer's without one), and when that came. */
  private stamp = 0
  private stampedAt = 0
  private known: { cores: number; memory: number; model: string } | null = null
  private readers: { sampler: LocalSampler; list: ProcessSampler } | null = null
  /** When it started, as last known. */
  private bootedAt = 0

  constructor(link: HostLink, is: Is) {
    this.link = link
    this.is = is
    this.programs = programsOf(link)
  }

  private begin(known: NonNullable<MacHost['known']>): NonNullable<MacHost['readers']> {
    const sampler: LocalSampler = new LocalSampler(
      {
        cpus: () => (this.now?.cores ?? []).map(({ busy, idle }) => ({ model: known.model, times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } })),
        totalmem: () => known.memory,
        // Not read: what a Mac has free says little, and its own reading of the memory is used.
        freemem: () => 0,
        loadavg: () => this.now?.load ?? [],
        uptime: () => (this.stamp - this.bootedAt) / 1000,
        hostname: () => this.is.name,
        platform: () => 'darwin',
        arch: () => this.is.arch,
        release: () => this.is.release,
        availableParallelism: () => known.cores,
        now: () => this.stamp
      },
      new MacMemoryReader({ platform: 'darwin', exec: this.programs, osTotal: () => known.memory }),
      undefined,
      {},
      new MacSystemReader({
        platform: 'darwin',
        exec: this.programs,
        mono: () => this.stamp,
        statfs: spaceOf(this.link),
        cpuModel: known.model,
        // Starting `osascript` for each would cost far more: the helper is one already.
        temps: async (keys) => (await this.link.askHelper(`temps ${keys}`, MAC_HELPER_DEADLINE_MS))?.replace(/^temps /, '') ?? null,
        volumeName: async () => (await this.link.ask('volume'))?.text.split('\n')[0] || null,
        heavyAllowed: () => sampler.latest()?.macMemory?.pressure !== 'critical'
      })
    )
    const list = new ProcessSampler({
      platform: 'darwin',
      exec: this.programs,
      spawnTop: this.top,
      wall: () => Math.round(this.stamp + (performance.now() - this.stampedAt)),
      cores: () => known.cores,
      firstSampleWaitMs: 0,
      topQuietMs: TOP_QUIET_OVER_SSH_MS
    })
    void readCoreGroups('darwin', known.cores, (file, args, options, done) => {
      void this.programs(file, args, { ...options, maxBuffer: 1024 }).then(({ error, stdout }) => done(error, stdout))
    }).then((groups) => sampler.setCoreGroups(groups))
    return { sampler, list }
  }

  async read(processes: boolean, watched: boolean): Promise<{ sample: LocalSample; table: ProcessTable | null }> {
    const once = this.known ? null : this.programs(SYSCTL_PATH, MAC_ONCE_ARGS, { timeout: 0, maxBuffer: 4_096 })
    const now = parseMacNow(await this.link.askHelper('now', MAC_HELPER_DEADLINE_MS))
    this.stamp = now?.at ?? Date.now()
    this.stampedAt = performance.now()
    if (once) {
      const [cores, memory, booted, model] = (await once).stdout.split('\n')
      const bootedAt = Number(/\bsec = (\d{1,12})/.exec(booted ?? '')?.[1]) * 1000
      if (!(Number(cores) > 0) || !(Number(memory) > 0) || !(bootedAt > 0)) throw new Error('the host gave no reading')
      // Started again, or another clock: the readers begin with nothing.
      if (Math.abs(bootedAt - this.bootedAt) > BOOT_MARGIN_MS) this.readers = null
      this.bootedAt = bootedAt
      this.known = { cores: Number(cores), memory: Number(memory), model: model?.trim() ?? '' }
    }
    if (!this.readers) {
      // They take what there is as the reading before, and there is none.
      this.now = null
      this.readers = this.begin(this.known!)
    }
    this.now = now
    const { sampler, list } = this.readers
    const [table] = await Promise.all([processes ? this.listWith(list, watched) : null, sampler.prepare(watched)])
    const sample = sampler.sample()
    // Nothing at all answered: the connection is as good as gone.
    if (!this.now && !sample.macMemory) throw new Error('the host gave no reading')
    return { sample, table }
  }

  /** The memory and the energy of each process are what `top` says. One runs at a time: slowly for
   *  the list that is only kept, and faster while a panel shows it. */
  private listWith(list: ProcessSampler, watched: boolean): Promise<ProcessTable | null> {
    if (watched) list.setPublishing(false)
    else if (!list.fast.active) list.setPublishing(true)
    return watched ? list.localTable() : list.publishTable()
  }

  disconnected(): void {
    this.readers?.list.stop()
    // It may have started again when it is next read.
    this.known = null
  }

  /** `top` on the host. */
  private readonly top: SpawnTop = (_file, args) => {
    const stdout = new EventEmitter()
    const kill = (): boolean => {
      this.link.listenTop(null)
      void this.link.ask('top off')
      return true
    }
    const child = Object.assign(new EventEmitter(), { stdout, kill })
    this.link.listenTop((line) => stdout.emit('data', `${line}\n`))
    void this.link.ask(`top ${args[args.indexOf('-s') + 1]}`).then((answer) => {
      if (!answer) child.emit('exit', 1, null)
    })
    return child as unknown as TopChild
  }
}
