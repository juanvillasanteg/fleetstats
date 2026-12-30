// Hosts over SSH that are not there: an `ssh` that is not one, and what a Linux host and a Mac would
// answer through it. Every name and figure is invented.
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { decodeBeacon } from '../src/beacon.ts'
import { PIECE } from '../src/linux-system.ts'
import type { SshTo } from '../src/model.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import type { Answer } from '../src/ssh-host.ts'
import { sshReader, type SshProcess, type StartSsh } from '../src/ssh.ts'
import { Wsls, type WslAccess } from '../src/wsl.ts'
import { WslReader } from '../src/wsl-reader.ts'
import { sleep } from '../tools/smoke.ts'
import { fixtureText, flush } from './helpers.ts'

/** What it is sent, and a way to say what the host would. */
export class FakeSsh extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  /** What becomes of the host's end of it then. */
  onKill = (): void => undefined

  kill(): boolean {
    if (!this.killed) this.onKill()
    this.killed = true
    return true
  }

  get child(): SshProcess {
    return this as unknown as SshProcess
  }

  /** Lets what was written arrive. */
  async say(text: string): Promise<void> {
    this.stdout.write(text, 'latin1')
    await flush()
  }

  /** What the host says before it is asked anything. */
  greet(mark: string, about = LINUX): Promise<void> {
    return this.say(`\n${mark} hello ${about}\n\n${mark} 0\n`)
  }

  /** Does what a host would: says that it is `about`, takes the script, and hands on each question. */
  host(about: string, asked: (question: string, mark: string, script: string) => void): void {
    let mark = ''
    let script = false
    let text = ''
    let held = ''
    this.stdin.on('data', (chunk) => {
      const lines = (held + String(chunk)).split('\n')
      held = lines.pop()!
      for (const line of lines) {
        if (!mark) {
          mark = /^N=(\w+)/.exec(line)![1]!
          process.nextTick(() => void this.greet(mark, about))
        } else if (!script) {
          script = line === mark
          if (!script) text += `${line}\n`
        } else asked(line, mark, text)
      }
    })
  }

  /** Says a little every so many ms, for as long as it is there. */
  talk(every: number): void {
    const talking = setInterval(() => (this.killed ? clearInterval(talking) : this.stdout.write('more ')), every)
  }
}

/** What a host answers to a question, with the status it ends with if that is not 0, at once or in a while. Null: it never does, nor to any after
 *  it. */
export type Answers = (question: string) => string | Answer | null | Promise<string>

export const LINUX = 'Linux box 6.1 x86_64'
export const WSL = 'Linux box 6.6-microsoft-standard-WSL2 x86_64'
export const MAC = 'Darwin mac.local 25.6.0 arm64'
export const INTEL_MAC = 'Darwin mac.local 24.6.0 x86_64'

type Options = NonNullable<Parameters<typeof sshReader>[2]>['patience']

/** Fake connections to a host that says it is `about` and answers `answers`. What starts with \u0001 is said by a helper or
 *  by `top`, a line in each frame. */
export function connections(answers: Answers, about: string) {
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
        const answer = await text
        const { text: said, status } = typeof answer === 'string' ? { text: answer, status: 0 } : answer
        const framed = said.startsWith('\u0001') ? said.slice(1).split('\n').map((one) => `\u0001${mark} ${one}\u0002`).join('') : said
        ssh.stdout.write(`${framed}\n${mark} ${status}\n`, 'latin1')
      })
    })
    return ssh.child
  }
  return { opened, start }
}

/** A reader over those. */
export function reading(answers: Answers, about = LINUX, options: Options = {}, to: SshTo = { alias: 'build-box' }) {
  const { opened, start } = connections(answers, about)
  return { opened, reader: sshReader(to, '1.2.3', { start, patience: options }) }
}

/** A reader of a WSL of this Windows that is on, with somebody in it. */
export function guestReading(answers: Answers, about = WSL) {
  const { start } = connections(answers, about)
  const id = '6f0f4e8a-0000-4000-8000-00000000000f'
  const access: WslAccess = { distros: async () => [{ id, name: 'Example' }], running: async () => ['Example'], sessions: async () => null, enter: () => start([]), stop: () => undefined }
  return { reader: new WslReader(id, new Wsls(access), '1.2.3') }
}

