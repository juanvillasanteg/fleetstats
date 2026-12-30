// The WSLs of a Windows: which there are, which of them are on, and what starts a session in one. When to come in and
// when to leave is not decided here (src/wsl-reader.ts).
//
// Which there are is in Windows' own registry, where Windows Terminal reads it too: the PowerShell that reads this
// computer looks there (`wsls` in src/win-host.ts), and no program of WSL is run. Which are on is what
// `wsl.exe --list --running` says: it only looks at a list of the service of WSL, and turns nothing on. Running anything
// in one that is off does turn it on, always, and so does opening `\\wsl.localhost`.
//
// Left out: those of Docker Desktop and Rancher Desktop, which are part of those programs, and those of WSL 1, which have
// the processors and the memory of their Windows and nothing of their own.
//
// A name comes from the registry each time, and goes as one argument, never in a command. It is one only with the letters
// that WSL lets it have, A to Z, digits, `.`, `_` and `-`, and here not with a dash before the rest, which would be an
// option. What the panel sends, and what is kept, is the id that Windows gave it when it was installed.
//
// `wsl.exe` asks nothing without a console, and opens no window when it is started without one. It writes in UTF-16 if it is
// not told otherwise (WSL_UTF8), and an old one does also then.
//
// Cost, on a desktop with 16 logical processors: 1 ms of that PowerShell, and some 50 for `wsl.exe` to say which are on,
// each time that it is asked. While nobody has chosen any, neither is, but for the panel that shows the list. A session
// takes 0.3 s to begin, and has 5 processes and 9 MB in Windows.
//
// Whether somebody has begun a session is seen in Windows too, without coming into any: each has a `wsl.exe` or a
// `wslhost.exe` for as long as it lasts, whatever it was opened with. It is only seen that there is a new one, by its name,
// its start and what started it, in the same list of processes that the panel shows (`proc` in src/win-processes.ts). In
// which WSL it is would be in its arguments, which are never read. Each time takes some 34 ms of processor with 350
// processes, and is asked for only while one that was chosen is on and left alone.
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { isUuid } from './bounds.ts'
import { createProcessRunner } from './cli.ts'
import { young, type Held } from './held.ts'
import type { WslProblem, WslSetup } from './model.ts'
import { record } from './parse.ts'
import { FIRST_ARGS } from './ssh-scripts.ts'
import { whole, type SshProcess } from './ssh.ts'
import { spawn } from './start.ts'
import { systemRoot, type PowerShellHost } from './win-host.ts'
import { TICKS_PER_MS, type ProcAnswer, type WindowsProcessSampler } from './win-processes.ts'

/** One that can be read: the id that Windows gave it, in small letters and without its braces, and its name. */
export type Distro = { id: string; name: string }

/** What a Windows is asked for its WSLs. */
export interface WslAccess {
  /** Those there are to read; null when it does not say. */
  distros(): Promise<Distro[] | null>
  /** The names of all that are on. It fails with a WslFailure. */
  running(): Promise<string[]>
  /** For how long each session of anybody else had been there, in ms, in any of them, and when that was read, which was no
   *  longer than `maxMs` ago; null when it cannot be known. */
  sessions(maxMs: number): Promise<Held<number[]> | null>
  /** Starts a session in the one of that name, which runs what a host over SSH does (FIRST_COMMAND). It turns it on if it is
   *  off. */
  enter(name: string): SshProcess
  stop(): void
}

/** Why a WSL could not be read. Its message can end up in the log, so it never has the name of one. */
export class WslFailure extends Error {
  readonly problem: WslProblem

  constructor(problem: WslProblem, message: string) {
    super(message)
    this.problem = problem
  }
}

export const isDistroName = (name: unknown): name is string => typeof name === 'string' && /^(?!-)[A-Za-z0-9._-]{1,256}$/.test(name)

