// The Windows of a WSL that is read over SSH (src/ssh-windows.ts): what is read of it; that there are two PowerShells on
// it only until one has answered, and that the WSL loses nothing for that; what goes wrong, and that none of it is of the WSL. The
// computers are invented (fake-hosts.ts). What each shell does with the script is in ssh-scripts.test.ts, and
// tools/smoke-ssh.ts reads a real one.
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon } from '../src/beacon.ts'
import type { SshProblem, SshTo } from '../src/model.ts'
import { SSH_RETRY } from '../src/poller.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { PATIENCE, problemOf, sshReader, type ReadLine, type SshReader } from '../src/ssh.ts'
import { parseOnce, parseOs, windowsReader, WINDOWS_HOST_SCRIPT } from '../src/ssh-windows.ts'
import { HOST_SCRIPT } from '../src/win-host.ts'
import { computer, decoded, FakeSsh, inTurn, linuxHost, windowsHost, type Answers } from './fake-hosts.ts'
import { sleep } from '../tools/smoke.ts'
import { inStoppedTime, onScreen } from './helpers.ts'

const TO: SshTo = { alias: 'build-box' }
const beaconIn = (lines: readonly ReadLine[]) => decodeBeacon(lines.at(-1)!.line)!
type Computer = ReturnType<typeof computer>
type Time = Parameters<Parameters<typeof inStoppedTime>[0]>[0]

type Said = ReturnType<typeof beaconIn> | SshProblem

/** The two readers of a computer, read as the poller does: the Windows once its WSL has been, then neither waits for the
 *  other, and one that fails is left alone for longer each time. */
function both(from: Pick<Computer, 'start'>, patience: Partial<typeof PATIENCE> = {}) {
  const wsl = sshReader(TO, '1.2.3', { start: from.start, patience })
  const windows = windowsReader(wsl)
  /** What each reading of the WSL said, and what its Windows had said last by then. */
  const readings: { wsl: Said; windows: Said | null }[] = []
  let last: Said | null = null
  let isThere = false
  let isReading = false
  let due = Number.NEGATIVE_INFINITY
  let failures = 0
  const read = async (): Promise<void> => {
    if (!isThere || isReading || performance.now() < due) return
    isReading = true
    last = await windows.read(true, onScreen()).then(beaconIn, problemOf)
    failures = typeof last === 'string' ? failures + 1 : 0
    due = failures === 0 ? Number.NEGATIVE_INFINITY : performance.now() + Math.min(SSH_RETRY.itself.most, SSH_RETRY.itself.first * 2 ** (failures - 1))
    isReading = false
  }
  return {
    wsl,
    windows,
    readings,
    /** `clocks` go on with the time that passes. */
    async read(time: Time, times = 1, clocks: { up: number }[] = [], every = 5_000): Promise<(typeof readings)[number]> {
      for (let i = 0; i < times; i += 1) {
        const at = performance.now()
        void read()
        const said = await time.through(wsl.read(true, onScreen()).then(beaconIn, problemOf))
        if (!isThere && typeof said === 'object') {
          isThere = true
          void read()
        }
        for (let left = at + every - performance.now(); left > 0; left -= 100) await time.pass(100, 100)
        for (const clock of clocks) clock.up += (performance.now() - at) / 1_000
        readings.push({ wsl: said, windows: last })
      }
      return readings.at(-1)!
    },
    close(): void {
      wsl.close()
      windows.close()
    }
  }
}

/** The connection for the Windows is cut. */
const cut = (from: Computer): void => void from.opened.filter((_, i) => from.connections[i] === 'windows').at(-1)!.emit('close', 255)

const figures = (reading: Said | null) => {
  assert.ok(reading !== null && typeof reading === 'object', String(reading))
  return reading
}

