// Hosts read over SSH (src/ssh.ts, src/ssh-host.ts): the conversation, whatever the network does to
// it; a host that gets stuck, is not one of those that can be read, or says what it should not; and
// what comes of a host's answers. The Mac's are what macOS 26 printed in GitHub's machines, with
// the names changed. src/ssh-scripts.ts is tested in ssh-scripts.test.ts.
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import os from 'node:os'
import { PassThrough } from 'node:stream'
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon } from '../src/beacon.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { HostFiles, hostFor, parseCpus, parseDf, parseMacNow, parseWho, type HostLink } from '../src/ssh-host.ts'
import { SSH_ARGS, SshConnection, sshReaders, type StartSsh } from '../src/ssh.ts'

/** An `ssh` that is not one: what it is sent, and a way to say what the host would. */
class FakeSsh extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  sent = ''
  killed = false

  constructor() {
    super()
    this.stdin.on('data', (text) => (this.sent += String(text)))
  }

  kill(): boolean {
    this.killed = true
    return true
  }

  get child(): childProcess.ChildProcessWithoutNullStreams {
    return this as unknown as childProcess.ChildProcessWithoutNullStreams
  }

  /** Lets what was written arrive. */
  async say(text: string): Promise<void> {
    this.stdout.write(text, 'latin1')
    await new Promise((resolve) => setImmediate(resolve))
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('the conversation', () => {
  function open() {
    const ssh = new FakeSsh()
    const frames: string[] = []
    const connection = new SshConnection(ssh.child, (text) => frames.push(text), () => undefined)
    return { ssh, frames, connection, mark: connection.mark }
  }

  test('starts past whatever the host\'s own files print', async () => {
    const { ssh, connection, mark } = open()
    await ssh.say(`Welcome!\n${mark} is not it\n\n${mark} hello Linux box 6.1 x86_64\n`)
    assert.equal(await connection.greeted, 'Linux box 6.1 x86_64')
    connection.end(new Error('done'))
  })

  test('is the same however the network cuts it, with frames in the middle of anything', async () => {
    for (const size of [1, 2, 3, 7, 50, 1_000]) {
      const { ssh, frames, connection, mark } = open()
      const frame = (text: string) => `\u0001${mark} ${text}\u0002`
      const answers = [connection.ask('one'), connection.ask('two'), connection.ask('three')]
      const word = Buffer.from('añó \u0001 \u0002 x').toString('latin1')
      const all = `\n${mark} hello Linux box 6.1 x86_64\n${word.slice(0, 2)}${frame('zone 3010\r')}${word.slice(2)}\nline\n\n${mark.slice(0, 5)}${frame('top PID')}${mark.slice(5)} 0\n\n${mark} 1\n${mark}\n ${mark} 0\n\n${mark} 127\n${frame('gone')}`
      for (let i = 0; i < all.length; i += size) await ssh.say(all.slice(i, i + size))
      assert.deepEqual(await Promise.all(answers), [{ text: 'añó \u0001 \u0002 x\nline\n', status: 0 }, { text: '', status: 1 }, { text: `${mark}\n ${mark} 0\n`, status: 127 }], `in pieces of ${size}`)
      assert.deepEqual(frames, ['zone 3010', 'top PID', 'gone'])
      connection.end(new Error('done'))
    }
  })

  test('ends when an answer is larger than it can be, or a question is not one', async () => {
    const { ssh, connection, mark } = open()
    await ssh.say(`\n${mark} hello Linux box 6.1 x86_64\n`)
    await assert.rejects(connection.ask('one\ntwo'), /not a question/)
    const answer = assert.rejects(connection.ask('now', 100), /said too much to now/)
    await ssh.say('x'.repeat(200))
    await answer
    assert.equal(ssh.killed, true)
    await assert.rejects(connection.ask('now'), /too much/)
  })

  test('ends when a host says too much before it answers', async () => {
    const { ssh, connection } = open()
    await ssh.say('x'.repeat(70_000))
    await assert.rejects(connection.greeted, /too much/)
  })
})

/** A reader over fake connections: `host` answers each question, or never does. */
function reading(host: (question: string, ssh: FakeSsh, mark: string) => string | null, about = 'Linux box 6.1 x86_64', stuckMs?: number) {
  const opened: FakeSsh[] = []
  const start: StartSsh = () => {
    const ssh = new FakeSsh()
    opened.push(ssh)
    let mark = ''
    let script = false
    let stuck = false
    let held = ''
    ssh.stdin.on('data', (chunk) => {
      held += String(chunk)
      const lines = held.split('\n')
      held = lines.pop()!
      for (const line of lines) {
        if (!mark) {
          mark = /^N=(\w+)/.exec(line)![1]!
          setImmediate(() => ssh.stdout.write(`\n${mark} hello ${about}\n`))
        } else if (!script) script = line === mark
        else if (!stuck) {
          const text = host(line, ssh, mark)
          if (text === null) stuck = true
          else setImmediate(() => ssh.stdout.write(`${text}\n${mark} 0\n`))
        }
      }
    })
    return ssh.child
  }
  return { opened, reader: sshReaders({ 'env-a': 'build-box' }, '1.2.3', start, stuckMs).get('env-a')! }
}

/** A Linux host with two cores, up for `up` seconds, one core busy all the time and one half. */
function linuxNow(up: number): string {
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
    '/proc/net/dev:  eth0: ' + `${up * 1_000} 0 0 0 0 0 0 0 ${up * 100} 0 0 0 0 0 0 0`
  ].join('\n')
}

