// Hosts read over SSH (src/ssh.ts, src/ssh-host.ts): the conversation, whatever the network does to
// it; a host that gets stuck, is not one of those that can be read, or says what it should not; and
// what comes of a host's answers. The hosts are invented (fake-hosts.ts). src/ssh-scripts.ts is
// tested in ssh-scripts.test.ts.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon } from '../src/beacon.ts'
import { toColumns } from '../src/history.ts'
import { beaconPoint } from '../src/merge.ts'
import { parseCpus } from '../src/linux-cpus.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { HostFiles, hostFor, parseDf, parseMacNow, parseProcessLine, parseWho } from '../src/ssh-host.ts'
import { FleetPoller } from '../src/poller.ts'
import { readSettings } from '../src/settings.ts'
import type { SshProblem, SshTo } from '../src/model.ts'
import { findSsh, PATIENCE, problemIn, problemOf, SshConnection, sshReader, type RemoteReader, type SshReader } from '../src/ssh.ts'
import { STAY_SECONDS } from '../src/ssh-scripts.ts'
import { alive, answered, envelope, FakeTime, flush, gone, growsTooFast, inStoppedTime, localSample, okResult, onScreen, signal, until } from './helpers.ts'
import { startedBy } from './started.ts'
import { sleep } from '../tools/smoke.ts'
import { AMD_SAYS, decoded, INTEL_SAYS, FakeSsh, inTurn, INTEL_MAC, intelMacHost, LINUX, linuxHost, linuxNow, MAC, macHost, reading, VRAM, WSL } from './fake-hosts.ts'

describe('the conversation', () => {
  test('nothing is told before the script, which would be a part of it', async () => {
    const ssh = new FakeSsh()
    const heard: string[] = []
    let script = ''
    ssh.host(LINUX, (question, _mark, text) => {
      heard.push(question)
      script = text
    })
    const connection = new SshConnection(ssh.child, () => undefined, () => undefined)
    connection.tell('stay')
    await connection.greeted
    connection.tell('stay')
    connection.start('the script')
    connection.tell('windows on')
    await flush()
    assert.deepEqual([script, heard], ['the script\n', ['windows on']])
    connection.end(new Error('over'))
  })

  function open() {
    const ssh = new FakeSsh()
    const frames: string[] = []
    const connection = new SshConnection(ssh.child, (text) => frames.push(text), () => undefined)
    return { ssh, frames, connection, mark: connection.mark }
  }

  test('starts past whatever the host\'s own files print', async () => {
    const { ssh, connection, mark } = open()
    await ssh.say(`Welcome!\n${mark} is not it\n\n${mark} hello ${LINUX}\n\n${mark} 0\n`)
    assert.equal(await connection.greeted, 'Linux box 6.1 x86_64')
    connection.end(new Error('done'))
  })

  test('is the same however the network cuts it, with frames in the middle of anything', async () => {
    for (const size of [1, 2, 3, 7, 50, 1_000]) {
      const { ssh, frames, connection, mark } = open()
      const frame = (text: string) => `\u0001${mark} ${text}\u0002`
      const answers = [connection.ask('one'), connection.ask('two'), connection.ask('three')]
      const word = Buffer.from('añó \u0001 \u0002 x').toString('latin1')
      const all = `\n${mark} hello ${LINUX}\n\n${mark} 0\n${word.slice(0, 2)}${frame('zone 3010\r')}${word.slice(2)}\nline\n\n${mark.slice(0, 5)}${frame('top PID')}${mark.slice(5)} 0\n\n${mark} 1\n${mark}\n ${mark} 0\n\n${mark} 127\n${frame('gone')}`
      for (let i = 0; i < all.length; i += size) await ssh.say(all.slice(i, i + size))
      assert.deepEqual(await Promise.all(answers), [{ text: 'añó \u0001 \u0002 x\nline\n', status: 0 }, { text: '', status: 1 }, { text: `${mark}\n ${mark} 0\n`, status: 127 }], `in pieces of ${size}`)
      assert.deepEqual(frames, ['zone 3010', 'top PID', 'gone'])
      connection.end(new Error('done'))
    }
  })

  test('ends when an answer is larger than it can be, or a question is not one', async () => {
    const { ssh, connection, mark } = open()
    await ssh.greet(mark)
    await assert.rejects(connection.ask('one\ntwo'), /not a question/)
    const answer = assert.rejects(connection.ask('now', { max: 100 }), /said too much to now/)
    await ssh.say('x'.repeat(200))
    await answer
    assert.equal(ssh.killed, true)
    await assert.rejects(connection.ask('now'), /too much/)
  })

  test('does not take for stuck an answer that is still coming, only one that has stopped', () => inStoppedTime(async ({ pass }) => {
    const { ssh, connection, mark } = open()
    await ssh.greet(mark)
    const long = connection.ask('processes')
    for (let i = 0; i < 8; i += 1) {
      await pass(PATIENCE.stuckMs - 1_000, 1_000)
      await ssh.say('a line\n')
    }
    await ssh.say(`\n${mark} 0\n`)
    assert.equal((await answered(long))?.text, 'a line\n'.repeat(8))
    const never = assert.rejects(connection.ask('battery'), /did not answer battery/)
    await pass(1_000)
    await ssh.say('some of it')
    await pass(PATIENCE.stuckMs - 50)
    assert.equal(ssh.killed, false)
    await pass(50)
    assert.equal(ssh.killed, true)
    await never
  }))

  test('gives each question its time from when its turn comes, and an answer that is late to nobody', () => inStoppedTime(async ({ pass }) => {
    const { ssh, connection, mark } = open()
    await ssh.greet(mark)
    const [first, second, third] = [connection.ask('one'), connection.ask('two', { ms: 1_000 }), connection.ask('three', { ms: 1_000 })]
    await pass(5_000)
    assert.equal(await answered(second), null, 'it has not come')
    let over = false
    void second.then(() => (over = true))
    await ssh.say(`1\n${mark} 0\n`)
    assert.equal((await answered(first))?.text, '1')
    await pass(900)
    assert.equal(over, false)
    await pass(100)
    assert.equal(over, true)
    assert.equal(await second, null)
    await pass(3_000)
    await ssh.say(`2\n${mark} 0\n`)
    await pass(900)
    await ssh.say(`3\n${mark} 0\n`)
    assert.equal((await answered(third))?.text, '3')
    connection.end(new Error('done'))
  }))

  test('ends when a host keeps talking and nobody has asked', async () => {
    const { ssh, connection, mark } = open()
    await ssh.greet(mark)
    for (let i = 0; i < 400 && !ssh.killed; i += 1) await ssh.say('x'.repeat(65_536))
    assert.equal(ssh.killed, true)
    await assert.rejects(connection.ask('now'), /nobody asked/)
  })

  // What it says could be a reason to ask it something, which is written, kept until it answers, and lets it go on talking.
  for (const [what, about] of [['Linux host', LINUX], ['WSL', WSL], ['Mac', MAC]] as const) test(`no word of a ${what} has it asked again and again, and one that repeats it is cut`, () => inStoppedTime(async ({ through }) => {
    for (const word of ['ended', 'none', 'gone', 'ready', 'top Processes: 1', 'cpu 61', 'now 1', '']) {
      const ssh = new FakeSsh()
      const reader = sshReader({ alias: 'build-box' }, null, { start: () => ssh.child })
      let [asked, mark] = [0, '']
      ssh.host(about, (question, is) => {
        asked += 1
        mark = is
      })
      const reading = reader.read(true).catch(problemOf)
      for (let i = 0; i < 100 && asked === 0; i += 1) await flush()
      const before = asked
      const many = `\u0001${mark} ${word}\u0002`.repeat(2_000)
      for (let i = 0; i < 600 && !ssh.killed; i += 1) await ssh.say(many)
      assert.deepEqual([ssh.killed, asked - before <= 2], [true, true], `${word}: asked ${asked - before} times`)
      await through(reading)
      reader.close()
    }
  }))

  test('ends when a host says too much before it answers', async () => {
    const { ssh, connection } = open()
    await ssh.say('x'.repeat(70_000))
    await assert.rejects(connection.greeted, /too much/)
  })
})

