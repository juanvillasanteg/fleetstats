// The nvidia-smi that stays while a panel shows this computer (src/nvidia-smi.ts), with an invented one that says what it is told
// to, hangs, dies or does not hear, and a clock that is moved by hand. When there may be one is of each reader: Windows
// and Linux, below, as each is asked for a reading. The last tests start real processes.
import { spawn } from 'node:child_process'
import { assert, describe, test } from 'orca/testing'
import { SYSTEM_CADENCE } from '../src/mac-system.ts'
import { NVIDIA_SMI_ARGS, NVIDIA_SMI_MAX_BYTES, SMI_RESTART_MAX_MS, SMI_RESTART_MIN_MS, StayingSmi, type SmiWanted } from '../src/nvidia-smi.ts'
import { flush, gaps, gone, smiStarter, until } from './helpers.ts'

const FILE = '/usr/bin/nvidia-smi'
const line = (celsius: number | string, bus = '01'): string => `17, ${celsius}, 61.25, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:${bus}:00.0\n`

/** One to be looked after, and what a reading does with it. */
function kept() {
  const state = { t: 0 }
  const program = smiStarter(() => state.t)
  const staying = new StayingSmi({ start: program.start, mono: () => state.t })
  const wanted: SmiWanted = { file: FILE, every: 1_000 }
  /** A reading at `t`: whether it says that it has failed. */
  const at = async (t: number, want: Partial<SmiWanted> | null = {}, isBusy = false): Promise<boolean> => {
    state.t = t
    const failed = staying.keep(want && { ...wanted, ...want }, isBusy)
    await flush()
    return failed
  }
  const told = (): unknown[] => staying.lines.map(({ value, at }) => [value.place, value.tempC, at])
  return { state, ...program, staying, at, told }
}

describe('one nvidia-smi that stays', () => {
  test('is started once, asked what src/programs.ts says, and ends at once when it is not wanted', async () => {
    const pc = kept()
    for (let t = 0; t <= 60_000; t += 1_000) {
      await pc.at(t)
      pc.running()!.says(line(50))
    }
    assert.deepEqual(pc.made.map(({ file, args, env }) => [file, args, env]), [[FILE, [...NVIDIA_SMI_ARGS, '-lms', '1000'], {}]])
    await pc.at(61_000, null)
    assert.deepEqual([pc.staying.isThere, pc.made[0]!.smi.signals, pc.told()], [false, ['SIGKILL'], []], 'a SIGTERM is not heard until its next line')
    // Told to end, nothing is late nor has failed.
    for (let t = 62_000; t < 90_000; t += 1_000) assert.equal(await pc.at(t, null), false)
    assert.equal(pc.made.length, 1)
  })

  test('at another pace it is another, and only once the first has gone', async () => {
    const pc = kept()
    await pc.at(0)
    pc.running()!.deaf = true
    for (const t of [10_000, 11_000, 60_000]) await pc.at(t, { every: 5_000 })
    assert.deepEqual([pc.made.length, pc.staying.isThere, pc.told()], [1, true, []], 'it has been told to, and is still there')
    pc.running()!.says(line(50))
    assert.deepEqual(pc.told(), [], 'nothing that it says now counts')
    pc.running()!.ends()
    await pc.at(61_000, { every: 5_000 })
    assert.deepEqual(pc.made.map(({ at, every }) => [at, every]), [[0, 1_000], [61_000, 5_000]])
  })

  test('two panels that ask for another pace each time do not have it start with every reading', async () => {
    const pc = kept()
    for (let t = 0; t < 60_000; t += 1_000) await pc.at(t, t % 2_000 ? { every: 5_000 } : t % 3_000 ? {} : null)
    assert.ok(Math.min(...gaps(pc.made.map(({ at }) => at))) >= SMI_RESTART_MIN_MS)
  })

  test('none is started while one that was for a single answer is running, and none is ended for that', async () => {
    const pc = kept()
    await pc.at(0, {}, true)
    assert.equal(pc.made.length, 0)
    await pc.at(1_000)
    await pc.at(2_000, {}, true)
    assert.deepEqual([pc.made.length, pc.staying.isThere], [1, true])
  })

  test('stopped, it ends and none is started any more', async () => {
    const pc = kept()
    await pc.at(0)
    pc.staying.stop()
    await flush()
    for (const t of [10_000, SMI_RESTART_MAX_MS]) await pc.at(t)
    assert.deepEqual([pc.made.length, pc.staying.isThere], [1, false])
  })
})

