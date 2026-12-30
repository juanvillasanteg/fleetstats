// The WSLs of a Windows (src/wsl.ts): which are offered, which are on, and what is started to know it and to come into one.
// Where a program can be a script, `wsl.exe` is one here, run for real.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { isListed } from '../src/start.ts'
import { SshReader } from '../src/ssh.ts'
import { WindowsProcessSampler } from '../src/win-processes.ts'
import { isDistroName, ownWsls, parseDistros, parseRunning, sessionsIn, Wsls, WslFailure } from '../src/wsl.ts'
import { FakeWindows, DEBIAN, UBUNTU } from './fake-wsl.ts'
import { alive, come, gone, until } from './helpers.ts'
import { startedBy } from './started.ts'

const KEY = '{6F0F4E8A-0000-4000-8000-000000000001}'
const row = (over: object = {}): object => ({ i: KEY, n: 'Ubuntu', f: 15, s: 1, ...over })
const names = (...rows: object[]): string[] | undefined => parseDistros(rows)?.map(({ name }) => name)
/** What reads the processes of a Windows, where it cannot. */
const UNREAD = { recent: async () => null }
const problemIn = (what: () => unknown): string => {
  try {
    what()
    return 'none'
  } catch (error) {
    return (error as WslFailure).problem
  }
}

describe('which there are to choose from', () => {
  test('is what the registry has, by the id that Windows gave each', () => {
    assert.deepEqual(parseDistros([row(), row({ i: `{${DEBIAN}}`, n: 'Debian_12.5-x' })]), [{ id: UBUNTU, name: 'Ubuntu' }, { id: DEBIAN, name: 'Debian_12.5-x' }])
    assert.deepEqual([parseDistros([]), parseDistros(null), parseDistros({})], [[], null, null])
  })

  test('without those of Docker and Rancher, the ones of WSL 1, and one that is being installed or taken out', () => {
    for (const n of ['docker-desktop', 'docker-desktop-data', 'rancher-desktop', 'rancher-desktop-data', 'Docker-Desktop']) assert.deepEqual(names(row({ n }), row()), ['Ubuntu'], n)
    assert.deepEqual(names(row({ f: 7 }), row({ f: undefined }), row({ s: 3 }), row({ s: 4 })), [])
    assert.deepEqual(names(row({ n: 'my-docker' })), ['my-docker'])
  })

  test('and only with a name that WSL gives, which goes as an argument and is no option', () => {
    for (const name of ['Ubuntu', 'Ubuntu-24.04', 'a', '_x', '.x', '7', 'x'.repeat(256)]) assert.ok(isDistroName(name), name)
    for (const name of ['', '-d', '--shutdown', 'a b', 'a"b', "a'b", 'a;b', 'a&b', 'a%PATH%', '$(x)', 'a\nb', 'a\0b', 'ñ', 'a/b', 'a\\b', 'x'.repeat(257), 7, null]) {
      assert.ok(!isDistroName(name), String(name))
      assert.deepEqual(names(row({ n: name })), [])
    }
    for (const i of ['', 'x', '{}', '../..', 7, null, `${KEY}x`]) assert.deepEqual(names(row({ i })), [], String(i))
    // One that began with a dash would not even start.
    const args = (name: string): string[] => ['-d', name, '-e', '/usr/bin/env', '-i', '/bin/sh', '-c', 'read -r s; eval "$s"; sleep 1']
    const wsl = 'C:\\Windows\\System32\\wsl.exe'
    assert.deepEqual([isListed(wsl, args('Ubuntu')), isListed(wsl, args('--shutdown')), isListed(wsl, ['--shutdown']), isListed(wsl, ['--terminate', 'Ubuntu']), isListed(wsl, ['-d', 'Ubuntu'])], [true, false, false, false, false])
  })
})