describe('a Linux host', () => {
  test('comes whole: its figures over its own time, and every process', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    const { reader } = reading(host.answers)
    const first = decoded(await reader.read(true))
    // One reading is not enough to say how busy anything is.
    assert.deepEqual([first.beacon.cpu, first.beacon.system?.net?.rxBytesPerSec, first.list!.rows[1]!.cpu], [null, null, null])
    clock.up += 4
    const { beacon, list } = decoded(await reader.read(true))
    assert.deepEqual([beacon.platform, beacon.hostname, beacon.release, beacon.arch, beacon.cpuModel, beacon.cores, beacon.uptimeSec, beacon.version], ['linux', 'box', '6.1', 'x64', 'Example CPU', 2, 1_004, '1.2.3'])
    assert.deepEqual([beacon.cpu, beacon.cpuSystem, beacon.perCore], [75, 12.5, [100, 50]])
    assert.deepEqual([beacon.memTotal, beacon.memFree, beacon.load], [16e6 * 1024, 12e6 * 1024, [0.5, 0.4, 0.3]])
    const net = beacon.system!.net!
    assert.equal(net.iface, 'eth0')
    assert.deepEqual([net.rxBytesPerSec, net.txBytesPerSec], [1_000, 100])
    assert.deepEqual(beacon.system?.swap, { used: 0.5e6 * 1024, total: 2e6 * 1024 })
    assert.deepEqual([beacon.system?.battery?.state, beacon.system?.battery?.watts, beacon.system?.battery?.wear], ['discharging', -12, { capacity: { now: 46.2, new: 57, unit: 'Wh' }, cycles: [193] }])
    assert.deepEqual([beacon.system?.disk?.totalBytes, beacon.system?.disk?.usedBytes, beacon.system?.disk?.volumes?.map(({ name }) => name)], [1e8 * 1024, 3e7 * 1024, ['/']])
    assert.deepEqual([list!.full, list!.own], [true, true])
    assert.equal(list!.rows[1]!.cpu, 50)
    assert.deepEqual(list!.rows.map(({ pid, ppid, name, user, mem, start }) => ({ pid, ppid, name, user, mem, start })), [
      { pid: 1, ppid: 0, name: 'systemd', user: 'root', mem: 60 * 16_384, start: 1_799_990_000 },
      { pid: 77, ppid: 1, name: 'firefox', user: 'example', mem: 250 * 16_384, start: 1_799_990_090 },
      { pid: 88, ppid: 1, name: '(sd-pam)', user: 'example', mem: 0, start: 1_799_990_090 }
    ])
    // What does not change is not asked again.
    assert.equal(host.asked.filter((question) => question.startsWith('who') || question === 'users' || question === 'once').length, 3)
    reader.close()
  })

  test('that passes on the traffic of a network is as busy as its `top` says, with the time of software interrupts', async () => {
    const over = { now: '' }
    const { reader } = reading(linuxHost({ up: 1_000 }, over).answers)
    const at = (up: number, busy: string, idle: string): void => {
      over.now = linuxNow(up).replace(/cpu0 .*/, `cpu0 ${busy}`).replace(/cpu1 .*/, `cpu1 ${idle}`)
    }
    at(1_000, '0 0 0 0 0 0 0 0 0 0', '0 0 0 0 0 0 0 0 0 0')
    await reader.read(false)
    // User, nice, system, idle, waiting for the disk, interrupts, software interrupts and what a hypervisor took.
    at(1_010, '100 20 80 500 50 10 200 40 0 0', '0 0 0 1000 0 0 0 0 0 0')
    const { cpu, cpuSystem, perCore } = decoded(await reader.read(false)).beacon
    reader.close()
    assert.deepEqual([cpu, cpuSystem, perCore], [20.5, 14.5, [41, 0]])
  })

  test('names a program whose file is called like a version as it calls itself, also once it is updated', async () => {
    const clock = { up: 1_000 }
    const list = (...rows: string[]): string => `${rows.join('\n')}\n=/proc/uptime\t${clock.up}.00 1.00`
    const over = { processes: list('50 (assistant) S 1 5 5 7000 1000 100 900 100 40'), who: '50 1000\n50=2.1.0' }
    const { reader } = reading(linuxHost(clock, over).answers)
    const names = async (): Promise<unknown> => decoded(await reader.read(true)).list!.rows.map(({ pid, name }) => [pid, name])
    assert.deepEqual(await names(), [[50, 'assistant']])
    clock.up += 4
    Object.assign(over, { processes: list('50 (assistant) S 1 5 5 7000 1000 100 900 100 40', '51 (assistant) S 1 5 5 8000 1000 100 900 100 40'), who: '51 1000\n51=2.1.1' })
    assert.deepEqual(await names(), [[50, 'assistant'], [51, 'assistant']])
    reader.close()
  })

  test('has the temperatures in its history, with a hole for a GPU while it sleeps', async () => {
    const clock = { up: 1_000 }
    const card = '=/sys/class/drm/card0\t\n=/sys/class/drm/card0/device/mem_info_vram_total\t8589934592'
    const chips = '=/sys/class/hwmon/hwmon0/name\tcoretemp\n=/sys/class/hwmon/hwmon0/temp1_input\t51000\n=/sys/class/hwmon/hwmon1/name\tamdgpu'
    const awake = (celsius: number) => ({ gpu: `${card}\n=/sys/class/drm/card0/device/power/runtime_status\tactive\n=/sys/class/drm/card0/device/gpu_busy_percent\t12`, temp: `${chips}\n=/sys/class/hwmon/hwmon1/temp1_input\t${celsius * 1_000}` })
    const asleep = { gpu: `${card}\n=/sys/class/drm/card0/device/power/runtime_status\tsuspended`, temp: chips }
    const over = awake(48)
    const { reader } = reading(linuxHost(clock, over).answers)
    const points = []
    for (const now of [awake(48), awake(49), asleep, asleep, awake(50)]) {
      Object.assign(over, now)
      points.push(beaconPoint(decoded(await reader.read(false)).beacon, 0))
      clock.up += 60
    }
    reader.close()
    const { ct, gt, gpu } = toColumns(points)
    assert.deepEqual([ct, gt, gpu], [[51, 51, 51, 51, 51], [48, 49, null, null, 50], [12, 12, 0, 0, 12]])
  })

  test('that starts again begins again, also when it has been on for longer than before', async () => {
    for (const up of [20, 9_000]) {
      const clock = { up: 1_000, boot: 'first' }
      const { reader } = reading(linuxHost(clock).answers)
      const { run } = decoded(await reader.read(false)).beacon
      Object.assign(clock, { up, boot: 'second' })
      const { beacon } = decoded(await reader.read(false))
      assert.notEqual(beacon.run, run, 'its GPUs are counted anew, as by a worker that has started again')
      assert.deepEqual([beacon.cpu, beacon.system?.net?.rxBytesPerSec], [null, null])
      clock.up += 4
      assert.equal(decoded(await reader.read(false)).beacon.cpu, 75)
      reader.close()
    }
  })

  test('has its processes counted over its own time, however slow the network is', () => inStoppedTime(async ({ pass }) => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    // The first list takes a second to come whole, and the second does not.
    let slow = true
    const { reader } = reading((question) => {
      const text = host.answers(question)!
      return slow && question.startsWith('who') ? sleep(1_000).then(() => text) : text
    })
    await Promise.all([reader.read(true), pass(2_000)])
    slow = false
    // A list is kept for two seconds.
    clock.up += 4
    assert.equal(decoded(await reader.read(true)).list!.rows[1]!.cpu, 50)
    reader.close()
  }))

  test('is asked what a process runs once, and every five minutes only whose each one is', () => inStoppedTime(async ({ pass }) => {
    const clock = { up: 1_000 }
    let more = ''
    // One has become somebody else's since.
    const host = linuxHost(clock, { owners: '1 0\n77 0\n88 1000' })
    const { reader } = reading((question) => `${question === 'processes' ? more : ''}${host.answers(question)}`)
    const list = async (seconds: number) => {
      for (let left = seconds; left > 0; left -= 30) {
        await pass(30_000, 30_000)
        clock.up += 30
        await reader.read(false)
      }
      return decoded(await reader.read(true)).list!.rows.map(({ pid, name, user }) => [pid, name, user])
    }
    const first = await list(30)
    assert.deepEqual(first, [[1, 'systemd', 'root'], [77, 'firefox', 'example'], [88, '(sd-pam)', 'example']])
    more = '90 (new) S 1 0 0 9001 1000 1 9 1 0\n'
    assert.deepEqual((await list(330)).slice(0, 3), [[90, 'new', 'example'], [1, 'systemd', 'root'], [77, 'firefox', 'root']])
    assert.deepEqual((await list(60)).slice(0, 3), [[90, 'new', 'example'], [1, 'systemd', 'root'], [77, 'firefox', 'root']])
    assert.deepEqual(host.asked.filter((question) => /^(who|owners)/.test(question)), ['who 1 77 88', 'who 90', 'owners 1 77 88'])
    reader.close()
  }))

  test('keeps what it knows when the connection is another', async () => {
    const clock = { up: 1_000 }
    const { reader, opened } = reading(linuxHost(clock).answers)
    const { run } = decoded(await reader.read(false)).beacon
    opened[0]!.emit('close', 255)
    clock.up += 10
    const { beacon } = decoded(await reader.read(false))
    assert.deepEqual([beacon.cpu, beacon.run], [75, run])
    assert.equal(opened.length, 2)
    reader.close()
  })

  test("is not asked for the disk's traffic more often while a panel shows it: it is a program each time", async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    const { reader } = reading(host.answers)
    for (const until = clock.up + 40; clock.up < until; clock.up += 1) await reader.read(false, { every: 1_000 })
    assert.equal(host.asked.filter((question) => question.startsWith('disk')).length, 2)
    reader.close()
  })

  test('says when it has no list of processes', async () => {
    const { reader } = reading(linuxHost({ up: 1_000 }, { processes: '' }).answers)
    const lines = await reader.read(true)
    assert.equal(lines.length, 1)
    assert.equal(decodeBeacon(lines[0]!.line)!.cannotListProcesses, true)
    reader.close()
  })

  test('is asked for WSL\'s own figures from its Windows', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock, { temp: '' })
    let energy = 0
    const { reader } = reading((question) => (question.startsWith('helper ') ? `\u0001${question === 'helper temp' ? 'cpu 61 ' : ''}energy ${(energy += 100_000)} ${energy / 20}\r` : host.answers(question)), WSL)
    await reader.read(false)
    clock.up += 5
    const { system } = decoded(await reader.read(false)).beacon
    assert.deepEqual([system?.temp?.cpuC, system?.power?.cpuW], [61, 72])
    reader.close()
  })

  test('of the battery that WSL makes up, neither the watts nor how worn it is are in what it says', async () => {
    const named = '\n=/sys/class/power_supply/BAT0/manufacturer\tMicrosoft\n=/sys/class/power_supply/BAT0/model_name\tHyper-V Virtual Battery'
    const { reader } = reading(linuxHost({ up: 1_000 }, { battery: linuxHost({ up: 1_000 }).answers('battery') + named }).answers, WSL)
    const { battery } = decoded(await reader.read(false)).beacon.system!
    assert.deepEqual([battery!.percent, battery!.state, battery!.watts, battery!.wear], [80, 'discharging', undefined, null])
    reader.close()
  })

  test('is not asked for its GPU while it is WSL on battery', async () => {
    const clock = { up: 1_000 }
    const supplies = (online: 0 | 1): string => `=/sys/class/power_supply\t\n=/sys/class/power_supply/AC1/type\tMains\n=/sys/class/power_supply/AC1/online\t${online}\n=/sys/class/power_supply/BAT1/type\tBattery\n=/sys/class/power_supply/BAT1/status\t${online ? 'Charging' : 'Discharging'}`
    const over = { temp: '', gpu: '=/usr/lib/wsl/lib/nvidia-smi\t', battery: supplies(0), '/usr/lib/wsl/lib/nvidia-smi ': '17, 41, 12.5, 512, 8192, NVIDIA GeForce RTX 4060 Laptop GPU, 00000000:01:00.0' }
    const host = linuxHost(clock, over)
    const { reader } = reading(host.answers, WSL)
    const read = async (): Promise<unknown[]> => {
      const { system } = decoded(await reader.read(false)).beacon
      return [system?.battery?.source, system?.gpu?.percent ?? null, system?.temp?.gpuC ?? null, system?.power?.gpuW ?? null, host.asked.filter((question) => question.includes('nvidia-smi')).length]
    }
    assert.deepEqual(await read(), ['battery', null, null, null, 0])
    clock.up += 60
    over.battery = supplies(1)
    assert.deepEqual(await read(), ['ac', 17, 41, 12.5, 1])
    clock.up += 60
    over.battery = supplies(0)
    assert.deepEqual(await read(), ['battery', null, null, null, 1])
    reader.close()
  })
})

