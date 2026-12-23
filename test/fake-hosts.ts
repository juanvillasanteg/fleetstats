// Hosts over SSH that are not there: an `ssh` that is not one, and what a Linux host and a Mac would
// answer through it. Every name and figure is invented.
import { EventEmitter } from 'node:events'
import { performance } from 'node:perf_hooks'
import { PassThrough } from 'node:stream'
import { mock } from 'node:test'
import { sshReaders, type SshProcess, type StartSsh } from '../src/ssh.ts'
import { fixtureText } from './helpers.ts'

/** What it is sent, and a way to say what the host would. */
export class FakeSsh extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  killed = false

  kill(): boolean {
    this.killed = true
    return true
  }

  get child(): SshProcess {
    return this as unknown as SshProcess
  }

  /** Lets what was written arrive. */
  async say(text: string): Promise<void> {
    this.stdout.write(text, 'latin1')
    await new Promise((resolve) => setImmediate(resolve))
  }

  /** What the host says before it is asked anything. */
  greet(mark: string, about = LINUX): Promise<void> {
    return this.say(`\n${mark} hello ${about}\n\n${mark} 0\n`)
  }

  /** Does what a host would: says that it is `about`, takes the script, and hands on each question. */
  host(about: string, asked: (question: string, mark: string) => void): void {
    let mark = ''
    let script = false
    let held = ''
    this.stdin.on('data', (chunk) => {
      const lines = (held + String(chunk)).split('\n')
      held = lines.pop()!
      for (const line of lines) {
        if (!mark) {
          mark = /^N=(\w+)/.exec(line)![1]!
          setImmediate(() => void this.greet(mark, about))
        } else if (!script) script = line === mark
        else asked(line, mark)
      }
    })
  }

  /** Says a little every so many ms, for as long as it is there. */
  talk(every: number): void {
    const talking = setInterval(() => (this.killed ? clearInterval(talking) : this.stdout.write('more ')), every)
  }
}

/** Runs `use` with the time of this computer stopped: it goes on only with `pass`, and what takes
 *  seconds takes none. One at a time: it replaces what the whole process shares. */
export async function inStoppedTime(use: (pass: (ms: number, step?: number) => Promise<void>) => Promise<void>): Promise<void> {
  let now = performance.now()
  const clock = mock.method(performance, 'now', () => now)
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
  try {
    await use(async (ms, step = 50) => {
      for (let left = ms; left > 0; left -= step) {
        now += step
        mock.timers.tick(step)
        // What that has set going, as far as it goes without more time.
        for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve))
      }
    })
  } finally {
    mock.timers.reset()
    clock.mock.restore()
  }
}

/** What a host answers to a question, at once or in a while. Null: it never does, nor to any after
 *  it. */
export type Answers = (question: string) => string | null | Promise<string>

export const LINUX = 'Linux box 6.1 x86_64'
export const WSL = 'Linux box 6.6-microsoft-standard-WSL2 x86_64'
export const MAC = 'Darwin mac.local 25.6.0 arm64'

type Options = Parameters<typeof sshReaders>[3]

/** A reader over fake connections to a host that says it is `about` and answers `answers`. What
 *  starts with \u0001 is said by a helper or by `top`, a line in each frame. */
export function reading(answers: Answers, about = LINUX, options: Options = {}) {
  const opened: FakeSsh[] = []
  const start: StartSsh = () => {
    const ssh = new FakeSsh()
    opened.push(ssh)
    let stuck = false
    let turn = Promise.resolve()
    ssh.host(about, (question, mark) => {
      if (stuck) return
      const text = answers(question)
      if (text === null) stuck = true
      // One after the other, as they were asked.
      else turn = turn.then(async () => {
        const said = await text
        const framed = said.startsWith('\u0001') ? said.slice(1).split('\n').map((one) => `\u0001${mark} ${one}\u0002`).join('') : said
        setImmediate(() => ssh.stdout.write(`${framed}\n${mark} 0\n`, 'latin1'))
      })
    })
    return ssh.child
  }
  return { opened, reader: sshReaders({ 'env-a': 'build-box' }, '1.2.3', start, options).get('env-a')! }
}

