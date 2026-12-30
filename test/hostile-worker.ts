// What hostile.test.ts runs in a thread of its own, which it can end: a reader that takes hours over
// an answer does not let go of the thread it is in. It says what it is about to do, and what is wrong
// with it.
import { isDeepStrictEqual } from 'node:util'
import { parentPort, workerData } from 'node:worker_threads'
import { coreHistory } from '../dashboard/src/data/cores.ts'
import { BEACON_PREFIX, encodeBeacon } from '../src/beacon.ts'
import { speedCountOf } from '../src/cpu-speed.ts'
import { record } from '../src/parse.ts'
import { modelOf, saidOf, makerOf, memoryTypeOf, isBuiltIn } from '../src/about.ts'
import { parseIpAddr, parseNwi } from '../src/addresses.ts'
import { coreGroupsFrom } from '../src/core-groups.ts'
import { CORE_STEP_MS, CoreRing } from '../src/core-history.ts'
import { HISTORY_WINDOW_MS } from '../src/history.ts'
import { parseOsRelease, parseUdevMemory, windowsOfWsl } from '../src/linux-about.ts'
import { parseCpus } from '../src/linux-cpus.ts'
import { commName, exeName, parseBootTime, parsePasswd, parseProcStat, parseStatm, parseUptimeTicks, programName } from '../src/linux-processes.ts'
import * as linux from '../src/linux-system.ts'
import { parseNvidiaSmi, pciPlace } from '../src/nvidia-smi.ts'
import { parseMacIs, parseMacMemory, parseMacModules } from '../src/mac-about.ts'
import { parseSysctl, parseVmStat } from '../src/mac-memory.ts'
import * as mac from '../src/mac-system.ts'
import type { MachineView } from '../src/model.ts'
import { FleetPoller, type PollerDeps } from '../src/poller.ts'
import { encodeProcessLine } from '../src/process-line.ts'
import { oneLineName, parseCpuTime, parsePs, parseTopMem, parseTopSample, processName } from '../src/processes.ts'
import { readSettings } from '../src/settings.ts'
import * as host from '../src/ssh-host.ts'
import { PATIENCE, SshConnection, sshReader, type RemoteReader } from '../src/ssh.ts'
import { parseOnce as parseWindowsOnce, parseOs, windowsReader } from '../src/ssh-windows.ts'
import { parseWindowsAbout } from '../src/win-about.ts'
import { HOST_START_MS, PowerShellHost } from '../src/win-host.ts'
import { parseProcAnswer, windowsProcessName } from '../src/win-processes.ts'
import * as win from '../src/win-system.ts'
import { parseDistros, parseRunning } from '../src/wsl.ts'
import { wslIdOf } from '../src/wsl-id.ts'
import { ageIn } from '../src/wsl-reader.ts'
import { computer, FakeSsh, guestReading, INTEL_MAC, intelMacHost, LINUX, LINUX_MODULES, linuxHost, type Answers, linuxNow, MAC, MAC_MEMORY, macHost, macModules, pieceOf, reading, windowsHost, WSL } from './fake-hosts.ts'
import { diagnosticsFor, envelope, FakeCli, FakeTime, fixtureText, growsTooFast, inStoppedTime, isEnvList, localSample, macMemory, machineOf, okResult, onScreen } from './helpers.ts'

type Part = 'parsers' | 'more parsers' | 'connection' | 'times' | 'linux' | 'wsl' | 'windows' | 'guest' | 'mac' | 'intel mac'
const part = workerData as Part
/** What it is on now; and at the end, or in the middle, what is wrong with it if something is. */
const tell = (what: string, wrong?: string): void => parentPort!.postMessage({ what, wrong })
const done = (what: string, wrong?: string): void => parentPort!.postMessage({ what, wrong, done: true })

const M2 = mac.smcKeysFor('Apple M2')!
const macSays = (question: string): string => macHost().answers(question)!.replace(/^\u0001/, '')
const linuxSays = (question: string): string => linuxHost({ up: 1_000 }).answers(question)!.replace(/^\u0001/, '')
const files = (text: string): host.HostFiles => new host.HostFiles(text)
const windowsSays = (question: string): string => String(windowsHost({ up: 9_000 }).answers(question))
/** What is read of an answer of the Windows of a WSL, which is JSON: with the text as it is, and in the place of what it says
 *  of each thing. */