const OF_PROGRAMS = /^(?:docker|rancher)-desktop/i
/** What Windows keeps of each: it is a WSL 2, and it is there, and not being installed or taken out. */
const VM_MODE = 0x8
const INSTALLED = 1

/** The answer to `wsls`; null when it is none. */
export function parseDistros(answer: unknown): Distro[] | null {
  if (!Array.isArray(answer)) return null
  return answer.flatMap((row): Distro[] => {
    const { i, n, f, s } = record(row)
    const id = typeof i === 'string' ? i.toLowerCase().replace(/^\{(.*)\}$/, '$1') : ''
    if (!isUuid(id) || !isDistroName(n) || OF_PROGRAMS.test(n) || typeof f !== 'number' || !(f & VM_MODE) || s !== INSTALLED) return []
    return [{ id, name: n }]
  })
}

/** How long `wsl.exe` has to say which are on. The service of WSL may have to start for it. */
const RUNNING_MS = 10_000
const RUNNING_MAX = 64 * 1024

/** The names in what `wsl.exe --list --running` wrote, whether it did in UTF-8 or not. With what it ended says nothing:
 *  some fail when there are none. What went wrong is by a name that is the same in every language, with a `/` before it: one
 *  of those is a name that a WSL can have. */
export function parseRunning(said: string): string[] {
  const text = said.replaceAll('\0', '')
  if (/\/ERROR_ACCESS_DISABLED_BY_POLICY/.test(text)) throw new WslFailure('wsl-forbidden', 'WSL is not allowed on this computer')
  if (/\bWsl\/\w/.test(text)) throw new WslFailure('broken', 'WSL did not say which are on')
  return text.split(/\r?\n/).map((line) => line.trim()).filter(isDistroName)
}

/** What each session has in Windows for as long as it lasts. */
const OF_A_SESSION = /^wsl(?:host)?$/i

/** For how long each session has been there, in ms, in a list of processes, leaving out those that `own` began, by itself or
 *  through others. */
export function sessionsIn({ t, rows }: ProcAnswer, own: number): number[] {
  const ours = new Set<number>()
  // In the order in which they began: one with the number of what it says began it, but newer, has only been given that number
  // once the other was gone.
  for (const { pid, ppid } of [...rows].sort((a, b) => (a.started ?? 0) - (b.started ?? 0))) if (pid === own || (ppid !== null && ours.has(ppid))) ours.add(pid)
  return rows.flatMap(({ pid, name, started }) => (OF_A_SESSION.test(name) && started !== null && !ours.has(pid) ? [(t - started) / TICKS_PER_MS] : []))
}

