// That the browser tests are all run, and once, when they are dealt out to several machines
// (dashboard/dev/parts.ts). What each machine ran is checked there, by .github/parts.sh.
import { readdirSync, readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const root = new URL('../', import.meta.url)
const read = (file: string): string => readFileSync(new URL(file, root), 'utf8')

test('every file of browser tests is in `npm run test:panel`, and none takes `test` from Node', () => {
  // Those that end in .test.ts are of `npm test`.
  const files = readdirSync(new URL('dashboard/', root), { recursive: true, encoding: 'utf8' })
    .map((file) => `dashboard/${file.replaceAll('\\', '/')}`)
    .filter((file) => /^dashboard\/(?!dist\/).*(?<!\.test)\.ts$/.test(file)).sort()
  const taking = (from: RegExp): string[] => files.filter((file) => from.test(read(file)))
  assert.deepEqual(taking(/['"]node:test['"]/), ['dashboard/dev/parts.ts'], 'every machine would run them')
  const named = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts['test:panel']!.match(/dashboard\/\S+\.ts/g)!
  assert.deepEqual(taking(/['"][./\w]*\/parts\.ts['"]/), named.sort(), 'no machine would run them')
})