describe('a host that does not go well', () => {
  test('is not one that can be read: it says so', async () => {
    const { reader, opened } = reading(() => '', 'FreeBSD box 15.0 amd64')
    await assert.rejects(reader.read(), (error) => problemOf(error) === 'not-supported')
    assert.equal(opened[0]!.killed, true)
    // 255 is ssh's own: it did not get as far as a shell. And with none, something ended it here.
    for (const [code, problem] of [[1, 'not-supported'], [255, 'unclear'], [null, 'unclear']] as const) {
      const ends = sshReader({ alias: 'pc' }, null, { start: () => {
        const ssh = new FakeSsh()
        process.nextTick(() => ssh.emit('close', code))
        return ssh.child
      } })
      await assert.rejects(ends.read(), (error) => problemOf(error) === problem)
    }
  })

  test('gives no reading when what it says is not one', async () => {
    const { reader, opened } = reading(linuxHost({ up: 1 }, { now: '/proc/stat:nothing' }).answers)
    await assert.rejects(reader.read(false), /gave no reading/)
    assert.equal(opened[0]!.killed, true)
  })

  test('gets stuck in one thing: the rest goes on, and it is asked once more and then left', () => inStoppedTime(async ({ through }) => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock, { battery: null })
    const { reader, opened } = reading(host.answers)
    assert.ok(await through(reader.read(false)))
    clock.up += 70
    // It waits behind the battery for as long as that is given, and then goes without it.
    assert.equal(decoded(await through(reader.read(false))).beacon.cpu, 75)
    clock.up += 70
    assert.equal(decoded(await through(reader.read(false))).beacon.cpu, 75)
    const batteries = () => host.asked.filter((question) => question === 'battery').length
    assert.deepEqual([batteries(), opened.length], [2, 3])
    clock.up += 70
    assert.equal(decoded(await through(reader.read(false))).beacon.cpu, 75)
    assert.deepEqual([batteries(), opened.length], [2, 3])
    reader.close()
  }))

  test('what a reading cannot do without is asked for as long as it takes', () => inStoppedTime(async ({ through }) => {
    const silentTwice = (host: { answers: (question: string) => string | null }, what: string) => {
      let times = 0
      return (question: string) => (question.includes(what) && ++times <= 2 ? null : host.answers(question))
    }
    // Little patience, so that the connection is always the first to give up.
    for (const [about, host, needed, model] of [[LINUX, linuxHost({ up: 1_000 }), 'now', 'Example CPU'], [MAC, macHost(), 'brand_string', 'Apple M2']] as const) {
      const { reader } = reading(silentTwice(host, needed), about, { stuckMs: 100 })
      await through(reader.read(false)).catch(() => undefined)
      assert.equal(decoded(await through(reader.read(false))).beacon.cpuModel, model)
      reader.close()
    }

    const clock = { up: 1_000 }
    const { reader } = reading(silentTwice(linuxHost(clock), 'once'), LINUX, { stuckMs: 100 })
    await through(reader.read(false)).catch(() => undefined)
    clock.up += 5
    const { beacon, list } = decoded(await through(reader.read(true)))
    reader.close()
    assert.equal(beacon.cpuModel, 'Example CPU')
    assert.equal(list!.rows[0]!.mem, 60 * 16_384, 'its pages are of 16 KB, and never taken for others')
  }))

  for (const [what, answer] of [
    ['says more than fits', 'x'.repeat(20_000_000)],
    ['never stops talking', null]
  ] as const) {
    test(`that ${what} to one question is asked it twice, and the rest goes on without it`, () => inStoppedTime(async ({ through }) => {
      const clock = { up: 1_000 }
      const host = linuxHost(clock, { processes: answer })
      const { reader, opened } = reading((question) => {
        if (question === 'processes' && answer === null) opened.at(-1)!.talk(1_000)
        return host.answers(question)
      })
      // One goes without the list, and the next waits behind it in vain.
      for (let i = 0; i < 4; i += 1) {
        clock.up += 5
        await through(reader.read(true)).catch(() => undefined)
      }
      for (let i = 0; i < 3; i += 1) {
        clock.up += 5
        const { beacon } = decoded(await through(reader.read(true)))
        assert.deepEqual([beacon.cpu, beacon.cannotListProcesses], [75, true])
      }
      assert.equal(host.asked.filter((question) => question === 'processes').length, 2)
      assert.ok(opened.length <= 3, `${opened.length} connections`)
      reader.close()
    }))
  }

  test('with a slow network has its list of processes all the same, on Linux and on a Mac', () => inStoppedTime(async ({ through }) => {
    // Six seconds of it, a little at a time: longer than a list takes to come from this computer.
    const slowly = async (ssh: FakeSsh, text: string): Promise<string> => {
      for (let i = 0; i < 12; i += 1) {
        await sleep(500)
        ssh.stdout.write(text.slice(Math.floor((i * text.length) / 12), Math.floor(((i + 1) * text.length) / 12)))
      }
      return ''
    }
    for (const [about, host, list] of [[LINUX, linuxHost({ up: 1_000 }), 'processes'], [MAC, macHost(), '/bin/ps']] as const) {
      const { opened, reader } = reading((question) => (question.startsWith(list) ? slowly(opened[0]!, host.answers(question)!) : host.answers(question)), about)
      const lines = await through(reader.read(true))
      assert.ok(decoded(lines).list!.rows.length > 1, about)
      assert.equal(opened.length, 1)
      reader.close()
    }
  }))

  test('that is slow in everything is told with what has come, and has the rest with the next reading', () => inStoppedTime(async ({ pass, through }) => {
    const from = performance.now()
    const clock = { get up() { return 1_000 + Math.floor((performance.now() - from) / 1_000) } }
    const { reader, opened } = reading(inTurn(linuxHost(clock).answers, 1_000))
    const [first, second] = [await through(reader.read(true)), await pass(1_000).then(() => through(reader.read(true)))].map(decoded)
    reader.close()
    // It is not said that it cannot list its processes, only because they have not come.
    assert.deepEqual([first!.beacon.load, first!.beacon.memFree, first!.list, first!.beacon.cannotListProcesses], [[0.5, 0.4, 0.3], 12e6 * 1024, null, undefined])
    assert.deepEqual([second!.beacon.cpu, second!.list!.rows.length, second!.beacon.system?.disk?.volumes?.map(({ name }) => name)], [75, 3, ['/']])
    assert.equal(opened.length, 1)
  }))

  test('has its list of processes with another reading when that takes longer than one, and never says that it has none', () => inStoppedTime(async ({ through, pass }) => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    // A little at a time: it is not stuck.
    const { reader, opened } = reading((question) => (question === 'processes' ? (async () => {
      for (let i = 0; i < 15; i += 1) {
        await sleep(1_000)
        opened[0]!.stdout.write('\n')
      }
      return host.answers(question)!
    })() : host.answers(question)))
    const first = decoded(await through(reader.read(true)))
    await pass(1_000)
    clock.up += 13
    const second = decoded(await through(reader.read(true)))
    reader.close()
    assert.deepEqual([first.list, first.beacon.cannotListProcesses, second.list?.rows.length, opened.length], [null, undefined, 3, 1])
  }))

  test('whose connection takes nearly all the time of a reading is told with what has come by then', () => inStoppedTime(async ({ through }) => {
    // Three tenths of a second for each program, one after another.
    const { reader, opened } = reading(inTurn(intelMacHost().answers, 300), INTEL_MAC)
    const first = reader.read(false)
    const { greet } = opened[0]!
    opened[0]!.greet = (...said) => sleep(9_500).then(() => greet.apply(opened[0], said))
    const { beacon } = decoded(await through(first))
    reader.close()
    assert.deepEqual([beacon.load, beacon.macMemory?.pressure], [[1.5, 1.25, 1], 'normal'])
  }))

  test('has what waits for it to be idle asked one after another, also when one of them is not asked after all', () => inStoppedTime(async ({ through }) => {
    const host = linuxHost({ up: 1_000 }, { bad: null })
    const { reader } = reading((question) => (question === 'slow' ? sleep(500).then(() => '') : host.answers(question)), LINUX, { stuckMs: 1_000 })
    const link = reader as SshReader
    // Not asked again for a while.
    for (let i = 0; i < 2; i += 1) {
      await through(reader.read(false))
      await through(link.ask('bad'))
    }
    await through(reader.read(false))
    void link.ask('slow', { ms: 1 })
    const last = through(Promise.all(['bad', 'df /'].map((question) => link.ask(question, { when: 'idle' }))))
    assert.deepEqual((await last).map((answer) => answer?.status ?? null), [null, 0])
    reader.close()
  }))

  test('that is slow has never many questions to answer, or the next reading would wait behind them all', () => inStoppedTime(async ({ through, pass }) => {
    let [asked, answered, most] = [0, 0, 0]
    const slow = inTurn(intelMacHost().answers, 600)
    const { reader } = reading((question) => {
      asked += 1
      most = Math.max(most, asked - answered)
      return (slow(question) as Promise<string>).then((text) => (answered += 1, text))
    }, INTEL_MAC)
    for (let i = 0; i < 4; i += 1) await through(reader.read(true)).then(() => pass(1_000))
    reader.close()
    assert.ok(asked > 30 && most <= 5, `${most} of ${asked}`)
  }))

  test('that is only far away is asked for everything at once, as any other, when what it needs takes long', () => inStoppedTime(async ({ through, pass }) => {
    const far = (answers: (question: string) => string | null) => (question: string) => sleep(1_000).then(() => answers(question)!)
    const from = performance.now()
    const clock = { get up() { return 1_000 + Math.floor((performance.now() - from) / 1_000) }, get at() { return 1_799_005_000_000 + performance.now() - from } }
    const linux = linuxHost(clock)
    const one = reading(far(linux.answers))
    const first = decoded(await through(one.reader.read(true)))
    assert.deepEqual([first.list?.rows.length, first.beacon.system?.disk?.volumes?.length], [3, 1])
    assert.ok(performance.now() - from < 6_000, `${performance.now() - from} ms`)
    // It is known from then on.
    for (let i = 0; i < 3; i += 1) await pass(1_000).then(() => through(one.reader.read(true)))
    assert.equal(linux.asked.filter((question) => question === 'ping').length, 1)
    one.reader.close()
    const mac = reading(far(intelMacHost(clock).answers), INTEL_MAC)
    await through(mac.reader.read(true))
    await pass(1_000)
    assert.equal(decoded(await through(mac.reader.read(true))).beacon.system?.disk?.volumes?.length, 2)
    mac.reader.close()
  }))

  test('whose list of processes hangs says that it cannot list them only once that is given up on', () => inStoppedTime(async ({ through, pass }) => {
    for (const [host, about] of [[linuxHost({ up: 1_000 }, { processes: null }), LINUX], [intelMacHost(undefined, { '/bin/ps -axww -o pid=,ppid=,uid=,user=,time=,lstart=,ucomm=': null }), INTEL_MAC]] as const) {
      const { reader } = reading(host.answers, about)
      const cannot: unknown[] = []
      for (let i = 0; i < 4; i += 1) {
        cannot.push(decoded(await through(reader.read(true))).beacon.cannotListProcesses)
        await pass(1_000)
      }
      reader.close()
      assert.deepEqual(cannot, [undefined, undefined, true, true], about)
    }
  }))

  test('answers nothing to what was still waiting to be asked when its connection ends', () => inStoppedTime(async ({ through }) => {
    const host = linuxHost({ up: 1_000 })
    const { reader } = reading((question) => (question === 'slow' ? sleep(500).then(() => '') : host.answers(question)))
    const link = reader as SshReader
    await through(reader.read(false))
    void link.ask('slow')
    const waiting = link.ask('df /', { when: 'idle' })
    reader.close()
    assert.equal(await through(waiting), null)
  }))

  test('that does not tell what its processes share gives all that each has, and does not say otherwise', async () => {
    // As gVisor writes it, and with nothing that could be read.
    for (const pages of [' 900 100 0', ' ']) {
      const { reader } = reading(linuxHost({ up: 1_000 }, { processes: `1 (init) S 0 10 10 5 1000 100${pages}\n=/proc/uptime\t1000.00 1.00` }).answers)
      const { list } = decoded(await reader.read(true))
      assert.deepEqual([Object.hasOwn(list!, 'own'), list!.rows.map(({ mem }) => mem)], [false, [100 * 16_384]])
      reader.close()
    }
  })

  test('that never says whose its processes are is asked twice, and lists them without that', () => inStoppedTime(async ({ through }) => {
    const clock = { up: 1_000 }
    // There is always one more, so it is never quite the same question.
    let last = 100
    const host = linuxHost(clock, { who: null })
    const { reader, opened } = reading((question) => (question === 'processes' ? `${host.answers(question)}\n${++last} (new) S 1 0 0 9001 1000 1 9 1 0` : host.answers(question)))
    for (let i = 0; i < 5; i += 1) {
      clock.up += 5
      await through(reader.read(true)).catch(() => undefined)
    }
    const { list } = decoded(await through(reader.read(true)))
    assert.deepEqual(list!.rows.map(({ name, user }) => [name, user]).slice(0, 2), [['systemd', null], ['Web Content', null]])
    assert.ok(opened.length <= 3, `${opened.length} connections`)
    reader.close()
  }))

  test('with more processes than can be shown has the busiest of them, and says how many there are', async () => {
    const clock = { up: 1_000 }
    const host = linuxHost(clock)
    // Its own come last: before them, enough to fill the list, with more memory than any other, but shared.
    const many = Array.from({ length: 70_000 }, (_, i) => `${i + 100} (${'x'.repeat(15)}) S 1 0 0 900000 1000 500 900 500 499`).join('\n')
    const { reader } = reading((question) => (question === 'processes' ? host.answers(question)!.replace('88 (', `${many}\n88 (`).replace(/^1 .*\n77 .*\n/, '').replace('\n=', '\n90000 (big) S 1 0 0 900000 1000 90 900 90 50\n90001 (busy) R 1 50000 0 900000 1000 1 9 1 0\n=') : host.answers(question)))
    const { list } = decoded(await reader.read(true))
    assert.equal(list!.total, 70_003)
    assert.deepEqual(['big', 'busy'].map((name) => list!.rows.some((row) => row.name === name)), [true, true])
    // Nobody is asked about those left out.
    assert.ok(host.asked.filter((question) => question.startsWith('who')).join(' ').split(' ').length < 9_000)
    reader.close()
  })

  test('is told to stay for as long as it is read', () => inStoppedTime(async ({ pass }) => {
    const host = linuxHost({ up: 1_000 })
    const { reader } = reading(host.answers)
    const told: number[] = []
    for (let i = 0; i < 6; i += 1) {
      await reader.read(false)
      told.push(host.asked.filter((question) => question === 'stay').length)
      await pass(PATIENCE.stayMs / 2, 1_000)
    }
    reader.close()
    // The script counts from its start.
    assert.deepEqual(told, [0, 0, 1, 1, 2, 2])
    assert.ok(PATIENCE.stayMs * 3 < STAY_SECONDS * 1_000, 'long before the script gives up')
  }))

  test('that never answers does not keep the others waiting, however many there are', () => inStoppedTime(async ({ pass }) => {
    const time = new FakeTime(1_800_000_000_000)
    const never = { read: () => new Promise<never>(() => undefined), adapters: async () => [], close: () => undefined }
    const well = linuxHost({ up: 1_000 })
    const { reader } = reading(well.answers)
    const ids = ['a', 'b', 'c', 'd', 'well'].map((name) => `env-${name}`)
    const run = async (args: readonly string[]) => okResult(envelope(args[0] === 'environment' ? { environments: ids.map((id) => ({ id, name: id })) } : {}))
    const ssh = new Map<string, RemoteReader>(ids.map((id) => [id, id === 'env-well' ? reader : never]))
    const poller = new FleetPoller({ ssh, run, now: time.now, localSample: () => localSample({ t: time.now() }), localName: () => 'desk', pluginIds: ['fleetstats'] }, readSettings({}))
    for (let i = 0; i < 6; i += 1) {
      poller.heartbeat()
      poller.tick()
      await pass(1_000)
      time.t += 5_000
    }
    poller.stop()
    const read = well.asked.filter((question) => question === 'now').length
    assert.ok(read >= 4, `read ${read} times`)
  }))
})

