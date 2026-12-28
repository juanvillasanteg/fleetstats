// How fast the processor goes (src/cpu-speed.ts), from invented counters and files of each kind of computer: with
// Windows, in WSL and, only its base speed, with Linux on its own hardware, here and over SSH; and what of it goes in
// the beacon.
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon, encodeBeacon, BEACON_PREFIX } from '../src/beacon.ts'
import { SPEED_RETRY_MS, SpeedMeter, speedCountOf, type SpeedCount } from '../src/cpu-speed.ts'
import { SYSTEM_MAX_AGE } from '../src/held.ts'
import { BASE_PATHS, LinuxSystemReader, parseHostEnergy, parseHostSpeed, parseHostTemp, PROC_OSRELEASE_PATH } from '../src/linux-system.ts'
import { MacSystemReader } from '../src/mac-system.ts'
import type { SpeedReading } from '../src/model.ts'
import { SPEED_TRIES, WindowsSystemReader } from '../src/win-system.ts'
import * as v100 from './fixtures/beacon-1.0.0.ts'
import { linuxHost, LINUX, reading, WSL } from './fake-hosts.ts'
import { flush, localSample } from './helpers.ts'

/** What Windows has counted after `seconds` of work at `mhz`, on top of `from`. */
const count = (mhz: number, seconds: number, base: number, from: SpeedCount = { sum: 0, ran: 0, base }): SpeedCount => {
  const ran = seconds * 625_000
  return { sum: from.sum + (ran * mhz) / 1_000, ran: from.ran + ran, base }
}
/** One after another, 5 s apart and with `busy` seconds of work in each, at these speeds. */
function counts(base: number, speeds: readonly number[], busy = 1): SpeedCount[] {
  const all = [count(base, 1_000, base)]
  for (const mhz of speeds) all.push(count(mhz, busy, base, all.at(-1)))
  return all
}

describe('what is told of a speed', () => {
  /** What is known after each of these, 5 s apart. */
  const after = (...speeds: number[]): (number | null)[] => {
    const meter = new SpeedMeter()
    return counts(3_000, speeds).map((one, i) => (meter.note(one, i * 5_000), meter.told(i * 5_000)!.mhz)).slice(1)
  }

  test('nothing of now until it has changed: a virtual machine says the same for ever', () => {
    assert.deepEqual(after(3_000, 3_000, 3_000, 3_000), [null, null, null, null])
    assert.deepEqual(after(3_000, 3_001, 2_991, 3_009), [null, null, null, null], 'nor for what is lost in rounding')
    assert.deepEqual(after(3_000, 3_004, 2_990), [null, null, 2_990], 'as soon as it would be seen: one at its limit hardly moves')
    assert.deepEqual(after(3_000, 3_000, 4_100, 4_100, 4_100), [null, null, 4_100, 4_100, 4_100], 'and once it has, it can go on at one')
  })

  test('what no processor goes at is no reading, and neither is it a change', () => {
    assert.deepEqual(after(3_000, 0, 99, 10_001), Array(4).fill(null))
    assert.deepEqual(after(3_000, 3_600, 60_000), [null, 3_600, 3_600], 'the last one stands')
  })

  test('one that is not read any more is told of for a while, and the base for ever', () => {
    const meter = new SpeedMeter()
    counts(3_000, [3_000, 4_000]).forEach((one, i) => meter.note(one, i * 5_000))
    assert.deepEqual(meter.told(10_000 + SYSTEM_MAX_AGE.speedMs), { mhz: 4_000, baseMhz: 3_000 })
    assert.deepEqual(meter.told(10_001 + SYSTEM_MAX_AGE.speedMs), { mhz: null, baseMhz: 3_000 })
    assert.equal(new SpeedMeter().told(0), null, 'and nothing at all when neither is known')
  })

  test('two counts that are far apart give none: in between, the time of some cores can have gone back to zero', () => {
    for (const [gap, mhz] of [[SYSTEM_MAX_AGE.speedMs, 6_000], [SYSTEM_MAX_AGE.speedMs + 1, null]] as const) {
      const meter = new SpeedMeter()
      const near = counts(3_000, [3_600, 3_000])
      near.forEach((one, i) => meter.note(one, i * 5_000))
      const far = count(6_000, gap / 1_000, 3_000, near.at(-1))
      meter.note(far, 10_000 + gap)
      assert.equal(meter.told(10_000 + gap)!.mhz, mhz, `${gap} ms later`)
      meter.note(count(3_300, 1, 3_000, far), 15_000 + gap)
      assert.equal(meter.told(15_000 + gap)!.mhz, 3_300, 'and the next one is compared with it')
    }
  })
})

