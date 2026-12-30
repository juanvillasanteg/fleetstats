// The list of programs (src/programs.ts) against what the code does: every program the worker
// starts, and every one it asks a host over SSH for, is on it, asked what it says there; every one
// on it is still used; the scripts use only what it says; and nothing that is published can make a
// network request.
//
// The readers of all three systems run here for real, down to where a program would start
// (src/start.ts), and nothing is started (started.ts).
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { assert, describe, test } from 'orca/testing'
import ts from 'typescript'
import { createProcessRunner } from '../src/cli.ts'
import { readCoreGroups } from '../src/core-groups.ts'
import { readCpuName } from '../src/cpu-name.ts'
import { readLinuxAbout } from '../src/linux-about.ts'
import { LinuxSystemReader, NVIDIA_VERSION_PATH, PROC_MOUNTINFO_PATH, PROC_OSRELEASE_PATH, WSL_HOST_TEMP_ARGS } from '../src/linux-system.ts'
import { readMacAbout } from '../src/mac-about.ts'
import { MacMemoryReader } from '../src/mac-memory.ts'
import { MacSystemReader } from '../src/mac-system.ts'
import { StayingSmi } from '../src/nvidia-smi.ts'
import { readOrcaVersion } from '../src/orca-version.ts'
import { openOwnPanel } from '../src/open-panel.ts'
import { FleetPoller } from '../src/poller.ts'
import { ProcessSampler, PS_ARGS, PS_PATH } from '../src/processes.ts'
import { OVER_SSH, PROGRAMS, type Program } from '../src/programs.ts'
import { readSettings } from '../src/settings.ts'
import { FIRST_COMMAND, greeting, guestScript, linuxScript, MAC_HELPER_SCRIPT, MAC_SCRIPT, quoted, windowsScript } from '../src/ssh-scripts.ts'
import { WINDOWS_HOST_SCRIPT } from '../src/ssh-windows.ts'
import { sshReader, type RemoteReader } from '../src/ssh.ts'
import { readBefore } from '../src/ssh-hosts.ts'
import { ownWsls } from '../src/wsl.ts'
import { allows, isListed, killTree, spawn, waysOf } from '../src/start.ts'
import { readWindowsAbout } from '../src/win-about.ts'
import { HOST_FLAGS, OWN_MODULES, PowerShellHost, powershellPath } from '../src/win-host.ts'
import { WindowsOwners } from '../src/win-owners.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { diagnosticsFor, envelope, errorResult, FakeTime, flush, localSample, okResult } from './helpers.ts'
import { INTEL_MAC, intelMacHost, LINUX, linuxHost, MAC, macHost, reading, WSL } from './fake-hosts.ts'
import { startedBy, type Start } from './started.ts'

/** What a host over SSH was asked to run, by the readers of its system. */
const askedOverSsh: Start[] = []

/** `host`, which says it is `about`, read once, with what it is and its addresses. */
async function overSsh(about: string, host: ReturnType<typeof macHost>): Promise<void> {
  const { reader } = reading(host.answers, about)
  await reader.read(true)
  await reader.adapters()
  // What it is comes after the reading, one question after another.
  for (let i = 0; i < 20; i += 1) await flush()
  reader.close()
  for (const [file, ...args] of host.asked.map((question) => question.split(' '))) if (file!.startsWith('/')) askedOverSsh.push({ file: file!, args })
}

const nothing = { statfs: () => null, statfsAsync: async () => null }

async function mac(): Promise<void> {
  const processes = new ProcessSampler({ platform: 'darwin', cores: () => 10 })
  processes.setPublishing(true)
  await Promise.all([
    new MacMemoryReader({ platform: 'darwin' }).read(),
    ...['Apple M2', 'Intel(R) Core(TM) i9'].map((cpuModel) => new MacSystemReader({ ...nothing, platform: 'darwin', cpuModel, volumeName: () => null }).refresh()),
    readCoreGroups('darwin', 10),
    readMacAbout({ apple: true }),
    readMacAbout({ apple: false }),
    processes.publishTable(),
    overSsh(MAC, macHost()),
    overSsh(INTEL_MAC, intelMacHost())
  ])
  processes.stop()
}

/** A Linux computer with these `files`, and `wslLib` where WSL keeps its own; with a GPU of NVIDIA that never sleeps and no
 *  battery, and a panel that shows it. */
