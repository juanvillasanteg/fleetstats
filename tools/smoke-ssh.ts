// Reads this computer over SSH, as another would, for about 10 seconds: a real `ssh` to an `sshd`
// started here only for this, on a port of this computer that no other can reach, with keys and a
// configuration of its own in a folder that goes at the end. Yours are not touched. It says what
// comes, compares it with what this computer reads of itself without SSH, and exits 1 when
// something is missing or wrong. Then it connects as to a host that is written in the panel, with its port and
// its key, and makes the connection fail in each way it can, for what that `ssh` writes to be told apart
// (problemIn, src/ssh.ts). In a WSL that can start the programs of its Windows, that Windows is read through it too, and
// compared with what the same PowerShell says without SSH. On a busy computer it goes on until all
// has come: a figure that is late is not a wrong one.
//
//   node tools/smoke-ssh.ts
//   node tools/in-orca.ts tools/smoke-ssh.ts    in the program Orca runs the plugin in, with a `node` on the
//                                               PATH that is Node itself, and not a script that starts it
//
// For Linux and Macs, which is what can be read. It needs `sshd`, which both have or can install.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createConnection, createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { aboutRunBounded } from '../src/about.ts'
import { ownAdapters } from '../src/addresses.ts'
import { decodeBeacon } from '../src/beacon.ts'
import { readCpuName } from '../src/cpu-name.ts'
import { readLinuxAbout } from '../src/linux-about.ts'
import { pidsOf } from '../src/linux-processes.ts'
import { createWslHostTemp, isWslRelease, LinuxSystemReader, linuxSystemRunBounded, WSL_POWERSHELL_PATH } from '../src/linux-system.ts'
import { isAppleChip, readMacAbout } from '../src/mac-about.ts'
import { MacSystemReader, SYSTEM_CADENCE, systemRunBounded } from '../src/mac-system.ts'
import type { Adapter, MacSystem, NetCount, SshTo } from '../src/model.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { NOT_THERE, parseOnce, parseOs, WINDOWS_HOST_SCRIPT, windowsReader } from '../src/ssh-windows.ts'
import { problemOf, sshReader, startSsh, type StartSsh } from '../src/ssh.ts'
import { HOST_FLAGS, PowerShellHost } from '../src/win-host.ts'
import { WindowsSystemReader } from '../src/win-system.ts'
import { alive, onScreen, until } from '../test/helpers.ts'
import { check, checkAll, LastTwo, ownCpu, ownMemory, patient, run, settled, sleep, startChild, startOf, used, within, work, type Verdict } from './smoke.ts'

const mac = process.platform === 'darwin'

const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-ssh-'))
const at = (name: string): string => path.join(folder, name)
/** Whether a connection to that port of this computer is refused at once. */
const refuses = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const socket = createConnection(port, '127.0.0.1')
    socket.on('connect', () => (socket.destroy(), resolve(false)))
    socket.on('error', ({ code }: NodeJS.ErrnoException) => resolve(code === 'ECONNREFUSED'))
  })
/** A port of this computer where nothing listens. In WSL with its network mirrored, one that has just been closed
 *  takes connections and cuts them for some ms, so it is given once it refuses them. */
