import { spawn, type ChildProcess } from 'node:child_process'
import { mock } from 'node:test'
import path from 'node:path'
import { afterEach, assert, beforeEach, describe, test } from 'orca/testing'
import { cliCandidates, cliProcessEnv, createProcessRunner, orcaDataDirFromPluginFile, resolveCli, workerCliEnvironment } from '../src/cli.ts'
import { killTree, type Spawner } from '../src/start.ts'
import { answered, come, gone, signal } from './helpers.ts'

// Invented install locations; nothing here is read from this machine.
describe('cliCandidates', () => {
  test('macOS: setting, then the launcher beside Orca\'s resources, then PATH and defaults', () => {
    const list = cliCandidates({
      platform: 'darwin',
      override: ' /opt/custom/orca ',
      resourcesPath: '/Apps/Orca.app/Contents/Resources',
      execPath: '/Apps/Orca.app/Contents/MacOS/Orca',
      entryScript: '/Apps/Orca.app/Contents/Resources/app.asar.unpacked/out/main/plugin-host-entry.js',
      home: '/home/tester',
      pathEnv: '/usr/bin:relative/bin::/opt/bin'
    })
    assert.deepEqual(list.slice(0, 5), [
      { path: '/opt/custom/orca', source: 'setting' },
      { path: '/Apps/Orca.app/Contents/Resources/bin/orca', source: 'bundled' },
      { path: '/home/tester/.orca/cli/bin/orca', source: 'server launcher' },
      { path: '/usr/bin/orca', source: 'PATH' },
      { path: '/opt/bin/orca', source: 'PATH' }
    ])
    assert.ok(list.some((c) => c.path === '/Applications/Orca.app/Contents/Resources/bin/orca'))
    assert.ok(!list.some((c) => c.path.startsWith('relative')))
  })

  test('macOS without resourcesPath falls back to the exec path and the worker entry', () => {
    const fromExec = cliCandidates({ platform: 'darwin', execPath: '/Apps/Orca.app/Contents/MacOS/Orca' })
    assert.deepEqual(fromExec[0], { path: '/Apps/Orca.app/Contents/Resources/bin/orca', source: 'bundled (exec path)' })
    const fromEntry = cliCandidates({ platform: 'darwin', entryScript: '/X/Orca.app/Contents/Resources/app.asar.unpacked/plugin-host-entry.js' })
    assert.deepEqual(fromEntry[0], { path: '/X/Orca.app/Contents/Resources/bin/orca', source: 'bundled (worker entry)' })
    // A bare Node binary is not inside an app bundle: no bundled guess.
    assert.ok(!cliCandidates({ platform: 'darwin', execPath: '/usr/local/bin/node' }).some((c) => c.source.startsWith('bundled')))
  })

  test('Linux: orca-ide first (GNOME owns `orca`), resources next to the binary', () => {
    const list = cliCandidates({ platform: 'linux', execPath: '/opt/Orca/orca', home: '/home/tester', pathEnv: '/usr/local/bin' })
    assert.deepEqual(list.slice(0, 2), [
      { path: '/opt/Orca/resources/bin/orca-ide', source: 'bundled (exec path)' },
      { path: '/opt/Orca/resources/bin/orca', source: 'bundled (exec path)' }
    ])
    assert.ok(list.some((c) => c.path === '/home/tester/.orca/cli/bin/orca'))
    assert.ok(list.some((c) => c.path === '/usr/local/bin/orca-ide'))
  })

  test('Linux: never a plain `orca` from PATH, which is usually GNOME\'s screen reader', () => {
    const list = cliCandidates({ platform: 'linux', home: '/home/tester', pathEnv: '/usr/bin:/usr/local/bin' })
    assert.ok(!list.some((c) => c.source === 'PATH' && c.path.endsWith('/orca')), JSON.stringify(list))
    assert.deepEqual(list.filter((c) => c.source === 'PATH').map((c) => c.path), ['/usr/bin/orca-ide', '/usr/local/bin/orca-ide'])
    const r = resolveCli({ platform: 'linux', pathEnv: '/usr/bin' }, (file) => file === '/usr/bin/orca')
    assert.equal(r.path, null, 'the screen reader is not taken for Orca')
  })


  test('Windows: orca.exe only, never orca.cmd, with Windows paths', () => {
    const list = cliCandidates({
      platform: 'win32',
      resourcesPath: 'C:\\Programs\\Orca\\resources',
      execPath: 'C:\\Programs\\Orca\\Orca.exe',
      home: 'C:\\Users\\tester',
      pathEnv: 'C:\\Tools;relative'
    })
    assert.deepEqual(list[0], { path: 'C:\\Programs\\Orca\\resources\\bin\\orca.exe', source: 'bundled' })
    assert.ok(list.every((c) => !c.path.endsWith('.cmd')))
    assert.ok(list.some((c) => c.path === 'C:\\Tools\\orca.exe'))
    assert.ok(list.some((c) => c.path === 'C:\\Users\\tester\\AppData\\Local\\Programs\\Orca\\resources\\bin\\orca.exe'))
  })

  test('Windows: a setting that names orca.cmd means the orca.exe beside it', () => {
    const first = (override: string, platform = 'win32') => cliCandidates({ platform, override })[0]
    assert.deepEqual(first('C:\\Programs\\Orca\\resources\\bin\\ORCA.CMD'), { path: 'C:\\Programs\\Orca\\resources\\bin\\ORCA.exe', source: 'setting' })
    assert.equal(first('C:\\Orca\\orca-dev.cmd')?.path, 'C:\\Orca\\orca-dev.exe')
    assert.equal(first('C:/Programs/Orca/resources/bin/orca.cmd')?.path, 'C:/Programs/Orca/resources/bin/orca.exe')
    assert.equal(first('C:\\Tools\\other.cmd')?.path, 'C:\\Tools\\other.cmd')
    assert.equal(first('/opt/bin/orca.cmd', 'linux')?.path, '/opt/bin/orca.cmd')
  })

  test('a setting pasted with quotes round it is read without them', () => {
    const first = (override: string, platform = 'win32') => cliCandidates({ platform, override })[0]?.path
    assert.equal(first(' "C:\\Program Files\\Orca\\resources\\bin\\orca.cmd" '), 'C:\\Program Files\\Orca\\resources\\bin\\orca.exe')
    assert.equal(first("'/opt/my tools/orca'", 'darwin'), '/opt/my tools/orca')
    assert.equal(first('"', 'darwin'), '"', 'a lone quote is not a pair')
  })
})