async function linux(files: Record<string, string>, wslLib: string[] | null = null): Promise<void> {
  const dirs: Record<string, string[] | null> = { '/usr/lib/wsl/lib': wslLib, '/sys/class/power_supply': [], '/proc/driver/nvidia/gpus': ['0000:01:00.0'] }
  const readDir = async (dir: string) => dirs[dir] ?? null
  const readFile = async (file: string) => (file.endsWith('/power/control') ? 'on' : (files[file] ?? null))
  const staying = new StayingSmi()
  // An nvidia-smi is left running only if the first reading was quick: with the clock stopped it is, however slow this computer.
  const reader = new LinuxSystemReader({ ...nothing, platform: 'linux', readFile, readDir, staying, mono: () => 0 })
  await Promise.all([reader.refresh(), readLinuxAbout({ readFile })])
  await reader.refresh({ every: 1_000 })
  staying.stop()
}

async function windows(): Promise<void> {
  const env = { SystemRoot: 'D:\\Windows', ProgramFiles: 'D:\\Program Files' }
  const powershell = new PowerShellHost({ platform: 'win32', env })
  // nvidia-smi is asked once it is known that there is no battery.
  const host = { request: async (command: string) => (command === 'bat' ? { line: 1, flag: 128, pct: 100, secs: -1 } : null) }
  const staying = new StayingSmi()
  const reader = new WindowsSystemReader({ ...nothing, host, platform: 'win32', env, staying })
  await Promise.all([powershell.request('mem', 50), new WindowsOwners({ env, me: null }).lookup(null), reader.refresh(), readWindowsAbout(env)])
  await reader.refresh()
  // And one stays once it has answered, with a panel that shows this computer.
  await reader.refresh({ every: 1_000 })
  staying.stop()
  powershell.stop()
  const wsls = ownWsls({ request: async () => [] }, { recent: async () => null }, env)
  await wsls.running()
  wsls.enter('Ubuntu')
  killTree({ pid: 4242, kill: () => true }, 'win32', { systemRoot: 'D:\\Windows' })
}

/** Everything asked of Orca's command: by the poller, for this computer and a paired one, to show the
 *  panel, and which version it is. */
async function orca(): Promise<void> {
  const cli = createProcessRunner(() => '/opt/orca/orca')
  const time = new FakeTime(1_800_000_000_000)
  const plugins = envelope({ plugins: [{ pluginKey: 'local.fleetstats', status: 'running', isDev: true }] })
  const run = async (args: readonly string[]) => {
    await cli.run(args)
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-a', name: 'Build Box' }] }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now() }))
    return okResult(args[1] === 'list' ? plugins : envelope({}))
  }
  const poller = new FleetPoller({ run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'this-desktop', pluginIds: ['fleetstats'] }, readSettings({}))
  poller.heartbeat()
  for (let i = 0; i < 10; i += 1) {
    await poller.whenIdle()
    time.t += 5_000
    poller.tick()
  }
  await poller.whenIdle()
  poller.stop()
  await openOwnPanel(run, 'fleetstats', null)
  await readOrcaVersion(run)
}

/** With and without what a host may have of its own. */
async function ssh(): Promise<void> {
  for (const port of [undefined, 2222]) for (const key of [undefined, '~/.ssh/key']) await sshReader({ alias: 'build-box', port, key }).read().catch(() => null)
}

const isPowerShell = (file: string): boolean => /\bpowershell\.exe$/i.test(file)

/** What runs every program there is on each system. */
const RUNS: Record<Program['on'], () => Promise<unknown>> = {
  'every computer': () => Promise.all([orca(), ssh()]),
  Windows: windows,
  Linux: () => Promise.all([
    readCpuName('linux', 'unknown'),
    linux({ [NVIDIA_VERSION_PATH]: 'loaded', [PROC_MOUNTINFO_PATH]: '32 22 0:44 / /tank rw - zfs tank rw' }),
    overSsh(LINUX, linuxHost({ up: 1_000 }, { gpu: `=${NVIDIA_VERSION_PATH}\t`, mounts: `${PROC_MOUNTINFO_PATH}:32 22 0:44 / /tank rw - zfs tank rw` }))
  ]),
  WSL: () => Promise.all([
    linux({ [PROC_OSRELEASE_PATH]: '6.6.0-microsoft-standard-WSL2' }, ['nvidia-smi']),
    overSsh(WSL, linuxHost({ up: 1_000 }, { gpu: '=/usr/lib/wsl/lib/nvidia-smi\t', battery: '' }))
  ]),
  Mac: mac
}

