// How the person connects to a host (src/ssh-to.ts): what may be given to `ssh` and what may not, and
// what it is given. It goes on to a shell too, for a program of the person's configuration. Every name,
// address and path is invented.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
// Orca's kit has the same two, but its types do not know `skip`.
import { describe, test } from 'node:test'
import { assert } from 'orca/testing'
import { findSsh } from '../src/ssh.ts'
import { addressOf, argsOf, calledOf, commandOf, hostAndUser, isKeyPath, isSameTo, isSshAlias, isSshHost, isSshPort, isSshUser, oddInKey, placeOf, sshToIn } from '../src/ssh-to.ts'

/** What means something to a shell, to `ssh` or to a terminal: none of it may be in anything. */
const TRICKS = ['%h', '%', '${HOME}', '$HOME', '$(id)', '`id`', ';id', '|id', '&id', '&&id', '>x', '<x', "'", '"', '\\"', '*', '?', '#', '!', '\n', '\r', '\0', '\t', '\u2019', '\u201c', '\u202e', '\u2028']

/** The shells there are here, of those a person may have. */
const SHELLS = ['/bin/sh', '/bin/bash', '/bin/zsh', '/bin/dash', '/usr/bin/fish'].filter((shell) => existsSync(shell))
/** Why what needs one is left out, where it is. */
const NO_SHELL = process.platform === 'win32' && 'Windows has no `sh` of its own'

describe('an address', () => {
  test('is a name, or a number of either kind', () => {
    for (const host of ['server', 'Server-1', 'db.prod.example.com', 'x_y.z-1', '192.0.2.7', '2001:db8::5', '::1', '::', 'fe80::1', '2001:DB8:0:0:0:0:0:5', '1:2:3:4:5:6:7::']) assert.equal(isSshHost(host), true, host)
  })

  test('has nothing that is read in another way', () => {
    const bad = ['', '-oProxyCommand=x', '-x', '.x', '_x', 'a b', 'a/b', '../a', 'me@x', 'x:22', '[2001:db8::5]', 'fe80::1%eth0', ':::', '1::2::3', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '12345::', 'g::1', '::ffff:192.0.2.1', 'ssh://x', 'x'.repeat(129), 7, null, undefined, ['x'], { toString: () => 'x' }]
    for (const host of [...bad, ...TRICKS.flatMap((trick) => [trick, `x${trick}`, `x${trick}y`])]) assert.equal(isSshHost(host), false, JSON.stringify(host))
  })
})

test('a username is a word, or some with an @ between them, and never an option', () => {
  for (const user of ['me', '_svc', 'a.b-c_d', 'me@corp.example', '7']) assert.equal(isSshUser(user), true, user)
  for (const user of ['', '-l', '@', 'me@', '@me', 'me@@x', 'me@-x', 'a b', 'a:b', 'CORP\\me', 'a/b', 'x'.repeat(129), 7, null, ...TRICKS.flatMap((trick) => [trick, `me${trick}`])]) assert.equal(isSshUser(user), false, JSON.stringify(user))
})

test('what goes after `ssh` is an address with a username or not, the last @ being the one between them', () => {
  for (const alias of ['build', 'pi@192.0.2.7', 'me@corp.example@server', 'pi@2001:db8::5']) assert.equal(isSshAlias(alias), true, alias)
  for (const alias of ['', '@x', 'x@', 'me@-x', '-l@x', 'me@x:22', 'me@[::1]', 7, null, ['build'], ...TRICKS.map((trick) => `me${trick}@x`)]) assert.equal(isSshAlias(alias), false, JSON.stringify(alias))
  assert.deepEqual(['server', 'pi@server', 'me@corp@2001:db8::5'].map(hostAndUser), [{ host: 'server' }, { host: 'server', user: 'pi' }, { host: '2001:db8::5', user: 'me@corp' }])
})

test('a port is a number there can be', () => {
  for (const port of [1, 22, 2222, 65_535]) assert.equal(isSshPort(port), true)
  for (const port of [0, -1, 65_536, 22.5, Number.NaN, Infinity, '22', '-p', null, undefined, [22]]) assert.equal(isSshPort(port), false, String(port))
})