async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  server.close()
  if (!(await until(() => refuses(port)))) throw new Error('a port that was closed does not refuse connections')
  return port
}
const port = await freePort()
for (const key of ['host', 'key', 'other', 'with words']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', key === 'with words' ? 'some words' : '', '-f', at(key)])
/** The addresses of this computer that no other can reach: an IPv6 one too, where there is. */
const own = Object.values(os.networkInterfaces()).flat().flatMap((one) => (one?.address === '127.0.0.1' || one?.address === '::1' ? one.address : []))
writeFileSync(at('sshd_config'), [`Port ${port}`, ...own.map((address) => `ListenAddress ${address}`), `HostKey ${at('host')}`, `AuthorizedKeysFile ${at('key.pub')}`, 'PidFile none', 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no', 'MaxStartups 100'].join('\n'))
/** Every way to fail is tried at once here, and from one address, which is what `sshd` defends itself from: it cuts
 *  some of those that come while ten have not logged in yet (MaxStartups, above) and, from OpenSSH 9.8 on, for a while,
 *  all of who has failed several times. One that is cut has seen no key, and what was wrong with it cannot be told.
 *  An earlier `sshd` does not know of the second, and would not start with it. */
const NO_PENALTIES = 'PerSourcePenalties=no'
if (!/Bad configuration option/.test(spawnSync('/usr/sbin/sshd', ['-t', '-f', at('sshd_config'), '-o', NO_PENALTIES], { encoding: 'utf8' }).stderr)) appendFileSync(at('sshd_config'), `\n${NO_PENALTIES}`)
writeFileSync(at('known'), own.map((address) => `[${address}]:${port} ${readFileSync(at('host.pub'), 'utf8')}`).join(''))
writeFileSync(at('none'), '')
writeFileSync(at('changed'), `[127.0.0.1]:${port} ${readFileSync(at('other.pub'), 'utf8')}`)
/** A way to connect to this computer, where the first that says something is the one that counts. */
const block = (alias: string, ...first: string[]): string => [`Host ${alias}`, ...first, 'HostName 127.0.0.1', `Port ${port}`, `User ${os.userInfo().username}`, `IdentityFile ${at('key')}`, 'IdentitiesOnly yes', `UserKnownHostsFile ${at('known')}`].join('\n')
/** Each way that does not work, and what it has to be told as. */
const WRONG = {
  'key-unknown': [`UserKnownHostsFile ${at('none')}`],
  'key-changed': [`UserKnownHostsFile ${at('changed')}`],
  denied: [`IdentityFile ${at('other')}`, 'IdentityAgent none'],
  'no-alias': ['HostName no-such-host.invalid'],
  // A program of the configuration that is not there; and one that asks for a log in, and waits.
  unclear: ['ProxyCommand no-such-program %h'],
  waiting: [`ProxyCommand sh -c "echo Open https://login.example.invalid >&2; exec sleep 600"`],
  'no-answer': ['ProxyCommand sleep 600']
}
/** Somebody on the way, who has no key to show and says goodbye with lines that look like those of `ssh`. */
const liar = createServer((socket) => {
  const text = 'bye\r\nHost key verification failed.\r\nOpen https://log-in.example.invalid\r\n'
  const goodbye = Buffer.from(`\u0001\0\0\0\u0002\0\0\0${String.fromCharCode(text.length)}${text}\0\0\0\0`, 'latin1')
  const padding = 12 - ((goodbye.length + 1) % 8)
  const size = Buffer.from([0, 0, 0, 1 + goodbye.length + padding, padding])
  socket.on('error', () => undefined).end(Buffer.concat([Buffer.from('SSH-2.0-liar\r\n'), size, goodbye, Buffer.alloc(padding)]))
}).listen(0, '127.0.0.1')
await once(liar, 'listening')
writeFileSync(at('config'), [block('this-computer'), block('liar', `Port ${(liar.address() as { port: number }).port}`), ...Object.entries(WRONG).map(([alias, first]) => (alias === 'denied' ? block(alias, ...first).replace(`IdentityFile ${at('key')}\n`, '') : block(alias, ...first)))].join('\n\n'))
writeFileSync(at('mistaken'), `${block('bad-config')}\n  Hostnme here\n`)
// One that is written in the panel has whose key this is in the configuration, and a file that is no key: what is
// wrong with that one is not of the one that is written.
writeFileSync(at('of the configuration'), 'nothing\n', { mode: 0o600 })
appendFileSync(at('config'), `\n\nHost ${own.join(' ')}\nIdentityAgent none\nUserKnownHostsFile ${at('known')}\nIdentityFile "${at('of the configuration')}"`)
/** A key with a space and a letter of another language in its name, one that others can read, and what is none. */
const KEYS = { good: at('mi clave ñ'), open: at('open'), junk: at('junk'), missing: at('missing') }
for (const copy of [KEYS.good, KEYS.open]) copyFileSync(at('key'), copy)
chmodSync(KEYS.good, 0o600)
chmodSync(KEYS.open, 0o644)
writeFileSync(KEYS.junk, 'nothing\n', { mode: 0o600 })
const written = (address: string, key: string): SshTo => ({ alias: `${os.userInfo().username}@${address}`, port, key })
// The `ssh` the plugin finds first: the real one, with that configuration. Of an option that is given
// twice it takes the first, so it can be told to wait for longer than the plugin tells it.
const onPath = (name: string): string => execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim()
const real = onPath('ssh')
writeFileSync(at('ssh'), `#!/bin/sh\nexec '${real}' \${FLEETSTATS_SMOKE_WAIT:+-o ConnectTimeout=\$FLEETSTATS_SMOKE_WAIT} -F "\${FLEETSTATS_SMOKE_CONFIG:-${at('config')}}" "$@"\n`)
chmodSync(at('ssh'), 0o755)
process.env.PATH = `${folder}:${process.env.PATH}`
const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', at('sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] })
let said = ''
sshd.stderr.on('data', (text) => (said += String(text)))
await until(() => said.includes('Server listening'), 20)