/** Its answers one after another, each of which takes `ms`. */
export function inTurn(answers: (question: string) => string | null, ms: number): Answers {
  let turn = Promise.resolve('')
  return (question) => (turn = turn.then(() => sleep(ms)).then(() => answers(question)!))
}

/** What there is in the lines of a reading. */
export const decoded = (lines: readonly { line: string }[]) => ({ beacon: decodeBeacon(lines.at(-1)!.line)!, list: lines.length > 1 ? decodeProcessLine(lines[0]!.line, null, true) : null })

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

/** What a Linux host is, and the memory of its two modules, as its files have it. */
export const LINUX_ABOUT = ['/etc/os-release:PRETTY_NAME="Example Linux 12 (test)"', '=/sys/class/dmi/id/sys_vendor\tExample Inc.', '=/sys/class/dmi/id/product_name\tLaptop 13', '=/sys/class/dmi/id/board_name\tFRANB', '=/sys/class/dmi/id/chassis_type\t10'].join('\n')
export const udevDevice = (at: number, more: Record<string, string | number> = {}): string[] =>
  Object.entries({ SIZE: 16 * 2 ** 30, FORM_FACTOR: 'SODIMM', LOCATOR: `DIMM ${at}`, TYPE: 'DDR5', SPEED_MTS: 5_600, MANUFACTURER: 'Example', PART_NUMBER: 'AB16G56S46', CONFIGURED_SPEED_MTS: 4_800, ...more }).map(([key, value]) => `E:MEMORY_DEVICE_${at}_${key}=${value}`)
export const LINUX_MODULES = [...udevDevice(0), ...udevDevice(1), 'E:MEMORY_ARRAY_NUM_DEVICES=2'].join('\n')

/** What the Windows of a WSL says of the computer it is on, as src/win-about.ts has it say it; and the answer
 *  to `about <n>`: a piece of that. */
export const WINDOWS_PC = { x: 0, f: { maker: 'Example Inc.', product: 'System Product Name', enclosure: 3, boardMaker: 'Example Inc.', board: 'X670 CREATOR ÑÜ 9' }, n: 4, m: [1, 3].map((at) => ({ t: `Physical Memory ${at}`, l: `DIMM ${at}`, b: 32 * 2 ** 30, k: 34, s: 6_000, r: 4_800, m: 'Example', p: 'AB32G60C36' })) }
export const pieceOf = (question: string, pc: object = WINDOWS_PC): string => `${inPiece(question, JSON.stringify(pc))}\r`
/** What is answered to `<word> <n>` where all of `text` does not fit in an answer. */
function inPiece(question: string, text: string): string {
  const [word, n] = question.split(' ')
  const pieces = Buffer.from(text).toString('base64').match(new RegExp(`.{1,${PIECE}}`, 'g')) ?? ['']
  return `${word} ${pieces.length} ${pieces[Number(n)] ?? ''}`
}