describe('what it says', () => {
  test('comes in pieces, several at once, or with nothing in some column; and each GPU is told as it last was', async () => {
    const pc = kept()
    await pc.at(0)
    const smi = pc.running()!
    const text = line(50).replace('\n', '\r\n')
    pc.state.t = 1_000
    for (const piece of [text.slice(0, 6), text.slice(6, 30), text.slice(30, -1)]) {
      smi.says(piece)
      assert.deepEqual(pc.told(), [], 'not until it is whole')
    }
    smi.says(`${text.slice(-1)}${line(70, '41')}${line(51).slice(0, 10)}`)
    assert.deepEqual(pc.told(), [[32, 50, 1_000], [0x41 * 32, 70, 1_000]])
    pc.state.t = 2_000
    smi.says(line(51).slice(10))
    assert.deepEqual(pc.told(), [[32, 51, 2_000], [0x41 * 32, 70, 1_000]], 'each by itself, with when it came')
    // The other way round, and with a figure that it does not have.
    smi.says(line('[N/A]', '41') + line(52))
    assert.deepEqual(pc.told(), [[32, 52, 2_000], [0x41 * 32, null, 2_000]])
    assert.deepEqual(pc.staying.lines[1]!.value, { place: 0x41 * 32, percent: 17, tempC: null, watts: 61.3, vram: { used: 2 ** 31, total: 2 ** 34 }, name: 'NVIDIA GeForce RTX 4080' })
  })

  test('is left out when it is not a whole line, which could be of any GPU, and does not count as saying something', async () => {
    const pc = kept()
    await pc.at(0)
    const other = ['\n', '\r\n', '17, 50\n', 'Unable to determine the device handle for GPU0000:01:00.0: Unknown Error\n', ', , , , , , \n', '1, 2, 3, 4, 5, 6, 7, 8\n', '\u0000\ufffd\n']
    const failed: number[] = []
    for (let t = 1_000; t <= 10_000; t += 1_000) {
      pc.running()?.says(other.join(''))
      assert.deepEqual(pc.told(), [])
      if (await pc.at(t)) failed.push(t)
    }
    assert.deepEqual(failed, [9_000])
  })

  test('has a limit while it is not a line, and so have the GPUs there can be', async () => {
    const pc = kept()
    await pc.at(0)
    const smi = pc.running()!
    for (let bus = 0; bus < 256; bus += 1) smi.says(line(50, bus.toString(16).padStart(2, '0')))
    assert.ok(pc.told().length <= 32)
    // It fits, and ends in time.
    smi.says('x'.repeat(NVIDIA_SMI_MAX_BYTES))
    smi.says('\n')
    assert.deepEqual(smi.signals, [])
    smi.says('x'.repeat(NVIDIA_SMI_MAX_BYTES))
    smi.says('x')
    assert.deepEqual(smi.signals, ['SIGKILL'])
    await flush()
    assert.equal(await pc.at(1_000), true)
  })

  test('of a GPU that it says no more of is not told for long, though it goes on with the others', async () => {
    const pc = kept()
    await pc.at(0)
    pc.running()!.says(line(50) + line(70, '41'))
    for (let t = 1_000; t <= 20_000; t += 1_000) {
      await pc.at(t)
      pc.running()!.says(line(50))
    }
    assert.deepEqual([pc.told(), pc.made.length], [[[32, 50, 20_000]], 1])
  })
})