describe('where a key is', () => {
  const LINUX = ['~/.ssh/id_ed25519', '~/Library/Mobile Documents/com~apple~CloudDocs/key', '/home/someone/.ssh/my key', '/Users/someone/keys (old)/a=b,c+d@e', '/home/José/clé', '/x']
  const WINDOWS = ['~/.ssh/id_ed25519', 'C:\\Users\\SOMEON~1\\key', 'C:\\Users\\some one\\.ssh\\id_ed25519', 'd:/keys/José', 'C:\\Users/someone\\key']

  test('is its whole path, or from the person\'s own folder', () => {
    for (const key of LINUX) assert.equal(isKeyPath(key, false), true, key)
    for (const key of WINDOWS) assert.equal(isKeyPath(key, true), true, key)
    // Each system has its own.
    for (const key of LINUX.filter((key) => key.startsWith('/'))) assert.equal(isKeyPath(key, true), false, key)
    for (const key of WINDOWS.filter((key) => /^\w:/.test(key))) assert.equal(isKeyPath(key, false), false, key)
  })

  test('is never where Orca was started, somebody else\'s folder, another computer or a device', () => {
    const none = ['', 'none', 'key', './key', '../key', '~', '~/', '~someone/key', '~\\.ssh\\key', '-i', '-oProxyCommand=x', '/', '/folder/', '//server/share/key', '/a//b', '\\\\server\\share\\key', '\\\\?\\C:\\key', '\\\\.\\pipe\\key', '\\key', 'C:', 'C:key', 'C:\\', 'C:\\folder\\', 'C:\\\\server', 'C:\\key:stream', 'CC:\\key', ' ~/key', 7, null, undefined, ['~/key'], `/${'x'.repeat(600)}`]
    for (const key of none) for (const windows of [false, true]) assert.equal(isKeyPath(key, windows), false, JSON.stringify(key))
  })

  test('has no mark that a program of Windows could take for a quote, there', () => {
    for (const mark of ['\u02ba', '\u02b9', '\u02cb', '\u030e', '\u0301']) {
      assert.deepEqual([isKeyPath(`C:\\a${mark}b`, true), isKeyPath(`~/a${mark}b`, true), oddInKey(`C:\\a${mark}b`, true)], [false, false, [mark]])
      assert.equal(isKeyPath(`~/a${mark}b`, false), true, 'a Mac has the accents of its names apart')
    }
    for (const key of ['C:\\Users\\José', 'C:\\Users\\ユーザー\\key', 'C:\\Users\\Наталья', 'C:\\Users\\สมชาย']) assert.equal(isKeyPath(key, true), true, key)
  })

  test('has nothing that `ssh` or a terminal would put something else in the place of', () => {
    for (const trick of TRICKS) for (const [start, windows] of [['~/', false], ['/home/someone/', false], ['~/', true], ['C:\\Users\\', true]] as const) assert.equal(isKeyPath(`${start}a${trick}b`, windows), false, `${start}a${trick}b`)
  })
})

describe('how to connect, in what was sent or kept', () => {
  test('is taken whole, and nothing else that comes with it', () => {
    assert.deepEqual(sshToIn({ alias: 'build', only: true, name: 'x', proxy: '-J' }, false), { alias: 'build' })
    assert.deepEqual(sshToIn({ key: '~/.ssh/key', port: 2222, alias: 'me@server', id: null }, false), { alias: 'me@server', port: 2222, key: '~/.ssh/key' })
    assert.deepEqual(sshToIn({ alias: 'build', port: undefined, key: undefined }, false), { alias: 'build' })
  })

  test('or not at all: what is wrong is not left out, which would be another host', () => {
    for (const value of [null, 'build', [], {}, { alias: '' }, { alias: 'build', port: 0 }, { alias: 'build', port: '22' }, { alias: 'build', port: null }, { alias: 'build', key: '' }, { alias: 'build', key: 'key' }, { alias: 'build', key: null }, { port: 22, key: '~/key' }]) assert.equal(sshToIn(value, false), null, JSON.stringify(value))
  })
})

test('two ways to connect are the same when `ssh` is given the same', () => {
  const to = { alias: 'me@server', port: 2222, key: '~/key' }
  assert.equal(isSameTo(to, { ...to }), true)
  for (const other of [{ ...to, alias: 'server' }, { ...to, port: 22 }, { ...to, key: '~/other' }, { alias: 'me@server', key: '~/key' }, { alias: 'me@server', port: 2222 }]) assert.equal(isSameTo(to, other), false)
  assert.deepEqual([isSameTo(to, null), isSameTo(undefined, to)], [false, false])
})

test('a host is another with another port, username or address, and the same with another key', () => {
  const all = [{ alias: 'server' }, { alias: 'me@server' }, { alias: 'server', port: 22 }, { alias: 'server', port: 2222 }, { alias: '2001:db8::5:22' }, { alias: '2001:db8::5', port: 22 }]
  assert.equal(new Set(all.map(placeOf)).size, all.length)
  assert.equal(placeOf({ alias: 'server', port: 22, key: '~/key' }), placeOf({ alias: 'server', port: 22 }))
  assert.equal(placeOf({ alias: 'build' }), 'build', 'as it always was: a mark of it is kept')
})