/** What the reader of a computer with Windows tells after each of these answers, 5 s apart; and how many times it asked. */
async function windows(answers: readonly unknown[], every = 5_000): Promise<{ told: (SpeedReading | null | undefined)[]; asked: number }> {
  let [t, asked, answer] = [0, 0, null as unknown]
  const host = { request: async (command: string) => (command === 'speed' ? ((asked += 1), answer) : null) }
  const reader = new WindowsSystemReader({ host, mono: () => t, statfs: () => null, platform: 'win32', env: {} })
  const told: (SpeedReading | null | undefined)[] = []
  for (const one of answers) {
    answer = one
    await reader.refresh()
    told.push(reader.snapshot()!.speed)
    t += every
  }
  return { told, asked }
}
const answersOf = (all: readonly SpeedCount[]): number[][] => all.map(({ sum, ran, base }) => [sum, ran, base])

describe('Windows', () => {
  test('one that speeds up: what it went at between two counts, over its base speed and under it', async () => {
    const { told } = await windows(answersOf(counts(2_100, [1_300, 3_870, 4_402, 1_190])))
    assert.deepEqual(told.map((speed) => [speed?.mhz, speed?.baseMhz]), [[null, 2_100], [null, 2_100], [3_870, 2_100], [4_402, 2_100], [1_190, 2_100]])
  })

  test('one that does not go over its base speed, or that is held under it', async () => {
    const { told } = await windows(answersOf(counts(2_200, [2_200, 1_790, 2_200])))
    assert.deepEqual(told.slice(2).map((speed) => speed?.mhz), [1_790, 2_200])
  })

  test('a virtual machine, which is always at its base speed: only that one', async () => {
    const { told } = await windows(answersOf(counts(2_600, Array(9).fill(2_600))))
    for (const speed of told) assert.deepEqual(speed, { mhz: null, baseMhz: 2_600 })
  })

  test('counts that went back, that did not go on or that are none leave the last one, for a while', async () => {
    const [first, ...rest] = counts(3_000, [3_000, 4_000]) as [SpeedCount, ...SpeedCount[]]
    const last = rest.at(-1)!
    // Its time goes back to zero every two hours of work.
    const again = count(5_000, 1, 3_000, { ...last, ran: 12 })
    const { told } = await windows(answersOf([first, ...rest, again, count(4_500, 1, 3_000, again), count(4_500, 1, 3_000, again)]))
    assert.deepEqual(told.map((speed) => speed?.mhz), [null, null, 4_000, 4_000, 4_500, 4_500])
    // Of a counter that begins again, both do.
    const { told: anew } = await windows(answersOf([first, ...rest, count(4_800, 10, 3_000)]))
    assert.equal(anew.at(-1)!.mhz, 4_000)
    const { told: lost } = await windows([...answersOf([first, ...rest]), null, 'x', [1, 2], [1, 2, 3.5], [-1, 2, 3]])
    assert.deepEqual(lost.map((speed) => speed?.mhz ?? null), [null, null, 4_000, 4_000, 4_000, 4_000, 4_000, null])
  })

  test('an early Windows 10, which counts only its base speed: that one', async () => {
    const { told, asked } = await windows(Array(SPEED_TRIES + 2).fill([0, 0, 3_000]))
    assert.deepEqual([told, asked], [Array(SPEED_TRIES + 2).fill({ mhz: null, baseMhz: 3_000 }), SPEED_TRIES + 2])
    // What it has gone at since it started is not what it goes at.
    const all = answersOf(counts(3_000, [3_000, 4_000, 4_000]))
    const { told: lost } = await windows([...all.slice(0, 3), [0, 0, 3_000], all[3]])
    assert.deepEqual(lost.slice(2).map((speed) => speed?.mhz), [4_000, 4_000, 4_000], 'nor when it comes back')
  })

  test('one whose counters do not have it is asked rarely', async () => {
    const { asked, told } = await windows(Array(SPEED_TRIES + 5).fill(null))
    assert.deepEqual([asked, told.at(-1)], [SPEED_TRIES, undefined])
    assert.equal((await windows(Array(SPEED_TRIES + 2).fill(null), SPEED_RETRY_MS)).asked, SPEED_TRIES + 2, 'and now and then again')
  })

  test('what the counters say is three whole numbers', () => {
    assert.deepEqual(speedCountOf([5, 6, 7]), { sum: 5, ran: 6, base: 7 })
    for (const wrong of [null, {}, [], [5, 6], [5, 6, 7, 8], [5, '6', 7], [5, 6, null], [5, -6, 7], [5, 2 ** 60, 7]]) assert.equal(speedCountOf(wrong), null, JSON.stringify(wrong))
  })
})

