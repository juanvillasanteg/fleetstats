// Reads this computer over SSH, as another would, for about 25 seconds: a real `ssh` to an `sshd`
// started here only for this, on a port of this computer that nobody else can reach, with keys and
// a configuration of its own in a folder that goes at the end. Yours are not touched. It says what
// comes, compares it with what Node says of the same computer, and exits 1 when something every
// computer has is missing or wrong.
//
//   node tools/smoke-ssh.ts
//
// For Linux and Macs, which is what can be read. It needs `sshd`, which both have or can install.
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { decodeBeacon } from '../src/beacon.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { sshReaders } from '../src/ssh.ts'

const mac = process.platform === 'darwin'
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const failures: string[] = []
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const near = (a: number | null | undefined, b: number, share: number, least = 0): boolean => typeof a === 'number' && Math.abs(a - b) <= Math.max(least, Math.abs(b) * share)

const folder = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-ssh-'))
const at = (name: string): string => path.join(folder, name)
const port = await new Promise<number>((resolve) => {
  const server = createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address() as { port: number }
    server.close(() => resolve(port))
  })
})
for (const key of ['host', 'key']) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', at(key)])
writeFileSync(at('sshd_config'), [`Port ${port}`, 'ListenAddress 127.0.0.1', `HostKey ${at('host')}`, `AuthorizedKeysFile ${at('key.pub')}`, 'PidFile none', 'StrictModes no', 'UsePAM no', 'PasswordAuthentication no', 'KbdInteractiveAuthentication no'].join('\n'))
writeFileSync(at('known'), `[127.0.0.1]:${port} ${readFileSync(at('host.pub'), 'utf8')}`)
writeFileSync(at('config'), [`Host this-computer`, 'HostName 127.0.0.1', `Port ${port}`, `User ${os.userInfo().username}`, `IdentityFile ${at('key')}`, 'IdentitiesOnly yes', `UserKnownHostsFile ${at('known')}`].join('\n'))
// The `ssh` the plugin finds first: the real one, with that configuration.
const real = execFileSync('/bin/sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).trim()
writeFileSync(at('ssh'), `#!/bin/sh\nexec '${real}' -F '${at('config')}' "$@"\n`)
chmodSync(at('ssh'), 0o755)
process.env.PATH = `${folder}:${process.env.PATH}`
const sshd = spawn('/usr/sbin/sshd', ['-D', '-e', '-f', at('sshd_config')], { stdio: ['ignore', 'ignore', 'pipe'] })
let said = ''
sshd.stderr.on('data', (text) => (said += String(text)))
await sleep(500)

/** What the connection has running here, with the processor time of what has ended in it. */
function onHost(): { cpuMs: number; count: number } {
  const rows = execFileSync('ps', ['-axo', mac ? 'pid=,ppid=,time=' : 'pid=,ppid=,cputimes='], { encoding: 'utf8' }).trim().split('\n').map((line) => line.trim().split(/\s+/))
  const inside = new Set([String(sshd.pid)])
  for (let grew = true; grew; ) {
    grew = false
    for (const [pid, ppid] of rows) if (inside.has(ppid!) && !inside.has(pid!)) grew = !!inside.add(pid!)
  }
  const ticks = mac ? 0 : [...inside].reduce((sum, pid) => {
    try {
      const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /, '').split(' ')
      return pid === String(sshd.pid) ? sum : sum + [11, 12, 13, 14].reduce((all, i) => all + Number(fields[i]), 0)
    } catch {
      return sum
    }
  }, 0)
  return { cpuMs: ticks * 10, count: inside.size - 1 }
}

const reader = sshReaders({ 'this-host': 'this-computer' }, '0.0.0').get('this-host')!
const read = async (processes: boolean, watched: boolean) => {
  const started = performance.now()
  const lines = (await reader.read(processes, watched)).map(({ line }) => line)
  const list = lines.length > 1 ? decodeProcessLine(lines[0], null, true) : null
  return { ms: Math.round(performance.now() - started), beacon: decodeBeacon(lines.at(-1))!, list }
}
const cpuNow = () => os.cpus().map(({ times }) => ({ idle: times.idle, all: times.user + times.nice + times.sys + times.idle + times.irq }))

