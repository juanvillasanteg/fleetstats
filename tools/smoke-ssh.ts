// Reads this computer over SSH, as another would, for about 25 seconds: a real `ssh` to an `sshd`
// started here only for this, on a port of this computer that no other can reach, with keys and a
// configuration of its own in a folder that goes at the end. Yours are not touched. It says what
// comes, compares it with what this computer reads of itself without SSH, and exits 1 when
// something is missing or wrong. Then it makes the same connection fail in each way it can, for what
// that `ssh` writes to be told apart (problemIn, src/ssh.ts).
//
//   node tools/smoke-ssh.ts
//
// For Linux and Macs, which is what can be read. It needs `sshd`, which both have or can install.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { decodeBeacon } from '../src/beacon.ts'
import { parseProcStat, pidsOf } from '../src/linux-processes.ts'
import { LinuxSystemReader } from '../src/linux-system.ts'
import { MacSystemReader } from '../src/mac-system.ts'
import type { MacSystem } from '../src/model.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { problemOf, sshReader } from '../src/ssh.ts'
import { check, run, sleep } from './smoke.ts'

const mac = process.platform === 'darwin'
const near = (a: number | null | undefined, b: number, share: number, least = 0): boolean => typeof a === 'number' && Math.abs(a - b) <= Math.max(least, Math.abs(b) * share)

const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-ssh-'))
const at = (name: string): string => path.join(folder, name)
/** A port of this computer where nothing listens. */
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
const port = await freePort()
for (const key of ['host', 'key', 'other']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', at(key)])
writeFileSync(at('sshd_config'), [`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${at('host')}`, `AuthorizedKeysFile ${at('key.pub')}`, 'PidFile none', 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no'].join('\n'))
writeFileSync(at('known'), `[127.0.0.1]:${port} ${readFileSync(at('host.pub'), 'utf8')}`)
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
  waiting: [`ProxyCommand sh -c "echo Open https://login.example.invalid >&2; exec sleep 30"`],
  'no-answer': ['ProxyCommand sleep 30']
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
// The `ssh` the plugin finds first: the real one, with that configuration.
const real = execFileSync('/bin/sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).trim()
writeFileSync(at('ssh'), `#!/bin/sh\nexec '${real}' -F "\${FLEETSTATS_SMOKE_CONFIG:-${at('config')}}" "$@"\n`)
chmodSync(at('ssh'), 0o755)
process.env.PATH = `${folder}:${process.env.PATH}`
const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', at('sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] })
let said = ''
sshd.stderr.on('data', (text) => (said += String(text)))
for (const until = Date.now() + 20_000; !said.includes('Server listening') && Date.now() < until; ) await sleep(20)

// A program with a new line in its name, which anyone on a host can have, on a shell and an `ls`
// that are not those of the tests. Node itself: a Mac does not run a copy of what is its own.
writeFileSync(at('wait.js'), 'setTimeout(() => undefined, 120_000)')
copyFileSync(process.execPath, at('mi\nner'))
const odd = spawn(at('mi\nner'), [at('wait.js')], { stdio: 'ignore' })

/** How many processes the connection has running here. */
function onHost(): number {
  const rows = mac
    ? execFileSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number))
    : pidsOf(readdirSync('/proc')).map((pid) => {
        try {
          return [pid, parseProcStat(readFileSync(`/proc/${pid}/stat`, 'utf8'))?.ppid]
        } catch {
          return [pid, 0]
        }
      })
  const inside = new Set([sshd.pid!])
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, ppid] of rows) if (inside.has(ppid!) && !inside.has(pid!)) grew = !!inside.add(pid!)
  }
  return inside.size - 1
}

const reader = sshReader('this-computer', '0.0.0')
/** What this process has used of a processor by now, by Node's own count, and when that is; in ms. */
const used = (): { cpu: number; at: number } => {
  const { user, system } = process.cpuUsage()
  return { cpu: (user + system) / 1_000, at: performance.now() }
}
/** The same as each list of processes was asked for and once it had come: it was taken between the two. */
const listed: { asked: ReturnType<typeof used>; come: ReturnType<typeof used> }[] = []
const read = async (processes: boolean, watched: boolean) => {
  const asked = used()
  const lines = (await reader.read(processes, watched)).map(({ line }) => line)
  const come = used()
  const list = lines.length > 1 ? decodeProcessLine(lines[0], null, true) : null
  if (list) listed.push({ asked, come })
  return { ms: Math.round(come.at - asked.at), beacon: decodeBeacon(lines.at(-1))!, list }
}
/** The least and the most of a processor, in percent, that this process can have used between the last
 *  two lists, however little of it a busy computer gives: the only doubt is at which moment each was
 *  taken, and a hundredth of a second in each, which is how the time of a process is said. */