const inJson = (question: string, read: (answer: unknown) => unknown): [sample: string, read: (text: string) => unknown] => {
  const usual: unknown = JSON.parse(windowsSays(question))
  const withText = (value: unknown, text: string): unknown => {
    if (Array.isArray(value)) return value.map((one) => withText(one, text))
    if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, withText(one, text)]))
    return typeof value === 'string' ? text : value
  }
  return ['Example 12:3 (C:\\one)', (text) => [read(text), read(withText(usual, text)), read(Array.from({ length: text.length / 10 }, () => usual)), read(Object.fromEntries(Object.keys(record(usual)).map((key) => [key, text])))]]
}

/** Everything that reads what a host says, with something it understands. */
const PARSERS: Record<string, [sample: string, read: (text: string) => unknown]> = {
  hostFor: [LINUX, (text) => host.hostFor(text)],
  HostFiles: [linuxSays('gpu'), (text) => [files(text).dir('/sys/class/drm'), files(text).file('/sys/class/drm/card0/device/gpu_busy_percent')]],
  'HostFiles, as grep has them': [linuxNow(1_000), (text) => files(text).file('/proc/stat')],
  parseCpus: ['cpu  1 2 3 4 5 6 7 8\ncpu0 100 0 20 300 0 1 0 0 0 0\nintr 5', (text) => parseCpus(text, 'x')],
  parseProcessLine: ['77 (Web Content) R 1 500 0 9000 1000 300 900 300 50', (text) => host.parseProcessLine(text)],
  parseWho: [linuxSays('who 1 77'), (text) => host.parseWho(text)],
  parseDf: [linuxSays('df /'), (text) => host.parseDf(text)],
  parseOnce: [linuxSays('once'), (text) => host.parseOnce(text)],
  parseMacNow: [macSays('helper now'), (text) => host.parseMacNow(text)],
  meminfoBytes: ['MemTotal:       16000000 kB\nSwapFree:   5 kB', (text) => linux.meminfoBytes(text, 'SwapFree')],
  parseProcNetRoute: [files(linuxSays('route')).file('/proc/net/route')!, linux.parseProcNetRoute],
  parseProcNetIpv6Route: [fixtureText('linux-net-ipv6-route.txt').split('\n').slice(0, 2).join('\n'), linux.parseProcNetIpv6Route],
  parseProcNetDev: ['  eth0: 1000 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0', (text) => linux.parseProcNetDev(text, 'eth0')],
  parseDiskstats: ['   8       0 sda 100 0 200 0 100 0 400 0 0 0 0', (text) => linux.parseDiskstats(text, new Set(['sda']))],
  physicalDisks: ['sda nvme0n1 cciss!c0d0', (text) => linux.physicalDisks(text.split(' '))],
  parseGpuBusyPercent: ['12\n', linux.parseGpuBusyPercent],
  parseNvidiaSmi: ['12, 45, 30.50, 1024, 8192, Example GPU 9000, 00000000:01:00.0', (text) => [parseNvidiaSmi(text), pciPlace(text)]],
  parseHostTemp: ['cpu 61 energy 100000 5000 speed 700 800 4500', (text) => [linux.parseHostTemp(text), linux.parseHostEnergy(text), linux.parseHostSpeed(text)]],
  parseMilliC: ['51000\n', linux.parseMilliC],
  hwmonTemps: ['Package id 0', (text) => linux.hwmonTemps([{ name: 'coretemp', inputs: [{ label: text, milli: '51000' }] }, { name: text, inputs: [{ label: null, milli: text }] }])],
  isCpuZone: ['cpu0-thermal', (text) => [linux.isCpuZone(text), linux.isRuntimeSuspended(text)]],
  parsePowerSupplies: ['Discharging', (text) => linux.parsePowerSupplies([{ type: 'Battery', status: text, capacity: text, energy_now: text, current_now: text, voltage_now: text, cycle_count: text }, { type: text, online: text }])],
  linuxVolumePlaces: ['20 1 8:2 / /data\\040one rw - ext4 /dev/sda2 rw\n21 1 0:44 / /tank rw - zfs tank rw', (text) => linux.linuxVolumePlaces(text, '/')],
  parseZfsList: ['tank\t1000\t2000', linux.parseZfsList],
  parseProcStat: [fixtureText('linux-stat-web-content.txt'), parseProcStat],
  parseStatm: ['90000 5000 1800 200 0 5000 0\n', parseStatm],
  parsePasswd: [linuxSays('users'), parsePasswd],
  parseBootTime: ['cpu 1\nbtime 1799990000\n', parseBootTime],
  parseUptimeTicks: ['1000.25 1.00', parseUptimeTicks],
  exeName: ['/opt/example/firefox (deleted)', (text) => [exeName(text), commName(text)]],
  programName: ['2.1.0', (text) => [programName(text, 'x'), programName('2.1.0', text)]],
  parseDefaultRoute: [macSays('/sbin/route'), mac.parseDefaultRoute],
  parseNetstat: [macSays('/usr/sbin/netstat'), (text) => mac.parseNetstat(text, 'en0')],
  parseDiskStats: [macSays('IOBlockStorageDriver'), mac.parseDiskStats],
  parseGpus: [macSays('IOAccelerator'), mac.parseGpus],
  'parseGpus, one of AMD': ['+-o AMDX <class AMDX, id 0x1>\n "AGCInfo" = {"poweredOffByAGC"=No}\n "PerformanceStatistics" = {"Temperature(C)"=51,"inUseVidMemoryBytes"=1}', mac.parseGpus],
  parseGpuNames: ['{"0x100000a01":"AMD Radeon Pro Example"}', mac.parseGpuNames],
  parseMacWatts: ['{"PCPT":24.5}', (text) => mac.parseMacWatts(text, mac.SMC_KEYS.intel!)],
  parseMacTemps: ['{"Tp1h":61.5,"Tg0f":48}', (text) => mac.parseMacTemps(text, M2)],
  parsePmset: [macSays('/usr/bin/pmset'), mac.parsePmset],
  'parsePmset, a short one': ["Now drawing from 'AC Power'\n -InternalBattery-0\t0%;;", mac.parsePmset],
  parseMacBattery: [macSays('helper battery').replace('battery ', ''), mac.parseMacBattery],
  parseMacMounts: [macSays('/sbin/mount'), (text) => mac.macVolumePlaces(mac.parseMacMounts(text), 'Example HD')],
  interfaceLabel: ['Ethernet 3', (text) => [mac.interfaceLabel(text), mac.isInterfaceName(text), linux.isLinuxInterfaceName(text)]],
  parseVmStat: [fixtureText('vm_stat-16k.txt'), parseVmStat],
  parseSysctl: [macSays('/usr/sbin/sysctl -n hw.memsize'), parseSysctl],
  parsePs: [macSays('/bin/ps'), parsePs],
  processName: ['Example App', (text) => [processName(text), oneLineName(text, 128)]],
  parseCpuTime: ['1-02:03:04.55', parseCpuTime],
  parseTopSample: ['Processes: 2 total\n\nPID    MEM    POWER\n321    300M   0.0', parseTopSample],
  parseTopMem: ['300.5M+', parseTopMem],
  coreGroupsFrom: ['2\n2\n', (text) => coreGroupsFrom(text, 4)],
  parseOsRelease: ['NAME="x"\nPRETTY_NAME="Example \\"Linux\\" 12"\n', parseOsRelease],
  parseUdevMemory: [LINUX_MODULES, parseUdevMemory],
  windowsOfWsl: [pieceOf('about 0', { x: 0, f: { board: 'X' } }), (text) => windowsOfWsl(async () => text)],
  parseMacIs: ['27.2\nMac14,2\n17179869184\n', parseMacIs],
  parseMacMemory: [MAC_MEMORY, (text) => parseMacMemory(text, 2 ** 34)],
  parseMacModules: [macModules(), (text) => parseMacModules(text, 2 ** 35)],
  parseOs: inJson('os', parseOs),
  'parseOnce, of a Windows': inJson('once', parseWindowsOnce),
  parseNetAnswer: inJson('net', (answer) => [win.parseNetAnswer(answer), win.parseDiskAnswer(answer)]),
  parseGpuAnswer: inJson('gpu', win.parseGpuAnswer),
  parseTempAnswer: inJson('temp', (answer) => [win.parseTempAnswer(answer), win.parsePowAnswer(answer), win.parseVmsAnswer(answer), speedCountOf(answer)]),
  parseMemAnswer: inJson('mem', win.parseMemAnswer),
  parseBatteryAnswer: inJson('bat', (answer) => [win.parseBatteryAnswer(answer), win.minutesAtRate(answer, 'charging')]),
  parseVolAnswer: inJson('vol', (answer) => win.parseVolAnswer(answer, 'C:\\')),
  parseProcAnswer: inJson('proc', parseProcAnswer),
  windowsProcessName: ['example#1', (text) => [windowsProcessName(text, 42), windowsProcessName(`example_${text}`, 42)]],
  parseWindowsAbout: [windowsSays('pc'), parseWindowsAbout],
  'parseWindowsAbout, once it has been taken apart': inJson('pc', (answer) => parseWindowsAbout(JSON.stringify(answer))),
  modelOf: ['Example Technology Co., Ltd. 0x80CE', (text) => modelOf({ maker: text, product: text, version: text, boardMaker: text, board: text, enclosure: text })],
  saidOf: ['To be filled by O.E.M.', (text) => [saidOf(text, 64), makerOf(text), memoryTypeOf(text), isBuiltIn(null, text)]],
  parseIpAddr: [linuxSays('addresses'), parseIpAddr],
  parseNwi: [macSays('/usr/sbin/scutil --nwi'), parseNwi],
  parseRunning: ['Ubuntu\r\nDebian-12\r\n', parseRunning],
  parseDistros: ['Ubuntu-24.04', (text) => parseDistros([{ i: text, n: 'x', f: 8, s: 1 }, { i: '{6f0f4e8a-0000-4000-8000-000000000001}', n: text, f: 8, s: 1 }])],
  ageIn: [linuxSays('born'), (text) => ageIn({ text, status: 0 })],
  wslIdOf: ['0b0f4e8a-0000-4000-8000-00000000b007', (text) => [wslIdOf(text, 'pid:[4000000007]'), wslIdOf('0b0f4e8a-0000-4000-8000-00000000b007', text)]]
}

