// What hostile.test.ts runs in a thread of its own, which it can end: a reader that takes hours over
// an answer does not let go of the thread it is in. It says what it is about to do, and how long
// each thing took.
import { parentPort, workerData } from 'node:worker_threads'
import { coreGroupsFrom } from '../src/core-groups.ts'
import { commName, exeName, parseBootTime, parsePasswd, parseProcStat, parseUptimeTicks } from '../src/linux-processes.ts'
import * as linux from '../src/linux-system.ts'
import { parseSysctl, parseVmStat } from '../src/mac-memory.ts'
import * as mac from '../src/mac-system.ts'
import { oneLineName, parseCpuTime, parsePs, parseTopMem, parseTopSample, processName } from '../src/processes.ts'
import * as host from '../src/ssh-host.ts'
import { SshConnection } from '../src/ssh.ts'
import { FakeSsh, LINUX, linuxHost, type Answers, linuxNow, MAC, macHost, reading, WSL } from './fake-hosts.ts'
import { fixtureText } from './helpers.ts'

type Part = 'parsers' | 'more parsers' | 'connection' | 'linux' | 'wsl' | 'mac'
const { part, after } = workerData as { part: Part; after: string | null }
const tell = (what: string, ms?: number): void => parentPort!.postMessage({ what, ms })
let reached = after === null
/** Whether `what` was done, or was what never ended, in the thread before this one. */
function before(what: string): boolean {
  if (reached) return false
  reached = what === after
  return true
}

const M2 = mac.smcKeysFor('Apple M2')!
const macSays = (question: string): string => macHost().answers(question)!.replace(/^\u0001/, '')
const linuxSays = (question: string): string => linuxHost({ up: 1_000 }).answers(question)!.replace(/^\u0001/, '')
const files = (text: string): host.HostFiles => new host.HostFiles(text)

/** Everything that reads what a host says, with something it understands. */
const PARSERS: Record<string, [sample: string, read: (text: string) => unknown]> = {
  hostFor: [LINUX, (text) => host.hostFor(text)],
  HostFiles: [linuxSays('gpu'), (text) => [files(text).dir('/sys/class/drm'), files(text).file('/sys/class/drm/card0/device/gpu_busy_percent')]],
  'HostFiles, as grep has them': [linuxNow(1_000), (text) => files(text).file('/proc/stat')],
  parseCpus: ['cpu  1 2 3 4 5 6 7 8\ncpu0 100 0 20 300 0 1 0 0 0 0\nintr 5', (text) => host.parseCpus(text, 'x')],
  parseProcessLine: ['77 (Web Content) R 1 500 0 9000 1000 300', (text) => host.parseProcessLine(text)],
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
  parseNvidiaSmi: ['12, 45, 30.50, 1024, 8192, Example GPU 9000', (text) => [linux.parseNvidiaSmi(text), linux.parseNvidiaSmiTemp(text), linux.parseNvidiaSmiPower(text), linux.parseNvidiaSmiCard(text)]],
  parseHostTemp: ['cpu 61 energy 100000 5000', (text) => [linux.parseHostTemp(text), linux.parseHostEnergy(text)]],
  parseMilliC: ['51000\n', linux.parseMilliC],
  hwmonTemps: ['Package id 0', (text) => linux.hwmonTemps([{ name: 'coretemp', inputs: [{ label: text, milli: '51000' }] }, { name: text, inputs: [{ label: null, milli: text }] }])],
  isCpuZone: ['cpu0-thermal', (text) => [linux.isCpuZone(text), linux.isRuntimeSuspended(text)]],
  parsePowerSupplies: ['Discharging', (text) => linux.parsePowerSupplies([{ type: 'Battery', status: text, capacity: text, energy_now: text }, { type: text, online: text }])],
  linuxVolumePlaces: ['20 1 8:2 / /data\\040one rw - ext4 /dev/sda2 rw\n21 1 0:44 / /tank rw - zfs tank rw', (text) => linux.linuxVolumePlaces(text, '/')],
  parseZfsList: ['tank\t1000\t2000', linux.parseZfsList],
  parseProcStat: [fixtureText('linux-stat-web-content.txt'), parseProcStat],
  parsePasswd: [linuxSays('users'), parsePasswd],
  parseBootTime: ['cpu 1\nbtime 1799990000\n', parseBootTime],
  parseUptimeTicks: ['1000.25 1.00', parseUptimeTicks],
  exeName: ['/opt/example/firefox (deleted)', (text) => [exeName(text), commName(text)]],
  parseDefaultRoute: [macSays('/sbin/route'), mac.parseDefaultRoute],
  parseNetstat: [macSays('/usr/sbin/netstat'), (text) => mac.parseNetstat(text, 'en0')],
  parseDiskStats: [macSays('IOBlockStorageDriver'), mac.parseDiskStats],
  parseGpu: [macSays('IOAccelerator'), mac.parseGpu],
  parseMacTemps: ['{"Tp1h":61.5,"Tg0f":48}', (text) => mac.parseMacTemps(text, M2)],
  parsePmset: [macSays('/usr/bin/pmset'), mac.parsePmset],
  'parsePmset, a short one': ["Now drawing from 'AC Power'\n -InternalBattery-0\t0%;;", mac.parsePmset],
  parseMacMounts: [macSays('/sbin/mount'), (text) => mac.macVolumePlaces(mac.parseMacMounts(text), 'Example HD')],
  interfaceLabel: ['Ethernet 3', (text) => [mac.interfaceLabel(text), mac.isInterfaceName(text), linux.isLinuxInterfaceName(text)]],
  parseVmStat: [fixtureText('vm_stat-16k.txt'), parseVmStat],
  parseSysctl: [macSays('/usr/sbin/sysctl -n hw.memsize'), parseSysctl],
  parsePs: [macSays('/bin/ps'), parsePs],
  processName: ['Example App', (text) => [processName(text), oneLineName(text, 128)]],
  parseCpuTime: ['1-02:03:04.55', parseCpuTime],
  parseTopSample: ['Processes: 2 total\n\nPID    MEM    POWER\n321    300M   0.0', parseTopSample],
  parseTopMem: ['300.5M+', parseTopMem],
  coreGroupsFrom: ['2\n2\n', (text) => coreGroupsFrom(text, 4)]
}