/** A Linux host with two cores, up for `up` seconds since the start `boot`: one core busy all the
 *  time and the other half of it. */
export function linuxNow(up: number, boot = 'first'): string {
  return [
    `/proc/stat:cpu  ${up * 150} 0 0 ${up * 50} 0 0 0 0 0 0`,
    `/proc/stat:cpu0 ${up * 100} 0 0 0 0 0 0 0 0 0`,
    `/proc/stat:cpu1 ${up * 25} 0 ${up * 25} ${up * 50} 0 0 0 0 0 0`,
    '/proc/stat:btime 1799990000',
    '/proc/meminfo:MemTotal:       16000000 kB',
    '/proc/meminfo:MemAvailable:   12000000 kB',
    '/proc/meminfo:SwapTotal:       2000000 kB',
    '/proc/meminfo:SwapFree:        1500000 kB',
    '/proc/loadavg:0.50 0.40 0.30 1/300 4242',
    `/proc/uptime:${up}.00 1.00`,
    `/proc/net/dev:  eth0: ${up * 1_000} 0 0 0 0 0 0 0 ${up * 100} 0 0 0 0 0 0 0`,
    `/proc/sys/kernel/random/boot_id:${boot}`
  ].join('\n')
}

/** A host that answers as `usual` does, but for the questions that start with a key of `over`. */
function answering(usual: (question: string) => string, over: Record<string, string | null>) {
  const asked: string[] = []
  const answers = (question: string): string | null => {
    asked.push(question)
    const key = Object.keys(over).find((start) => question.startsWith(start))
    return key === undefined ? usual(question) : over[key]!
  }
  return { asked, answers }
}

export function linuxHost(clock: { up: number; boot?: string }, over: Record<string, string | null> = {}) {
  return answering((question) => {
    const [word, ...rest] = question.split(' ')
    if (word === 'now') return linuxNow(clock.up, clock.boot)
    if (word === 'once') return '/proc/cpuinfo:model name\t: Example CPU\n/proc/self/smaps:KernelPageSize:       16 kB'
    if (word === 'route') return '/proc/net/route:eth0\t00000000\t0100000A\t0003\t0\t0\t0\t00000000\t0\t0\t0'
    if (word === 'users') return 'root::0:\nexample::1000:'
    if (word === 'df') return 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda2 100000000 30000000 70000000 30% /'
    if (word === 'mounts') return '=/proc/self/mountinfo\t\n/proc/self/mountinfo:20 1 8:2 / / rw - ext4 /dev/sda2 rw'
    if (word === 'disk') return `=/sys/block/sda\t\n/proc/diskstats:   8       0 sda 100 0 ${clock.up * 2} 0 100 0 ${clock.up * 4} 0 0 0 0`
    if (word === 'gpu') return '=/sys/class/drm/card0\t\n=/sys/class/drm/card0/device/power/runtime_status\tactive\n=/sys/class/drm/card0/device/gpu_busy_percent\t12'
    if (word === 'temp') return '=/sys/class/hwmon/hwmon0/name\tcoretemp\n=/sys/class/hwmon/hwmon0/temp1_label\tPackage id 0\n=/sys/class/hwmon/hwmon0/temp1_input\t51000'
    if (word === 'battery') return '=/sys/class/power_supply\t\n=/sys/class/power_supply/BAT0/type\tBattery\n=/sys/class/power_supply/BAT0/status\tDischarging\n=/sys/class/power_supply/BAT0/capacity\t80'
    if (word === 'processes') return `1 (systemd) S 0 10 10 5 1000 100\n77 (Web Content) R 1 ${clock.up * 50} 0 9000 1000 300\n88 ((sd-pam)) S 1 0 0 9001 1000 1\n=/proc/uptime\t${clock.up}.00 1.00`
    if (word === 'who' || word === 'owners') return rest.flatMap((pid) => [`${pid} ${pid === '1' ? 0 : 1000}`, ...(word === 'who' && pid === '77' ? [`${pid}/firefox (deleted)`] : [])]).join('\n')
    if (question === 'helper temp') return '\u0001cpu 61 energy 100000 5000\r'
    return ''
  }, over)
}