/** `sample` with a long run of something at each place where one kind of letter gives way to
 *  another, and with what follows as it was, not at all or only its end: what makes a reader that
 *  tries every way of understanding a text try them all. */
function* stretched(sample: string): Generator<(size: number) => string> {
  const kind = (letter: string | undefined): string => (letter === undefined ? '' : /\d/.test(letter) ? '0' : /[a-z]/i.test(letter) ? 'a' : letter)
  const places = [...sample].flatMap((letter, i) => (kind(letter) !== kind(sample[i - 1]) ? [i] : [])).concat(sample.length)
  const every = Math.ceil(places.length / 24)
  for (const at of places.filter((_, i) => i % every === 0)) {
    const runs = new Set([' ', '\n', '0', '\n\t', sample[at - 1] ?? '', sample.slice(at, at + 2), sample.slice(at, at + 5), sample.slice(at, at + 20)])
    runs.delete('')
    for (const run of runs) {
      const long = (size: number): string => sample.slice(0, at) + run.repeat(Math.ceil(size / run.length))
      yield (size) => long(size) + sample.slice(at)
      // \r ends a line for some expressions and not for others.
      yield (size) => `${long(size)}\u0000\r`
      yield (size) => long(size) + sample.trimEnd().at(-1)
    }
  }
}