/** `sample` with a long run of something at each place where one kind of letter gives way to
 *  another, and with what follows as it was, not at all or only its end: what makes a reader that
 *  tries every way of understanding a text try them all. */
function* stretched(sample: string, size: number): Generator<string> {
  const kind = (letter: string | undefined): string => (letter === undefined ? '' : /\d/.test(letter) ? '0' : /[a-z]/i.test(letter) ? 'a' : letter)
  const places = [...sample].flatMap((letter, i) => (kind(letter) !== kind(sample[i - 1]) ? [i] : [])).concat(sample.length)
  const every = Math.ceil(places.length / (size > 100_000 ? 8 : 20))
  for (const at of places.filter((_, i) => i % every === 0)) {
    const runs = new Set([' ', '\n', '0', '\n\t', sample[at - 1] ?? '', sample.slice(at, at + 2), sample.slice(at, at + 5), sample.slice(at, at + 20)])
    runs.delete('')
    for (const run of runs) {
      const long = run.repeat(Math.ceil(size / run.length))
      yield sample.slice(0, at) + long + sample.slice(at)
      // \r ends a line for some expressions and not for others.
      yield `${sample.slice(0, at)}${long}\u0000\r`
      yield `${sample.slice(0, at)}${long}${sample.trimEnd().at(-1)}`
    }
  }
}

function* every(sample: string): Generator<string> {
  for (const size of [60_000, 250_000]) yield* stretched(sample, size)
}

/** One of every two of them, so that two threads share the work. */
function parsers(half: number): void {
  for (const [name, [sample, read]] of Object.entries(PARSERS).filter((_, i) => i % 2 === half)) {
    if (before(name)) continue
    tell(name)
    read(sample)
    let slowest = 0
    let told = performance.now()
    // Some take no more than 64 KB, and what is quick with that may not be with what others take.
    for (const text of every(sample)) {
      if (performance.now() - told > 1_000) {
        tell(name)
        told = performance.now()
      }
      let took = Number.POSITIVE_INFINITY
      // The best of three: this computer may be doing something else.
      for (let i = 0; i < 3 && took > 100; i += 1) {
        const started = performance.now()
        read(text)
        took = Math.min(took, performance.now() - started)
      }
      slowest = Math.max(slowest, took)
    }
    tell(name, slowest)
  }
}