function ownShare(): { least: number; most: number } {
  const [before, last] = listed.slice(-2) as [(typeof listed)[number], (typeof listed)[number]]
  const step = 20
  return {
    least: ((last.asked.cpu - before.come.cpu - step) / (last.come.at - before.asked.at + step)) * 100,
    most: ((last.come.cpu - before.asked.cpu + step) / (last.asked.at - before.come.at - step)) * 100
  }
}
/** The same readers, on this computer's own files and programs. */
const direct = mac ? new MacSystemReader() : new LinuxSystemReader()
const cpuNow = () => os.cpus().map(({ times }) => ({ idle: times.idle, all: times.user + times.nice + times.sys + times.idle + times.irq }))

async function main(): Promise<void> {
  const [first] = await Promise.all([read(true, true), direct.refresh()])
  console.log(`first reading, connection included: ${first.ms} ms`)
  let own = cpuNow()
  let last = first
  const took: number[] = []
  // Disk traffic is read every 20 s, so this has to last a little longer.
  for (let i = 0; i < 9; i += 1) {
    // Something to see of this process: as much of half a second as the computer gives it.
    const until = performance.now() + 500
    while (performance.now() < until);
    await sleep(2_000)
    ;[last] = await Promise.all([read(i % 2 === 0, true), direct.refresh(true)])
    took.push(last.ms)
    if (i < 8) own = cpuNow()
  }
  const { beacon } = last
  console.log(`each reading: ${took.join(', ')} ms; running on the host: ${onHost()} processes`)

  const after = cpuNow()
  const busy = after.reduce((sum, core, i) => sum + 1 - (core.idle - own[i]!.idle) / Math.max(1, core.all - own[i]!.all), 0) / after.length
  check(beacon.platform === process.platform && beacon.arch === os.arch() && beacon.release === os.release(), 'the system is this one')
  check(beacon.cores === os.cpus().length && beacon.perCore?.length === os.cpus().length, `cores: ${beacon.cores}, each with its figure`)
  check(near(beacon.cpu, busy * 100, 0.5, 15), `processor: ${beacon.cpu}% against ${(busy * 100).toFixed(1)}%`)
  // Node does not know every ARM processor by its name, and says so.
  const model = os.cpus()[0]?.model.trim() ?? ''
  check(beacon.cpuModel === model || model === 'unknown', `processor: its name (${beacon.cpuModel}; Node says ${model})`)
  check(near(beacon.uptimeSec, os.uptime(), 0, 5), `up for ${beacon.uptimeSec} s`)
  check(near(beacon.memTotal, os.totalmem(), 0.001), 'memory: how much there is')
  if (mac) check((beacon.macMemory?.used ?? 0) > 0 && beacon.macMemory!.pressure !== null, 'memory: in use, and its pressure')
  else check(near(beacon.memFree, os.freemem(), 0.2), 'memory: how much is free')
  check(near(beacon.load?.[0], os.loadavg()[0]!, 0.3, 2), `load: ${beacon.load?.join(' ')}`)
  const nothing = { net: null, disk: null, gpu: null, battery: null }
  const system: MacSystem = beacon.system ?? nothing
  const here: MacSystem = direct.snapshot() ?? nothing
  const { net, disk } = system
  check(!!net?.iface && net.iface === here.net?.iface && net.rxBytesPerSec !== null && net.txBytesPerSec !== null, `network: ${net?.iface}, in and out`)
  check(disk?.totalBytes === here.disk?.totalBytes && near(disk?.usedBytes, here.disk?.usedBytes ?? 0, 0.02), 'disk: its space')
  const names = (one: typeof disk) => (one?.volumes ?? []).map(({ name, main }) => `${name}${main ? ' (main)' : ''}`).join(', ')
  check(names(disk) === names(here.disk), `disk: the list of them (${names(disk) || 'none here'})`)
  check(typeof disk?.readBytesPerSec === typeof here.disk?.readBytesPerSec && disk?.readBytesPerSec !== null, 'disk: read and written')
  check(system.battery?.present === here.battery?.present && near(system.battery?.percent ?? 0, here.battery?.percent ?? 0, 0, 2), `battery: ${JSON.stringify(system.battery ?? null)}`)
  check(system.gpu?.name === here.gpu?.name && (system.gpu === null) === (here.gpu === null), `GPU: ${JSON.stringify(system.gpu ?? null)}`)
  check(near(system.temp?.cpuC ?? 0, here.temp?.cpuC ?? 0, 0, 20) && near(system.temp?.gpuC ?? 0, here.temp?.gpuC ?? 0, 0, 20), `temperature: ${JSON.stringify(system.temp ?? null)}`)
  check((system.power?.cpuW == null) === (here.power?.cpuW == null) && (system.power?.gpuW == null) === (here.power?.gpuW == null), `power: ${JSON.stringify(system.power ?? null)}`)
  if (!mac) check(near(system.swap?.total ?? 0, here.swap?.total ?? 0, 0), 'swap')

  const rows = last.list?.rows ?? []
  const self = rows.find(({ pid }) => pid === process.pid)
  console.log(`     ${rows.length} processes; this one: ${JSON.stringify({ ...self, user: self?.user === os.userInfo().username ? '<me>' : self?.user })}`)
  check(rows.length > 5 && last.list?.full === true, 'processes: all of them')
  check(self !== undefined && self.user === os.userInfo().username && /node/i.test(self.name), 'processes: this one, with its owner and its name')
  const { least, most } = ownShare()
  check(typeof self?.cpu === 'number' && self.cpu >= least && self.cpu <= most, `processes: its processor time (${self?.cpu}%; by Node, from ${least.toFixed(1)}% to ${most.toFixed(1)}%)`)
  check(near(self?.start, Date.now() / 1000 - process.uptime(), 0, 5), 'processes: when it started')
  // Some kernels count so roughly that what is only of a small one comes to nothing.
  check(rows.filter(({ mem }) => mem !== null).length > rows.length / 2, 'processes: their memory')
  const { rss } = process.memoryUsage()
  check(typeof self?.mem === 'number' && self.mem > rss / 8 && self.mem < rss * 4, 'processes: the memory of this one is near what Node reports')
  check(rows.every(({ name }) => name !== '' && !name.startsWith('/')), 'processes: no name is a path')
  const two = rows.find(({ pid }) => pid === odd.pid)
  // However the system writes the new line.
  check(/^mi\W.*ner$/.test(two?.name ?? '') && two?.user === os.userInfo().username, `processes: one with a new line in its name (${two?.name})`)
  if (mac) check(rows.some(({ energy }) => energy !== null), 'processes: their energy')

  reader.close()
  await sleep(1_500)
  const left = onHost()
  check(left === 0, `nothing is left on the host (${left})`)

  // Its port is chosen only now: one that was free at the start may be of another program by this time.
  appendFileSync(at('config'), `\n\n${block('refused', `Port ${await freePort()}`)}`)
  await Promise.all([...Object.keys(WRONG).map((alias) => fails(alias)), fails('refused'), fails('liar', 'unclear')])
  // `ssh` has a shell start that program, and each says in its own way that it is not there: the one of
  // whoever runs this has said it already.
  for (const shell of ['/bin/sh', '/bin/bash'].filter((file) => existsSync(file))) {
    process.env.SHELL = shell
    await fails('unclear', 'unclear', ` with ${shell}`)
  }
  process.env.FLEETSTATS_SMOKE_CONFIG = at('mistaken')
  await fails('bad-config')
  check(onHost() === 0, 'and nothing of those either')
}

/** That connecting as `alias` ends with the problem it is called after, or another. */
async function fails(alias: string, why = alias, how = ''): Promise<void> {
  const one = sshReader(alias)
  const problem = await one.read().then(() => 'none', problemOf)
  one.close()
  check(problem === why, `a connection that fails: ${alias}${how}${problem === why ? '' : `, and it says ${problem}`}`)
}

await run(
  () => main().catch((error) => {
    console.log(said)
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
