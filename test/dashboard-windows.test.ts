// What the panel says of the Windows of a WSL that is read over SSH (dashboard/src/model/windows.ts): where it can be
// chosen, what it costs, why it cannot be read, and the way from each of the two to the other. The hosts are invented.
import { assert, describe, test } from 'orca/testing'
import { PROBLEMS, SCENES } from '../dashboard/dev/samples.ts'
import { addableTo } from '../dashboard/src/model/bar.ts'
import { systemOf, tagOf } from '../dashboard/src/model/fleet.ts'
import { rowsOf } from '../dashboard/src/model/hosts.ts'
import { canSsh, testSaid, troubleOnPage } from '../dashboard/src/model/ssh.ts'
import { besideOf, connectionOf, offersWindows, windowsChoice } from '../dashboard/src/model/windows.ts'
import type { MachineView, SshProblem, SshTest } from '../src/model.ts'

const NOW = 1_800_000_000_000
const machines = SCENES.windows(NOW)
const one = (id: string, all: readonly MachineView[] = machines): MachineView => all.find((machine) => machine.id === id)!
const COST = 'About 150 MB of its RAM'

describe('showing the Windows of a WSL', () => {
  const choice = (id: string, all = machines) => windowsChoice(one(id, all), all)
  test('is among the options of a WSL that is read over SSH, with what it costs', () => {
    assert.deepEqual([choice('wsl-alone'), choice('workstation')], [{ on: false, why: COST }, { on: true, why: COST }])
    // One that cannot be read just now, it or its Windows, has it too: that is where it is taken out. Of one that has not
    // been read since Orca started it is not even known that it is a WSL.
    assert.equal(one('locked').host.wsl, undefined)
    assert.deepEqual([choice('closed'), choice('locked')], [{ on: true, why: COST }, { on: true, why: COST }])
  })
  test('and of no other host: not of its Windows, nor of one that is not a WSL or is not read over SSH', () => {
    assert.deepEqual(['its-windows', 'local'].map((id) => choice(id)), [null, null])
    const ssh = SCENES.ssh(NOW)
    assert.equal(choice('linux-amd', ssh), null)
    const paired = machines.map((machine) => (machine.id === 'wsl-alone' ? { ...machine, ssh: undefined } : machine))
    assert.equal(choice('wsl-alone', paired), null)
  })
  test('is not asked where that Windows is there already, and says which one it is where it was', () => {
    assert.deepEqual(choice('wsl'), { on: true, note: 'It is this computer' })
    const away = machines.map((machine) => (machine.id === 'local' ? { ...machine, kind: 'remote' as const, name: 'desk' } : machine))
    assert.deepEqual(choice('wsl', away), { on: true, note: 'It is desk' })
    const before = machines.map((machine) => (machine.id === 'wsl' ? { ...machine, ssh: { problem: null, retryAt: null } } : machine))
    assert.equal(choice('wsl', before), null)
    // Another WSL of the same computer, whose Windows is read through the first.
    const second: MachineView = { ...one('wsl-alone'), id: 'second', host: { ...one('workstation').host } }
    assert.equal(choice('second', [...machines, second]), null)
    const both: MachineView = { ...second, ssh: { problem: null, retryAt: null, windows: 'its-windows' } }
    assert.deepEqual(choice('second', [...machines, both]), { on: true, note: 'Read from render-wsl' })
  })
})

describe('the sheet offers it', () => {
  const answer: SshTest = { ok: true, same: null, found: { cores: 8, memory: 2 ** 34 }, known: null, name: 'render-box', wsl: true }
  const offers = (test: Parameters<typeof offersWindows>[0], chosen: Parameters<typeof offersWindows>[1] = null) => offersWindows(test, chosen, machines)
  test('of a new one that says that it is a WSL, and of nothing else', () => {
    const { wsl: _, ...other } = answer
    assert.deepEqual([answer, other, { ok: false, problem: 'denied' } as const, 'trying' as const, 'lost' as const, null].map((test) => offers(test)), [true, false, false, false, false, false])
  })
  test('but not of one that is read already, whose page has it, nor when that Windows is there by its name', () => {
    assert.deepEqual([offers(answer, { alias: 'render' }), offers({ ...answer, name: 'Desk-4' }), offers({ ...answer, name: null })], [false, false, true])
  })
  test('and says beside its name that it is one', () => {
    const said = (test: SshTest) => testSaid(test, { to: { alias: 'render' }, machine: null, isNew: true, chosen: null, windows: false })
    const { wsl: _, ...other } = answer
    assert.deepEqual([said(answer).aside, said(other).aside], ['WSL', null])
  })
})