function linuxHost(clock: { up: number }, over: Record<string, string | null> = {}) {
  const asked: string[] = []
  const answer = (question: string): string | null => {
    asked.push(question)
    const word = question.split(' ')[0]!
    if (Object.hasOwn(over, word)) return over[word]!
    if (word === 'now') return linuxNow(clock.up)
    if (word === 'once') return '/proc/cpuinfo:model name\t: Example CPU\n/proc/self/smaps:KernelPageSize:       16 kB'
    if (word === 'route') return '/proc/net/route:eth0\t00000000\t0100000A\t0003\t0\t0\t0\t00000000\t0\t0\t0'
    if (word === 'users') return 'root::0:\nexample::1000:'
    if (word === 'df') return 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/sda2 100000000 30000000 70000000 30% /'
    if (word === 'mounts') return '/proc/self/mountinfo:20 1 8:2 / / rw - ext4 /dev/sda2 rw'
    if (word === 'processes') return `1 (systemd) S 0 10 10 5 1000 100\n77 (Web Content) R 1 ${clock.up * 50} 0 9000 1000 300\n88 ((sd-pam)) S 1 0 0 9001 1000 1\n=/proc/uptime\t${clock.up}.50 1.00`
    if (word === 'who') return question.split(' ').slice(1).flatMap((pid) => [`dr-xr-xr-x 9 ${pid === '1' ? 0 : 1000} 0 0 Dec 23 19:30 ${pid}`, `lrwxrwxrwx 1 0 0 0 Dec 23 19:30 ${pid}/exe${pid === '77' ? ' -> /firefox (deleted)' : ''}`]).join('\n')
    return ''
  }
  return { asked, answer }
}

const decoded = (lines: { line: string }[]) => ({ beacon: decodeBeacon(lines.at(-1)!.line)!, list: lines.length > 1 ? decodeProcessLine(lines[0]!.line, null, true) : null })

