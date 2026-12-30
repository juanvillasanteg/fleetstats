// Starts the worker of a folder that has only what is published (.github/try-pack.sh), as Orca does. A file
// that it needs and is not published stops it here. It also looks for what is linked in the texts that
// people read there, and is not there.
//
//   node tools/smoke-published.ts <folder>
//   node tools/in-orca.ts tools/smoke-published.ts <folder>
//
// Nothing of the worker is made up. It is only told of an `orca` command that is not there, to read no
// other host.
import './test-kit.ts'
import { existsSync, globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { TestWorker } from 'orca/testing'
import { check, run, RUNTIME } from './smoke.ts'

const [folder] = process.argv.slice(2)
if (!folder) throw new Error('It needs the folder to try')
// Orca's kit takes the manifest of the current one.
process.chdir(folder)

/** The files that a text shows or links to: not whole addresses, nor other parts of the same text. */
function linked(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const all = (pattern: RegExp): string[] => [...text.matchAll(pattern)].map(([, link]) => link!)
  const links = [
    ...all(/(?:\]\(|^ {0,3}\[[^\]]+\]:|\b(?:src|href)=["']?)\s*<?([^)\s>"']+)/gm),
    ...all(/\bsrcset=["']([^"']+)/g).flatMap((set) => set.split(',').map((one) => one.trim().split(/\s/)[0]!))
  ]
  return links.filter((link) => !/^([a-z]+:|#)/i.test(link)).map((link) => path.join(path.dirname(file), link.replace(/[?#].*/, '')))
}

let worker: TestWorker | undefined

async function main(): Promise<void> {
  console.log(RUNTIME)
  for (const text of globSync('**/*.md')) {
    const missing = linked(text).filter((file) => !existsSync(file))
    check(missing.length === 0, `${text}: all it links to is there${missing.length ? `, but for ${missing.join(' and ')}` : ''}`)
  }

  // It finds no Orca, for the one that may be open here to be asked nothing.
  Object.assign(process.env, { HOME: path.resolve('nowhere'), PATH: '', ORCA_APP_RESOURCES_PATH: '' })
  const { mockHost, mountWorker } = await import('orca/testing')
  const module = await import(pathToFileURL(path.resolve('src/worker.ts')).href)
  worker = await mountWorker(module, { host: mockHost() })
  const { machines } = await worker.request('fleet.snapshot')
  check(machines.length === 1, `the worker: it starts, and has this computer alone (${machines.length} hosts)`)
  check(worker.refusals.length === 0, `the worker: Orca refuses nothing it asks for (${worker.refusals.map(({ method, code }) => `${method}: ${code}`).join(', ') || 'nothing'})`)
}

await run(main, () => void worker?.deactivate())