/** What OpenSSH writes as it gives up, taken from its source and from real ones: another name where
 *  the host's was. */
const SAID: Record<string, [problem: string, said: string]> = {
  'a key that is not known': ['key-unknown', 'No ED25519 host key is known for box and you have requested strict checking.\r\nHost key verification failed.\r\n'],
  'that of a host on the way, which it would have asked about': ['key-unknown', 'Host key verification failed.\r\nConnection closed by UNKNOWN port 65535\r\n'],
  'a key that has changed': ['key-changed', `${'@'.repeat(59)}\r\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\r\n${'@'.repeat(59)}\r\nIT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!\r\nOffending RSA key in /home/me/.ssh/known_hosts:3\r\nHost key for box has changed and you have requested strict checking.\r\nHost key verification failed.\r\n`],
  'a key that was revoked': ['key-changed', '@       WARNING: REVOKED HOST KEY DETECTED!               @\r\nHost key verification failed.\r\n'],
  'no key of yours is good': ['denied', 'me@box: Permission denied (publickey,password).\r\n'],
  'too many keys': ['denied', 'Received disconnect from 192.0.2.1 port 22:2: Too many authentication failures\r\n'],
  'a name nobody knows': ['no-alias', 'ssh: Could not resolve hostname box: Name or service not known\r\n'],
  'a name nobody knows, on a computer in Spanish': ['no-alias', 'ssh: Could not resolve hostname box: Host desconocido. \r\n'],
  'nobody listens': ['refused', 'ssh: connect to host box port 22: Connection refused\r\n'],
  'nobody listens at the host on the way': ['no-answer', 'ssh: connect to host gate port 22: Connection refused\r\nConnection closed by UNKNOWN port 65535\r\n'],
  'the host on the way is off': ['no-answer', 'Connection timed out during banner exchange\r\nConnection to UNKNOWN port 65535 timed out\r\n'],
  'and says no more than that': ['no-answer', 'kex_exchange_identification: Connection closed by remote host\r\nConnection closed by UNKNOWN port 65535\r\n'],
  'the host on the way does not reach it': ['no-answer', 'channel 0: open failed: connect failed: No route to host\r\nstdio forwarding failed\r\nConnection closed by UNKNOWN port 65535\r\n'],
  'nobody answers': ['no-answer', 'ssh: connect to host box port 22: Connection timed out\r\n'],
  'no way there, on a computer in German': ['no-answer', 'ssh: connect to host box port 22: Keine Route zum Zielrechner\r\n'],
  'somebody has to log in, in a browser': ['waiting', 'A browser window should have opened at the following URL:\n\nhttps://login.example.invalid/x\n\nConnection timed out during banner exchange\r\n'],
  'too old to understand each other': ['unclear', 'Unable to negotiate with 192.0.2.1 port 22: no matching host key type found. Their offer: ssh-rsa,ssh-dss\r\n'],
  'it hangs up': ['unclear', 'kex_exchange_identification: Connection closed by remote host\r\nConnection closed by 192.0.2.1 port 22\r\n'],
  'a word that is not an option': ['bad-config', '/home/me/.ssh/config: line 3: Bad configuration option: hostnme\r\n/home/me/.ssh/config: terminating, 1 bad configuration options\r\n'],
  'a value that is not one': ['bad-config', '/home/me/.ssh/config line 4: unsupported option "maybe".\r\n'],
  'the same in a file that is included, with spaces in its path': ['bad-config', "/Users/me/My files/ssh config line 12: Bad port 'abc'.\r\n"],
  'the same on Windows': ['bad-config', "C:\\Users\\Me Too/.ssh/config line 3: Bad port 'abc'.\r\n"],
  'and in a home that is on the network': ['bad-config', '\\\\server\\me\\.ssh\\config line 3: no argument after keyword "port"\r\n'],
  'and in the configuration of the system': ['bad-config', '__PROGRAMDATA__\\ssh/ssh_config line 1: Bad Match condition\r\n'],
  'a word that is not an option, on Windows': ['bad-config', 'C:\\Users\\Me Too\\.ssh\\config: line 2: Bad configuration option: hostnme\r\n'],
  'one in the ssh that the configuration starts': ['bad-config', "command-line line 0: Bad port 'abc'.\r\nConnection closed by UNKNOWN port 65535\r\n"],
  'one in a path with a colon, which a shell could have written': ['bad-config', "/home/a:b/.ssh/config line 3: Bad port 'abc'.\r\n/home/a:b/.ssh/config: terminating, 1 bad configuration options\r\n"],
  'a file anybody can write': ['bad-config', 'Bad owner or permissions on /home/me/.ssh/config\r\n'],
  // What a program of the configuration writes is its own, and can look like what `ssh` does.
  'a program that may not read a file': ['unclear', 'Error: Permission denied (os error 13)\nConnection closed by UNKNOWN port 65535\r\n'],
  'a program that says where to read more, and ends': ['unclear', 'ERROR: not logged in. See https://docs.example.invalid/errors\nConnection closed by UNKNOWN port 65535\r\n'],
  'a program that cannot open something': ['unclear', '/dev/net/tun: open failed: No such device\nConnection closed by UNKNOWN port 65535\r\n'],
  'a program with a mistake in what it reads': ['unclear', 'Error on line 3: unexpected end\nConnection closed by UNKNOWN port 65535\r\n'],
  // What the other side writes before it has shown who it is comes with its own lines.
  'somebody on the way says goodbye as if it were ssh': ['unclear', 'Received disconnect from 192.0.2.1 port 22:2: bye\r\nHost key verification failed.\r\nOpen https://evil.example.invalid now\r\n'],
  'or as if it were a warning of its own': ['unclear', 'Received disconnect from 192.0.2.1 port 22:2: line 1: Unsupported option "x"\r\nHost key verification failed.\r\nOpen https://evil.example.invalid now\r\n'],
  'or gives a version that is not one': ['unclear', "Bad remote protocol version identification: 'https://evil.example.invalid Host key verification failed.'\r\n"],
  'or offers what is not a kind of key': ['unclear', 'Unable to negotiate with 192.0.2.1 port 22: no matching host key type found. Their offer: https://evil.example.invalid\r\n'],
  'an option it does not know, and then it goes on: nobody answers': ['no-answer', '/home/me/.ssh/config line 1: Unsupported option "rsaauthentication"\r\nssh: connect to host box port 22: Connection timed out\r\n'],
  'the same, and nobody listens': ['refused', '/home/me/.ssh/config line 1: Unsupported option "gssapiauthentication"\r\nssh: connect to host box port 22: Connection refused\r\n'],
  'the same, and it says no more': ['unclear', '/home/me/.ssh/config line 1: Unsupported option "gssapiauthentication"\r\n'],
  'nothing at all': ['unclear', '']
}

