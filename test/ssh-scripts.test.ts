// The scripts a host over SSH is sent (src/ssh-scripts.ts), run for real by every shell there is
// here: what they answer, what they leave alone, and that they end leaving nothing behind. Linux
// and Macs; Windows has no shell to run them. tools/smoke-ssh.ts does it through `ssh` itself.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { BATTERY_FILES, LinuxSystemReader, readTextBounded } from '../src/linux-system.ts'
import { HostFiles, parseDf, parseMacNow, parseWho } from '../src/ssh-host.ts'
import { CHECK_SECONDS, FIRST_COMMAND, greeting, linuxScript, MAC_HELPER_SCRIPT, MAC_SCRIPT, quoted } from '../src/ssh-scripts.ts'

const MARK = 'm4rk'
const mac = process.platform === 'darwin'
const script = mac ? MAC_SCRIPT : linuxScript(false)
const SHELLS = [
  ['/bin/sh'],
  ['/bin/dash'],
  ['/bin/bash', '--posix'],
  ['/bin/zsh', '--emulate', 'sh'],
  ['/bin/ksh'],
  ['/bin/busybox', 'sh'],
  ['/usr/bin/mksh']
].filter(([file]) => process.platform !== 'win32' && existsSync(file!))

/** A conversation with a script, run by `shell` as `ssh` would have the host's own run it. */
class Talk {
  readonly child: ChildProcess
  said = ''
  over: number | string | null = null

  constructor(shell: readonly string[], text = script, change = (all: string): string => all) {
    const all = change(text.replaceAll('/bin/sh', shell.join(' ')))
    // A group of its own, so that what it leaves running can be told.
    this.child = spawn('/bin/sh', ['-c', FIRST_COMMAND.replace('/bin/sh', shell.join(' '))], { stdio: ['pipe', 'pipe', 'ignore'], detached: true })
    this.child.stdout!.setEncoding('utf8').on('data', (text: string) => (this.said += text))
    this.child.stdin!.on('error', () => undefined)
    this.child.on('exit', (code, signal) => (this.over = code ?? signal))
    this.child.stdin!.write(`${greeting(MARK)}\n${all}\n${MARK}\n`)
  }

  async until(done: () => boolean, ms = 10_000): Promise<boolean> {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 10))) if (done()) return true
    return done()
  }

  /** What each of `questions` is answered, with its status. */
  async ask(...questions: string[]): Promise<{ text: string; status: number }[]> {
    const from = this.said.length
    const end = new RegExp(`\\n${MARK} (\\d+)\\n`)
    const answers = () => this.said.slice(from).replace(new RegExp(`^\\n?${MARK} hello .*\\n`), '').split(end)
    this.child.stdin!.write(questions.map((question) => `${question}\n`).join(''))
    await this.until(() => answers().length > 2 * questions.length || this.over !== null)
    const got = answers()
    return questions.map((_, i) => ({ text: got[2 * i] ?? '', status: Number(got[2 * i + 1]) }))
  }

  /** The processes of its group that are still there. */
  left(): string[] {
    return execFileSync('ps', ['-axo', 'pgid=,stat=,args='], { encoding: 'utf8' })
      .split('\n')
      .filter((line) => new RegExp(`^\\s*${this.child.pid}\\s+[^Z]`).test(line))
  }

  end(): void {
    try {
      process.kill(-this.child.pid!, 'SIGKILL')
    } catch {
      // Gone, all of it.
    }
  }
}

for (const shell of SHELLS) {
  describe(`the script, in ${shell.join(' ')}`, () => {
    test('says what the host is and answers in order', async () => {
      const talk = new Talk(shell)
      try {
        const questions = mac ? ['/usr/bin/vm_stat', 'volume', 'df /', 'nonsense', 'stay'] : ['now', 'processes', 'once', 'users', 'route', 'mounts', 'disk', 'gpu', 'temp', 'battery', 'df /', 'nonsense', 'stay']
        const answers = Object.fromEntries((await talk.ask(...questions)).map((answer, i) => [questions[i]!, answer]))
        assert.match(talk.said, new RegExp(`\\n${MARK} hello ${os.type()} \\S+ ${os.release().replaceAll('.', '\\.')} \\S+\\n`))
        assert.ok(parseDf(answers['df /']!.text)!.blocks > 0)
        assert.deepEqual([answers.nonsense, answers.stay], [{ text: '', status: 1 }, { text: '', status: 0 }])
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
        assert.match(own!, new RegExp(`^\\d+ \\(.+\\) [A-Z] ${process.ppid} \\d+ \\d+ \\d+ \\d+ \\d+$`))
        assert.match(answers.users!.text, /^root::0:$/m)
        assert.ok(new HostFiles(answers.mounts!.text).file('/proc/self/mountinfo'))
        const [who] = await talk.ask(`who ${process.pid} 999999999`)
        // Never the folder a program is in.
        assert.deepEqual([...parseWho(who!.text)], [[process.pid, { uid: os.userInfo().uid, exe: path.basename(process.execPath) }]])
      } finally {
        talk.end()
      }
    })
  })
}