describe('a Linux host', () => {
  test('comes whole: its figures over its own time, and every process', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    const { reader } = reading(host.answer)
    const first = decoded(await reader.read(true))
    // One reading is not enough to say how busy anything is.
    assert.deepEqual([first.beacon.cpu, first.beacon.system?.net?.rxBytesPerSec, first.list!.rows[1]!.cpu], [null, null, null])
    clock.up += 4
    const { beacon, list } = decoded(await reader.read(true))
    assert.deepEqual([beacon.platform, beacon.hostname, beacon.release, beacon.arch, beacon.cpuModel, beacon.cores, beacon.uptimeSec, beacon.version], ['linux', 'box', '6.1', 'x64', 'Example CPU', 2, 1_004, '1.2.3'])
    assert.deepEqual([beacon.cpu, beacon.perCore], [75, [100, 50]])
    assert.deepEqual([beacon.memTotal, beacon.memFree, beacon.load], [16e6 * 1024, 12e6 * 1024, [0.5, 0.4, 0.3]])
    const net = beacon.system!.net!
    assert.equal(net.iface, 'eth0')
    // Within what a millisecond or two of this test changes.
    assert.ok(Math.abs(net.rxBytesPerSec! - 1_000) < 10 && Math.abs(net.txBytesPerSec! - 100) < 2, JSON.stringify(net))
    assert.deepEqual(beacon.system?.swap, { used: 0.5e6 * 1024, total: 2e6 * 1024 })
    assert.deepEqual([beacon.system?.disk?.totalBytes, beacon.system?.disk?.usedBytes, beacon.system?.disk?.volumes?.map(({ name }) => name)], [1e8 * 1024, 3e7 * 1024, ['/']])
    assert.equal(list!.full, true)
    // Within a hair of 50: the list is timed here, where this test takes some ms.
    assert.ok(Math.abs(list!.rows[1]!.cpu! - 50) < 2, String(list!.rows[1]!.cpu))
    assert.deepEqual(list!.rows.map(({ pid, ppid, name, user, mem, start }) => ({ pid, ppid, name, user, mem, start })), [
      { pid: 1, ppid: 0, name: 'systemd', user: 'root', mem: 100 * 16_384, start: 1_799_990_000 },
      { pid: 77, ppid: 1, name: 'firefox', user: 'example', mem: 300 * 16_384, start: 1_799_990_090 },
      { pid: 88, ppid: 1, name: '(sd-pam)', user: 'example', mem: 16_384, start: 1_799_990_090 }
    ])
    // What does not change is not asked again.
    assert.equal(host.asked.filter((question) => question.startsWith('who') || question === 'users' || question === 'once').length, 3)
    reader.close()
  })

  test('that starts again begins again', async () => {
    const clock = { up: 1_000 }
    const { reader } = reading(linuxHost(clock).answer)
    await reader.read(false)
    clock.up = 20
    assert.equal(decoded(await reader.read(false)).beacon.cpu, null)
    clock.up = 24
    assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
    reader.close()
  })

  test('keeps what it knows when the connection is another', async () => {
    const clock = { up: 1_000 }
    const { reader, opened } = reading(linuxHost(clock).answer)
    await reader.read(false)
    opened[0]!.emit('close', 255)
    clock.up += 10
    assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
    assert.equal(opened.length, 2)
    reader.close()
  })

  test('says when it has no list of processes', async () => {
    const { reader } = reading(linuxHost({ up: 1_000 }, { processes: '' }).answer)
    const lines = await reader.read(true)
    assert.equal(lines.length, 1)
    assert.equal(decodeBeacon(lines[0]!.line)!.cannotListProcesses, true)
    reader.close()
  })

  test('is asked for WSL\'s own figures from its Windows', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    let energy = 0
    const { reader } = reading((question, ssh, mark) => {
      if (question.startsWith('helper ')) setImmediate(() => ssh.stdout.write(`\u0001${mark} ${question === 'helper temp' ? 'cpu 61 ' : ''}energy ${(energy += 100_000)} ${energy / 20}\r\u0002`))
      return host.answer(question)
    }, 'Linux box 6.6-microsoft-standard-WSL2 x86_64')
    await reader.read(false)
    clock.up += 5
    const { system } = decoded(await reader.read(false)).beacon
    assert.deepEqual([system?.temp?.cpuC, system?.power?.cpuW], [61, 72])
    reader.close()
  })
})

