// Runs a script in the program that Orca runs plugins in, which is not Node: it is Orca's own, with Bun
// inside. What works in one may not in the other.
//
//   node tools/in-orca.ts tools/smoke-system.ts
//
// It is the same program with the same Bun, but not the way a plugin starts: Orca has it load the plugin and
// talks to it, with little of the environment, and here it runs a script, with all of it. It does not take one
// as Bun does, not even with `BUN_BE_BUN`: it comes without Bun's command line, and without its test runner.
import { execFileSync, spawn } from 'node:child_process'
import path from 'node:path'
import { orcaResources, PROGRAM, RUN_SCRIPT } from './orca-files.ts'

const resources = orcaResources(PROGRAM)
if (!resources) throw new Error(`No \`orca\` command on the PATH comes with ${PROGRAM}: install Orca 1.4.317 or newer`)
const program = path.join(resources, PROGRAM)
// All it has of Bun's command. If one day it is not Bun, this fails.
const bun = execFileSync(program, ['--revision'], { encoding: 'utf8', env: { ...process.env, BUN_BE_BUN: '1' } })
console.log(`In Orca's program, with Bun ${bun.trim()}`)

const env = { ...process.env, ORCA_APP_RESOURCES_PATH: resources, BUN_OPTIONS: '--smol' }
const child = spawn(program, [...RUN_SCRIPT, ...process.argv.slice(2)], { stdio: 'inherit', env })
child.on('exit', (code) => process.exit(code ?? 1))
