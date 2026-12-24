// The names offered from the person's SSH configuration (src/ssh-aliases.ts): the aliases, whatever
// the file is like, and nothing else of it. Every name is invented.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { ALIAS_LIMITS, sshAliases, wordsOf } from '../src/ssh-aliases.ts'
import { answered } from './helpers.ts'

/** The aliases of a home with these files in its `.ssh`. */
async function inHome(files: Record<string, string>, more: (folder: string) => void = () => undefined): Promise<string[]> {
  const home = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-home-'))
  const folder = path.join(home, '.ssh')
  try {
    mkdirSync(folder)
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(folder, name)), { recursive: true })
      writeFileSync(path.join(folder, name), text.replaceAll('<home>', home))
    }
    more(folder)
    return await sshAliases(home)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

describe('the names in the SSH configuration', () => {
  test('are those `ssh` can be given, however they are written', async () => {
    const config = '\uFEFFHost bastion\r\n  HostName 192.0.2.1\r\nhost = "db02"  pi # the small one\nHOST\tnas *.lan ?x !old\n Host "two words" -oProxyCommand=x\n#Host commented\nHostName not-one\nHost nas'
    assert.deepEqual(await inHome({ config }), ['bastion', 'db02', 'pi', 'nas'])
    assert.deepEqual(wordsOf('Host="a b" c'), ['host', 'a b', 'c'])
  })

  test('come from the files it includes too, once each, whatever includes what', async () => {
    const files = {
      config: 'Host first\nInclude conf.d/*.conf ~/.ssh/more missing\nInclude "<home>/.ssh/whole"\nHost last',
      'conf.d/b.conf': 'Host b',
      'conf.d/a.conf': 'Host a\nInclude config',
      'conf.d/.hidden.conf': 'Host hidden',
      'conf.d/c.txt': 'Host c',
      more: 'Host more\nInclude more',
      whole: 'Host whole'
    }
    assert.deepEqual(await inHome(files), ['first', 'a', 'b', 'more', 'whole', 'last'])
  })

  test('are none when there is no configuration', async () => {
    assert.deepEqual(await inHome({}), [])
    assert.deepEqual(await sshAliases(path.join(os.tmpdir(), 'fleetstats-no-such-home')), [])
  })

  test('and nothing of what it says is run, nor anything else of it told', async () => {
    const mark = path.join(os.tmpdir(), `fleetstats-ran-${process.pid}`)
    const config = `Match exec "touch ${mark}"\n  User somebody\nHost box\n  HostName 192.0.2.9\n  User somebody\n  Port 2222\n  IdentityFile ~/.ssh/secret\n  ProxyCommand touch ${mark}\n`
    assert.deepEqual(await inHome({ config }), ['box'])
    assert.throws(() => execFileSync('test', ['-e', mark]))
  })
})

describe('a configuration has its limits', () => {
  test('in how large a file is, how many there are, how deep, and how many names', async () => {
    assert.deepEqual(await inHome({ config: 'Host small\nInclude large', large: `Host large\n${'#'.repeat(ALIAS_LIMITS.fileBytes)}` }), ['small'])

    const deep = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`d${i}`, `Host d${i}\nInclude d${i + 1}`]))
    assert.equal((await inHome({ config: 'Include d0', ...deep })).length, ALIAS_LIMITS.depth)

    const wide = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`w/${i}`, `Host w${i}`]))
    assert.ok((await inHome({ config: 'Include w/*\nInclude w/1*', ...wide })).length <= ALIAS_LIMITS.files)

    const lines = Array.from({ length: 500 }, (_, i) => `Include one${i}`).join('\n')
    const ones = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`one${i}`, `Host o${i}`]))
    assert.ok((await inHome({ config: lines, ...ones })).length <= ALIAS_LIMITS.includes)

    assert.equal((await inHome({ config: Array.from({ length: 5_000 }, (_, i) => `Host n${i}`).join('\n') })).length, ALIAS_LIMITS.aliases)
  })

  if (process.platform !== 'win32') test('and only files are read: a pipe would never end', async () => {
    const found = inHome({ config: 'Host box\nInclude pipe folder loop\nHost end' }, (folder) => {
      execFileSync('mkfifo', [path.join(folder, 'pipe')])
      mkdirSync(path.join(folder, 'folder'))
      symlinkSync('loop', path.join(folder, 'loop'))
    })
    assert.deepEqual(await found, ['box', 'end'])
    assert.equal(await answered(Promise.resolve('ended')), 'ended')
  })
})