describe('Linux on its own hardware', () => {
  /** What is told at each reading, `every` so long, of one with these files, and how many times they were read. */
  function linux(files: Record<string, string>, every = 5_000) {
    const state = { t: 0, asked: 0, answers: true }
    const readFile = async (path: string): Promise<string | null> => {
      if (path === BASE_PATHS[0]) state.asked += 1
      return state.answers ? (files[path] ?? null) : null
    }
    const reader = new LinuxSystemReader({ readFile, readDir: async () => null, hostTemp: async () => null, mono: () => state.t, statfs: () => null, platform: 'linux' })
    const read = async (): Promise<SpeedReading | null | undefined> => {
      await reader.refresh()
      const { speed } = reader.snapshot()!
      state.t += every
      return speed
    }
    return { read, state }
  }

  test('only its base speed, wherever its kernel says it, and nothing where it does not', async () => {
    const [khz, mhz] = BASE_PATHS
    for (const [files, baseMhz] of [[{ [khz]: '2400000\n' }, 2_400], [{ [mhz]: '4500\n' }, 4_500], [{ [khz]: '0\n', [mhz]: '3300\n' }, 3_300]] as const) assert.deepEqual(await linux(files).read(), { mhz: null, baseMhz })
    for (const wrong of ['0\n', '', 'x\n', '-1\n', '99999999\n']) assert.equal(await linux({ [khz]: wrong, [mhz]: wrong }).read(), undefined, JSON.stringify(wrong))
    assert.equal(await linux({}).read(), undefined, 'as in a virtual machine')
  })

  test('is asked for it until it is known, and not with every reading: over SSH there may be no answer', async () => {
    const { read, state } = linux({ [BASE_PATHS[0]]: '2400000\n' }, SPEED_RETRY_MS / 4)
    state.answers = false
    assert.equal(await read(), undefined)
    state.answers = true
    for (let i = 1; i < 4; i += 1) assert.equal(await read(), undefined)
    assert.equal(state.asked, 1)
    for (let i = 0; i < 12; i += 1) assert.equal((await read())!.baseMhz, 2_400)
    assert.equal(state.asked, 2)
  })
})

