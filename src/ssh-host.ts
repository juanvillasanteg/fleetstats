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
import { LinuxProcessSampler, PASSWD_PATH, PROC_PATH, PROC_UPTIME_PATH } from './linux-processes.ts'
import {
  LinuxSystemReader,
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
  SYS_THERMAL_PATH
} from './linux-system.ts'
import { MacMemoryReader, SYSCTL_PATH, type ExecFile } from './mac-memory.ts'
import { MacSystemReader, OSASCRIPT_PATH, withDeadline, type StatFsAsync } from './mac-system.ts'
import type { LocalSample } from './model.ts'
import { MAX_PROCESSES, ProcessSampler, type ProcessTable, type SpawnTop, type TopChild } from './processes.ts'
import { LocalSampler, type CpuInfo, type OsSource } from './sampler.ts'
import type { Answer } from './ssh.ts'
import { linuxScript, macScript } from './ssh-scripts.ts'
import { isListed } from './start.ts'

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
export function hostFor(about: string): { script: (mark: string) => string; host: (link: HostLink) => Host } | null {
  const [system, name = '', release = '', machine = ''] = about.split(' ')
  const is = { name, release, arch: ARCH[machine] ?? machine }
  if (system === 'Linux') return { script: (mark) => linuxScript(mark, /microsoft/i.test(release)), host: (link) => new LinuxHost(link, is) }
  if (system === 'Darwin') return { script: macScript, host: (link) => new MacHost(link, is) }
  return null
}

type Is = { name: string; release: string; arch: string }

/** The processors `uname` names otherwise than Node does. */
const ARCH: Record<string, string> = { x86_64: 'x64', amd64: 'x64', i686: 'ia32', i386: 'ia32', aarch64: 'arm64', armv7l: 'arm', armv6l: 'arm', ppc64le: 'ppc64' }

/** A program's answer, network included, is waited for at least this long. */
const PROGRAM_DEADLINE_MS = 5_000
/** nvidia-smi answers a question asked over a network within this, or it had to wake the driver. */
const GPU_QUICK_MS = 1_000
/** PowerShell takes seconds to start, more on a busy machine. */
const POWERSHELL_DEADLINE_MS = 25_000
const MAC_HELPER_DEADLINE_MS = 5_000
/** A Mac works out when it started from its clock, which is set right now and then. */
const BOOT_MARGIN_MS = 60_000
/** The most a list of processes may hold: 500 bytes for each of the most that are kept. */
const LIST_MAX = 500 * MAX_PROCESSES
/** Whose a process is and what it runs are asked once, and of every one again after this long:
 *  a process can change both. */
const WHO_MAX_AGE_MS = 60_000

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

/** The questions that bring files, each asked when its first path is wanted and answering for the
 *  others: a reader looks at that one first, and at the rest as it goes. */
const FILES: readonly (readonly [question: string, ...paths: string[]])[] = [
  ['route', PROC_NET_ROUTE_PATH, PROC_NET_IPV6_ROUTE_PATH],
  ['disk', SYS_BLOCK_PATH, PROC_DISKSTATS_PATH],
  ['mounts', PROC_MOUNTINFO_PATH, PROC_MOUNTS_PATH],
  ['gpu', SYS_DRM_PATH, NVIDIA_VERSION_PATH, NVIDIA_GPUS_PATH, SYS_PCI_DEVICES_PATH, '/usr/lib/wsl/lib'],
  ['temp', SYS_HWMON_PATH, SYS_THERMAL_PATH],
  ['battery', SYS_POWER_SUPPLY_PATH]
]

/** `cpu<N>` in /proc/stat, as `os.cpus()` gives it: user, nice, system, idle and interrupts, in ms. */
export function parseCpus(text: string | null, model: string): CpuInfo[] {
  return [...(text ?? '').matchAll(/^cpu\d+ (\d+) (\d+) (\d+) (\d+) \d+ (\d+)/gm)].map((found) => {
    const [user, nice, sys, idle, irq] = found.slice(1).map((ticks) => Number(ticks) * 10) as [number, number, number, number, number]
    return { model, times: { user, nice, sys, idle, irq } }
  })
}

type Who = { uid: number | null; exe: string | null }

