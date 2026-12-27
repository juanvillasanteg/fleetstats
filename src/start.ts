// The only file that starts a program, and ends one with whatever it has started. Only one in
// src/programs.ts, asked what it says there: anything else is refused before it starts, as a program
// that is not on this computer would be. Never through a shell, which would read the arguments its
// own way.
//
// Cost: about a microsecond, where starting a program takes a thousand times that or more.
import childProcess from 'node:child_process'
import path from 'node:path'
import { PROGRAMS, type Asked, type Program } from './programs.ts'

/** `%SystemRoot%\…` is the rest of the path in whichever folder Windows is; `<PATH>/…` a program in
 *  any folder, by its full path; any other `<…>` is any file. */
function isFile(file: string, listed: string): boolean {
  if (listed.startsWith('<PATH>/')) {
    const { isAbsolute, basename } = process.platform === 'win32' ? path.win32 : path.posix
    return isAbsolute(file) && basename(file, '.exe') === listed.slice('<PATH>/'.length)
  }
  if (listed.startsWith('<')) return true
  if (listed.startsWith('%')) return file.endsWith(listed.replace(/^%\w+%/, ''))
  return file === listed
}

/** Each way there is to ask what is listed: with and without each of the lists inside it. */
export const waysOf = (listed: Asked): string[][] =>
  listed.reduce<string[][]>((ways, one) => (typeof one === 'string' ? ways.map((way) => [...way, one]) : ways.flatMap((way) => [way, [...way, ...one]])), [[]])

/** Each argument is the one listed, or a value where the list leaves a blank. A value is never
 *  taken for an option, so it cannot start with a dash. */
function isAsked(args: readonly string[], listed: readonly string[]): boolean {
  const more = listed.at(-1)?.endsWith('...>') ?? false
  if (args.length < listed.length || (args.length > listed.length && !more)) return false
  return args.every((arg, i) => {
    const want = listed[i] ?? listed.at(-1)! // `<these...>` stands for all that follow
    return want.startsWith('<') ? !arg.startsWith('-') : arg === want
  })
}

export function allows(program: Pick<Program, 'files' | 'asks'>, file: string, args: readonly string[]): boolean {
  return program.files.some((listed) => isFile(file, listed)) && program.asks.some((asked) => waysOf(asked).some((way) => isAsked(args, way)))
}

/** Whether src/programs.ts says that `file` may be run with `args`. */
export function isListed(file: string, args: readonly string[]): boolean {
  return PROGRAMS.some((program) => allows(program, file, args))
}

/** What has been refused, so that each program is said once and not with every reading. */
const refused = new Set<string>()

function check(file: string, args: readonly string[]): void {
  if (isListed(file, args)) return
  const problem = `${file} was not started: src/programs.ts does not list it, or not with these arguments`
  if (!refused.has(file)) console.error(`fleetstats: ${problem}`)
  refused.add(file)
  throw new Error(problem)
}

export const spawn = ((file: string, args: readonly string[], options: childProcess.SpawnOptions) => {
  check(file, args)
  return childProcess.spawn(file, args, { ...options, shell: false })
}) as typeof childProcess.spawn

export const execFile = ((file: string, args: readonly string[], options: childProcess.ExecFileOptions, callback: Parameters<typeof childProcess.execFile>[3]) => {
  check(file, args)
  return childProcess.execFile(file, args, { ...options, shell: false }, callback)
}) as typeof childProcess.execFile

export type Spawner = (file: string, args: readonly string[], options: childProcess.SpawnOptions) => childProcess.ChildProcess

/**
 * Ends a child and everything it started. A launcher may start the real CLI as its own child and
 * wait for it (Windows' `orca.exe` does), so killing the launcher alone leaves the CLI running,
 * still holding the output pipes. POSIX: the child has to lead its own process group, which is what
 * `detached` gives it, and the whole group is killed, or gets `signal`. Windows: `taskkill /T /F`
 * ends the tree, run from the system folder by its full path so nothing on PATH can stand in for it.
 */
export function killTree(
  child: Pick<childProcess.ChildProcess, 'pid' | 'kill'>,
  platform: string = process.platform,
  options: { spawn?: Spawner; kill?: (pid: number, signal: NodeJS.Signals) => void; systemRoot?: string | null; signal?: NodeJS.Signals } = {}
): void {
  const pid = child.pid
  const signal = options.signal ?? 'SIGKILL'
  if (pid === undefined) return
  if (platform === 'win32') {
    // taskkill walks the tree from the launcher, so the launcher must still be there: kill it
    // directly only if taskkill cannot run or fails.
    const fallback = (): void => {
      try {
        child.kill()
      } catch {
        // already gone
      }
    }
    const root = options.systemRoot ?? process.env.SystemRoot ?? process.env.windir ?? 'C:\\Windows'
    const taskkill = path.win32.join(root, 'System32', 'taskkill.exe')
    try {
      const killer = (options.spawn ?? spawn)(taskkill, ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        shell: false
      })
      killer.on('error', fallback)
      killer.on('exit', (code) => {
        if (code !== 0) fallback()
      })
    } catch {
      fallback()
    }
    return
  }
  try {
    ;(options.kill ?? process.kill)(-pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // already gone
    }
  }
}