describe('a host that does not go well', () => {
  test('is not one that can be read: it says so', async () => {
    const { reader, opened } = reading(() => '', 'FreeBSD box 15.0 amd64')
    await assert.rejects(reader.read(), /runs FreeBSD: only Linux and Macs can be read over SSH/)
    assert.equal(opened[0]!.killed, true)
    const windows = sshReaders({ 'env-a': 'pc' }, null, () => {
      const ssh = new FakeSsh()
      setImmediate(() => ssh.emit('close', 1))
      return ssh.child
    }).get('env-a')!
    await assert.rejects(windows.read(), /could not run \/bin\/sh \(1\): only Linux and Macs/)
    const closed = sshReaders({ 'env-a': 'pc' }, null, () => {
      const ssh = new FakeSsh()
      setImmediate(() => ssh.emit('close', 255))
      return ssh.child
    }).get('env-a')!
    await assert.rejects(closed.read(), /ssh ended \(255\)/)
  })

  test('gives no reading when what it says is not one', async () => {
    const { reader, opened } = reading(linuxHost({ up: 1 }, { now: '/proc/stat:nothing' }).answer)
    await assert.rejects(reader.read(false), /gave no reading/)
    assert.equal(opened[0]!.killed, true)
  })

  test('gets stuck in one thing: the rest goes on, and it is asked once more and then left', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock, { battery: null })
    const { reader, opened } = reading(host.answer, undefined, 400)
    assert.ok(await reader.read(false))
    clock.up += 70
    // It waits behind the battery for as long as that is given, and then goes without it.
    assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
    clock.up += 70
    assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
    const batteries = () => host.asked.filter((question) => question === 'battery').length
    assert.deepEqual([batteries(), opened.length], [2, 3])
    clock.up += 70
    assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
    assert.deepEqual([batteries(), opened.length], [2, 3])
    reader.close()
  })
})