describe('one that fails', () => {
  const HANGS = { 'says nothing from the start': '', 'goes silent': line(50), 'stops in the middle of a line': line(50) + line(51).slice(0, 20) }
  for (const [how, text] of Object.entries(HANGS)) {
    test(`it ${how}: some seconds later it is ended, which is said once, and what it said is not told`, async () => {
      const pc = kept()
      await pc.at(0)
      pc.running()!.says(text)
      const failed: number[] = []
      for (let t = 1_000; t <= 10_000; t += 1_000) if (await pc.at(t)) failed.push(t)
      assert.deepEqual([failed, pc.told(), pc.made[0]!.smi.signals], [[9_000], [], ['SIGKILL']])
    })
  }

  test('at a slow pace it is given that much more', async () => {
    const pc = kept()
    const failed: number[] = []
    for (let t = 0; t <= 40_000; t += 5_000) {
      if (await pc.at(t, { every: 10_000 })) failed.push(t)
      if (t === 10_000) pc.running()!.says(line(50))
    }
    assert.deepEqual(failed, [], 'it is late after fifteen seconds, and has ten more')
    assert.equal(await pc.at(45_000, { every: 10_000 }), true)
  })

  test('it is started again with longer and longer waits, by the clock and not by the readings, and with short ones once it has lasted', async () => {
    for (const pace of [100, 1_000, 5_000]) {
      const pc = kept()
      const waits: number[] = []
      let failedAt: number | null = null
      for (let t = 0; waits.length < 9; t += pace) {
        const before = pc.made.length
        await pc.at(t)
        if (pc.made.length === before) continue
        if (failedAt !== null) waits.push(t - failedAt)
        // It dies at once.
        pc.running()!.ends()
        failedAt = t
      }
      const least = [5, 10, 20, 40, 80, 160, 300, 300, 300].map((s) => s * 1_000)
      assert.ok(waits.every((wait, i) => wait >= least[i]! && wait < least[i]! + pace), `${pace}: ${waits}`)
      // The next one works, for a while.
      let t = pc.state.t
      while (!pc.running()) await pc.at((t += pace))
      for (const end = t + SMI_RESTART_MAX_MS; t <= end; t += 1_000) {
        await pc.at(t)
        pc.running()!.says(line(50))
      }
      pc.running()!.ends()
      const [from, made] = [pc.state.t, pc.made.length]
      while (pc.made.length === made) await pc.at((t += pace))
      assert.ok(t - from <= SMI_RESTART_MIN_MS + 2 * pace, String(t - from))
    }
  })

  test('one that cannot be started, however it says so', async () => {
    const pc = kept()
    await pc.at(0)
    // As Node does of a file that is not there: an error, no number and no end.
    Object.assign(pc.running()!, { pid: undefined }).emit('error', Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }))
    assert.deepEqual([await pc.at(1_000), pc.staying.isThere], [true, false])
    const refused = new StayingSmi({ start: () => { throw new Error('src/programs.ts does not list it') }, mono: () => 0 })
    assert.deepEqual([refused.keep({ file: '/tmp/nvidia-smi', every: 1_000 }), refused.isThere], [true, false])
  })

  test('what it says cannot be read: it is as any that is silent', async () => {
    const pc = kept()
    await pc.at(0)
    pc.running()!.stdout.emit('error', new Error('read EIO'))
    assert.deepEqual([await pc.at(7_000), await pc.at(9_000), pc.staying.isThere], [false, true, false])
  })

  test('one that cannot be ended is still there, and no other is started', async () => {
    const pc = kept()
    await pc.at(0)
    const smi = pc.running()!
    smi.kill = () => { throw new Error('EPERM') }
    for (let t = 1_000; t < 60_000; t += 1_000) await pc.at(t)
    smi.emit('error', new Error('kill EPERM'))
    assert.deepEqual([pc.made.length, pc.staying.isThere], [1, true])
  })

  test('the computer sleeps: what it wrote meanwhile is read before it is taken for silent', async () => {
    const pc = kept()
    await pc.at(0)
    pc.running()!.says(line(50))
    assert.equal(await pc.at(3_600_000), false)
    assert.deepEqual(pc.told(), [], 'an hour old')
    pc.running()!.says(line(41))
    assert.equal(await pc.at(3_601_000), false)
    assert.deepEqual([pc.told(), pc.made.length], [[[32, 41, 3_600_000]], 1])
    // One that did not come out of it.
    const failed = [await pc.at(7_200_000), await pc.at(7_201_300)]
    assert.deepEqual([failed, pc.staying.isThere], [[false, true], false])
  })
})