/** When the Mac started, in seconds. */
const BOOTED = 1_799_000_000

/** A Mac with four cores: one busy all the time, one half of it, and two not at all. A program that
 *  uses half a core. `clock.at` is its time, in ms. */
export function macHost(clock = { at: (BOOTED + 5_000) * 1_000 }, over: Record<string, string | null> = {}) {
  return answering((question) => {
    const up = clock.at / 1_000 - BOOTED
    const ticks = (part: number): string => Math.round(up * 100 * part).toString(36)
    if (question === 'helper now') return `\u0001now ${clock.at} 1.50 1.25 1.00 ${ticks(1)}.0 ${ticks(0.5)}.${ticks(0.5)} 0.${ticks(1)} 0.${ticks(1)}`
    if (question.startsWith('helper temps')) return '\u0001temps {"Tp1h":61.5,"Tg0f":48}'
    if (question.startsWith('/usr/sbin/sysctl -n hw.logicalcpu')) return `4\n17179869184\n{ sec = ${BOOTED}, usec = 0 } Sun Jan  3 18:13:20 2027\nApple M2\n`
    if (question.startsWith('/usr/sbin/sysctl -n hw.memsize')) return '17179869184\ntotal = 1024.00M  used = 0.00M  free = 1024.00M  (encrypted)\n1\n80\n'
    if (question.startsWith('/usr/sbin/sysctl -n hw.perflevel0')) return '2\n2\n'
    if (question === '/usr/bin/vm_stat') return fixtureText('vm_stat-16k.txt')
    if (question.startsWith('/sbin/route')) return '   route to: default\ndestination: default\n  interface: en0\n      flags: <UP,GATEWAY>\n'
    if (question.startsWith('/usr/sbin/netstat')) return `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll\nen0        1500  <Link#5>    02:00:00:00:00:01     1000     0    ${clock.at}     1000     0     ${clock.at / 2}     0\n`
    if (question.endsWith('IOBlockStorageDriver')) return `+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x100000abc, registered, matched, active, busy 0 (0 ms), retain 7>\n    {\n      "Statistics" = {"Bytes (Read)"=${up * 1_000},"Bytes (Write)"=${up * 2_000}}\n    }\n`
    if (question.endsWith('IOAccelerator')) return '+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G, id 0x100000def, registered, matched, active, busy 0 (0 ms), retain 90>\n    {\n      "PerformanceStatistics" = {"Device Utilization %"=12,"Renderer Utilization %"=11}\n    }\n'
    if (question.startsWith('/usr/bin/pmset')) return "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t81%; discharging; 1:05 remaining present: true\n"
    if (question === '/sbin/mount') return '/dev/disk1s5s1 on / (apfs, sealed, local, read-only, journaled)\n/dev/disk1s1 on /System/Volumes/Data (apfs, local, journaled, nobrowse)\n/dev/disk4s1 on /Volumes/Example Disk (apfs, local, journaled)\n'
    if (question === 'volume') return 'Example HD\n'
    if (question.startsWith('df ')) return `Filesystem     1024-blocks      Used Available Capacity  Mounted on\n/dev/disk1s1     200000000 120000000  80000000    60%    ${question.slice(3)}\n`
    if (question.startsWith('/bin/ps')) {
      const used = Math.round(up / 2)
      return `    1     0     0 root             0:10.00 Sun Jan  3 18:13:25 2027     launchd\n  321     1   501 example          ${Math.floor(used / 60)}:${String(used % 60).padStart(2, '0')}.00 Sun Jan  3 18:20:00 2027     Example App\n`
    }
    if (question === 'top 5' || question === 'top 120') return `\u0001${['top Processes: 2 total, 2 running', 'top ', 'top PID    MEM    POWER', 'top 321    300M   0.0', 'top 1      20M    0.0'].join('\n')}`
    return ''
  }, over)
}