for (const [on, run] of Object.entries(RUNS)) {
  test(`the programs of ${on} are the ones on the list, asked what it says there`, async () => {
    const listed = PROGRAMS.filter((program) => program.on === on)
    askedOverSsh.length = 0
    const local = await startedBy(run)
    const refused = local.refused
    const started = [...local.started, ...askedOverSsh]
    if (on !== 'every computer' && on !== 'Windows') assert.ok(askedOverSsh.length > 0, 'a host over SSH was asked for programs')
    const isRun = (one: Pick<Program, 'files' | 'asks'>) => started.some(({ file, args }) => allows(one, file, args))

    const strays = started.filter(({ file, args }) => !listed.some((program) => allows(program, file, args)))
    assert.deepEqual([refused, strays], [[], []], 'add what is missing to src/programs.ts, or put its system or its arguments right there')

    // Every script, and not only one for each program: without that line it may take PowerShell 20 s to start.
    for (const { file, args } of started) if (isPowerShell(file)) assert.ok(args.at(-1)!.startsWith(OWN_MODULES), `starts with OWN_MODULES (src/win-host.ts): ${args.at(-1)!.slice(0, 200)}`)

    const unused = listed.flatMap(({ files, asks }) => [
      ...files.filter((file) => !isRun({ files: [file], asks })),
      ...asks.flatMap(waysOf).filter((ask) => !isRun({ files, asks: [ask] })).map((ask) => `${files[0]} ${ask.join(' ')}`)
    ])
    assert.deepEqual(unused, [], 'take it off src/programs.ts, or make RUNS reach what uses it')

    for (const program of listed) {
      const [first] = waysOf(program.asks[0]!) as [string[]]
      const at = first.findIndex((arg) => arg.startsWith('<the script'))
      assert.equal(program.uses !== undefined, at >= 0, `${program.files[0]}: a script has uses, and nothing else does`)
      if (!program.uses) continue
      const scripts = started.filter(({ file, args }) => allows(program, file, args)).map(({ file, args }) => {
        const { uses, odd } = file.endsWith('osascript') ? inJavaScript(args[at]!) : inPowerShell(args[at]!)
        return [uses, odd]
      })
      // Others can be asked for in the same way, with another script: each has to be on the list.
      const alike = listed.filter(({ files, asks, uses }) => uses && allows({ files, asks }, program.files[0]!, first)).map(({ uses }) => [[...uses!].sort(), []])
      const own = [[...program.uses].sort(), []]
      const isIn = (list: unknown[], one: unknown): boolean => list.some((other) => isDeepStrictEqual(other, one))
      assert.deepEqual(isIn(scripts, own) ? own : scripts[0], own, `what the script of ${program.files[0]} uses`)
      assert.deepEqual(scripts.filter((script) => !isIn(alike, script)), [], `what another script of ${program.files[0]} uses`)
    }
  })
}

if (process.platform === 'win32') {
  // A script goes on without a command that is not found, and only its figure is missing.
  test('PowerShell finds every command of the scripts among its own modules', () => {
    const commands = sorted(PROGRAMS.flatMap(({ files, uses = [] }) => (files.some(isPowerShell) ? uses.filter((word) => /^[A-Z]\w+-[A-Z]\w+$/.test(word)) : [])))
    const found = execFileSync(powershellPath(process.env), ['-NoProfile', '-NonInteractive', '-Command', `${OWN_MODULES}; (Get-Command ${commands.join(',')} -ErrorAction SilentlyContinue).Name -join ' '`], { encoding: 'utf8' })
    // One whose verb is of two words, too.
    assert.ok(commands.includes('ConvertTo-Json'))
    assert.deepEqual(sorted(found.trim().split(' ')), commands)
  })
}

