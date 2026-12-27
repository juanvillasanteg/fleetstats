// Starts the worker of a folder that has only what is published (.github/try-pack.sh), as Orca does. A file
// that it needs and is not published stops it here. It also looks for what is linked in the texts that
// people read there, and is not there.
//
//   node tools/in-orca.ts tools/smoke-published.ts <folder>
//
// Nothing of the worker is made up. It is only told of an `orca` command that is not there, to read no
// other host.
import './test-kit.ts'
import { existsSync, globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { TestWorker } from 'orca/testing'
import { check, run } from './smoke.ts'

const folder = path.resolve(process.argv[2] ?? '.')

/** The files that a text shows or links to: not whole addresses, nor other parts of the same text. */
function linked(file: string): string[] {
  const text = readFileSync(path.join(folder, file), 'utf8')
  const links = [...text.matchAll(/\]\(([^)\s]+)|\b(?:src|srcset|href)="([^"\s]+)/g)].map(([, link, attribute]) => (link ?? attribute)!)
  return links.filter((link) => !/^([a-z]+:|#)/i.test(link)).map((link) => path.join(path.dirname(file), link.replace(/#.*/, '')))
}

let worker: TestWorker | undefined

async function main(): Promise<void> {
  for (const text of globSync('**/*.md', { cwd: folder })) {
    const missing = linked(text).filter((file) => !existsSync(path.join(folder, file)))
    check(missing.length === 0, `${text}: all it links to is there${missing.length ? `, but for ${missing.join(' and ')}` : ''}`)
  }

  const { mockHost, mountWorker } = await import('orca/testing')
  const module = await import(pathToFileURL(path.join(folder, 'src/worker.ts')).href)
  worker = await mountWorker(module, { host: mockHost({ settings: { cliPath: path.join(folder, 'no-orca') } }) })
  const { machines } = await worker.request('fleet.snapshot')
  check(machines.length === 1, `the worker: it starts, and has this computer alone (${machines.length} hosts)`)
  check(worker.refusals.length === 0, `the worker: Orca refuses nothing it asks for (${worker.refusals.map(({ method, code }) => `${method}: ${code}`).join(', ') || 'nothing'})`)
}

await run(main, () => void worker?.deactivate())