if (SHELLS.length > 0) {
  test('it ends with the connection, or by itself, and leaves nothing', async () => {
    const soon = (seconds: number) => (all: string) => all.replaceAll(`sleep ${CHECK_SECONDS}`, `sleep ${seconds}`)
    await Promise.all(SHELLS.map(async (shell) => {
      // Told to stay twice at once, what counted the time before can miss that it is over. It looks
      // for itself soon after.
      const cut = new Talk(shell, script, soon(1))
      const alone = new Talk(shell, script, soon(0.1))
      // Something that never answers when the time comes.
      const busy = new Talk(shell, script, soon(0.1))
      try {
        await Promise.all([cut, alone].map((talk) => talk.ask(mac ? 'top 1' : 'nonsense', 'stay')))
        assert.ok(cut.left().length > 1, 'what counts the time is there')
        cut.child.stdin!.end()
        busy.child.stdin!.write('/bin/sleep 60\n')
        for (const talk of [cut, alone, busy]) assert.ok(await talk.until(() => talk.over !== null && talk.left().length === 0), `${shell[0]}, ${talk.over}: ${talk.left().join()}`)
      } finally {
        for (const talk of [cut, alone, busy]) talk.end()
      }
    }))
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

  // The one thing here that could do harm: with nothing to end, nothing is ended.
  test('what is ended is only what the script started', () => {
    for (const text of [linuxScript(true), MAC_SCRIPT]) {
      const kills = [...text.matchAll(/\bkill\b(.*?)(?:;|'|$)/gm)].map((found) => found[1]!.trim())
      assert.ok(kills.length > 5)
      for (const what of kills) assert.match(what, /^(-9 |-0 )?"\$(dog|job|top|nap|me)"$/)
      assert.ok(text.includes('\ns= me= job= dog= top=\n'))
    }
  })
}

if (SHELLS.length > 0 && !mac) {
  test('what is asleep, or is not the computer\'s own, is not asked', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-sys-'))
    const put = (file: string, text: string): void => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
      writeFileSync(path.join(root, file), `${text}\n`)
    }
    for (const [card, status] of [['card0', 'active'], ['card1', 'suspended'], ['card2', 'unsupported']] as const) {
      put(`/sys/class/drm/${card}/device/power/runtime_status`, status)
      put(`/sys/class/drm/${card}/device/gpu_busy_percent`, '7')
    }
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
    const talk = new Talk(SHELLS[0]!, script, (all) => all.replaceAll(/\/(sys|proc\/driver|usr\/lib\/wsl)\//g, `${root}/$1/`))
    try {
      const [gpu, temp, battery] = (await talk.ask('gpu', 'temp', 'battery')).map(({ text }) => new HostFiles(text.replaceAll(root, '')))
      const drm = '/sys/class/drm'
      assert.deepEqual(gpu!.dir(drm)!.sort(), ['card0', 'card1', 'card2'])
      assert.deepEqual(['card0', 'card1', 'card2'].map((card) => gpu!.file(`${drm}/${card}/device/gpu_busy_percent`)), ['7\n', null, '7\n'])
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
      const answers = [gpu!, temp!, battery!]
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
      rmSync(root, { recursive: true, force: true })
    }
  })
}

if (mac) {
  test('the Mac\'s helper says how busy each core is, and so does Node', async () => {
    const helper = spawn('/usr/bin/osascript', ['-l', 'JavaScript', '-e', MAC_HELPER_SCRIPT, MARK], { stdio: ['pipe', 'pipe', 'inherit'] })
    let said = ''
    helper.stdout.setEncoding('latin1').on('data', (text: string) => (said += text))
    helper.stdin.end('now\ntemps ["TC0C","Tp01"]\nnow\n')
    const code = await new Promise((resolve) => helper.on('close', resolve))
    const frames = [...said.matchAll(new RegExp(`\u0001${MARK} ([^\u0002]*)\u0002`, 'g'))].map((found) => found[1]!)
    assert.equal(frames.length, 3)
    assert.notEqual(code, 0, 'it is not started again once the script has ended')
    const now = parseMacNow(frames[2]!)!
    assert.equal(now.cores.length, os.cpus().length)
    assert.ok(Math.abs(now.at - Date.now()) < 10_000)
    assert.ok(Math.abs(now.load[2]! - os.loadavg()[2]!) < 5)
    for (const [i, { times }] of os.cpus().entries()) assert.ok(Math.abs(times.idle - now.cores[i]!.idle) < 10_000, `core ${i}`)
    assert.equal(typeof JSON.parse(frames[1]!.replace('temps ', '')), 'object')
  })
}

test('a text is one word of the shell, whatever it has', () => {
  assert.equal(quoted("it's $HOME"), `'it'\\''s $HOME'`)
})