describe('what is read of it', () => {
  test('is all that this computer says of itself when it is a Windows', () => inStoppedTime(async (time) => {
    const clock = { up: 9_000 }
    const from = computer({ windows: windowsHost(clock).answers })
    const it = both(from)
    await it.read(time, 7, [clock])
    const lines = await time.through(it.windows.read(true, onScreen()))
    const beacon = beaconIn(lines)
    assert.deepEqual([beacon.hostname, beacon.platform, beacon.arch, beacon.release, beacon.cpuModel, beacon.cores, beacon.uptimeSec], ['example-pc', 'win32', 'x64', '10.0.26100', 'Example CPU 2-Core Processor', 2, 9_035])
    // By their number, whichever came first; and of the first, a fifth for the system.
    assert.deepEqual([beacon.cpu, beacon.perCore, beacon.cpuSystem], [75, [100, 50], 10])
    assert.deepEqual([beacon.memTotal, beacon.memFree, beacon.system?.winMemory?.available], [64 * 2 ** 30, 40 * 2 ** 30, 40 * 2 ** 30])
    const { net, disk, gpu, battery, temp, power, speed } = beacon.system!
    assert.deepEqual(net, { iface: 'Ethernet-3', rxBytesPerSec: 5_000, txBytesPerSec: 500 })
    assert.deepEqual([disk?.totalBytes, disk?.usedBytes, disk?.readBytesPerSec, disk?.writeBytesPerSec, disk?.volumes?.map(({ name, main }) => [name, main])], [1e12, 8e11, 1_000, 2_000, [['System (C:)', true], ['Data (D:)', undefined]]])
    assert.deepEqual([gpu?.name, gpu?.percent, gpu?.vram], ['Example GPU 9000', 33, { used: 2 ** 30, total: 8 * 2 ** 30 }])
    assert.deepEqual([battery?.present, temp?.cpuC, temp?.cpuZone, power?.cpuW, speed?.baseMhz], [false, 61, true, 60, 4_300])
    assert.deepEqual([beacon.about?.system, beacon.about?.model, beacon.about?.memory?.slots], ['Windows 11 Pro 25H2', 'Example X670 CREATOR ÑÜ 9', 4])
    // Whose each one is, it does not say.
    const list = decodeProcessLine(lines[0]!.line, null, true)!
    assert.deepEqual(list.rows.map(({ pid, name, user, cpu }) => [pid, name, user, cpu]), [[4, 'System', null, 10], [100, 'example', null, 50]])
    it.close()
  }))

  test('that is slow is asked first for what a reading cannot do without, and its traffic is counted over the time between the two that it was read at', () => inStoppedTime(async (time) => {
    const from = performance.now()
    const host = windowsHost({ get up() { return 9_000 + (performance.now() - from) / 1_000 } })
    const pc = computer({ windows: inTurn(host.answers, 700) })
    const windows = windowsReader(sshReader(TO, null, { start: pc.start }))
    const net: unknown[] = []
    for (let i = 0; i < 6; i += 1) {
      const before = pc.asked.windows.length
      const at = performance.now()
      const { system } = figures(beaconIn(await time.through(windows.read(false))))
      net.push(system?.net?.rxBytesPerSec)
      // One can have been asked already.
      assert.ok(pc.asked.windows.indexOf('os', before) <= before + 1, pc.asked.windows.slice(before).join())
      assert.ok(i === 0 || performance.now() - at < 2_500, `${performance.now() - at} ms`)
      await time.pass(3_000)
    }
    windows.close()
    assert.ok(net.includes(5_000) && net.every((rate) => rate == null || rate === 5_000), net.join())
  }))

  test('does not wait for a list of processes that takes long, which comes with another reading', () => inStoppedTime(async (time) => {
    const { answers } = windowsHost({ up: 9_000 })
    const pc = computer({ windows: (question) => (question === 'proc' ? sleep(15_000).then(() => answers(question)!) : answers(question)) })
    const windows = windowsReader(sshReader(TO, null, { start: pc.start }))
    const from = performance.now()
    const first = decoded(await time.through(windows.read(true)))
    assert.ok(performance.now() - from <= PATIENCE.readMs)
    assert.deepEqual([first.beacon.cores, first.list, first.beacon.cannotListProcesses], [2, null, undefined])
    assert.equal(decoded(await time.through(windows.read(true))).list!.rows.length, 2)
    windows.close()
  }))

  for (const [what, answer] of [['is empty', '{"t":134000000000000000,"p":[]}'], ['is none', 'null']] as const) test(`says at once that its processes cannot be listed when the list ${what}`, () => inStoppedTime(async (time) => {
    const pc = computer({ windows: windowsHost({ up: 9_000 }, { proc: answer }).answers })
    const windows = windowsReader(sshReader(TO, null, { start: pc.start }))
    for (let i = 0; i < 5; i += 1) {
      const { beacon } = decoded(await time.through(windows.read(true)))
      assert.deepEqual([beacon.cannotListProcesses, beacon.publishesProcesses], [true, undefined], `reading ${i}`)
      await time.pass(5_000)
    }
    windows.close()
  }))

  test('waits for a list that takes long also after one that could not be had, once another has come', () => inStoppedTime(async (time) => {
    const { answers } = windowsHost({ up: 9_000 })
    let lists = 0
    const pc = computer({ windows: (question) => (question !== 'proc' ? answers(question) : ++lists === 1 ? 'null' : lists === 2 ? answers(question) : sleep(9_000).then(() => answers(question)!)) })
    const windows = windowsReader(sshReader(TO, null, { start: pc.start }))
    const said: unknown[] = []
    for (let i = 0; i < 3; i += 1) {
      const { list, beacon } = decoded(await time.through(windows.read(true)))
      said.push([list?.rows.length, beacon.cannotListProcesses])
      await time.pass(5_000)
    }
    windows.close()
    assert.deepEqual(said, [[undefined, true], [2, undefined], [undefined, undefined]])
  }))

  test('says that they cannot be listed once the list has been given up on, and goes on saying it', () => inStoppedTime(async (time) => {
    const pc = computer({ windows: windowsHost({ up: 9_000 }, { proc: null }).answers })
    const computers = both(pc)
    await computers.read(time, 24)
    computers.close()
    const says = computers.readings.map(({ windows }) => (windows === null || typeof windows === 'string' ? windows : windows.cannotListProcesses === true))
    // Its PowerShell does one thing at a time, so it is started again a few times on account of the list.
    const told = says.slice(says.indexOf('broken')).filter((one) => typeof one === 'boolean')
    assert.ok(told.length > 6 && told.every(Boolean), says.join())
  }))

  test('has the temperature and the watts of its NVIDIA GPU from what the WSL asks, while it does', () => inStoppedTime(async (time) => {
    const NVIDIA_SMI = '/usr/lib/wsl/lib/nvidia-smi '
    const over = { temp: '', battery: '=/sys/class/power_supply\t', gpu: '=/usr/lib/wsl/lib/nvidia-smi\t', [NVIDIA_SMI]: '33, 47, 61.5, 512, 8192, Example GPU 9000, 00000000:01:00.0' }
    const clock = { up: 9_000 }
    const from = computer({ wsl: linuxHost(clock, over).answers, windows: windowsHost(clock).answers })
    const it = both(from)
    const ofGpu = ({ system }: { system?: { temp?: { gpuC: number | null } | null; power?: { gpuW?: number | null } | null } | null }) => [system?.temp?.gpuC ?? null, system?.power?.gpuW ?? null]
    const { wsl, windows } = await it.read(time, 4, [clock])
    assert.deepEqual([ofGpu(figures(wsl)), ofGpu(figures(windows))], [[47, 61.5], [47, 61.5]])
    assert.equal(from.asked.wsl.filter((question) => question.startsWith(NVIDIA_SMI)).length, 4, 'once with each reading of the WSL, as without its Windows')
    assert.equal(from.asked.windows.some((command) => command.includes('nvidia')), false)
    // From now on it says nothing: what it said is carried for a while, and then there is no figure.
    over[NVIDIA_SMI] = ''
    assert.deepEqual(ofGpu(figures((await it.read(time, 2, [clock])).windows)), [47, 61.5])
    const later = figures((await it.read(time, 16, [clock])).windows)
    assert.deepEqual([...ofGpu(later), later.system?.gpu?.name], [null, null, 'Example GPU 9000'])
    it.close()
  }))

  test('has nothing of an NVIDIA GPU that the WSL does not ask for: on battery, it could be asleep', () => inStoppedTime(async (time) => {
    const [clock, up] = [{ up: 9_000 }, { up: 1_000 }]
    const from = computer({ wsl: linuxHost(up, { temp: '', gpu: '=/usr/lib/wsl/lib/nvidia-smi\t' }).answers, windows: windowsHost(clock, { bat: JSON.stringify({ line: 0, flag: 0, pct: 80, secs: 7_200 }) }).answers })
    const it = both(from)
    const { system } = figures((await it.read(time, 8, [clock, up])).windows)
    assert.deepEqual([system?.battery?.source, system?.gpu?.name, system?.temp?.gpuC ?? null, system?.power?.gpuW ?? null], ['battery', 'Example GPU 9000', null, null])
    assert.deepEqual([...from.asked.wsl, ...from.asked.windows].filter((question) => question.includes('nvidia')), [])
    it.close()
  }))

  test('says for how long it has been on as Windows does, and its rates by a clock that does not jump', () => inStoppedTime(async (time) => {
    const clock = { up: 9_000, slept: 0 }
    const it = both(computer({ windows: windowsHost(clock).answers }))
    const { run, uptimeSec } = figures((await it.read(time, 4, [clock])).windows)
    clock.up += 3_600
    clock.slept = 3_600
    const later = figures((await it.read(time, 1, [clock])).windows)
    assert.deepEqual([later.run, later.uptimeSec - uptimeSec, later.system?.net?.rxBytesPerSec], [run, 3_605, 5_000])
    it.close()
  }))

  test('begins again when it has started again or is another computer, and goes on after a cut', () => inStoppedTime(async (time) => {
    const clock: { up: number; name?: string } = { up: 9_000 }
    const from = computer({ windows: windowsHost(clock).answers })
    const it = both(from)
    const run = async () => figures((await it.read(time, 2, [clock])).windows).run
    const first = await run()
    assert.equal(await run(), first)
    cut(from)
    await it.read(time, 3, [clock])
    assert.equal(await run(), first, 'the connection was cut')
    clock.up = 5
    const again = await run()
    assert.notEqual(again, first)
    clock.name = 'another-pc'
    cut(from)
    await it.read(time, 3, [clock])
    assert.notEqual(await run(), again)
    it.close()
  }))

  test('an answer that is not one says nothing', () => {
    const good = { t: 5, u: 5, m: [10, 5], c: [[0, 0, 1, 1, 1, 1]] }
    assert.equal(parseOs(good)?.cores.length, 1)
    for (const wrong of [null, 'x', [], {}, { ...good, t: -1 }, { ...good, t: '5' }, { ...good, u: -1 }, { ...good, u: undefined }, { ...good, m: [10] }, { ...good, m: [5, 10] }, { ...good, m: [0, 0] }, { ...good, c: 'x' }]) assert.equal(parseOs(wrong), null, JSON.stringify(wrong))
    assert.deepEqual(parseOs({ ...good, c: [[0, 0, 1], 'x', null, [0, 0, 1, 1, 1, '1'], [0, 0, -1, 1, 1, 1]] })?.cores, [], 'without the figures of its cores')
    const once = { n: 'pc', v: '10.0.1.0', a: 'ARM64', c: 'x', p: 4, d: 'C:' }
    assert.deepEqual([parseOnce(once)?.release, parseOnce(once)?.arch], ['10.0.1', 'arm64'])
    for (const wrong of [null, {}, { ...once, n: '' }, { ...once, n: 5 }, { ...once, v: 'x' }, { ...once, p: null }]) assert.equal(parseOnce(wrong), null, JSON.stringify(wrong))
  })
})