/** One of every two of them, so that two threads share the work. */
async function parsers(half: number): Promise<void> {
  for (const [name, [sample, read]] of Object.entries(PARSERS).filter((_, i) => i % 2 === half)) {
    tell(name)
    const all: { text: (size: number) => string; ms: number }[] = []
    // By the clock: what a thread has worked comes in steps too large for this on Windows, and it is only to choose.
    for (const text of stretched(sample)) {
      const from = performance.now()
      await read(text(15_000))
      all.push({ text, ms: performance.now() - from })
    }
    // What grows too fast is already among the slowest by then.
    let wrong: string | undefined
    for (const { text } of all.sort((a, b) => b.ms - a.ms).slice(0, 5)) {
      tell(name)
      // Within the 64 KB that some take at most.
      wrong ??= await growsTooFast((size) => read(text(size)), 64_000)
    }
    done(name, wrong)
  }
}

/** The bytes of a connection, cut and mixed in every way that could cost more than they are: as much
 *  as comes at once, or an answer that comes little by little. */
async function connection(): Promise<void> {
  const AT_ONCE = 64_000
  const cases: Record<string, [size: number, bytes: (mark: string, size: number) => string[]]> = {
    'frames that never end': [AT_ONCE, (mark, size) => [`\u0001${mark} x`.repeat(size / 21)]],
    'frames that never begin': [AT_ONCE, (_, size) => ['\u0002'.repeat(size)]],
    'closing lines that are not': [AT_ONCE, (mark, size) => [`\n${mark} `.repeat(size / 20)]],
    'an answer in small pieces': [800_000, (_, size) => Array.from({ length: size / 25 }, () => 'x'.repeat(25))],
    'a line of PowerShell that never ends': [800_000, (_, size) => Array.from({ length: size / 25 }, () => 'x'.repeat(25))],
    'lines of PowerShell that are no answers': [AT_ONCE, (_, size) => ['1 {}\n'.repeat(size / 5)]],
    'a greeting that does not come': [40_000, (_, size) => Array.from({ length: size }, () => '\n')]
  }
  for (const [name, [size, bytes]] of Object.entries(cases)) {
    tell(name)
    done(name, await growsTooFast(async (size) => {
      const ssh = new FakeSsh()
      if (name.includes('PowerShell')) {
        const host = new PowerShellHost({ platform: 'win32', timers: new FakeTime(), spawn: () => ssh.child })
        void host.request('mem', HOST_START_MS)
        for (const piece of bytes('', size)) ssh.stdout.emit('data', piece)
        return host.stop()
      }
      const talk = new SshConnection(ssh.child, () => undefined, () => undefined)
      if (!name.startsWith('a greeting')) await ssh.greet(talk.mark)
      void talk.ask('now', { max: 2 * size }).catch(() => undefined)
      for (const piece of bytes(talk.mark, size)) ssh.stdout.emit('data', piece)
      talk.end(new Error('done'))
    }, size))
  }
}

