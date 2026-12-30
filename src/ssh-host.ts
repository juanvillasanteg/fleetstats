// A host read over SSH, with the readers this computer uses for itself: LinuxSystemReader and
// LinuxProcessSampler, or their Mac ones. They decide what is read and when, and understand it;
// here their files and programs are the host's, asked for over the connection (src/ssh.ts), with
// the questions that src/ssh-scripts.ts answers.
//
// Many small files are asked for in one question, and the questions are sent together, so that a
// reading waits for the network a few times and not once for each file: for the figures that come
// with every one, for what else is due, and for whose the new processes are.
//
// A host can be so busy that each program takes a second there. So what a reading cannot do without, the
// processor and the memory, is asked first, and each question has its time from when its turn comes. The
// rest is asked one at a time there, for the next reading not to wait behind it all. A reading is told
// with what has come, and the rest comes with another. What may take long and nobody waits for is asked
// between two readings.
//
// Rates are worked out on the host's own clock, read beside its counters: over a network, the time
// between two answers is not the time between two readings. A Mac says its time with its cores and with its
// processes: anything else is dated by the last time it said, and what has passed here since.
import { randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { AboutReader, inPieces } from './about.ts'
import { parseIpAddr, parseNwi } from './addresses.ts'
import { readCoreGroups } from './core-groups.ts'
import { DEVICE_TREE_MODEL_PATH, OS_RELEASE_PATHS, readLinuxAbout, SYS_DMI_PATH } from './linux-about.ts'
import { parseCpus } from './linux-cpus.ts'
import { CLOCK_TICKS_PER_SECOND, exeName, FALLBACK_PAGE_BYTES, LinuxProcessSampler, parseStatm, PASSWD_PATH, PROC_UPTIME_PATH, type FoundProcess, type ProcStat } from './linux-processes.ts'
import {
  BASE_PATHS,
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
  WSL_LIB_PATH,
  type AskWindows
} from './linux-system.ts'
import { isAppleChip, readMacAbout } from './mac-about.ts'
import { MacMemoryReader, SYSCTL_PATH, type ExecFile } from './mac-memory.ts'
import { MacSystemReader, withDeadline, type StatFsAsync } from './mac-system.ts'
import type { Adapter, LocalSample, MacMemory } from './model.ts'
import type { NvidiaGpu } from './nvidia-smi.ts'
import { MAX_PROCESSES, ProcessSampler, selectTop, type ProcessTable, type SpawnTop, type TopChild } from './processes.ts'
import { LocalSampler, PREPARE_DEADLINE_MS, type OsSource, type Watched } from './sampler.ts'
import { guestScript, linuxScript, MAC_SCRIPT, type MacOnce } from './ssh-scripts.ts'
import { isListed } from './start.ts'
import { BOOT_ID_PATH, PID_SPACE_PATH, wslIdOf } from './wsl-id.ts'

/** What a host prints for a question, and how what printed it ended. */
export type Answer = { text: string; status: number }

/** `ms`: how long the answer is waited for, from when its turn comes. `when`: it is asked after what a reading needs, and
 *  one at a time where the host is slow, for the next reading not to wait behind all of them. But
 *    'first'    is what a reading needs: how long those take says whether the host is slow
 *    'at once'  is what costs the host nothing, or somebody has asked for
 *    'idle'     waits until there is nothing else to answer, between two readings: nobody waits for it */
export type AskOptions = { max?: number; needed?: boolean; topic?: string; ms?: number; when?: 'first' | 'at once' | 'idle' }

/** What a host is asked through, whichever connection is open. Null: there is no answer. */
export interface HostLink {
  /** `max` is the most its answer may hold. One that has had no answer twice is left for a while,
   *  and so are those of the same `topic` (itself, if it does not say); but not one that is
   *  `needed` for any reading. */
  ask(question: string, options?: AskOptions): Promise<Answer | null>
  /** Whether any of its programs has answered after `since`, on the clock of this process. */
  hasSpoken(since: number): boolean
  /** `deadlineMs` is from when its turn comes too, and `when` as in `ask`. The Windows of a WSL answers it instead, while that
   *  is read too and is well. */
  askHelper(question: string, deadlineMs: number, when?: 'idle'): Promise<string | null>
  /** The Windows of a WSL, when that is read too. */
  readonly windows: Pick<WindowsBeside, 'hear'> | null
  /** Hands on what `top` says from now on, a line at a time. */
  listenTop(listener: ((line: string) => void) | null): void
}

/** The Windows of a WSL that is read too, over a connection of its own (src/ssh-windows.ts), as the reader of that WSL
 *  knows it. */
export interface WindowsBeside {
  /** Its PowerShell has answered, and has not failed since. Then it is the only one that the two need. */
  readonly isWell: boolean
  tell(question: string): Promise<string | null>
  /** What the WSL's own `nvidia-smi` has said, which is of the GPUs of that Windows. */
  hear(gpus: NvidiaGpu[]): void
}

export interface Host {
  /** Another each time that its readers begin with nothing, as when the host has started again. They count its
   *  GPUs anew then, as a worker that starts again does. */
  readonly run: string
  /** Tells by `by`, on the clock of this process, what has come by then if that is enough for a reading: the rest comes with
   *  another. The table is undefined when that is why it is not there, and null when there is none to be had. */
  read(processes: boolean, watched: Watched, by: number): Promise<{ sample: LocalSample; table: ProcessTable | null | undefined }>
  /** Its addresses now, which are in no sample; none when it does not say. */
  adapters(): Promise<Adapter[]>
  /** The connection has ended: nothing of it is running on the host. */
  disconnected(): void
}

/** How to read a host that says it is `about` (`uname -snrm`); null for a system nothing reads. `isGuest`: it is a WSL of the
 *  computer that reads it, which gives the rest of that computer by itself. `lends`: it can start a PowerShell of its
 *  Windows, for what only that one knows. */
export function hostFor(about: string, isGuest = false): { script: string; host: (link: HostLink) => Host; lends: boolean } | null {
  const [system, name = '', release = '', machine = ''] = about.split(' ')
  const is = { name, release, arch: ARCH.get(machine) ?? machine }
  const lends = system === 'Linux' && isWslRelease(release) && !isGuest
  if (system === 'Linux') return { script: isGuest ? guestScript() : linuxScript(lends), host: (link) => new LinuxHost(link, is, isGuest), lends }
  if (system === 'Darwin') return { script: MAC_SCRIPT, host: (link) => new MacHost(link, is), lends }
  return null
}

export const newRun = (): string => randomBytes(4).toString('hex')

type Is = { name: string; release: string; arch: string }

/** The processors that `uname`, or Windows, names otherwise than Node does. */
export const ARCH = new Map([['x86_64', 'x64'], ['amd64', 'x64'], ['i686', 'ia32'], ['i386', 'ia32'], ['x86', 'ia32'], ['aarch64', 'arm64'], ['armv7l', 'arm'], ['armv6l', 'arm'], ['ppc64le', 'ppc64']])

/** A program's answer, network included, is waited for at least this long once its turn has come. */
const PROGRAM_DEADLINE_MS = 5_000
/** nvidia-smi, the battery and a Mac's GPU and sensors answer a question asked over a network within this, or it is
 *  not a quick one. */
const QUICK_OVER_SSH_MS = 1_000
const MAC_HELPER_DEADLINE_MS = 5_000
/** A Mac none of whose programs has answered for this long is as good as gone: the wait for its helper, and for the rest. */
const GONE_MS = MAC_HELPER_DEADLINE_MS + PREPARE_DEADLINE_MS
/** So long that a reader's own limit never comes first: it would count the wait for a turn too, and each question or its
 *  connection, and the whole reading, have a limit already. */
const LIMITED_ALREADY_MS = 60_000
/** A Mac works out when it started from its clock, which is set right now and then. */
const BOOT_MARGIN_MS = 60_000
/** How long `top` has to be quiet for its sample to be whole: one cut in two by the network would
 *  lose its second half. */
const TOP_QUIET_OVER_SSH_MS = 1_000
/** The most a list of processes may hold, at some 100 bytes each: far more of them than are kept,
 *  so that nobody can hide one behind many. */
const LIST_MAX = 8 * 1024 * 1024
/** Whose a process is and what it runs are asked once. Its owner can change, so that is asked again of
 *  all of them after this long: it is one `ls`. What it runs can cost a program for each, and is not:
 *  when that changes, so does the name the kernel has for it, and it is taken for a new one. */
const OWNERS_MAX_AGE_MS = 5 * 60_000

/** The programs src/programs.ts lists, run on the host. One of its words cannot have a space. */
function programsOf(link: HostLink, options: Pick<AskOptions, 'needed' | 'when'> = {}): ExecFile {
  return async (file, args, { timeout, maxBuffer }) => {
    const words = [file, ...args]
    if (!isListed(file, args) || words.some((word) => word === '' || /\s/.test(word))) return { error: new Error(`${file} was not asked for`), stdout: '' }
    const got = await link.ask(words.join(' '), { max: maxBuffer, ms: Math.max(timeout, PROGRAM_DEADLINE_MS), ...options })
    if (!got) return { error: Object.assign(new Error(`${file} did not answer`), { killed: true }), stdout: '' }
    const { text, status } = got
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

/** What comes of `promise` by then; undefined if nothing has. */
async function inTime<T>(promise: Promise<T>, by: number): Promise<T | undefined> {
  const got = await withDeadline(promise, Math.max(0, by - performance.now()))
  return got.done ? got.value : undefined
}

// --- Linux ---------------------------------------------------------------------------------------

/** The most files taken from one answer: far more than any computer has of what is read, and few
 *  enough to look through all of them many times. */
const FILES_MAX = 10_000

/** The files in an answer, by their path, as linuxScript gives them. */
export class HostFiles {
  private readonly files = new Map<string, string>()

  constructor(text = '') {
    for (const line of text.split('\n')) {
      const found = /^=(\/[^\t]*)\t(.*)$/s.exec(line) ?? /^(\/[^:]*):(.*)$/s.exec(line)
      if (!found) continue
      const before = this.files.get(found[1]!)
      if (before !== undefined || this.files.size < FILES_MAX) this.files.set(found[1]!, `${before ?? ''}${found[2]}\n`)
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
  ['battery', SYS_POWER_SUPPLY_PATH],
  ['base', ...BASE_PATHS],
  ['about', ...OS_RELEASE_PATHS, SYS_DMI_PATH, DEVICE_TREE_MODEL_PATH]
]

/** What a WSL has of the computer that its Windows is on: a WSL of the computer that reads it is not asked for it. */
const OF_COMPUTER: ReadonlySet<string> = new Set(['gpu', 'temp', 'battery', 'base'])

export const MS_PER_TICK = 1000 / CLOCK_TICKS_PER_SECOND

type Listed = ProcStat & Pick<FoundProcess, 'pages'>

/** A line of `processes`: `<pid> (<name>) <state> <parent> <user time> <system time> <start>
 *  <address space> <resident pages> `, as /proc/<pid>/stat has them, and the first figures of its statm,
 *  which a process that has just started may not have. */
export function parseProcessLine(line: string): Listed | null {
  const found = /^(\d{1,10}) \((.*)\) ([A-Za-z]) (\d{1,10}) (\d{1,16}) (\d{1,16}) (\d{1,16}) (\d{1,20}) (\d{1,16}) ([\d ]{0,60})$/s.exec(line)
  if (!found) return null
  const [ppid, user, system, startTicks, vsize, rssPages] = found.slice(4, 10).map(Number) as [number, number, number, number, number, number]
  const cpuTicks = user + system
  if (![cpuTicks, startTicks, rssPages].every(Number.isSafeInteger)) return null
  return { pid: Number(found[1]), comm: found[2]!, state: found[3]!, ppid, cpuTicks, startTicks, vsize, rssPages, pages: parseStatm(found[10]) }
}

/** The processor's name, the size of a page of memory and, of a WSL, the space that its processes are in. */
export function parseOnce(text: string): { model: string; pageBytes: number; space: string | null } {
  const files = new HostFiles(text)
  const kib = /^KernelPageSize:[ \t]*(\d{1,6}) kB/.exec(files.file('/proc/self/smaps') ?? '')?.[1]
  const name = files.file('/proc/cpuinfo') ?? ''
  return { model: name.slice(name.indexOf(':') + 1).split('\n')[0]!.trim(), pageBytes: kib ? Number(kib) * 1024 : FALLBACK_PAGE_BYTES, space: files.file(PID_SPACE_PATH) }
}

/** /proc/uptime's first figure, in ms. */
export function uptimeMs(text: string | null): number | null {
  const found = /^(\d{1,12}(?:\.\d{1,3})?) /.exec(text ?? '')
  return found && Number(found[1]) * 1000
}

type Who = Pick<FoundProcess, 'uid' | 'exe'>
/** Of a process that nothing is known of. */
const NOBODY = { uid: null, exe: null, key: '' }

class LinuxHost implements Host {
  run = newRun()
  private readonly link: HostLink
  private readonly is: Is
  /** What every reading brings: /proc/stat, meminfo, loadavg, uptime and net/dev. */
  private now = new HostFiles()
  /** The host's uptime when it gave `now`, in ms, and what tells that start from another. */
  private stamp = 0
  private boot?: string | null
  /** Of a WSL: the space that its processes are in. */
  private space: string | null = null
  private readonly isGuest: boolean
  private readonly answers = new Map<string, Promise<HostFiles>>()
  private model = ''
  private pageBytes: number | null = null
  /** /proc/uptime as last read: with every reading, and again after a list of processes. */
  private uptime: string | null = null
  /** Whose each process of the last list is and what it runs; `key` tells it from another with the
   *  same id. */
  private who = new Map<number, Who & { key: string }>()
  private ownersAt = Number.NEGATIVE_INFINITY
  private sampler!: LocalSampler
  private list!: LinuxProcessSampler

  constructor(link: HostLink, is: Is, isGuest: boolean) {
    this.link = link
    this.is = is
    this.isGuest = isGuest
  }

  /** New readers, which know nothing yet: with the first reading, and when the host has started
   *  again. */
  private begin(): void {
    this.run = newRun()
    this.now = new HostFiles()
    this.who.clear()
    const readFile = (path: string): Promise<string | null> => this.readFile(path)
    const readDir = (path: string): Promise<string[] | null> => this.readDir(path)
    const askWindows: AskWindows | null = this.isGuest ? null : (question = 'temp') => this.link.askHelper(question, WSL_HOST_TEMP_TIMEOUT_MS)
    const system = new LinuxSystemReader({
      platform: 'linux',
      readFile,
      readDir,
      exec: programsOf(this.link),
      onNvidia: (gpus) => this.link.windows?.hear(gpus),
      hostTemp: askWindows ?? (async () => null),
      mono: () => this.stamp,
      timer: () => performance.now(),
      statfs: spaceOf(this.link),
      volumeMs: LIMITED_ALREADY_MS,
      quickMs: QUICK_OVER_SSH_MS,
      isRemote: true
    })
    const memory = (key: string): number => meminfoBytes(this.now.file('/proc/meminfo'), key)
    const source: OsSource = {
      cpus: () => parseCpus(this.now.file('/proc/stat'), this.model),
      totalmem: () => memory('MemTotal'),
      freemem: () => memory('MemAvailable') || memory('MemFree'),
      loadavg: () => this.now.file('/proc/loadavg')?.split(' ').slice(0, 3).map(Number) ?? [],
      uptime: () => this.stamp / 1000,
      hostname: () => this.is.name,
      platform: () => 'linux',
      arch: () => this.is.arch,
      release: () => this.is.release,
      wslId: () => wslIdOf(this.boot, this.space),
      now: Date.now
    }
    // Its cores are counted over the host's own time, exactly: the counters and the uptime are
    // read together.
    const about = new AboutReader((tell) => readLinuxAbout({ readFile, askWindows, tell, memory: async () => (await this.link.ask('modules'))?.text ?? null }))
    this.sampler = new LocalSampler(source, null, () => this.stamp, {}, system, about)
    this.list = new LinuxProcessSampler({
      platform: 'linux',
      readFile,
      readProcesses: () => this.readProcesses(),
      readPageBytes: async () => this.pageBytes,
      // A list is as old as the uptime that comes after it, however long the rest takes to come.
      mono: () => uptimeMs(this.uptime) ?? this.stamp,
      cores: () => source.cpus().length,
      deadlineMs: LIMITED_ALREADY_MS
    })
  }

  async read(processes: boolean, watched: Watched, by: number): ReturnType<Host['read']> {
    this.answers.clear()
    const once = this.pageBytes === null ? this.link.ask('once', { needed: true, when: 'first' }) : null
    const now = await this.link.ask('now', { needed: true, when: 'first' })
    const files = new HostFiles(now?.text)
    this.uptime = files.file(PROC_UPTIME_PATH)
    const uptime = uptimeMs(this.uptime)
    if (uptime === null || parseCpus(files.file('/proc/stat'), '').length === 0) throw new Error('the host gave no reading')
    const boot = files.file(BOOT_ID_PATH)
    if (uptime < this.stamp || boot !== this.boot) this.begin()
    this.now = files
    this.stamp = uptime
    this.boot = boot
    const known = await once
    if (known) {
      const { model, pageBytes, space } = parseOnce(known.text)
      this.model = model
      this.pageBytes = pageBytes
      this.space = space
    }
    const [table] = await Promise.all([processes ? inTime(this.list.publishTable(), by) : null, this.sampler.prepare(watched)])
    return { sample: this.sampler.sample(), table }
  }

  async adapters(): Promise<Adapter[]> {
    return parseIpAddr((await this.link.ask('addresses', { when: 'at once' }))?.text ?? '')
  }

  disconnected(): void {
    // It may have started again, with another kernel, when it is next read.
    this.pageBytes = null
  }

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
    if (!question || (this.isGuest && OF_COMPUTER.has(question))) return undefined
    let answer = this.answers.get(question)
    if (!answer) this.answers.set(question, (answer = this.link.ask(question).then((got) => new HostFiles(got?.text))))
    return answer
  }

  private async readProcesses(): Promise<{ found: FoundProcess[]; total: number } | null> {
    const answer = await this.link.ask('processes', { max: LIST_MAX })
    if (!answer) return null
    // It comes after them all.
    this.uptime = new HostFiles(answer.text.slice(answer.text.lastIndexOf('\n='))).file(PROC_UPTIME_PATH)
    const all: Listed[] = []
    for (const line of answer.text.split('\n')) {
      const stat = parseProcessLine(line)
      if (stat) all.push(stat)
    }
    // Of too many, those with the most memory and those that have worked the most.
    const stats = all.length <= MAX_PROCESSES ? all : selectTop(all.map((stat) => ({ ...stat, mem: stat.pages?.own ?? stat.rssPages, cpu: stat.cpuTicks })), MAX_PROCESSES / 2, MAX_PROCESSES / 2)
    const keyOf = (stat: ProcStat): string => `${stat.startTicks} ${stat.comm}`
    const isKnown = (stat: ProcStat): boolean => this.who.get(stat.pid)?.key === keyOf(stat)
    const again = performance.now() - this.ownersAt >= OWNERS_MAX_AGE_MS
    if (again) this.ownersAt = performance.now()
    const [found, owners] = await Promise.all([this.whoOf('who', stats.filter((stat) => !isKnown(stat))), this.whoOf('owners', again ? stats.filter(isKnown) : [])])
    // Without those that have ended. One there was no answer for is asked again with the next list.
    this.who = new Map(stats.map((stat): [number, Who & { key: string }] => {
      const { pid } = stat
      const known = isKnown(stat) && this.who.get(pid)
      if (known) return [pid, { ...known, uid: owners.get(pid)?.uid ?? known.uid }]
      return [pid, { ...NOBODY, ...found.get(pid), key: found.has(pid) ? keyOf(stat) : '' }]
    }))
    return { found: stats.map((stat) => ({ stat, pages: stat.pages, ...this.who.get(stat.pid)! })), total: all.length }
  }

  /** What the host says of these processes, asked with `topic`. */
  private async whoOf(topic: 'who' | 'owners', of: readonly ProcStat[]): Promise<Map<number, Who>> {
    if (of.length === 0) return new Map()
    return parseWho((await this.link.ask(`${topic} ${of.map(({ pid }) => pid).join(' ')}`, { max: LIST_MAX, topic }))?.text ?? '')
  }
}

/** Text as `ls -b` writes it: `\303\251` for the bytes that are not a letter it knows, `\n` for a
 *  new line, `\ ` for a space. */
function unescaped(text: string): string {
  return text.replace(/(?:\\[0-7]{3})+|\\(.)/gs, (all, one?: string) => {
    if (one !== undefined) return /[abfnrtv]/.test(one) ? ' ' : one
    return Buffer.from(all.slice(1).split('\\').map((byte) => Number.parseInt(byte, 8))).toString('utf8')
  })
}

/** The answer to `who` and to `owners`: `<pid> <owner>`. And, to the first, `<pid>/<name of what it
 *  runs>`, or `<pid>=<name>` as `ls -b` writes it. The host leaves out the folder that is in. */
export function parseWho(text: string): Map<number, Who> {
  const all = new Map<number, Who>()
  for (const line of text.split('\n')) {
    const [, pid, uid, how, name] = /^(\d{1,10})(?: (\d{1,10})|([/=])(.*))$/s.exec(line) ?? []
    if (!pid) continue
    const one = all.get(Number(pid)) ?? { uid: null, exe: null }
    if (uid) one.uid = Number(uid)
    else one.exe = exeName(`/${how === '=' ? unescaped(name!) : name}`)
    all.set(Number(pid), one)
  }
  return all
}

// --- Mac -----------------------------------------------------------------------------------------

const SCUTIL_PATH = '/usr/sbin/scutil'
/** The interfaces that are in use. `ifconfig` has the rest too, and the adapter's own address in all. */
const SCUTIL_ARGS = ['--nwi'] as const
const MAC_ONCE_ARGS = ['-n', 'hw.logicalcpu', 'hw.memsize', 'kern.boottime', 'machdep.cpu.brand_string'] as const

/** What MAC_HELPER_SCRIPT answers to `now`: when, the load, how long all the cores together have worked
 *  for the system, and each core's time busy and idle. */
export function parseMacNow(text: string | null | undefined): { at: number; load: number[]; system: number; cores: { busy: number; idle: number }[] } | null {
  const [word, at = '', one, five, fifteen, system = '', ...cores] = (text ?? '').split(' ')
  if (word !== 'now' || !/^[0-9a-z]{8}$/.test(at) || !/^[0-9a-z]{1,9}$/.test(system) || cores.length === 0 || !cores.every((core) => /^[0-9a-z]{1,8}\.[0-9a-z]{1,8}$/.test(core))) return null
  const timeOf = (ticks: string): number => Number.parseInt(ticks, 36) * MS_PER_TICK
  return {
    at: Number.parseInt(at, 36),
    load: [one, five, fifteen].map(Number),
    system: timeOf(system),
    cores: cores.map((core) => {
      const [busy, idle] = core.split('.').map(timeOf)
      return { busy: busy!, idle: idle! }
    })
  }
}

class MacHost implements Host {
  run = newRun()
  private readonly link: HostLink
  private readonly is: Is
  private readonly programs: ExecFile
  /** The same, for what nobody waits for. */
  private readonly unhurried: ExecFile
  /** What the helper said in this reading; null if it has not. */
  private now: ReturnType<typeof parseMacNow> = null
  /** Its clock when it said how busy its cores are, or when that was given up on. */
  private stamp = 0
  /** How far its clock is from that of this process. Until it has said its time, that of this computer is taken for it. */
  private offset = Date.now() - performance.now()
  /** The same when it first said it: its readers count from there, for their time not to jump. */
  private firstOffset: number | null = null
  private known: { cores: number; memory: number; model: string } | null = null
  private readers: { sampler: LocalSampler; system: MacSystemReader; list: ProcessSampler; groupsAsked: boolean } | null = null
  private memoryReader: MacMemoryReader
  /** What that said in this reading. */
  private memory: MacMemory | null = null
  /** When it started, as last known. */
  private bootedAt = 0

  constructor(link: HostLink, is: Is) {
    this.link = link
    this.is = is
    this.programs = programsOf(link)
    this.unhurried = programsOf(link, { when: 'idle' })
    this.memoryReader = this.newMemoryReader()
  }

  private begin(known: NonNullable<MacHost['known']>): NonNullable<MacHost['readers']> {
    const script = (which: MacOnce): Promise<string | null> => inPieces(which, (question) => this.link.askHelper(question, MAC_HELPER_DEADLINE_MS, 'idle'))
    const system = new MacSystemReader({
      platform: 'darwin',
      exec: this.programs,
      mono: () => this.time() - (this.firstOffset ?? this.offset),
      timer: () => performance.now(),
      quickMs: QUICK_OVER_SSH_MS,
      statfs: spaceOf(this.link),
      volumeMs: LIMITED_ALREADY_MS,
      cpuModel: known.model,
      // Starting `osascript` for each would cost far more: the helper is one already.
      temps: async (keys) => (await this.link.askHelper(`temps ${keys}`, MAC_HELPER_DEADLINE_MS))?.replace(/^temps /, '') ?? null,
      battery: async () => (await this.link.askHelper('battery', MAC_HELPER_DEADLINE_MS))?.replace(/^battery /, '') ?? null,
      gpuNames: () => script('gpus'),
      volumeName: async () => (await this.link.ask('volume'))?.text.split('\n')[0] || null,
      heavyAllowed: () => sampler.latest()?.macMemory?.pressure !== 'critical'
    })
    const sampler: LocalSampler = new LocalSampler(
      {
        cpus: () => (this.now?.cores ?? []).map(({ busy, idle }) => ({ model: known.model, times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } })),
        systemTime: () => this.now?.system ?? 0,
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
      { read: async () => this.memory },
      undefined,
      {},
      system,
      new AboutReader(() => readMacAbout({ exec: this.unhurried, apple: isAppleChip(known.model), script }))
    )
    // For a reading without its cores, which say it too.
    sampler.setCpuName(known.model)
    const list = new ProcessSampler({
      platform: 'darwin',
      exec: this.listed,
      spawnTop: this.top,
      wall: () => Math.round(this.time()),
      cores: () => known.cores,
      firstSampleWaitMs: 0,
      topQuietMs: TOP_QUIET_OVER_SSH_MS
    })
    return { sampler, system, list, groupsAsked: false }
  }

  /** How its cores split by kind, which goes with how busy each one is. Asked once, and again where it had no answer. */
  private askGroups(readers: NonNullable<MacHost['readers']>, cores: number): void {
    if (readers.groupsAsked) return
    readers.groupsAsked = true
    void readCoreGroups('darwin', cores, (file, args, options, done) => {
      void this.unhurried(file, args, { ...options, maxBuffer: 1024 }).then(({ error, stdout }) => {
        if (error?.killed) readers.groupsAsked = false
        done(error, stdout)
      })
    }).then((groups) => readers.sampler.setCoreGroups(groups))
  }

  /** Apart from the others: it is asked before it is known how much there is. */
  private newMemoryReader(): MacMemoryReader {
    return new MacMemoryReader({ platform: 'darwin', exec: programsOf(this.link, { needed: true, when: 'first' }), osTotal: () => this.known?.memory ?? 0 })
  }

  private time(): number {
    return performance.now() + this.offset
  }

  /** What its helper says of now, and with that what time it is there: that has to be taken as it comes. */
  private async askNow(): Promise<ReturnType<typeof parseMacNow>> {
    const now = parseMacNow(await this.link.askHelper('now', MAC_HELPER_DEADLINE_MS))
    if (!now) return null
    const before = this.offset
    this.offset = now.at - performance.now()
    if (this.firstOffset === null) {
      this.firstOffset = this.offset
      this.readers?.list.wasBehind(this.offset - before)
    }
    return now
  }

  async read(processes: boolean, watched: Watched, by: number): ReturnType<Host['read']> {
    const began = performance.now()
    // First what a reading cannot do without: what it is, how long its cores have worked, and its memory.
    const once = this.known ? null : programsOf(this.link, { needed: true, when: 'first' })(SYSCTL_PATH, MAC_ONCE_ARGS, { timeout: 0, maxBuffer: 4_096 })
    const asked = this.askNow()
    let reading = this.memoryReader.read()
    if (once) {
      const [cores, memory, booted, model] = (await once).stdout.split('\n')
      const bootedAt = Number(/\bsec = (\d{1,12})/.exec(booted ?? '')?.[1]) * 1000
      if (!(Number(cores) > 0) || !(Number(memory) > 0) || !(bootedAt > 0)) throw new Error('the host gave no reading')
      // Started again, or another clock: the readers begin with nothing.
      if (this.readers && Math.abs(bootedAt - this.bootedAt) > BOOT_MARGIN_MS) {
        this.readers = null
        this.memoryReader = this.newMemoryReader()
        reading = this.memoryReader.read()
      }
      this.bootedAt = bootedAt
      this.known = { cores: Number(cores), memory: Number(memory), model: model?.trim() ?? '' }
    }
    const isNew = !this.readers
    if (isNew) {
      // They take what there is as the reading before, and there is none.
      this.now = null
      this.run = newRun()
    }
    const { sampler, system, list } = (this.readers ??= this.begin(this.known!))
    this.askGroups(this.readers, this.known!.cores)
    this.now = (await inTime(asked, by)) ?? null
    this.stamp = this.now?.at ?? Math.round(this.time())
    // Where any program answers it is only slow, and waited for.
    const memory = await inTime(reading, Math.min(by, began + GONE_MS))
    this.memory = memory ?? (this.link.hasSpoken(began) ? await inTime(reading, by) : null) ?? null
    if (!this.now && !this.memory && !this.link.hasSpoken(began)) throw new Error('the host gave no reading')
    const [table] = await Promise.all([
      processes ? inTime(this.listWith(list, watched), by) : null,
      sampler.prepare(watched),
      // The first one waits for more: it has nothing of before to tell in the place of what does not come. It is the same
      // read that has just begun.
      isNew ? inTime(system.refresh(watched), Math.min(by, began + PREPARE_DEADLINE_MS)) : null
    ])
    return { sample: sampler.sample(), table }
  }

  /** The memory and the energy of each process are what `top` says. One runs at a time: slowly for
   *  the list that is only kept, and faster while a panel shows it. */
  private listWith(list: ProcessSampler, { every }: Watched): Promise<ProcessTable | null> {
    if (every !== undefined) list.setPublishing(false)
    else if (!list.fast.active) list.setPublishing(true)
    return every !== undefined ? list.localTable(every) : list.publishTable()
  }

  /** `ps`, and the time beside it: how long the network takes is not the host's. Where it is slow one of the two may come
   *  long before the other. */
  private readonly listed: ExecFile = async (file, args, options) => {
    const said = this.programs(file, args, { ...options, timeout: LIMITED_ALREADY_MS }).then((out) => ({ ...out, came: performance.now() }))
    // Not where that has just been waited for in vain.
    if (this.now) await this.askNow()
    const { came, ...out } = await said
    return { ...out, wallAt: Math.round(came + this.offset) }
  }

  async adapters(): Promise<Adapter[]> {
    const { error, stdout } = await programsOf(this.link, { when: 'at once' })(SCUTIL_PATH, SCUTIL_ARGS, { timeout: 0, maxBuffer: 64 * 1024 })
    return error ? [] : parseNwi(stdout)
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
      void this.link.ask('top off', { when: 'at once' })
      return true
    }
    const child = Object.assign(new EventEmitter(), { stdout, kill })
    this.link.listenTop((line) => stdout.emit('data', `${line}\n`))
    void this.link.ask(`top ${args[args.indexOf('-s') + 1]}`, { when: 'at once' }).then((answer) => {
      if (!answer) child.emit('exit', 1, null)
    })
    return child as unknown as TopChild
  }
}