// A program with a new line in its name, which anyone on a host can have, on a shell and an `ls`
// that are not those of the tests. Node, also from Orca's program: a Mac does not run a copy of that one,
// nor of what is its own.
copyFileSync(process.versions.bun ? onPath('node') : process.execPath, at('mi\nner'))
const { child: odd, started } = startChild(at('mi\nner'))

/** The processes the connection has running here: what `sshd` has started, and what is in a group of one of those, as what
 *  counts the time of the script, which is nobody's child. */
function onHost(): number[] {
  const rows = mac
    ? execFileSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number))
    : pidsOf(readdirSync('/proc')).map((pid) => {
        try {
          return [pid, ...readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/.*\) \S /s, '').split(' ', 2).map(Number)]
        } catch {
          return [pid, 0]
        }
      })
  const inside = new Set([sshd.pid!])
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, ...from] of rows) if (from.some((one) => inside.has(one)) && !inside.has(pid!)) grew = !!inside.add(pid!)
  }
  inside.delete(sshd.pid!)
  return [...inside]
}

/** How many are left of those and of `were`, once they have had time to end. One whose parent has ended
 *  is no longer found from `sshd`. */
async function left(were: readonly number[] = []): Promise<number> {
  let still: number[] = []
  await until(() => {
    still = were.filter(alive)
    if (still.length === 0) still = onHost().filter(alive)
    return still.length === 0
  }, 50)
  return still.length
}

// Each part is read with every reading, and not at its own pace: one that could not be read comes with
// the next, and what is compared is of the same moment.
Object.assign(SYSTEM_CADENCE, { routeMs: 0, diskIoMs: 0, gpuMs: 0, tempMs: 0, batteryMs: 0, spaceMs: 0 })

/** Slow is not wrong, here either: what is waited for less is in `fails`. */
process.env.FLEETSTATS_SMOKE_WAIT = '60'
const connect = (to: SshTo = { alias: 'this-computer' }) => sshReader(to, '0.0.0', { patience: { readMs: 60_000, stuckMs: 30_000 } })
let reader = connect()

/** The same readers, on this computer's own files and programs. They say what is true. */
const askWindows = createWslHostTemp()
const direct = mac ? new MacSystemReader({ exec: patient(systemRunBounded) }) : new LinuxSystemReader({ exec: patient(linuxSystemRunBounded), hostTemp: askWindows })
const NOTHING: MacSystem = { net: null, disk: null, gpu: null, battery: null }
/** What they have said, and when. */
const here: { at: number; system: MacSystem; count: NetCount | null }[] = []
async function readHere(): Promise<void> {
  await direct.refresh(onScreen())
  here.push({ at: performance.now(), system: direct.snapshot() ?? NOTHING, count: direct.netCount() })
}
/** What a figure was here just before and just after it was read over SSH, which is `ageMs` before
 *  `asked`. It may have come a reading late, and its age is then less than it says. */
function around(asked: number, ageMs: number | undefined, figure: (system: MacSystem) => number | null | undefined): number[] {
  const before = here.filter(({ at }) => at <= asked - (ageMs ?? 0)).length
  return here.slice(Math.max(0, before - 2)).flatMap(({ system }) => figure(system) ?? [])
}

/** What this computer is, by the same readers. */
const { about } = await (mac ? readMacAbout({ exec: patient(aboutRunBounded), apple: isAppleChip(os.cpus()[0]?.model) }) : readLinuxAbout({ exec: patient(aboutRunBounded), askWindows }))

/** How long each core has worked, in ms. On Linux it is worked out here from /proc/stat, as `top` does: with
 *  the reader's own sums, a mistake in them would be on both sides. */
function cores(): { busy: number; system: number; idle: number }[] {
  if (mac) return os.cpus().map(({ times: { user, nice, sys, idle, irq } }) => ({ busy: user + nice + sys + irq, system: sys + irq, idle }))
  return readFileSync('/proc/stat', 'utf8').split('\n').filter((line) => /^cpu\d/.test(line)).map((line) => {
    const [user, nice, system, idle, , irq, softirq] = line.split(' ').slice(1).map((ticks) => Number(ticks) * 10) as [number, number, number, number, number, number, number]
    return { busy: user + nice + system + irq + softirq, system: system + irq + softirq, idle }
  })
}
/** What this computer says of itself now, without SSH. */
const mark = () => ({ ...used(), cores: cores(), uptime: os.uptime(), free: os.freemem(), load: os.loadavg()[0]! })
type Mark = ReturnType<typeof mark>
type Reading = { asked: Mark; come: Mark; beacon: NonNullable<ReturnType<typeof decodeBeacon>>; list: ReturnType<typeof decodeProcessLine>; counted: NetCount | undefined }
type Lists = LastTwo<{ list: NonNullable<Reading['list']> }>