/** What a host could answer to anything, of some `size`. Null: it never does. */
const ANSWERS: Record<string, (size: number) => string | null> = {
  nothing: () => '',
  'new lines': (size) => '\n'.repeat(size),
  'a line that never ends': (size) => 'a'.repeat(size),
  digits: (size) => '9'.repeat(size),
  'spaces and tabs': (size) => ' \t'.repeat(size / 2),
  'files with no end': (size) => '=/sys/class/hwmon/hwmon1/name\tcoretemp\n/proc/stat:cpu0 9 9 9 9 9 9 9\n'.repeat(size / 70),
  'a file each time': (size) => Array.from({ length: size / 25 }, (_, i) => `=/sys/block/x${i}\t${i}`).join('\n'),
  'what is not text': (size) => '\u0000\u0001\u0002\u00ff\ud800'.repeat(size / 5),
  JSON: (size) => '['.repeat(size),
  'nothing, ever': () => null
}

/** Every question of a kind of host answered with each of those, and the rest as it should be:
 *  whatever comes, a reading ends, and its addresses, and one of another host does not wait for it. */
async function hostile(kind: string, about: string, make: (over: Record<string, string | null>) => { asked: string[]; answers: Answers }, read: (answers: Answers, about: string) => { reader: RemoteReader } = reading): Promise<void> {
  await inStoppedTime(async ({ pass }) => {
    const usual = make({})
    const once = read(usual.answers, about)
    await Promise.all([once.reader.read(true, onScreen()).then(() => once.reader.adapters()), pass(1_000)])
    once.reader.close()
    // A program with what it is asked, and of anything else its first word.
    const asked = new Set(usual.asked.map((question) => (question.startsWith('/') ? question : question.split(' ').slice(0, question.startsWith('helper') ? 2 : 1).join(' '))))
    asked.delete('stay')
    asked.delete('top')
    for (const question of asked) {
      const what = `${kind}, ${question.split(' ').slice(0, 3).join(' ')}`
      tell(what)
      done(what, await growsTooFast(async (size) => {
        const readers = Object.values(ANSWERS).map((answer) => {
          const text = answer(size)
          return read(make({ [question]: question.startsWith('helper') && text !== null ? `\u0001${text.replaceAll('\n', ' ')}` : text }).answers, about).reader
        })
        const well = reading(linuxHost({ up: 1_000 }).answers).reader
        let left = readers.length
        for (const reader of readers) void reader.read(true, onScreen()).catch(() => undefined).then(() => reader.adapters()).then(() => (left -= 1))
        let waits = true
        void well.read(false).then(() => (waits = false))
        await pass(100)
        if (waits) tell(what, 'another host waits for it')
        // A whole reading, and more.
        await pass(PATIENCE.readMs + 1_000, 500)
        if (left > 0) tell(what, `${left} readings do not end`)
        for (const reader of [...readers, well]) reader.close()
      }, 200_000, 500))
    }
  })
}

