// What the panel says of reading a host over SSH (dashboard/src/model/ssh.ts): which name it offers
// first, and what each outcome is in words. The hosts are invented.
import { assert, test } from 'orca/testing'
import { ALIASES, SCENES } from '../dashboard/dev/samples.ts'
import { canSsh, doubtOf, likeliest, nowOf, offered, onWindows, problemSaid, rowsOf, testSaid, troubleOf, troubleStory } from '../dashboard/src/model/ssh.ts'
import type { MachineView, SshProblem, SshTest } from '../src/model.ts'

const NOW = 1_800_000_000_000
const GIB = 2 ** 30
const RENDER = { alias: 'render' }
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

const PROBLEMS: SshProblem[] = ['key-unknown', 'key-changed', 'denied', 'no-answer', 'refused', 'no-alias', 'waiting', 'no-ssh', 'bad-config', 'bad-key', 'key-denied', 'not-supported', 'broken', 'unclear']

test('each problem says what happened and what to do, and only a key that has changed is a warning', () => {
  const said = PROBLEMS.map((problem) => problemSaid(problem, RENDER, false))
  assert.equal(new Set(said.map(({ title }) => title)).size, PROBLEMS.length)
  for (const { title, text, save, tone, command } of said) {
    assert.ok(text.join(' ').length > 40, title)
    assert.ok(!/ssh\.|\{/.test(title + text.join()), title)
    assert.equal(save, null, 'there is nothing to keep')
    assert.equal(tone, title === 'Its key has changed' ? 'red' : 'plain')
    assert.ok(command === null || command === 'ssh render')
  }
  // Never how to get past it as if it were nothing.
  const changed = problemSaid('key-changed', RENDER, false)
  assert.equal(changed.command, null)
  assert.ok(changed.text.some((text) => /Do not accept/.test(text)) && changed.text.some((text) => /pretending/.test(text)))
  assert.ok(!/ssh-keygen -R|StrictHostKeyChecking/.test(JSON.stringify(said)))
  assert.equal(problemSaid('denied', null, false).command, null, 'where the alias is not known')
})

test('what to do is what helps, on the computer it has to be done', () => {
  const all = (problem: SshProblem, windows = false) => problemSaid(problem, RENDER, windows).text.join(' ')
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
  for (const problem of ['key-unknown', 'denied', 'key-denied', 'bad-config', 'bad-key', 'waiting', 'unclear'] as const) {
    assert.match(all(problem, true), /PowerShell.*WSL/, problem)
    assert.ok(!/PowerShell/.test(all(problem)), problem)
    assert.equal(problemSaid(problem, RENDER, true).command, 'ssh render')
  }
  assert.ok(!/PowerShell/.test(all('no-answer', true)), 'only where a terminal helps')
  assert.deepEqual([SCENES.three(NOW), SCENES.one(NOW)].map(onWindows), [true, false])
})

test('of a host with a port and a key of its own, what to do has them, and what a key can have wrong', () => {
  const to = { alias: 'me@server', port: 2222, key: '~/.ssh/my key' }
  const command = 'ssh -p 2222 -i "~/.ssh/my key" -o IdentityFile=none -o IdentitiesOnly=yes me@server'
  for (const windows of [false, true]) {
    assert.deepEqual((['key-unknown', 'key-denied', 'bad-key', 'key-changed', 'refused'] as const).map((problem) => problemSaid(problem, to, windows).command), [command, command, command, null, null])
    // `ssh` says the same of one that is not taken, of one with a passphrase and of a host on the way: so all three
    // are said, and how to tell.
    const [denied, ...more] = problemSaid('key-denied', to, windows).text
    assert.match(denied!, /does not take that key, the key has a passphrase, or a host on the way does not let you in/)
    assert.match(denied!, windows ? /Authentication Agent service, which comes turned off/ : /SSH agent/)
    assert.equal(more.some((text) => /open Orca from that terminal/.test(text)), !windows)
    // A host's page does not know how it is connected to, and says the same.
    assert.deepEqual(problemSaid('key-denied', null, windows).text, problemSaid('key-denied', to, windows).text)
  }
  // What it is called is what tells it from another at the same address, and the key is not said.
  const said = testSaid({ ok: true, same: null, found: { cores: 4, memory: GIB }, known: null, name: 'attic' }, { to, host: null, chosen: null, windows: false })
  assert.ok(!JSON.stringify(said).includes('my key'))
  // With another key or port it is not how it is read already.
  const matches: SshTest = { ok: true, same: 'yes', found: { cores: 4, memory: GIB }, known: { cores: 4, memory: GIB }, name: null }
  const saves = [to, { ...to, key: '~/other' }, { ...to, port: 22 }, { alias: 'me@server' }].map((chosen) => testSaid(matches, { to, host: 'attic', chosen, windows: false }).save)
  assert.deepEqual(saves, ['Keep reading it', 'Save and start reading it', 'Save and start reading it', 'Save and start reading it'])
  assert.deepEqual(rowsOf([], [{ id: 'a', ...to }, { id: 'b', ...to, called: 'Attic' }]).map(({ name }) => name), ['me@server:2222', 'Attic'])
})

test('what answers can be kept: as it is when it is the same computer, and else only knowing it', () => {
  const [big, small] = [{ cores: 32, memory: 62.7 * GIB }, { cores: 4, memory: 1.9 * GIB }]
  type Answer = Omit<Extract<SshTest, { ok: true }>, 'ok' | 'name'> & { name?: string | null }
  const said = (test: Answer, of: Partial<Parameters<typeof testSaid>[1]> = {}) => testSaid({ ok: true, name: null, ...test }, { to: RENDER, host: 'render-box', chosen: null, windows: false, ...of })
  const matches: Answer = { same: 'yes', found: big, known: big }
  const yes = said({ ...matches, name: 'web-2' })
  assert.deepEqual([yes.tone, yes.anyway, yes.save], ['good', false, 'Save and start reading it'])
  // Another can have as much of everything: what is known is said, and not that it is the same one.
  assert.deepEqual([yes.title, yes.text[1]], ['It works, and matches render-box', 'Its hostname is web-2. Check that it is the computer you expect.'])
  assert.ok(!/same (computer|one)/.test([yes.title, ...yes.text].join()))
  assert.equal(said(matches, { chosen: RENDER }).save, 'Keep reading it', 'which it was already')
  // It is with its name in Orca that the hostname is compared, whatever the person calls it.
  const hostname = (name: string) => said({ ...matches, name }, { host: 'Attic', own: 'render-box' }).text.some((text) => text.startsWith('Its hostname is'))
  assert.deepEqual([hostname('attic'), hostname('Render-Box')], [true, false])
  assert.equal(said(matches, { chosen: RENDER, problem: 'denied' }).save, 'Keep reading it', 'which it is again')
  assert.equal(said(matches, { chosen: { alias: 'other' } }).save, 'Save and start reading it')
  // The name that is on screen already says nothing more.
  for (const name of ['render-box', 'Render-Box', null]) assert.equal(said({ ...matches, name }).text.length, 1, String(name))
  // What is nearly the same is what a person has to see.
  for (const [host, name] of [['rack1-12', 'rack11-2'], ['db.prod.example', 'db.staging.example'], ['web-1', 'web1']] as const) assert.match(said({ ...matches, name }, { host }).text[1]!, new RegExp(`^Its hostname is ${name}\\. Check`))
  assert.match(said({ ...matches, name: 'render-box' }, { chosen: RENDER, was: 'web-1' }).text[1]!, /^Its hostname is render-box/, 'which is not what it was')
  const no = said({ same: 'no', found: small, known: big })
  assert.deepEqual([no.tone, no.anyway, no.title, no.text.length], ['plain', true, 'It works, but looks like another computer', 1])
  assert.match(no.text[0]!, /32 cores and 62\.7.GB.* 4 cores and 1\.9.GB/)
  const unsure = said({ same: 'unknown', found: big, known: null, name: 'render-box' })
  assert.deepEqual([unsure.tone, unsure.anyway, unsure.text[1]], ['plain', true, 'Its hostname is render-box.'], 'which helps with a doubt')
  // What is saved already is not saved again, but the doubt is said.
  assert.deepEqual([unsure.save, said({ same: 'no', found: small, known: big }, { chosen: { alias: 'other' } }).save], ['It is the same one, save it', 'It is the same one, save it'])
  for (const test of [{ same: 'unknown', found: big, known: null }, { same: 'no', found: small, known: big }] satisfies Answer[]) {
    const { save, anyway, tone, title } = said(test, { chosen: RENDER })
    assert.deepEqual([save, anyway, tone, /another computer/.test(title)], ['Keep reading it', true, 'plain', true])
    // One that was failing is not being read, and will not be until the person says so.
    assert.equal(said(test, { chosen: RENDER, problem: 'key-changed' }).save, 'It is the same one, save it')
  }
  const added: Answer = { same: null, found: small, known: null }
  const fresh = said({ ...added, name: 'attic' }, { to: { alias: 'me@nas.lan' }, host: null })
  assert.deepEqual([fresh.title, fresh.save, fresh.text.length], ['It works', 'Add this host', 2])
  assert.equal(said({ ...added, name: 'nas' }, { to: { alias: 'NAS' }, host: null }).text.length, 1)
  assert.equal(said(added, { host: 'pi' }).save, 'Save and start reading it', 'one there was, with another name')
  assert.equal(testSaid({ ok: false, problem: 'denied' }, { to: RENDER, host: 'render-box', chosen: null, windows: false }).save, null)
})

test('the sheet of a host that is read says how that goes, and asks for nothing when it goes well', () => {
  const machines = SCENES.ssh(NOW)
  const at: Parameters<typeof nowOf>[1] = { now: NOW, windows: false, to: RENDER, listed: true }
  const said = (id: string, of: Partial<typeof at> = {}) => nowOf(machines.find((machine) => machine.id === id) ?? null, { ...at, ...of })!
  const brief = (id: string, of?: Partial<typeof at>) => [said(id, of).title, said(id, of).tone, said(id, of).again]
  assert.deepEqual(brief('linux-amd'), ['Connected over SSH', 'good', false])
  assert.deepEqual(brief('server'), ['Its key has changed', 'red', true])
  assert.deepEqual(brief('laptop'), ['Its hostname is now laptop', 'plain', true])
  assert.deepEqual(brief('new'), ['Connecting over SSH', 'plain', false])
  assert.deepEqual(brief('gone'), ['Not in Orca any more', 'plain', false])
  assert.deepEqual(brief('gone', { listed: false }), ['Read over SSH', 'plain', false], 'until Orca says which hosts it has')
  assert.equal(nowOf(machines.find(({ id }) => id === 'server')!, { ...at, to: null })!.again, false, 'with no name there is nothing to test')
  assert.deepEqual(['linux-amd', 'ssh-1', 'gone'].map((id) => [said(id).change, said(id).remove]), [[true, 'Stop reading it over SSH'], [true, 'Remove this host'], [false, 'Remove this host']])
  assert.deepEqual([said('gone', { listed: false }).change, said('gone', { listed: false }).remove], [false, 'Stop reading it over SSH'])
  // One that was never chosen and is not in Orca any more: there is nothing to take away.
  assert.deepEqual([brief('gone', { to: null }), said('gone', { to: null }).text, said('gone', { to: null }).remove], [['Not in Orca any more', 'plain', false], [], null])
  for (const id of ['basic', 'not there yet']) assert.equal(nowOf(machines.find((machine) => machine.id === id) ?? null, { ...at, to: null, listed: false }), null, 'and nothing to say of one that is there')
  // What Orca tells of a paired host is not that SSH works.
  const basic = { ...machines.find(({ id }) => id === 'basic')!, ssh: { problem: null, retryAt: null } }
  assert.deepEqual([nowOf(basic, at)!.title, rowsOf([basic])[0]!.how], ['Connecting over SSH', 'Connecting over SSH'])
})

test('the settings say how each host is read, after this computer', () => {
  const machines = SCENES.ssh(NOW)
  const rows = (chosen?: Parameters<typeof rowsOf>[1]) => rowsOf(machines, chosen).map(({ name, how, red, can }) => [name, how, red, can])
  assert.deepEqual(rows(), [
    ['Windows', 'This computer', false, false],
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
  assert.deepEqual(rows([{ id: 'linux-amd', alias: 'render' }, { id: 'before', alias: 'old-nas' }]).slice(9), [['old-nas', 'Not in Orca any more', false, true]])
  assert.equal(canSsh(machines[0]!), false)
  // Each goes by the name that the person has given it, and knows the one it goes back to.
  const named = rowsOf(machines.slice(0, 2).map((machine) => ({ ...machine, called: `My ${machine.id}` })), [{ id: 'before', alias: 'nas', port: 2222, called: 'Old one' }])
  assert.deepEqual(named.map(({ name, own }) => [name, own]), [['My local', 'Windows'], ['My linux-amd', 'render-box'], ['Old one', 'nas:2222']])
})

test('what is wrong now, and when the next try is', () => {
  const machine = (retryAt: number | null, online = true) => ({ online, ssh: { problem: 'denied', retryAt } }) as MachineView
  const at = { now: NOW, windows: false }
  assert.equal(troubleOf(machine(NOW + 12 * 60_000), at)!.next!.replaceAll('\u00a0', ' '), 'The next try is in 12 min.')
  assert.equal(troubleOf(machine(NOW - 5), at)!.next, 'Trying again now.')
  assert.equal(troubleOf(machine(null), at)!.next, null)
  assert.deepEqual([troubleOf(machine(null), at)!.command, troubleOf(machine(null), { ...at, to: RENDER })!.command], [null, 'ssh render'])
  assert.deepEqual([troubleStory(machine(null)), troubleStory(machine(null, false))], ['It does not let you in, so only what Orca tells is shown.', 'It does not let you in.'])
  const [, well, , , basic] = SCENES.ssh(NOW)
  assert.deepEqual([troubleOf(well!, at), troubleStory(well!), troubleOf(basic!, at)], [null, null, null])
  // Orca does not say that a host without the plugin has Windows, but only Windows has no load; and
  // one with Linux that is idle has a load of zero.
  const idle = (percent: number | null) => ({ ...basic!, host: { ...basic!.host, platform: null }, cpu: { ...basic!.cpu, percent } }) as MachineView
  assert.deepEqual([null, 0].map((percent) => canSsh(idle(percent))), [false, true])
})

test('what is not known for sure is asked of the person, and what has changed is told', () => {
  const machines = SCENES.ssh(NOW)
  const doubt = (id: string) => doubtOf(machines.find((machine) => machine.id === id)!, machines)
  assert.deepEqual([doubt('ssh-1')!.title, doubt('ssh-1')!.act], ['It may be db-02', 'join'])
  assert.deepEqual([doubt('laptop')!.title, doubt('laptop')!.act], ['Its hostname is now laptop', 'check'])
  assert.match(doubt('laptop')!.text[0]!, /^It was web-1 when you saved it/)
  assert.equal(doubt('linux-amd'), null)
  // Orca has the paired one by its name there, which is the one that is like that of the other.
  const like = doubtOf(machines.find(({ id }) => id === 'ssh-1')!, machines.map((machine) => (machine.id === 'server' ? { ...machine, called: 'Attic' } : machine)))!
  assert.deepEqual([like.title, /^Orca has (\S+) now/.exec(like.text[0]!)?.[1]], ['It may be Attic', 'db-02'])
})

test('a name is suggested by what a host is called in Orca and calls itself, and not by the name that the person gives it', () => {
  const machine = { ...SCENES.three(NOW)[2]!, called: 'gitea' }
  assert.equal(likeliest(machine, ['gitea', 'render']), 'render')
})