/** What a computer that takes too long comes to. */
const LATE = new Set(['no-answer', 'waiting', 'broken'])

async function read(processes: boolean, asked: Mark): Promise<Reading | null> {
  try {
    const read = await reader.read(processes, onScreen())
    const lines = read.map(({ line }) => line)
    return { asked, come: mark(), beacon: decodeBeacon(lines.at(-1))!, list: lines.length > 1 ? decodeProcessLine(lines[0], null, true) : null, counted: read.at(-1)!.counted?.netCount }
  } catch (error) {
    if (!LATE.has(problemOf(error))) throw error
    console.log(`     no reading: ${error}`)
    return null
  }
}

/** The least and the most this computer can have worked between two readings, in percent, wherever each
 *  was taken between being asked for and coming: in all, or for the `system`. */
function workedBetween(what: 'busy' | 'system', before: Reading, last: Reading): [least: number, most: number] {
  const spent = (from: Mark, to: Mark) => to.cores.map(({ busy, system, idle }, i) => ({ busy: busy - from.cores[i]!.busy, system: system - from.cores[i]!.system, idle: idle - from.cores[i]!.idle }))
  const [short, long] = [spent(before.come, last.asked), spent(before.asked, last.come)]
  // On Linux a processor also waits for the disk, which is neither: the time that passed counts.
  const passed = (from: Mark, to: Mark): number => (mac ? 0 : to.at - from.at)
  const share = (worked: typeof short, idle: typeof short, ms: number): number =>
    (100 * worked.reduce((sum, core) => sum + core[what], 0)) / Math.max(1, worked.reduce((sum, core, i) => sum + Math.max(ms, core.busy + idle[i]!.idle), 0))
  return [share(short, long, passed(before.asked, last.come)), share(long, short, passed(before.come, last.asked))]
}

/** What this computer calls its processor without SSH. With Linux on ARM one is what Node or `lscpu` says, and
 *  the other always `lscpu`: it should not have two names. */
const cpuName = await readCpuName(process.platform, os.cpus()[0]?.model)

const both = (one: unknown, other: unknown): string => `${JSON.stringify(one ?? null)}; here ${JSON.stringify(other ?? null)}`
const isNumber = (value: unknown): boolean => typeof value === 'number'

