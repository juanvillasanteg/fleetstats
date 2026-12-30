// What the panel says of the WSLs of this Windows (dashboard/src/model/wsls.ts): which of them can be chosen, what there is
// to know of each, how one that rests is told from one with something wrong, and whose card it is in. The hosts are invented.
import { assert, describe, test } from 'orca/testing'
import { DISTROS, THRESHOLDS, withWsls, WSL_STATES, wslsTold, type WslIs } from '../dashboard/dev/samples.ts'
import { withoutWsl } from '../dashboard/src/data/binding.ts'
import { moreOf } from '../dashboard/src/model/add.ts'
import { addableTo } from '../dashboard/src/model/bar.ts'
import { beginsOf, computersOf, foldsOf, inOrca, parentOf, systemOf, tagOf, type Fleet } from '../dashboard/src/model/fleet.ts'
import { cardOf } from '../dashboard/src/model/host.ts'
import { rowsOf } from '../dashboard/src/model/hosts.ts'
import { lineOf } from '../dashboard/src/model/line.ts'
import { canSsh, doubtOf, readingOf, troubleOnPage } from '../dashboard/src/model/ssh.ts'
import { isComing, statusOf } from '../dashboard/src/model/status.ts'
import { wrongOf } from '../dashboard/src/model/story.ts'
import { besideOf, connectionOf } from '../dashboard/src/model/windows.ts'
import { toldSince, withChosen, wslsOf, type Known } from '../dashboard/src/model/wsls.ts'
import type { MachineView, WslSetup } from '../src/model.ts'

const NOW = 1_800_000_000_000
const [UBUNTU, DEBIAN] = DISTROS
const WHY = 'FleetStats never turns it on, and it can still turn itself off'

/** The two of them as `states` says, and what is seen of each where they are chosen: [name, on, what is in sight, on pointing]. */
const world = (...states: WslIs[]) => ({ machines: withWsls(states, NOW), told: wslsTold(states) })
const lines = ({ machines, told }: { machines: MachineView[]; told: WslSetup | null }, more: Pick<Known, 'asked' | 'left' | 'order'> = {}) =>
  wslsOf(machines, { told, ...more }).map(({ name, on, note, why, wrong }) => [name, on, wrong?.text ?? note, why])
const one = (is: WslIs, id = 'ubuntu'): MachineView => withWsls([is, 'closed'], NOW).find((machine) => machine.id === id)!
const fleetOf = (machines: MachineView[]): Fleet => ({ machines, now: NOW, period: 30 * 60_000, rate: 5_000, thresholds: THRESHOLDS, fahrenheit: false })

