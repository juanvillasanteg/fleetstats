// What the panel says of reading a host over SSH (dashboard/src/model/ssh.ts): which name it offers
// first, and what each outcome is in words. The hosts are invented.
import { assert, test } from 'orca/testing'
import { ALIASES, SCENES } from '../dashboard/dev/samples.ts'
import { canSsh, doubtOf, likeliest, offered, offersSsh, onWindows, problemSaid, rowsOf, testSaid, troubleOf, troubleStory } from '../dashboard/src/model/ssh.ts'
import type { FleetView } from '../dashboard/src/data/binding.ts'
import { isAlone } from '../dashboard/src/model/notice.ts'
import type { MachineView, SshProblem, SshTest } from '../src/model.ts'

const NOW = 1_800_000_000_000
const GIB = 2 ** 30
const named = (name: string, hostname: string | null = null) => ({ name, host: { hostname } }) as MachineView

test('the alias that is like the name of the host comes first, and none when it is not clear', () => {
  const first = (name: string, aliases = ALIASES, hostname: string | null = null) => likeliest(named(name, hostname), aliases)
  assert.deepEqual(['db-02', 'DB02.lan', 'render-box', 'ci-runner-07', 'Pi'].map((name) => first(name)), ['db02', 'db02', 'render', 'ci-07', 'pi'])
  assert.equal(first('Studio', ['alice@mac-studio.lan', 'other']), 'alice@mac-studio.lan')
  assert.equal(first('Kitchen', ALIASES, 'gitea.lan'), 'gitea', 'by the name it gives itself')
  // The same one but for how it is written is better than one that has a part of it.
  assert.equal(first('web', ['web-1', 'web', 'web-2']), 'web')
  assert.equal(first('web-3', ['web-1', 'web-2']), null)
  assert.equal(first('web', ['web-1', 'web-2']), null, 'either could be')
  assert.equal(first('a-box', ['a', 'b']), null, 'one letter says nothing')
  assert.equal(first('gateway', ALIASES), null)
  assert.equal(likeliest(null, ALIASES), null)
})

test('writing leaves the names that have it, and one that has been picked all of them', () => {
  assert.deepEqual(offered(ALIASES, '', 'render').slice(0, 3), ['render', 'bastion', 'ci-07'])
  assert.deepEqual(offered(ALIASES, 'B', null), ['bastion', 'db02'])
  assert.equal(offered(ALIASES, 'pi', null).length, ALIASES.length)
  assert.deepEqual(offered(ALIASES, 'zz', 'render'), [])
})

const PROBLEMS: SshProblem[] = ['key-unknown', 'key-changed', 'denied', 'no-answer', 'refused', 'no-alias', 'waiting', 'no-ssh', 'bad-config', 'not-supported', 'broken', 'unclear']