/** The same of each thing that the Windows of a WSL is asked, and of its WSL. Neither the readings of the WSL nor those of
 *  another host wait for it, and a reading of the Windows ends too. */
async function hostileWindows(): Promise<void> {
  await inStoppedTime(async ({ pass }) => {
    const read = (windows: Answers) => {
      const wsl = sshReader({ alias: 'build-box' }, null, { start: computer({ windows, starts: 50 }).start })
      return { wsl, windows: windowsReader(wsl) }
    }
    const usual = windowsHost({ up: 9_000 })
    const once = read(usual.answers)
    for (const one of [once.wsl, once.windows]) void one.read(true, onScreen()).catch(() => undefined)
    await pass(3_000)
    for (const one of [once.wsl, once.windows]) one.close()
    const asked = new Set(usual.asked)
    if (asked.size < 13) tell('the Windows of a WSL', `it is only asked ${[...asked].join()}`)
    for (const question of asked) {
      const what = `the Windows of a WSL, ${question}`
      tell(what)
      done(what, await growsTooFast(async (size) => {
        const readers = Object.values(ANSWERS).map((answer) => read(windowsHost({ up: 9_000 }, { [question]: answer(size)?.replaceAll('\n', '\r\n') ?? null }).answers))
        let [left, waits] = [readers.length, readers.length]
        for (const { wsl, windows } of readers) {
          void windows.read(true, onScreen()).catch(() => undefined).then(() => (left -= 1))
          void wsl.read(true, onScreen()).then(() => (waits -= 1), () => undefined)
        }
        await pass(1_000)
        if (waits > 0) tell(what, `${waits} readings of its WSL wait for it, or fail`)
        // What is asked of it for the first time has 20 s, and there are several.
        await pass(60_000, 500)
        if (left > 0) tell(what, `${left} readings do not end`)
        for (const { wsl, windows } of readers) for (const one of [wsl, windows]) one.close()
      }, 200_000, 500))
    }
  })
}

const NOW = 1_800_000_000_000
/** Its clock runs an hour ahead. */
const SKEW = 3_600_000
/** Times a host may say, as they are written: JSON has no infinity, and yet it can be written. The
 *  first ones are no time at all, and the others are not from the half hour that is kept. */
const NO_TIMES = ['1e999', '-1e999', '1e300', '-1e300', '1e20', '-1e20', '1e16', '-1e13', '-1']
const OTHER_TIMES = ['0', '1000', String(NOW + SKEW - HISTORY_WINDOW_MS - 1), String(NOW + SKEW + 1), '9e12']

type Logged = { ts: string; line: string }
const beacon = (seq: number, t: string, cores = 2): string =>
  encodeBeacon(localSample({ t: 77, platform: 'darwin', macMemory: macMemory(), cpu: { total: seq % 100, perCore: new Array<number>(cores).fill(seq % 100) } }), { run: 'run', seq, intervalMs: 5_000, processes: true })!.replace('"t":77,', `"t":${t},`)
const list = (seq: number, t: string): string =>
  encodeProcessLine({ takenAt: 77, rows: [{ pid: 5, ppid: 1, name: 'one', user: null, cpu: 1, mem: 2 ** 20, energy: null, start: null }], total: 1, cpuWindowMs: null, memAgeMs: null, energyWindowMs: null }, { run: 'run', seq, intervalMs: 30_000 })!.replace('"t":77,', `"t":${t},`)
/** A log with a beacon every 5 s, of two cores, whose sequences leave room for others between them:
 *  60 of them up to now, and those after. */
const goodLog = (length = 60): Logged[] => Array.from({ length }, (_, i) => {
  const t = String(NOW + SKEW - (60 - i) * 5_000 + 4_000)
  return { ts: t, line: beacon((i + 1) * 10, t) }
})

/** What a whole poller has of a host after reading it, by its log or over SSH, as often as there are
 *  answers, 20 s apart. `collected` is the time it says in its diagnostics with each of them. */
