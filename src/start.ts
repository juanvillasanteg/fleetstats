// The only file that starts a program: one in src/programs.ts, asked what it says there. Anything
// else is refused before it starts, as a program that is not on this computer would be. Never
// through a shell, which would read the arguments its own way.
//
// Cost: about a microsecond, where starting a program takes a thousand times that or more.
import childProcess from 'node:child_process'
import { PROGRAMS, type Program } from './programs.ts'

/** `%SystemRoot%\…` is the rest of the path in whichever folder Windows is; `<…>` is any file. */
function isFile(file: string, listed: string): boolean {
  if (listed.startsWith('<')) return true
  if (listed.startsWith('%')) return file.endsWith(listed.replace(/^%\w+%/, ''))
  return file === listed
}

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
  return program.files.some((listed) => isFile(file, listed)) && program.asks.some((asked) => isAsked(args, asked))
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