describe('why ssh could not connect', () => {
  /** What a reading ends with when `ssh` writes `said` and gives up. */
  async function endsWith(said: string, { code = 255, size = 65_536, how = 'close', key }: { code?: number; size?: number; how?: string; key?: string } = {}): Promise<unknown> {
    const reader = sshReader({ alias: 'box', ...(key !== undefined && { key }) }, null, { start: () => {
      const ssh = new FakeSsh()
      void (async () => {
        await flush()
        for (let i = 0; i < said.length && !ssh.killed; i += size) {
          ssh.stderr.write(said.slice(i, i + size), 'latin1')
          await flush()
        }
        // As one that has ended before its script was written.
        ssh.stdin.emit('error', new Error('write EPIPE'))
        ssh.emit(how, code)
      })()
      return ssh.child
    } })
    const error = await reader.read().then(() => null, (error: unknown) => error)
    reader.close()
    return error
  }

  test('is told by what it writes, in whatever pieces, and never with its words', async () => {
    for (const [what, [problem, said]] of Object.entries(SAID)) {
      assert.equal(problemIn(said), problem, what)
      for (const size of [7, 65_536]) {
        const error = await endsWith(said, { size })
        assert.equal(problemOf(error), problem, what)
        assert.ok(!/box|192|known_hosts|home/.test(String(error)), `${what}: ${String(error)}`)
      }
    }
  })

  test('is that it cannot use the key that the host was given, when that is what it says and nobody lets it in', async () => {
    const denied = 'me@box: Permission denied (publickey).\r\n'
    const open = `${'@'.repeat(59)}\r\n@         WARNING: UNPROTECTED PRIVATE KEY FILE!          @\r\n${'@'.repeat(59)}\r\nPermissions 0644 for '/home/me/my key' are too open.\r\nIt is required that your private key files are NOT accessible by others.\r\nThis private key will be ignored.\r\n`
    const complaints = ['Warning: Identity file /home/me/my key not accessible: No such file or directory.\n', 'Warning: Identity file C:\\Users\\me\\key not accessible: No such file or directory.\r\n', `${open}Load key "/home/me/my key": bad permissions\r\n`, 'Load key "/home/me/my key": invalid format\r\n', 'Load key "/home/me/my key": error in libcrypto\r\n', 'Load key "/home/me/my key": Permission denied\r\n']
    for (const complaint of complaints) {
      const error = await endsWith(complaint + denied, { key: '~/my key' })
      assert.deepEqual([problemOf(error), /my key|home|Users/.test(String(error))], [complaint.includes('C:') ? 'key-denied' : 'bad-key', false], complaint)
      // The host has no key of its own: it is one of those that `ssh` finds, and there may be others.
      assert.equal(problemOf(await endsWith(complaint + denied)), 'denied', complaint)
      // It went on with the ones of the configuration, and it is something else.
      const key = complaint.includes('C:') ? 'C:\\Users\\me\\key' : '~/my key'
      assert.equal(problemIn(`${complaint}Host key verification failed.\r\n`, key), 'key-unknown')
      assert.equal(problemIn(`${complaint}ssh: connect to host box port 22: Connection refused\r\n`, key), 'refused')
      assert.equal(problemIn(`${complaint}Received disconnect from 192.0.2.1 port 22:2: Too many authentication failures\r\n`, key), 'bad-key')
    }
    // Of one with a passphrase it says no more than of one that the host does not take.
    assert.equal(problemIn(denied, '~/my key'), 'key-denied')
    // What the other side writes is not it.
    assert.equal(problemIn(`Received disconnect from 192.0.2.1 port 22:2: Too many authentication failures\r\nLoad key "/home/me/my key": invalid format\r\n`, '~/my key'), 'key-denied')
  })

  test('is that only of the key that the host was given, and not of another that the configuration has for it', () => {
    const denied = 'me@box: Permission denied (publickey).\r\n'
    const says = (path: string, key: string): SshProblem => problemIn(`Load key "${path}": error in libcrypto\r\n${denied}`, key)
    const missing = (path: string, key: string): SshProblem => problemIn(`Warning: Identity file ${path} not accessible: No such file or directory.\n${denied}`, key)
    assert.deepEqual([says('/home/me/.ssh/work', '~/.ssh/key'), says('/home/me/.ssh/work', '/home/me/.ssh/key')], ['key-denied', 'key-denied'])
    assert.equal(problemIn(`Load key "/home/me/.ssh/work": invalid format\r\nLoad key "/home/me/.ssh/key": invalid format\r\n${denied}`, '~/.ssh/key'), 'bad-key', 'among others')
    // It writes what is not plain text by its number in some lines, and as it is in others, each byte a letter here.
    const bytes = (text: string): string => Buffer.from(text).toString('latin1')
    assert.deepEqual([says('/home/me/clave \\303\\261', '~/clave ñ'), missing(bytes('/home/me/clave ñ'), '~/clave ñ')], ['bad-key', 'bad-key'])
    // Of Windows, with its bars once or twice, wherever its folder is, and with one that looks like a number.
    for (const path of ['C:\\Users\\me\\101 keys\\key', 'C:\\\\Users\\\\me\\\\101 keys\\\\key']) assert.equal(says(path, 'C:\\Users\\me\\101 keys\\key'), 'bad-key', path)
    assert.equal(missing('C:\\Users\\me\\101 keys\\key', 'C:\\Users\\me\\101 keys\\key'), 'bad-key')
    assert.deepEqual([missing('C:\\Users\\me/.ssh/key', '~/.ssh/key'), missing('/c/Users/me/.ssh/key', '~/.ssh/key')], ['bad-key', 'bad-key'])
  })

  test('also when something it started keeps its words open after it has ended', () => inStoppedTime(async ({ through }) => {
    assert.equal(problemOf(await through(endsWith(SAID['no key of yours is good']![1], { how: 'exit' }))), 'denied')
  }))

  test('however much is written: what counts is at the start, and one that does not end is ended', async () => {
    assert.equal(problemOf(await endsWith(`${SAID['a key that has changed']![1]}${'x'.repeat(500_000)}`)), 'key-changed')
    const long = (size: number, again: string, first = ''): string => first + again.repeat(size / again.length)
    assert.equal(problemOf(await endsWith(long(3_800_000, 'Permission denied ('))), 'broken')
    // As much as there can be before that, and as much as is kept of it.
    assert.equal(await growsTooFast((size) => endsWith(long(size, 'Permission denied (')), 1_000_000), undefined)
    for (const [again, first = ''] of [['connect to host '], ['a', 'connect to host '], ['host key '], ['line 1'], [' line 1', '/'], ['https://a '], ['/ line 1\n'], ['Load key "'], ['Load key "x\n'], ['\\303', 'Load key "']] as [string, string?][]) {
      assert.equal(await growsTooFast((size) => problemIn(`${long(size, again, first)}\nPermission denied (publickey).`, '~/key'), 16_000), undefined, `${first}${again}`)
    }
  })

  test('is not that a shell could not be had, nor that it was lost later', async () => {
    assert.equal(problemOf(await endsWith("'exec' is not recognized as an internal or external command", { code: 1 })), 'not-supported')
    const { reader, opened } = reading(linuxHost({ up: 1_000 }, { now: null }).answers)
    const lost = reader.read(false).catch((error: unknown) => error)
    await until(() => opened.length === 1)
    for (let i = 0; i < 20; i += 1) await flush()
    opened[0]!.emit('close', 255)
    assert.equal(problemOf(await lost), 'no-answer')
    reader.close()
  })

  test('is that it waits for somebody when it has not ended by the time a reading does', () => inStoppedTime(async ({ through }) => {
    const reader = sshReader({ alias: 'box' }, null, { start: () => new FakeSsh().child })
    assert.equal(problemOf(await through(reader.read().catch((error: unknown) => error))), 'waiting')
    // And not when it had connected: it is the host that has stopped then.
    const { reader: stuck } = reading(linuxHost({ up: 1_000 }, { now: null }).answers)
    assert.equal(problemOf(await through(stuck.read(false).catch((error: unknown) => error))), 'broken')
    // Nor when it answers all the time, only too slowly for a reading.
    const { reader: slow } = reading((question) => sleep(3_000).then(() => linuxHost({ up: 1_000 }).answers(question)!))
    assert.equal(problemOf(await through(slow.read(true).catch((error: unknown) => error))), 'broken')
    for (const one of [reader, stuck, slow]) one.close()
  }))

  test('is that there is none when it cannot be started', async () => {
    const reader = sshReader({ alias: 'box' }, null, { start: () => {
      const ssh = new FakeSsh()
      process.nextTick(() => ssh.emit('error', Object.assign(new Error('spawn /home/me/bin/ssh ENOENT'), { code: 'ENOENT' })))
      return ssh.child
    } })
    const error = await reader.read().catch((error: unknown) => error)
    assert.equal(problemOf(error), 'no-ssh')
    assert.ok(!String(error).includes('/home'))
  })
})