/** `space`: of a WSL, the number of the space that its processes are in. */
export function linuxHost(clock: { up: number; boot?: string; space?: number }, over: Record<string, string | null> = {}) {
  return answering((question) => {
    const [word, ...rest] = question.split(' ')
    if (word === 'now') return linuxNow(clock.up, clock.boot)
    if (word === 'once') return `/proc/cpuinfo:model name\t: Example CPU\n/proc/self/smaps:KernelPageSize:       16 kB${clock.space === undefined ? '' : `\n=/proc/self/ns/pid\tpid:[${clock.space}]`}`
    if (word === 'route') return '/proc/net/route:eth0\t00000000\t0100000A\t0003\t0\t0\t0\t00000000\t0\t0\t0'
    if (word === 'users') return 'root::0:\nexample::1000:'
    if (word === 'df') return 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda2 100000000 30000000 70000000 30% /'
    if (word === 'mounts') return '=/proc/self/mountinfo\t\n/proc/self/mountinfo:20 1 8:2 / / rw - ext4 /dev/sda2 rw'
    if (word === 'disk') return `=/sys/block/sda\t\n/proc/diskstats:   8       0 sda 100 0 ${clock.up * 2} 0 100 0 ${clock.up * 4} 0 0 0 0`
    if (word === 'gpu') return '=/sys/class/drm/card0\t\n=/sys/class/drm/card0/device/power/runtime_status\tactive\n=/sys/class/drm/card0/device/gpu_busy_percent\t12'
    if (word === 'temp') return '=/sys/class/hwmon/hwmon0/name\tcoretemp\n=/sys/class/hwmon/hwmon0/temp1_label\tPackage id 0\n=/sys/class/hwmon/hwmon0/temp1_input\t51000'
    if (word === 'battery') return '=/sys/class/power_supply\t\n=/sys/class/power_supply/BAT0/type\tBattery\n=/sys/class/power_supply/BAT0/status\tDischarging\n=/sys/class/power_supply/BAT0/capacity\t80\n=/sys/class/power_supply/BAT0/power_now\t12000000\n=/sys/class/power_supply/BAT0/energy_full\t46200000\n=/sys/class/power_supply/BAT0/energy_full_design\t57000000\n=/sys/class/power_supply/BAT0/cycle_count\t193'
    if (word === 'processes') return `1 (systemd) S 0 10 10 5 1000 100 900 100 40\n77 (Web Content) R 1 ${clock.up * 50} 0 9000 1000 300 900 300 50\n88 ((sd-pam)) S 1 0 0 9001 1000 1 9 1 1\n=/proc/uptime\t${clock.up}.00 1.00`
    if (word === 'who' || word === 'owners') return rest.flatMap((pid) => [`${pid} ${pid === '1' ? 0 : 1000}`, ...(word === 'who' && pid === '77' ? [`${pid}/firefox (deleted)`] : [])]).join('\n')
    if (word === 'about') return LINUX_ABOUT
    if (word === 'modules') return LINUX_MODULES
    if (word === 'born') return `=/proc/uptime\t${clock.up}.00 1.00\n=/proc/1/stat\t1 (init(Example)) S 0 1 1 0 -1 0 0 0 0 0 1 1 0 0 20 0 1 0 200 1000 100 0`
    if (word === 'others') return '1'
    if (word === 'addresses') return '1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever\n2: eth0    inet 192.0.2.7/24 brd 192.0.2.255 scope global eth0\\       valid_lft forever'
    if (question === 'helper temp') return '\u0001cpu 61 energy 100000 5000\r'
    if (question.startsWith('helper about ')) return `\u0001${pieceOf(question.replace('helper ', ''))}`
    return ''
  }, over)
}

/** What the Windows of a WSL answers to its PowerShell, `up` seconds after it was turned on: two processors, the first
 *  busy all the time, a fifth of it for the system, and the other half of it. `slept`: for how many of those it was
 *  hibernating, when its finest clock and its counters do not go on. */
export function windowsHost(clock: { up: number; slept?: number; name?: string }, over: Record<string, string | null> = {}) {
  return answering((command) => {
    const { slept = 0, name = 'example-pc' } = clock
    const up = clock.up - slept
    const ticks = (seconds: number): number => Math.round(seconds * 1e7)
    if (command === 'os') return JSON.stringify({ t: Math.round(up * 1_000), u: Math.round(clock.up * 1_000), m: [64 * 2 ** 30, 40 * 2 ** 30], c: [[0, 1, ticks(up / 2), 0, ticks(up / 2), 0], [0, 0, ticks(up * 0.8), ticks(up * 0.2), 0, 0]] })
    if (command === 'once') return JSON.stringify({ n: name, v: '10.0.26100.0', a: 'AMD64', c: 'Example CPU 2-Core Processor   ', p: 2, d: 'C:' })
    if (command === 'pc') return JSON.stringify({ ...WINDOWS_PC, s: 'Microsoft Windows 11 Pro', v: '25H2' })
    if (command === 'net' || command === 'nic') return JSON.stringify({ n: 'Ethernet 3', rx: Math.round(up * 5_000), tx: Math.round(up * 500), k: '1 2 3 4 5 6' })
    if (command === 'mem') return JSON.stringify({ a: 40 * 2 ** 30, c: 30 * 2 ** 30, cl: 80 * 2 ** 30, pp: 2 ** 30, np: 2 ** 29, k: 8 * 2 ** 30 })
    if (command === 'disk') return JSON.stringify({ r: Math.round(up * 1_000), w: Math.round(up * 2_000) })
    if (command === 'vol') return JSON.stringify([{ n: 'C:\\', l: 'System', s: 1e12, f: 2e11 }, { n: 'D:\\', l: 'Data', s: 2e12, f: 1e12 }])
    if (command === 'gpu') return JSON.stringify([{ i: '0x1', v: 0x10de, b: 32, t: 0, n: 'Example GPU 9000', d: [2 ** 30, 8 * 2 ** 30], s: [0, 2 ** 34], p: 33 }])
    if (command === 'bat') return JSON.stringify({ line: 1, flag: 128, pct: 100, secs: -1 })
    if (command === 'temp') return JSON.stringify({ z: 334 })
    if (command === 'pow') return JSON.stringify({ e: Math.round((up * 60 * 1e6) / 3_600), t: Math.round(up * 1_000) })
    if (command === 'speed') return JSON.stringify([Math.round(up * 4_000 + 50 * Math.sin(up)), Math.round(up * 1_000), 4_300])
    if (command === 'vms') return JSON.stringify({ t: 0, s: 1 })
    if (command === 'proc') return JSON.stringify({ t: 134_000_000_000_000_000 + ticks(up), p: [[4, 0, 'System', ticks(up / 10), 2 ** 20, 133_999_000_000_000_000], [100, 4, 'example#1', ticks(up / 2), 2 ** 28, 133_999_100_000_000_000]] })
    return 'null'
  }, over)
}

