// The fields of a new host over SSH (dashboard/src/model/connect.ts): what is understood of what is written
// or pasted in them, what is said of the rest, and what comes to be given to `ssh`. Everything is invented.
import { assert, describe, test } from 'orca/testing'
import { beginning, EMPTY, fieldsOf, nameToKeep, settled, toOf, wrongIn, type Fields } from '../dashboard/src/model/connect.ts'
import type { MachineView } from '../src/model.ts'
import { commandOf } from '../src/ssh-to.ts'

const fields = (over: Partial<Fields>): Fields => ({ ...EMPTY, ...over })
/** What is in the fields once `address` has been pasted, without the empty ones; null when it is not understood. */
function pasted(address: string, { windows = false, ...over }: Partial<Fields> & { windows?: boolean } = {}): Partial<Fields> | null {
  const before = fields({ address, ...over })
  const after = settled(before, windows)
  if (!wrongIn(before, windows).address) return Object.fromEntries(Object.entries(after).filter(([, text]) => text !== ''))
  assert.deepEqual(after, { ...before, address: address.trim() }, 'and it all stays as it is')
  return null
}

describe('what is pasted in the address fills in the rest', () => {
  test('from an address with its username and its port', () => {
    assert.deepEqual(pasted('deploy@server:2222'), { address: 'server', user: 'deploy', port: '2222' })
    assert.deepEqual(pasted(' server.example.com '), { address: 'server.example.com' })
    assert.deepEqual(pasted('server:22'), { address: 'server', port: '22' })
    assert.deepEqual(pasted('me@corp.example@server'), { address: 'server', user: 'me@corp.example' })
    assert.deepEqual(pasted('ssh://deploy@server:2222/'), { address: 'server', user: 'deploy', port: '2222' })
    assert.deepEqual(pasted('ssh://server'), { address: 'server' })
  })

  test('from an IPv6 address, which has colons of its own', () => {
    for (const address of ['2001:db8::5', '::1', '2001:db8::5:2222']) assert.deepEqual(pasted(address), { address }, 'as `ssh` takes it')
    assert.deepEqual(pasted('pi@[2001:db8::5]:2222'), { address: '2001:db8::5', user: 'pi', port: '2222' })
    assert.deepEqual(pasted('[2001:db8::5]'), { address: '2001:db8::5' })
    for (const odd of ['[server]:22', '[2001:db8::5', 'fe80::1%eth0', '[fe80::1%eth0]:22', '2001:db8::5::1', '[2001:db8::5]22']) assert.equal(pasted(odd), null, odd)
  })

  test('from a command, in any order and with quotes', () => {
    const whole = { address: 'server', user: 'deploy', port: '2222', key: '~/.ssh/key' }
    for (const command of ['ssh -p 2222 -i ~/.ssh/key deploy@server', 'ssh deploy@server -i ~/.ssh/key -p2222', 'ssh  -l deploy -i "~/.ssh/key" -p \'2222\' server ', 'ssh -o IdentitiesOnly=yes -i ~/.ssh/key deploy@server:2222']) assert.deepEqual(pasted(command), whole, command)
    assert.deepEqual(pasted('ssh render'), { address: 'render' })
    assert.deepEqual(pasted("ssh -i '/home/me/my keys/a (1)' 192.0.2.7"), { address: '192.0.2.7', key: '/home/me/my keys/a (1)' })
    assert.deepEqual(pasted('ssh -i "C:\\Users\\some one\\.ssh\\key" me@server', { windows: true }), { address: 'server', user: 'me', key: 'C:\\Users\\some one\\.ssh\\key' })
    // The one that FleetStats itself says.
    for (const key of ['~/.ssh/key', '/home/me/my key']) assert.deepEqual(toOf(fields({ address: commandOf({ alias: 'deploy@server', port: 2222, key }) }), false), { alias: 'deploy@server', port: 2222, key })
  })

  test('and what it does not say stays as it was written', () => {
    assert.deepEqual(pasted('deploy@server', { user: 'root', port: '2222', key: '~/key', called: 'My server' }), { address: 'server', user: 'deploy', port: '2222', key: '~/key', called: 'My server' })
  })

  test('but nothing of what is not understood: no option is left out in silence', () => {
    const odd = ['', 'deploy@', '@server', 'server:', 'server:ssh', 'two words', 'a/b', '-p 22 server', 'https://server', 'ssh://server/folder', 'ssh -v', 'ssh -p server', 'ssh -A server', 'ssh -o ProxyCommand=x server', 'ssh -oStrictHostKeyChecking=no server', 'ssh -o IdentitiesOnly=yes server', 'ssh -i ~/.ssh/key -o ProxyJump=gate server', 'ssh -i ~/.ssh/key -o server', 'ssh -i ~/.ssh/key server -o', 'ssh -J bastion server', 'ssh -F x server', 'ssh -vp 22 server', 'ssh server uptime', 'ssh one two', 'ssh -p 22 -p 23 server', 'ssh -i a -i b server', 'ssh -l me you@server', 'ssh "server', 'ssh -i ~/my\\ key server', 'ssh -i "a"b server', 'ssh -p', 'ssh server; id', 'ssh `id`', 'ssh $(id)', 'sshd server']
    for (const address of odd) {
      if (address) assert.equal(pasted(address, { user: 'root', port: '22' }), null, address)
      assert.equal(toOf(fields({ address }), false), null, address)
    }
  })
})