describe('resolveCli', () => {
  test('takes the first candidate that can run', () => {
    const r = resolveCli(
      { platform: 'darwin', resourcesPath: '/A/Resources', pathEnv: '/usr/bin' },
      (file) => file === '/usr/bin/orca'
    )
    assert.equal(r.path, '/usr/bin/orca')
    assert.equal(r.source, 'PATH')
    assert.equal(r.tried[0], '/A/Resources/bin/orca')
  })

  test('a setting that cannot run is an error, not silently skipped', () => {
    const r = resolveCli({ platform: 'darwin', override: '/nope/orca', resourcesPath: '/A/Resources' }, () => false)
    assert.equal(r.path, null)
    assert.match(r.error ?? '', /settings cannot be run/)
  })

  test('a setting that is no whole path in this system is not even looked for', () => {
    for (const [platform, override] of [['linux', 'C:\\Orca\\orca.exe'], ['darwin', 'orca'], ['win32', 'orca.exe']] as const) {
      const looked: string[] = []
      const r = resolveCli({ platform, override }, (file) => looked.push(file) > 0)
      assert.deepEqual([r.path, r.source, looked], [null, 'setting', []], override)
      assert.match(r.error ?? '', /settings cannot be run/)
    }
  })

  test('Windows: a setting that names a script is refused, since only an .exe runs without a shell', () => {
    for (const script of ['C:\\Tools\\run-orca.cmd', 'C:\\Tools\\ORCA.BAT']) {
      const r = resolveCli({ platform: 'win32', override: script, resourcesPath: 'C:\\Orca\\resources' }, () => true)
      assert.equal(r.path, null)
      assert.match(r.error ?? '', /must be an \.exe on Windows/)
      assert.ok(r.error?.includes(script))
    }
    // orca.cmd itself means the orca.exe beside it, and elsewhere a .cmd is only a name.
    assert.equal(resolveCli({ platform: 'win32', override: 'C:\\Orca\\bin\\orca.cmd' }, () => true).path, 'C:\\Orca\\bin\\orca.exe')
    assert.equal(resolveCli({ platform: 'linux', override: '/opt/orca.cmd' }, () => true).path, '/opt/orca.cmd')
  })

  test('in Bun, where Orca says in the environment where its resources are, its own comes first', () => {
    const first = (ORCA_APP_RESOURCES_PATH: string, resourcesPath?: string) => {
      const { path: file, source } = resolveCli(workerCliEnvironment(null, { resourcesPath, env: { ORCA_APP_RESOURCES_PATH } }), () => true)
      return [path.dirname(file!), source]
    }
    assert.deepEqual(first(path.resolve('/A/resources')), [path.resolve('/A/resources/bin'), 'bundled'])
    // Electron knows it by itself.
    assert.deepEqual(first(path.resolve('/A/resources'), path.resolve('/B/resources')), [path.resolve('/B/resources/bin'), 'bundled'])
    // One that is not a whole path would be wherever Orca was started from.
    assert.notEqual(first('resources')[1], 'bundled')
  })

  test('nothing found says how to fix it', () => {
    const r = resolveCli({ platform: 'linux' }, () => false)
    assert.equal(r.path, null)
    assert.match(r.error ?? '', /set its path/)
  })
})

