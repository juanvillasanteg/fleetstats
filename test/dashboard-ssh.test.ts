// What the panel says of reading a host over SSH (dashboard/src/model/ssh.ts): which name it offers
// first, and what each outcome is in words. The hosts are invented.
import { assert, test } from 'orca/testing'
import { ALIASES, PROBLEMS, SCENES } from '../dashboard/dev/samples.ts'
import { canSsh, doubtOf, likeliest, nowOf, offered, onWindows, problemSaid, testSaid, troubleOf, troubleOnPage, troubleStory, type Said } from '../dashboard/src/model/ssh.ts'
import { rowsOf } from '../dashboard/src/model/hosts.ts'
import { sshLine } from '../dashboard/src/data/ssh.ts'
import type { MachineView, SshProblem, SshSetup, SshState, SshTest, SshTo } from '../src/model.ts'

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

type Has = Partial<Pick<SshState, 'problem' | 'was' | 'only'>> & { own?: string }
/** The host that a test is of, by what it is called here and, when that is another, its `own` name; null for one that is new. */
const hostOf = (host: string | null, { own = host ?? '', ...ssh }: Has = {}): Pick<Parameters<typeof testSaid>[1], 'machine' | 'isNew'> =>
  host === null ? { machine: null, isNew: true } : { machine: { kind: 'remote', name: own, called: host === own ? undefined : host, host: { hostname: null }, ssh: { problem: null, retryAt: null, ...ssh } } as MachineView, isNew: false }

/** All that is said of something, in sight or under "More". */
const wordsOf = ({ title, note, text, look, more }: Said): string => [title, note, ...text, ...look.flatMap((line) => [line.text, line.answer]), ...more].filter(Boolean).join(' | ')
/** What is in sight without opening anything. */
const inSight = (said: Said): string => wordsOf({ ...said, more: [] })

