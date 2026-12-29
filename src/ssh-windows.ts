// The Windows of a WSL that is read over SSH, only where the person has asked for it: that they chose the WSL does not
// mean that they chose its Windows. It is another host, with an id of its own (src/ssh-hosts.ts).
//
// It is read as this computer is when it is one: by the readers of src/win-system.ts and src/win-processes.ts, which ask
// one PowerShell that stays (src/win-host.ts). That one runs there, started by the WSL, and what Node says by itself of a
// Windows it is asked too (MORE). The script goes in what starts it: nothing is written there. It is always the same
// text, and nothing that comes from there is ever in it.
//
// The connection is one of its own, with the same options as that of the WSL. A Windows that hangs, is slow or says
// anything at all is then nothing to the WSL. In the one there is, a shell would have to cut each answer into frames:
// of a list of 300 processes that is five times the processor time in the WSL, and nine while a panel shows it.
//
//   1. `ssh` runs FIRST_COMMAND, and is sent WINDOWS_SCRIPT, as for any host (src/ssh-scripts.ts)
//   2. the reader of the WSL ends the PowerShell that it has for its temperature (`letGo`)
//   3. `windows on` starts this one, and each question is `helper <id> <question>`
//
// The two readers never have more than one PowerShell there between them. There can be others: of a connection that the
// person tests, of another WSL on the same Windows, or that of before the network was cut, which goes on for STAY_SECONDS.
// While this one answers, the WSL gets from it what it asks of its Windows
// (`tell`): its temperature, what the processor uses and how fast it goes, and what computer it is. Those are the same
// counters, so nothing jumps when they come from the other. If this one fails or stops answering, the WSL starts its own
// again: at most 20 s until it is given up on, POWERSHELL_OUT_MS until it has gone for sure, the next reading, and a second
// or two to start. That is some 30 s, and what a WSL was told is carried for 70 (SYSTEM_MAX_AGE), of a temperature that
// may have been 30 s old already: nothing of it goes missing. The same each time that this one is tried again.
//
// The other way round, `nvidia-smi` is run only by the WSL, and what it says of each GPU is for its Windows too (`hear`).
// When the WSL cannot ask, or does not because it is on battery, its Windows has no such figures.
//
// It ends with the connection, whatever ends that: the script in the WSL ends the PowerShell, also one that hangs, in
// less than half a second. If the network is cut, within STAY_SECONDS.
//
// Not read: whose each process is. It takes another program there (`qprocess`), which would go on if this one were ended.
//
// Cost, on a desktop with 16 logical processors and Windows 11: that PowerShell holds 150 MB, where the one for the
// temperature holds 80, and takes 0.2 s of processor in a minute with nobody looking (0.02 the other), and 0.75
// while a panel shows it every 2 s. The WSL has 3 MB more, and this computer another `ssh`, of 9 MB. With more than
// `idleMs` between two readings, 90 s, each of them connects and starts all of that again. A WSL whose Windows nobody has
// asked for has a `sh` more waiting, of 0.2 MB, for the one PowerShell to be started and ended when it is told.
import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { AboutReader } from './about.ts'
import { MAX_CORES_KEPT } from './core-history.ts'
import { speedCountOf } from './cpu-speed.ts'
import { young, type Held } from './held.ts'
import { ABOUT_PIECE, readBoard } from './linux-system.ts'
import type { ExecFile } from './mac-memory.ts'
import type { Adapter, SshProblem } from './model.ts'
import { parseNvidiaSmi, type NvidiaGpu } from './nvidia-smi.ts'
import { record } from './parse.ts'
import { LocalSampler, type CpuInfo, type OsSource, type Watched } from './sampler.ts'
import { ARCH, hostFor, newRun, type WindowsBeside } from './ssh-host.ts'
import { windowsScript } from './ssh-scripts.ts'
import { placeOf } from './ssh-to.ts'
import { Lines, problemOf, SshFailure, SshReader, type ReadLine, type RemoteReader, type SshConnection } from './ssh.ts'
import { READ_PC, READ_SYSTEM, windowsAboutIn } from './win-about.ts'
import { HOST_FLAGS, hostScript, PowerShellHost, type HostChild } from './win-host.ts'
import { WindowsProcessSampler } from './win-processes.ts'
import { isCount, parsePowAnswer, WindowsSystemReader, type Staying } from './win-system.ts'