/**
 * A computer with a WSL that can be reached over SSH, and what is running on its Windows. The `helper` questions of the WSL
 * are answered by a PowerShell of its own, and those of the connection that is only for the Windows by `windows`: null is
 * one that hangs. `starts`: how long a PowerShell takes to say that it is ready, in ms, and `ends`: how long to end once it is
 * told to, when the shell of the WSL waits for it only to start another. `clocks`: how long each has been on. `refuses`: what `ssh` says of the connection for the
 * Windows, if it does not let it in. `cannot`: the WSL starts no programs of Windows. `dies`: PowerShell ends without a word.
 */
export function computer(options: { wsl?: Answers; windows?: Answers; starts?: number; ends?: number; refuses?: string; cannot?: boolean; dies?: boolean } = {}) {
  const [up, clock] = [{ up: 1_000 }, { up: 9_000 }]
  const pc = { wsl: linuxHost(up, { temp: '' }).answers, windows: windowsHost(clock).answers, starts: 300, ends: 50, ...options }
  const connections: ('wsl' | 'windows')[] = []
  /** Whose each PowerShell is that is running there, for how long at most there have been two, and what each kind has been
   *  asked. */
  const running: ('wsl' | 'windows')[] = []
  let together = 0
  let twoSince: number | null = null
  const counted = (): void => {
    if (twoSince !== null) together = Math.max(together, performance.now() - twoSince)
    twoSince = running.length > 1 ? (twoSince ?? performance.now()) : null
  }
  const asked = { wsl: [] as string[], windows: [] as string[] }
  const opened: FakeSsh[] = []
  const start: StartSsh = () => {
    const ssh = new FakeSsh()
    opened.push(ssh)
    /** `held`: what it is asked before it has started. */
    let powershell: { stuck: boolean; held: string[] | null } | null = null
    let ending: Promise<unknown> = Promise.resolve()
    let whose: 'wsl' | 'windows' = 'wsl'
    // The second one while the first is open is the one for the Windows.
    const isSecond = opened.some((one) => one !== ssh && !one.killed)
    if (isSecond && pc.refuses !== undefined) {
      process.nextTick(() => {
        ssh.stderr.write(pc.refuses!)
        process.nextTick(() => process.nextTick(() => ssh.emit('close', 255)))
      })
      return ssh.child
    }
    const end = (): void => {
      if (!powershell) return
      powershell = null
      setTimeout(() => {
        running.splice(running.indexOf(whose), 1)
        counted()
      }, pc.ends)
    }
    ssh.onKill = end
    /** The shell hears one question after another, and none once something that it does never ends. */
    let turn: Promise<unknown> = Promise.resolve()
    ssh.host(WSL, (question, mark, script) => void (turn = turn.then(() => {
      // Never before whoever asks has done asking.
      const say = (text: string): void => process.nextTick(() => ssh.stdout.write(text))
      const frame = (text: string): void => say(`\u0001${mark} ${text}\u0002`)
      const answer = (text: string): void => (whose === 'wsl' ? say(`${text}\n${mark} 0\n`) : undefined)
      const hear = (question: string): void => {
        const own = powershell
        if (!own || own.stuck) return
        const [id, command] = whose === 'windows' ? question.split(' ').slice(1) : ['', question]
        asked[whose].push(command!)
        const text = pc[whose](command!)
        if (text === null) own.stuck = true
        else void Promise.resolve(text).then((said) => typeof said === 'string' && powershell === own && (whose === 'windows' ? say(`${id} ${said}\r\n`) : frame(said.replace(/^\u0001/, ''))))
      }
      if (connections[opened.indexOf(ssh)] === undefined) connections[opened.indexOf(ssh)] = whose = script.includes('function FmOs') ? 'windows' : 'wsl'
      if (question === 'windows on') {
        if (whose === 'wsl' && pc.wsl(question) === null) return new Promise(() => undefined)
        return ending.then(() => {
          answer('')
          if (pc.cannot) return frame('none')
          const own = (powershell = { stuck: false, held: [] as string[] | null })
          running.push(whose)
          counted()
          setTimeout(() => {
            if (powershell !== own) return
            if (pc.dies) {
              end()
              return frame('ended')
            }
            if (whose === 'windows') say('ready\r\n')
            const { held } = own
            own.held = null
            for (const one of held!) hear(one)
          }, pc.starts)
        })
      } else if (question === 'windows off') {
        answer('')
        if (!powershell) return
        end()
        ending = sleep(pc.ends).then(() => frame('ended'))
      } else if (question.startsWith('helper ')) {
        answer('')
        if (powershell?.held) powershell.held.push(question)
        else hear(question)
      } else {
        const text = question === 'stay' ? '' : pc.wsl(question)
        if (whose === 'wsl' && question !== 'stay') asked.wsl.push(question)
        if (typeof text === 'string') answer(text)
        else if (text === null) return new Promise(() => undefined)
      }
    })))
    return ssh.child
  }
  return { pc, clocks: [clock, up], start, opened, connections, running, asked, together: () => (counted(), together) }
}