describe('the Windows that is read through its WSL', () => {
  const its = one('its-windows')
  test('has no connection of its own to look at: the one that may be wrong is that of its WSL', () => {
    assert.equal(canSsh(its), false)
    assert.deepEqual(['closed-windows', 'locked-windows', 'locked', 'wsl-alone'].map((id) => connectionOf(one(id), machines)), [null, 'locked', 'locked', 'wsl-alone'])
    // The second connection to that WSL may be the one that fails. What is said of it leads there, or says what to look at.
    const failing = (problem: SshProblem): MachineView => ({ ...its, ssh: { ...its.ssh!, problem } })
    const all: SshProblem[] = [...PROBLEMS, 'no-windows', 'no-powershell']
    for (const problem of all) {
      const said = troubleOnPage(failing(problem), { now: NOW, windows: false })!
      if (said.note !== null) assert.equal(connectionOf(failing(problem), machines), 'workstation', problem)
      else assert.ok(said.look.length || said.text.length, problem)
    }
    assert.deepEqual(all.filter((problem) => connectionOf(failing(problem), machines) === null).sort(), ['broken', 'no-powershell', 'no-windows'])
  })
  test('is told from the others that are called so by which one its WSL is, wherever they are listed', () => {
    const those = machines.filter(({ id }) => id.endsWith('-windows'))
    const told = ['Read from render-wsl', 'Read from ci-wsl', 'Read from lab-wsl']
    assert.deepEqual(those.map((machine) => tagOf(machine, machines)), told)
    assert.deepEqual(addableTo([], machines).filter(({ id }) => id.endsWith('-windows')).map(({ name, aside }) => [name, aside]), told.map((aside) => ['Windows', aside]))
    assert.equal(tagOf(its, [its]), 'Read from its WSL', 'while Orca has not said that it has that one')
  })
  test('is under its WSL in the settings, and not a host more there, with what is wrong when it is not read', () => {
    const rows = (asked?: ReadonlyMap<string, boolean>) => rowsOf(machines, NOW, [], { asked }).map(({ id, companions: [windows] }) => [id, windows && [windows.on, windows.note ?? windows.why, windows.wrong?.text]])
    assert.deepEqual(rows(), [
      ['local', undefined],
      ['wsl', [true, 'It is this computer', undefined]],
      ['workstation', [true, COST, undefined]],
      ['closed', [true, COST, 'WSL cannot start it']],
      ['locked', [true, COST, 'Access denied']],
      ['wsl-alone', [false, COST, undefined]]
    ])
    // What has just been chosen is so before Orca has answered, there and among the options of its page.
    const asked = new Map([['workstation', false], ['wsl-alone', true], ['wsl', false]])
    assert.deepEqual(rows(asked).flatMap(([id, windows]) => (asked.has(id as string) ? [windows![0]] : [])), [false, false, true])
    assert.deepEqual([windowsChoice(one('wsl-alone'), machines, asked)?.on, windowsChoice(one('wsl-alone'), machines)?.on], [true, false])
  })
  test('is known to be a Windows before anything of it has been read', () => {
    const before = { ...its, host: { ...its.host, platform: null } }
    assert.deepEqual([systemOf(before), systemOf({ ...before, ssh: undefined })], ['windows', null])
  })
})

describe('the page of each of the two', () => {
  const beside = (id: string, live = true) => {
    const there = besideOf(one(id), machines, live)
    return there && [there.id, there.system, there.text]
  }
  test('leads to the other, whether or not they can be read', () => {
    for (const live of [true, false]) {
      assert.deepEqual([beside('its-windows', live), beside('workstation', live)], [['workstation', 'linux', 'Its WSL'], ['its-windows', 'windows', 'Its Windows']])
    }
  })
  test('and that of a WSL whose Windows is there by itself, to what only that one knows, while it is read', () => {
    const there = besideOf(one('wsl'), machines, true)!
    assert.deepEqual([there.id, there.system, there.text, there.why], ['local', null, 'In Windows', 'Temperature, power and battery, in Windows'])
    assert.equal(beside('wsl', false), null)
  })
  test('and no other page has it', () => assert.deepEqual([beside('wsl-alone'), beside('local')], [null, null]))
})