export class LinuxHost implements Host {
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
  /** The processes of the last list by their id: a line of /proc/<pid>/stat, and whose it is. */
  private processes = new Map<number, string>()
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
    const space = spaceOf(this.link)
    const readFile = (path: string): Promise<string | null> => this.readFile(path)
    const readDir = (path: string): Promise<string[] | null> => this.readDir(path)
    const system = new LinuxSystemReader({
      platform: 'linux',
      readFile,
      readDir,
      exec: programsOf(this.link),
      hostTemp: (question = 'temp') => this.link.askHelper(question, POWERSHELL_DEADLINE_MS),
      mono,
      statfs: space,
      statfsAsync: space,
      gpuQuickMs: GPU_QUICK_MS
    })
    const memory = (key: string): number => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(this.now.file('/proc/meminfo') ?? '')?.[1] ?? Number.NaN) * 1024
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
      readDir,
      readPageBytes: async () => this.pageBytes,
      statUid: async (path) => this.who.get(pidOf(path))?.uid ?? null,
      readLink: async (path) => this.who.get(pidOf(path))?.exe ?? null,
      mono,
      cores: () => source.cpus().length
    })
  }

  async read(processes: boolean, watched: boolean): Promise<{ sample: LocalSample; table: ProcessTable | null }> {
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
      this.pageBytes = Number(/(\d+) kB/.exec(known.file('/proc/self/smaps') ?? '')?.[1] ?? 4) * 1024
    }
    const [table] = await Promise.all([processes ? this.list.publishTable() : null, this.sampler.prepare(watched)])
    return { sample: this.sampler.sample(), table }
  }

  disconnected(): void {}

  private async readFile(path: string): Promise<string | null> {
    const process = /^\/proc\/(\d+)\/stat$/.exec(path)
    if (process) return this.processes.get(Number(process[1])) ?? null
    if (path === PASSWD_PATH) return (await this.link.ask('users'))?.text ?? null
    if (path === PROC_OSRELEASE_PATH) return this.is.release
    if (path === PROC_UPTIME_PATH) return this.uptime
    return this.now.file(path) ?? (await this.answerWith(path))?.file(path) ?? null
  }

  private async readDir(path: string): Promise<string[] | null> {
    if (path === PROC_PATH) return this.listProcesses()
    return (await this.answerWith(path))?.dir(path) ?? null
  }

  /** The answer that has `path` in it: asked for now when it is the first of its question. */
  private answerWith(path: string): Promise<HostFiles> | undefined {
    const files = FILES.find(([, ...paths]) => paths.some((held) => path === held || path.startsWith(`${held}/`)))
    if (!files) return undefined
    const [question, first] = files
    if (path === first) this.answers.set(question, this.link.ask(question).then((answer) => new HostFiles(answer?.text)))
    return this.answers.get(question)
  }

  /** The ids of the processes there are, once what each is has been read, and whose it is. */
  private async listProcesses(): Promise<string[] | null> {
    const answer = await this.link.ask('processes', LIST_MAX)
    if (!answer) return null
    this.uptime = new HostFiles(answer.text).file(PROC_UPTIME_PATH)
    this.processes = new Map()
    const keys = new Map<number, string>()
    for (const line of answer.text.split('\n')) {
      const found = /^(\d{1,10}) (\(.*\)) ([A-Za-z]) (\d+) (\d+ \d+) (\d+) (\d+ \d+)$/.exec(line)
      if (!found) continue
      const [, pid, name, state, parent, used, start, size] = found
      // As /proc/<pid>/stat has it, with nothing where the host left out what is not used.
      this.processes.set(Number(pid), `${pid} ${name} ${state} ${parent}${' 0'.repeat(9)} ${used}${' 0'.repeat(6)} ${start} ${size}`)
      keys.set(Number(pid), `${start} ${name}`)
    }
    const all = performance.now() - this.whoAt >= WHO_MAX_AGE_MS
    if (all) this.whoAt = performance.now()
    const known = new Map([...this.who].filter(([pid, { key }]) => !all && keys.get(pid) === key))
    const asked = [...keys.keys()].filter((pid) => !known.has(pid))
    if (asked.length > 0) {
      const found = parseWho((await this.link.ask(`who ${asked.join(' ')}`, LIST_MAX))?.text ?? '')
      for (const pid of asked) known.set(pid, { uid: null, exe: null, ...found.get(pid), key: keys.get(pid)! })
    }
    this.who = known
    return [...this.processes.keys()].map(String)
  }
}

const pidOf = (path: string): number => Number(/^\/proc\/(\d+)/.exec(path)?.[1])

/** `ls -ldn <pid>… <pid>/exe…`: whose each process is and what it runs, `/<name>` without the
 *  directory, which the host leaves out. */
