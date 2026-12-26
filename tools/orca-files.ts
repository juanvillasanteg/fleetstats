// Where the files of Orca are, from its `orca` command on the PATH: the first that has the one asked for.
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathFolders } from '../src/cli.ts'

/** The program it runs plugins in, from Orca 1.4.317 on, and what makes that run a script (in-orca.ts). */
export const PROGRAM = join('runtime', 'bun-aot', process.platform === 'win32' ? 'orca-runtime.exe' : 'orca-runtime')
export const RUN_SCRIPT = ['--orca-internal-child', 'run-script']

/** The folder with what comes with that Orca, if `file` is in it; or null. */
export function orcaResources(file: string): string | null {
  const commands = pathFolders(process.env.PATH, process.platform).flatMap((dir) => ['orca', 'orca-ide', 'orca.exe'].map((name) => join(dir, name)))
  const folders = commands.filter((command) => existsSync(command)).map((command) => join(dirname(realpathSync(command)), '..'))
  return folders.find((folder) => existsSync(join(folder, file))) ?? null
}