try {
  const first = await read(true, true)
  console.log(`first reading, connection included: ${first.ms} ms`)
  let own = cpuNow()
  let last = first
  const took: number[] = []
  // Disk traffic is read every 20 s, so this has to last a little longer.
  for (let i = 0; i < 9; i += 1) {
    const until = performance.now() + 500
    while (performance.now() < until);
    await sleep(2_000)
    last = await read(i % 2 === 0, true)
    took.push(last.ms)
    if (i < 8) own = cpuNow()
  }
  const { beacon } = last
  console.log(`each reading: ${took.join(', ')} ms; running on the host: ${onHost().count} processes`)
  console.log(JSON.stringify({ ...beacon, hostname: '<this computer>', perCore: beacon.perCore?.length }, null, 1))

  const after = cpuNow()
  const busy = after.reduce((sum, core, i) => sum + 1 - (core.idle - own[i]!.idle) / Math.max(1, core.all - own[i]!.all), 0) / after.length
  check(beacon.platform === process.platform && beacon.arch === os.arch() && beacon.release === os.release(), 'the system is this one')
  check(beacon.cores === os.cpus().length && beacon.perCore?.length === os.cpus().length, `cores: ${beacon.cores}, each with its figure`)
  check(near(beacon.cpu, busy * 100, 0.5, 15), `processor: ${beacon.cpu}% against ${(busy * 100).toFixed(1)}%`)
  check(beacon.cpuModel === (os.cpus()[0]?.model.trim() ?? ''), `processor: its name (${beacon.cpuModel})`)
  check(near(beacon.uptimeSec, os.uptime(), 0, 5), `up for ${beacon.uptimeSec} s`)
  check(near(beacon.memTotal, os.totalmem(), 0.001), 'memory: how much there is')
  if (mac) check((beacon.macMemory?.used ?? 0) > 0 && beacon.macMemory!.pressure !== null, 'memory: in use, and its pressure')
  else check(near(beacon.memFree, os.freemem(), 0.2), 'memory: how much is free')
  check(near(beacon.load?.[0], os.loadavg()[0]!, 0.3, 2), `load: ${beacon.load?.join(' ')}`)
  const { net, disk } = beacon.system ?? {}
  check(!!net?.iface && net.rxBytesPerSec !== null && net.txBytesPerSec !== null, `network: ${net?.iface}, in and out`)
  check((disk?.totalBytes ?? 0) > 2 ** 30 && disk!.usedBytes! <= disk!.totalBytes! && (disk?.volumes?.length ?? 0) > 0, 'disk: space, and the list of them')
  check(disk?.readBytesPerSec !== null && disk?.writeBytesPerSec !== null, 'disk: read and written')

  const rows = last.list?.rows ?? []
  const self = rows.find(({ pid }) => pid === process.pid)
  console.log(`     ${rows.length} processes; this one: ${JSON.stringify({ ...self, user: self?.user === os.userInfo().username ? '<me>' : self?.user })}`)
  check(rows.length > 5 && last.list?.full === true, 'processes: all of them')
  check(self !== undefined && self.user === os.userInfo().username && /node/i.test(self.name), 'processes: this one, with its owner and its name')
  // About 0.5 s of work in each 2.5 s.
  check((self?.cpu ?? 0) > 5 && (self?.cpu ?? 0) < 60, `processes: its processor time (${self?.cpu}%)`)
  check(near(self?.start, Date.now() / 1000 - process.uptime(), 0, 5), 'processes: when it started')
  check(rows.filter(({ mem }) => mem !== null && mem > 0).length > rows.length / 2, 'processes: their memory')
  check(rows.every(({ name }) => name !== '' && !name.startsWith('/')), 'processes: no name is a path')
  if (mac) check(rows.some(({ energy }) => energy !== null), 'processes: their energy')

  reader.close()
  await sleep(1_500)
  const left = onHost().count
  check(left === 0, `nothing is left on the host (${left})`)
} catch (error) {
  console.log(error, said)
  failures.push('it did not work')
} finally {
  reader.close()
  sshd.kill()
  rmSync(folder, { recursive: true, force: true })
}
console.log(failures.length === 0 ? '\nall checks passed' : `\n${failures.length} check(s) failed:\n- ${failures.join('\n- ')}`)
process.exit(failures.length === 0 ? 0 : 1)