describe('WSL', () => {
  const line = ({ sum, ran, base }: SpeedCount): string => `speed ${sum} ${ran} ${base}`
  /** What WSL tells after each of these answers of its Windows, 5 s apart. */
  async function wsl(answers: readonly (string | null)[]): Promise<(SpeedReading | null | undefined)[]> {
    let [t, answer] = [0, null as string | null]
    const reader = new LinuxSystemReader({ readFile: async (path) => (path === PROC_OSRELEASE_PATH ? '6.6.87.2-microsoft-standard-WSL2\n' : null), readDir: async () => null, hostTemp: async () => answer, mono: () => t, statfs: () => null, platform: 'linux' })
    const told: (SpeedReading | null | undefined)[] = []
    for (const one of answers) {
      answer = one
      await reader.refresh()
      await flush()
      told.push(reader.snapshot()!.speed)
      t += 5_000
    }
    return told
  }

  test('has that of its Windows, beside its temperature and its energy or without them', async () => {
    const [a, b, c, d] = counts(4_500, [4_500, 5_140, 3_900]).map(line) as [string, string, string, string]
    const told = await wsl([`zone 330 energy 1000000 50000 ${a}\r`, `energy 1010000 55000 ${b}\r`, `${c}\r`, `cpu 61 ${d}\r`])
    assert.deepEqual(told.map((speed) => [speed?.mhz, speed?.baseMhz]), [[null, 4_500], [null, 4_500], [5_140, 4_500], [3_900, 4_500]])
  })

  test('has only the base speed of a Windows that does not count the other', async () => {
    assert.deepEqual(await wsl(['zone 330 speed 0 0 4500\r', 'speed 0 0 4500\r']), Array(2).fill({ mhz: null, baseMhz: 4_500 }))
  })

  test('has none when its Windows does not say it, or cannot be asked', async () => {
    assert.deepEqual(await wsl(['zone 330 energy 1000000 50000\r', 'energy 1010000 55000\r', 'energy 1020000 60000\r']), [undefined, undefined, undefined])
    assert.deepEqual(await wsl([null, null, null]), [undefined, undefined, undefined])
  })

  test('each part of an answer is read whatever goes with it, and only whole', () => {
    const all = 'zone 348 energy 120 4000 speed 7 8 9\r'
    assert.deepEqual([parseHostTemp(all), parseHostEnergy(all), parseHostSpeed(all)], [{ cpuC: 75, cpuZone: true }, { e: 120, t: 4_000 }, { sum: 7, ran: 8, base: 9 }])
    assert.deepEqual([parseHostTemp('cpu 54 speed 7 8 9'), parseHostEnergy('cpu 54 speed 7 8 9'), parseHostSpeed('speed 7 8 9')], [{ cpuC: 54 }, null, { sum: 7, ran: 8, base: 9 }])
    for (const wrong of ['speed 7 8', 'speed 7 8 9 10', 'speed 7 -8 9', 'speed 7 8 x', 'speed 7 8 1e3', 'speed', 'xspeed 7 8 9', '', null]) assert.equal(parseHostSpeed(wrong), null, String(wrong))
    // One out of shape takes nothing with it.
    for (const speed of ['speed 123 456', 'speed 7 8 9 10', 'speed 7 -8 9', 'speed', 'speed  ']) {
      const text = `cpu 61 energy 1010000 55000 ${speed}\r`
      assert.deepEqual([parseHostTemp(text), parseHostEnergy(text), parseHostSpeed(text)], [{ cpuC: 61 }, { e: 1_010_000, t: 55_000 }, null], speed)
    }
    const other = 'cpu 61x energy 12 speed 7 8 9'
    assert.deepEqual([parseHostTemp(other), parseHostEnergy(other), parseHostSpeed(other)], [null, null, { sum: 7, ran: 8, base: 9 }])
  })
})