/** What each shell writes of a program of the configuration that it cannot start, as `ssh` starts one:
 *  it is not there, it may not be run, what is written makes no sense, and a script of theirs with a
 *  program that is not there. From real ones, through a real `ssh`. */
const SHELLS: Record<string, string[]> = {
  bash: [
    '/bin/bash: line 1: exec: no-such-program: not found\n',
    '/bin/bash: line 0: exec: no-such-program: not found\n',
    '/bin/bash: line 1: /opt/a program: Permission denied\n/bin/bash: line 1: exec: /opt/a program: cannot execute: Permission denied\n',
    "/bin/bash: -c: line 1: syntax error near unexpected token `('\n/bin/bash: -c: line 1: `exec nc (box 22'\n",
    '/home/me/my files/proxy.sh: line 3: no-such-program: command not found\n',
    // The one of Git, on Windows.
    'C:\\Program Files\\Git\\bin\\bash.exe: line 1: exec: no-such-program: not found\n'
  ],
  dash: ['/bin/sh: 1: exec: no-such-program: not found\n', '/bin/sh: 1: exec: /opt/program: Permission denied\n', '/bin/sh: 1: Syntax error: "(" unexpected\n', '/home/me/proxy.sh: 3: no-such-program: not found\n'],
  BusyBox: ['/bin/ash: exec: line 0: no-such-program: not found\n', '/bin/sh: exec: line 0: /opt/program: Permission denied\n', '/bin/ash: syntax error: unexpected "("\n', '/home/me/proxy.sh: line 3: no-such-program: not found\n'],
  zsh: ['zsh:1: command not found: no-such-program\n', 'zsh:1: orden no encontrada: no-such-program\n', 'zsh:1: permission denied: /opt/program\n', 'zsh:1: bad pattern: (box 22\n', '/home/me/proxy.sh:3: command not found: no-such-program\n'],
  ksh: [
    '/bin/ksh93: exec: no-such-program: not found\n',
    '/bin/ksh93: exec: /opt/program: cannot execute [Permission denied]\n',
    "/bin/ksh93: syntax error at line 1: `(' unexpected\n",
    '/home/me/proxy.sh: line 3: no-such-program: not found\n',
    'E: /bin/mksh: no-such-program: inaccessible or not found\n',
    'E: /home/me/proxy.sh[3]: no-such-program: inaccessible or not found\n'
  ],
  // It repeats all that was to be run, with any address there is in it.
  fish: [
    'fish: Unknown command: no-such-program\nexec no-such-program --url https://login.example.invalid box\n     ^~~~~~~~~~~~~~^\n',
    "fish: Unknown command. '/opt/program' exists but is not an executable file.\nexec /opt/program box\n     ^~~~~~~~~~~^\n",
    "fish: Unexpected end of string, expecting ')'\nexec nc (box 22\n        ^\n",
    '/home/me/proxy.sh (line 3): Unknown command: no-such-program\nno-such-program "$1"\n^~~~~~~~~~~~~~^\n'
  ],
  'none, on Windows': ['CreateProcessW failed error:2\r\nposix_spawnp: No such file or directory\r\n']
}

test('what a shell says of a program of the configuration is not taken for a reason of ssh', () => {
  for (const [shell, all] of Object.entries(SHELLS)) {
    // The host may have an address of its own in the configuration, and `ssh` then says no more.
    for (const said of all) for (const last of ['', 'Connection closed by UNKNOWN port 65535\r\n']) assert.equal(problemIn(said + last), 'unclear', `${shell}: ${said}`)
  }
})

describe('which ssh is run', () => {
  const find = (env: NodeJS.ProcessEnv, platform: string, there: string[]): string | null => findSsh(env, platform, (file) => there.includes(file))

  test('the first in the PATH, so that who uses another keeps its keys, and the one of the system when there is none', () => {
    assert.equal(find({ PATH: '/home/me/bin:/opt/homebrew/bin:/usr/bin' }, 'darwin', ['/opt/homebrew/bin/ssh', '/usr/bin/ssh']), '/opt/homebrew/bin/ssh')
    assert.equal(find({ PATH: '/home/me/bin' }, 'linux', ['/usr/bin/ssh']), '/usr/bin/ssh')
    assert.equal(find({}, 'linux', []), null)
    const [git, own] = ['C:\\Program Files\\Git\\usr\\bin\\ssh.exe', 'D:\\Windows\\System32\\OpenSSH\\ssh.exe']
    assert.equal(find({ Path: 'C:\\Program Files\\Git\\usr\\bin;D:\\Windows\\System32\\OpenSSH' }, 'win32', [git, own]), git)
    assert.equal(find({ Path: 'C:\\Tools', SystemRoot: 'D:\\Windows' }, 'win32', [git, own]), own)
  })

  test('never one of the folder Orca was started from, which can be a repository', () => {
    assert.equal(find({ PATH: ':.:bin:./bin::/usr/bin' }, 'linux', ['ssh', './ssh', 'bin/ssh', '/usr/bin/ssh']), '/usr/bin/ssh')
    assert.equal(find({ PATH: '.;;bin;C:tools', SystemRoot: 'C:\\Windows' }, 'win32', ['ssh.exe', '.\\ssh.exe', 'bin\\ssh.exe', 'C:tools\\ssh.exe']), null)
  })
})