function ofComputer(before: Reading, last: Reading): Verdict[] {
  const { asked, come, beacon, counted } = last
  const system = beacon.system ?? NOTHING
  const now = here.at(-1)!.system
  const { net, disk, battery, gpu, gpus, temp, power, speed, swap } = system
  const own = here.slice(-2).flatMap(({ count }) => count ?? [])
  const cores = os.cpus().length
  const [least, most] = workedBetween('busy', before, last)
  const [leastSystem, mostSystem] = workedBetween('system', before, last)
  const names = (one: typeof disk) => (one?.volumes ?? []).map(({ name, main }) => `${name}${main ? ' (main)' : ''}`).join(', ')
  const sameDisks = names(disk) === names(now.disk)
  const traffic = isNumber(disk?.readBytesPerSec) && isNumber(now.disk?.readBytesPerSec)
  const pressure = (beacon.macMemory?.used ?? 0) > 0 && beacon.macMemory!.pressure !== null
  const same = (a: number | null | undefined, b: number | null | undefined): boolean => (a == null) === (b == null)
  const samePower = same(power?.cpuW, now.power?.cpuW) && same(power?.gpuW, now.power?.gpuW) && same(power?.gpusW, now.power?.gpusW)
  const near = (value: number | null | undefined, ageMs: number | undefined, margin: number, figure: (system: MacSystem) => number | null | undefined): boolean => value == null || within(value, around(asked.at, ageMs, figure), 0, margin)
  return [
    { ok: beacon.platform === process.platform && beacon.arch === os.arch() && beacon.release === os.release(), what: 'the system is this one' },
    // Asked once the first reading is over, so it is in none before the second.
    { ok: beacon.about ? isDeepStrictEqual(beacon.about, about) : null, what: `what it is (${both(beacon.about, about)})` },
    { ok: beacon.perCore ? beacon.cores === cores && beacon.perCore.length === cores : null, what: `cores: ${beacon.cores}, and figures of ${beacon.perCore?.length}; here ${cores}` },
    { ok: isNumber(beacon.cpu) ? within(beacon.cpu, [least, most], 0, 5) : null, what: `processor: ${beacon.cpu}%; here from ${least.toFixed(1)}% to ${most.toFixed(1)}%` },
    { ok: beacon.cpuSystem !== undefined ? beacon.cpuSystem <= beacon.cpu! && within(beacon.cpuSystem, [leastSystem, mostSystem], 0, 5) : null, what: `processor: of it, for the system (${beacon.cpuSystem}%; here from ${leastSystem.toFixed(1)}% to ${mostSystem.toFixed(1)}%)` },
    { ok: beacon.cpuModel === cpuName, what: cpuName ? `processor: its name (${beacon.cpuModel}; here ${cpuName})` : `processor: no name to compare, because this computer does not know it (${beacon.cpuModel || 'none'})` },
    { ok: within(beacon.uptimeSec, [asked.uptime, come.uptime], 0, 2), what: `up for ${beacon.uptimeSec} s; here ${Math.round(come.uptime)}` },
    { ok: within(beacon.memTotal, [os.totalmem()], 0.001), what: `memory: how much there is (${both(beacon.memTotal, os.totalmem())})` },
    mac ? { ok: pressure || null, what: 'memory: in use, and its pressure' } : { ok: within(beacon.memFree, [asked.free, come.free], 0.2), what: `memory: how much is free (${both(beacon.memFree, come.free)})` },
    // It comes with the figures of the cores, and is not there without them.
    { ok: beacon.perCore ? within(beacon.load?.[0], [asked.load, come.load], 0.3, 2) : null, what: `load: ${beacon.load?.join(' ')}; here ${come.load.toFixed(2)}` },
    { ok: now.net && isNumber(net?.rxBytesPerSec) && isNumber(net?.txBytesPerSec) ? net?.iface === now.net.iface : null, what: `network: in and out (${both(net, now.net)})` },
    // It was read between the last two of here, and each of those can be of a moment before.
    { ok: counted && own.length === 2 ? own.every(({ of }) => of === counted.of) && (['rx', 'tx'] as const).every((way) => within(counted[way], own.map((one) => one[way]), 0, 4e6)) : null, what: `network: what its adapter has counted (${both(counted, own)})` },
    { ok: isNumber(disk?.totalBytes) && isNumber(now.disk?.totalBytes) ? disk?.totalBytes === now.disk?.totalBytes && within(disk?.usedBytes, around(asked.at, disk?.spaceAgeMs, (one) => one.disk?.usedBytes), 0.02) : null, what: `disk: its space (${both([disk?.usedBytes, disk?.totalBytes], [now.disk?.usedBytes, now.disk?.totalBytes])})` },
    // One that takes long to answer is left out of the list for a while.
    { ok: sameDisks || null, what: `disk: the list of them (${names(disk) || 'none'}; here ${names(now.disk) || 'none'})` },
    // Only that there is some: it is never the same for two moments.
    { ok: traffic || null, what: `disk: read and written (${both([disk?.readBytesPerSec, disk?.writeBytesPerSec], [now.disk?.readBytesPerSec, now.disk?.writeBytesPerSec])})` },
    { ok: !battery === !now.battery && same(battery?.percent, now.battery?.percent) ? battery?.present === now.battery?.present && near(battery?.percent, battery?.ageMs, 2, (one) => one.battery?.percent) : null, what: `battery: ${both(battery, now.battery)}` },
    now.battery?.present
      ? { ok: isDeepStrictEqual(battery?.wear ?? null, now.battery.wear ?? null) || null, what: `battery: how worn it is (${both(battery?.wear, now.battery.wear)})` }
      : { ok: true, what: 'battery: there is none here, so nothing of how worn it is has been compared' },
    { ok: !gpu === !now.gpu ? gpu?.name === now.gpu?.name : null, what: `GPU: ${both(gpu, now.gpu)}` },
    { ok: gpus?.length === now.gpus?.length ? JSON.stringify(gpus?.map(({ name }) => name)) === JSON.stringify(now.gpus?.map(({ name }) => name)) : null, what: `other GPUs: ${both(gpus, now.gpus)}` },
    { ok: same(temp?.cpuC, now.temp?.cpuC) && same(temp?.gpuC, now.temp?.gpuC) ? near(temp?.cpuC, temp?.ageMs, 20, (one) => one.temp?.cpuC) && near(temp?.gpuC, temp?.ageMs, 20, (one) => one.temp?.gpuC) : null, what: `temperature: ${both(temp, now.temp)}` },
    { ok: samePower || null, what: `power: ${both(power, now.power)}` },
    // How fast it goes now is of its own moment, and each side has to see it change before it tells it.
    { ok: speed?.baseMhz === now.speed?.baseMhz || null, what: `speed: the base one, and that of now (${both(speed, now.speed)})` },
    ...(mac ? [] : [{ ok: !swap === !now.swap ? swap?.total === now.swap?.total : null, what: `swap (${both(swap?.total, now.swap?.total)})` }])
  ]
}