for (const { on, uses, helper } of OVER_SSH) {
  test(`the script for a host with ${on} uses what the list says, and nothing else`, () => {
    const scripts = on === 'Mac' ? [MAC_SCRIPT] : on === 'a WSL of this Windows' ? [guestScript()] : on === 'Linux' ? [linuxScript(false), linuxScript(true)] : [windowsScript([...HOST_FLAGS, WINDOWS_HOST_SCRIPT])]
    const found = scripts.map((script) => inShell(`${FIRST_COMMAND}\n${greeting('m')}\n${script}`))
    assert.deepEqual(sorted(found.flatMap((one) => one.uses)), [...uses].sort())
    // A PowerShell in there too. It is between quotes, where its own are doubled.
    const flags = on === 'Linux' ? WSL_HOST_TEMP_ARGS.slice(0, -1) : HOST_FLAGS
    for (const script of scripts) for (const rest of script.split("powershell.exe '").slice(1)) assert.ok(rest.startsWith(`${flags.map(quoted).join(' ')} ${quoted(OWN_MODULES).slice(0, -1)}`.slice(1)), 'starts with OWN_MODULES (src/win-host.ts)')
    // The script itself, and what it is asked to run: only what src/start.ts lets this side ask for.
    // The Windows of a WSL is asked for none.
    for (const { odd } of found) assert.deepEqual(odd, ['eval "$s"', 'eval "$s"', ...(on === 'the Windows of a WSL' ? [] : ['"$@"', '"$@"'])])
    // The other script of a Mac is in quotes in the first, where that does not look.
    if (on === 'Mac') assert.deepEqual(inJavaScript(MAC_HELPER_SCRIPT), { uses: sorted(helper!), odd: [] })
    if (on === 'the Windows of a WSL') assert.deepEqual(inPowerShell(WINDOWS_HOST_SCRIPT), { uses: sorted(helper!), odd: [] })
  })
}

/** Three hours of the poller, with `paired` hosts and these to be read over SSH: every one of them
 *  opened in a panel with its processes, offline half of the time. What it started of `ssh`. */
async function aliasesTried(paired: Record<string, string>, ssh: Map<string, RemoteReader>): Promise<string[]> {
  const { started } = await startedBy(async () => {
    const time = new FakeTime(1_800_000_000_000)
    let round = 0
    const run = async (args: readonly string[]) => {
      if (args[0] === 'environment') return okResult(envelope({ environments: Object.entries(paired).map(([id, name]) => ({ id, name })) }))
      if (args[0] === 'diagnostics') return round % 2 === 0 ? okResult(diagnosticsFor({ collectedAt: time.now() })) : errorResult('unreachable', 'no answer')
      return okResult(envelope(args[1] === 'list' ? { plugins: [] } : {}))
    }
    const poller = new FleetPoller({ ssh, run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'this-desktop', pluginIds: ['fleetstats'] }, readSettings({}))
    for (const ids = Object.keys(paired); round < 180; round += 1) {
      const id = ids[round % ids.length]!
      poller.heartbeat()
      poller.setView({ id, intervalMs: 1_000 })
      poller.wantProcesses(id)
      poller.tick()
      await poller.whenIdle()
      time.t += 60_000
    }
    poller.stop()
  })
  return sorted(started.filter(({ file }) => nameOf(file) === 'ssh').map(({ args }) => args.at(-2)!))
}