test('each problem has an icon, a short title and what to look at first, in lines, and only a key that has changed is a warning', () => {
  for (const windows of [false, true]) {
    const said = PROBLEMS.map((problem) => problemSaid(problem, RENDER, windows))
    assert.equal(new Set(said.map(({ title }) => title)).size, PROBLEMS.length)
    for (const [i, one] of said.entries()) {
      const { title, icon, text, look, save, tone, command } = one
      const isChanged = PROBLEMS[i] === 'key-changed'
      assert.ok(title.length <= 28 && icon, title)
      // A key that has changed goes on explaining itself: it may be an attack.
      assert.deepEqual([text.length > 0, look.length > 0], [isChanged, !isChanged], title)
      for (const line of look) {
        assert.ok((line.answer ?? line.text).length <= 70, `${title}: ${line.answer ?? line.text}`)
        // A question that is answered is a line by itself.
        if (line.answer) assert.ok(line.text.length <= 28 && line.text.endsWith('?') && !line.answer.includes('?'), `${title}: ${line.text}`)
      }
      assert.ok(!/ssh\.|\{/.test(wordsOf(one)), title)
      assert.equal(save, null, 'there is nothing to keep')
      assert.deepEqual([tone, icon === 'warning'], isChanged ? ['red', true] : ['plain', false], title)
      assert.ok(command === null || command === 'ssh render')
    }
    // Never how to get past it as if it were nothing.
    assert.ok(!/ssh-keygen -R|StrictHostKeyChecking/.test(JSON.stringify(said)))
  }
  assert.equal(problemSaid('denied', null, false).command, null, 'where the alias is not known')
})

test('a key that has changed says all that it may be, and what not to do, without opening anything', () => {
  const changed = problemSaid('key-changed', RENDER, false)
  assert.deepEqual([changed.title, changed.command, changed.more], ['Its key has changed', null, []])
  for (const words of [/did not connect/, /installed again/, /another computer's now/, /pretending to be your host/, /Do not accept the new key until you know why/, /Ask whoever runs the host/, /fingerprint on the host itself/]) assert.match(inSight(changed), words)
})

test('what to do is what helps, on the computer it has to be done', () => {
  const said = (problem: SshProblem, windows = false) => problemSaid(problem, RENDER, windows)
  const first = (problem: SshProblem, windows = false) => inSight(said(problem, windows))
  const all = (problem: SshProblem, windows = false) => wordsOf(said(problem, windows))
  const asks = (problem: SshProblem, windows = false) => said(problem, windows).look.flatMap(({ text, answer }) => (answer ? [[text, answer]] : []))
  for (const problem of ['denied', 'key-denied'] as const) {
    // What it asks for, and what that means with what to do.
    const [passphrase, password, nothing] = [
      ['Asks for a passphrase?', 'Your key is locked. Load it in the SSH agent'],
      ['Asks for a password?', 'That host does not know your key. Add it there'],
      ['Asks for nothing?', 'Orca does not see your agent. Open Orca from that terminal']
    ]
    assert.deepEqual([asks(problem), asks(problem, true)], [[passphrase, password, nothing], [passphrase, password]], 'the agent of Windows is one for all')
    // What an agent is, how a key gets there and where a host has those that it knows.
    assert.match(all(problem), /cannot type a passphrase or a password.*agent keeps your key unlocked.*ssh-add.*authorized_keys/)
    // That of Windows has to be turned on first, and goes by another name there. In sight it says no more than the others.
    assert.deepEqual([false, true].map((windows) => /turned off.*OpenSSH Authentication Agent/.test(said(problem, windows).more.join(' '))), [false, true])
    assert.ok(!/turned off|Authentication Agent/.test(first(problem, true)))
  }
  // `ssh` says the same of a key that is not taken, of one with a passphrase and of a host on the way.
  assert.match(all('key-denied'), /host on the way that does not let you in/)
  // It may be that, or that the name is not being found; and whatever is there may ask for anything.
  assert.deepEqual(asks('waiting').map(([question]) => question), ['Shows an address?', 'Waits for your security key?', 'Says nothing?'])
  assert.match(first('waiting'), /log in with a browser.*only if you expected it.*security key.*network/)
  // Who gets in with neither a key nor a password finds what is theirs.
  assert.match(said('waiting').more.join(' '), /Tailscale SSH.*neither a key nor a password.*log in/)
  assert.ok(!/do what it asks/.test(all('waiting')))
  assert.match(first('refused'), /port.*Remote Login.*Linux/)
  assert.match(all('refused'), /System Settings > General > Sharing.*Windows is read over SSH only through its WSL/)
  assert.match(said('no-alias').look[0]!.text, /connected/, 'which is what it is most often')
  for (const problem of ['no-answer', 'no-alias', 'waiting'] as const) assert.match(first(problem), /VPN/, problem)
  for (const problem of ['no-answer', 'key-unknown', 'key-denied'] as const) assert.match(all(problem), /host on the way/, problem)
  assert.deepEqual([false, true].map((windows) => /Optional features/.test(first('no-ssh', windows))), [false, true])
  assert.deepEqual(said('no-ssh').look.map(({ icon }) => icon), [null, null], 'steps, one after another')
  assert.deepEqual(asks('not-supported').map(([question]) => question), ['Windows?', 'Linux or Mac?'])
  // A key accepted in WSL is no use to the ssh of Windows.
  for (const problem of ['key-unknown', 'denied', 'key-denied', 'bad-config', 'bad-key', 'waiting', 'unclear'] as const) {
    assert.match(first(problem, true), /PowerShell, not in WSL/, problem)
    assert.match(said(problem, true).more.join(' '), /WSL has another ssh, with keys of its own/, problem)
    assert.match(first(problem), /in a terminal/, problem)
    assert.ok(!/PowerShell/.test(all(problem)), problem)
    assert.equal(said(problem, true).command, 'ssh render')
  }
  assert.ok(!/PowerShell/.test(all('no-answer', true)), 'only where a terminal helps')
  assert.deepEqual([SCENES.three(NOW), SCENES.one(NOW)].map(onWindows), [true, false])
})

test('of a host with a port and a key of its own, what to write has them, and the key is not said', () => {
  const to = { alias: 'me@server', port: 2222, key: '~/.ssh/my key' }
  const command = 'ssh -p 2222 -i "~/.ssh/my key" -o IdentityFile=none -o IdentitiesOnly=yes me@server'
  for (const windows of [false, true]) {
    assert.deepEqual((['key-unknown', 'key-denied', 'bad-key', 'key-changed', 'refused'] as const).map((problem) => problemSaid(problem, to, windows).command), [command, command, command, null, null])
  }
  const said = testSaid({ ok: true, same: null, found: { cores: 4, memory: GIB }, known: null, name: 'attic' }, { to, ...hostOf(null), chosen: null, windows: false })
  assert.ok(!JSON.stringify(said).includes('my key'))
  // With another key or port it is not how it is read already.
  const matches: SshTest = { ok: true, same: 'yes', found: { cores: 4, memory: GIB }, known: { cores: 4, memory: GIB }, name: null }
  const saves = [to, { ...to, key: '~/other' }, { ...to, port: 22 }, { alias: 'me@server' }].map((chosen) => testSaid(matches, { to, ...hostOf('attic'), chosen, windows: false }).save)
  assert.deepEqual(saves, ['Keep reading it', 'Save', 'Save', 'Save'])
  assert.deepEqual(rowsOf([], NOW, [{ id: 'a', ...to }, { id: 'b', ...to, called: 'Attic' }]).map(({ name }) => name), ['me@server:2222', 'Attic'])
})

test('what answers can be kept: as it is when it is the same computer, and else only knowing it', () => {
  const [big, small] = [{ cores: 32, memory: 62.7 * GIB }, { cores: 4, memory: 1.9 * GIB }]
  type Answer = Omit<Extract<SshTest, { ok: true }>, 'ok' | 'name'> & { name?: string | null }
  type Of = Partial<Pick<Parameters<typeof testSaid>[1], 'to' | 'chosen'> & Has & { host: string | null }>
  const said = (test: Answer, { host = 'render-box', to = RENDER, chosen = null, ...has }: Of = {}) => testSaid({ ok: true, name: null, ...test }, { to, chosen, windows: false, ...hostOf(host, has) })
  const sizes = ({ size }: { size: Said['size'] }) => size && [size.cores, size.memory, size.spoken].map((text) => text.replaceAll('\u00a0', ' '))
  const matches: Answer = { same: 'yes', found: big, known: big }
  const yes = said({ ...matches, name: 'web-2' })
  assert.deepEqual([yes.tone, yes.icon, yes.anyway, yes.save], ['good', 'check', false, 'Save'])
  // Another can have as much of everything: its hostname is what tells it, and goes first. The tick is said too.
  assert.deepEqual([yes.title, yes.spoken, sizes(yes)], ['web-2', 'It works: web-2', ['32 cores', '62.7 GB', '32 cores and 62.7 GB of memory']])
  assert.deepEqual(yes.text, ['Here it is called render-box. Is it the same one?'])
  assert.equal(said(matches, { chosen: RENDER }).save, 'Keep reading it', 'which it was already')
  // It is with its name in Orca that the hostname is compared, whatever the person calls it.
  const asked = (name: string) => said({ ...matches, name }, { host: 'Attic', own: 'render-box' }).text
  assert.deepEqual([asked('attic'), asked('Render-Box')], [['Here it is called Attic. Is it the same one?'], []])
  assert.equal(said(matches, { chosen: RENDER, problem: 'denied' }).save, 'Keep reading it', 'which it is again')
  assert.equal(said(matches, { chosen: { alias: 'other' } }).save, 'Save')
  // The name that is on screen already leaves nothing to ask.
  for (const name of ['render-box', 'Render-Box']) assert.deepEqual([said({ ...matches, name }).title, said({ ...matches, name }).text], [name, []])
  assert.deepEqual([said(matches).title, said(matches).spoken, said(matches).text], ['It works', undefined, ['It does not say its hostname.']], 'and one that does not say it is not taken for known')
  // What is nearly the same is what a person has to see.
  for (const [host, name] of [['rack1-12', 'rack11-2'], ['db.prod.example', 'db.staging.example'], ['web-1', 'web1']] as const) assert.deepEqual([said({ ...matches, name }, { host }).title, said({ ...matches, name }, { host }).text.length], [name, 1])
  assert.deepEqual(said({ ...matches, name: 'render-box' }, { chosen: RENDER, was: 'web-1' }).text, ['It was web-1 when you saved it. Is it the same one?'])
  // The one that it had when it was saved is the one that the person expects, whatever Orca calls it.
  assert.deepEqual(['web-1', 'WEB-1.home', 'web-1.lan'].map((name) => said({ ...matches, name }, { chosen: { alias: 'other' }, was: 'web-1.home' }).text.length), [0, 0, 1])
  // Of one that Orca does not have, what there is to go by is what it is connected to, and what it is called.
  const only = { chosen: { alias: 'deploy@web-1', port: 2222, called: 'Attic' }, host: 'Attic', own: 'deploy@web-1:2222', only: true as const }
  assert.deepEqual(['web-1.lan', 'attic', 'db-1'].map((name) => said({ ...matches, name }, only).text.length), [0, 0, 1])
  // And one that is not there any more goes by the same.
  const gone = (name: string, chosen: typeof only.chosen | null) => testSaid({ ok: true, ...matches, name }, { to: RENDER, machine: null, isNew: false, chosen, windows: false }).text
  assert.deepEqual([gone('web-1', only.chosen), gone('box', only.chosen), gone('box', null)], [[], ['Here it is called Attic. Is it the same one?'], ['Here it is called render. Is it the same one?']])
  // With a doubt there is no tick, and both are there to be compared.
  const no = said({ same: 'no', found: small, known: big, name: 'pi' })
  assert.deepEqual([no.tone, no.icon, no.anyway, no.title, no.size, no.text], ['plain', 'warning', true, 'Looks like another computer', null, []])
  assert.deepEqual(no.both.map((one) => [one.name, sizes(one)?.[2]]), [['pi', '4 cores and 1.9 GB of memory'], ['render-box in Orca', '32 cores and 62.7 GB of memory']])
  // That one goes by its name there, whatever the person calls it.
  assert.equal(said({ same: 'no', found: small, known: big }, { host: 'Attic', own: 'render-box' }).both[1]!.name, 'render-box in Orca')
  const unsure = said({ same: 'unknown', found: big, known: null })
  assert.deepEqual([unsure.tone, unsure.icon, unsure.anyway, unsure.title], ['plain', 'warning', true, 'May be another computer'])
  assert.deepEqual(unsure.both.map((one) => [one.name, sizes(one)?.[0] ?? null]), [['This one', '32 cores'], ['render-box in Orca', null]], 'what Orca does not say is said to be so')
  // What is saved already is not saved again, but the doubt is said.
  assert.deepEqual([unsure.save, said({ same: 'no', found: small, known: big }, { chosen: { alias: 'other' } }).save], ['It is the same one, save it', 'It is the same one, save it'])
  for (const test of [{ same: 'unknown', found: big, known: null }, { same: 'no', found: small, known: big }] satisfies Answer[]) {
    const { save, anyway, tone, title } = said(test, { chosen: RENDER })
    assert.deepEqual([save, anyway, tone, /another computer/.test(title)], ['Keep reading it', true, 'plain', true])
    // One that was failing is not being read, and will not be until the person says so.
    assert.equal(said(test, { chosen: RENDER, problem: 'key-changed' }).save, 'It is the same one, save it')
  }
  // One that Orca does not have is only its hostname and what it has.
  const added: Answer = { same: null, found: small, known: null }
  const fresh = said({ ...added, name: 'attic' }, { to: { alias: 'me@nas.lan' }, host: null })
  assert.deepEqual([fresh.title, fresh.tone, fresh.save, fresh.text], ['attic', 'good', 'Add this host', []])
  assert.deepEqual(said(added, { to: { alias: 'me@nas.lan' }, host: null }).text, ['It does not say its hostname.'])
  assert.equal(said(added, { host: 'pi' }).save, 'Save', 'one there was, with another name')
  assert.equal(testSaid({ ok: false, problem: 'denied' }, { to: RENDER, ...hostOf('render-box'), chosen: null, windows: false }).save, null)
})

test('after a test that goes well the person is asked of any other name, and of the same one only when both have a domain and it is another', () => {
  const size = { cores: 4, memory: GIB }
  const asks = (host: string, name: string) => testSaid({ ok: true, same: 'yes', found: size, known: size, name }, { to: RENDER, ...hostOf(host), chosen: null, windows: false }).text.length > 0
  const same = [['db', 'db'], ['db', 'DB'], ['db', 'db.prod.example'], ['DB.prod.example', 'db'], ['db.prod.example', 'db.Prod.example.'], ['db.', 'db.prod.example'], ['192.0.2.30', '192.0.2.30'], ['2001:db8::5', '2001:DB8::5']]
  const other = [['db.prod.example', 'db.staging.example'], ['db.prod.example', 'db.prod'], ['db.prod', 'db.prod.example'], ['db', 'db2.prod.example'], ['prod', 'db.prod.example'], ['192.0.2.30', '192.0.2.31'], ['192.0.2.30', '192'], ['192', '192.0.2.30'], ['192.0.2.30', 'db'], ['2001:db8::5', 'db']]
  // Whichever of the two is the hostname.
  for (const [pairs, isAsked] of [[same, false], [other, true]] as const) for (const [one, two] of pairs) assert.deepEqual([asks(one!, two!), asks(two!, one!)], [isAsked, isAsked], `${one} and ${two}`)
})

test('while one is tried it is said that nothing is saved, but for one that is saved already', () => {
  const note = (chosen: SshTo | null) => testSaid('trying', { to: RENDER, ...hostOf('render-box'), chosen, windows: false }).note
  assert.deepEqual([null, { alias: 'other' }, { ...RENDER, port: 2222 }, RENDER].map(note), ['Nothing is saved yet', 'Nothing is saved yet', 'Nothing is saved yet', null])
})

test('the page of a host, which does not know how it is connected to, sends nobody to a terminal but to where that is', () => {
  const machine = (problem: SshProblem) => ({ online: true, ssh: { problem, retryAt: NOW + 12 * 60_000 } }) as MachineView
  for (const windows of [false, true]) {
    for (const problem of PROBLEMS) {
      const [page, whole] = [troubleOnPage(machine(problem), { now: NOW, windows })!, troubleOf(machine(problem), { now: NOW, windows, to: RENDER })!]
      assert.deepEqual([page.title, page.icon, page.tone, page.next], [whole.title, whole.icon, whole.tone, whole.next])
      if (whole.command) assert.deepEqual([page.command, page.note, page.look, page.more], [null, 'See SSH connection', [], []], problem)
      else assert.deepEqual(page, { ...whole, act: 'retry' }, problem)
    }
  }
  assert.equal(troubleOnPage({ online: true } as MachineView, { now: NOW, windows: false }), null)
})

test('its sheet says what to look at too while it is not known how it connects, and that it is not known in the place of the command', () => {
  for (const windows of [false, true]) {
    for (const problem of PROBLEMS) {
      const machine = { ...SCENES.ssh(NOW)[1]!, ssh: { problem, retryAt: NOW + 12 * 60_000 } }
      const said = (of: Partial<Parameters<typeof nowOf>[1]>) => nowOf(machine, { now: NOW, windows, to: null, asking: false, listed: true, ...of })!
      const whole = said({ to: RENDER })
      assert.equal(whole.missing, null)
      const [note, missing] = whole.command ? [null, 'Orca did not say how it connects'] : [whole.note, null]
      assert.deepEqual(said({}), { ...whole, note, command: null, missing }, problem)
      assert.deepEqual(said({ asking: true }), { ...whole, note, command: null, missing: missing && '' }, `${problem}, while it is asked`)
      assert.ok(whole.look.length || whole.text.length, problem)
    }
  }
})

test('the sheet of a host that is read says how that goes, and asks for nothing when it goes well', () => {
  const machines = SCENES.ssh(NOW)
  const at: Parameters<typeof nowOf>[1] = { now: NOW, windows: false, to: RENDER, asking: false, listed: true }
  const said = (id: string, of: Partial<typeof at> = {}) => nowOf(machines.find((machine) => machine.id === id) ?? null, { ...at, ...of })!
  const brief = (id: string, of?: Partial<typeof at>) => [said(id, of).title, said(id, of).tone, said(id, of).again]
  assert.deepEqual(brief('linux-amd'), ['Connected over SSH', 'plain', false], 'green is only of a test')
  assert.deepEqual(brief('server'), ['Its key has changed', 'red', true])
  assert.deepEqual(brief('laptop'), ['Its hostname is now laptop', 'plain', true])
  assert.deepEqual(brief('new'), ['Connecting over SSH', 'plain', false])
  assert.deepEqual(brief('gone'), ['Not in Orca any more', 'plain', false])
  assert.deepEqual(brief('gone', { listed: false }), ['Read over SSH', 'plain', false], 'until Orca says which hosts it has')
  assert.deepEqual(['linux-amd', 'ssh-1', 'gone'].map((id) => [said(id).change, said(id).remove]), [[true, 'Stop reading it over SSH'], [true, 'Remove this host'], [false, 'Remove this host']])
  assert.deepEqual([said('gone', { listed: false }).change, said('gone', { listed: false }).remove], [false, 'Stop reading it over SSH'])
  // One that was never chosen and is not in Orca any more: there is nothing to take away.
  assert.deepEqual([brief('gone', { to: null }), said('gone', { to: null }).text, said('gone', { to: null }).remove], [['Not in Orca any more', 'plain', false], [], null])
  for (const id of ['basic', 'not there yet']) assert.equal(nowOf(machines.find((machine) => machine.id === id) ?? null, { ...at, to: null, listed: false }), null, 'and nothing to say of one that is there')
  // What Orca tells of a paired host is not that SSH works.
  const basic = { ...machines.find(({ id }) => id === 'basic')!, ssh: { problem: null, retryAt: null } }
  assert.deepEqual([nowOf(basic, at)!.title, rowsOf([basic], NOW)[0]!.how.why], ['Connecting over SSH', 'Connecting over SSH'])
})

test('the settings say how each host is read, with an icon and a word, after this computer', () => {
  const machines = SCENES.ssh(NOW)
  const rows = (chosen?: SshSetup['chosen']) => rowsOf(machines, NOW, chosen).map(({ name, how, opens }) => [name, how.icon, how.text, how.why, how.red === true, opens])
  assert.deepEqual(rows(), [
    ['Windows', 'host', 'This computer', '', false, []],
    ['render-box', 'terminal', 'SSH', 'Read over SSH', false, ['ssh']],
    ['db-02', 'warning', 'Its key has changed', '', true, ['ssh']],
    ['pi', 'warning', 'No answer', '', false, ['ssh']],
    ['ci-runner-07', 'eye', 'More stats', 'Only what Orca tells of it', false, ['ssh', 'absent']],
    ['tower-nvidia', 'plug', 'Plugin', 'Read through its plugin', false, []],
    ['gitea', 'terminal', 'SSH', 'Read over SSH', false, ['ssh']],
    ['web', 'terminal', 'SSH', 'Read over SSH', false, ['ssh']],
    ['new-host', 'terminal', 'Connecting', 'Connecting over SSH', false, ['ssh']]
  ])
  // Until it is known that there is more, one that Orca tells of may still be on its way.
  const early = rowsOf(machines.map((machine) => ({ ...machine, basicSince: undefined })), NOW).find(({ id }) => id === 'basic')!
  assert.deepEqual([early.how.text, early.opens], ['Orca', ['ssh']])
  // Those that are not read now, and one with Windows: SSH is no way to it, but there may be another.
  const [, , , windows] = SCENES.basic(NOW)
  const away = { ...machines.find(({ name }) => name === 'tower-nvidia')!, online: false }
  assert.deepEqual(rowsOf([{ ...away, status: 'offline' }, { ...away, status: 'connecting' }, windows!] as MachineView[], NOW).map(({ how, opens }) => [how.icon, how.text, opens]), [['silent', 'Offline', []], ['waiting', 'Connecting', []], ['eye', 'More stats', ['absent']]])
  // One that is paired again is another for Orca, and what was chosen for the first can be removed.
  assert.deepEqual(rows([{ id: 'linux-amd', alias: 'render' }, { id: 'before', alias: 'old-nas' }]).slice(9), [['old-nas', 'warning', 'Not in Orca', 'Not in Orca any more', false, ['ssh']]])
  assert.equal(canSsh(machines[0]!), false)
  // Each goes by the name that the person has given it, and knows the one it goes back to.
  const named = rowsOf(machines.slice(0, 2).map((machine) => ({ ...machine, called: `My ${machine.id}` })), NOW, [{ id: 'before', alias: 'nas', port: 2222, called: 'Old one' }])
  assert.deepEqual(named.map(({ name, own }) => [name, own]), [['My local', 'Windows'], ['My linux-amd', 'render-box'], ['Old one', 'nas:2222']])
})

test('what is asked is done, or why it is not; and of an answer that does not come in time that is all that is known', async () => {
  const line = (request: () => Promise<unknown>) => sshLine({ plugin: { request, on: () => ({ dispose() {} }) } })
  const fails = (code: string) => () => Promise.reject(Object.assign(new Error(code), { code }))
  const said = await Promise.all([async () => ({ ok: true }), async () => ({ ok: false, why: 'full' }), async () => ({ ok: false }), async () => null, fails('unavailable'), fails('timeout')].map((request) => line(request).showWindows('a', true)))
  assert.deepEqual(said, ['done', 'full', 'failed', 'failed', 'failed', 'lost'])
  assert.equal(await line(fails('timeout')).join('a'), null)
})

test('what is wrong now, and when the next try is', () => {
  const machine = (retryAt: number | null, online = true) => ({ online, ssh: { problem: 'denied', retryAt } }) as MachineView
  const at = { now: NOW, windows: false }
  assert.equal(troubleOf(machine(NOW + 12 * 60_000), at)!.next!.replaceAll('\u00a0', ' '), 'Next try in 12 min')
  assert.equal(troubleOf(machine(NOW - 5), at)!.next, 'Trying again now')
  assert.equal(troubleOf(machine(null), at)!.next, null)
  assert.deepEqual([troubleOf(machine(null), at)!.command, troubleOf(machine(null), { ...at, to: RENDER })!.command], [null, 'ssh render'])
  assert.deepEqual([troubleStory(machine(null)), troubleStory(machine(null, false))], ['Access denied, so only what Orca tells is shown.', 'Access denied.'])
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