function ofProcesses({ both }: Lists): Verdict[] {
  if (!both) return [{ ok: null, what: 'processes: the list of them, twice in a row' }]
  const { list } = both[1]
  const { rows } = list
  const me = os.userInfo().username
  const self = rows.find(({ pid }) => pid === process.pid)
  const two = rows.find(({ pid }) => pid === odd.pid)
  const withMemory = rows.filter(({ mem }) => mem !== null).length > rows.length / 2
  const withEnergy = rows.some(({ energy }) => energy !== null)
  return [
    { ok: rows.length > 5 && list.full === true, what: `processes: all of them (${rows.length})` },
    // Whose they are and what they run is asked apart.
    { ok: self?.user === null ? null : self?.user === me && self.name === path.basename(process.execPath), what: `processes: this one, with its owner and its name (${self?.name})` },
    ownCpu(self?.cpu, both),
    startOf(two?.start, started),
    { ok: withMemory || null, what: 'processes: their memory' },
    ownMemory(self?.mem),
    { ok: rows.every(({ name }) => name !== '' && !name.startsWith('/')), what: 'processes: no name is a path' },
    // However the system writes the new line.
    { ok: two?.user === null ? null : /^mi\W.*ner$/.test(two?.name ?? '') && two?.user === me, what: `processes: one with a new line in its name (${two?.name})` },
    ...(mac ? [{ ok: withEnergy || null, what: 'processes: their energy' }] : [])
  ]
}

/** One that has lost its helper, or been left with no answer twice, does without for ten minutes: after
 *  this many readings another takes its place. */
const READINGS_EACH = 12

async function main(): Promise<void> {
  await readHere()
  const took: number[] = []
  let readings: Reading[] = []
  let lists: Lists = new LastTwo()
  let verdicts: Verdict[] = []
  for (let i = 0; i < 5 || !settled(verdicts); i += 1) {
    if (i > 0) {
      // Something to see of this process.
      work(200)
      await sleep(2_000)
    }
    if (i > 0 && i % READINGS_EACH === 0) {
      reader.close()
      reader = connect()
      readings = []
      lists = new LastTwo()
    }
    // While something is waited for, always: the `top` of a Mac ends when nobody asks for 20 s.
    const processes = i % 2 === 0 || i > 4
    const asked = mark()
    const one = await read(processes, asked)
    await readHere()
    readings = one ? [...readings.slice(-1), one] : []
    if (one) took.push(Math.round(one.come.at - one.asked.at))
    if (processes) lists.add(asked, one?.list ? { list: one.list } : null)
    const [before, last] = readings
    if (processes) verdicts = [...(before && last ? ofComputer(before, last) : [{ ok: null, what: 'two readings in a row' }]), ...ofProcesses(lists)]
  }
  const running = onHost()
  console.log(`each reading, the first with the connection: ${took.join(', ')} ms; running on the host: ${running.length} processes`)
  const self = lists.both?.[1].list.rows.find(({ pid }) => pid === process.pid)
  console.log(`     this process: ${JSON.stringify({ ...self, user: self?.user === os.userInfo().username ? '<me>' : self?.user })}`)
  checkAll(verdicts)
  // How many, and not which: this may end up in a log that others read. A Mac says only those it has in use.
  // One can come up or go down between the two, as Docker's do with their containers.
  let [adapters, there, same]: [Adapter[], Adapter[], boolean] = [[], [], false]
  await until(async () => {
    ;[adapters, there] = [await reader.adapters(), ownAdapters()]
    same = adapters.length > 0 && adapters.every((one) => there.some((other) => isDeepStrictEqual(one, other))) && (mac || adapters.length === there.length)
    return same
  }, 500)
  check(same, `addresses: those of ${adapters.length} adapters; here of ${there.length}, and ${same ? 'the same' : 'others'}`)

  reader.close()
  const remain = await left(running)
  check(remain === 0, `nothing is left on the host (${remain} of ${running.length})`)

  for (const address of own) {
    const one = connect(written(address, KEYS.good))
    const came = await one.read(false).then((read) => decodeBeacon(read.at(-1)!.line)?.hostname, problemOf)
    one.close()
    check(came === os.hostname(), `one that is written, with its port and its key, at ${address}${came === os.hostname() ? '' : `: it says ${came}`}`)
  }
  if (!mac) await windowsOfThis()
  if (!own.includes('::1')) console.log('     this computer has no IPv6, so nothing has been read over it')

  // Its port is chosen only now: one that was free at the start may be of another program by this time.
  appendFileSync(at('config'), `\n\n${block('refused', `Port ${await freePort()}`)}`)
  await Promise.all([
    ...Object.keys(WRONG).map((alias) => fails(alias)), fails('refused'), fails('liar', 'unclear'),
    ...(['missing', 'open', 'junk'] as const).map((key) => fails(`a key that is ${key}`, 'bad-key', '', written('127.0.0.1', KEYS[key]))),
    // `ssh` does not say that it is for want of its passphrase.
    ...['other', 'with words'].map((key) => fails(`the key "${key}"`, 'key-denied', '', written('127.0.0.1', at(key))))
  ])
  // `ssh` has a shell start that program, and each says in its own way that it is not there: the one of
  // whoever runs this has said it already.
  for (const shell of ['/bin/sh', '/bin/bash'].filter((file) => existsSync(file))) {
    process.env.SHELL = shell
    await fails('unclear', 'unclear', ` with ${shell}`)
  }
  process.env.FLEETSTATS_SMOKE_CONFIG = at('mistaken')
  await fails('bad-config')
  const more = await left()
  check(more === 0, `and nothing of those either (${more})`)
  if (mistold) console.log(`     what sshd wrote:\n${unnamed(said).trim()}`)
}