async function read(answers: Logged[][], { ssh = false, collected = [] as (string | null)[] } = {}) {
  const time = new FakeTime(NOW)
  let turn = 0
  const cli = new FakeCli(time, (args) => {
    if (isEnvList(args)) return okResult(envelope({ environments: [{ id: 'env-a', name: 'A', runtimeId: 'rt-a' }] }), 0)
    if (args[0] === 'diagnostics') {
      const said = (machineOf(args) === 'env-a' && collected[turn]) || time.now() + SKEW
      return okResult(diagnosticsFor({ collectedAt: 77 }).replace('"collectedAt":77', `"collectedAt":${said}`), 0)
    }
    if (args[1] === 'list') return okResult(envelope({ plugins: [{ pluginKey: 'local.fleetstats', status: 'running' }] }), 0)
    if (args[1] === 'logs') return okResult(`{"ok":true,"result":{"lines":[${answers[turn]!.map(({ ts, line }) => `{"ts":${ts},"line":${JSON.stringify(line)}}`).join()}]}}`, 0)
    return okResult(envelope(null), 0)
  })
  const judged: unknown[] = []
  const readers: PollerDeps['ssh'] = ssh ? new Map([['env-a', { read: async () => answers[turn]!, close: () => {} }]]) : undefined
  const poller = new FleetPoller({ ssh: readers, run: cli.run, now: time.now, localSample: () => null, localName: () => 'desk', pluginIds: ['fleetstats'], onMemoryReading: (one) => judged.push(one) }, readSettings({}))
  for (; turn < answers.length; turn += 1) {
    if (turn > 0) time.advance(20_000)
    await poller.runOnce()
  }
  const { history, state } = poller.entries().find((entry) => entry.state.id === 'env-a')!
  return { cores: poller.coresOf('env-a'), history: history.all(), state, judged, processes: poller.processLineOf('env-a') }
}

/** Times that are none, or are not from now, wherever a host can say one: each reading ends, and what
 *  there is of the good ones is the same as without them. */
