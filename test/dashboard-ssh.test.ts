// What the panel says of reading a host over SSH (dashboard/src/model/ssh.ts): which name it offers
// first, and what each outcome is in words. The hosts are invented.
import { assert, test } from 'orca/testing'
import { ALIASES, SCENES } from '../dashboard/dev/samples.ts'
import { canSsh, likeliest, offered, offersSsh, problemSaid, rowsOf, testSaid, troubleOf, troubleStory } from '../dashboard/src/model/ssh.ts'
import type { FleetView } from '../dashboard/src/data/binding.ts'
import { isAlone } from '../dashboard/src/model/notice.ts'
import type { MachineView, SshProblem } from '../src/model.ts'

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

const PROBLEMS: SshProblem[] = ['key-unknown', 'key-changed', 'denied', 'no-answer', 'refused', 'no-alias', 'no-ssh', 'bad-config', 'not-supported', 'broken']

test('each problem says what happened and what to do, and only a key that has changed is a warning', () => {
  const said = PROBLEMS.map((problem) => problemSaid(problem, 'render'))
  assert.equal(new Set(said.map(({ title }) => title)).size, PROBLEMS.length)
  for (const { title, text, save, tone, command } of said) {
    assert.ok(text.join(' ').length > 40, title)
    assert.ok(!/ssh\.|\{/.test(title + text.join()), title)
    assert.equal(save, null, 'there is nothing to keep')
    assert.equal(tone, title === 'Its key has changed' ? 'red' : 'plain')
    assert.ok(command === null || command === 'ssh render')
  }
  // Never how to get past it as if it were nothing.
  const changed = problemSaid('key-changed', 'render')
  assert.equal(changed.command, null)
  assert.ok(changed.text.some((text) => /Do not accept/.test(text)) && changed.text.some((text) => /pretending/.test(text)))
  assert.ok(!/ssh-keygen -R|StrictHostKeyChecking/.test(JSON.stringify(said)))
  assert.equal(problemSaid('denied', null).command, null, 'where the alias is not known')
})

test('what answers can be kept: as it is when it is the same computer, and else only knowing it', () => {
  const [big, small] = [{ cores: 32, memory: 62.7 * GIB }, { cores: 4, memory: 1.9 * GIB }]
  const yes = testSaid({ ok: true, same: 'yes', found: big, known: big }, 'render', 'render-box')
  assert.deepEqual([yes.tone, yes.anyway, yes.save], ['good', false, 'Read render-box over SSH'])
  const no = testSaid({ ok: true, same: 'no', found: small, known: big }, 'render', 'render-box')
  assert.deepEqual([no.tone, no.anyway, no.title], ['plain', true, 'It looks like another computer'])
  assert.match(no.text[0]!, /32 cores and 62\.7.GB.* 4 cores and 1\.9.GB/)
  const unsure = testSaid({ ok: true, same: 'unknown', found: big, known: null }, 'render', 'render-box')
  assert.deepEqual([unsure.tone, unsure.anyway], ['plain', true])
  assert.equal(testSaid({ ok: true, same: null, found: small, known: null }, 'pi', null).save, 'Add this host')
  assert.equal(testSaid({ ok: true, same: null, found: small, known: null }, 'pi2', 'pi').save, 'Read pi over SSH', 'one there was, with another name')
  assert.equal(testSaid({ ok: false, problem: 'denied' }, 'render', 'render-box').save, null)
})

test('the settings say how each host is read, and this computer is not one of them', () => {
  const machines = SCENES.ssh(NOW)
  assert.deepEqual(rowsOf(machines).map(({ name, how, red, can }) => [name, how, red, can]), [
    ['render-box', 'Read over SSH', false, true],
    ['db-02', 'Its key has changed', true, true],
    ['pi', 'It does not answer', false, true],
    ['ci-runner-07', 'Only what Orca tells of it', false, true],
    ['tower-nvidia', 'Read through its plugin', false, false]
  ])
  assert.equal(canSsh(machines[0]!), false)
})

test('what is wrong now, and when the next try is', () => {
  const machine = (retryAt: number | null, online = true) => ({ online, ssh: { problem: 'denied', retryAt } }) as MachineView
  assert.equal(troubleOf(machine(NOW + 12 * 60_000), NOW)!.next!.replaceAll('\u00a0', ' '), 'The next try is in 12 min.')
  assert.equal(troubleOf(machine(NOW - 5), NOW)!.next, 'Trying again now.')
  assert.equal(troubleOf(machine(null), NOW)!.next, null)
  assert.deepEqual([troubleOf(machine(null), NOW)!.command, troubleOf(machine(null), NOW, 'render')!.command], [null, 'ssh render'])
  assert.deepEqual([troubleStory(machine(null)), troubleStory(machine(null, false))], ['It does not let you in, so only what Orca tells is shown.', 'It does not let you in.'])
  const [, well, , , basic, windows] = SCENES.ssh(NOW)
  assert.deepEqual([troubleOf(well!, NOW), troubleStory(well!), troubleOf(basic!, NOW)], [null, null, null])
  assert.deepEqual([well!, basic!, windows!].map(offersSsh), [false, true, false], 'only where there is more to see')
})

test('this computer is alone when there is no other, and nothing says that one is missing', () => {
  const view = (machines: MachineView[], error: string | null = null) => ({ ready: true, error, cli: null, omitted: 0, machines }) as unknown as FleetView
  assert.equal(isAlone(view(SCENES.one(NOW))), true)
  assert.equal(isAlone(view(SCENES.one(NOW), 'the hosts could not be listed')), false)
  assert.equal(isAlone(view(SCENES.three(NOW))), false)
  assert.equal(isAlone(null), false)
})