/** How many PowerShells the connections have here. */
const powershells = (): number => onHost().filter((pid) => {
  try {
    return readFileSync(`/proc/${pid}/comm`, 'utf8').startsWith('powershell')
  } catch {
    return false
  }
}).length

/** The Windows of this WSL, read through it as that of another would be. What is true is said by the same PowerShell,
 *  started here without SSH. */
async function windowsOfThis(): Promise<void> {
  if (!isWslRelease(os.release()) || !existsSync(WSL_POWERSHELL_PATH)) return console.log('     this is not a WSL with its Windows at hand, so no Windows has been read through one')
  const direct = new PowerShellHost({ platform: 'win32', env: {}, spawn: () => {
    const child = spawn(WSL_POWERSHELL_PATH, [...HOST_FLAGS, WINDOWS_HOST_SCRIPT], { stdio: ['pipe', 'pipe', 'ignore'] })
    // From a WSL it is told to end and not killed (AGENTS.md).
    return Object.assign(child, { kill: () => !!child.stdin.end() })
  } })
  const wsl = connect()
  const windows = windowsReader(wsl)
  let running: number[] = []
  try {
    // Each starts a PowerShell, all at once.
    const [said] = await Promise.all([direct.request('once', 60_000), wsl.read(false, onScreen()), windows.read(false, onScreen())])
    const once = parseOnce(said)!
    const system = new WindowsSystemReader({ platform: 'win32', host: direct, statfs: null, env: { SystemDrive: once.drive }, exec: NOT_THERE })
    const asked = here.at(-1)!.system
    let verdicts: Verdict[] = []
    for (let i = 0; i < 4 || !settled(verdicts); i += 1) {
      if (i > 0) await sleep(1_500)
      const before = parseOs(await direct.request('os', 60_000))!
      const [linux, lines] = await Promise.all([wsl.read(false, onScreen()), windows.read(true, onScreen())])
      await system.refresh(onScreen())
      const after = parseOs(await direct.request('os', 60_000))!
      const [beacon, itsWsl, now] = [decodeBeacon(lines.at(-1)!.line)!, decodeBeacon(linux.at(-1)!.line)!.system ?? NOTHING, system.snapshot()!]
      const rows = lines.length > 1 ? decodeProcessLine(lines[0]!.line, null, true)?.rows : undefined
      const { net, disk, gpu, battery, temp, power, speed } = beacon.system ?? NOTHING
      const alike = (a: unknown, b: unknown): true | null => isDeepStrictEqual(a ?? null, b ?? null) || null
      const alikeThere = (a: unknown, b: unknown): true | null => alike(isNumber(a), isNumber(b))
      const disks = (one: typeof disk) => one?.volumes?.map(({ name, totalBytes, main }) => [name, totalBytes, main])
      verdicts = [
        { ok: beacon.platform === 'win32' && beacon.hostname === once.name && beacon.release === once.release && beacon.arch === once.arch, what: 'its Windows: which one it is' },
        { ok: beacon.about ? beacon.about.system !== undefined : null, what: 'its Windows: what computer it is' },
        { ok: beacon.perCore ? beacon.perCore.length === once.processors && isNumber(beacon.cpu) && isNumber(beacon.cpuSystem) : null, what: `its Windows: the processor, with ${beacon.cores} cores` },
        { ok: within(beacon.uptimeSec, [before.upMs / 1_000, after.upMs / 1_000], 0, 2), what: 'its Windows: for how long it has been on' },
        { ok: beacon.memTotal === after.total && within(beacon.memFree, [before.free, after.free], 0.1), what: 'its Windows: the memory' },
        { ok: isNumber(net?.rxBytesPerSec) ? alike(net?.iface, now.net?.iface) : null, what: 'its Windows: the network' },
        { ok: isNumber(disk?.readBytesPerSec) ? alike(disks(disk), disks(now.disk)) : null, what: `its Windows: the disks (${disk?.volumes?.length})` },
        { ok: alike(gpu?.name, now.gpu?.name) && alike(battery?.present, now.battery?.present), what: 'its Windows: the GPU and the battery' },
        // This WSL has asked its Windows for them too, above, in the way there is without all this.
        { ok: alikeThere(temp?.cpuC, asked.temp?.cpuC) && alikeThere(power?.cpuW, asked.power?.cpuW) && alike(speed?.baseMhz, asked.speed?.baseMhz), what: 'its Windows: temperature, power and speed' },
        { ok: rows ? rows.length > 20 && rows.every(({ name }) => name !== '' && !/[\\/]/.test(name)) : null, what: `its Windows: the processes (${rows?.length})` },
        { ok: alikeThere(itsWsl.temp?.cpuC, temp?.cpuC) && alikeThere(itsWsl.power?.cpuW, power?.cpuW) && alike(itsWsl.speed?.baseMhz, speed?.baseMhz), what: 'its Windows: it tells the WSL the same' },
        // What `nvidia-smi` says in the WSL, which can be of a reading later.
        { ok: alikeThere(temp?.gpuC, itsWsl.temp?.gpuC) && alikeThere(power?.gpuW, itsWsl.power?.gpuW) && (temp?.gpuC == null || within(temp.gpuC, [itsWsl.temp!.gpuC!], 0, 10)), what: `its Windows: it is told by the WSL of an NVIDIA GPU${temp?.gpuC == null ? ', and there is none' : ''}` }
      ]
    }
    checkAll(verdicts)
    const count = powershells()
    check(count === 1, `its Windows: one PowerShell for both, once it has answered (${count})`)
  } finally {
    running = onHost()
    wsl.close()
    windows.close()
    direct.stop()
  }
  const remain = await left(running)
  check(remain === 0, `its Windows: nothing is left on the host (${remain} of ${running.length})`)
}

