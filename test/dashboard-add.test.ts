// What the panel says to add another computer, or to see more of one (dashboard/src/model/add.ts). The hosts are
// invented.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { SCENES } from '../dashboard/dev/samples.ts'
import { FOUND_OUT_MS, installCommand, moreOf, readNow } from '../dashboard/src/model/add.ts'
import { inOrca } from '../dashboard/src/model/fleet.ts'
import type { MachineView } from '../src/model.ts'

const NOW = 1_800_000_000_000
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('that there is more to see of a host', () => {
  const said = (machine: MachineView, now = NOW): string => {
    const more = moreOf(machine, now)
    return more ? [more.plugin, ...more.ways.filter((way) => way === 'ssh')].join(', ') : ''
  }

  test('is said of each one with only what Orca tells, with why, and not over SSH with Windows', () => {
    assert.deepEqual(SCENES.basic(NOW).map((machine) => said(machine)), ['', 'absent, ssh', 'absent, ssh', 'absent', 'unsupported, ssh', 'running, ssh', 'running', 'installed, ssh', 'unknown, ssh'])
    for (const scene of ['three', 'sparse', 'ssh', 'ten'] as const) {
      assert.deepEqual(SCENES[scene](NOW).filter((machine) => said(machine)).map(({ id }) => id), scene === 'three' ? [] : ['basic'], `${scene}: not of one that is offline or waiting, or that has SSH, well or badly`)
    }
  })

  test('is said at once where Orca has said that it is not there or that it has no plugins, and of the rest once they have had time to be read in full', () => {
    const early = SCENES.basic(NOW).slice(1).map((machine) => {
      const { basicSince: _, ...rest } = machine
      assert.equal(said(rest), '', `${machine.name}: it is read in full`)
      assert.equal(said({ ...rest, basicSince: NOW - FOUND_OUT_MS }), said(machine))
      return said({ ...rest, basicSince: NOW - FOUND_OUT_MS + 1 })
    })
    assert.deepEqual(early, ['absent, ssh', 'absent, ssh', 'absent', 'unsupported, ssh', '', '', '', ''])
  })

  test('what is read of one now is said too', () => {
    const [, linux, , windows] = SCENES.basic(NOW)
    assert.deepEqual([linux, windows, { ...linux!, tier: 'full' }, { ...linux!, online: false, status: 'offline' }].map((machine) => readNow(machine as MachineView)), ['Only memory and an estimate of its CPU', 'Only memory', 'Read through its plugin', 'Offline'])
  })
})

describe('what installs FleetStats on a paired host', () => {
  /** The host, as it is named in the command. */
  const named = (name: string, more: Partial<MachineView> = {}): string => {
    const command = installCommand(SCENES.three(NOW), { id: 'env-1', name, ...more })
    const [, which] = /^orca plugin install juanvillasanteg\.fleetstats --environment "([^"]*)"$/.exec(command) ?? []
    assert.ok(which, command)
    return which
  }

  test('is what the README says, with the name that Orca has on this system', () => {
    const [windows, mac, linux] = (['three', 'one', 'sparse'] as const).map((scene) => installCommand(SCENES[scene](NOW)))
    const { id, repository } = JSON.parse(read('orca-plugin.json')) as { id: string; repository: string }
    // Orca names a plugin by the owner of its repository.
    assert.equal(windows, `orca plugin install ${repository.split('/').at(-2)}.${id} --environment "<its name in Orca>"`)
    assert.deepEqual([mac, linux], [windows, windows!.replace(/^orca/, 'orca-ide')])
    assert.ok(read('README.md').includes(`\n${windows}\n`))
  })

  test('has the name of the host in Orca, whatever it is called here', () => {
    const machine = { ...SCENES.basic(NOW)[1]!, called: 'Attic' }
    assert.ok(installCommand(SCENES.basic(NOW), machine).endsWith(' --environment "ci-runner-07"'))
    // Which is said then of one that Orca has, and not of this computer, whose name nobody has to write.
    const [local, , , over] = SCENES.ssh(NOW)
    assert.deepEqual([machine, { ...machine, called: undefined }, { ...local!, called: 'Desk' }, { ...over!, called: 'Attic' }].map((one) => inOrca(one as MachineView, true)), ['ci-runner-07 in Orca', null, null, null])
    // Until Orca says which hosts it has, one that was added over SSH first and is a paired one now goes by its address.
    assert.equal(inOrca({ ...over!, name: 'deploy@server:2222', called: 'Attic', ssh: { problem: null, retryAt: null } }, false), null)
  })

  const PLAIN = ['ci-runner-07', 'Build Box', 'Ana’s Mac mini', "Ana's Mac mini", 'nas.lan', 'Café (salón)', '工作站', 'сервер_2', '7']
  test('has its name where that is a plain one, and else its id', () => {
    assert.deepEqual(PLAIN.map((name) => named(name)), PLAIN)
    assert.equal(named('nas', { idOnly: true }), 'env-1', 'nor where Orca would not take it for that host')
    // What some terminal reads in its own way, and what would be read as an option or not seen.
    const odd = ['$HOME', '$(id)', '`id`', 'a"; id; "', 'a\\', '%PATH%', '!!', 'a!b', 'a & id', 'a|id', 'a;id', 'a^b', '<a>', 'a\nid', 'a\tb', 'a\u201d; id; \u201c', '\u201ea', '-x', '--help', '.hidden', ' nas', '\u200bnas', 'nas\u00a0', '\ufffdgpj', '~', '*', '#1', '@x', '{a,b}', "'a'", '']
    assert.deepEqual(odd.map((name) => named(name)), odd.map(() => 'env-1'))
    for (let code = 0; code < 0x3000; code += 1) {
      const letter = String.fromCharCode(code)
      if (/[\p{L}\p{M}\p{N} ._()'’-]/u.test(letter)) continue
      assert.equal(named(`a${letter}b`), 'env-1', `U+${code.toString(16)}`)
    }
  })

  test('is one argument, and the same name, in a shell', () => {
    // It has no sh.
    if (process.platform === 'win32') return
    for (const name of [...PLAIN, '$(id)']) {
      const said = execFileSync('sh', ['-c', installCommand([], { id: 'env-1', name }).replace(/^orca/, 'printf "%s\\n"')], { encoding: 'utf8' })
      assert.deepEqual(said.split('\n'), ['plugin', 'install', 'juanvillasanteg.fleetstats', '--environment', PLAIN.includes(name) ? name : 'env-1', ''])
    }
  })
})