describe('which WSLs of this Windows can be chosen', () => {
  test('those that are on, off until somebody chooses them, by their names', () => {
    assert.deepEqual(lines(world('free', 'free')), [['Debian', false, undefined, WHY], ['Ubuntu', false, undefined, WHY]])
    assert.deepEqual(lines(world('closed', 'free')), [['Debian', false, undefined, WHY]], 'and none that is off, which is not told of')
    assert.deepEqual(lines(world('closed', 'closed')), [])
  })

  test('and those that were chosen, however they are, also while Windows does not say which there are', () => {
    for (const is of WSL_STATES.filter((is) => !['free', 'closed', 'paired'].includes(is))) {
      const { machines, told } = world(is, 'closed')
      for (const said of [told, null, { problem: 'broken', distros: [] } as WslSetup]) assert.deepEqual(lines({ machines, told: said }).map(([name, on]) => [name, on]), [['Ubuntu', true]], is)
    }
    // It has just been chosen, and there is no host yet.
    const { machines, told } = world('free', 'closed')
    assert.deepEqual(lines({ machines, told: withChosen(told, UBUNTU, 'ssh-1') }), [['Ubuntu', true, undefined, WHY]])
  })

  test('the ones that were chosen first, as they are there before the others; and none moves once it is on screen', () => {
    const names = (of: Parameters<typeof lines>[0], more?: Parameters<typeof lines>[1]) => lines(of, more).map(([name]) => name)
    const of = world('read', 'free')
    assert.deepEqual([names({ ...of, told: null }), names(of)], [['Ubuntu'], ['Ubuntu', 'Debian']])
    // As Debian is chosen and as Ubuntu is taken out: before the worker has answered, and after.
    const order = [UBUNTU, DEBIAN]
    const [debian, ubuntu] = [new Map([[DEBIAN, true]]), new Map([[UBUNTU, false]])]
    for (const now of [names(of, { order, asked: debian }), names(world('read', 'read'), { order }), names(of, { order, asked: ubuntu }), names(world('free', 'free'), { order })]) assert.deepEqual(now, ['Ubuntu', 'Debian'])
    assert.deepEqual([names(world('read', 'read')), names(world('free', 'free'))], [['Debian', 'Ubuntu'], ['Debian', 'Ubuntu']], 'the next time, by their names')
    // One that comes then goes under the ones there are, whatever its name is.
    assert.deepEqual(names(world('free', 'free'), { order: [UBUNTU] }), ['Ubuntu', 'Debian'])
  })

  test('and what was known is so until Windows says which are on', () => {
    const [good, none] = [world('free', 'free').told!, { problem: 'broken', distros: [] } satisfies WslSetup]
    const half: WslSetup = { problem: 'broken', distros: good.distros.map(({ distro, name }) => ({ distro, name })) }
    const forbidden: WslSetup = { ...half, problem: 'wsl-forbidden' }
    for (const now of [null, none, half, forbidden]) assert.equal(toldSince(good, now), good)
    const off = world('closed', 'closed').told
    assert.deepEqual([toldSince(good, off), toldSince(null, none), toldSince(none, half), toldSince(none, good), toldSince(none, null), toldSince(null, null)], [off, none, half, good, none, null])
  })

  test('but none that is in the fleet by itself, where that leaves no other; with a doubt, all of them', () => {
    assert.deepEqual([lines(world('paired', 'closed')), lines(world('paired', 'paired'))], [[], []])
    assert.deepEqual(lines(world('paired', 'free')).map(([name]) => name), ['Debian', 'Ubuntu'], 'nobody knows which of the two it is')
    assert.deepEqual(lines(world('paired', 'read')).map(([name, on]) => [name, on]), [['Debian', true]], 'that one is not it')
    // One that is off now is another one, and Orca alone does not say enough of one with no plugin.
    const { machines, told } = world('paired', 'closed')
    for (const change of [{ online: false, status: 'offline' as const }, { tier: 'basic' as const }, { host: { ...machines[1]!.host, hostname: 'other' } }]) {
      assert.equal(lines({ machines: [machines[0]!, { ...machines[1]!, ...change }], told }).length, 1, JSON.stringify(change).slice(0, 60))
    }
  })

  test('what has just been chosen is so before the worker has answered, and one taken out stays while they are on screen', () => {
    const asked = new Map([[UBUNTU, false], [DEBIAN, true]])
    assert.deepEqual(lines(world('off', 'free'), { asked, order: [UBUNTU, DEBIAN] }).map(([name, on]) => [name, on]), [['Ubuntu', false], ['Debian', true]])
    const { machines, told } = world('off', 'closed')
    const out = { machines: withoutWsl(machines, UBUNTU), told: withChosen(told, UBUNTU, null) }
    assert.deepEqual([lines(out), lines(out, { left: new Set([UBUNTU]) })], [[], [['Ubuntu', false, undefined, WHY]]])
    // One that is not in Windows any more is nowhere to be chosen again.
    const gone = world('gone', 'closed')
    assert.deepEqual(lines({ machines: withoutWsl(gone.machines, UBUNTU), told: withChosen(gone.told, UBUNTU, null) }, { left: new Set([UBUNTU]) }), [])
  })

  test('one that is taken out and Orca has goes on being there, as it was', () => {
    const { machines } = world('twin', 'read')
    const without = DISTROS.reduce<MachineView[]>((all, distro) => withoutWsl(all, distro), machines)
    assert.deepEqual(without.map(({ id, wsl }) => [id, wsl]), [['local', undefined], ['ubuntu-paired', undefined]])
  })

  test('they are lines under this computer in the settings, and no host more there; with none, all is as it was', () => {
    const { machines, told } = world('off', 'free')
    const rows = (known?: { told: WslSetup }) => rowsOf(machines, NOW, [], known).map(({ id, companions }) => [id, companions.map(({ system, text, name, option }) => [system, text, name, option])])
    const debian = ['linux', 'Its WSL: Debian', 'Show Debian, a WSL of Windows', 'Show its WSL: Debian']
    const ubuntu = ['linux', 'Its WSL: Ubuntu', 'Show Ubuntu, a WSL of Windows', 'Show its WSL: Ubuntu']
    assert.deepEqual([rows({ told }), rows()], [[['local', [ubuntu, debian]]], [['local', [ubuntu]]]])
    assert.deepEqual(rowsOf(world('closed', 'closed').machines, NOW)[0]!.companions, [])
  })
})

