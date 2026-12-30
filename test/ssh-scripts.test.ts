// The scripts a host over SSH is sent (src/ssh-scripts.ts), run for real by every shell there is
// here: what they answer, what they leave alone, and that they end leaving nothing behind. Linux
// and Macs; Windows has no shell to run them. tools/smoke-ssh.ts does it through `ssh` itself.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after } from 'node:test'
import vm from 'node:vm'
import { assert, describe, test } from 'orca/testing'
import { inPieces, saidOf } from '../src/about.ts'
import { parseIpAddr } from '../src/addresses.ts'
import { decodeBeacon } from '../src/beacon.ts'
import { DEVICE_TREE_MODEL_PATH, OS_RELEASE_PATHS, parseOsRelease, SYS_DMI_PATH, UDEV_DMI_PATH } from '../src/linux-about.ts'
import { BASE_PATHS, BATTERY_FILES, LinuxSystemReader, readTextBounded, WSL_HOST_TEMP_ARGS, WSL_POWERSHELL_PATH } from '../src/linux-system.ts'
import { MAC_MODULES_SCRIPT, MAC_NAME_SCRIPT } from '../src/mac-about.ts'
import { MAC_GPU_SCRIPT, OSASCRIPT_PATH, parseMacBattery, SMC_KEYS, smcKeyList } from '../src/mac-system.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { LinuxProcessSampler } from '../src/linux-processes.ts'
import { realOs, type CpuInfo } from '../src/sampler.ts'
import { sshReader, type RemoteReader } from '../src/ssh.ts'
import { HostFiles, parseDf, parseMacNow, parseOnce, parseProcessLine, parseWho } from '../src/ssh-host.ts'
import { CHECK_SECONDS, FIRST_ARGS, FIRST_COMMAND, greeting, guestScript, LAST_SECONDS, linuxScript, MAC_HELPER_SCRIPT, MAC_SCRIPT, quoted, STAY_SECONDS, windowsScript } from '../src/ssh-scripts.ts'
import { BOOT_ID_PATH, ownWslId, wslIdOf } from '../src/wsl-id.ts'
import { ageIn } from '../src/wsl-reader.ts'
import { within as between } from '../tools/smoke.ts'
import { LINUX_MODULES } from './fake-hosts.ts'
import { come, gpuFiles, inStoppedTime, signal, until } from './helpers.ts'

const MARK = 'm4rk'
const mac = process.platform === 'darwin'
const script = mac ? MAC_SCRIPT : linuxScript(false)
/** What `sh` can be on a host. */
const EVERY_SHELL = ['/bin/sh', '/bin/dash', '/bin/bash', '/bin/zsh', '/bin/ksh', '/bin/busybox', '/usr/bin/mksh']
const here = EVERY_SHELL.filter((file) => process.platform !== 'win32' && existsSync(file))
const missing = EVERY_SHELL.filter((file) => !here.includes(file))
/** Each by the name of `sh`, as a host has it. By its own, bash first runs the person's .bashrc when
 *  what it reads is a connection, and zsh the .zshenv: neither does as `sh`. */
const links = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-sh-'))
after(() => rmSync(links, { recursive: true, force: true }))
const SHELLS = here.map((file) => {
  const sh = path.join(links, path.basename(file), 'sh')
  mkdirSync(path.dirname(sh))
  symlinkSync(file, sh)
  return { file, sh }
})

// In the CI of Linux all of them are installed for this (.github/workflows/ci.yml): there, one that
// is missing is a fault, which nobody would see otherwise.
if (missing.length > 0 && process.platform !== 'win32') {
  test(`not tried, because it is not here: ${missing.join(', ')}`, () => assert.ok(!process.env.GITHUB_ACTIONS || mac, 'the CI has to install it'))
}

/** The processes in what the script answers. */
const rowsOf = (text: string) => text.split('\n').flatMap((line) => parseProcessLine(line) ?? [])

/** A conversation with a script, run by `sh` as `ssh` would have the host's own run it. */
class Talk {
  readonly child: ChildProcess
  said = ''
  over: number | string | null = null
  private asked = 1

  constructor(sh: string, text = script, change = (all: string): string => all, env: NodeJS.ProcessEnv = process.env) {
    const all = change(text.replaceAll('/bin/sh', sh))
    // A group of its own, so that what it leaves running can be told.
    this.child = spawn('/bin/sh', ['-c', FIRST_COMMAND.replace('/bin/sh', sh)], { stdio: ['pipe', 'pipe', 'ignore'], detached: true, env })
    this.child.stdout!.setEncoding('utf8').on('data', (text: string) => (this.said += text))
    this.child.stdin!.on('error', () => undefined)
    this.child.on('exit', (code, signal) => (this.over = code ?? signal))
    this.child.stdin!.write(`${greeting(MARK)}\n${all}\n${MARK}\n`)
  }

  /** What each of `questions` is answered, with its status. */
  async ask(...questions: string[]): Promise<{ text: string; status: number }[]> {
    // What it says before being asked is the first answer.
    const before = this.asked
    this.asked += questions.length
    // Without what helpers say, which can come in the middle of anything.
    const answers = () => this.said.replace(new RegExp(`\u0001${MARK} [^\u0002]*\u0002`, 'g'), '').split(new RegExp(`\\n${MARK} (\\d+)\\n`)).slice(2 * before)
    this.child.stdin!.write(questions.map((question) => `${question}\n`).join(''))
    await until(() => answers().length > 2 * questions.length || this.over !== null)
    const got = answers()
    return questions.map((_, i) => ({ text: got[2 * i] ?? '', status: Number(got[2 * i + 1]) }))
  }

  end(): void {
    signal(-this.child.pid!, 'SIGKILL')
  }
}

/** The processes that these started, themselves too, and are still there. For all of them at once
 *  where it can be: listing processes keeps a slow computer busy. */
function left(...talks: Talk[]): string[] {
  const groups = new RegExp(`^\\s*(${talks.map(({ child }) => child.pid).join('|')})\\s+[^Z]`)
  return execFileSync('ps', ['-axo', 'pgid=,stat=,args='], { encoding: 'utf8' }).split('\n').filter((line) => groups.test(line))
}

/** Something in the place of PowerShell, where WSL has it. It says what it is asked and with how many arguments it was
 *  started, until it is told to end; to be long, it says 200,000 letters before; and to hang, it only waits. Like the real one, it stays when its input is closed then. */
const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-powershell-'))
after(() => rmSync(folder, { recursive: true, force: true }))
const POWERSHELL = path.join(folder, 'powershell.exe')
if (SHELLS.length > 0) writeFileSync(POWERSHELL, '#!/bin/sh\nwhile read -r q; do\ncase $q in end) exit ;; hang) exec sleep 600 ;; long) head -c 200000 /dev/zero | tr "\\0" x ;; esac\nprintf "%s of $#\\r\\n" "$q"\ndone\n', { mode: 0o755 })
/** With it there, in a WSL that starts the programs of Windows. It has `lasts` seconds to end. */
const withPowerShell = (lasts = 0.2) => (all: string): string => all.replaceAll(WSL_POWERSHELL_PATH, POWERSHELL).replaceAll('/proc/sys/fs/binfmt_misc/register', '/nowhere').replace(`-lt ${LAST_SECONDS * 10} `, `-lt ${lasts * 10} `)
/** What counts its time looks at it every `seconds`, and ends it after `times`. */
const paced = (seconds: number, times = STAY_SECONDS / CHECK_SECONDS) => (all: string): string => {
  const limit = `-lt ${STAY_SECONDS / CHECK_SECONDS} `
  assert.ok(all.includes(limit), 'how many times it looks is said in another way')
  return all.replaceAll(`sleep ${CHECK_SECONDS}`, `sleep ${seconds}`).replace(limit, `-lt ${times} `)
}
/** How many times it has been said that it ended; and those that are running. */
const endings = ({ said }: Talk): number => said.split(`\u0001${MARK} ended\u0002`).length - 1
const powershells = (...talks: Talk[]): string[] => left(...talks).filter((line) => /^\s*\d+\s+\S+\s+(?:\/bin\/sh \S*powershell\.exe|sleep 600)/.test(line))