/** For how long there may be two PowerShells there: what one takes to start, as long as `starts` says, and to answer, and what
 *  the other takes to end. */
const together = (starts = 300): number => starts + 500

describe('there is one PowerShell there, once it has answered', () => {
  for (const every of [5_000, 60_000]) test(`from the first reading on, every ${every / 1_000} s, and the WSL is told by it what it asks of its Windows`, () => inStoppedTime(async (time) => {
    const from = computer()
    const it = both(from)
    const { wsl, windows } = await it.read(time, 6, from.clocks, every)
    const [linux, own] = [figures(wsl), figures(windows)]
    assert.deepEqual([linux.system?.temp?.cpuC, linux.system?.temp?.cpuZone, linux.system?.power?.cpuW], [61, true, 60])
    assert.deepEqual([linux.system?.speed?.baseMhz, own.system?.speed?.baseMhz], [4_300, 4_300])
    const { system, ...computerOf } = own.about!
    assert.deepEqual([system, linux.about?.windows], ['Windows 11 Pro 25H2', computerOf])
    assert.deepEqual(from.running, ['windows'])
    assert.ok(from.together() <= together(), `${from.together()} ms`)
    assert.deepEqual(from.connections, ['wsl', 'windows'])
    // Nothing twice: what computer it is once, and the counters no more often than there are readings.
    const times = (command: string): number => from.asked.windows.filter((one) => one === command).length
    assert.equal(times('pc'), 1)
    for (const command of ['pow', 'speed', 'temp']) assert.ok(times(command) <= 7, `${command}: ${times(command)}`)
    it.close()
    await time.pass(1_000)
    assert.deepEqual(from.running, [])
    assert.ok(from.opened.every(({ killed }) => killed))
  }))

  /** Reads both until the Windows is well, has it go wrong, and goes on. What the WSL said meanwhile. */
  async function through(time: Time, goWrong: (from: Computer) => void, mend: (from: Computer, usual: Answers) => void) {
    const [clock, up] = [{ up: 9_000 }, { up: 1_000 }]
    // Its own PowerShell reads the same counters.
    const usual = windowsHost(clock).answers
    const zone = (command: string) => JSON.parse(String(usual(command)))
    const linux = linuxHost(up, { temp: '' }).answers
    const wsl: Answers = (question) => (question === 'helper temp' || question === 'helper power' ? `\u0001${question === 'helper temp' ? `zone ${zone('temp').z} ` : ''}energy ${zone('pow').e} ${zone('pow').t} speed ${zone('speed').join(' ')}` : linux(question))
    const from = computer({ wsl, windows: usual })
    const it = both(from)
    await it.read(time, 6, [clock, up])
    assert.deepEqual(from.running, ['windows'])
    goWrong(from)
    const before = it.readings.length
    await it.read(time, 12, [clock, up])
    const wrong = [...from.running]
    mend(from, usual)
    // Its next try can be five minutes away.
    await it.read(time, 70, [clock, up])
    return { from, it, wrong, after: it.readings.slice(before) }
  }

  const WRONG: Record<string, { how: (from: Computer) => void; mend: (from: Computer, usual: Answers) => void; problem: SshProblem }> = {
    'that hangs': { how: ({ pc }) => (pc.windows = () => null), mend: ({ pc }, usual) => (pc.windows = usual), problem: 'broken' },
    'that says nothing of use': { how: ({ pc }) => (pc.windows = () => '"x"'), mend: ({ pc }, usual) => (pc.windows = usual), problem: 'broken' },
    'whose connection is cut, and is let in no more': {
      how: (from) => {
        from.pc.refuses = 'Permission denied (publickey).'
        cut(from)
      },
      mend: ({ pc }) => (pc.refuses = undefined),
      problem: 'denied'
    }
  }
  for (const [what, { how, mend, problem }] of Object.entries(WRONG)) {
    test(`with a Windows ${what}, the WSL has its own again, loses no figure, and gives it back`, () => inStoppedTime(async (time) => {
      const { from, it, wrong, after } = await through(time, how, mend)
      assert.deepEqual(wrong, ['wsl'], 'the WSL had its own')
      assert.ok(after.some(({ windows }) => windows === problem), after.map(({ windows }) => (typeof windows === 'object' ? 'read' : windows)).join())
      // Every one of its readings has them, and they do not jump.
      for (const { wsl } of after) {
        const { temp, power } = figures(wsl).system!
        assert.deepEqual([temp?.cpuC, power?.cpuW], [61, 60])
      }
      assert.deepEqual(from.running, ['windows'])
      // One that never answers is only waited for as long as one may take to start.
      if (what !== 'that hangs') assert.ok(from.together() <= together(), `${from.together()} ms`)
      it.close()
      await time.pass(1_000)
      assert.deepEqual(from.running, [])
    }))
  }

  test('one that hangs is not waited for longer than what the WSL was told is carried for', () => inStoppedTime(async (time) => {
    const from = computer()
    const it = both(from)
    await it.read(time, 3, from.clocks)
    from.pc.windows = () => null
    let waited = 0
    // The WSL is read as ever: nothing of this holds its readings.
    void it.windows.read(true, onScreen()).catch(() => undefined)
    for (; !from.running.includes('wsl') && waited < 60_000; waited += 1_000) {
      await time.through(it.wsl.read(false, onScreen()))
      await time.pass(1_000, 100)
      from.clocks[1]!.up += 1
    }
    assert.ok(waited <= 25_000, `${waited} ms`)
    it.close()
  }))

  test('the WSL has its own until that of its Windows answers, however long that takes', () => inStoppedTime(async (time) => {
    const from = computer({ refuses: 'Connection closed by 192.0.2.7 port 22' })
    const it = both(from)
    await it.read(time, 4, from.clocks)
    assert.deepEqual(from.running, ['wsl'])
    Object.assign(from.pc, { refuses: undefined, starts: 8_000 })
    const asked = (): number => from.asked.wsl.filter((question) => question.startsWith('helper ')).length
    for (let i = 0; i < 100 && from.running.length < 2; i += 1) await it.read(time, 1, from.clocks, 1_000)
    const before = asked()
    await it.read(time, 6, from.clocks, 1_000)
    assert.deepEqual([from.running, asked() > before], [['wsl', 'windows'], true], 'and it is asked meanwhile')
    await it.read(time, 5, from.clocks, 1_000)
    assert.deepEqual(from.running, ['windows'])
    assert.ok(from.together() <= together(8_000), `${from.together()} ms`)
    it.close()
  }))

  test('that of the WSL is not waited for once the other answers, also if it hangs: what it was asked is asked there', () => inStoppedTime(async (time) => {
    const from = computer()
    const usual = from.pc.wsl
    from.pc.wsl = (question) => (question.startsWith('helper ') ? null : usual(question))
    const it = both(from)
    const { wsl } = await it.read(time, 2, from.clocks)
    assert.deepEqual([from.running, figures(wsl).system?.temp?.cpuC], [['windows'], 61])
    assert.ok(from.together() <= together(), `${from.together()} ms`)
    it.close()
  }))

  // Each question has 10 s, and 10 more what may be slow the first time. One that does not even start has twice as long to
  // do it once another has not.
  for (const [what, pc, least, most] of [['answers', { windows: () => null }, 20_000, 21_000], ['starts', { starts: 1e9 }, 29_000, 30_500]] as const) {
    test(`one that never ${what} does not take the place of that of the WSL, and is given up on`, () => inStoppedTime(async (time) => {
      const from = computer({ refuses: 'Connection closed by 192.0.2.7 port 22' })
      const it = both(from)
      await it.read(time, 2, from.clocks)
      Object.assign(from.pc, { refuses: undefined, ...pc })
      await it.read(time, 40, from.clocks)
      assert.ok(from.running.includes('wsl') && from.together() >= least && from.together() <= most, `${from.running.join()}, ${from.together()} ms`)
      assert.equal(from.connections.filter((one) => one === 'wsl').length, 1)
      it.close()
      await time.pass(1_000)
      assert.deepEqual(from.running, [])
    }))
  }

  test('while the one that the WSL has told to end is still there it has no other, and no reading waits for that', () => inStoppedTime(async (time) => {
    const from = computer({ ends: 3_000 })
    const it = both(from)
    void it.wsl.read(true, onScreen())
    await time.pass(1_000)
    void it.windows.read(true, onScreen()).catch(() => undefined)
    await time.pass(1_000)
    // That of the Windows has answered, and then goes.
    from.pc.refuses = 'Connection closed by 192.0.2.7 port 22'
    cut(from)
    from.clocks[1]!.up += 60
    const [at, before] = [performance.now(), from.asked.wsl.length]
    await time.through(it.wsl.read(true, onScreen()))
    assert.ok(performance.now() - at < 1_000, `${performance.now() - at} ms`)
    await time.pass(5_000)
    assert.deepEqual(from.running, [])
    from.clocks[1]!.up += 60
    await time.through(it.wsl.read(true, onScreen()))
    assert.deepEqual(from.running, ['wsl'])
    await time.pass(1_000)
    assert.ok(from.asked.wsl.slice(before).some((question) => question.startsWith('helper ')), 'it is asked')
    it.close()
  }))

  test('one that the WSL is not told to start, because that was left unanswered, is not waited for to end', () => inStoppedTime(async (time) => {
    const from = computer({ refuses: 'Connection closed by 192.0.2.7 port 22' })
    const usual = from.pc.wsl
    from.pc.wsl = (question) => (question === 'windows on' ? null : usual(question))
    const wsl = sshReader(TO, null, { start: from.start }) as SshReader
    const read = (): Promise<unknown> => time.through(wsl.read(true, onScreen()).catch(() => undefined))
    const ask = (): Promise<string | null> => time.through(wsl.askHelper('temp', 1_000))
    // Twice, and then not for a while.
    for (let i = 0; i < 2; i += 1) {
      await read()
      await ask()
      await time.pass(PATIENCE.stuckMs)
    }
    from.pc.wsl = usual
    await read()
    assert.equal(await ask(), null)
    // Its Windows answers, and goes.
    wsl.handOver()
    // It is read all the time, or the connection would end and all begin anew.
    for (let passed = 0; passed <= PATIENCE.holdMs; passed += 30_000) {
      await read()
      await time.pass(30_000)
    }
    assert.equal(from.connections.length, 3)
    assert.match(String(await ask()), /^cpu 61/)
    wsl.close()
  }))

  test('one that the WSL cannot be told to end goes with its connection', () => inStoppedTime(async (time) => {
    const from = computer({ refuses: 'Connection closed by 192.0.2.7 port 22' })
    const it = both(from)
    await it.read(time, 4, from.clocks)
    assert.deepEqual(from.running, ['wsl'])
    // The shell of the WSL waits for a disk, and hears nothing else.
    from.pc.refuses = undefined
    from.pc.wsl = () => null
    const reading = it.wsl.read(true, onScreen()).catch(() => undefined)
    await time.through(it.windows.read(true, onScreen()))
    await time.through(reading)
    await time.pass(1_000)
    assert.deepEqual(from.running, ['windows'])
    it.close()
  }))
})