describe('what there is to know of each', () => {
  const said = (is: WslIs) => lines(world(is, 'closed'))[0]!.slice(2)
  test('that it is off or that nobody is using it, each in its words, and why', () => {
    assert.deepEqual([said('read'), said('off'), said('unused')], [
      [undefined, WHY],
      ['Off', 'FleetStats never turns it on. It is read again once you use it.'],
      ['Not in use', 'Nobody is using it, so FleetStats leaves it alone, for it to turn itself off.']
    ])
  })
  test('which host it is, where it is there once', () => assert.deepEqual(said('twin'), ['It is desk-ubuntu', undefined]))
  test('and what is wrong, with what to do if there is anything', () => {
    // Nor is it said that it can turn itself off: of one that is gone that is not so.
    for (const is of ['gone', 'forbidden', 'no-interop', 'broken'] as const) assert.equal(said(is)[1], undefined, is)
    assert.deepEqual((['gone', 'forbidden', 'no-interop', 'broken'] as const).map((is) => said(is)[0]), ['No longer in Windows', 'WSL is not allowed here', 'No Windows programs', 'It does not answer'])
    for (const is of ['gone', 'forbidden', 'no-interop', 'broken'] as const) {
      const trouble = troubleOnPage(one(is), { now: NOW, windows: true })!
      const all = [trouble.title, ...trouble.text, ...trouble.look.flatMap(({ text, answer }) => [text, answer ?? '']), ...trouble.more].join(' ')
      assert.ok(trouble.text.length || trouble.look.length, is)
      // Not a word of what only the code says, nor of what has nothing to do with it.
      assert.ok(!/interop|ssh|undefined/i.test(all.replace('[interop]', '')), all)
      assert.deepEqual([trouble.tone, trouble.next?.replace('\u00a0', ' '), trouble.command, trouble.note], ['plain', 'Next try in 9 min', null, null], is)
      assert.equal(readingOf(one(is)).text, trouble.title)
    }
  })
})

describe('one that rests', () => {
  for (const [is, word] of [['off', 'Off'], ['unused', 'Not in use']] as const) {
    test(`is ${word.toLowerCase()}, which is no warning and nothing wrong`, () => {
      const machine = one(is)
      assert.deepEqual([statusOf(machine), wrongOf(machine, fleetOf([machine])), troubleOnPage(machine, { now: NOW, windows: true }), isComing(machine)], [{ level: is, alarm: false, metric: null }, null, null, false])
      const card = cardOf(machine, fleetOf([one(is)]))
      assert.deepEqual([card.how.text, card.alarm, card.trouble], [word, false, null])
      const [text, ...others] = lineOf(card).said
      assert.deepEqual([text?.text, text?.red, others], [word, false, []])
      assert.match(text!.words, /^(Off|Not in use)\. .+ /)
      // One that has not been read since Orca started is not said to have given no answer.
      assert.equal(cardOf({ ...machine, lastSeenAt: null }, fleetOf([machine])).aside, '')
    })
  }
  test('and any other that is not read is offline, with what is wrong', () => {
    const card = cardOf(one('broken'), fleetOf([one('broken')]))
    assert.deepEqual([card.level, lineOf(card).said.map(({ text, red }) => [text, red])], ['offline', [['It does not answer', false]]])
  })
})