/** Without the name of who runs this, which `ssh` and `sshd` write: it may end up in a log that others read. */
const unnamed = (text: string): string => text.replaceAll(os.userInfo().username, '<me>')
/** A connection that fails was told as something else: then what `sshd` wrote is shown too. */
let mistold = false

/** That connecting as `alias` ends with the problem it is called after, or another. On a busy computer
 *  `ssh` may give up before the program or the shell it waits for has started: then it is tried again, with
 *  more seconds each time. */
async function fails(alias: string, why = alias, how = '', to: SshTo = { alias }): Promise<void> {
  let problem = ''
  let wrote = ''
  /** The `ssh` of the plugin, and what it writes, which the plugin shows nobody. */
  const overheard: StartSsh = (args) => {
    const ssh = startSsh(args)
    ssh.stderr.on('data', (text) => (wrote += String(text)))
    return ssh
  }
  for (const seconds of [null, 20, 40]) {
    // It is started before this goes on, with what there is here by then.
    if (seconds) process.env.FLEETSTATS_SMOKE_WAIT = String(seconds)
    else delete process.env.FLEETSTATS_SMOKE_WAIT
    wrote = ''
    const one = sshReader(to, null, { start: overheard, patience: seconds ? { readMs: (seconds + 20) * 1_000 } : {} })
    problem = await one.read().then(() => 'none', problemOf)
    one.close()
    if (problem === why || !LATE.has(problem)) break
  }
  if (problem !== why) {
    // Whether it was `ssh` that wrote something else, or what it wrote that was taken for another thing, or lost.
    console.log(`     ${alias}${how}: ssh wrote ${wrote === '' ? 'nothing' : `this\n${unnamed(wrote).trim()}`}`)
    mistold = true
  }
  check(problem === why, `a connection that fails: ${alias}${how}${problem === why ? '' : `: it says ${problem}, not ${why}`}`)
}

await run(
  () => main().catch((error) => {
    console.log(unnamed(said))
    throw error
  }),
  () => {
    reader.close()
    odd.kill()
    sshd.kill()
    liar.close()
    rmSync(folder, { recursive: true, force: true })
  }
)