test('a host is written with its port, and an IPv6 address then in brackets', () => {
  const written = [{ alias: 'build' }, { alias: 'me@server', port: 2222 }, { alias: '2001:db8::5' }, { alias: 'pi@2001:db8::5', port: 2222 }, { alias: 'server', key: '~/.ssh/secret' }].map(addressOf)
  assert.deepEqual([calledOf({ alias: 'server', port: 22 }, 'Attic'), calledOf({ alias: 'server', port: 22 })], ['Attic', 'server:22'])
  assert.deepEqual(written, ['build', 'me@server:2222', '2001:db8::5', 'pi@[2001:db8::5]:2222', 'server'], 'and never with its key')
})

test('what `ssh` is given is a value or one of its options, and only the ones that were asked for', () => {
  assert.deepEqual(argsOf({ alias: 'build' }), ['build'], 'as it always was')
  assert.deepEqual(argsOf({ alias: 'me@server', port: 2222 }), ['-p', '2222', 'me@server'])
  assert.deepEqual(argsOf({ alias: '2001:db8::5', key: '/home/a b/key' }), ['-i', '/home/a b/key', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes', '2001:db8::5'])
})

describe('what is written in a terminal', () => {
  test('is the same that FleetStats does, in quotes where it needs them', () => {
    assert.equal(commandOf({ alias: 'build' }), 'ssh build')
    assert.equal(commandOf({ alias: 'me@server', port: 2222, key: '~/.ssh/key' }), 'ssh -p 2222 -i "~/.ssh/key" -o IdentityFile=none -o IdentitiesOnly=yes me@server')
    assert.equal(commandOf({ alias: 'build', key: 'C:\\Users\\some one\\key' }), 'ssh -i "C:\\Users\\some one\\key" -o IdentityFile=none -o IdentitiesOnly=yes build')
  })

  test('is read by every shell there is here as what it is', { skip: NO_SHELL }, () => {
    const to = { alias: 'me@corp.example@2001:db8::5', port: 2222, key: '/home/José/a b/(old) keys/x=1,y+z@w' }
    assert.ok(SHELLS.length > 0)
    for (const shell of SHELLS) {
      const seen = execFileSync(shell, ['-c', commandOf(to).replace(/^ssh/, 'printf "%s\\n"')], { encoding: 'utf8' })
      assert.deepEqual(seen.trimEnd().split('\n'), argsOf(to), shell)
    }
  })
})

const ssh = findSsh()
// It is only asked how it reads what it is given (`-G`), with no configuration of anybody: it connects to nothing.
describe('the real `ssh` of this computer', { skip: ssh === null && 'there is no `ssh` here' }, () => {
  const read = (args: string[]): string[] => execFileSync(ssh!, ['-F', 'none', '-G', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/)
  const one = (lines: string[], word: string): string[] => lines.filter((line) => line.startsWith(`${word} `)).map((line) => line.slice(word.length + 1))

  test('takes each thing for itself', () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats a-ñ '))
    try {
      const key = path.join(folder, 'my key')
      writeFileSync(key, '')
      assert.ok(isKeyPath(key, process.platform === 'win32'), 'a path as they are on this system')
      const lines = read(argsOf({ alias: 'me@corp.example@2001:db8::5', port: 2222, key }))
      assert.deepEqual(['user', 'hostname', 'port', 'identitiesonly', 'identityfile'].map((word) => one(lines, word)), [['me@corp.example'], ['2001:db8::5'], ['2222'], ['yes'], [key, 'none']])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('does not go on to the keys it finds by itself when the one it was given is not there', () => {
    const lines = read(argsOf({ alias: 'server', key: '~/.no-such-folder/key' }))
    assert.deepEqual(one(lines, 'identityfile'), ['none'])
  })

  test('gives a shell of the person\'s configuration nothing that it reads in its own way', { skip: NO_SHELL }, () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-'))
    try {
      const config = path.join(folder, 'config')
      assert.ok(SHELLS.length > 0)
      for (const shell of SHELLS) {
        for (const to of [{ alias: 'a.b-c_d@x_y.z-1', port: 65_535 }, { alias: 'me@corp.example@2001:db8::5', port: 2222 }]) {
          const { host, user } = hostAndUser(to.alias)
          const seen = path.join(folder, `${path.basename(shell)}-${to.port}`)
          // Once nothing has its output open, `ssh` ends what it connects through, and most shells would not
          // have written yet: `2>&1` keeps it open until they have.
          writeFileSync(config, `Host *\n  ProxyCommand printf '%%s\\n' %h %n %p %r 2>&1 > '${seen}'\n`)
          try {
            execFileSync(ssh!, ['-F', config, '-o', 'BatchMode=yes', ...argsOf(to), 'true'], { stdio: 'ignore', env: { ...process.env, SHELL: shell } })
          } catch {
            // What it was given to connect through ends at once.
          }
          assert.deepEqual(readFileSync(seen, 'utf8').trim().split('\n'), [host, host, String(to.port), user], shell)
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})