/** The bytes of a connection, cut and mixed in every way that could cost more than they are. */
async function connection(): Promise<void> {
  const size = 1_000_000
  const cases: Record<string, (mark: string) => string[]> = {
    'frames that never end': (mark) => Array.from({ length: size / 50_000 }, () => `\u0001${mark} x`.repeat(50_000 / 21)),
    'frames that never begin': () => Array.from({ length: size / 50_000 }, () => '\u0002'.repeat(50_000)),
    'an answer in small pieces': () => Array.from({ length: 40_000 }, () => 'x'.repeat(25)),
    'closing lines that are not': (mark) => Array.from({ length: size / 50_000 }, () => `\n${mark} `.repeat(50_000 / 20)),
    'a greeting that does not come': () => Array.from({ length: 60_000 }, () => '\n')
  }
  for (const [name, bytes] of Object.entries(cases)) {
    if (before(name)) continue
    tell(name)
    const ssh = new FakeSsh()
    const talk = new SshConnection(ssh.child, () => undefined, () => undefined)
    if (!name.startsWith('a greeting')) await ssh.say(`\n${talk.mark} hello ${LINUX}\n\n${talk.mark} 0\n`)
    void talk.ask('now', 2 * size).catch(() => undefined)
    const started = performance.now()
    for (const piece of bytes(talk.mark)) ssh.stdout.emit('data', piece)
    tell(name, performance.now() - started)
    talk.end(new Error('done'))
  }
}

const LONG = 200_000
/** What a host could answer to anything. */
const ANSWERS: Record<string, string | null> = {
  nothing: '',
  'new lines': '\n'.repeat(LONG),
  'a line that never ends': 'a'.repeat(LONG),
  digits: '9'.repeat(LONG),
  'spaces and tabs': ' \t'.repeat(LONG / 2),
  'files with no end': '=/sys/class/hwmon/hwmon1/name\tcoretemp\n/proc/stat:cpu0 9 9 9 9 9 9 9\n'.repeat(LONG / 70),
  'a file each time': Array.from({ length: LONG / 20 }, (_, i) => `=/sys/block/x${i}\t${i}`).join('\n'),
  'what is not text': '\u0000\u0001\u0002\u00ff\ud800'.repeat(LONG / 5),
  JSON: '['.repeat(LONG),
  'nothing, ever': null
}

/** Every question of a kind of host answered with each of those, and the rest as it should be:
 *  whatever comes, a reading ends, and one of another host does not wait for it. */
async function hostile(kind: string, about: string, make: (over: Record<string, string | null>) => { asked: string[]; answers: Answers }): Promise<void> {
  const well = reading(linuxHost({ up: 1_000 }).answers)
  const usual = make({})
  const once = reading(usual.answers, about)
  await once.reader.read(true, true)
  once.reader.close()
  // A program with what it is asked, and of anything else its first word.
  const asked = new Set(usual.asked.map((question) => (question.startsWith('/') ? question : question.split(' ').slice(0, question.startsWith('helper') ? 2 : 1).join(' '))))
  asked.delete('stay')
  asked.delete('top')
  for (const question of asked) {
    const what = `${kind}, ${question.split(' ').slice(0, 3).join(' ')}`
    if (before(what)) continue
    tell(what)
    const readers = Object.values(ANSWERS).map((text) => reading(make({ [question]: question.startsWith('helper') && text !== null ? `\u0001${text.replaceAll('\n', ' ')}` : text }).answers, about, { readMs: 200 }).reader)
    let slowest = 0
    for (let i = 0; i < 2; i += 1) {
      const started = performance.now()
      const theirs = readers.map((reader) => reader.read(true, true).catch(() => undefined))
      await well.reader.read(false)
      slowest = Math.max(slowest, performance.now() - started)
      await Promise.all(theirs)
    }
    for (const reader of readers) reader.close()
    tell(what, slowest)
  }
  well.reader.close()
}

const parts: Record<Part, () => void | Promise<void>> = {
  parsers: () => parsers(0),
  'more parsers': () => parsers(1),
  connection,
  linux: () => hostile('a Linux host', LINUX, (over) => linuxHost({ up: 1_000 }, over)),
  // Only what it is asked besides.
  wsl: () => hostile('WSL', WSL, (over) => linuxHost({ up: 1_000 }, { temp: '', ...over })),
  mac: () => hostile('a Mac', MAC, (over) => macHost(undefined, over))
}
// The limits of time of a reading do not keep a thread going by themselves.
const going = setInterval(() => undefined, 1_000)
await parts[part]()
clearInterval(going)
tell('done')