for (const { file, sh } of SHELLS) {
  describe(`the script, in ${file}`, () => {
    if (!mac) test('starts PowerShell in WSL when it is told, which answers when it can, and goes on without it', async () => {
      const talk = new Talk(sh, linuxScript(true), withPowerShell())
      try {
        const words = String(WSL_HOST_TEMP_ARGS.length)
        assert.deepEqual((await talk.ask('nonsense', 'windows on', 'helper temp', 'helper power')).map(({ status }) => status), [1, 0, 0, 0])
        assert.ok(await until(() => ['temp', 'power'].every((what) => talk.said.includes(`\u0001${MARK} ${what} of ${words}\r\u0002`))), talk.said)
        // One that ends by itself says so, and so does one that is ended, also while it hangs.
        await talk.ask('helper end')
        assert.ok(await until(() => endings(talk) === 1), talk.said)
        await talk.ask('windows off', 'windows on', 'helper hang', 'windows off')
        assert.ok(await until(() => endings(talk) === 2), talk.said)
        assert.deepEqual(powershells(talk), [])
        // Told to start twice, there is one.
        await talk.ask('windows on', 'windows on', 'stay', 'stay', 'stay', 'helper again')
        assert.ok(await until(() => talk.said.includes(`\u0001${MARK} again of ${words}\r\u0002`)), talk.said)
        assert.ok(await until(() => powershells(talk).length === 1), powershells(talk).join('\n'))
        const [stay, now] = await talk.ask('stay', 'now')
        assert.deepEqual([stay!.status, now!.status], [0, 0])
      } finally {
        talk.end()
      }
    })

    if (!mac) test('and in the connection that is only for it, what it says comes as it is', async () => {
      const talk = new Talk(sh, windowsScript(['-Command', "it's"]), withPowerShell())
      try {
        talk.child.stdin!.write('windows on\nhelper 1 one\nstay\nhelper long\nhelper end\n')
        assert.ok(await until(() => endings(talk) === 1), talk.said.slice(-200))
        assert.equal(talk.said.slice(talk.said.lastIndexOf(`${MARK} 0\n`) + `${MARK} 0\n`.length), `1 one of 2\r\n${'x'.repeat(200_000)}long of 2\r\n\u0001${MARK} ended\u0002`)
      } finally {
        talk.end()
      }
    })

    if (!mac) test('and says when it cannot be started', async () => {
      const formats = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-formats-'))
      const put = (name: string, text: string): void => writeFileSync(path.join(formats, name), text)
      const windows = (state: string, interpreter: string): string => `${state}\ninterpreter ${interpreter}\nflags: P\noffset 0\nmagic 4d5a\n`
      put('register', '')
      put('status', 'enabled\n')
      put('python3', 'enabled\ninterpreter /usr/bin/python3\nflags: \noffset 0\nmagic 6f0d0d0a\n')
      const there = (all: string): string => all.replaceAll('/proc/sys/fs/binfmt_misc', formats)
      // Windows' disk is somewhere else; and the kernel does not know what to do with a program of Windows.
      const talks = [new Talk(sh, windowsScript([]), (all) => all.replaceAll('/mnt/c/', '/nowhere/')), new Talk(sh, linuxScript(true), (all) => there(all.replaceAll(WSL_POWERSHELL_PATH, POWERSHELL)))]
      try {
        const [far, talk] = talks as [Talk, Talk]
        // That of the Windows answers nothing else.
        far.child.stdin!.write('windows on\n')
        await talk.ask('windows on')
        for (const one of talks) {
          assert.ok(await until(() => one.said.includes(`\u0001${MARK} none\u0002`)), one.said)
          assert.deepEqual([endings(one), powershells(one)], [0, []])
        }
        const started = (): number => talk.said.split('temp of').length - 1
        const refusals = (): number => talk.said.split(`\u0001${MARK} none\u0002`).length - 1
        // They are turned off: those of Windows, or all there are.
        put('WSLInterop', windows('disabled', '/init'))
        await talk.ask('windows on')
        put('WSLInterop', windows('enabled', '/init'))
        put('status', 'disabled\n')
        await talk.ask('windows on')
        assert.deepEqual([refusals(), started()], [3, 0])
        put('status', 'enabled\n')
        // Whatever starts them: WSL has not always called it the same, nor has what registers it.
        for (const [i, [name, interpreter]] of [['WSLInterop', '/init'], ['WSLInterop', '/tools/init'], ['WSLInterop-late', '/init']].entries()) {
          for (const file of ['WSLInterop', 'WSLInterop-late']) rmSync(path.join(formats, file), { force: true })
          put(name!, windows('enabled', interpreter!))
          await talk.ask('windows on', 'helper temp')
          assert.ok(await until(() => started() === i + 1), `${name} ${interpreter}: ${talk.said}`)
          await talk.ask('windows off')
        }
        assert.equal(refusals(), 3)
      } finally {
        for (const one of talks) one.end()
        rmSync(formats, { recursive: true })
      }
    })

    if (!mac) test('in a WSL of this Windows it says who else is in it, and since when that is on', async () => {
      const files = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-sessions-'))
      const session = (id: number, comm: string): void => {
        writeFileSync(path.join(files, `${id}_interop`), '')
        called(id, comm)
      }
      const called = (id: number, comm: string): void => {
        mkdirSync(path.join(files, String(id)), { recursive: true })
        writeFileSync(path.join(files, String(id), 'comm'), `${comm}\n`)
      }
      const talk = new Talk(sh, guestScript(), (all) => {
        for (const one of ['/run/WSL/', '"/proc/$p/comm"', '"/proc/${p%?}/comm"']) assert.ok(all.includes(one), one)
        return all.replaceAll('/run/WSL/', `${files}/`).replaceAll('"/proc/$p/comm"', `"${files}/$p/comm"`).replaceAll('"/proc/${p%?}/comm"', `"${files}/\${p%?}/comm"`)
      })
      const others = async (): Promise<string | null> => {
        const [answer] = await talk.ask('others')
        return answer!.status === 0 ? answer!.text.trim() : null
      }
      try {
        // With no file of this session it cannot be told; there may be some of others, and that of the WSL itself.
        assert.equal(await others(), null)
        session(1, 'systemd')
        session(900_001, 'Relay(900002)')
        assert.equal(await others(), null)
        rmSync(path.join(files, '900001_interop'))
        session(process.pid, `Relay(${talk.child.pid})`)
        assert.equal(await others(), '0')
        session(900_001, 'Relay(900002)')
        called(900_002, 'zsh')
        // One whose program has just ended, or that is not known to be of a FleetStats, is of somebody.
        session(900_003, 'Relay(900004)')
        assert.equal(await others(), '2')
        called(900_004, 'fleetstats')
        assert.equal(await others(), '1')
        called(900_002, 'fleetstats')
        assert.equal(await others(), '0')
        // As this one is called, for the others.
        assert.equal(readFileSync(`/proc/${talk.child.pid}/comm`, 'utf8'), 'fleetstats\n')

        const [born, once] = await talk.ask('born', 'once')
        const age = ageIn(born!)!
        assert.ok(age > 0 && age <= os.uptime() * 1_000 + 1_000, `${age}`)
        assert.equal(wslIdOf(readFileSync(BOOT_ID_PATH, 'utf8'), parseOnce(once!.text).space), ownWslId())
        // Nothing of it can start a program of Windows.
        assert.deepEqual((await talk.ask('windows on', 'helper temp')).map(({ status }) => status !== 0), [true, true])
        assert.ok(!guestScript().includes('powershell'))
      } finally {
        talk.end()
        rmSync(files, { recursive: true })
      }
    })

    if (!mac) test('says what an ARM processor is called, however its lscpu lays it out', async () => {
      const lscpu = "printf 'Vendor ID: ARM\\n  BIOS Model name: Not this one\\n  Model name:   Oryon\\n'"
      const talk = new Talk(sh, script, (all) => all.replace("'^model name' /proc/cpuinfo", "'^model name' /dev/null").replace('|| lscpu |', () => `|| ${lscpu} |`))
      try {
        assert.equal(parseOnce((await talk.ask('once'))[0]!.text).model, 'Oryon')
      } finally {
        talk.end()
      }
    })

    test('says what the host is and answers in order', async () => {
      const talk = new Talk(sh)
      try {
        const questions = mac ? ['/usr/bin/vm_stat', 'volume', 'df /', 'nonsense', 'stay', 'ping'] : ['now', 'processes', 'once', 'users', 'route', 'mounts', 'disk', 'gpu', 'temp', 'battery', 'df /', 'nonsense', 'stay', 'ping']
        const answers = Object.fromEntries((await talk.ask(...questions)).map((answer, i) => [questions[i]!, answer]))
        assert.match(talk.said, new RegExp(`\\n${MARK} hello ${os.type()} \\S+ ${os.release().replaceAll('.', '\\.')} \\S+\\n`))
        assert.ok(parseDf(answers['df /']!.text)!.blocks > 0)
        assert.deepEqual([answers.nonsense, answers.stay, answers.ping], [{ text: '', status: 1 }, { text: '', status: 0 }, { text: '', status: 0 }])
        if (mac) {
          assert.match(answers['/usr/bin/vm_stat']!.text, /page size of \d+ bytes/)
          return
        }
        const now = new HostFiles(answers.now!.text)
        assert.match(now.file('/proc/stat')!, /^cpu0 \d+ /m)
        assert.ok(!/^(intr|softirq)/m.test(now.file('/proc/stat')!))
        assert.match(now.file('/proc/meminfo')!, /^MemTotal: /m)
        assert.match(now.file('/proc/uptime')!, /^\d+\.\d+ /)
        assert.match(now.file('/proc/net/dev')!, /^ *lo:/m)
        const own = answers.processes!.text.split('\n').find((line) => line.startsWith(`${process.pid} (`))
        assert.match(own!, new RegExp(`^\\d+ \\(.+\\) [A-Z] ${process.ppid} \\d+ \\d+ \\d+ \\d+ \\d+ \\d+ \\d+ \\d+$`))
        assert.match(answers.users!.text, /^root::0:$/m)
        assert.ok(new HostFiles(answers.mounts!.text).file('/proc/self/mountinfo'))
        const [who, owners] = await talk.ask(`who ${process.pid} 999999999`, `owners ${process.pid} 999999999`)
        // Never the folder a program is in.
        assert.deepEqual([...parseWho(who!.text)], [[process.pid, { uid: os.userInfo().uid, exe: path.basename(process.execPath) }]])
        assert.deepEqual([...parseWho(owners!.text)], [[process.pid, { uid: os.userInfo().uid, exe: null }]])
      } finally {
        talk.end()
      }
    })

    if (!mac) test('says what the host is and its addresses, with no serial number', async () => {
      const files = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-about-'))
      const put = (name: string, text: string): void => writeFileSync(path.join(files, name), text)
      // As they are there: the name of an ARM board ends in a NUL, and what only root may read is beside the rest.
      for (const [name, text] of Object.entries({ sys_vendor: 'Example Inc.\n', product_name: 'Laptop 13\n', product_serial: 'SECRET1\n', product_uuid: 'SECRET2\n', model: 'Example Pi 5 Rev 1.0\0' })) put(name, text)
      put('udev', ['E:MEMORY_DEVICE_0_SERIAL_NUMBER=SECRET3', 'E:MEMORY_DEVICE_0_ASSET_TAG=SECRET4', ...LINUX_MODULES.split('\n'), 'E:ID_SERIAL=SECRET5', ''].join('\n'))
      // Nor is it asked what the network of this computer does, which changes under a test.
      put('ip', ['up0', 'docker0', 'tun0'].map((name, i) => `${i + 2}: ${name}    inet 192.0.2.${i + 7}/24 scope global ${name}\\       valid_lft forever\n`).join(''))
      for (const [name, state] of Object.entries({ up0: 'up', docker0: 'down', tun0: 'unknown' })) {
        mkdirSync(path.join(files, 'net', name), { recursive: true })
        put(`net/${name}/operstate`, `${state}\n`)
      }
      const from = { [SYS_DMI_PATH]: files, [UDEV_DMI_PATH]: path.join(files, 'udev'), [DEVICE_TREE_MODEL_PATH]: path.join(files, 'model'), '/sys/class/net': path.join(files, 'net'), 'ip -o -4 addr': `cat ${path.join(files, 'ip')}` }
      const talk = new Talk(sh, script, (all) => Object.entries(from).reduce((text, [what, other]) => (assert.ok(text.includes(what), what), text.replaceAll(what, other)), all))
      try {
        const [about, modules, addresses] = await talk.ask('about', 'modules', 'addresses')
        const said = new HostFiles(about!.text)
        assert.equal(parseOsRelease(said.file(OS_RELEASE_PATHS[0]) ?? said.file(OS_RELEASE_PATHS[1])), parseOsRelease(readFileSync(OS_RELEASE_PATHS[0], 'utf8')))
        assert.deepEqual(['sys_vendor', 'product_name', 'model', 'board_name'].map((name) => saidOf(said.file(path.join(files, name)), 64)), ['Example Inc.', 'Laptop 13', 'Example Pi 5 Rev 1.0', null])
        assert.equal(modules!.text.trimEnd(), LINUX_MODULES)
        assert.ok(!/SECRET/.test(talk.said))
        assert.deepEqual(parseIpAddr(addresses!.text), [{ name: 'up0', addresses: ['192.0.2.7'] }, { name: 'tun0', addresses: ['192.0.2.9'] }])
      } finally {
        talk.end()
        rmSync(files, { recursive: true })
      }
    })

    if (!mac) test('what makes the list of processes is not in it', async () => {
      // What it starts is in its group, the third field, which comes here in place of when it started.
      const talk = new Talk(sh, script, (all) => all.replace('f[20], f[21]', 'f[3], f[21]'))
      try {
        const [listed] = await talk.ask('processes')
        const ran = rowsOf(listed!.text).filter(({ startTicks }) => startTicks === talk.child.pid)
        assert.ok(ran.some(({ pid }) => pid === talk.child.pid), 'the script is')
        assert.deepEqual(ran.filter(({ pid }) => pid !== talk.child.pid), [], 'and neither is what counts its time')
      } finally {
        talk.end()
      }
    })
  })
}

