// The Windows of a WSL that is read over SSH (src/ssh-windows.ts): what is read of it; that there is never more than one
// PowerShell on it, and that the WSL loses nothing for that; what goes wrong, and that none of it is of the WSL. The
// computers are invented (fake-hosts.ts). What each shell does with the script is in ssh-scripts.test.ts, and
// tools/smoke-ssh.ts reads a real one.
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon } from '../src/beacon.ts'
import type { SshProblem, SshTo } from '../src/model.ts'
import { SSH_RETRY } from '../src/poller.ts'
import { decodeProcessLine } from '../src/process-line.ts'
import { PATIENCE, POWERSHELL_OUT_MS, problemOf, sshReader, type ReadLine } from '../src/ssh.ts'
import { parseOnce, parseOs, windowsReader, WINDOWS_HOST_SCRIPT } from '../src/ssh-windows.ts'
import { HOST_SCRIPT } from '../src/win-host.ts'
import { computer, FakeSsh, linuxHost, windowsHost, type Answers } from './fake-hosts.ts'
import { inStoppedTime, onScreen } from './helpers.ts'

const TO: SshTo = { alias: 'build-box' }
const beaconIn = (lines: readonly ReadLine[]) => decodeBeacon(lines.at(-1)!.line)!
type Computer = ReturnType<typeof computer>
type Time = Parameters<Parameters<typeof inStoppedTime>[0]>[0]

type Said = ReturnType<typeof beaconIn> | SshProblem

/** The two readers of a computer, read as the poller does: neither waits for the other, and one that fails is left alone
 *  for longer each time. */