/**
 * What it is asked besides what this computer asks its own:
 *   os      what Node says of a computer that changes: for how long it has been on in ms (`u`), its memory, in all and
 *           free (`m`), and how long each processor has worked for the programs, for the system and not at all, and how much
 *           of that of the system was for interrupts, in units of 100 ns, after its group and its number (`c`). And when that
 *           was, by its finest clock, in ms (`t`): the two are seconds apart after some days, and only the first is sure to
 *           go on while the computer hibernates. Of that one there are only the last 32 bits here
 *   once    what does not: its name (`n`), its version (`v`), its architecture (`a`), its processor (`c`) and how many
 *           there are (`p`), and the drive that Windows is on (`d`)
 *   board   what the board's own sensor of the CPU says (`c`), as the WSL asks for it (`readBoard`)
 *   pc      which Windows it is, which computer and what memory that has (src/win-about.ts)
 */
const MORE = {
  functions: String.raw`
function FmOs {
  if (-not $global:fmInfo) {
    Add-Type -AssemblyName Microsoft.VisualBasic
    $global:fmInfo = New-Object Microsoft.VisualBasic.Devices.ComputerInfo
  }
  $rows = New-Object System.Collections.Generic.List[string]
  try {
    $data = (New-Object System.Diagnostics.PerformanceCounterCategory('Processor Information')).ReadCategory()
    foreach ($e in $data['% processor time'].GetEnumerator()) {
      $k = $e.Key
      if ($k -like '*_total') { continue }
      $rows.Add('[' + $k + ',' + $data['% user time'][$k].RawValue + ',' + $data['% privileged time'][$k].RawValue + ',' + $e.Value.RawValue + ',' + $data['% interrupt time'][$k].RawValue + ']')
    }
  } catch { $rows.Clear() }
  $t = [long][Math]::Floor([System.Diagnostics.Stopwatch]::GetTimestamp() / ([System.Diagnostics.Stopwatch]::Frequency / 1000))
  $u = [long][Environment]::TickCount
  $u += 4294967296 * [long][Math]::Max([int]($u -lt 0), [Math]::Round(($t - $u) / 4294967296))
  '{' + $q + 't' + $q + ':' + $t + ',' + $q + 'u' + $q + ':' + $u + ',' + $q + 'm' + $q + ':[' + $global:fmInfo.TotalPhysicalMemory + ',' + $global:fmInfo.AvailablePhysicalMemory + '],' + $q + 'c' + $q + ':[' + ($rows -join ',') + ']}'
}

function FmOnce {
  $k = [Microsoft.Win32.Registry]::LocalMachine
  FmJson @{ n = $k.OpenSubKey('SYSTEM\CurrentControlSet\Services\Tcpip\Parameters').GetValue('Hostname'); v = [string][Environment]::OSVersion.Version; a = $env:PROCESSOR_ARCHITECTURE; c = $k.OpenSubKey('HARDWARE\DESCRIPTION\System\CentralProcessor\0').GetValue('ProcessorNameString'); p = [Environment]::ProcessorCount; d = $env:SystemDrive }
}

function FmBoard {
  # Most boards do not have it. If that got out of here, the counters that are loaded would be let go of.
  try {
    ${readBoard(' -OperationTimeoutSec 5')}
    if ($r.ReturnValue -and $r.value -gt 0) { FmJson @{ c = $r.value } }
  } catch { }
}

function FmPc {
  ${READ_PC.replace(/\n/g, '\n  ')}
  ${READ_SYSTEM.replace(/\n/g, '\n  ')}
  FmJson $r
}
`,
  answers: String.raw`
      'os' { $r = FmOs }
      'once' { $r = FmOnce }
      'board' { $r = FmBoard }
      'pc' { $r = FmPc }`
}

export const WINDOWS_HOST_SCRIPT = hostScript(MORE)
const WINDOWS_SCRIPT = windowsScript([...HOST_FLAGS, WINDOWS_HOST_SCRIPT])

/** How long a question has. What takes long the first time has more (HOST_FIRST_RUN_MS). */
const ASK_MS = 10_000
/** The longest that PowerShell is waited for to start, also where the ones before were too slow: the WSL is without its
 *  temperature meanwhile. */
const START_MAX_MS = 20_000
/** What the WSL and its Windows both ask for in each reading. What one of them has asked is good for the other for this
 *  long, once. */
const SHARED: readonly string[] = ['temp', 'pow', 'speed']
const SHARED_MS = 10_000