describe('which are on', () => {
  test('is the names it writes, in UTF-8 or as the old ones do', () => {
    assert.deepEqual(parseRunning('Ubuntu\r\nDebian\r\n'), ['Ubuntu', 'Debian'])
    assert.deepEqual(parseRunning(Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le').toString('utf8')), ['Ubuntu', 'Debian'])
    // With none, some say so in a sentence, in the language of that Windows.
    assert.deepEqual([parseRunning(''), parseRunning('There are no running distributions.\r\n'), parseRunning('No hay distribuciones en ejecución.\r\n')], [[], [], []])
  })

  test('and what went wrong is told by what is the same in every language, and no name can have', () => {
    assert.deepEqual(parseRunning('Ubuntu\r\nERROR_ACCESS_DISABLED_BY_POLICY\r\n'), ['Ubuntu', 'ERROR_ACCESS_DISABLED_BY_POLICY'])
    assert.equal(problemIn(() => parseRunning('Diese Aktion ist nicht erlaubt.\r\nFehlercode: Wsl/ERROR_ACCESS_DISABLED_BY_POLICY\r\n')), 'wsl-forbidden')
    assert.equal(problemIn(() => parseRunning('Something else.\r\nError code: Wsl/Service/0x8007000e\r\n')), 'broken')
  })
})

describe('the list of the panel', () => {
  test('says which are on and turns none on, and runs no program of WSL where there are none', async () => {
    const windows = new FakeWindows()
    windows.listMs = 0
    const end = windows.person(DEBIAN)
    const list = await new Wsls(windows).list()
    assert.deepEqual(list, { distros: [{ id: UBUNTU, name: 'Ubuntu', running: false }, { id: DEBIAN, name: 'Debian', running: true }] })
    assert.deepEqual([windows.turnedOn, windows.entered, windows.asked], [[], 0, { registry: 1, list: 1, sessions: 0 }])
    end()
    windows.turnOff(DEBIAN)
    windows.wsls.length = 0
    assert.deepEqual([await new Wsls(windows).list(), windows.asked.list], [{ distros: [] }, 1])
  })

  test('what it finds is known to who reads one that is off, and to come into one that is on is asked anew', async () => {
    const windows = new FakeWindows()
    windows.listMs = 0
    const end = windows.person(DEBIAN)
    const wsls = new Wsls(windows)
    await wsls.list()
    assert.deepEqual([await wsls.find(UBUNTU, true), windows.asked.list], [null, 1])
    assert.deepEqual([(await wsls.find(DEBIAN, true))?.name, windows.asked.list], ['Debian', 2])
    end()
  })

  test('has why they cannot be read', async () => {
    const windows = new FakeWindows()
    const list = (): ReturnType<Wsls['list']> => new Wsls(windows).list()
    windows.problem = 'wsl-forbidden'
    assert.deepEqual(await list(), { problem: 'wsl-forbidden', distros: [{ id: UBUNTU, name: 'Ubuntu' }, { id: DEBIAN, name: 'Debian' }] })
    windows.problem = 'broken'
    assert.equal((await list()).problem, 'broken')
    windows.isMute = true
    assert.deepEqual(await list(), { problem: 'broken', distros: [] })
  })
})

describe('the sessions of anybody else', () => {
  const NOW = 134_100_000_000_000_000
  /** A process that began so many seconds ago. */
  const of = (pid: number, ppid: number | null, name: string, ago: number | null) => ({ pid, ppid, name, cpuTicks: 0, mem: 0, started: ago === null ? null : NOW - ago * 1e7 })
  const OWN = of(500, 400, 'node', 1_000)
  const agesIn = (...rows: ReturnType<typeof of>[]): number[] => sessionsIn({ t: NOW, rows }, OWN.pid).map((ms) => ms / 1_000)

  test('are what there is of WSL in Windows, by its name, since when it is there and nothing else of it', () => {
    assert.deepEqual(agesIn(OWN, of(600, 400, 'wsl', 8), of(601, 600, 'wsl', 7), of(602, 601, 'wslhost', 6), of(610, null, 'WSL', 5)), [8, 7, 6, 5])
    assert.deepEqual(agesIn(OWN, of(4, 0, 'wslservice', 9), of(5, 4, 'vmmemWSL', 9), of(6, 4, 'wslrelay', 9), of(7, 4, 'mywsl', 9), of(8, 4, 'ubuntu', 9)), [])
    assert.deepEqual(agesIn(OWN, of(600, 400, 'wsl', null)), [], 'nor one that does not say since when')
  })

  test('and none that this one has begun, by itself or through others, but for who has got the number of one of those', () => {
    assert.deepEqual(agesIn(OWN, of(600, 500, 'wsl', 8), of(601, 600, 'wsl', 7), of(602, 601, 'wslhost', 6), of(700, 400, 'wsl', 5)), [5])
    // What began this one is not there any more, and its number is now that of a session of ours, which is newer.
    assert.deepEqual(agesIn(OWN, of(600, 500, 'wsl', 3), of(700, 600, 'wsl', 5)), [5])
    // Each is said to have begun the other.
    assert.deepEqual(agesIn(OWN, of(700, 701, 'wsl', 5), of(701, 700, 'wsl', 5)), [5, 5])
  })

  test('are asked of the PowerShell that there is, with no program of WSL', async () => {
    const asked: string[] = []
    const { started } = await startedBy(async () => {
      const wsls = (answer: unknown) => {
        const host = { request: async (command: string) => (asked.push(command), answer) }
        return ownWsls(host, new WindowsProcessSampler({ host, platform: 'win32' }), { SystemRoot: 'D:\\Windows' })
      }
      assert.deepEqual((await wsls({ t: NOW, p: [[600, 400, 'wsl#1', 0, 0, NOW - 5e7], [601, process.pid, 'wsl', 0, 0, NOW - 5e7], [process.pid, 1, 'node', 0, 0, NOW - 1e10]] }).sessions(0))?.value, [5_000])
      assert.deepEqual([await wsls(null).sessions(0), await wsls({ t: 0, p: [] }).sessions(0)], [null, null])
    })
    assert.deepEqual([asked, started], [['proc', 'proc', 'proc'], []])
  })
})

test('what is started is `wsl.exe` of the system, with nothing of the environment for the WSL, and no window', async () => {
  const { started, refused } = await startedBy(async () => {
    const wsls = ownWsls({ request: async () => [row()] }, UNREAD, { SystemRoot: 'D:\\Windows', WSLENV: 'SECRET/u', SECRET: 'x' })
    assert.deepEqual([await wsls.distros(), await wsls.running()], [[{ id: UBUNTU, name: 'Ubuntu' }], []])
    wsls.enter('Ubuntu')
    assert.throws(() => wsls.enter('--shutdown'), /src\/programs\.ts does not list it/)
  })
  assert.deepEqual(started.map(({ file, args }) => [file, ...args]), [
    ['D:\\Windows\\System32\\wsl.exe', '--list', '--running', '--quiet'],
    ['D:\\Windows\\System32\\wsl.exe', '-d', 'Ubuntu', '-e', '/usr/bin/env', '-i', '/bin/sh', '-c', 'read -r s; eval "$s"; sleep 1']
  ])
  assert.deepEqual(started.map(({ env }) => [env!.WSL_UTF8, env!.WSLENV]), [['1', ''], ['1', '']])
  assert.equal(refused.length, 1)
})

if (process.platform !== 'win32') {
  /** `wsl.exe` as a script, in a Windows whose folder is one of the PATH here: with no `/` in it, that whole path is a name. */
  const withProgram = async (script: string, use: (wsls: ReturnType<typeof ownWsls>, at: (name: string) => string) => Promise<void>): Promise<void> => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-wsl-'))
    const before = process.env.PATH
    const at = (name: string): string => path.join(folder, name)
    writeFileSync(at('C:\\Windows\\System32\\wsl.exe'), `#!/bin/sh\n${script.replaceAll('HERE', folder)}\n`, { mode: 0o755 })
    // Where a session begins.
    mkdirSync(at('C:\\Windows'))
    const [cwd, env] = [process.cwd(), { SystemRoot: 'C:\\Windows', PATH: `${folder}:${before}` }]
    process.chdir(folder)
    process.env.PATH = env.PATH
    const wsls = ownWsls({ request: async () => [row()] }, UNREAD, env)
    try {
      await use(wsls, at)
    } finally {
      wsls.stop()
      process.env.PATH = before
      process.chdir(cwd)
      rmSync(folder, { recursive: true, force: true })
    }
  }
  const pidIn = (file: string): number => Number(readFileSync(file, 'utf8'))

  test('one that never says which are on is ended with whatever it started, once nobody waits for it', () =>
    withProgram('sleep 600 & echo $! >HERE/child.new; mv HERE/child.new HERE/child; wait', async (wsls, at) => {
      const asked = wsls.running().then(() => 'said', (error: WslFailure) => error.problem)
      assert.ok(await until(() => existsSync(at('child'))))
      const child = pidIn(at('child'))
      assert.ok(alive(child))
      wsls.stop()
      assert.deepEqual([await come(asked), await gone(child)], ['broken', true])
    }))

  test('nor does one that says too much, and one that is not there has no names either', async () => {
    await withProgram('while :; do echo Ubuntu; done', async (wsls) => assert.equal(await come(wsls.running().catch((error: WslFailure) => error.problem)), 'broken'))
    await withProgram('echo Ubuntu', async (wsls, at) => {
      assert.deepEqual(await come(wsls.running()), ['Ubuntu'])
      rmSync(at('C:\\Windows\\System32\\wsl.exe'))
      assert.equal(await come(wsls.running().catch((error: WslFailure) => error.problem)), 'broken')
    })
  })

  test('a session is read as a host over SSH is, and when it is closed nothing of it is left running', () =>
    // What the real one does: a process there for the session, and what it was told to run.
    withProgram('[ "$1 $2 $3" = "-d Ubuntu -e" ] || exit 1; shift 3; exec 3<&0; "$@" <&3 & echo $! >HERE/child.new; mv HERE/child.new HERE/child; wait', async (wsls, at) => {
      if (process.platform !== 'linux') return
      const ends: string[] = []
      const reader = new SshReader({ place: 'wsl', start: () => wsls.enter('Ubuntu'), onEnd: (why) => void ends.push(why.message) }, null, { readMs: 60_000, stuckMs: 60_000 })
      const lines = await come(reader.read(false))
      assert.ok(lines.at(-1)!.line.includes(os.hostname()))
      const child = pidIn(at('child'))
      assert.ok(alive(child))
      reader.close()
      assert.deepEqual([await gone(child), ends], [true, ['SSH reading stopped']])
    }))
}
