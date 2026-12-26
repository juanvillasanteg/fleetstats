// Runs a script in the program that Orca runs plugins in, which is not Node: it is Orca's own, with Bun
// inside. What works in one may not in the other.
//
//   node tools/in-orca.ts tools/smoke-system.ts
//
// It comes with Orca from 1.4.317 on, and is started here with the options that Orca 1.4.321 gives it for a
// plugin. An older Orca, some servers, and one where Bun has been turned off, run plugins in Node.
//
// That program does not take a script as Bun does (`BUN_BE_BUN` neither: it says that it comes without
// Bun's command line), only like this. Nor does it have `node:test`: `npm run test:bun` needs Bun itself.
import { spawn } from 'node:child_process'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { orcaResources, PROGRAM, RUN_SCRIPT } from './orca-files.ts'

const [script] = process.argv.slice(2)
if (process.env.FLEETSTATS_IN_ORCA) {
  // This is Orca's program already, or should be.
  if (!process.versions.bun) throw new Error(`Orca's program is not Bun any more, but Node ${process.version}`)
  await import(pathToFileURL(path.resolve(script!)).href)
} else {
  const resources = orcaResources(PROGRAM)
  if (!resources) throw new Error(`No \`orca\` command on the PATH comes with ${PROGRAM}: install Orca 1.4.317 or newer`)
  const env = { ...process.env, FLEETSTATS_IN_ORCA: '1', ORCA_APP_RESOURCES_PATH: resources, BUN_OPTIONS: '--smol' }
  const child = spawn(path.join(resources, PROGRAM), [...RUN_SCRIPT, import.meta.filename, ...process.argv.slice(2)], { stdio: 'inherit', env })
  child.on('exit', (code) => process.exit(code ?? 1))
}