describe('over SSH', () => {
  /** What a host says of its speed at each of four readings, 10 s apart, and what it was asked. */
  async function over(about: string, over: Record<string, string>, each: (i: number) => Record<string, string>) {
    const clock = { up: 1_000 }
    const told: (SpeedReading | null | undefined)[] = []
    const host = linuxHost(clock, over)
    const { reader } = reading(host.answers, about)
    for (let i = 0; i < 4; i += 1) {
      Object.assign(over, each(i))
      told.push(decodeBeacon((await reader.read(false)).at(-1)!.line)!.system!.speed)
      clock.up += 10
    }
    reader.close()
    return { told, asked: host.asked.filter((question) => /^base/.test(question)) }
  }

  test('a host with Linux says its base speed, and is not asked for it with every reading, whether it has it or not', async () => {
    for (const [said, speed] of [[`=${BASE_PATHS[0]}\t3600000`, { mhz: null, baseMhz: 3_600 }], ['', undefined]] as const) {
      const { told, asked } = await over(LINUX, { base: said }, () => ({}))
      assert.deepEqual([told, asked], [Array(4).fill(speed), ['base']])
    }
  })

  test('a WSL: from its Windows, by the way of the watts', async () => {
    const said = counts(4_500, [4_500, 5_140, 3_900])
    const { told } = await over(WSL, { temp: '' }, (i) => {
      const { sum, ran, base } = said[i]!
      return { 'helper temp': `\u0001cpu 61 speed ${sum} ${ran} ${base}\r`, 'helper power': `\u0001speed ${sum} ${ran} ${base}\r` }
    })
    assert.deepEqual(told.map((speed) => [speed?.mhz, speed?.baseMhz]), [[null, 4_500], [null, 4_500], [5_140, 4_500], [3_900, 4_500]])
  })
})

test('a Mac says neither', async () => {
  for (const cpuModel of ['Apple M4 Pro', 'Intel(R) Core(TM) i7-10700K CPU @ 3.80GHz']) {
    const reader = new MacSystemReader({ platform: 'darwin', cpuModel, exec: async () => ({ error: new Error('no'), stdout: '' }), statfs: () => null, volumeName: () => null, temps: async () => null, battery: async () => null, gpuNames: async () => null })
    await reader.refresh()
    assert.equal('speed' in reader.snapshot()!, false, cpuModel)
  }
})

describe('the beacon', () => {
  const NOTHING = { net: null, disk: null, gpu: null, battery: null }
  const meta = { run: 'run-a', seq: 7, intervalMs: 5_000 }
  const line = (speed: SpeedReading | null): string => encodeBeacon(localSample({ system: { ...NOTHING, speed } }), meta)!
  /** What is read of a line that has this in the place of a speed. */
  const raw = (sp: unknown) => decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...JSON.parse(line(null).slice(BEACON_PREFIX.length)), sp }))!.system?.speed

  test('has both, or only the one that is known', () => {
    for (const speed of [{ mhz: 4_213, baseMhz: 2_100 }, { mhz: null, baseMhz: 2_100 }, { mhz: 2_400, baseMhz: null }]) assert.deepEqual(decodeBeacon(line(speed))!.system!.speed, speed)
    assert.equal(decodeBeacon(line(null))!.system, undefined)
  })

  test('one of a host with an earlier version has none, and an earlier version reads one that has it', () => {
    assert.equal(decodeBeacon(encodeBeacon(localSample({ system: { ...NOTHING, gpu: { percent: 5 } } }), meta))!.system!.speed, undefined)
    assert.equal(v100.decodeBeacon(line({ mhz: 4_213, baseMhz: 2_100 }))!.cores, localSample().cores)
  })

  test('a line too long goes without it, as without the rest of the figures', () => {
    const long = (maxChars?: number) => encodeBeacon(localSample({ hostname: 'h'.repeat(200), cpu: { total: 12, perCore: [] }, system: { ...NOTHING, speed: { mhz: 4_213, baseMhz: 2_100 } } }), meta, maxChars)!
    // Without its list of the cores, which is empty, it is still too long.
    const short = decodeBeacon(long(long().length - 10))!
    assert.deepEqual([short.system, short.hostname.length, decodeBeacon(long())!.system!.speed!.mhz], [undefined, 200, 4_213])
  })

  test('what cannot be is left out', () => {
    for (const wrong of ['fast', 7, null, [], {}, { c: 0, b: 0 }, { c: 99, b: 10_001 }, { c: -4_000 }, { c: '4000', b: true }, { b: 1e300 }]) assert.equal(raw(wrong), undefined, JSON.stringify(wrong))
    assert.deepEqual(raw({ c: 4_213.4, b: 1e9 }), { mhz: 4_213, baseMhz: null })
    assert.deepEqual(raw({ c: 1e9, b: 2_100 }), { mhz: null, baseMhz: 2_100 })
  })
})