/** Those of this computer. `host`: its PowerShell. `processes`: what reads its processes, there too. */
export function ownWsls(host: Pick<PowerShellHost, 'request'>, processes: Pick<WindowsProcessSampler, 'recent'>, env: NodeJS.ProcessEnv = process.env): WslAccess {
  const file = path.win32.join(systemRoot(env), 'System32', 'wsl.exe')
  // Nothing of the environment here is for the WSL.
  const own = { ...env, WSL_UTF8: '1', WSLENV: '' }
  const { run, stop } = createProcessRunner(() => file, { env: own, maxOutputBytes: RUNNING_MAX })
  return {
    distros: async () => parseDistros(await host.request('wsls', RUNNING_MS)),
    running: async () => {
      const { code, stdout } = await run(['--list', '--running', '--quiet'], { timeoutMs: RUNNING_MS })
      if (code === null) throw new WslFailure('broken', 'wsl.exe did not answer')
      return parseRunning(stdout)
    },
    sessions: async (maxMs) => {
      const reading = await processes.recent(maxMs)
      return reading && { value: sessionsIn(reading, process.pid), at: reading.at }
    },
    // Not from the folder that Orca was started in, which WSL would look for in there.
    enter: (name) => whole(spawn(file, ['-d', name, '-e', ...FIRST_ARGS], { env: own, cwd: systemRoot(env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })),
    stop
  }
}

/** What was asked is good for this long to know that one is off, or that nobody has begun a session, however many are read and
 *  how often. That it is on is good for nothing but what comes at once. */
const RECENT_MS = 4_000
/** A session is in Windows before it is in its WSL, where it is counted: one that had just begun then may not have been. */
const STARTING_MS = 3_000
/** What only asks which are on, or whether there is anybody in one, as another FleetStats does, is not there for so long. */
const PASSING_MS = 2_000

/** One that is on: its name, and when that was asked, on the clock of this process. */
export type On = { name: string; askedAt: number }
type Seen = (Distro & { running: boolean })[]

/** What is known of the WSLs of a Windows, asked once for all those that want to know it at the same time. */
export class Wsls {
  private readonly access: WslAccess
  private last: Held<Seen> | null = null
  private asking: Promise<Held<Seen>> | null = null
  /** The sessions of anybody else. */
  private sessions: Held<number[]> | null = null
  private counting: Promise<Held<number[]>> | null = null

  constructor(access: WslAccess) {
    this.access = access
  }

  /** Those there are. */
  distros(): Promise<Distro[] | null> {
    return this.access.distros()
  }

  /** Those there are to choose from, and whether each is on, if that is known. */
  async list(): Promise<Pick<WslSetup, 'problem'> & { distros: (Distro & { running?: boolean })[] }> {
    const distros = await this.access.distros()
    if (!distros) return { problem: 'broken', distros: [] }
    try {
      return { distros: (await this.look(distros)).value }
    } catch (error) {
      return { problem: error instanceof WslFailure && error.problem === 'wsl-forbidden' ? error.problem : 'broken', distros }
    }
  }

  /** The one with that id if it is on, or null. It fails when it is not there any more, or that cannot be known. `isToEnter`:
   *  somebody goes in if it is, so that has to be of now. */
  async find(id: string, isToEnter: boolean): Promise<On | null> {
    const ownIn = ({ value }: Held<Seen>) => value.find((one) => one.id === id)
    const last = young(this.last, RECENT_MS, performance.now())
    const known = last && ownIn(last)
    const seen = known && !(known.running && isToEnter) ? last : await (this.asking ??= this.ask().finally(() => (this.asking = null)))
    const own = ownIn(seen)
    if (!own) throw new WslFailure('wsl-gone', 'that WSL is not there any more')
    return own.running ? { name: own.name, askedAt: seen.at } : null
  }

  /** Whether somebody has begun a session since then, in whichever of them, and is still there. That it cannot be known is no
   *  reason to think so. */
  async isAnybodyNew(since: number): Promise<boolean> {
    const { value, at } = young(this.sessions, RECENT_MS, performance.now()) ?? (await (this.counting ??= this.count().finally(() => (this.counting = null))))
    return value.some((age) => age >= PASSING_MS && at - age > since - STARTING_MS)
  }

  private async count(): Promise<Held<number[]>> {
    return (this.sessions = (await this.access.sessions(RECENT_MS)) ?? { value: [], at: performance.now() })
  }

  /** Starts a session in one that has just been found to be on. */
  enter({ name }: On): SshProcess {
    return this.access.enter(name)
  }

  private async ask(): Promise<Held<Seen>> {
    const distros = await this.access.distros()
    if (!distros) throw new WslFailure('broken', 'Windows did not say which WSLs there are')
    return this.look(distros)
  }

  /** Which of those are on, kept for who asks soon after. */
  private async look(distros: Distro[]): Promise<Held<Seen>> {
    const at = performance.now()
    return (this.last = { value: await this.see(distros), at })
  }

  /** Which of those are on. With none, no program of WSL is run. */
  private async see(distros: Distro[]): Promise<Seen> {
    const running = new Set(distros.length > 0 ? await this.access.running() : [])
    return distros.map((one) => ({ ...one, running: running.has(one.name) }))
  }

  stop(): void {
    this.access.stop()
  }
}