describe('nothing of it is of the WSL', () => {
  test('whose readings take as long whatever its Windows does', () => inStoppedTime(async (time) => {
    /** How long some readings of the WSL take, with its Windows read beside it or not. */
    const last = async (pc: Partial<Computer['pc']>, isBeside = true): Promise<number[]> => {
      const from = computer(pc)
      const wsl = sshReader(TO, null, { start: from.start })
      const windows = isBeside ? windowsReader(wsl) : null
      const took: number[] = []
      for (let i = 0; i < 4; i += 1) {
        const at = performance.now()
        const reading = wsl.read(true, onScreen())
        void windows?.read(true, onScreen()).catch(() => undefined)
        await time.through(reading)
        took.push(performance.now() - at)
        await time.pass(5_000, 500)
      }
      wsl.close()
      windows?.close()
      await time.pass(1_000)
      return took
    }
    const alone = await last({}, false)
    const garbage = (text: string): Partial<Computer['pc']> => ({ windows: () => text })
    for (const pc of [{}, { windows: () => null }, { starts: 1e9 }, { dies: true }, { cannot: true }, { refuses: 'Permission denied (publickey).' }, garbage('x'.repeat(100_000)), garbage('{"t":1}'), garbage('null\r\nready\r\n1 {}')]) {
      const took = await last(pc)
      // As it does while its own PowerShell starts: 0.2 s at the most.
      took.forEach((ms, i) => assert.ok(ms <= alone[i]! + 300, `${JSON.stringify(pc).slice(0, 60)}: ${took.join()} against ${alone.join()}`))
    }
  }))

  const REASONS: [what: string, Partial<Computer['pc']>, SshProblem][] = [
    ['the programs of Windows cannot be started', { cannot: true }, 'no-windows'],
    ['PowerShell ends without a word', { dies: true }, 'no-powershell'],
    ['the second connection is refused', { refuses: 'Permission denied (publickey).' }, 'denied'],
    ['nothing it says is an answer', { windows: () => '"x"' }, 'broken']
  ]
  for (const [what, pc, problem] of REASONS) {
    test(`it says why it cannot be read when ${what}, and the WSL is read`, () => inStoppedTime(async (time) => {
      const it = both(computer(pc))
      const { wsl, windows } = await it.read(time, 3)
      assert.equal(windows, problem)
      figures(wsl)
      it.close()
    }))
  }

  test('it says why it cannot be read now, and not why it could not before', () => inStoppedTime(async (time) => {
    const from = computer({ refuses: 'Permission denied (publickey).' })
    const it = both(from)
    assert.equal((await it.read(time, 2)).windows, 'denied')
    from.pc.refuses = undefined
    from.pc.windows = () => '"x"'
    const said = await time.through(it.windows.read(true, onScreen()).then(beaconIn, problemOf))
    assert.equal(said, 'broken')
    it.close()
  }))

  test('the connection of the WSL is not made again for a PowerShell that it does without', () => inStoppedTime(async (time) => {
    // That of the Windows ends by itself, and then the one of the WSL.
    const from = computer({ dies: true })
    const it = both(from)
    await it.read(time, 4, from.clocks)
    assert.deepEqual([from.connections.slice(0, 2), from.running, it.readings.at(-1)!.windows], [['wsl', 'windows'], [], 'no-powershell'])
    from.pc.dies = false
    await time.through(it.windows.read())
    const alone = from.asked.windows.length
    await it.read(time, 13, from.clocks, 60_000)
    assert.ok(from.asked.windows.length > alone && typeof it.readings.at(-1)!.windows === 'object')
    // Nor does it wait for one of its own as long as for one that ended by itself, now that they work there.
    from.pc.refuses = 'Connection closed by 192.0.2.7 port 22'
    cut(from)
    await it.read(time, 2, from.clocks)
    assert.deepEqual(from.running, ['wsl'])
    assert.equal(from.connections.filter((one) => one === 'wsl').length, 1)
    it.close()
  }))

  test('while it is starting it is not said that it cannot be read', () => inStoppedTime(async (time) => {
    const from = computer({ starts: 8_000 })
    const it = both(from)
    let said: unknown = 'nothing yet'
    void it.wsl.read()
    void it.windows.read().then(() => (said = 'read'), (error) => (said = error))
    await time.pass(7_500)
    assert.equal(said, 'nothing yet')
    await time.pass(4_000)
    assert.equal(said, 'read')
    it.close()
  }))
})