describe('what is not right is said beside its own field', () => {
  const wrong = (over: Partial<Fields>, windows = false) => wrongIn(fields(over), windows)

  test('and nothing of what is, or is empty', () => {
    assert.deepEqual(wrong({}), {})
    assert.deepEqual(wrong({ address: 'server', user: 'me', port: '65535', key: '~/.ssh/key', called: 'anything: "goes" $here' }), {})
    assert.deepEqual(wrong({ address: ' server ', user: ' me ', port: ' 22 ', key: ' ~/key ' }), {})
    // Before it has gone to its own field too.
    assert.deepEqual(wrong({ address: 'deploy@server:2222' }), {})
  })

  test('in few words, that say what goes there', () => {
    assert.deepEqual(Object.keys(wrong({ address: 'a b', user: '-l', port: '0', key: 'key' })), ['address', 'user', 'port', 'key'])
    assert.match(wrong({ address: 'server/x' }).address!, /^Write a name or an address/)
    assert.match(wrong({ address: 'ssh -J bastion server' }).address!, /^Only -p, -l and -i /)
    assert.match(wrong({ address: 'fe80::1%eth0' }).address!, /SSH configuration/)
    for (const user of ['CORP\\me', 'a b', '$USER', '%u', 'me:secret']) assert.match(wrong({ address: 'server', user }).user!, /^Only letters/, user)
    for (const port of ['0', '65536', 'ssh', '-1', '22.0', '1e3', '0x16', '２２']) assert.equal(wrong({ address: 'server', port }).port, 'From 1 to 65535', port)
    // What came in the address is said where it goes.
    assert.deepEqual(Object.keys(wrong({ address: 'CORP\\me@server:99999' })), ['user', 'port'])
    for (const said of Object.values(wrong({ address: 'a b', user: '-l', port: '0', key: 'key' }))) assert.ok(said.length < 110, said)
  })

  test('of where the key is: what is missing, or what it cannot have', () => {
    const key = (text: string, windows = false) => wrong({ address: 'server', key: text }, windows).key
    for (const text of ['key', '.ssh/key', '../key', '~', '~/', '~someone/key', '/folder/', '//server/key', 'none']) assert.equal(key(text), 'Write the whole path, from / or ~/', text)
    for (const text of ['key', '\\key', 'C:key', '\\\\server\\share\\key', '/home/me/key', 'C:\\folder\\']) assert.equal(key(text, true), 'Write the whole path, from C:\\ or ~/', text)
    assert.equal(key('~/my$key%h'), 'It cannot have $ %')
    assert.equal(key('${HOME}/key'), 'It cannot have $ { }')
    assert.equal(key('C:\\Users\\me\\key'), 'It cannot have : \\', 'which is not a path here')
    assert.equal(key('C:\\key:x', true), 'It cannot have :')
    for (const text of ['~/my key (1)', '/home/José/clé']) assert.equal(key(text), undefined, text)
  })
})

describe('what is given to `ssh`', () => {
  test('is only what was written: what is empty is for `ssh` to know', () => {
    assert.deepEqual(toOf(fields({ address: 'server' }), false), { alias: 'server' })
    assert.deepEqual(toOf(fields({ address: 'server', user: 'me', port: '22', key: '~/key', called: 'x' }), false), { alias: 'me@server', port: 22, key: '~/key' })
    assert.deepEqual(toOf(fields({ address: 'deploy@server:2222', user: 'root' }), false), { alias: 'deploy@server', port: 2222 }, 'and the address is the last word')
    assert.deepEqual(toOf(fields({ address: '2001:db8::5', user: 'pi' }), false), { alias: 'pi@2001:db8::5' })
  })

  test('is nothing while anything is wrong, or there is no address', () => {
    for (const over of [{}, { user: 'me' }, { address: 'server', user: 'a b' }, { address: 'server', port: 'x' }, { address: 'server', key: 'key' }]) assert.equal(toOf(fields(over), false), null, JSON.stringify(over))
  })

  test('is written as Windows copies a path, or as PowerShell completes one', () => {
    assert.equal(toOf(fields({ address: 'server', key: '"C:\\Users\\some one\\key"' }), true)!.key, 'C:\\Users\\some one\\key')
    assert.equal(toOf(fields({ address: 'server', key: '~\\.ssh\\key' }), true)!.key, '~/.ssh\\key', 'which `ssh` does not know with that bar')
  })
})