function both(from: Pick<Computer, 'start'>, patience: Partial<typeof PATIENCE> = {}) {
  const wsl = sshReader(TO, '1.2.3', { start: from.start, patience })
  const windows = windowsReader(wsl)
  /** What each reading of the WSL said, and what its Windows had said last by then. */
  const readings: { wsl: Said; windows: Said | null }[] = []
  let last: Said | null = null
  let isReading = false
  let due = Number.NEGATIVE_INFINITY
  let failures = 0
  const read = async (): Promise<void> => {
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
        if (!isReading && at >= due) void read()
        const said = await time.through(wsl.read(true, onScreen()).then(beaconIn, problemOf))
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

describe('there is one PowerShell there', () => {
  test('from the first reading on, and the WSL is told by it what it asks of its Windows', () => inStoppedTime(async (time) => {
    const [clock, up] = [{ up: 9_000 }, { up: 1_000 }]
    const from = computer({ wsl: linuxHost(up, { temp: '' }).answers, windows: windowsHost(clock).answers })
    const it = both(from)
    await it.read(time, 6, [clock, up])
    const { wsl, windows } = it.readings.at(-1)!
    const [linux, own] = [figures(wsl), figures(windows)]
    assert.deepEqual([linux.system?.temp?.cpuC, linux.system?.temp?.cpuZone, linux.system?.power?.cpuW], [61, true, 60])
    assert.deepEqual([linux.system?.speed?.baseMhz, own.system?.speed?.baseMhz], [4_300, 4_300])
    const { system, ...computerOf } = own.about!
    assert.deepEqual([system, linux.about?.windows], ['Windows 11 Pro 25H2', computerOf])
    assert.deepEqual([from.most(), from.running], [1, ['windows']])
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
  async function through(time: Time, goWrong: (from: Computer) => void, readings: number, mend: (from: Computer, usual: Answers) => void) {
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
    await it.read(time, readings, [clock, up])
    const wrong = [...from.running]
    mend(from, usual)
    // Its next try can be five minutes away.
    await it.read(time, 70, [clock, up])
    return { from, it, wrong, after: it.readings.slice(before) }
  }

  const WRONG: Record<string, { how: (from: Computer) => void; mend: (from: Computer, usual: Answers) => void; problem: SshProblem }> = {
    'that hangs': { how: ({ pc }) => (pc.windows = () => null), mend: ({ pc }, usual) => (pc.windows = usual), problem: 'broken' },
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
      const { from, it, wrong, after } = await through(time, how, 12, mend)
      assert.deepEqual(wrong, ['wsl'], 'the WSL had its own')
      assert.ok(after.some(({ windows }) => windows === problem), after.map(({ windows }) => (typeof windows === 'object' ? 'read' : windows)).join())
      // Every one of its readings has them, and they do not jump.
      for (const { wsl } of after) {
        const { temp, power } = figures(wsl).system!
        assert.deepEqual([temp?.cpuC, power?.cpuW], [61, 60])
      }
      assert.deepEqual([from.most(), from.running], [1, ['windows']], 'and there were never two')
      it.close()
      await time.pass(1_000)
      assert.deepEqual(from.running, [])
    }))
  }

  test('one that hangs is not waited for longer than what the WSL was told is carried for', () => inStoppedTime(async (time) => {
    const [clock, up] = [{ up: 9_000 }, { up: 1_000 }]
    const from = computer({ wsl: linuxHost(up, { temp: '' }).answers, windows: windowsHost(clock).answers })
    const it = both(from)
    await it.read(time, 3, [clock, up])
    from.pc.windows = () => null
    let waited = 0
    // The WSL is read as ever: nothing of this holds its readings.
    void it.windows.read(true, onScreen()).catch(() => undefined)
    for (; !from.running.includes('wsl') && waited < 60_000; waited += 1_000) {
      await time.through(it.wsl.read(false, onScreen()))
      await time.pass(1_000, 100)
      up.up += 1
    }
    assert.ok(waited <= 30_000, `${waited} ms`)
    assert.equal(from.most(), 1)
    it.close()
  }))

  test('one that cannot be ended by the WSL is not joined by another', () => inStoppedTime(async (time) => {
    const from = computer({ refuses: 'Connection closed by 192.0.2.7 port 22' })
    const it = both(from)
    await it.read(time, 4)
    assert.deepEqual(from.running, ['wsl'])
    // The shell of the WSL waits for a disk, and hears nothing else.
    from.pc.refuses = undefined
    from.pc.wsl = () => null
    await it.read(time, 3)
    assert.equal(from.most(), 1)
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
        void windows?.read(true, onScreen()).catch(() => undefined)
        const at = performance.now()
        await time.through(wsl.read(true, onScreen()))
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

  test('it is not connected to while the WSL cannot be read, for the same reason', () => inStoppedTime(async (time) => {
    let tries = 0
    const it = both({ start: () => {
      tries += 1
      const ssh = new FakeSsh()
      process.nextTick(() => {
        ssh.stderr.write('Permission denied (publickey).')
        process.nextTick(() => process.nextTick(() => ssh.emit('close', 255)))
      })
      return ssh.child
    } })
    const { wsl, windows } = await it.read(time, 2)
    assert.deepEqual([wsl, windows, tries], ['denied', 'denied', 2])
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
    assert.equal(from.most(), 1)
  }))

  test('and one that nobody reads any more gives its place to that of the WSL', () => inStoppedTime(async (time) => {
    const up = { up: 1_000 }
    const from = computer({ wsl: linuxHost(up, { temp: '' }).answers })
    const it = both(from)
    await it.read(time, 2, [up])
    it.windows.close()
    for (let i = 0; i < 3; i += 1) {
      await time.through(it.wsl.read())
      await time.pass(POWERSHELL_OUT_MS)
      up.up += 5
    }
    assert.deepEqual([from.running, from.most()], [['wsl'], 1])
    it.close()
  }))
})

describe('what it is sent', () => {
  test('is always the same, whatever comes from there, and writes nothing', () => inStoppedTime(async (time) => {
    const sent: string[] = []
    for (const name of ['example-pc', "'; Remove-Item C:\\ #", '$(calc)']) {
      const from = computer({ windows: windowsHost({ up: 9_000, name }).answers })
      const texts: string[] = []
      const it = both({ start: (args) => {
        const ssh = from.start(args)
        const write = ssh.stdin.write.bind(ssh.stdin)
        ssh.stdin.write = ((text: string) => (texts.push(text), write(text))) as typeof ssh.stdin.write
        return ssh
      } })
      await it.read(time, 4)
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