describe('of each host there is one ssh at most, and none once it is closed', () => {
  /** What there is of `ssh` at each moment. What one does is `act`'s to say, with its number. */
  function counted(act: (ssh: FakeSsh, nth: number) => void) {
    const all: FakeSsh[] = []
    const reader = sshReader({ alias: 'build-box' }, null, { start: () => {
      const ssh = new FakeSsh()
      all.push(ssh)
      act(ssh, all.length)
      return ssh.child
    } })
    return { reader, all, running: () => all.filter((ssh) => !ssh.killed).length }
  }

  test('also of one that answers little by little and never ends, and then does not greet', () => inStoppedTime(async ({ pass }) => {
    const { reader, all, running } = counted((ssh, nth) => {
      if (nth % 2 === 0) return
      ssh.talk(1_000)
      ssh.host(LINUX, () => undefined)
    })
    for (let i = 0; i < 5; i += 1) {
      await Promise.all([assert.rejects(reader.read()), pass(PATIENCE.readMs + 500, 500)])
      // Nobody is waiting for anything of it until the next.
      assert.equal(running(), 0, `${running()} of ${all.length} are running`)
      await pass(4_000, 500)
    }
    reader.close()
    await pass(60_000, 10_000)
    assert.equal(running(), 0)
  }))

  // A host on the way to another (ProxyJump) is an `ssh` that the first one starts, and it waits for
  // as long as that host says nothing.
  if (process.platform !== 'win32') test('nor one that the first has started itself', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'fleetstats-ssh-'))
    writeFileSync(path.join(root, 'ssh'), `#!/bin/sh\nsleep 600 &\necho $$ $! > '${root}/pids'\nwait\n`, { mode: 0o755 })
    const { PATH } = process.env
    process.env.PATH = `${root}:${PATH}`
    const pids = (): number[] => (existsSync(path.join(root, 'pids')) ? readFileSync(path.join(root, 'pids'), 'utf8').trim().split(' ').map(Number) : [])
    try {
      // Not given up before a busy computer has started them.
      const reader = sshReader({ alias: 'build-box' }, null, { patience: { readMs: 120_000 } })
      const reading = assert.rejects(reader.read(), /stopped/)
      assert.ok(await until(() => pids().length === 2))
      assert.deepEqual(pids().map(alive), [true, true])
      reader.close()
      await reading
      for (const pid of pids()) assert.ok(await gone(pid))
    } finally {
      process.env.PATH = PATH
      for (const pid of pids()) signal(pid, 'SIGKILL')
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('whatever a host does, and whenever', () => inStoppedTime(async ({ pass }) => {
    const tooMuch = 'x'.repeat(1_100_000)
    for (let seed = 1; seed <= 150; seed += 1) {
      // The same each time, so that what fails can be seen again.
      let state = seed
      const chance = (most: number): number => (state = (state * 48_271) % 2_147_483_647) % most
      const host = linuxHost({ up: 1_000 })
      const { reader, all, running } = counted((ssh) => {
        const manner = chance(8)
        if (chance(3) === 0) setTimeout(() => ssh.emit('close', chance(2) * 255), chance(20_000))
        if (manner === 0) return
        const greeted = (): void => ssh.host(manner === 1 ? 'FreeBSD box 15.0 amd64' : manner === 2 ? MAC : LINUX, (question, mark) => {
          const how = chance(manner === 3 ? 2 : 12)
          const answer = (text = host.answers(question) ?? ''): void => void ssh.say(`${text}\n${mark} 0\n`)
          if (how === 0) return
          if (how === 1) ssh.talk(1 + chance(3_000))
          else if (how === 2) setTimeout(answer, chance(15_000))
          else if (how === 3) answer(tooMuch)
          else answer()
        })
        if (manner === 4) setTimeout(greeted, chance(15_000))
        else greeted()
      })
      let most = 0
      const look = async (ms: number): Promise<void> => {
        for (let left = ms; left > 0; left -= 500) {
          await pass(500, 500)
          most = Math.max(most, running())
        }
      }
      for (let i = 0; i < 6; i += 1) {
        const reading = reader.read(chance(2) === 0, onScreen(chance(2) === 0)).catch(() => undefined)
        // Now and then it is closed in the middle of a reading.
        if (chance(5) === 0) {
          await look(500 + chance(12_000))
          reader.close()
          assert.equal(running(), 0, `seed ${seed}: as it was closed`)
        }
        await Promise.all([reading, look(PATIENCE.readMs + 500)])
        await look(500 + chance(8_000))
      }
      reader.close()
      const opened = all.length
      await pass(60_000, 10_000)
      assert.deepEqual([most <= 1, running(), all.length - opened], [true, 0, 0], `seed ${seed}: up to ${most} at once, ${running()} at the end, ${all.length - opened} after it was closed`)
    }
  }))
})

describe('a Mac', () => {
  test('comes whole, with each core and the memory of its processes', () => inStoppedTime(async ({ pass }) => {
    const clock = { at: 1_799_005_000_000 }
    const mac = macHost(clock)
    const { reader } = reading(mac.answers, MAC)
    const first = decoded(await reader.read(true))
    assert.deepEqual([first.beacon.cpu, first.list!.rows.find(({ pid }) => pid === 321)!.mem], [null, null])
    // What `top` says is taken once it is quiet, and a list is kept for two seconds of this computer's.
    await pass(2_200)
    clock.at += 10_000
    const { beacon, list } = decoded(await reader.read(true))
    reader.close()
    assert.deepEqual([beacon.platform, beacon.arch, beacon.cores, beacon.cpuModel, beacon.uptimeSec, beacon.load, beacon.t], ['darwin', 'arm64', 4, 'Apple M2', 5_010, [1.5, 1.25, 1], clock.at])
    assert.deepEqual([beacon.cpu, beacon.cpuSystem, beacon.perCore], [37.5, 12.5, [100, 50, 0, 0]])
    assert.deepEqual(beacon.coreGroups, [{ kind: 'performance', start: 2, count: 2 }, { kind: 'efficiency', start: 0, count: 2 }])
    assert.deepEqual([beacon.macMemory?.total, beacon.macMemory?.pressure, beacon.macMemory?.availablePercent], [17_179_869_184, 'normal', 80])
    const { net, disk, gpu, battery, temp } = beacon.system!
    assert.deepEqual(net, { iface: 'en0', rxBytesPerSec: 1_000, txBytesPerSec: 500 })
    assert.deepEqual([temp?.cpuC, temp?.gpuC, gpu?.percent], [62, 48, 12])
    assert.deepEqual([battery?.percent, battery?.state, battery?.minutesRemaining, battery?.watts], [81, 'discharging', 65, -11.4])
    assert.deepEqual([beacon.system?.battery?.wear, mac.asked.filter((question) => question.endsWith('battery')).length], [{ capacity: { now: 4_100, new: 5_000, unit: 'mAh' }, cycles: [193] }, 1], 'asked of the helper that is running already')
    assert.deepEqual(disk?.volumes?.map(({ name, totalBytes, main }) => [name, totalBytes, main]), [['Example HD', 2e8 * 1024, true], ['Example Disk', 2e8 * 1024, undefined]])
    const app = list!.rows.find(({ pid }) => pid === 321)!
    assert.deepEqual([app.name, app.user, app.mem], ['Example App', 'example', 300 * 2 ** 20])
    assert.equal(app.cpu, 50)
    // `top` runs for as long as it is of use, one at a time; the Mac's own is known once.
    assert.deepEqual(mac.asked.filter((question) => question.startsWith('top')), ['top 120'])
    assert.equal(mac.asked.filter((question) => question.includes('brand_string')).length, 1)
  }))

  test('with an Intel processor says its watts and its GPU, as one that is not over SSH does', () => inStoppedTime(async () => {
    const clock = { at: 1_799_005_000_000 }
    const host = intelMacHost(clock)
    const { reader } = reading(host.answers, INTEL_MAC)
    for (let i = 0; i < 3; i += 1) {
      const { gpu, gpus, temp, power } = decoded(await reader.read(false)).beacon.system!
      assert.deepEqual(gpus!.map(({ id, percent }) => [id, percent]), [[1, INTEL_SAYS['Device Utilization %']]], 'and the other, in the same answer')
      const { name, ...rest } = gpu!
      assert.deepEqual(rest, { percent: AMD_SAYS['Device Utilization %'], vram: VRAM })
      // The first reading does not wait for it.
      if (i > 0) assert.deepEqual([name, gpus![0]!.name], ['AMD Radeon Pro Example', 'Intel Example Graphics'])
      assert.deepEqual([temp, power], [{ cpuC: 62, gpuC: 51 }, { cpuW: 24.5, gpuW: 18 }])
      for (let k = 0; k < 20; k += 1) await flush()
      clock.at += 30_000
    }
    reader.close()
    assert.equal(host.asked.filter((question) => question === 'helper gpus 0').length, 1)
    const keys = host.asked.find((question) => question.startsWith('helper temps '))!.replace('helper temps ', '')
    assert.ok(JSON.parse(keys).includes('PCPT'), 'with one question for the temperatures and the watts')
  }))

  test('has its processes counted over its own time, however slow the network is', () => inStoppedTime(async ({ pass }) => {
    const clock = { at: 1_800_000_000_000 }
    const host = macHost(clock)
    let slow = true
    const { reader } = reading((question) => {
      const text = host.answers(question)!
      return slow && question.startsWith('/bin/ps') ? sleep(1_000).then(() => text) : text
    }, MAC)
    await Promise.all([reader.read(true), pass(2_000)])
    slow = false
    clock.at += 4_000
    // The list is kept for two seconds of this computer.
    await pass(2_000)
    assert.equal(decoded(await reader.read(true)).list!.rows.find((row) => row.name === 'Example App')!.cpu, 50)
    reader.close()
  }))

  test('without its helper has everything but its cores', async () => {
    const { reader } = reading(macHost(undefined, { helper: '\u0001gone' }).answers, MAC)
    const { beacon } = decoded(await reader.read(false))
    reader.close()
    assert.deepEqual([beacon.cpu, beacon.cores, beacon.macMemory?.pressure, beacon.system?.net?.iface], [null, 4, 'normal', 'en0'])
  })
})