export function parseWho(text: string): Map<number, Who> {
  const all = new Map<number, Who>()
  for (const line of text.split('\n')) {
    const found = /^[dl]\S*\s+\d+\s+(\d{1,10})\s.*?\s(\d{1,10})(?:\/exe(?: -> (\/.*))?)?$/.exec(line)
    if (!found) continue
    const one = all.get(Number(found[2])) ?? { uid: null, exe: null }
    if (line.startsWith('d')) one.uid = Number(found[1])
    else one.exe = found[3] ?? null
    all.set(Number(found[2]), one)
  }
  return all
}

// --- Mac -----------------------------------------------------------------------------------------

export const MAC_ONCE_ARGS = ['-n', 'hw.logicalcpu', 'hw.memsize', 'kern.boottime', 'machdep.cpu.brand_string'] as const

/** What MAC_HELPER_SCRIPT answers to `now`: when, the load, and each core's time busy and idle. */
export function parseMacNow(text: string | null): { at: number; load: number[]; cores: { busy: number; idle: number }[] } | null {
  const [word, at, one, five, fifteen, ...cores] = (text ?? '').split(' ')
  if (word !== 'now' || !/^\d{13}$/.test(at ?? '') || cores.length === 0 || !cores.every((core) => /^[0-9a-z]{1,8}\.[0-9a-z]{1,8}$/.test(core))) return null
  return {
    at: Number(at),
    load: [one, five, fifteen].map(Number),
    cores: cores.map((core) => {
      const [busy, idle] = core.split('.').map((ticks) => Number.parseInt(ticks, 36) * 10)
      return { busy: busy!, idle: idle! }
    })
  }
}

export class MacHost implements Host {
  private readonly link: HostLink
  private readonly is: Is
  private readonly programs: ExecFile
  private now: ReturnType<typeof parseMacNow> = null
  /** The host's clock when it gave `now` (this computer's without one), and when that came. */
  private stamp = 0
  private stampedAt = 0
  private known: { cores: number; memory: number; bootedAt: number; model: string } | null = null
  private readers: { sampler: LocalSampler; list: ProcessSampler } | null = null
  /** When it started, as last known. */
  private bootedAt = 0

  constructor(link: HostLink, is: Is) {
    this.link = link
    this.is = is
    const programs = programsOf(link)
    // The temperatures are the helper's: starting `osascript` for each reading costs far more.
    this.programs = async (file, args, options) => {
      if (file !== OSASCRIPT_PATH) return programs(file, args, options)
      const answer = await link.askHelper(`temps ${args.at(-1)}`, MAC_HELPER_DEADLINE_MS)
      return { error: answer === null ? new Error('no helper') : null, stdout: (answer ?? '').replace(/^temps /, '') }
    }
  }

  private begin(known: NonNullable<MacHost['known']>): NonNullable<MacHost['readers']> {
    const space = spaceOf(this.link)
    const sampler: LocalSampler = new LocalSampler(
      {
        cpus: () => (this.now?.cores ?? []).map(({ busy, idle }) => ({ model: known.model, times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } })),
        totalmem: () => known.memory,
        // Not read: what a Mac has free says little, and its own reading of the memory is used.
        freemem: () => 0,
        loadavg: () => this.now?.load ?? [],
        uptime: () => (this.stamp - (this.known ?? known).bootedAt) / 1000,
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
        statfs: space,
        statfsAsync: space,
        cpuModel: known.model,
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
      firstSampleWaitMs: 0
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
      this.known = { cores: Number(cores), memory: Number(memory), bootedAt, model: model?.trim() ?? '' }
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

  /** `top` on the host. Its lines come one by one, and are handed on when no more do: a sample cut
   *  in two by the network would lose its second half. */
  private readonly top: SpawnTop = (_file, args) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), kill: () => true })
    let lines = ''
    let quiet: ReturnType<typeof setTimeout> | undefined
    this.link.listenTop((line) => {
      lines = lines.length < LIST_MAX ? `${lines}${line}\n` : ''
      clearTimeout(quiet)
      quiet = setTimeout(() => {
        child.stdout.emit('data', lines)
        lines = ''
      }, TOP_QUIET_MS)
    })
    child.kill = () => {
      clearTimeout(quiet)
      this.link.listenTop(null)
      void this.link.ask('top off')
      return true
    }
    void this.link.ask(`top ${args[args.indexOf('-s') + 1]}`).then((answer) => {
      if (!answer) child.emit('exit', 1, null)
    })
    return child as unknown as TopChild
  }
}

/** How long `top` has to be quiet for its sample to be whole, over a slow network. */
const TOP_QUIET_MS = 1_000