/** A reader of this computer, as `sh` would have it answer, with `change` made to its script. What it runs is real, and
 *  the reader has limits of time for it: it has to be read `inStoppedTime`, for a slow computer not to pass them. But for
 *  the Windows of a WSL, whose PowerShell is looked for where there is none: nothing here is of it. */
function readBy(sh = '/bin/sh', change = (all: string): string => all): Pick<RemoteReader, 'read' | 'close'> {
  const reader = sshReader({ alias: 'here' }, null, { start: (args) => {
    const child = spawn('/bin/sh', ['-c', args.at(-1)!.replace('/bin/sh', sh)], { stdio: ['pipe', 'pipe', 'pipe'] })
    const write = child.stdin.write.bind(child.stdin)
    child.stdin.write = ((text: string) => write(change(text).replaceAll('/mnt/c/', '/nowhere/'))) as typeof child.stdin.write
    // As when an `ssh` ends: what is on the host has no more to read.
    child.kill = () => !!child.stdin.end()
    return child
  } })
  return { read: (processes) => come(reader.read(processes)), close: () => reader.close() }
}

if (SHELLS.length > 0) {
  test('this computer, as if it were a host', () => inStoppedTime(async () => {
    const reader = readBy()
    try {
      let lines: { line: string }[] = []
      // How busy it has been is known once its counters have moved.
      assert.ok(await until(async () => decodeBeacon((lines = await reader.read(true)).at(-1)!.line)!.cpu !== null))
      const beacon = decodeBeacon(lines.at(-1)!.line)!
      assert.deepEqual([beacon.platform, beacon.arch, beacon.release, beacon.cores, beacon.perCore?.length], [process.platform, os.arch(), os.release(), os.cpus().length, os.cpus().length])
      assert.ok(beacon.cpu! >= 0)
      assert.equal(decodeProcessLine(lines[0]!.line, null, true)?.rows.find(({ pid }) => pid === process.pid)?.user, os.userInfo().username)
    } finally {
      reader.close()
    }
  }))

  test('nothing of the environment it is started in gets to what it runs', async () => {
    // What `ssh` sends of the computer that reads, what the person has set there, and a function in
    // the place of a program, as bash passes them on.
    const env = { ...process.env, LANG: 'es_ES.UTF-8', LC_ALL: 'es_ES.UTF-8', LC_TIME: 'es_ES.UTF-8', LC_NUMERIC: 'es_ES.UTF-8', GREP_OPTIONS: '-c', TZ: 'Asia/Tokyo', 'BASH_FUNC_grep%%': '() { echo no; }' }
    await Promise.all(SHELLS.map(async ({ file, sh }) => {
      const talk = new Talk(sh, script, (all) => all, env)
      try {
        const [got] = await talk.ask('/usr/bin/env')
        const set = Object.fromEntries(got!.text.trim().split('\n').map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
        // What shells set by themselves.
        for (const own of ['PWD', 'OLDPWD', 'SHLVL', '_', 'A__z', 'KSH_VERSION', 'LOGNAME']) delete set[own]
        const PATH = '/usr/bin:/bin:/usr/sbin:/sbin:/run/current-system/sw/bin'
        assert.deepEqual(set, mac ? { N: MARK, LC_CTYPE: 'UTF-8', TZ: 'UTC', PATH } : { LC_ALL: 'C', PATH }, file)
      } finally {
        talk.end()
      }
    }))
  })

  test('it ends with the connection, or by itself, and leaves nothing', async () => {
    // The ones that a PowerShell is beside: here, something else that hangs.
    const lent = mac ? [] : [linuxScript(true), windowsScript([])]
    const scripts = mac ? [script] : [script, guestScript(), ...lent]
    const each = (seconds: number, times?: number, some = scripts) => SHELLS.flatMap(({ sh }) => some.map((text) => new Talk(sh, text, (all) => paced(seconds, times)(withPowerShell()(all)))))
    // Told to stay twice at once, what counted the time before can miss that it is over. It looks
    // for itself soon after. These have too long left to end by themselves.
    const cut = each(1, 1_000)
    const alone = each(0.1)
    // Something that never answers when the time comes.
    const busy = each(0.1)
    // The script is ended with no chance to do anything itself.
    const dead = each(0.1, 1_000, lent)
    const talks = [...cut, ...alone, ...busy, ...dead]
    try {
      for (const { child } of talks) child.stdin!.write('windows on\nhelper hang\n')
      for (const { child } of busy) child.stdin!.write('/bin/sleep 600\n')
      for (const { child } of cut) child.stdin!.write('stay\nstay\n')
      if (mac) await Promise.all([...cut, ...alone].map((talk) => talk.ask('top 1', 'stay')))
      else assert.ok(await until(() => powershells(...cut).length >= lent.length * SHELLS.length), 'PowerShell hangs in those that have one')
      /** The shell of each that has started a PowerShell, once that hangs: it does not end by itself. */
      let found: number[] = []
      const starters = (): number[] => execFileSync('ps', ['-axo', 'pgid=,ppid=,args='], { encoding: 'utf8' }).split('\n').map((line) => line.trim().split(/\s+/)).flatMap(([group, parent, ...args]) => (args.join(' ') === 'sleep 600' && dead.some(({ child }) => child.pid === Number(group)) ? Number(parent) : []))
      assert.ok(dead.length === 0 || (await until(() => (found = starters()).length === dead.length)))
      for (const pid of found) signal(pid, 'SIGKILL')
      const running = left(...cut)
      for (const { child } of cut) {
        assert.ok(running.filter((line) => Number.parseInt(line) === child.pid).length > 1, 'what counts the time is there')
        child.stdin!.end()
      }
      let still: string[] = []
      assert.ok(await until(() => talks.every(({ over }) => over !== null) && (still = left(...talks)).length === 0, 50), still.join('\n') || 'not all have ended')
    } finally {
      for (const talk of talks) talk.end()
    }
  })

  /** Each script that starts a PowerShell, in every shell and for every way there is to end it, with one that does `body`.
   *  `said`: what that one writes in its file, after which process started it. `isOn`: whether the script is done with
   *  starting it, and what counts its time knows of it. `jams`: nobody reads what the script says. */
  function toEnd(body: string, { jams = false, change = (all: string): string => all, lasts = LAST_SECONDS } = {}) {
    const ways: Record<string, (talk: Talk, shell: number) => unknown> = {
      'its connection ends': ({ child }) => child.stdin!.end(),
      'told to': ({ child }) => child.stdin!.write('windows off\n'),
      'the script is told to end': (_, shell) => signal(shell, 'SIGTERM'),
      'the script is killed': (_, shell) => signal(shell, 'SIGKILL')
    }
    return SHELLS.flatMap(({ file, sh }) => [linuxScript(true), windowsScript([])].flatMap((text, i) => Object.entries(ways).map(([way, tell]) => {
      const program = path.join(mkdtempSync(path.join(folder, 'end-')), 'powershell.exe')
      writeFileSync(program, `#!/bin/sh\necho "$PPID" >"$0.said"\n${body}\n`, { mode: 0o755 })
      // Only what counts the time sees that the script has been killed. It looks each whole second: with a `sleep` that does
      // not know of less, all its times would be over at once, and it would end the script before it has started anything.
      const pace = way === 'the script is killed' ? paced(1, 1_000) : (all: string) => all
      // The one for its Windows answers nothing, so each writes in a file that it has done what it was asked.
      const done = '    answered\n  done\n'
      assert.ok(text.includes(done), 'how it goes on to the next question is said in another way')
      const talk = new Talk(sh, text.replace(done, () => `    answered\n    echo >>"${program}.done"\n  done\n`), (all) => change(pace(withPowerShell(lasts)(all)).replaceAll(POWERSHELL, program)))
      // Nor once it has ended, when Node would read the rest by itself.
      if (jams) Object.assign(talk.child.stdout!.pause(), { resume: () => undefined })
      const said = (): string[] => (existsSync(`${program}.said`) ? readFileSync(`${program}.said`, 'utf8').trim().split('\n') : [])
      return { what: `${file}, ${i === 0 ? 'the WSL' : 'its Windows'}, ${way}${jams ? ', and nobody reads' : ''}`, talk, said, isOn: () => existsSync(`${program}.done`) && Boolean(said()[0]), jams, isOff: way === 'told to', tell: () => tell(talk, Number(said()[0])) }
    })))
  }
  type ToEnd = ReturnType<typeof toEnd>

  /** Starts them all. PowerShell runs a little before what counts the time knows of it: a script that is killed just then
   *  leaves it to end by itself. */
  async function started(tried: ToEnd): Promise<void> {
    for (const { talk, jams } of tried) talk.child.stdin!.write(`windows on\n${jams ? 'helper long\n' : ''}`)
    const unstarted = (): string[] => tried.filter(({ isOn }) => !isOn()).map(({ what }) => what)
    assert.ok(await until(() => unstarted().length === 0), unstarted().join('\n'))
  }

  /** Those whose PowerShell was killed before it could end. */
  async function killed(tried: ToEnd): Promise<string[]> {
    const silent = (): string[] => tried.filter(({ said }) => said().at(-1) !== 'itself').map(({ what }) => what)
    await until(() => silent().length === 0 || powershells(...tried.map(({ talk }) => talk)).length === 0, 100)
    return silent()
  }

  // Killing it is what leaves a core of its Windows busy (AGENTS.md).
  if (!mac) test('PowerShell is told to end and has time to, whatever ends it, also when nobody reads what it says', async () => {
    // It is slow to end, has more to say than fits on the way, and writes how much it has said.
    const slow = 'while read -r q; do\nn=0\nwhile [ $n -lt 50 ]; do yes "$(printf %0100d 0)" | head -n 200; n=$((n + 1)); echo $n >>"$0.said"; done\ndone\nsleep 0.5\necho itself >>"$0.said"'
    const tried = [false, true].flatMap((jams) => toEnd(slow, { jams }))
    try {
      await started(tried)
      // Nothing more fits once none says more than it had.
      let before = ''
      const far = (): string => tried.filter(({ jams }) => jams).map(({ said }) => said().length).join()
      assert.ok(await until(() => before === (before = far()) && !/\b1\b/.test(before), 300))
      for (const { tell } of tried) tell()
      assert.deepEqual(await killed(tried), [])
      const ended = tried.filter(({ isOff }) => !isOff).map(({ talk }) => talk)
      let still: string[] = []
      // In mksh `printf` is a program, and one that is stuck stays until the connection goes.
      assert.ok(await until(() => (still = left(...ended).filter((line) => !/\sprintf /.test(line))).length === 0, 100), still.join('\n'))
    } finally {
      for (const { talk } of tried) talk.end()
    }
  })

  // `timeout` is not the same in every BusyBox, nor does every `sleep` know of less than a second.
  if (!mac) test('and so it does whatever the programs of the host can do', async () => {
    const change = (all: string): string => `timeout() { return 127; }\nsleep() { case $1 in *.*) return 1 ;; esac; command sleep "$1"; }\n${all}`
    const tried = toEnd('while read -r q; do :; done\nsleep 0.5\necho itself >>"$0.said"', { change })
    try {
      await started(tried)
      for (const { tell } of tried) tell()
      assert.deepEqual(await killed(tried), [])
    } finally {
      for (const { talk } of tried) talk.end()
    }
  })

  // As in NixOS, where they are in none of the usual places.
  if (!mac) test('what it starts finds its programs where the script does', async () => {
    const place = mkdtempSync(path.join(folder, 'programs-'))
    // Not a link: where all of them are one program, as in Ubuntu 26.04 and BusyBox, it goes by the name that it is called by.
    writeFileSync(path.join(place, 'its-cat'), '#!/bin/sh\nexec /bin/cat "$@"\n', { mode: 0o755 })
    const tried = toEnd('its-cat /dev/null && echo itself >>"$0.said"', { change: (all) => all.replaceAll('/run/current-system/sw/bin', place) })
    try {
      await started(tried)
      assert.deepEqual(await killed(tried), [])
    } finally {
      for (const { talk } of tried) talk.end()
    }
  })

  // By then their numbers can be anybody's.
  if (!mac) test('once PowerShell has ended by itself, no signal goes to it nor to who handed on what it said', async () => {
    const tried = SHELLS.map(({ file, sh }, i) => {
      const log = path.join(folder, `signals-${i}`)
      writeFileSync(log, '')
      const talk = new Talk(sh, linuxScript(true), (all) => withPowerShell()(all).replace('unset IFS\n', () => `unset IFS\nkill() { echo "$ps $ear: $*" >>${log}; command kill "$@"; }\n`))
      return { file, talk, signals: () => readFileSync(log, 'utf8').split('\n').slice(0, -1) }
    })
    try {
      await Promise.all(tried.map(async ({ file, talk, signals }) => {
        await talk.ask('windows on', 'helper end')
        assert.ok(await until(() => endings(talk) === 1), talk.said)
        const [numbers, before] = [signals().map((line) => /^(\d+) (\d+):/.exec(line)).find(Boolean)!.slice(1), signals().length]
        // Some shells only know that one of theirs has ended once they have waited for another.
        for (let i = 0; i < 50 && !signals().slice(before).some((line) => line.startsWith(' :')); i += 1) await talk.ask('df /')
        const forgotten = signals().length
        talk.child.stdin!.end()
        assert.ok(await until(() => talk.over !== null))
        assert.deepEqual(signals().slice(forgotten).filter((line) => numbers.some((number) => line.endsWith(` ${number}`))), [], file)
      }))
    } finally {
      for (const { talk } of tried) talk.end()
    }
  })

  if (!mac) test('one that goes on is killed once its time is over, also after closing what it says', async () => {
    const tried = ['', 'exec >/dev/null\n'].flatMap((closes) => toEnd(`${closes}while :; do sleep 0.1; done`, { lasts: 1 }))
    const talks = tried.map(({ talk }) => talk)
    try {
      await started(tried)
      for (const { tell } of tried) tell()
      let still: string[] = []
      assert.ok(await until(() => (still = powershells(...talks)).length === 0, 100), `${still.length} of ${tried.length} go on`)
    } finally {
      for (const talk of talks) talk.end()
    }
  })

  /** What each of `talks` has running, itself too. */
  function running(talks: Talk[]): string[][] {
    const lines = left(...talks)
    return talks.map(({ child }) => lines.filter((line) => Number.parseInt(line) === child.pid))
  }

  // A signal comes only now and then between two commands that go together. Here it always does: the script sends it to itself.
  test('told to end just as it starts something, or again once it is ending, it leaves nothing', async () => {
    const hangs = path.join(folder, 'hangs.exe')
    writeFileSync(hangs, '#!/bin/sh\nexec sleep 600\n', { mode: 0o755 })
    const text = withPowerShell()(mac ? script : linuxScript(true)).replaceAll(POWERSHELL, hangs)
    // Before it knows which process each thing that it has started is.
    const starts = [...text.matchAll(/&\s+(\w+=\$!)/g)].map((found) => [found[1]!])
    assert.deepEqual(starts.flat().sort(), mac ? ['job=$!', 'top=$!'] : ['ear=$!', 'end=$!', 'job=$!', 'ps=$!'])
    const told = (places: string[]) => places.reduce((all, place) => (assert.ok(all.includes(place), place), all.replace(place, () => `kill "$me"; ${place}`)), text)
    const tried = SHELLS.flatMap(({ file, sh }) => [...starts, ['wait "$job"', 'kill -9 "$job"']].map((places) => ({ what: `${file}, before ${places.join(' and ')}`, talk: new Talk(sh, told(places), (all) => all.replaceAll(`sleep ${CHECK_SECONDS}`, 'sleep 1')) })))
    const talks = tried.map(({ talk }) => talk)
    try {
      for (const { child } of talks) child.stdin!.write(`${mac ? 'top 1' : 'windows on\nwindows off'}\n/bin/sleep 600\n`)
      const unended = (): string[] => running(talks).flatMap((own, i) => (talks[i]!.over === null || own.length > 0 ? [tried[i]!.what, ...own] : []))
      assert.ok(await until(() => talks.every(({ over }) => over !== null) && unended().length === 0, 50), unended().join('\n'))
    } finally {
      for (const talk of talks) talk.end()
    }
  })

  // One of before that went on would end the script when its own time came, however often it is told to stay.
  test('told to stay many times at once, only one counts the time', async () => {
    const every = (): Talk[] => SHELLS.map(({ sh }) => new Talk(sh, script, paced(1, 1_000)))
    const [once, often] = [every(), every()]
    try {
      await Promise.all([...once.map((talk) => talk.ask('ping')), ...often.map((talk) => talk.ask(...Array<string>(50).fill('stay')))])
      // As many processes as one that was told nothing: itself, and what counts the time with its `sleep`.
      let more: string[] = []
      const extra = (): string[] => {
        const own = running([...once, ...often])
        return here.flatMap((file, i) => (own[i]!.length > 2 && own[i]!.length === own[here.length + i]!.length ? [] : [file, ...own[here.length + i]!]))
      }
      assert.ok(await until(() => (more = extra()).length === 0, 50), more.join('\n'))
    } finally {
      for (const talk of [...once, ...often]) talk.end()
    }
  })

  // Until then the last thing that was started is of the script, or a program that ended long ago, whose number can be
  // anybody's by now. Here it stays there until it is told.
  test('what counts the time, told to end before its first sleep, ends nobody else', async () => {
    const first = '      i=0\n'
    const over = "exit' TERM"
    const talks = SHELLS.map(({ sh }, i) => {
      const file = path.join(folder, `told-${i}`)
      writeFileSync(file, '')
      const talk = new Talk(sh, script, (all) => {
        for (const place of [first, over]) assert.ok(all.includes(place), place)
        return all.replace('unset IFS\n', () => `unset IFS\nkill() { echo "kill $*" >>${file}; command kill "$@"; }\n`).replace(first, 'while :; do sleep 0.1; done\n').replace(over, () => `echo "ended $!" >>${file}; ${over}`)
      })
      return { talk, lines: () => readFileSync(file, 'utf8').split('\n') }
    })
    try {
      // The one that starts once `df` has ended is told by the last question.
      await Promise.all(talks.map(({ talk }) => talk.ask('df /', 'stay', 'stay')))
      assert.ok(await until(() => talks.every(({ lines }) => lines().some((line) => /^ended [1-9]|^kill -9/.test(line)))))
      assert.deepEqual(talks.flatMap(({ lines }, i) => lines().filter((line) => line.startsWith('kill -9')).map((line) => `${here[i]}: ${line}`)), [])
    } finally {
      for (const { talk } of talks) talk.end()
    }
  })

  test('told to stay on a host where no process can be started any more, it ends, and leaves nothing', async () => {
    // What is to start the second one ends with nothing said, as it does there.
    const starts = 'ulimit -c 0\n'
    assert.ok(script.includes(starts))
    const talks = SHELLS.map(({ sh }) => new Talk(sh, script, (all) => all.replace(starts, () => `${starts}[ -z "$old" ] || exit\n`)))
    try {
      for (const { child } of talks) child.stdin!.write('stay\n')
      const still = (): string[] => running(talks).flatMap((own, i) => (own.length > 0 ? [here[i]!, ...own] : []))
      assert.ok(await until(() => talks.every(({ over }) => over !== null) && still().length === 0, 50), still().join('\n'))
    } finally {
      for (const talk of talks) talk.end()
    }
  })

  test('it finds its programs by itself, whatever the shell looks through', () => {
    // As in NixOS, whose shell has no place of its own to look in.
    const said = execFileSync('/bin/sh', ['-c', 'PATH=/nowhere; read -r s; eval "$s"'], { input: `${greeting(MARK)}\n`, encoding: 'utf8' })
    assert.ok(said.includes(`\n${MARK} hello ${os.type()} `), said)
  })

  // A name with a new line and the mark in it would pass for the end of an answer. Of the arguments of
  // a program, everybody on the host can see all.
  test('the mark is not where anyone else of the host can see it', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-mark-'))
    const helper = path.join(root, 'osascript')
    writeFileSync(helper, '#!/bin/sh\nwhile read -r q; do printf "\\001%s said %s\\002" "$N" "$q"; done\n', { mode: 0o755 })
    const talks = [new Talk(SHELLS[0]!.sh), ...(mac ? [] : [new Talk(SHELLS[0]!.sh, MAC_SCRIPT, (all) => all.replaceAll('/usr/bin/osascript', helper))])]
    try {
      for (const talk of talks) {
        await talk.ask('helper one', 'df /')
        const seen = left(talk)
        assert.ok(seen.length > 1, seen.join('\n'))
        assert.deepEqual(seen.filter((line) => line.includes(MARK)), [])
      }
      if (!mac) assert.ok(await until(() => talks[1]!.said.includes(`\u0001${MARK} said one\u0002`)))
    } finally {
      for (const talk of talks) talk.end()
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('a script cut on its way is not run', async () => {
    const child = spawn('/bin/sh', ['-c', FIRST_COMMAND], { stdio: ['pipe', 'pipe', 'ignore'] })
    let said = ''
    child.stdout.on('data', (text) => (said += String(text)))
    child.stdin.end(`${greeting(MARK)}\necho it ran\n`)
    await new Promise((resolve) => child.on('close', resolve))
    assert.match(said, /hello/)
    assert.ok(!said.includes('it ran'))
  })

  // `wsl.exe` may be ending too, and WSL would wait for good for what it did not say.
  if (!mac) test('a session in a WSL stays a moment once nothing more can come, wherever it is cut', async () => {
    const says = 'sleep() { [ "$1" = 1 ] || exec /bin/sleep "$1"; echo stays; }'
    const all = `${says}; ${greeting(MARK)}\n${guestScript()}\n${MARK}\n`
    await Promise.all(SHELLS.flatMap(({ file, sh }) => [all, `${all}ping\n`, all.slice(0, -MARK.length - 2)].map(async (sent) => {
      const [env, ...args] = FIRST_ARGS.map((arg) => arg.replace('/bin/sh', sh))
      const child = spawn(env!, args, { stdio: ['pipe', 'pipe', 'ignore'] })
      let said = ''
      child.stdout.on('data', (text) => (said += String(text)))
      child.stdin.end(sent)
      await new Promise((resolve) => child.on('close', resolve))
      assert.equal(said.split('\n').filter((line) => line === 'stays').length, 1, `${file}: ${said}`)
      assert.ok(said.endsWith('stays\n'), `${file}: ${said}`)
    })))
  })

  // The one thing here that could do harm: with nothing to end, nothing is ended.
  test('what is ended is only what the script started', () => {
    for (const text of [linuxScript(true), guestScript(), windowsScript([]), MAC_SCRIPT]) {
      const kills = [...text.matchAll(/\bkill\b(.*?)(?:;|'| \|\||$)/gm)].map((found) => found[1]!.trim())
      assert.ok(kills.length > 5)
      for (const what of kills) assert.match(what, /^(-9 |-0 )?"\$(dog|old|job|top|!|me|ps|ear)"$/)
      assert.ok(text.includes('\ns= me= job= dog= top= told= busy=1\n'))
      assert.equal(text.includes('\nps= ear= end=\n'), text.includes('powershell.exe'))
    }
  })
}

if (SHELLS.length > 0 && !mac) {
  /** A folder with the files of an invented host; `within`, that has a script look there; and what is
   *  shown of its GPU when it is read by that script for the first time. */
  function invented() {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-host-'))
    const put = (file: string, text: string, mode = 0o644): void => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), `${text}\n`, { mode })
    }
    const within = (text: string): string => text.replaceAll(/\/(?:sys|proc\/driver|usr\/lib\/wsl)\/|\/usr\/bin\/(?=nvidia-smi)/g, (there) => root + there)
    // It says what is in the folder as if it were where it is on a host.
    const change = (text: string): string => within(text).replace(`"$f" "$v"`, `"\${f#${root}}" "$v"`).replace(`'=%s\\t\\n' "$f"`, `'=%s\\t\\n' "\${f#${root}}"`)
    const shown = async (): Promise<unknown[]> => {
      const reader = readBy(SHELLS[0]!.sh, change)
      try {
        const { gpu, temp, power } = decodeBeacon((await reader.read(false)).at(-1)!.line)!.system!
        return [gpu?.percent, gpu?.name, gpu?.vram && gpu.vram.total / 2 ** 30, temp?.gpuC, power?.gpuW]
      } finally {
        reader.close()
      }
    }
    return { root, put, within, shown, end: () => rmSync(root, { recursive: true, force: true }) }
  }

  // The script for real, with an invented `nvidia-smi` too, and what is understood of it here.
  test('a host with two GPUs: whichever works, every figure is of the one with the most memory of its own', () => inStoppedTime(async () => {
    const { put, shown, end } = invented()
    const { amd, nvidia } = gpuFiles(put)
    try {
      amd(0, 2, 100, 82)
      amd(1, 16, 0, 36)
      assert.deepEqual(await shown(), [0, undefined, undefined, 36, undefined], "AMD's two: the smaller works")
      amd(0, 2, 1, 44)
      amd(1, 16, 88, 69)
      put('/sys/class/drm/card0/device/device', '0x73df')
      assert.deepEqual(await shown(), [88, undefined, undefined, 69, undefined], "AMD's two: the bigger works")
      nvidia('01')
      const says = (line: string): void => put('/usr/bin/nvidia-smi', `#!/bin/sh\necho '${line}, 1024, 24576, NVIDIA GeForce RTX 4090, 00000000:01:00.0'`, 0o755)
      says('0, 38, 7.5')
      assert.deepEqual(await shown(), [0, 'NVIDIA GeForce RTX 4090', 24, 38, 7.5], 'and a bigger one of NVIDIA, that does nothing')
      says('97, 71, 288')
      assert.deepEqual(await shown(), [97, 'NVIDIA GeForce RTX 4090', 24, 71, 288], 'or that works')
    } finally {
      end()
    }
  }))

  test('WSL on battery: nvidia-smi is not started, and on mains it is', () => inStoppedTime(async () => {
    const { root, put, shown, end } = invented()
    const started = path.join(root, 'started')
    const supply = '/sys/class/power_supply'
    put('/usr/lib/wsl/lib/nvidia-smi', `#!/bin/sh\necho >${quoted(started)}\necho '17, 41, 12.5, 512, 8192, NVIDIA GeForce RTX 4060 Laptop GPU, 00000000:01:00.0'`, 0o755)
    put(`${supply}/AC1/type`, 'Mains')
    put(`${supply}/BAT1/type`, 'Battery')
    try {
      put(`${supply}/AC1/online`, '0')
      put(`${supply}/BAT1/status`, 'Discharging')
      assert.deepEqual([await shown(), existsSync(started)], [[undefined, undefined, undefined, undefined, undefined], false])
      put(`${supply}/AC1/online`, '1')
      put(`${supply}/BAT1/status`, 'Charging')
      assert.deepEqual([await shown(), existsSync(started)], [[17, 'NVIDIA GeForce RTX 4060 Laptop GPU', 8, 41, 12.5], true])
    } finally {
      end()
    }
  }))

  test('what is asleep, or is not the computer\'s own, is not asked', async () => {
    const { root, put, within, end } = invented()
    for (const [card, status] of [['card0', 'active'], ['card1', 'suspended'], ['card2', 'unsupported']] as const) {
      put(`/sys/class/drm/${card}/device/power/runtime_status`, status)
      put(`/sys/class/drm/${card}/device/gpu_busy_percent`, '7')
      put(`/sys/class/drm/${card}/device/mem_info_vram_total`, '1024')
    }
    put('/sys/class/drm/card0/device/hwmon/hwmon2/name', 'amdgpu')
    put('/sys/class/drm/card0-DP-1/status', 'connected')
    put('/proc/driver/nvidia/version', 'NVRM')
    put('/proc/driver/nvidia/gpus/0000:01:00.0/information', 'x')
    put('/sys/bus/pci/devices/0000:01:00.0/power/runtime_status', 'suspended')
    const chips = { hwmon0: 'coretemp', hwmon1: 'nvme', hwmon2: 'amdgpu', hwmon3: 'amdgpu', hwmon4: 'cpu_thermal', hwmon5: 'gpu_thermal', hwmon6: 'drivetemp' }
    for (const [hwmon, name] of Object.entries(chips)) {
      put(`/sys/class/hwmon/${hwmon}/name`, name)
      put(`/sys/class/hwmon/${hwmon}/temp1_input`, '50000')
      put(`/sys/class/hwmon/${hwmon}/temp1_label`, 'Package id 0')
    }
    for (const hwmon of ['hwmon3', 'hwmon5']) put(`/sys/class/hwmon/${hwmon}/device/power/runtime_status`, 'suspended')
    for (const file of BASE_PATHS) put(file, '2400')
    put('/sys/class/thermal/thermal_zone0/type', 'x86_pkg_temp')
    put('/sys/class/thermal/thermal_zone0/temp', '51000')
    put('/sys/class/thermal/thermal_zone1/type', 'iwlwifi_1')
    put('/sys/class/thermal/thermal_zone1/temp', '40000')
    put('/sys/class/power_supply/AC/type', 'Mains')
    put('/sys/class/power_supply/AC/online', '1')
    put('/sys/class/power_supply/BAT0/type', 'Battery')
    for (const file of BATTERY_FILES) put(`/sys/class/power_supply/BAT0/${file}`, '80')
    put('/sys/class/power_supply/mouse/type', 'Battery')
    put('/sys/class/power_supply/mouse/scope', 'Device')
    put('/sys/class/power_supply/mouse/capacity', '30')
    put('/usr/lib/wsl/lib/nvidia-smi', 'x')
    const talk = new Talk(SHELLS[0]!.sh, script, within)
    try {
      const [gpu, temp, battery, base] = (await talk.ask('gpu', 'temp', 'battery', 'base')).map(({ text }) => new HostFiles(text.replaceAll(root, '')))
      const drm = '/sys/class/drm'
      assert.deepEqual(gpu!.dir(drm)!.sort(), ['card0', 'card1', 'card2'])
      assert.deepEqual(['card0', 'card1', 'card2'].map((card) => gpu!.file(`${drm}/${card}/device/gpu_busy_percent`)), ['7\n', null, '7\n'])
      assert.equal(gpu!.file(`${drm}/card1/device/mem_info_vram_total`), '1024\n', 'which does not wake it')
      assert.deepEqual(gpu!.dir(`${drm}/card0/device/hwmon`), ['hwmon2'])
      assert.equal(gpu!.file('/sys/bus/pci/devices/0000:01:00.0/power/runtime_status'), 'suspended\n')
      assert.deepEqual(gpu!.dir('/proc/driver/nvidia/gpus'), ['0000:01:00.0'])
      const read = Object.keys(chips).filter((hwmon) => temp!.file(`/sys/class/hwmon/${hwmon}/temp1_input`) !== null)
      assert.deepEqual(read, ['hwmon0', 'hwmon2', 'hwmon4'])
      assert.equal(temp!.file('/sys/class/hwmon/hwmon0/temp1_label'), 'Package id 0\n')
      assert.deepEqual([temp!.file('/sys/class/thermal/thermal_zone0/temp'), temp!.file('/sys/class/thermal/thermal_zone1/temp')], ['51000\n', null])
      const supply = '/sys/class/power_supply'
      assert.deepEqual([battery!.file(`${supply}/AC/online`), battery!.file(`${supply}/BAT0/capacity`), battery!.file(`${supply}/mouse/capacity`)], ['1\n', '80\n', null])

      // What the reader of this computer looks at, there has to be in what a host says. Nothing
      // else would tell that it looks at a file the script knows nothing of.
      const answers = [gpu!, temp!, battery!, base!]
      const missed: string[] = []
      await new LinuxSystemReader({
        platform: 'linux',
        readFile: async (file) => {
          if (!/^\/(sys|proc\/driver)\//.test(file)) return null
          const text = await readTextBounded(path.join(root, file))
          if (text !== null && !answers.some((answer) => answer.file(file) !== null)) missed.push(file)
          return text
        },
        readDir: async (dir) => (dir === '/sys/block' || !existsSync(path.join(root, dir)) ? null : readdirSync(path.join(root, dir))),
        exec: async () => ({ error: null, stdout: '' }),
        hostTemp: async () => null,
        statfs: () => null
      }).refresh()
      assert.deepEqual(missed, [])
    } finally {
      talk.end()
      end()
    }
  })

  /** A program of anyone's, under a name of theirs, that waits until it is ended. It is a shell: the
   *  `sleep` of some systems is one program with others, which looks at its name and does nothing
   *  under another. */
  async function named(names: string[]): Promise<{ children: ChildProcess[]; end: () => void }> {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-names-'))
    const children = names.map((name) => {
      const file = path.join(root, name)
      mkdirSync(path.dirname(file), { recursive: true })
      copyFileSync('/bin/sh', file)
      return spawn(file, ['-c', 'echo; read -r x'], { argv0: 'sh', stdio: ['pipe', 'pipe', 'ignore'] })
    })
    const end = (): void => {
      for (const child of children) child.kill('SIGKILL')
      rmSync(root, { recursive: true, force: true })
    }
    // Until each has said something: Bun may say that one has started when it is still a copy of Bun, by its name too.
    await come(Promise.all(children.map((child) => new Promise((resolve, reject) => {
      child.stdout!.once('data', resolve)
      child.on('error', reject).on('exit', () => reject(new Error(`${child.spawnfile} has ended`)))
    })))).catch((error) => {
      end()
      throw error
    })
    return { children, end }
  }

  // Not every `ls` can write a name in one line whatever it has: where it cannot, it goes another way.
  const ways: [what: string, change: (all: string) => string][] = [['with what there is', (all) => all], ['with an ls like the one of BusyBox', (all) => all.replace('ls -db /', 'false')]]
  for (const [what, change] of ways) test(`nobody hides a process, or passes it for another, with its name or its folder, ${what}`, () => inStoppedTime(async () => {
    const victim = await named(['victim'])
    const pid = victim.children[0]!.pid!
    const tricks = await named([
      'mi\nner',
      'a\n999999 (sshd',
      ') S 1 1 1\n(',
      // A line that says that the victim is somebody else's and is called otherwise.
      `x\nlrwxrwxrwx 1 0 0 0 Dec 23 19:30 ${pid}/exe -> /forged/in here`,
      `y\ndr-xr-xr-x 9 0 0 0 Dec 23 19:30 ${pid}\n/${pid} 0/z`,
      ' -> /usr/sbin/sshd',
      // What ends a line for some and not for others.
      'c\rr',
      'l\u2028s',
      // And what has to come as it is.
      'Música 音楽',
      'back\\n\\303 *',
      '\n'
    ]).catch((error) => {
      victim.end()
      throw error
    })
    try {
      // Only these: the others take time, more so where the computer is busy.
      const children = [...victim.children, ...tricks.children]
      const only = (all: string): string => change(all).replace(/\[0-9\]\*\/(statm?)/g, (_, file: string) => children.map((child) => `${child.pid}/${file}`).join(' '))
      const own = (await come(new LinuxProcessSampler({ readDir: async () => children.map((child) => String(child.pid)) }).localTable()))!.rows
      const lists = await Promise.all(SHELLS.map(async ({ file, sh }) => {
        const reader = readBy(sh, only)
        return { file, rows: decodeProcessLine((await reader.read(true).finally(() => reader.close()))[0]!.line, null, true)!.rows }
      }))
      // One that has ended by itself is not missing from a list.
      for (const child of children) assert.deepEqual([child.exitCode, child.signalCode], [null, null], child.spawnfile)
      const mine = os.userInfo().username
      for (const { file, rows } of lists) {
        const shown = (of: number) => rows.filter((row) => row.pid === of).map(({ name, user }) => [name, user])
        assert.equal(rows.length, children.length, file)
        assert.deepEqual(shown(pid), [['victim', mine]], file)
        const [last] = tricks.children.slice(-1)
        assert.deepEqual(tricks.children.slice(0, -1).map((child) => shown(child.pid!)), ['mi ner', 'a 999999 (sshd', ') S 1 1 1 (', 'in here', 'z', 'sshd', 'c r', 'l s', 'Música 音楽', 'back\\n\\303 *'].map((name) => [[name, mine]]))
        assert.deepEqual(rows.filter(({ mem }) => mem === null), [], `${file}: the memory of all of them`)
        // The one with nothing to show in its name is there too.
        assert.deepEqual(shown(last!.pid!).map(([, user]) => user), [mine])
        assert.deepEqual(rows.filter((row) => row.pid === 999_999 || row.name.includes('/')), [])
        // And as the reader of this computer has them.
        for (const { pid } of tricks.children) assert.equal(shown(pid!)[0]![0], own.find((row) => row.pid === pid)!.name)
      }
    } finally {
      tricks.end()
      victim.end()
    }
  }))

  type Invented = { pid: number; parent?: string; name?: string; space?: number; statm?: string | null; folder?: string }
  /** What the script lists of these processes, with `change` made to it. */
  async function listedOf(processes: Invented[], change = (all: string): string => all): Promise<ReturnType<typeof rowsOf>> {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-proc-'))
    for (const { pid, parent = '1', name = 'example', space = 1_000, statm = '40 30 10', folder = String(pid) } of processes) {
      mkdirSync(path.join(root, folder))
      writeFileSync(path.join(root, folder, 'stat'), `${pid} (${name}) S ${parent} 0 0 0 0 0 0 0 0 0 5 6 0 0 20 0 1 0 700 ${space} 30 0 0 0\n`)
      if (statm) writeFileSync(path.join(root, folder, 'statm'), `${statm} 1 0 9 0\n`)
    }
    const talk = new Talk(SHELLS[0]!.sh, script, (all) => change(all).replace('cd /proc', `cd ${root}`))
    try {
      const [got] = await talk.ask('processes')
      return rowsOf(got!.text).sort((a, b) => a.pid - b.pid)
    } finally {
      talk.end()
      rmSync(root, { recursive: true, force: true })
    }
  }

  test('a host with so many processes that the names of their files do not fit in one command is listed', async () => {
    // A command takes 2 MB, which some 50,000 processes fill. Made to take 128 KB, the least there can be,
    // and with names as long as these, a few are enough.
    const many = Array.from({ length: 450 }, (_, i) => ({ pid: i + 1, folder: `1${String(i + 1).padStart(199, '0')}` }))
    const listed = await listedOf(many, (all) => all.replace('cd /proc', 'ulimit -s 512; cd /proc'))
    assert.deepEqual([listed.length, new Set(listed.map(({ pages }) => pages?.own))], [many.length, new Set([20])])
  })

  test('the threads of the kernel are not listed, nor what the script is running itself', async () => {
    // Its address space is what only a program has.
    const listed = await listedOf([
      { pid: 1, parent: '0', name: 'init' }, { pid: 2, parent: '0', name: 'kthreadd', space: 0 }, { pid: 15, parent: '2', name: 'kworker/0:1', space: 0 },
      { pid: 77, statm: '40 30 35' }, { pid: 78, parent: '2', name: 'of two', statm: null }, { pid: 90, parent: '$me', name: 'grep' }
    ], (all) => all.replace("awk -v me=\"$me\"", "awk -v me='$me'"))
    assert.deepEqual(listed.map(({ pid, pages }) => [pid, pages?.own]), [[1, 20], [77, 0], [78, undefined]], 'with their memory, but for one that has just started')
  })
}

/** What there is in the frames of `said`. */
const framesOf = (said: string): string[] => [...said.matchAll(new RegExp(`\u0001${MARK} ([^\u0002]*)\u0002`, 'g'))].map((found) => found[1]!)

/** What the Mac's helper writes when it is asked `questions`, with a kernel made up here: its memory is a
 *  buffer, and a pointer a place in it. `cores` are the ticks each has worked, as the kernel has them,
 *  `battery` what the I/O registry has of one, and `once` what is said once, instead of what this one has. */
function helperSays({ cores = [], loads = [0, 0, 0], battery = {}, once = {} }: { cores?: { user: number; system: number; idle: number; nice: number }[]; loads?: number[]; battery?: Record<string, unknown>; once?: Record<string, () => string> }, mark: string, ...questions: string[]): string {
  const PLACE = 4_096
  const kernel = Buffer.concat(cores.map(({ user, system, idle, nice }) => Buffer.from(Uint32Array.of(user, system, idle, nice).buffer)))
  const data = (b: Buffer) => ({ mutableBytes: b, bytes: b, length: b.length, base64EncodedStringWithOptions: () => b.toString('base64'), subdataWithRange: (end: number) => data(b.subarray(0, end)) })
  let said = ''
  let limit = 0
  const OVER = new Error('the helper has ended')
  const $ = Object.assign((text: string) => ({ text, dataUsingEncoding: () => data(Buffer.from(text)) }), {
    NSMutableData: { dataWithLength: (size: number) => data(Buffer.alloc(size)) },
    NSProcessInfo: { processInfo: { environment: { objectForKey: () => mark } } },
    NSMakeRange: (_from: number, length: number) => length,
    NSString: { alloc: { initWithDataEncoding: ({ bytes }: { bytes: Buffer }) => bytes.toString('latin1') } },
    IOServiceMatching: (name: string) => name,
    IOServiceGetMatchingService: (_port: number, name: string) => (name === 'AppleSmartBattery' ? 7 : 0),
    IORegistryEntryCreateCFProperty: (_service: number, { text }: { text: string }) => battery[text] ?? null,
    IOObjectRelease: () => 0,
    mach_host_self: () => 1, mach_task_self: () => 1, vm_deallocate: () => 0,
    alarm: (seconds: number) => void (limit = seconds),
    host_processor_info: (_host: number, _what: number, _count: Buffer, where: Buffer, size: Buffer) => {
      assert.equal(limit, STAY_SECONDS, 'it has a limit while it answers')
      where.writeBigUInt64LE(BigInt(PLACE))
      size.writeUInt32LE(kernel.length / 4)
      return 0
    },
    memcpy: (to: Buffer, from: number, size: number) => void kernel.copy(to, 0, from - PLACE, from - PLACE + size),
    getloadavg: (to: Buffer) => loads.forEach((load, i) => to.writeDoubleLE(load, i * 8)),
    read: (_file: number, to: Buffer) => (assert.equal(limit, 0, 'and none while it waits'), to).write(questions.splice(0).map((question) => `${question}\n`).join('')),
    write: (_file: number, bytes: Buffer, size: number) => void (said += bytes.toString('latin1', 0, size)),
    exit: () => { throw OVER }
  })
  try {
    vm.runInNewContext(`${MAC_HELPER_SCRIPT}\nObject.assign(once, given)\nrun()`, { $, given: once, ObjC: { import: () => {}, bindFunction: () => {}, unwrap: (value: unknown) => value } })
  } catch (error) {
    if (error !== OVER) throw error
  }
  return said
}

test("what the Mac's helper says of its cores is what the kernel does, and fits in a frame with the most that a Mac has", () => {
  // Since it started, seven months ago.
  const cores = Array.from({ length: 32 }, (_, i) => ({ user: 300_000_000 + i, system: 100_000_000 + 7 * i, idle: 1_400_000_000 - i, nice: 5_000_000 + i }))
  const mark = 'f'.repeat(18)
  const before = Date.now()
  const frame = helperSays({ cores, loads: [31.256, 24.5, 18] }, mark, 'now')
  assert.ok(frame.startsWith(`\u0001${mark} now `) && frame.endsWith('\u0002') && frame.length <= 512, `${frame.length} characters`)
  const now = parseMacNow(frame.slice(mark.length + 2, -1))!
  assert.ok(now.at >= before && now.at <= Date.now())
  assert.deepEqual(now.load, [31.26, 24.5, 18])
  assert.equal(now.system, cores.reduce((sum, { system }) => sum + system, 0) * 10, 'in ms, of them all')
  assert.deepEqual(now.cores, cores.map(({ user, system, idle, nice }) => ({ busy: (user + system + nice) * 10, idle: idle * 10 })))
})

test("what the Mac's helper says of its battery is what the script of a Mac without SSH does, and nothing that is beside it", () => {
  const battery = { Amperage: -1_250, Voltage: 11_200, AppleRawMaxCapacity: 4_100, DesignCapacity: 5_000, CycleCount: 193, Serial: 'EXAMPLE', IsCharging: false }
  const [, said] = new RegExp(`^\u0001${MARK} battery ([^\u0002]*)\u0002$`).exec(helperSays({ battery }, MARK, 'battery'))!
  assert.deepEqual(Object.keys(JSON.parse(said!)), ['Amperage', 'Voltage', 'AppleRawMaxCapacity', 'DesignCapacity', 'CycleCount'])
  assert.deepEqual(parseMacBattery(said), { watts: -14, wear: { capacity: { now: 4_100, new: 5_000, unit: 'mAh' }, cycles: [193] } })
})

/** More of them than what is said once takes. */
const PIECES = Array.from({ length: 9 }, (_, i) => i)

test("what the Mac's helper says once comes whole, in frames, however long it is; and not at all when it could not be read", async () => {
  const ask = (modules: () => string) => {
    const said = helperSays({ once: { modules } }, MARK, ...PIECES.map((i) => `modules ${i}`))
    assert.ok(said.split('\u0002').every((frame) => frame.length < 512))
    return inPieces('modules', async (question) => framesOf(said)[Number(question.split(' ')[1])]!)
  }
  for (const text of ['{"reg":"ÑÜ 9"}', 'x'.repeat(300), 'x'.repeat(301), 'long '.repeat(400), '']) assert.equal(await ask(() => text), text)
  assert.equal(await ask(() => { throw new Error('not there') }), null)
  // Two of them asked at the same time.
  const both = framesOf(helperSays({ once: { modules: () => 'x'.repeat(400), gpus: () => 'y'.repeat(400) } }, MARK, 'modules 0', 'gpus 0', 'modules 1'))
  assert.deepEqual([both.length, await inPieces('modules', async (question) => both[Number(question.split(' ')[1]) * 2]!)], [3, 'x'.repeat(400)])
  // The second one could not be read: half a name is none.
  assert.equal(await inPieces('name', async (question) => (question === 'name 0' ? 'name 2 RXhhbXBs' : question)), null)
})

test('the temperatures and the watts of any Mac fit in a frame, with every sensor there is and the longest figures', () => {
  for (const [kind, keys] of Object.entries(SMC_KEYS)) {
    const said = JSON.stringify(Object.fromEntries(smcKeyList(keys).map((key) => [key, 124.5])))
    assert.ok(`\u0001${'f'.repeat(18)} temps ${said}\u0002`.length <= 512, `${kind}: ${said.length} characters`)
  }
})

if (mac) {
  /** What the real one says to these questions, and how it ends once there are no more. */
  const helperOfThisMac = async (...questions: string[]): Promise<{ frames: string[]; code: unknown }> => {
    const helper = spawn(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', MAC_HELPER_SCRIPT], { stdio: ['pipe', 'pipe', 'inherit'], env: { N: MARK } })
    let said = ''
    helper.stdout.setEncoding('latin1').on('data', (text: string) => (said += text))
    helper.stdin.end(questions.map((question) => `${question}\n`).join(''))
    const code = await come(new Promise((resolve) => helper.on('close', resolve))).finally(() => helper.kill())
    return { frames: framesOf(said), code }
  }

  test('the Mac\'s helper says once what each of those scripts does by itself, or nothing where that fails', async () => {
    for (const [which, script] of Object.entries({ name: MAC_NAME_SCRIPT, modules: MAC_MODULES_SCRIPT, gpus: MAC_GPU_SCRIPT })) {
      const { frames } = await helperOfThisMac(...PIECES.map((i) => `${which} ${i}`))
      const { status, stdout } = spawnSync(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', script], { encoding: 'utf8' })
      const alone = status === 0 ? stdout.replace(/\n$/, '') : null
      assert.equal(await inPieces(which, async (question) => frames[Number(question.split(' ')[1])]!), alone, which)
    }
  })

  test('the Mac\'s helper says how busy each core is, and so does Node', async () => {
    // Node reads them before and after: however long it takes, what the helper reads is between the two.
    const [before, since] = [realOs.cpus(), Date.now()]
    const system = (cores: CpuInfo[]): number => cores.reduce((sum, { times }) => sum + times.sys, 0)
    const { frames, code } = await helperOfThisMac('now', 'temps ["TC0C","Tp01"]', 'now')
    assert.equal(frames.length, 3)
    assert.notEqual(code, 0, 'it is not started again once the script has ended')
    const now = parseMacNow(frames[2]!)!
    const after = realOs.cpus()
    assert.equal(now.cores.length, after.length)
    assert.ok(between(now.at, [since, Date.now()], 0, 1))
    assert.ok(Math.abs(now.load[2]! - os.loadavg()[2]!) < 5)
    assert.ok(between(now.system, [system(before), system(after)], 0, 10_000 * after.length), `for the system: ${now.system}; by Node, from ${system(before)} to ${system(after)}`)
    for (const [i, { times }] of after.entries()) assert.ok(between(now.cores[i]!.idle, [before[i]!.times.idle, times.idle], 0, 10_000), `core ${i}`)
    assert.equal(typeof JSON.parse(frames[1]!.replace('temps ', '')), 'object')
  })
}

test('a text is one word of the shell, whatever it has', () => {
  assert.equal(quoted("it's $HOME"), `'it'\\''s $HOME'`)
})