const textIn = (value: unknown): string => (typeof value === 'string' ? value : '')

type Os = { at: number; upMs: number; total: number; free: number; cores: CpuInfo['times'][] }

/** The answer to `os`; null when it is none. Each processor has its group and its number, and they come in any order. */
export function parseOs(answer: unknown): Os | null {
  const { t, u, m, c } = record(answer)
  const [total, free] = Array.isArray(m) ? m : []
  if (!isCount(t) || !isCount(u) || !isCount(total) || total === 0 || !isCount(free) || free > total || !Array.isArray(c)) return null
  const rows = c.slice(0, MAX_CORES_KEPT).filter((row): row is number[] => Array.isArray(row) && row.length === 6 && row.every((n) => typeof n === 'number' && n >= 0 && n <= Number.MAX_VALUE))
  rows.sort(([group, number], [other, another]) => group! - other! || number! - another!)
  return { at: t, upMs: u, total, free, cores: rows.map(([, , user, sys, idle, irq]) => ({ user: user! / 10_000, nice: 0, sys: sys! / 10_000, idle: idle! / 10_000, irq: irq! / 10_000 })) }
}

type Known = { name: string; release: string; arch: string; cpu: string; processors: number; drive: string }

/** The answer to `once`; null when it is none. */
export function parseOnce(answer: unknown): Known | null {
  const { n, v, a, c, p, d } = record(answer)
  const release = /^\d{1,3}\.\d{1,3}\.\d{1,6}/.exec(textIn(v))?.[0]
  if (typeof n !== 'string' || n === '' || release === undefined || !isCount(p)) return null
  const arch = textIn(a).toLowerCase().slice(0, 16)
  return { name: n.slice(0, 255), release, arch: ARCH.get(arch) ?? arch, cpu: textIn(c).slice(0, 256), processors: p, drive: textIn(d) }
}

/** Its `nvidia-smi` is never run: the WSL runs one. */
export const NOT_THERE: ExecFile = async () => ({ error: Object.assign(new Error('only its WSL runs it'), { code: 'ENOENT' }), stdout: '' })

/** An answer that was asked for by the WSL (`isOfWsl`) or by the Windows itself. */
type Shared = Held<Promise<unknown>> & { isOfWsl: boolean }
type Readers = { run: string; name: string; sampler: LocalSampler; list: WindowsProcessSampler }

/** Reads the Windows of the WSL that `wsl` reads. */
class WindowsReader implements RemoteReader, WindowsBeside {
  private readonly wsl: SshReader
  private readonly lines: Lines
  private readonly host: PowerShellHost
  private connection: SshConnection | null = null
  /** The next question may connect: one try for each reading, whose pace is that of any host over SSH. */
  private mayStart = false
  /** Somebody reads it, or has only just begun to be told of it. */
  private isWanted = true
  private problem: SshProblem | null = null
  /** Why its connection ended, when it did since it was last read. */
  private endedBy: SshProblem | null = null
  /** Another each time that it is closed. */
  private closed = 0
  private idle?: ReturnType<typeof setTimeout>
  private stayedAt = 0
  /** What it said last of itself. */
  private os: Os | null = null
  private known: Known | null = null
  private readers: Readers | null = null
  /** What one of the two has asked, until the other takes it. */
  private readonly shared = new Map<string, Shared>()
  /** What the `nvidia-smi` of the WSL said last. */
  private nvidia: Held<NvidiaGpu[]> | null = null
  /** Whether the board's own sensor can be read, once that is known. */
  private hasBoard = true
  /** What computer it is, once it has been asked and unless something of it could not be read; and that, as the WSL takes
   *  it. */
  private pc: Promise<unknown> | null = null
  private pcText = ''

  constructor(wsl: SshReader) {
    this.wsl = wsl
    this.lines = new Lines(wsl.version)
    wsl.windows = this
    this.host = new PowerShellHost({ platform: 'win32', mayStart: () => this.mayStart, needed: ['os', 'once'], startMaxMs: START_MAX_MS, env: {}, spawn: () => this.connect() })
  }

  // --- for its WSL ------------------------------------------------------------------------------

  get isWell(): boolean {
    return this.isWanted && this.problem === null
  }

  get isIn(): boolean {
    return this.connection?.started === true
  }