describe('a Mac', () => {
  const booted = 1_799_000_000
  const kib = 1024
  function mac() {
    const clock = { at: (booted + 5_000) * 1000 }
    const asked: string[] = []
    let top: ((line: string) => void) | null = null
    const ticks = (part: number) => Math.round(((clock.at / 1000 - booted) * 100) * part).toString(36)
    const text = (question: string): string | null => {
      if (question === '/usr/sbin/sysctl -n hw.logicalcpu hw.memsize kern.boottime machdep.cpu.brand_string') return `4\n15032385536\n{ sec = ${booted}, usec = 0 } Sun Jan  3 18:13:20 2027\nIntel(R) Core(TM) i7-8700B CPU @ 3.20GHz\n`
      if (question === '/usr/bin/vm_stat') return 'Mach Virtual Memory Statistics: (page size of 4096 bytes)\nPages free:                                  1137678.\nPages active:                                 699844.\nPages inactive:                               699923.\nPages speculative:                            200000.\nPages throttled:                                   0.\nPages wired down:                             500000.\nPages purgeable:                               10000.\nFile-backed pages:                            900000.\nAnonymous pages:                              690000.\nPages occupied by compressor:                  50000.\nSwapins:                                           0.\nSwapouts:                                          0.\n'
      if (question.startsWith('/usr/sbin/sysctl -n hw.memsize')) return '15032385536\ntotal = 1024.00M  used = 0.00M  free = 1024.00M  (encrypted)\n1\n81\n'
      if (question.startsWith('/sbin/route')) return '   route to: default\n  interface: en0\n'
      if (question === '/usr/sbin/netstat -ibn -I en0') return `Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll\nen0        1500  <Link#5>    02:00:00:00:00:01     7275     0    ${clock.at}     2573     0     ${clock.at / 2}     0\n`
      if (question === '/usr/bin/pmset -g batt') return "Now drawing from 'AC Power'\n"
      if (question === '/sbin/mount') return '/dev/disk1s5s1 on / (apfs, sealed, local, read-only, journaled)\n/dev/disk1s1 on /System/Volumes/Data (apfs, local, journaled, nobrowse, root data)\n'
      if (question === 'volume') return 'Example HD\n'
      if (question === 'df /System/Volumes/Data') return `Filesystem     1024-blocks      Used Available Capacity  Mounted on\n/dev/disk1s1     340451288 184935308 138564420    58%    /System/Volumes/Data\n`
      if (question.startsWith('/bin/ps')) return `    1     0     0 root             0:10.00 Sun Jan  3 18:13:25 2027     launchd\n  321     1   501 example          ${`${Math.floor((clock.at / 1000 - booted) / 120)}:${String(Math.floor((clock.at / 1000 - booted) / 2) % 60).padStart(2, '0')}`}.00 Sun Jan  3 18:20:00 2027     Example App\n`
      if (question === 'top 5' || question === 'top 120') setImmediate(() => {
        for (const line of ['Processes: 2 total, 2 running', '', 'PID    MEM    POWER', '321    300M   0.0', '1      20M    0.0']) top?.(line)
      })
      return ''
    }
    const link: HostLink = {
      ask: async (question) => {
        asked.push(question)
        const answer = text(question)
        return answer === null ? null : { text: answer, status: 0 }
      },
      askHelper: async (question) => (question === 'now' ? `now ${clock.at} 1.50 1.25 1.00 ${ticks(1)}.0 ${ticks(0.5)}.${ticks(0.5)} 0.${ticks(1)} 0.${ticks(1)}` : 'temps {"TC0C":61.5,"TG0D":48}'),
      listenTop: (listener) => (top = listener)
    }
    return { clock, asked, host: hostFor('Darwin mac.local 25.6.0 x86_64')!.host(link), link }
  }

  test('comes whole, with each core and the memory of its processes', async () => {
    const { clock, asked, host } = mac()
    const first = await host.read(true, false)
    assert.deepEqual([first.sample.cpu, first.table!.rows[1]!.mem], [null, null])
    await new Promise((resolve) => setTimeout(resolve, 1_300))
    // A list is kept for two seconds of this computer's.
    await new Promise((resolve) => setTimeout(resolve, 900))
    clock.at += 10_000
    const { sample, table } = await host.read(true, false)
    host.disconnected()
    assert.deepEqual([sample.platform, sample.arch, sample.cores, sample.cpuModel, sample.uptimeSec, sample.load, sample.t], ['darwin', 'x64', 4, 'Intel(R) Core(TM) i7-8700B CPU @ 3.20GHz', 5_010, [1.5, 1.25, 1], clock.at])
    assert.deepEqual(sample.cpu, { total: 37.5, perCore: [100, 50, 0, 0] })
    assert.deepEqual([sample.macMemory?.total, sample.macMemory?.pressure, sample.macMemory?.availablePercent], [15_032_385_536, 'normal', 81])
    assert.deepEqual(sample.system?.net, { iface: 'en0', rxBytesPerSec: 1_000, txBytesPerSec: 500 })
    assert.deepEqual([sample.system?.temp?.cpuC, sample.system?.temp?.gpuC], [62, 48])
    assert.deepEqual(sample.system?.disk?.volumes, [{ name: 'Example HD', totalBytes: 340_451_288 * kib, usedBytes: (340_451_288 - 138_564_420) * kib, main: true }])
    const app = table!.rows.find(({ pid }) => pid === 321)!
    assert.deepEqual([app.name, app.user, app.mem], ['Example App', 'example', 300 * 2 ** 20])
    assert.ok(Math.abs(app.cpu! - 50) < 11, String(app.cpu))
    // `top` runs for as long as it is of use, one at a time; the Mac's own is known once.
    assert.deepEqual(asked.filter((question) => question.startsWith('top')), ['top 120', 'top off'])
    assert.equal(asked.filter((question) => question.includes('brand_string')).length, 1)
  })

  test('without its helper has everything but its cores', async () => {
    const { link } = mac()
    const host = hostFor('Darwin mac.local 25.6.0 arm64')!.host({ ...link, askHelper: async () => null })
    const { sample } = await host.read(false, false)
    assert.deepEqual([sample.cpu, sample.cores, sample.arch, sample.macMemory?.pressure], [null, 4, 'arm64', 'normal'])
  })
})

