// What the code would start, without starting it: Node's own functions are replaced by ones that take
// note.
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { syncBuiltinESMExports } from 'node:module'
import { PassThrough } from 'node:stream'

export type Start = { file: string; args: readonly string[]; argv0?: string; env?: NodeJS.ProcessEnv; detached?: boolean; stdio?: childProcess.StdioOptions }

const SAYS = {
  // The first place it can be in on Windows does not have it.
  ...Object.fromEntries(['/nvidia-smi', 'NVSMI\\nvidia-smi.exe'].map((file) => [file, '1, 40, 9, 100, 8192, Example GPU, 00000000:01:00.0\n'])),
  '/route': '  interface: en0\n', '/ioreg': '+-o IntelAccelerator  <class IntelAccelerator, id 0x1, registered>\n    {\n      "PerformanceStatistics" = {"Device Utilization %"=3}\n    }\n', '/pmset': "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t70%; charging; 0:40 remaining present: true\n"
}

/** A program that says nothing and ends at once. */
function silent(): childProcess.ChildProcess {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), exitCode: 0, signalCode: null, kill: () => true })
  process.nextTick(() => {
    child.emit('exit', 0, null)
    child.emit('close', 0, null)
  })
  return child as unknown as childProcess.ChildProcess
}

/** Every program that `use` starts, and what src/start.ts had to refuse. One at a time: it replaces
 *  functions the whole process shares. */
export async function startedBy(use: () => Promise<unknown>): Promise<{ started: Start[]; refused: string[] }> {
  const started: Start[] = []
  const refused: string[] = []
  const real = { spawn: childProcess.spawn, execFile: childProcess.execFile, error: console.error }
  Object.assign(childProcess, {
    spawn: (file: string, args: readonly string[], options?: childProcess.SpawnOptions) => {
      started.push({ file, args, argv0: options?.argv0, env: options?.env, detached: options?.detached, stdio: options?.stdio })
      return silent()
    },
    execFile: (file: string, args: readonly string[], _options: unknown, done: (error: Error | null, stdout: string) => void) => {
      started.push({ file, args })
      // Not there, so that the next place it could be in is tried; but a Mac needs an interface, and a
      // battery and a GPU for their scripts to be asked.
      const says = Object.entries(SAYS).find(([name]) => file.endsWith(name))?.[1]
      process.nextTick(() => (says ? done(null, says) : done(Object.assign(new Error('not here'), { code: 'ENOENT' }), '')))
      return silent()
    }
  })
  syncBuiltinESMExports()
  // Only what src/start.ts says: Node writes warnings of its own there.
  console.error = (text: unknown) => void (String(text).startsWith('fleetstats: ') && refused.push(String(text)))
  try {
    await use()
  } finally {
    Object.assign(childProcess, { spawn: real.spawn, execFile: real.execFile })
    syncBuiltinESMExports()
    console.error = real.error
  }
  return { started, refused }
}