  /** What WSL_HOST_TEMP_ARGS answers to the same question. */
  async tell(question: string): Promise<string | null> {
    this.touch()
    this.mayStart ||= !this.host.running
    const piece = /^about (\d{1,2})$/.exec(question)?.[1]
    if (piece !== undefined) {
      if (piece === '0') this.pcText = Buffer.from(JSON.stringify(await this.askPc())).toString('base64')
      const at = Number(piece) * ABOUT_PIECE
      return `about ${Math.ceil(this.pcText.length / ABOUT_PIECE)} ${this.pcText.slice(at, at + ABOUT_PIECE)}`
    }
    const [temp, pow, speeds] = await Promise.all([question === 'power' ? null : this.share('temp', true), this.share('pow', true), this.share('speed', true)])
    const [{ c, z }, power, speed] = [record(temp), parsePowAnswer(pow), speedCountOf(speeds)]
    const own = isCount(c) ? `cpu ${c}` : isCount(z) ? `zone ${z}` : ''
    const said = [own, power ? `energy ${power.e} ${power.t}` : '', speed ? `speed ${speed.sum} ${speed.ran} ${speed.base}` : ''].filter((part) => part !== '')
    return said.length > 0 ? said.join(' ') : null
  }

  hear(text: string): void {
    this.nvidia = { value: parseNvidiaSmi(text), at: performance.now() }
  }

  // --- its PowerShell ---------------------------------------------------------------------------

  private async request(command: string, timeoutMs: number, ahead = false): Promise<unknown> {
    if (command === 'temp' && this.hasBoard) {
      const { answered, value } = await this.host.ask('board', timeoutMs)
      if (value !== null) return value
      // One that does not have that sensor, or does not let it be read, is not asked again.
      if (answered) this.hasBoard = false
    }
    return this.host.request(command, timeoutMs, ahead)
  }

  /** What the other of the two has asked since this one did, or else a new answer, which is for the other too. */
  private share(command: string, isOfWsl: boolean, timeoutMs = ASK_MS): Promise<unknown> {
    const had = this.shared.get(command) ?? null
    this.shared.delete(command)
    if (had?.isOfWsl === !isOfWsl && young(had, SHARED_MS, performance.now())) return had.value
    const value = this.request(command, timeoutMs)
    this.shared.set(command, { value, at: performance.now(), isOfWsl })
    return value
  }

  private askPc(): Promise<unknown> {
    return (this.pc ??= this.host.request('pc', ASK_MS).then((pc) => {
      if (record(pc).x !== 0) this.pc = null
      return pc
    }))
  }

  /** What `ssh` is to PowerShellHost: the program that answers it. */
  private connect(): HostChild {
    this.mayStart = false
    const [events, stdout] = [new EventEmitter(), new EventEmitter()]
    const connection: SshConnection = this.wsl.open(
      (frame) => {
        if (frame === 'none') connection.end(new SshFailure('no-windows', 'the WSL cannot start the programs of its Windows'))
        if (frame === 'ended') connection.end(new SshFailure(this.host.isReady ? 'broken' : 'no-powershell', 'PowerShell ended'))
      },
      (why) => {
        if (this.connection !== connection) return
        this.connection = null
        if (connection.started) this.wsl.powerShellAt = performance.now()
        // The next one can be to another computer.
        this.known = null
        this.hasBoard = true
        this.shared.clear()
        if (!(why instanceof Rested)) this.problem = this.endedBy = problemOf(why)
        events.emit('exit', null, null)
      },
      (text) => stdout.emit('data', Buffer.from(text, 'latin1'))
    )
    this.connection = connection
    const isOn = (async () => {
      if (!hostFor(await connection.greeted)?.isWsl) throw new SshFailure('no-windows', 'it is not a WSL')
      connection.start(WINDOWS_SCRIPT)
      if (!(await this.wsl.letGo())) throw new SshFailure('broken', 'the WSL did not end its own PowerShell')
      connection.tell('windows on')
    })().catch((error: unknown) => connection.end(error instanceof Error ? error : new Error(String(error))))
    return Object.assign(events, {
      stdout,
      stdin: { write: (text: string) => void isOn.then(() => connection.tell(`helper ${text.trimEnd()}`)), on: () => undefined },
      kill: () => {
        connection.end(connection.started ? new SshFailure('broken', 'PowerShell did not answer') : new SshFailure('waiting', 'ssh was still connecting'))
        return true
      }
    })
  }

  // --- reading ----------------------------------------------------------------------------------