test('a field that the person is done with has what is going to be used, and it is the same again', () => {
  const cases: [Partial<Fields>, Partial<Fields>, boolean?][] = [
    [{ address: ' deploy@server:2222 ', user: 'root', port: '22' }, { address: 'server', user: 'deploy', port: '2222' }],
    [{ address: 'server', user: ' me ', port: '0022', key: ' "~/my key" ', called: '  my\t  na\u202es ' }, { address: 'server', user: 'me', port: '22', key: '~/my key', called: 'my na\ufffds' }],
    [{ address: '', port: '000', key: '~\\.ssh\\key' }, { port: '0', key: '~/.ssh\\key' }, true],
    // What is not understood stays, and the rest is as it is going to be used all the same.
    [{ address: ' ssh -J bastion server', user: ' me' }, { address: 'ssh -J bastion server', user: 'me' }]
  ]
  for (const [before, after, windows = false] of cases) {
    const once = settled(fields(before), windows)
    assert.deepEqual(once, fields(after))
    assert.deepEqual(settled(once, windows), once)
    // What is given to `ssh` is what the fields show then, and not something else that was understood before.
    assert.deepEqual(toOf(once, windows), toOf(fields(before), windows))
  }
})

describe('what there is to begin from', () => {
  const ALIASES = ['bastion', 'gitea', 'render']
  const host = (name: string, ssh?: MachineView['ssh']) => ({ name, host: { hostname: null }, ssh }) as MachineView
  const read = { problem: null, retryAt: null }

  test('is a name when the host is read with one or there is one like its own, and else what is written', () => {
    assert.deepEqual(beginning(null, null, ALIASES), { tab: 'new', searched: '', fields: EMPTY }, 'one that Orca does not have')
    assert.deepEqual(beginning(host('render-box'), null, ALIASES), { tab: 'config', searched: '', fields: EMPTY }, 'which is offered, and not picked')
    assert.equal(beginning(host('render-box'), null, []).tab, 'new')
    assert.equal(beginning(host('web'), null, ALIASES).tab, 'new')
  })

  test('is what it has, in both: a name of the configuration is an address too', () => {
    const chosen = { id: 'ssh-1', alias: 'gitea', called: 'Attic' }
    assert.deepEqual(beginning(host('Attic', read), chosen, ALIASES), { tab: 'config', searched: 'gitea', fields: { ...EMPTY, address: 'gitea', called: 'Attic' } })
    for (const own of [{ port: 22 }, { key: '~/key' }, { alias: 'me@gitea' }]) {
      const { tab, searched, fields: written } = beginning(host('Attic', read), { ...chosen, ...own }, ALIASES)
      assert.deepEqual([tab, searched, toOf(written, false)], ['new', '', { alias: 'gitea', ...own }], 'which is more than a name')
    }
    // Its name is not there any more.
    assert.deepEqual(beginning(host('Attic', read), chosen, ['bastion']), { tab: 'new', searched: '', fields: { ...EMPTY, address: 'gitea', called: 'Attic' } })
  })

  test('is neither of the two when it is read already and it is not known how: what is written would take the place of what it has', () => {
    for (const aliases of [ALIASES, []]) assert.deepEqual(beginning(host('render-box', read), null, aliases), { tab: null, searched: '', fields: EMPTY })
  })
})

test('a name that is empty takes one out only of a host whose name was there to see', () => {
  const chosen = { id: 'ssh-1', alias: 'gitea' }
  assert.deepEqual([nameToKeep('Attic', null), nameToKeep('Attic', chosen), nameToKeep('', chosen)], ['Attic', 'Attic', ''])
  assert.equal(nameToKeep('', null), undefined, 'as one that is new, and may be there already, or one that is not known')
})

test('a host that is there goes back to its fields, and from them to the same', () => {
  for (const to of [{ alias: 'pi@192.0.2.7' }, { alias: 'me@corp@2001:db8::5', port: 2222, key: '~/my key' }, { alias: 'server', port: 22 }]) assert.deepEqual(toOf(fieldsOf(to), false), to)
  assert.deepEqual(fieldsOf({ alias: 'pi@server', port: 2222, called: 'Attic' }), { address: 'server', user: 'pi', port: '2222', key: '', called: 'Attic' })
})