test('each problem says what happened and what to do, and only a key that has changed is a warning', () => {
  const said = PROBLEMS.map((problem) => problemSaid(problem, 'render', false))
  assert.equal(new Set(said.map(({ title }) => title)).size, PROBLEMS.length)
  for (const { title, text, save, tone, command } of said) {
    assert.ok(text.join(' ').length > 40, title)
    assert.ok(!/ssh\.|\{/.test(title + text.join()), title)
    assert.equal(save, null, 'there is nothing to keep')
    assert.equal(tone, title === 'Its key has changed' ? 'red' : 'plain')
    assert.ok(command === null || command === 'ssh render')
  }
  // Never how to get past it as if it were nothing.
  const changed = problemSaid('key-changed', 'render', false)
  assert.equal(changed.command, null)
  assert.ok(changed.text.some((text) => /Do not accept/.test(text)) && changed.text.some((text) => /pretending/.test(text)))
  assert.ok(!/ssh-keygen -R|StrictHostKeyChecking/.test(JSON.stringify(said)))
  assert.equal(problemSaid('denied', null, false).command, null, 'where the alias is not known')
})

test('what to do is what helps, on the computer it has to be done', () => {
  const all = (problem: SshProblem, windows = false) => problemSaid(problem, 'render', windows).text.join(' ')
  assert.match(all('denied'), /cannot give a password/)
  assert.deepEqual([false, true].map((windows) => /open Orca from that terminal/.test(all('denied', windows))), [true, false], 'the agent of Windows is one for all')
  assert.deepEqual([false, true].map((windows) => /service, which comes turned off/.test(all('denied', windows))), [false, true], 'and has to be turned on first')
  // It may be that, or that the name is not being found; and whatever is there may ask for anything.
  assert.match(all('waiting'), /security key.*network/)
  assert.ok(!/do what it asks/.test(all('waiting')))
  assert.match(all('waiting'), /only if you expected it/)
  assert.match(all('refused'), /Windows cannot be read this way/)
  assert.match(all('no-alias'), /^The network/, 'which is what it is most often')
  // A key accepted in WSL is no use to the ssh of Windows.
  for (const problem of ['key-unknown', 'denied', 'bad-config', 'waiting', 'unclear'] as const) {
    assert.match(all(problem, true), /PowerShell.*WSL/, problem)
    assert.ok(!/PowerShell/.test(all(problem)), problem)
    assert.equal(problemSaid(problem, 'render', true).command, 'ssh render')
  }
  assert.ok(!/PowerShell/.test(all('no-answer', true)), 'only where a terminal helps')
  assert.deepEqual([SCENES.three(NOW), SCENES.one(NOW)].map(onWindows), [true, false])
})

test('what answers can be kept: as it is when it is the same computer, and else only knowing it', () => {
  const [big, small] = [{ cores: 32, memory: 62.7 * GIB }, { cores: 4, memory: 1.9 * GIB }]
  const said = (test: Omit<Extract<SshTest, { ok: true }>, 'ok' | 'name'> & { name?: string | null }, host: string | null = 'render-box') => testSaid({ ok: true, name: null, ...test }, 'render', host, false)
  const yes = said({ same: 'yes', found: big, known: big, name: 'web-2' })
  assert.deepEqual([yes.tone, yes.anyway, yes.save], ['good', false, 'Read render-box over SSH'])
  // Another can have as much of everything: what is known is said, and not that it is the same one.
  assert.deepEqual([yes.title, yes.text[1]], ['It matches render-box', 'It calls itself web-2.'])
  assert.ok(!/same (computer|one)/.test([yes.title, ...yes.text].join()))
  const no = said({ same: 'no', found: small, known: big })
  assert.deepEqual([no.tone, no.anyway, no.title, no.text.length], ['plain', true, 'It looks like another computer', 1])
  assert.match(no.text[0]!, /32 cores and 62\.7.GB.* 4 cores and 1\.9.GB/)
  const unsure = said({ same: 'unknown', found: big, known: null })
  assert.deepEqual([unsure.tone, unsure.anyway], ['plain', true])
  assert.equal(said({ same: null, found: small, known: null }, null).save, 'Add this host')
  assert.equal(said({ same: null, found: small, known: null }, 'pi').save, 'Read pi over SSH', 'one there was, with another name')
  assert.equal(testSaid({ ok: false, problem: 'denied' }, 'render', 'render-box', false).save, null)
})

test('the settings say how each host is read, and this computer is not one of them', () => {
  const machines = SCENES.ssh(NOW)
  const rows = (chosen?: Parameters<typeof rowsOf>[1]) => rowsOf(machines, chosen).map(({ name, how, red, can }) => [name, how, red, can])
  assert.deepEqual(rows(), [
    ['render-box', 'Read over SSH', false, true],
    ['db-02', 'Its key has changed', true, true],
    ['pi', 'It does not answer', false, true],
    ['ci-runner-07', 'Only what Orca tells of it', false, true],
    ['tower-nvidia', 'Read through its plugin', false, false],
    ['gitea', 'Read over SSH', false, true],
    ['web', 'Read over SSH', false, true],
    ['new-host', 'Connecting over SSH', false, true]
  ])
  // One that is paired again is another for Orca, and what was chosen for the first can be removed.
  assert.deepEqual(rows([{ id: 'linux-amd', alias: 'render' }, { id: 'before', alias: 'old-nas' }]).slice(8), [['old-nas', 'Not in Orca any more', false, true]])
  assert.equal(canSsh(machines[0]!), false)
})

test('what is wrong now, and when the next try is', () => {
  const machine = (retryAt: number | null, online = true) => ({ online, ssh: { problem: 'denied', retryAt } }) as MachineView
  const at = { now: NOW, windows: false }
  assert.equal(troubleOf(machine(NOW + 12 * 60_000), at)!.next!.replaceAll('\u00a0', ' '), 'The next try is in 12 min.')
  assert.equal(troubleOf(machine(NOW - 5), at)!.next, 'Trying again now.')
  assert.equal(troubleOf(machine(null), at)!.next, null)
  assert.deepEqual([troubleOf(machine(null), at)!.command, troubleOf(machine(null), { ...at, alias: 'render' })!.command], [null, 'ssh render'])
  assert.deepEqual([troubleStory(machine(null)), troubleStory(machine(null, false))], ['It does not let you in, so only what Orca tells is shown.', 'It does not let you in.'])
  const [, well, , , basic, windows] = SCENES.ssh(NOW)
  assert.deepEqual([troubleOf(well!, at), troubleStory(well!), troubleOf(basic!, at)], [null, null, null])
  assert.deepEqual([well!, basic!, windows!].map(offersSsh), [false, true, false], 'only where there is more to see')
  // Orca does not say that a host without the plugin has Windows, but only Windows has no load; and
  // one with Linux that is idle has a load of zero.
  const idle = (percent: number | null) => ({ ...basic!, host: { ...basic!.host, platform: null }, cpu: { ...basic!.cpu, percent } }) as MachineView
  assert.deepEqual([null, 0].map((percent) => [offersSsh(idle(percent)), canSsh(idle(percent))]), [[false, false], [true, true]])
})

test('this computer is alone when there is no other, and nothing says that one is missing', () => {
  const view = (machines: MachineView[], error: string | null = null) => ({ ready: true, error, cli: { listed: true }, omitted: 0, machines }) as unknown as FleetView
  assert.equal(isAlone(view(SCENES.one(NOW))), true)
  assert.equal(isAlone(view(SCENES.one(NOW), 'the hosts could not be listed')), false)
  assert.equal(isAlone(view(SCENES.three(NOW))), false)
  assert.equal(isAlone(null), false)
  assert.equal(isAlone({ ...view(SCENES.one(NOW)), cli: {} } as unknown as FleetView), false, 'nor before Orca has said which hosts it has')
})

test('what is not known for sure is asked of the person, and what has changed is told', () => {
  const machines = SCENES.ssh(NOW)
  const doubt = (id: string) => doubtOf(machines.find((machine) => machine.id === id)!, machines)
  assert.deepEqual([doubt('ssh-1')!.title, doubt('ssh-1')!.act], ['It may be db-02', 'join'])
  assert.deepEqual([doubt('laptop')!.title, doubt('laptop')!.act], ['It calls itself laptop', 'check'])
  assert.match(doubt('laptop')!.text[0]!, /^It was web-1 when you chose it/)
  assert.equal(doubt('linux-amd'), null)
})