  async read(processes = true, watched: Watched = {}): Promise<ReadLine[]> {
    const { closed } = this
    this.isWanted = true
    this.endedBy = null
    this.touch()
    this.mayStart ||= !this.host.running
    try {
      const os = parseOs(await this.host.request('os', ASK_MS))
      this.known ??= os && parseOnce(await this.host.request('once', ASK_MS))
      if (!os || !this.known) throw new SshFailure(this.endedBy ?? 'broken', 'its Windows gave no reading')
      this.problem = null
      const { run, sampler, list } = this.readersOf(this.known, os.at)
      this.os = os
      // The list last: it is what takes the longest, and the others are waited for only so long.
      const [, table] = await Promise.all([sampler.prepare(watched), processes ? list.publishTable() : null])
      return this.lines.of(run, { sample: sampler.sample(), table }, processes, `${placeOf(this.wsl.to)} windows`)
    } catch (error) {
      if (this.closed === closed) this.problem = problemOf(error)
      // One that says nothing of use gives its place to the PowerShell of the WSL, too.
      this.connection?.end(error instanceof Error ? error : new Error(String(error)))
      throw error
    } finally {
      this.mayStart = false
    }
  }

  /** The same for as long as it is on and is the same computer. They work out rates by its own time. */
  private readersOf(known: Known, at: number): Readers {
    if (this.readers?.name === known.name && at >= (this.os?.at ?? 0)) return this.readers
    if (this.readers) this.pc = this.nvidia = null
    // Nothing has been read yet for the first reading to be compared with.
    this.os = null
    const source: OsSource = {
      cpus: () => (this.os?.cores ?? []).map((times) => ({ model: known.cpu, times })),
      totalmem: () => this.os?.total ?? 0,
      freemem: () => this.os?.free ?? 0,
      loadavg: () => [0, 0, 0],
      uptime: () => (this.os?.upMs ?? 0) / 1_000,
      hostname: () => known.name,
      platform: () => 'win32',
      arch: () => known.arch,
      release: () => known.release,
      availableParallelism: () => known.processors,
      now: Date.now
    }
    const host: Pick<PowerShellHost, 'request' | 'ask'> = {
      request: (command, timeoutMs, ahead) => (SHARED.includes(command) ? this.share(command, false, timeoutMs) : this.request(command, timeoutMs, ahead)),
      ask: (command, timeoutMs, ahead) => this.host.ask(command, timeoutMs, ahead)
    }
    const mono = (): number => this.os?.at ?? 0
    // The one that stays is that of the WSL, as far as the reader is concerned, which goes by the time there.
    const lines = (): Held<NvidiaGpu>[] => {
      const { value, at } = this.nvidia ?? { value: [], at: 0 }
      return value.map((gpu) => ({ value: gpu, at: mono() - (performance.now() - at) }))
    }
    const staying: Staying = { isThere: true, keep: () => false, get lines() { return lines() } }
    const system = new WindowsSystemReader({ platform: 'win32', host, staying, mono, statfs: null, env: { SystemDrive: known.drive }, exec: NOT_THERE })
    const about = new AboutReader(async () => windowsAboutIn(await this.askPc()))
    this.readers = {
      run: newRun(),
      name: known.name,
      sampler: new LocalSampler(source, null, mono, {}, system, about),
      list: new WindowsProcessSampler({ platform: 'win32', host, cores: () => known.processors })
    }
    return this.readers
  }

  /** Not read. */
  async adapters(): Promise<Adapter[]> {
    return []
  }

  close(): void {
    this.closed += 1
    this.isWanted = false
    this.rest()
  }

  private rest(): void {
    clearTimeout(this.idle)
    this.connection?.end(new Rested('SSH reading stopped'))
  }

  /** Somebody wants something of it. */
  private touch(): void {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => this.rest(), this.wsl.patience.idleMs)
    this.idle.unref?.()
    // Before it has its script, that would be a part of it.
    if (!this.isIn || performance.now() - this.stayedAt < this.wsl.patience.stayMs) return
    this.stayedAt = performance.now()
    this.connection?.tell('stay')
  }
}

/** It was closed here, and nothing is wrong with it. */
class Rested extends Error {}

/** Reads the Windows of the WSL that `wsl` reads. Making it connects to nothing. */
export function windowsReader(wsl: RemoteReader): RemoteReader {
  if (!(wsl instanceof SshReader)) throw new Error('Not the reader of a host over SSH')
  return new WindowsReader(wsl)
}