describe('ssh is started only for a host the person has chosen', () => {
  // Names that would do as an alias, and one that is the alias of another host.
  const paired = { 'env-a': 'Build Box', 'env-b': 'build-box', 'env-c': 'chosen-box', 'env-d': 'laptop.example' }

  test('not for one that is only paired, whatever it is called', async () => {
    assert.deepEqual(await aliasesTried(paired, new Map([['env-a', sshReader({ alias: 'chosen-box' })]])), ['chosen-box'])
    // Chosen once, and not paired any more.
    assert.deepEqual(await aliasesTried({ 'env-b': 'build-box' }, new Map([['env-a', sshReader({ alias: 'chosen-box' })]])), [])
  })

  test('for none when nobody has chosen, which is how it is installed', async () => {
    assert.equal(readBefore(path.join(root, 'test', 'no-such-ssh-hosts.json')), null)
    assert.deepEqual(await aliasesTried(paired, new Map()), [])
    assert.ok(read('.gitignore').split('\n').includes('ssh-hosts.json'), 'what is published has no hosts of anybody')
  })

  test('and choosing one does not connect to it: only reading it does', async () => {
    const { started } = await startedBy(async () => void new Map([['env-a', sshReader({ alias: 'chosen-box' })]]))
    assert.deepEqual(started, [])
  })

  test('what was chosen in the panel is the one place they come from', () => {
    const asks = (word: RegExp) => files().filter((file) => word.test(read(file)))
    assert.deepEqual(asks(/(?<!function )\bsshReader\(/), ['src/worker.ts'])
    assert.deepEqual([asks(/\bnew SshReader\(/), asks(/\bnew WslReader\(/)], [['src/ssh.ts', 'src/wsl-reader.ts'], ['src/worker.ts']])
    // Which is what src/ssh-hosts.ts is given: once to test an alias, and once to read a host.
    assert.deepEqual(asks(/\bdeps\.reader\(/), ['src/ssh-hosts.ts'])
    assert.equal(all(read('src/ssh-hosts.ts'), /(deps\.reader\()/g).length, 2)
  })
})

describe('a program that is not on the list', () => {
  test('is another file, another argument, one more or one less', () => {
    assert.equal(isListed(PS_PATH, PS_ARGS), true)
    assert.equal(isListed('/tmp/ps', PS_ARGS), false)
    assert.equal(isListed('ps', PS_ARGS), false)
    assert.equal(isListed(PS_PATH, ['-axww', '-o', 'args=']), false)
    assert.equal(isListed(PS_PATH, [...PS_ARGS, '-E']), false)
    assert.equal(isListed(PS_PATH, PS_ARGS.slice(0, 2)), false)
  })

  test('nor can a value be an option', () => {
    assert.equal(isListed('/usr/sbin/netstat', ['-ibn', '-I', 'en0']), true)
    assert.equal(isListed('/usr/sbin/netstat', ['-ibn', '-I', '-r']), false)
    const zfs = ['list', '-Hp', '-o', 'name,used,available', '-d', '0']
    assert.deepEqual([[], ['tank'], ['tank', 'backup'], ['tank', '-r']].map((pools) => isListed('/sbin/zfs', [...zfs, ...pools])), [false, true, true, false])
  })

  test('and what is only there sometimes is there whole or not at all, and in its place', () => {
    const ask = [...PROGRAMS.find(({ files }) => files[0] === '<PATH>/ssh')!.asks[0]!]
    const [before, after] = [ask.slice(0, -4) as string[], ask.at(-1) as string]
    const key = ['-i', '~/key', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes']
    const ssh = process.platform === 'win32' ? 'C:\\Windows\\System32\\OpenSSH\\ssh.exe' : '/usr/bin/ssh'
    const is = (...own: string[]): boolean => isListed(ssh, [...before, ...own, after])
    for (const own of [['box'], ['-p', '2222', 'box'], [...key, 'me@box'], ['-p', '2222', ...key, 'box']]) assert.equal(is(...own), true, own.join(' '))
    const wrong = [[], ['-p', 'box'], ['-p', '-l', 'box'], ['-l', 'me', 'box'], ['-i', '~/key', 'box'], [...key.slice(0, 4), 'box'], [...key, '-p', '2222', 'box'], ['-p', '22', '-p', '23', 'box'], [...key, ...key, 'box'], ['-o', 'ProxyCommand=x', 'box'], ['-J', 'other', 'box'], ['-F', '/x', 'box'], ['-oProxyCommand=x'], ['box', '-p', '2222']]
    for (const own of wrong) assert.equal(is(...own), false, own.join(' '))
    assert.equal(isListed(ssh, ['box', after]), false, 'nor without the rest')
  })

  test('is not started, and says so once', async () => {
    const { started, refused } = await startedBy(async () => {
      for (let i = 0; i < 2; i += 1) assert.throws(() => spawn('/usr/bin/not-listed', ['--all'], {}), /src\/programs\.ts does not list it/)
    })
    assert.deepEqual(started, [])
    assert.equal(refused.length, 1)
  })
})

// --- what a script uses -----------------------------------------------------------------------

const sorted = (words: Iterable<string>): string[] => [...new Set(words)].sort()
const all = (text: string, pattern: RegExp): string[] => [...text.matchAll(pattern)].map((match) => match[1]!)

/** What PowerShell itself has, which neither starts nor asks anything. */
const PLAIN_TYPES = ['string', 'char', 'int', 'long', 'double', 'void', 'regex', 'uint32', 'Math', 'DateTime', 'Console']

/** The commands, types, WMI classes and methods in a PowerShell script; and what would start a
 *  program some other way: the call operator, a program's file name, a short name for a command. */
function inPowerShell(script: string): { uses: string[]; odd: string[] } {
  return {
    uses: sorted([
      ...all(script, /(?<![\w-])([A-Za-z]{3,}-[A-Za-z]{2,})\b/g),
      // What comes after a comma says where the type is.
      ...all(script, /\[([A-Za-z][\w.]*)[\][,]/g).filter((type) => !PLAIN_TYPES.includes(type)),
      ...all(script, /New-Object ([\w.]+)/g),
      ...all(script, /-(?:ClassName|MethodName) (\S+)/g)
    ]),
    odd: all(script, /(&|`|\.exe\b|\b(?:iex|iwr|irm|icm|saps|sajb|gwmi|curl|wget|cmd|wmiclass|scriptblock)\b)/gi)
  }
}

/** The frameworks and functions in a script for osascript; and what would start a program or drive
 *  another application. */
function inJavaScript(script: string): { uses: string[]; odd: string[] } {
  return {
    uses: sorted([...all(script, /ObjC\.import\('(\w+)'\)/g), ...all(script, /ObjC\.bindFunction\('(\w+)'/g), ...all(script, /\$\.(\w+)/g)]),
    odd: all(script, /(Application|doShellScript|\$\[|\beval\b|\bFunction\b)/g)
  }
}

/** What the shell does by itself, starting nothing. */
const BUILT_IN = ['[', ':', 'break', 'cd', 'continue', 'echo', 'eval', 'exec', 'exit', 'export', 'false', 'kill', 'printf', 'read', 'return', 'set', 'trap', 'true', 'ulimit', 'unset', 'wait']
const RESERVED = ['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', 'esac', '{', '}', '!']

/** The programs in a script for `sh`: what comes where a command does, or after the script's own
 *  `run`, and is not the shell's or one of the script's functions; and what would run something
 *  that is not written there. */
function inShell(script: string): { uses: string[]; odd: string[] } {
  const functions = all(script, /^([a-z]+)\(\) \{/gm)
  // What is quoted is one word, except what a trap or another shell is given to run.
  const text = script
    .replace(/^\s*#.*$/gm, '')
    .replace(/\btrap '([^']*)'[^;\n]*/g, '; $1 ;')
    .replace(/ -c '([^']*)'(?: "\$\w+")*/g, '; $1 ;')
    .replace(/\$\(\(.*?\)\)/g, '0')
    .replace(/'(?:[^']|'\\'')*'/g, "''")
    .replace(/^[a-z]+\(\) \{/gm, '{')
    // It runs what comes after how long it has. Said in any other way it is odd.
    .replace(/\btimeout -s KILL \d+ /g, 'timeout; ')
    .replace(/\bfor \w+(?: in [^;\n]*)?/g, '')
    .replace(/\bcase [^\n]*? in\b/g, ';')
    // The patterns of a \`case\`, which end like a subshell does.
    .replace(/(^|;;?|\n)(\s*)[^\s()";]+(?:\|[^\s()";]+)*\)|(^|\n)\s*''\*?\)/g, '$1$2;')
  const uses: string[] = []
  const odd: string[] = []
  for (const part of text.split(/\n|&&|\|\||\$\(|[;|()]|(?<![<>])&(?!-)/)) {
    const words = part.trim().split(/\s+/).filter((word) => !/^\d?[<>]/.test(word) && word !== '/dev/null')
    while (words.length > 0 && (RESERVED.includes(words[0]!) || /^\w+=/.test(words[0]!) || words[0] === 'exec' || words[0] === 'run')) words.shift()
    const [command = ''] = words
    // What is left of `"$(…)"` once it has been taken apart is a quote.
    if (command === '' || command === '"' || functions.includes(command)) continue
    if (command === 'eval' || (command === 'timeout' && words.length > 1)) odd.push(words.join(' '))
    else if (/["$`]/.test(command)) odd.push(command)
    else if (!BUILT_IN.includes(command)) uses.push(command)
  }
  return { uses: sorted(uses), odd }
}

test('what a script uses is found', () => {
  assert.deepEqual(inPowerShell("$x = Get-Item 'a'; [System.Net.WebClient]::new(); New-Object System.IO.File; if ($a -eq 1) { }"), { uses: ['Get-Item', 'New-Object', 'System.IO.File', 'System.Net.WebClient'], odd: [] })
  assert.deepEqual(inPowerShell('[Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media,ContentType=WindowsRuntime]::new()').uses, ['Windows.Media.SpeechSynthesis.SpeechSynthesizer'])
  assert.deepEqual(inPowerShell('start-process x; Invoke-CimMethod -ClassName Win32_Process -MethodName Create').uses, ['Create', 'Invoke-CimMethod', 'Win32_Process', 'start-process'])
  assert.deepEqual(inPowerShell('& $x; whoami.exe; iwr y').odd, ['&', '.exe', 'iwr'])
  assert.deepEqual(inJavaScript("ObjC.import('Cocoa'); $.NSTask.launch; Application('Finder')"), { uses: ['Cocoa', 'NSTask'], odd: ['Application'] })
  assert.deepEqual(inShell(`x=1; ls -l | sort 2>/dev/null && { rm "$x"; }\nif [ "$x" ]; then curl y & fi\ncase $x in\n  a|b) nc z ;;\n  'c '*) $x ;;\nesac\ntrap 'reboot' EXIT\ny=$(whoami)\ntimeout -s KILL 5 dd\ntimeout 5 wget z`), { uses: ['curl', 'dd', 'ls', 'nc', 'reboot', 'rm', 'sort', 'timeout', 'whoami'], odd: ['$x', 'timeout 5 wget z'] })
})

// --- what the code could do some other way ------------------------------------------------------

/** What Node offers that is used, and nothing with a network or a program in it. */
const MODULES = ['node:crypto', 'node:events', 'node:fs', 'node:fs/promises', 'node:os', 'node:path', 'node:perf_hooks', 'node:readline', 'node:string_decoder', 'node:url']
const NETWORK = ['fetch', 'WebSocket', 'WebSocketStream', 'EventSource', 'XMLHttpRequest', 'sendBeacon', 'WebTransport', 'RTCPeerConnection']
/** Ways to reach a module or run code that the check of the imports would not see. */
const DOORS = ['require', 'createRequire', 'getBuiltinModule', '_linkedBinding', 'dlopen', 'eval', 'Function', 'importScripts', 'Worker', 'SharedWorker']
/** The names of the listed programs. Orca's own command goes by any of the last two. */
const NAMES = [...[...PROGRAMS.flatMap(({ files }) => files), ...OVER_SSH.flatMap(({ uses }) => uses)].map((file) => nameOf(file)), 'orca', 'orca-ide']

function nameOf(file: string): string {
  return path.win32.basename(file).replace(/\.(exe|cmd|bat|com)$/i, '')
}

/** What in a file could start a program or make a request without src/start.ts. */
function problemsIn(name: string, text: string): string[] {
  const source = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true)
  const problems: string[] = []
  const note = (node: ts.Node, what: string) => void problems.push(`${name}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`)
  const module = (node: ts.Node, from: ts.Expression) => {
    const known = ts.isStringLiteralLike(from) && (from.text.startsWith('.') || MODULES.includes(from.text) || (from.text === 'node:child_process' && name === 'src/start.ts'))
    if (!known) note(node, `imports ${from.getText()}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) module(node, node.moduleSpecifier)
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier) module(node, node.moduleSpecifier)
    if (ts.isCallExpression(node)) {
      const [first] = node.arguments
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword && first) module(node, first)
      if (/(^|\.)(spawn|execFile|exec|run)$/.test(node.expression.getText()) && first && ts.isStringLiteralLike(first) && !NAMES.includes(nameOf(first.text))) note(node, `runs ${first.text}`)
    }
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && [...NETWORK, ...DOORS].includes(node.text)) note(node, `uses ${node.text}`)
    if (ts.isStringLiteralLike(node)) {
      if (/(^|\/)s?bin\/[^/\s]+$|^[^\s]+\.(exe|cmd|bat|com|ps1|sh)$/i.test(node.text) && !NAMES.includes(nameOf(node.text))) note(node, `names the program ${node.text}`)
      // Orca's own, among them: what it knows is asked of its command.
      if (/\.(db|sqlite\d?|ldb)$/i.test(node.text)) note(node, `names the database ${node.text}`)
      if (/\b(https?|wss?):\/\//.test(node.text) && !HARMLESS.test(node.text)) note(node, `has the address ${node.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return problems
}

/** Addresses that are only names (of SVG and the like) or part of what an error of Svelte says. */
const HARMLESS = /^https?:\/\/(www\.w3\.org|svelte\.dev\/e)\//

const root = fileURLToPath(new URL('..', import.meta.url))
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8')
/** Every file of the worker, in order: Bun gives them as the disk has them. */
const files = (): string[] => readdirSync(path.join(root, 'src'), { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.ts')).map((file) => `src/${file.replaceAll('\\', '/')}`).sort()

describe('what the worker uses of this repository', () => {
  const published = /^FILES=\((.+)\)$/m.exec(read('.github/pack.sh'))![1]!.split(' ')
  /** What a file uses and is not published with it, but for what the person puts beside it by hand. And any
   *  way to find a file but these two, because what is put together cannot be told here. */
  const unpublished = (file: string, text: string): string[] => [
    ...all(text, /['"`](\.\.\/[^'"`]*)['"`]/g).map((to) => path.posix.join(path.posix.dirname(file), to)).filter((to) => to !== 'ssh-hosts.json' && !published.some((one) => to === one || to.startsWith(`${one}/`))),
    ...all(text.replace(/new URL\('[^']+', import\.meta\.url\)|fileURLToPath\(import\.meta\.url\)/g, ''), /(import\.meta[.\w]*)/g)
  ]

  test('is published', () => assert.deepEqual(files().flatMap((file) => unpublished(file, read(file))), []))

  test('and what is not is found', () => {
    assert.deepEqual(unpublished('src/worker.ts', "import '../src/cli.ts'; new URL('../orca-plugin.json', import.meta.url)"), [])
    assert.deepEqual(unpublished('src/worker.ts', "await import('../tools/wait.ts')"), ['tools/wait.ts'])
    assert.deepEqual(unpublished('src/locales/en.ts', "import '../model.ts'; new URL('../../package.json', import.meta.url)"), ['package.json'])
    assert.deepEqual(unpublished('src/worker.ts', 'path.join(import.meta.dirname, name); new URL(name, import.meta.url)'), ['import.meta.dirname', 'import.meta.url'])
  })
})

describe('nothing else starts a program or makes a network request', () => {
  test('the worker', () => {
    assert.ok(files().includes('src/worker.ts') && files().includes('src/locales/en.ts'))
    assert.deepEqual(files().flatMap((file) => problemsIn(file, read(file))), [])
  })

  test('the panel as it is built, its styles and its page included', () => {
    const page = read('dashboard/dist/index.html')
    const scripts = all(page, /<script\b[^>]*>([\s\S]*?)<\/script>/g)
    assert.equal(scripts.length, 1)
    assert.ok(scripts[0]!.length > 50_000, 'the whole panel')
    // One address, that of the repository, for Orca to open in the browser when the person presses for it
    // (dashboard/src/data/links.ts): the panel has nothing to ask it with.
    assert.deepEqual(problemsIn('panel.js', scripts[0]!).map((problem) => problem.replace(/^panel\.js:\d+ /, '')), [`has the address ${(JSON.parse(read('orca-plugin.json')) as { repository: string }).repository}`])
    assert.equal(all(scripts[0]!, /(\.openExternal\()/g).length, 1)
    // What a page loads without a script: anything it points at that is not inside it.
    assert.deepEqual(all(page.replace(scripts[0]!, ''), /((?:\b(?:src|srcset|href|action|data|poster)=|url\(|@import)\s*["']?(?!["']?(?:data:|#))[^\s"')>]+)/gi), [])
    assert.deepEqual(all(scripts[0]!, /(<(?:script|link|iframe|img|object|embed|form)\b)/gi), [])
  })

  test('each way round it is found', () => {
    const bad: [string, RegExp][] = [
      ["import { spawn } from 'node:child_process'", /imports 'node:child_process'/],
      ["export { request } from 'node:https'", /imports 'node:https'/],
      ["import got from 'got'", /imports 'got'/],
      ["const net = await import('node:net')", /imports 'node:net'/],
      ['const any = await import(name)', /imports name/],
      ["await fetch('/x')", /uses fetch/],
      ["globalThis['WebSocket']", /uses WebSocket/],
      ["process.getBuiltinModule('net')", /uses getBuiltinModule/],
      ["new Function('return 1')", /uses Function/],
      ["this.run('lsusb', [])", /runs lsusb/],
      ["const LSOF = '/usr/sbin/lsof'", /names the program \/usr\/sbin\/lsof/],
      ["path.win32.join(root, 'whoami.exe')", /names the program whoami\.exe/],
      ["image.src = 'https://example.invalid/x.png'", /has the address/],
      ["import { DatabaseSync } from 'node:sqlite'", /imports 'node:sqlite'/],
      ["path.join(data, 'orca.db')", /names the database orca\.db/]
    ]
    for (const [code, says] of bad) assert.match(problemsIn('src/example.ts', code).join(), says, code)
    const good = ["import type { ChildProcess } from 'node:child_process'", "import { readFile } from 'node:fs/promises'", "/^fetch$/.exec(text)", '// fetch https://example.invalid', "this.run(PS_PATH, PS_ARGS)"]
    for (const code of good) assert.deepEqual(problemsIn('src/example.ts', code), [], code)
  })
})
