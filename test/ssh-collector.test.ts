import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import { assert, test } from 'orca/testing'
import { decodeBeacon } from '../src/beacon.ts'

if (process.platform === 'linux') {
  test('the standalone SSH collector reports its build version instead of appearing older than 1.4', () => {
    const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
    const bundle = buildSync({
      entryPoints: [fileURLToPath(new URL('../tools/ssh-collector.ts', import.meta.url))],
      bundle: true, platform: 'node', format: 'esm', target: 'node18', write: false
    })
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', bundle.outputFiles[0]!.text], {
      input: 'sample\n', encoding: 'utf8', timeout: 10_000
    })
    assert.equal(decodeBeacon(output.trimEnd().split('\n').at(-1))?.version, manifest.version)
  })

  test('the collector lists processes only in a sample, not in a plain reading', () => {
    const bundle = buildSync({
      entryPoints: [fileURLToPath(new URL('../tools/ssh-collector.ts', import.meta.url))],
      bundle: true, platform: 'node', format: 'esm', target: 'node18', write: false
    })
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', bundle.outputFiles[0]!.text], {
      input: 'reading\nsample\nreading\n', encoding: 'utf8', timeout: 10_000
    })
    const kinds = output.trimEnd().split('\n').map((line) => line.split(' ')[0])
    assert.deepEqual(kinds, ['FLEETMON1', 'FLEETPS1', 'FLEETMON1', 'FLEETMON1'])
  })

  test('a request may say a panel is showing the machine, and nothing else', () => {
    const bundle = buildSync({
      entryPoints: [fileURLToPath(new URL('../tools/ssh-collector.ts', import.meta.url))],
      bundle: true, platform: 'node', format: 'esm', target: 'node18', write: false
    })
    const run = (input: string): string => execFileSync(process.execPath, ['--input-type=module', '-e', bundle.outputFiles[0]!.text], { input, encoding: 'utf8', timeout: 10_000, stdio: ['pipe', 'pipe', 'ignore'] })
    const kinds = run('reading watched\nsample watched\n').trimEnd().split('\n').map((line) => line.split(' ')[0])
    assert.deepEqual(kinds, ['FLEETMON1', 'FLEETPS1', 'FLEETMON1'])
    assert.throws(() => run('reading fast\n'))
    assert.throws(() => run('reading watched now\n'))
  })
}
