// Installs a folder that has only what is published in the Orca it is given (.github/try-oldest.sh), as a
// person does, and opens its panel, which has to show what the worker reads.
//
//   node tools/smoke-oldest.ts <folder of Orca> <folder to install>
//
// Only on GitHub's machines: it could disturb an Orca that is open.
import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { _electron } from 'playwright-core'
import { en } from '../dashboard/src/text/en.ts'
import { check, run } from './smoke.ts'

const [orca, folder] = process.argv.slice(2)
if (!orca || !folder) throw new Error('It needs the folder of Orca and the one to install')
if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('It is only for GitHub Actions')

/** What `orca plugin` answers, also when it refuses, or why it could not start. */
async function plugin(...args: string[]): Promise<string> {
  const { stdout, stderr } = await promisify(execFile)(path.join(orca!, 'resources/bin/orca-ide'), ['plugin', ...args]).catch(({ stdout, stderr, message }) => ({ stdout, stderr: stderr || message }))
  console.log(stdout + stderr)
  return stdout + stderr
}

async function main(): Promise<void> {
  // GitHub's Linux does not let a program that is not installed make its sandbox.
  const app = await _electron.launch({ executablePath: path.join(orca!, 'orca-ide'), args: ['--no-sandbox'] })
  await app.firstWindow()
  await plugin('system', 'on')
  const [approval] = /ap1-\w+/.exec(await plugin('install', folder!)) ?? []
  check(approval !== undefined, 'Orca takes it, and asks to approve it')
  if (!approval) return

  await plugin('install', folder!, '--approve', approval)
  await plugin('open', 'local.fleetstats')
  const isPanel = (page: { url(): string }): boolean => page.url().startsWith('orca-plugin-frame:')
  const panel = app.windows().find(isPanel) ?? (await app.waitForEvent('window', isPanel).catch(() => null))
  // Only the worker reads the disk. The processor and the memory may be what Orca says.
  const read = await panel?.getByText(en['part.disk'], { exact: true }).waitFor().then(() => true, () => false)
  const text = await panel?.innerText('body').catch(String)
  if (!read) await plugin('logs', 'local.fleetstats')
  check(read === true, `the panel shows what the worker reads: ${JSON.stringify(text?.slice(0, 300) ?? 'it has not opened')}`)
}

await run(main, () => undefined)