/** What `scutil --nwi` says with a Wi-Fi and a VPN. */
export const NWI = ['Network information', '', 'IPv4 network interface information', '     en0 : flags      : 0x5 (IPv4,DNS)', '           address    : 192.0.2.8', '           reach      : 0x00000002 (Reachable)', '   utun3 : flags      : 0x5 (IPv4,DNS)', '           address    : 192.0.2.130', '           VPN server : 192.0.2.250', '           reach      : 0x00000003 (Reachable,Transient Connection)', '', '   REACH : flags 0x00000002 (Reachable)', '', 'IPv6 network interface information', '     en0 : flags      : 0x6 (IPv6,DNS)', '           address    : 2001:db8::5', '           reach      : 0x00000002 (Reachable)', '', 'Network interfaces: en0 utun3', ''].join('\n')

/** What `system_profiler` says of the memory of a Mac with an Apple chip. */
export const MAC_MEMORY = JSON.stringify({ SPMemoryDataType: [{ dimm_manufacturer: 'Example', dimm_type: 'LPDDR5', SPMemoryDataType: '16 GB' }] }, null, 2)

/** What MAC_MODULES_SCRIPT says of the memory of a Mac with Intel, with a module of each of these sizes and 0 for
 *  a slot with none; and with other lists in the place of its own, or without one. */
export function macModules(sizes = [16 * 2 ** 30, 16 * 2 ** 30], { type = 'DDR4', speed = '2400 MHz', part = 'AB16G24S17' } = {}, lists: Record<string, string[] | null> = {}): string {
  const each = (text: string, none = ''): string[] => sizes.map((size) => (size ? text : none))
  const all: Record<string, string[] | null> = { 'dimm-types': each(type, 'Unknown'), 'dimm-speeds': each(speed, '0 MHz'), 'dimm-manufacturer': each('Example'), 'dimm-part-number': each(part), ...lists }
  const reg = Buffer.concat(sizes.map((size) => Buffer.from(Uint32Array.of(size / 2 ** 32, size % 2 ** 32).buffer)))
  const said = Object.entries(all).map(([key, list]) => [key, list?.length ? Buffer.from(list.map((text) => `${text}\0`).join('')).toString('base64') : undefined])
  return `${JSON.stringify({ reg: reg.toString('base64'), ...Object.fromEntries(said) })}\n`
}

