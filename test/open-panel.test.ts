// "Show FleetStats" (src/open-panel.ts) against a fake CLI: which key it opens, and what it runs.
import { assert, describe, test } from 'orca/testing'
import { chooseOwnKey, openOwnPanel, pluginKeyFromPath } from '../src/open-panel.ts'
import { envelope, errorResult, FakeCli, FakeTime, okResult } from './helpers.ts'

const ID = 'fleetstats'
const entry = (key: string, status = 'running', isDev = false) => ({ key, status, isDev, panels: true })

describe('which copy is this', () => {
  test('an installed copy is named by its folder; a development folder is not', () => {
    assert.equal(pluginKeyFromPath('/Users/u/Library/Application Support/orca/plugins/example-owner.fleetstats/0123456789abcdef0123/src/worker.ts', ID), 'example-owner.fleetstats')
    assert.equal(pluginKeyFromPath('C:\\Users\\u\\AppData\\Roaming\\orca\\plugins\\example-owner.fleetstats\\current\\src\\worker.ts', ID), 'example-owner.fleetstats')
    assert.equal(pluginKeyFromPath('/home/u/code/fleetstats/src/worker.ts', ID), null)
    assert.equal(pluginKeyFromPath('/home/u/plugins/someone.fleetstats/src/worker.ts', ID), null, 'no content-hash folder under it')
  })

  test('the path key wins when listed; else the only usable copy; else the development copy', () => {
    const both = [entry('local.fleetstats', 'running', true), entry('example-owner.fleetstats')]
    assert.equal(chooseOwnKey(both, 'example-owner.fleetstats', ID), 'example-owner.fleetstats')
    assert.equal(chooseOwnKey(both, null, ID), 'local.fleetstats')
    assert.equal(chooseOwnKey([entry('example-owner.fleetstats')], null, ID), 'example-owner.fleetstats')
    assert.equal(chooseOwnKey([entry('x.fleetstats', 'disabled')], null, ID), null)
  })
})

describe('openOwnPanel', () => {
  const list = (plugins: unknown[]) => okResult(envelope({ plugins }))

  test('lists this machine\'s plugins, then opens the panel with the CLI', async () => {
    const time = new FakeTime()
    const cli = new FakeCli(time, (args) =>
      args[1] === 'list'
        ? list([
            { pluginKey: 'local.fleetstats', status: 'running', isDev: true, panels: [{ id: 'fleet' }] },
            { pluginKey: 'someone.other', status: 'running', panels: [{ id: 'x' }] }
          ])
        : okResult(envelope({ pluginKey: 'local.fleetstats', panelId: 'fleet' }))
    )
    await openOwnPanel(cli.run, ID, '/home/u/code/fleetstats/src/worker.ts')
    assert.deepEqual(
      cli.calls.map((c) => c.args),
      [
        ['plugin', 'list', '--json'],
        ['plugin', 'open', 'local.fleetstats', '--panel', 'fleet', '--json']
      ]
    )
    assert.ok(cli.calls.every((c) => !c.args.includes('--environment')), 'only ever this machine')
  })

  test('fails loudly (Orca then says the command failed) when the CLI refuses', async () => {
    const time = new FakeTime()
    const cli = new FakeCli(time, (args) =>
      args[1] === 'list'
        ? list([{ pluginKey: 'local.fleetstats', status: 'running', isDev: true, panels: [{ id: 'fleet' }] }])
        : errorResult('no_workspace', 'Orca shows plugin panels beside an open workspace')
    )
    let message = ''
    try {
      await openOwnPanel(cli.run, ID, null)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    assert.match(message, /no workspace|open workspace/i)
  })

  test('does not guess when no copy is listed', async () => {
    const time = new FakeTime()
    const cli = new FakeCli(time, () => list([]))
    let failed = false
    try {
      await openOwnPanel(cli.run, ID, null)
    } catch {
      failed = true
    }
    assert.ok(failed)
    assert.equal(cli.calls.length, 1, 'nothing opened')
  })
})