describe('nothing is left there', () => {
  test('when nobody reads it for a while, or it is closed in the middle of anything', () => inStoppedTime(async (time) => {
    const from = computer()
    const it = both(from)
    await it.read(time, 2)
    await time.pass(PATIENCE.idleMs + 1_000, 1_000)
    assert.deepEqual([from.running, from.opened.every(({ killed }) => killed)], [[], true])
    for (const after of [0, 50, 200, 350, 500]) {
      void it.wsl.read().catch(() => undefined)
      void it.windows.read().catch(() => undefined)
      await time.pass(after)
      it.close()
      await time.pass(1_000)
      assert.deepEqual([from.running, from.opened.filter(({ killed }) => !killed).length], [[], 0], `${after} ms`)
    }
  }))

  test('and one that nobody reads any more gives its place to that of the WSL', () => inStoppedTime(async (time) => {
    const from = computer()
    const it = both(from)
    await it.read(time, 2, from.clocks)
    it.windows.close()
    for (let i = 0; i < 3; i += 1) {
      await time.through(it.wsl.read())
      await time.pass(2_000)
      from.clocks[1]!.up += 5
    }
    assert.deepEqual(from.running, ['wsl'])
    it.close()
  }))
})

describe('what it is sent', () => {
  /** `from`, with what is written to each of its connections. */
  const tapped = (from: Computer): { sent: string[][]; start: Computer['start'] } => {
    const sent: string[][] = []
    const start: Computer['start'] = (args) => {
      const ssh = from.start(args)
      const texts: string[] = []
      sent.push(texts)
      const write = ssh.stdin.write.bind(ssh.stdin)
      ssh.stdin.write = ((text: string) => (texts.push(text), write(text))) as typeof ssh.stdin.write
      return ssh
    }
    return { sent, start }
  }

  test('is the script and then the questions: nothing before the script, which would be a part of it', () => inStoppedTime(async (time) => {
    const from = computer()
    const { sent, start } = tapped(from)
    const it = both({ start })
    await it.read(time, 1)
    // Once it is time for it to be told to stay, too.
    await time.pass(PATIENCE.stayMs)
    it.windows.close()
    await it.read(time, 2)
    assert.deepEqual(from.connections, ['wsl', 'windows', 'windows'])
    for (const [greeting, script] of sent) assert.deepEqual([greeting!.startsWith('N='), script!.includes('serve() {')], [true, true], script!.slice(0, 40))
    it.close()
  }))

  test('is always the same, whatever comes from there, and writes nothing', () => inStoppedTime(async (time) => {
    const sent: string[] = []
    for (const name of ['example-pc', "'; Remove-Item C:\\ #", '$(calc)']) {
      const from = computer({ windows: windowsHost({ up: 9_000, name }).answers })
      const tap = tapped(from)
      const it = both(tap)
      await it.read(time, 4)
      const texts = tap.sent.flat()
      // The mark of each connection is its own.
      sent.push(texts.filter((text) => text.includes('function FmOs')).join().replace(/\b[0-9a-f]{18}\b/g, 'MARK'))
      const questions = texts.filter((text) => /^helper \d/.test(text))
      assert.ok(questions.length > 10 && questions.every((text) => /^helper \d+ [a-z]{1,16}\n$/.test(text)), questions.find((text) => !/^helper \d+ [a-z]{1,16}\n$/.test(text)))
      it.close()
      await time.pass(1_000)
    }
    assert.ok(sent[0]!.includes('function FmOs') && sent.every((text) => text === sent[0]))
    assert.equal(/\b(?:Set|New|Remove|Add|Clear|Out|Export|Copy|Move|Rename|Start|Stop|Restart|Enable|Disable|Register)-(?!Object\b|CimInstance\b|Type\b)[A-Z]\w+|SetValue|CreateSubKey|DeleteValue|DeleteSubKey|OpenSubKey\([^)]*\$true|WriteAll|CreateText|Tee-Object|(?<![-$\w'])>/i.exec(WINDOWS_HOST_SCRIPT)?.[0], undefined)
  }))

  test('is what this computer asks its own, and some questions more', () => {
    assert.equal(WINDOWS_HOST_SCRIPT.startsWith(HOST_SCRIPT.slice(0, HOST_SCRIPT.indexOf("$out.WriteLine('ready')"))), true)
    // The same rules: see win-host.test.ts.
    assert.ok(!/["`]|\$input\b/i.test(WINDOWS_HOST_SCRIPT) && /^[\x20-\x7e\n]+$/.test(WINDOWS_HOST_SCRIPT) && !WINDOWS_HOST_SCRIPT.endsWith('\\'))
    // Windows takes 32,767 characters for a whole command line.
    assert.ok(WINDOWS_HOST_SCRIPT.length < 24_000, `${WINDOWS_HOST_SCRIPT.length} characters`)
    assert.equal(/SerialNumber|UUID|IdentifyingNumber|CommandLine|\.Path\b|Get-Process/i.test(WINDOWS_HOST_SCRIPT), false)
  })
})