export const INTEL_CPU = 'Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz'
/** One GPU as `ioreg` writes it: `id` is that of its object in the registry. */
export const accelerator = (driver: string, id: string, stats: Record<string, number>, more = ''): string =>
  `+-o ${driver}  <class ${driver}, id ${id}, registered, matched, active, busy 0 (0 ms), retain 9>\n    {\n      "IOClass" = "${driver}"\n${more}      "PerformanceStatistics" = {${Object.entries(stats).map(([key, value]) => `"${key}"=${value}`).join(',')}}\n    }\n`
export const AMD = 'AMDRadeonX5000_AMDVega12GraphicsAccelerator'
/** A card of 8 GB, of which it says nothing but what comes to that less 16 MB (AMD_SUM). */
export const AMD_SAYS = { 'Device Utilization %': 7, 'inUseVidMemoryBytes': 2_000_003_072, 'vramFreeBytes': 1_000_001_536, 'orphanedReusableVidMemoryBytes': 5_573_152_768, 'GPU Activity(%)': 9, 'Temperature(C)': 51, 'Total Power(W)': 18, 'inUseSysMemoryBytes': 77_000_704 }
export const AMD_SUM = 8 * 2 ** 30 - 16 * 2 ** 20
export const VRAM = { used: 2_000_003_072, total: 8 * 2 ** 30 }
export const INTEL_SAYS = { 'Device Utilization % at cur p-state': 41, 'Device Unit 0 Utilization %': 40, 'Device Utilization %': 3, 'inUseVidMemoryBytes': 0, 'inUseSysMemoryBytes': 300_003_328 }

/** When the Mac started, in seconds. */
const BOOTED = 1_799_000_000

/** What MAC_BATTERY_SCRIPT says of a battery in use at 11.4 W. */
export const MAC_BATTERY = '{"Amperage":-1000,"Voltage":11400,"AppleRawMaxCapacity":4100,"MaxCapacity":100,"DesignCapacity":5000,"CycleCount":193}'

/** A Mac with four cores: one busy all the time, one half of it, and two not at all. A third of that is
 *  for the system. A program that uses half a core. `clock.at` is its time, in ms, and `once` what its helper says once. */