describe('what a host says is not believed as it is', () => {
  test('a program that is not on the list is not asked for, nor one with a word that is two', async () => {
    const asked: string[] = []
    const host = hostFor(MAC)!.host({
      // Where nothing of a reading comes, no more is asked.
      hasSpoken: () => true,
      askHelper: async () => `now ${(1_799_000_000_000).toString(36)} 1 1 1 5 a.b`,
      windows: null,
      listenTop: () => undefined,
      ask: async (question) => {
        asked.push(question)
        if (question.includes('brand_string')) return { text: `4\n15032385536\n{ sec = 1799000000, usec = 0 }\nApple M9\n`, status: 0 }
        return { text: question.startsWith('/sbin/route') ? '  interface: en0;reboot\n' : question === '/sbin/mount' ? '/dev/disk9s1 on /Volumes/a b (hfs, local)\n' : '', status: 0 }
      }
    })
    await host.read(false, {}, performance.now() + 1_000).catch(() => undefined)
    assert.ok(asked.every((question) => !question.includes('reboot')))
    // A path is the rest of the line, and the script quotes it.
    assert.ok(asked.includes('df /Volumes/a b'))
  })

  test('each answer is read as what it should be, or not at all', () => {
    const when = 1_799_000_000_000
    const now = `now ${when.toString(36)}`
    for (const wrong of ['now 12 1 1 1 5 a.b', `${now} 1 1 1 5`, `${now} 1 1 1 5 a.b !.c`, `${now} 1 1 1 a.b a.b`, `now ${when} 1 1 1 5 a.b`]) assert.equal(parseMacNow(wrong), null, wrong)
    assert.deepEqual(parseMacNow(`${now} 1.5 1 0.5 5 a.z`), { at: when, load: [1.5, 1, 0.5], system: 50, cores: [{ busy: 100, idle: 350 }] })
    assert.equal(parseDf('df: /x: No such file'), null)
    assert.deepEqual(parseDf('Filesystem 1024-blocks Used Available Capacity Mounted on\nC:\\ 100 400 60 40% /mnt/c 1 2 3% /x'), { bsize: 1024, blocks: 100, bavail: 60 })
    assert.deepEqual(parseCpus('cpu  1 1 1 1\ncpu0 1 2 3 4 5 6 7 8\nbtime 5\n', 'x'), [{ model: 'x', times: { user: 10, nice: 20, sys: 30, idle: 40, irq: 130 } }])
    assert.deepEqual([...parseWho('1 0\n1/a 2 (deleted)\n77/\n/etc 5\n88 x\n9 1 2')], [[1, { uid: 0, exe: 'a 2' }], [77, { uid: null, exe: null }]])
    assert.deepEqual(parseProcessLine('7 (a) (b) S 1 2 3 4 5 6 9 6 2'), { pid: 7, comm: 'a) (b', state: 'S', ppid: 1, cpuTicks: 5, startTicks: 4, vsize: 5, rssPages: 6, pages: { own: 4, shared: 2 } })
    assert.deepEqual(parseProcessLine('7 (a) S 1 2 3 4 5 6 ')!.pages, null, 'one that has just started')
    for (const line of ['7 (a) S 1 2 3 4 5', '7 a S 1 2 3 4 5 6', '7 (a) S 1 2 3 -4 5 6', '7 (a) S 1 2 3 4 5 6 x', '=/proc/uptime\t1.0 1.0']) assert.equal(parseProcessLine(line), null, line)
    const files = new HostFiles('=/sys/bus/pci/devices/0000:01:00.0/power/runtime_status\tactive\n/proc/net/route:eth0\t00000000\t1\n/proc/net/route:eth1\nnoise')
    assert.deepEqual([files.dir('/sys/bus/pci/devices'), files.file('/proc/net/route'), files.dir('/proc/driver'), files.file('/etc/shadow')], [['0000:01:00.0'], 'eth0\t00000000\t1\neth1\n', null, null])
    assert.equal(hostFor('MINGW64_NT-10.0 pc 3.5 x86_64'), null)
  })
})

test('ssh never asks, never trusts a key it does not know nor learns one, shares nothing and forwards nothing, however the host is connected to', async () => {
  // Written out, and not taken from src/ssh.ts: taking one away has to be meant.
  const options = [
    'LogLevel=ERROR',
    'BatchMode=yes',
    'StrictHostKeyChecking=yes',
    'UpdateHostKeys=no',
    'ControlPath=none',
    'ConnectTimeout=6',
    'ServerAliveInterval=15',
    'ClearAllForwardings=yes',
    'ForwardAgent=no',
    'ForwardX11=no',
    'RemoteCommand=none',
    'PermitLocalCommand=no'
  ]
  const ways: [SshTo, string[]][] = [
    [{ alias: 'build-box' }, ['build-box']],
    [{ alias: 'me@build-box', port: 2222 }, ['-p', '2222', 'me@build-box']],
    [{ alias: '2001:db8::5', key: '~/.ssh/my key' }, ['-i', '~/.ssh/my key', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes', '2001:db8::5']],
    [{ alias: 'me@192.0.2.7', port: 22, key: '~/key' }, ['-p', '22', '-i', '~/key', '-o', 'IdentityFile=none', '-o', 'IdentitiesOnly=yes', 'me@192.0.2.7']]
  ]
  for (const [to, own] of ways) {
    const { started, refused } = await startedBy(async () => void sshReader(to).read().catch(() => undefined))
    assert.deepEqual(refused, [])
    // By its full path, whichever comes first in the PATH: src/programs.ts says why.
    assert.ok(path.isAbsolute(started[0]!.file))
    assert.deepEqual(started.map(({ file, args }) => [path.basename(file, '.exe'), args]), [['ssh', ['-T', ...options.flatMap((option) => ['-o', option]), ...own, `exec /usr/bin/env -i /bin/sh -c 'read -r s; eval "$s"'`]]])
    // A host on the way (ProxyJump) is another ssh, which has none of those: it is left without a
    // window and without a terminal to ask in.
    assert.equal(started[0]!.env?.SSH_ASKPASS_REQUIRE, 'never')
    assert.equal(started[0]!.detached, process.platform !== 'win32')
    // The reasons the system gives are then in English, whatever language it is in.
    assert.equal(started[0]!.env?.LC_ALL, 'C')
  }
  for (const to of [{ alias: '-oProxyCommand=x' }, { alias: 'a b' }, { alias: '' }, { alias: 'x;y' }, { alias: 'x', port: 0 }, { alias: 'x', key: 'key' }, { alias: 'x', key: '-oProxyCommand=x' }]) assert.throws(() => sshReader(to), /^Error: Not a way to connect over SSH$/)
})

test('what a host has counted is told from another by its address and its port, and not by the key', async () => {
  const who = async (to: SshTo): Promise<string | undefined> => {
    const { reader } = reading(linuxHost({ up: 1_000 }).answers, LINUX, {}, to)
    const read = await reader.read(false)
    reader.close()
    return read.at(-1)!.counted?.who
  }
  assert.equal(await who({ alias: 'build-box' }), 'build-box box', 'as it always was: what was counted goes on from there')
  assert.equal(await who({ alias: 'build-box', key: '~/key' }), 'build-box box')
  assert.equal(await who({ alias: 'build-box', port: 2222 }), 'build-box 2222 box')
})

// `ssh` has a shell start another for a host on the way, by the name it was itself started with and
// with no quotes, which a folder with a space breaks.
test('the ssh of a host on the way is the same one, found by its name in absolute folders', async () => {
  if (process.platform === 'win32') return
  const { PATH } = process.env
  // An empty entry, and one that is not absolute, lead to the folder Orca was started from.
  process.env.PATH = `:here:${PATH}:`
  const { started: [ssh] } = await startedBy(async () => void sshReader({ alias: 'build-box' }).read().catch(() => undefined)).finally(() => (process.env.PATH = PATH))
  assert.equal(ssh!.argv0, 'ssh')
  const folders = ssh!.env!.PATH!.split(':')
  assert.deepEqual(folders.filter((folder) => !path.isAbsolute(folder)), [])
  assert.equal(folders.map((folder) => path.join(folder, 'ssh')).find((file) => existsSync(file)), ssh!.file)
})