async function times(): Promise<void> {
  /** Which of these is not the same in both. */
  const differs = <T extends object>(got: T, wanted: T, ...keys: (keyof T & string)[]): string | undefined => {
    const wrong = keys.find((key) => !isDeepStrictEqual(got[key], wanted[key]))
    return wrong && `${wrong}: ${JSON.stringify(got[wrong])?.slice(0, 300)}`
  }
  const check = async (what: string, run: () => Promise<string | undefined> | string | undefined): Promise<void> => {
    tell(what)
    done(what, await run())
  }
  const usual = await read([goodLog()])
  const later = await read([goodLog(), goodLog(64), goodLog(68)])
  if (usual.cores?.count !== 2 || usual.history.length < 50 || usual.judged.length < 3) tell('a good log', 'it is not read')

  for (const t of [...NO_TIMES, ...OTHER_TIMES]) {
    // Two in a row are near enough for the time between them to be filled. It is the further from now.
    const other = Number(t) + (Number(t) > NOW + SKEW ? 131_072 : -131_072)
    const next = Number.isFinite(other) ? String(other) : t
    await check(`beacons logged at ${t}`, async () => {
      const log = goodLog()
      for (const at of [40, 20, 0]) log.splice(at, 0, ...[t, next, t].map((one, k) => ({ ts: one, line: beacon(at * 10 + 1 + k, one, 3) })))
      return differs(await read([log]), usual, 'cores', 'history')
    })
    await check(`good beacons that Orca says it logged at ${t}`, async () => {
      const log = goodLog()
      for (const at of [10, 57, 58]) log[at]!.ts = t
      return differs(await read([log]), usual, 'cores', 'history', 'judged')
    })
    await check(`processes listed at ${t}`, async () => {
      const got = await read([[...goodLog(), { ts: t, line: list(1, t) }]])
      const taken = got.processes?.takenAt
      const right = NO_TIMES.includes(t) ? taken === undefined : taken !== undefined && taken <= NOW && taken >= NOW - 24 * 3_600_000
      return right ? differs(got, usual, 'cores', 'history') : `taken at ${taken}`
    })
    await check(`diagnostics collected at ${t}`, async () => {
      const got = await read([goodLog(), goodLog(64), goodLog(68)], { collected: [null, t, t] })
      // With the others its clock has been set, and its log is of another time until they are read again.
      if (NO_TIMES.includes(t)) return differs(got, later, 'cores', 'history')
      return differs({ history: got.history.slice(0, usual.history.length) }, { history: usual.history }, 'history')
    })
    await check(`a host whose every time is ${t}`, async () => void (await read([[t, next, t].map((one, k) => ({ ts: one, line: beacon(k + 1, one) }))], { collected: [t, t, t] })))
    await check(`an answer over SSH at ${t}`, async () => {
      const good = (seq: number): Logged => ({ ts: '0', line: beacon(seq, String(NOW + SKEW + seq)) })
      const { cores, history } = await read([[good(1)], [{ ts: t, line: beacon(2, t) }], [good(3)]], { ssh: true })
      const ring = new CoreRing(2)
      ring.take(cores!)
      const kept = [ring.read(NOW - CORE_STEP_MS)?.[0], ring.last, history[0]?.t, history.at(-1)?.t]
      return differs({ kept }, { kept: [1, NOW + 40_000, NOW, NOW + 40_000] }, 'kept')
    })
  }
  await check('one that says it is of the newest log', async () => {
    // The last ones say no time: those before are the newest.
    return differs(await read([[...goodLog(), ...NO_TIMES.map((t, k) => ({ ts: t, line: beacon(900 + k, t, 3) }))]]), usual, 'cores', 'history', 'state')
  })

  await check('a beacon from another moment of the half hour', async () => {
    const log = goodLog()
    log[30]!.line = beacon(310, String(NOW + SKEW - 1_500))
    const [got, wanted] = [atob((await read([log])).cores!.loads), atob(usual.cores!.loads)]
    // Its own is missing, and the last has some of it.
    const lost = [...wanted].filter((load, i) => load !== got[i]).length / 2
    return lost > 3 ? `${lost} stretches are lost` : undefined
  })
  await check('an older one, and with other cores', async () => {
    const log = goodLog(64)
    log.splice(61, 0, { ts: '0', line: beacon(611, String(NOW + SKEW - 60_000), 3) })
    return differs(await read([goodLog(), log, goodLog(68)]), later, 'cores')
  })

  const wrong = [Number.NaN, ...NO_TIMES.map(Number)]
  await check('the load of the cores, by itself', () => {
    const ring = new CoreRing(1)
    ring.add([10], NOW)
    const before = { kept: ring.pack() }
    for (const at of wrong) for (const near of [at - 131_072, at, at + 131_072]) ring.add([90], near)
    for (const at of wrong) for (const start of [at, NOW]) for (const count of [0, 1]) for (const last of [at, NOW]) {
      new CoreRing(count).take({ count, start, last, loads: btoa('abc') })
      ring.take({ count, start, last, loads: btoa('abc') })
    }
    return differs({ kept: ring.pack() }, before, 'kept')
  })
  await check('and in the panel', () => {
    const history = coreHistory()
    const view = (t: number): MachineView => ({ id: 'a', online: true, cpu: { perCore: [10] }, history: { t: [t] } }) as unknown as MachineView
    history.record([view(NOW)])
    for (const at of wrong) {
      history.record([view(at)])
      history.of('a')!.each()
    }
    history.record([view(9e12)])
    return differs({ loads: [...new Set(history.of('a')!.each()[0]!.v)] }, { loads: [10] }, 'loads')
  })
}

const parts: Record<Part, () => Promise<void>> = {
  parsers: () => parsers(0),
  'more parsers': () => parsers(1),
  connection,
  times,
  linux: () => hostile('a Linux host', LINUX, (over) => linuxHost({ up: 1_000 }, over)),
  // With no sensor of its own, so that its Windows is asked for the temperature.
  wsl: () => hostile('WSL', WSL, (over) => linuxHost({ up: 1_000 }, { temp: '', ...over })),
  windows: hostileWindows,
  guest: () => hostile('a WSL of this Windows', WSL, (over) => linuxHost({ up: 1_000 }, over), guestReading),
  mac: () => hostile('a Mac', MAC, (over) => macHost(undefined, over)),
  'intel mac': () => hostile('a Mac with Intel', INTEL_MAC, (over) => intelMacHost(undefined, over))
}
// From here on, what takes long is what is tried and not to load it.
tell('the start')
await parts[part]()
parentPort!.postMessage({ over: true })