export function macHost(clock = { at: (BOOTED + 5_000) * 1_000 }, over: Record<string, string | null> = {}, once: Record<string, string> = { name: 'MacBook Air (13-inch, M2, 2022)\u0000', gpus: '{}', modules: '{}' }) {
  return answering((question) => {
    const said = once[question.split(' ')[1]!]
    if (question.startsWith('helper ') && said !== undefined) return `\u0001${inPiece(question.replace('helper ', ''), said)}`
    const up = clock.at - BOOTED * 1_000
    // In whole ticks of 10 ms, and one that works half of the time has exactly half of them, whenever it is asked.
    const half = Math.floor(up / 20)
    const ticks = (part: 0.5 | 1): string => (half * 2 * part).toString(36)
    if (question === 'helper now') return `\u0001now ${clock.at.toString(36)} 1.50 1.25 1.00 ${ticks(0.5)} ${ticks(1)}.0 ${ticks(0.5)}.${ticks(0.5)} 0.${ticks(1)} 0.${ticks(1)}`
    if (question.startsWith('helper temps')) return '\u0001temps {"Tp1h":61.5,"Tg0f":48}'
    if (question === 'helper battery') return `\u0001battery ${MAC_BATTERY}`
    if (question.startsWith('/usr/sbin/sysctl -n hw.logicalcpu')) return `4\n17179869184\n{ sec = ${BOOTED}, usec = 0 } Sun Jan  3 18:13:20 2027\nApple M2\n`
    if (question.startsWith('/usr/sbin/sysctl -n hw.memsize')) return '17179869184\ntotal = 1024.00M  used = 0.00M  free = 1024.00M  (encrypted)\n1\n80\n'
    if (question.startsWith('/usr/sbin/sysctl -n hw.perflevel0')) return '2\n2\n'
    if (question.startsWith('/usr/sbin/sysctl -n kern.osproductversion')) return '27.2\nMac14,2\n17179869184\n'
    if (question === '/usr/sbin/system_profiler SPMemoryDataType -json') return MAC_MEMORY
    if (question === '/usr/sbin/scutil --nwi') return NWI
    if (question === '/usr/bin/vm_stat') return fixtureText('vm_stat-16k.txt')
    if (question.startsWith('/sbin/route')) return '   route to: default\ndestination: default\n  interface: en0\n      flags: <UP,GATEWAY>\n'
    if (question.startsWith('/usr/sbin/netstat')) return `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll\nen0        1500  <Link#5>    02:00:00:00:00:01     1000     0    ${clock.at}     1000     0     ${Math.floor(clock.at / 2)}     0\n`
    if (question.endsWith('IOBlockStorageDriver')) return `+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x100000abc, registered, matched, active, busy 0 (0 ms), retain 7>\n    {\n      "Statistics" = {"Bytes (Read)"=${up},"Bytes (Write)"=${up * 2}}\n    }\n`
    if (question.endsWith('IOAccelerator')) return '+-o AGXAcceleratorG14G  <class AGXAcceleratorG14G, id 0x100000def, registered, matched, active, busy 0 (0 ms), retain 90>\n    {\n      "PerformanceStatistics" = {"Device Utilization %"=12,"Renderer Utilization %"=11}\n    }\n'
    if (question.startsWith('/usr/bin/pmset')) return "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t81%; discharging; 1:05 remaining present: true\n"
    if (question === '/sbin/mount') return '/dev/disk1s5s1 on / (apfs, sealed, local, read-only, journaled)\n/dev/disk1s1 on /System/Volumes/Data (apfs, local, journaled, nobrowse)\n/dev/disk4s1 on /Volumes/Example Disk (apfs, local, journaled)\n'
    if (question === 'volume') return 'Example HD\n'
    if (question.startsWith('df ')) return `Filesystem     1024-blocks      Used Available Capacity  Mounted on\n/dev/disk1s1     200000000 120000000  80000000    60%    ${question.slice(3)}\n`
    if (question.startsWith('/bin/ps')) {
      const used = half / 100
      return `    1     0     0 root             0:10.00 Sun Jan  3 18:13:25 2027     launchd\n  321     1   501 example          ${Math.floor(used / 60)}:${(used % 60).toFixed(2).padStart(5, '0')} Sun Jan  3 18:20:00 2027     Example App\n`
    }
    if (question === 'top 5' || question === 'top 120') return `\u0001${['top Processes: 2 total, 2 running', 'top ', 'top PID    MEM    POWER', 'top 321    300M   0.0', 'top 1      20M    0.0'].join('\n')}`
    return ''
  }, over)
}

/** One with an Intel processor and a GPU of AMD beside the processor's own, which `ioreg` writes more than once. */
export function intelMacHost(clock?: { at: number }, over: Record<string, string | null> = {}) {
  return macHost(clock, {
    'helper temps': '\u0001temps {"TC1C":61.5,"TGDD":48,"PCPT":24.5}',
    '/usr/sbin/sysctl -n hw.logicalcpu': `4\n34359738368\n{ sec = ${BOOTED}, usec = 0 } Sun Jan  3 18:13:20 2027\n${INTEL_CPU}\n`,
    '/usr/sbin/sysctl -n kern.osproductversion': '15.7.1\niMac99,1\n34359738368\n',
    '/usr/sbin/ioreg -r -d 1 -w 0 -c IOAccelerator': accelerator(AMD, '0x100000a01', AMD_SAYS) + accelerator(AMD, '0x100000a01', { ...AMD_SAYS, 'Device Utilization %': 30 }) + accelerator('IntelAccelerator', '0x100000a02', INTEL_SAYS),
    ...over
  }, { name: '', gpus: '{"0x100000a01":"AMD Radeon Pro Example\\u0000","0x100000a02":"Intel Example Graphics\\u0000"}', modules: macModules() })
}