describe('what a host says is not believed as it is', () => {
  test('a program that is not on the list is not asked for, nor one with a word that is two', async () => {
    const { asked, link } = { asked: [] as string[], link: { askHelper: async () => null, listenTop: () => undefined } }
    const host = hostFor('Darwin mac.local 25.6.0 arm64')!.host({
      ...link,
      ask: async (question) => {
        asked.push(question)
        if (question.includes('brand_string')) return { text: `4\n15032385536\n{ sec = 1799000000, usec = 0 }\nApple M9\n`, status: 0 }
        return { text: question.startsWith('/sbin/route') ? '  interface: en0;reboot\n' : question === '/sbin/mount' ? '/dev/disk9s1 on /Volumes/a b (hfs, local)\n' : '', status: 0 }
      }
    })
    await host.read(false, false).catch(() => undefined)
    assert.ok(asked.every((question) => !question.includes('reboot')))
    // A path is the rest of the line, and the script quotes it.
    assert.ok(asked.includes('df /Volumes/a b'))
  })

  test('each answer is read as what it should be, or not at all', () => {
    assert.equal(parseMacNow('now 12 1 1 1 a.b'), null)
    assert.equal(parseMacNow('now 1799000000000 1 1 1'), null)
    assert.equal(parseMacNow('now 1799000000000 1 1 1 a.b !.c'), null)
    assert.deepEqual(parseMacNow('now 1799000000000 1.5 1 0.5 a.z')!.cores, [{ busy: 100, idle: 350 }])
    assert.equal(parseDf('df: /x: No such file'), null)
    assert.deepEqual(parseDf('Filesystem 1024-blocks Used Available Capacity Mounted on\nC:\\ 100 400 60 40% /mnt/c 1 2 3% /x'), { bsize: 1024, blocks: 100, bavail: 60 })
    assert.deepEqual(parseCpus('cpu  1 1 1 1\ncpu0 1 2 3 4 5 6 7 8\nbtime 5\n', 'x'), [{ model: 'x', times: { user: 10, nice: 20, sys: 30, idle: 40, irq: 60 } }])
    assert.deepEqual([...parseWho('dr-xr-xr-x    9 0        0                0 Dec 23 19:30 1\nlrwxrwxrwx    1 0        0                0 Dec 23 19:30 1/exe -> /a 2\ndr-xr-xr-x 9 5 5 0 Dec 23 19:30 oops')], [[1, { uid: 0, exe: '/a 2' }]])
    const files = new HostFiles('=/sys/bus/pci/devices/0000:01:00.0/power/runtime_status\tactive\n/proc/net/route:eth0\t00000000\t1\n/proc/net/route:eth1\nnoise')
    assert.deepEqual([files.dir('/sys/bus/pci/devices'), files.file('/proc/net/route'), files.dir('/proc/driver'), files.file('/etc/shadow')], [['0000:01:00.0'], 'eth0\t00000000\t1\neth1\n', null, null])
    assert.equal(hostFor('MINGW64_NT-10.0 pc 3.5 x86_64'), null)
  })
})

test('ssh never asks, never trusts a key it does not know, and forwards nothing', () => {
  let args: readonly string[] = []
  void sshReaders({ 'env-a': 'build-box' }, null, (given) => {
    args = given
    return new FakeSsh().child
  }).get('env-a')!.read().catch(() => undefined)
  assert.deepEqual(args.slice(0, SSH_ARGS.length), SSH_ARGS)
  for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ClearAllForwardings=yes', 'ForwardAgent=no', 'ForwardX11=no']) assert.ok(args.includes(option))
  assert.equal(args[SSH_ARGS.length], 'build-box')
  for (const alias of ['-oProxyCommand=x', 'a b', '', 'x;y']) assert.throws(() => sshReaders({ 'env-a': alias }))
})

if (process.platform !== 'win32') {
  test('this computer, through its own shell, as if it were a host', async () => {
    const reader = sshReaders({ 'env-a': 'here' }, null, (args) => childProcess.spawn('/bin/sh', ['-c', args.at(-1)!], { stdio: 'pipe' })).get('env-a')!
    try {
      await reader.read(false)
      await new Promise((resolve) => setTimeout(resolve, 1_000))
      const { beacon, list } = decoded(await reader.read(true))
      assert.deepEqual([beacon.platform, beacon.arch, beacon.release, beacon.cores, beacon.perCore?.length], [process.platform, os.arch(), os.release(), os.cpus().length, os.cpus().length])
      assert.ok(beacon.cpu !== null && beacon.cpu >= 0)
      assert.equal(list?.rows.find(({ pid }) => pid === process.pid)?.user, os.userInfo().username)
    } finally {
      reader.close()
      await settle()
    }
  })
}
