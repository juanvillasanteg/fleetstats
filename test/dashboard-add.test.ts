// What the panel says to add another computer, or to see more of one (dashboard/src/model/add.ts). The hosts are
// invented.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { SCENES, type Scene } from '../dashboard/dev/samples.ts'
import { installCommand, waysOf } from '../dashboard/src/model/add.ts'
import type { MachineView } from '../src/model.ts'

const NOW = 1_800_000_000_000
const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const of = (scene: Scene, id: string): MachineView => SCENES[scene](NOW).find((machine) => machine.id === id)!

describe('the ways to see more of a host', () => {
  const ways = (machine: MachineView, now = NOW): string => {
    const { install, ssh } = waysOf(machine, now) ?? {}
    return [install && 'install', ssh && 'ssh'].filter(Boolean).join(' ')
  }

  test('are for one that is read and has only what Orca tells; over SSH, not with Windows', () => {
    assert.deepEqual(SCENES.basic(NOW).map((machine) => ways(machine)), ['', 'install ssh', 'install ssh', 'install', 'ssh'], 'nor is a plugin that is there installed again')
    for (const scene of ['three', 'sparse', 'ssh', 'ten'] as const) {
      assert.deepEqual(SCENES[scene](NOW).filter((machine) => ways(machine)).map(({ id }) => id), scene === 'three' ? [] : ['basic'], `${scene}: not of one that is offline or waiting, or that has SSH, well or badly`)
    }
    const { processes, ...windows } = SCENES.basic(NOW)[3]!
    assert.equal(ways({ ...windows, processes: { ...processes!, reason: 'publishing-off' } }), '', 'there is nothing to offer')
  })

  test('are not said while its plugin may only not have been read yet', () => {
    const basic = of('basic', 'basic')
    const [first] = basic.history.t as [number]
    const unknown: MachineView = { ...basic, processes: { state: 'unavailable', reason: 'not-read-yet', takenAt: null } }
    assert.deepEqual([first, first + 19_000, first + 21_000].map((now) => ways(unknown, now)), ['', '', 'install ssh'], 'an Orca that does not say it never does')
    assert.equal(ways({ ...unknown, history: { t: [], cpu: [], mem: [] } }), '')
  })
})

describe('what installs FleetStats on a paired host', () => {
  /** The host, as it is named in the command. */
  const named = (name: string, more: Partial<MachineView> = {}): string => {
    const command = installCommand(SCENES.three(NOW), { ...of('basic', 'basic'), id: 'env-1', name, ...more })
    const [, which] = /^orca plugin install juanvillasanteg\.fleetstats --environment "([^"]*)"$/.exec(command) ?? []
    assert.ok(which, command)
    return which
  }

  test('is what the README says, with the name that Orca has on this system', () => {
    const [windows, mac, linux] = (['three', 'one', 'sparse'] as const).map((scene) => installCommand(SCENES[scene](NOW)))
    const { id, repository } = JSON.parse(read('orca-plugin.json')) as { id: string; repository: string }
    // Orca names a plugin by the owner of its repository.
    assert.equal(windows, `orca plugin install ${repository.split('/').at(-2)}.${id} --environment "<host name>"`)
    assert.deepEqual([mac, linux], [windows, windows!.replace(/^orca/, 'orca-ide')])
    assert.ok(read('README.md').includes(`\n${windows}\n`))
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