// Orca's worker environment on Windows has USERPROFILE but no APPDATA, and Orca's CLI stops with
// "APPDATA is not set" without it.
describe('cliProcessEnv', () => {
  const worker = { PATH: 'C:\\Windows', USERPROFILE: 'C:\\Users\\tester', SystemRoot: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1' }

  test('Windows: fills in a missing APPDATA from the user profile and keeps the rest', () => {
    assert.deepEqual(cliProcessEnv(worker, 'win32'), { ...worker, APPDATA: 'C:\\Users\\tester\\AppData\\Roaming' })
    assert.equal('APPDATA' in worker, false) // the worker's own environment is left alone
  })

  test('Windows: an APPDATA that is already set wins, whatever its case', () => {
    const set = { ...worker, AppData: 'D:\\Redirected\\Roaming' }
    assert.equal(cliProcessEnv(set, 'win32'), set)
  })

  test('Windows: reads the profile whatever its case, and adds nothing without one', () => {
    assert.equal(cliProcessEnv({ UserProfile: 'C:\\Users\\tester' }, 'win32').APPDATA, 'C:\\Users\\tester\\AppData\\Roaming')
    const bare = { PATH: 'C:\\Windows' }
    assert.equal(cliProcessEnv(bare, 'win32'), bare)
  })

  test('macOS: untouched, and Linux without a plugin path', () => {
    assert.equal(cliProcessEnv(worker, 'darwin'), worker)
    assert.equal(cliProcessEnv(worker, 'linux'), worker)
  })

  const installed = (dataDir: string, sep: string) => [dataDir, 'plugins', 'example-owner.fleetstats', 'current', 'src', 'worker.ts'].join(sep)

  test('where the plugin is installed says where Orca keeps its data', () => {
    assert.equal(orcaDataDirFromPluginFile(installed('D:\\Redirected\\Roaming\\orca', '\\')), 'D:\\Redirected\\Roaming\\orca')
    assert.equal(orcaDataDirFromPluginFile(installed('/home/tester/.config/orca', '/')), '/home/tester/.config/orca')
    const hashed = '/home/tester/.config/orca/plugins/example-owner.fleetstats/c05a01b9699401457ad7a25e8772ef89/src/worker.ts'
    assert.equal(orcaDataDirFromPluginFile(hashed), '/home/tester/.config/orca')
  })

  test('a plugin run from a dev folder says nothing, even one with orca\\plugins in its path', () => {
    assert.equal(orcaDataDirFromPluginFile('C:\\Code\\fleetstats\\src\\worker.ts'), null)
    assert.equal(orcaDataDirFromPluginFile('C:\\dev\\orca\\plugins\\fleetstats\\src\\worker.ts'), null)
    assert.equal(orcaDataDirFromPluginFile('/work/orca/plugins/example-owner.fleetstats/src/worker.ts'), null)
    assert.equal(orcaDataDirFromPluginFile(null), null)
  })

  test('Windows: APPDATA comes from where the plugin is installed, ahead of the default', () => {
    assert.equal(cliProcessEnv(worker, 'win32', installed('D:\\Redirected\\Roaming\\orca', '\\')).APPDATA, 'D:\\Redirected\\Roaming')
    assert.equal(cliProcessEnv(worker, 'win32', installed('C:\\Users\\tester\\AppData\\Roaming\\Orca', '\\')).APPDATA, 'C:\\Users\\tester\\AppData\\Roaming')
    // A dev copy, or a data folder that is not called orca, leaves the default.
    const fallback = 'C:\\Users\\tester\\AppData\\Roaming'
    assert.equal(cliProcessEnv(worker, 'win32', 'C:\\dev\\orca\\plugins\\fleetstats\\src\\worker.ts').APPDATA, fallback)
    assert.equal(cliProcessEnv(worker, 'win32', installed('D:\\Profiles\\testing', '\\')).APPDATA, fallback)
  })

  test('Linux: XDG_CONFIG_HOME is put back only when Orca\'s data is not in ~/.config', () => {
    const linux = { PATH: '/usr/bin', HOME: '/home/tester', ELECTRON_RUN_AS_NODE: '1' }
    const usual = installed('/home/tester/.config/orca', '/')
    const moved = installed('/home/tester/.cfg/orca', '/')
    assert.equal(cliProcessEnv(linux, 'linux', usual), linux)
    assert.deepEqual(cliProcessEnv(linux, 'linux', moved), { ...linux, XDG_CONFIG_HOME: '/home/tester/.cfg' })
    const set = { ...linux, XDG_CONFIG_HOME: '/elsewhere' }
    assert.equal(cliProcessEnv(set, 'linux', moved), set)
    assert.equal(cliProcessEnv(linux, 'linux', '/work/fleetstats/src/worker.ts'), linux)
    assert.equal(cliProcessEnv(linux, 'linux', installed('/home/tester/.cfg/Orca', '/')), linux, 'a folder not called orca is not Orca\'s default')
    assert.equal(cliProcessEnv(linux, 'darwin', moved), linux)
  })

  test('the runner hands that environment to the CLI on Windows', async () => {
    let seen: NodeJS.ProcessEnv | undefined
    const { run } = createProcessRunner(() => 'C:\\Programs\\Orca\\resources\\bin\\orca.exe', {
      platform: 'win32',
      env: worker,
      spawn: (_file, _args, options) => {
        seen = options.env
        throw new Error('stop here')
      }
    })
    const result = await run(['environment', 'list', '--json'])
    assert.equal(result.spawnError, 'stop here')
    assert.equal(seen?.APPDATA, 'C:\\Users\\tester\\AppData\\Roaming')
    const first = seen
    await run(['host', 'list', '--json'])
    assert.equal(seen, first, 'worked out once, not for every call')
  })
})

describe('createProcessRunner (spawns the Node running these tests)', () => {
  const node = process.execPath
  let child: ChildProcess | undefined
  /** The runner's own clock, for how long a call took. */
  let now = 1_800_000_000_000
  // Node is not one of the programs in src/programs.ts, so it is started without src/start.ts.
  const start: Spawner = (file, args, options) => (child = spawn(file, args, options))
  const runnerOf = (options: Parameters<typeof createProcessRunner>[1] = {}) => createProcessRunner(() => node, { spawn: start, now: () => now, ...options })
  // A call has a limit of time, which only comes for those that are of it: this computer may take longer to start Node.
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }))
  afterEach(() => {
    mock.timers.reset()
    // Only a test that fails leaves it running.
    if (child && child.exitCode === null && child.signalCode === null) killTree(child)
  })

  // Each of these says which process has to end, once it is running, and then stays for longer than
  // any test waits.
  const STAYS = "process.stdout.write('ready ' + process.pid + '\\n'); setTimeout(() => {}, 60000)"
  /** A launcher that starts the real work as its own child and waits for it, as Windows' orca.exe
   *  does. The grandchild inherits the pipes, so they stay open until it ends. */
  const LAUNCHER = [
    "const { spawn } = require('node:child_process')",
    "const c = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' })",
    "process.stdout.write('ready ' + c.pid + '\\n')",
    'c.on("exit", (code) => process.exit(code ?? 1))'
  ].join('\n')
  /** The PID it says, however long this computer takes to start it. */
  const ready = (): Promise<number> =>
    come(new Promise((resolve, reject) => {
      let said = ''
      child!.stdout!.on('data', (chunk) => {
        said += chunk
        const pid = /ready (\d+)\n/.exec(said)?.[1]
        if (pid) resolve(Number(pid))
      })
      child!.once('close', () => reject(new Error(`it ended, and had only said ${JSON.stringify(said)}`)))
    }))

  test('captures stdout, the exit code and how long it took', async () => {
    const { run } = runnerOf()
    const call = run(['-e', 'process.stdout.write(JSON.stringify({ok:true,result:1})); process.exitCode = 3'])
    now += 1_250
    const r = await come(call)
    assert.equal(r.durationMs, 1_250)
    assert.equal(r.code, 3)
    assert.equal(r.stdout, '{"ok":true,"result":1}')
    assert.equal(r.timedOut, false)
    assert.equal(r.spawnError, null)
  })

  test('kills a call that runs past its timeout, and not before', async () => {
    const { run } = runnerOf()
    const call = run(['-e', STAYS], { timeoutMs: 300 })
    const pid = await ready()
    mock.timers.tick(299)
    assert.equal(await answered(call), null)
    mock.timers.tick(1)
    assert.equal((await answered(call))?.timedOut, true)
    assert.ok(await gone(pid))
  })

  test('stops reading at the output cap', async () => {
    const { run } = runnerOf({ maxOutputBytes: 1_000 })
    const r = await come(run(['-e', 'process.stdout.write("x".repeat(200000))']))
    assert.equal(r.truncated, true)
    assert.ok(r.stdout.length <= 1_000)
  })

  test('reports a CLI that does not exist instead of throwing', async () => {
    const { run } = createProcessRunner(() => '/nonexistent/path/to/orca')
    const r = await come(run(['host', 'list', '--json']))
    assert.match(r.spawnError ?? '', /ENOENT/)
    const none = await createProcessRunner(() => null).run(['--version'])
    assert.equal(none.spawnError, 'Orca CLI not found')
  })

  test('a timeout kills the whole tree and settles at once, not when the grandchild lets go', async () => {
    const { run } = runnerOf()
    const call = run(['-e', LAUNCHER], { timeoutMs: 700 })
    const grandchild = await ready()
    now += 710
    mock.timers.tick(700)
    const r = await answered(call)
    assert.equal(r?.timedOut, true)
    assert.deepEqual([r.durationMs, r.stdout], [710, `ready ${grandchild}\n`], 'how long it took, and what it had said')
    assert.ok(await gone(grandchild), 'the grandchild was killed too')
  })

  test('a call settles at its timeout even when a grandchild escaped the process group', async () => {
    // This grandchild starts its own process group, so a group kill misses it, and it keeps the
    // pipes open: only settling at the timeout, without waiting for them, ends the call.
    const escaping = LAUNCHER.replace("{ stdio: 'inherit' }", "{ stdio: 'inherit', detached: true }")
    const { run } = runnerOf()
    const call = run(['-e', escaping], { timeoutMs: 700 })
    const grandchild = await ready()
    mock.timers.tick(700)
    const r = await answered(call)
    signal(grandchild, 'SIGKILL')
    assert.equal(r?.timedOut, true)
  })

  test('stop() kills whole trees and settles their calls', async () => {
    const { run, stop, running } = runnerOf()
    const call = run(['-e', LAUNCHER])
    const grandchild = await ready()
    now += 420
    stop()
    const r = await answered(call)
    assert.ok(r, 'settled right after stop()')
    assert.deepEqual([r.durationMs, r.stdout], [420, `ready ${grandchild}\n`], 'how long it took, and what it had said')
    assert.equal(running(), 0)
    assert.ok(await gone(grandchild), 'the grandchild was killed too')
  })

  test('stop() kills what is still running', async () => {
    const { run, stop, running } = runnerOf()
    const call = run(['-e', STAYS])
    const pid = await ready()
    assert.equal(running(), 1)
    stop()
    assert.equal((await answered(call))?.timedOut, false)
    assert.equal(running(), 0)
    assert.ok(await gone(pid))
  })
})