describe('in the fleet', () => {
  test('it hangs from this Windows, in one line until somebody opens it, and is not one that the person has added', () => {
    for (const is of ['read', 'off', 'broken'] as const) {
      const machines = withWsls([is, is], NOW)
      assert.deepEqual(computersOf(machines).map((all) => all.map(({ id }) => id)), [['local', 'ubuntu', 'debian']], is)
      assert.deepEqual(machines.map((machine) => beginsOf(machine).hangs), [false, true, true])
      assert.equal(foldsOf(machines.map(beginsOf), []), null, 'there is one of those only')
      // Whatever it calls itself, and before it has said it.
      const nameless = { ...machines[1]!, host: { ...machines[1]!.host, hostname: null, platform: null, wsl: undefined } } as MachineView
      assert.deepEqual([parentOf(nameless, machines)?.id, tagOf(nameless, machines), systemOf(nameless)], ['local', 'WSL on Windows', 'linux'])
    }
  })
  test('what is of the computer is only said by its Windows', () => {
    const machines = withWsls(['read', 'closed'], NOW)
    const given = machines.map((machine) => ({ ...machine, system: { ...machine.system!, power: { cpuW: 20, gpuW: null } } })) as MachineView[]
    const [windows, wsl] = given.map((machine) => cardOf(machine, fleetOf(given)))
    assert.deepEqual([windows!.watts !== null, wsl!.watts, wsl!.battery, wsl!.graphs.map(({ part }) => part)], [true, null, null, ['cpu', 'memory']])
    assert.deepEqual([besideOf(given[1]!, given, true)?.id, besideOf(given[1]!, given, false)], ['local', null])
  })
  test('it has no connection of its own to choose, nor more to see with the plugin', () => {
    const machine = one('read')
    assert.deepEqual([canSsh(machine), connectionOf(one('broken'), [one('broken')]), moreOf({ ...machine, basicSince: 1 }, NOW)], [false, null, null])
    const joined = { ...one('twin', 'ubuntu-paired'), wsl: { ...one('read').wsl!, only: undefined } } as MachineView
    assert.deepEqual([canSsh(joined), canSsh(one('twin', 'ubuntu-paired'))], [false, true], 'also as one that Orca has, once it is read from here')
    assert.equal(readingOf(joined).text, 'WSL')
  })
  test('called something else here, it is not said to have another name in Orca, which does not have it', () => {
    assert.deepEqual([inOrca({ ...one('read'), called: 'Penguin' }, true), inOrca({ ...one('twin', 'ubuntu-paired'), called: 'Penguin' }, true)], [null, 'desk-ubuntu in Orca'])
  })
  test('one that looks the same as a paired one is asked about, as any other', () => {
    const machines = withWsls(['like', 'closed'], NOW)
    const doubt = doubtOf(machines.find(({ id }) => id === 'ubuntu')!, machines)
    assert.deepEqual([doubt?.title, doubt?.act], ['It may be desk-ubuntu', 'join'])
  })
  test('in the status bar it says beside its name that it is a WSL, also before it has been read', () => {
    const machines = withWsls(['off', 'closed'], NOW).map((machine) => (machine.id === 'ubuntu' ? { ...machine, host: { ...machine.host, wsl: undefined } } : machine))
    assert.deepEqual(addableTo([], machines).filter(({ id }) => id === 'ubuntu').map(({ name, aside }) => [name, aside]), [['Ubuntu', 'WSL']])
  })
})