describe('the computer sleeps with one that is well', () => {
  const SLEEP_MS = 3_600_000
  /** How long after the computer wakes it is ended, ms; null if it is not. It is read every `step`. All of the time to its next
   *  line was still to go, and one that `hangs` writes no more. */
  async function wakes(every: number, step: number, hangs = false): Promise<number | null> {
    const pc = kept()
    let next = 20
    let t = 0
    for (; t < 60_000; t += step) {
      await pc.at(t, { every })
      for (; next <= t; next += every) pc.running()!.says(line(50))
    }
    next = t + SLEEP_MS + every
    for (const from = (t += SLEEP_MS); t < from + 60_000; t += step) {
      for (; !hangs && next <= t; next += every + 30) pc.running()!.says(line(50))
      if (await pc.at(t, { every })) return t - from
    }
    assert.equal(pc.made.length, 1)
    return null
  }

  test('it is given the time of a line to say something, however close the readings are', async () => {
    for (const [every, step] of [[1_000, 250], [1_000, 1_000], [2_000, 900], [10_000, 5_000], [10_000, 2_500]] as const) {
      assert.equal(await wakes(every, step), null, `every ${every}, read every ${step}`)
      const endedAt = (await wakes(every, step, true))!
      assert.ok(endedAt >= every && endedAt <= every + 2 * step + 250, `one that does not come out of it, every ${every}, read every ${step}: ${endedAt}`)
    }
  })
})

describe('with real processes', () => {
  /** What stands for nvidia-smi: a line every so often, for good, whatever SIGTERM says. */
  const program = `process.on('SIGTERM', () => {}); const say = () => process.stdout.write(${JSON.stringify(line(50))}); say(); setInterval(say, Number(process.argv.at(-1)))`
  const real = (_file: string, args: readonly string[]) => spawn(process.execPath, ['-e', program, ...args.slice(-1)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })

  test('it is heard, and gone once it is not wanted, stopped, or wanted at another pace', async () => {
    for (const end of ['closed', 'stopped', 'another'] as const) {
      const pids: number[] = []
      const staying = new StayingSmi({ start: (file, args) => { const child = real(file, args); pids.push(child.pid!); return child } })
      staying.keep({ file: FILE, every: 50 })
      assert.ok(await until(() => staying.lines.length > 0))
      if (end === 'stopped') staying.stop()
      else staying.keep(end === 'closed' ? null : { file: FILE, every: 60 })
      assert.ok(await gone(pids[0]!), end)
      assert.ok(await until(() => !staying.isThere))
      assert.equal(pids.length, 1)
    }
  })

  test('one that is ended from outside is known to be gone', async () => {
    const child = real('', ['50'])
    const staying = new StayingSmi({ start: () => child })
    staying.keep({ file: FILE, every: 50 })
    assert.ok(await until(() => staying.lines.length > 0))
    child.kill('SIGKILL')
    assert.ok(await until(() => !staying.isThere))
    assert.equal(staying.keep(null), true)
  })

  test('a file that is not there', async () => {
    const staying = new StayingSmi({ start: () => spawn('/no/such/nvidia-smi', [], { stdio: ['ignore', 'pipe', 'ignore'] }) })
    staying.keep({ file: FILE, every: 1_000 })
    assert.ok(await until(() => !staying.isThere))
    assert.equal(staying.keep(null), true)
  })
})
