// The beacon's 1.2 keys (src/beacon.ts): network, disk, GPU, battery and the process-line flag,
// round trip, hostile values, how a line too long sheds them, and 1.0.0 / 1.1.0 both ways.
import { assert, describe, test } from 'orca/testing'
import { ABOUT_MAX } from '../src/about.ts'
import { BEACON_MAX_CHARS, BEACON_PREFIX, decodeBeacon, encodeBeacon, readBeaconLog, withTold } from '../src/beacon.ts'
import { GPU_NUMBERS } from '../src/bounds.ts'
import { DAY_MAX_BYTES } from '../src/daily-traffic.ts'
import { DAYS_TOLD } from '../src/days.ts'
import { toColumns } from '../src/history.ts'
import { GPU_NAME_MAX, MAX_VOLUMES, VOLUME_NAME_MAX } from '../src/mac-system.ts'
import { systemPointOf } from '../src/merge.ts'
import type { About, BatteryReading, BatteryWear, BeaconRecord, DayTotals, LocalSample, MacSystem, OtherGpu } from '../src/model.ts'
import * as v100 from './fixtures/beacon-1.0.0.ts'
import * as v110 from './fixtures/beacon-1.1.0.ts'
import { localSample, macMemory } from './helpers.ts'

const meta = { run: 'run-a', seq: 7, intervalMs: 5_000 }
const SYSTEM: MacSystem = {
  net: { iface: 'en0', rxBytesPerSec: 4_200_000, txBytesPerSec: 310_000 },
  disk: { totalBytes: 994_662_584_320, usedBytes: 412_000_000_000, spaceAgeMs: 35_000, readBytesPerSec: 2_100_000, writeBytesPerSec: 640_000, ioAgeMs: 5_000 },
  gpu: { percent: 12, ageMs: 10_000 },
  battery: { present: true, percent: 82, state: 'charging', source: 'ac', minutesRemaining: 38, ageMs: 20_000, wear: { cycles: [87] } }
}
const mac = () => localSample({ platform: 'darwin', macMemory: macMemory(), system: SYSTEM })
/** What is read in a line that has something more, or something else. */
const wire = (extra: Record<string, unknown>) => {
  const base = JSON.parse(encodeBeacon(localSample(), meta)!.slice(BEACON_PREFIX.length)) as Record<string, unknown>
  return decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...base, ...extra }))!
}

describe('the 1.2 keys', () => {
  test('remote swap and GPU memory survive transport but never exceed capacity', () => {
    const system = { ...SYSTEM, swap: { used: 12, total: 20 }, gpu: { percent: 4, vram: { used: 10, total: 16 } } }
    const read = () => decodeBeacon(encodeBeacon(localSample({ system }), meta))?.system
    assert.deepEqual(read(), system)
    system.swap.used = 21
    system.gpu.vram.used = -1
    assert.equal(read()?.swap, undefined)
    assert.deepEqual(read()?.gpu, { percent: 4 })
  })

  test('a GPU\'s name and whether its memory is the computer\'s survive transport, bounded', () => {
    const gpu = { percent: 4, name: 'Intel(R) Iris(R) Xe Graphics', vram: { used: 10, total: 16, shared: true as const } }
    const read = (over: object) => decodeBeacon(encodeBeacon(localSample({ system: { ...SYSTEM, gpu: { ...gpu, ...over } } }), meta))?.system?.gpu
    assert.deepEqual(read({}), gpu)
    assert.equal(read({ name: 'x'.repeat(500) })?.name?.length, 64)
    assert.equal(read({ name: '' })?.name, undefined)
  })

  test('the GPU\'s memory is kept in history as a share of what there is', () => {
    const point = (vram: object | undefined) => systemPointOf({ ...SYSTEM, gpu: { percent: 4, ...(vram ? { vram } : {}) } } as MacSystem)
    assert.equal(point({ used: 4, total: 16 }).vram, 25)
    assert.equal('vram' in point(undefined), false)
    assert.equal('vram' in point({ used: 0, total: 0 }), false)
    const columns = toColumns([{ t: 1, cpu: 1, mem: 1 }, { t: 2, cpu: 1, mem: 1, vram: 25.04 }])
    assert.deepEqual(columns.vram, [null, 25])
  })

  test('round-trip, with ages and the process-line flag', () => {
    const line = encodeBeacon(mac(), { ...meta, processes: true })!
    assert.ok(line.length < 1_200, `${line.length} characters`)
    const back = decodeBeacon(line)!
    assert.deepEqual(back.system, SYSTEM)
    assert.equal(back.publishesProcesses, true)
    assert.equal(decodeBeacon(encodeBeacon(mac(), meta))!.publishesProcesses, undefined, 'absent unless set')
  })

  test('a Mac without a battery, and figures not read yet', () => {
    const system: MacSystem = { net: { iface: 'utun3', rxBytesPerSec: null, txBytesPerSec: null }, disk: { totalBytes: null, usedBytes: null, readBytesPerSec: 5, writeBytesPerSec: null }, gpu: null, battery: { present: false, percent: null, state: null, source: 'ac', minutesRemaining: null } }
    const back = decodeBeacon(encodeBeacon(localSample({ system }), meta))!
    assert.deepEqual(back.system, system)
  })

  test('a beacon without them decodes as before, without the keys', () => {
    const back = decodeBeacon(encodeBeacon(localSample(), meta))!
    assert.equal('system' in back, false)
    assert.equal('publishesProcesses' in back, false)
  })

  test('hostile values are bounded or dropped, never trusted', () => {
    assert.equal(wire({ nw: { i: 'en0;rm', r: 1 } }).system, undefined, 'an interface that is not plain')
    assert.deepEqual(wire({ nw: { i: 'en0', r: -5, t: 1e20, a: 'x' } }).system?.net, { iface: 'en0', rxBytesPerSec: null, txBytesPerSec: null, ageMs: 3_600_000 })
    assert.deepEqual(wire({ dk: { s: 100, u: 5_000, r: 'fast' } }).system, undefined, 'used past the size, and no rate: nothing')
    assert.deepEqual(wire({ dk: { s: 1_000, u: 400, sa: -9 } }).system?.disk, { totalBytes: 1_000, usedBytes: 400, spaceAgeMs: 0, readBytesPerSec: null, writeBytesPerSec: null })
    assert.equal(wire({ gp: { u: 101 } }).system, undefined)
    assert.equal(wire({ gp: [12] }).system, undefined)
    assert.deepEqual(wire({ bt: { b: 1, p: 250, st: 'toString', ps: 'constructor', m: -1 } }).system?.battery, { present: true, percent: null, state: null, source: null, minutesRemaining: null })
    assert.equal(wire({ bt: { b: 'yes' } }).system, undefined)
    assert.deepEqual(wire({ bt: { b: 0, p: 50, st: 'c', m: 10 } }).system?.battery, { present: false, percent: null, state: null, source: null, minutesRemaining: null }, 'no battery: no charge either')
    assert.equal(wire({ pl: true }).publishesProcesses, undefined, 'only the literal 1')
  })

  test('a line too long sheds per-core values, then these keys, before any text', () => {
    const big = localSample({ cores: 3_000, cpu: { total: 50, perCore: Array.from({ length: 3_000 }, () => 50) }, system: SYSTEM })
    const shed = decodeBeacon(encodeBeacon(big, meta)!)!
    assert.equal(shed.perCore, null)
    assert.deepEqual(shed.system, SYSTEM, 'per-core values went first')
    const tight = encodeBeacon(localSample({ hostname: 'h'.repeat(200), system: SYSTEM, macMemory: macMemory() }), meta, 700)!
    const back = decodeBeacon(tight)!
    assert.equal(back.system, undefined)
    assert.ok(back.macMemory, 'the memory figures stay')
  })
})

describe('what a battery does, and how worn it is', () => {
  const inUse: MacSystem = { ...SYSTEM, battery: { present: true, percent: 47, state: 'discharging', source: 'battery', minutesRemaining: 130, watts: -14.237 } }
  const wear = { capacity: { now: 46.2, new: 57, unit: 'Wh' as const }, cycles: [193] }

  test('the watts go in every beacon, with one decimal, and are kept in the history', () => {
    const line = encodeBeacon(localSample({ system: inUse }), meta)!
    const without = encodeBeacon(localSample({ system: { ...inUse, battery: { ...inUse.battery!, watts: undefined } } }), meta)!
    assert.ok(line.length - without.length <= 10, `${line.length - without.length} characters more`)
    const back = decodeBeacon(line)!.system!
    assert.equal(back.battery!.watts, -14.2)
    assert.equal(systemPointOf(back).bw, -14.2)
    assert.deepEqual(toColumns([{ t: 1, cpu: 1, mem: 1 }, { t: 2, cpu: 1, mem: 1, bw: -14.237 }, { t: 3, cpu: 1, mem: 1, bw: 42 }]).bw, [null, -14.2, 42])
    assert.equal('bw' in systemPointOf(SYSTEM), false)
  })

  /** The same laptop, of whose battery this is known. */
  const worn = (wear?: BatteryWear, over: Partial<BatteryReading> = {}): LocalSample => localSample({ system: { ...inUse, battery: { ...inUse.battery!, ...over, ...(wear && { wear }) } } })
  const wearIn = (one: BeaconRecord | null) => one!.system!.battery!.wear

  test('how worn it is takes few letters, and is left out of a beacon while it is as in the last one', () => {
    const [told, plain] = [worn(wear), worn()].map((sample) => encodeBeacon(sample, meta)!) as [string, string]
    assert.ok(told.length - plain.length < 40, `${told.length - plain.length} characters more`)
    const inCharge = { capacity: { now: 4_100, new: 5_000, unit: 'mAh' as const } }
    assert.deepEqual(wearIn(decodeBeacon(encodeBeacon(worn(inCharge), meta))), inCharge)
    /** What a line says after one of `before`: nothing, or null when it says that it is not known. */
    const after = (sample: LocalSample, before: LocalSample | null) => wearIn(decodeBeacon(encodeBeacon(sample, { ...meta, told: before })))
    assert.deepEqual([after(worn(wear), null), after(worn(wear), worn({ cycles: [192] }))], [wear, wear])
    assert.deepEqual([after(worn(wear), worn({ ...wear })), after(worn(), worn())], [undefined, undefined], 'as it was')
    assert.deepEqual([after(worn(), null), after(worn(), worn(wear))], [null, null], 'it is not known, or not any more')
    assert.equal('wear' in decodeBeacon(encodeBeacon(localSample({ system: { ...inUse, battery: { ...inUse.battery!, present: false } } }), meta))!.system!.battery!, false)
  })

  test('and is then that of every beacon of the same run, until another one says otherwise', () => {
    /** With nothing of how worn it is, unless it is given: null says that it is not known. */
    const line = (seq: number, wear?: BatteryWear | null, run = 'run-a', over: Partial<BatteryReading> = {}) => ({ ts: seq, level: 'info', line: encodeBeacon(worn(wear ?? undefined, over), { ...meta, run, seq, told: wear === undefined ? worn(undefined, over) : null })! })
    const read = (lines: object[], before: BeaconRecord | null = null): BeaconRecord | null => {
      const { records, latest } = readBeaconLog(lines)
      return withTold(latest, records, before)
    }
    const first = read([line(1, wear), line(2), line(3)])
    assert.deepEqual([first!.seq, wearIn(first), first!.system!.battery!.percent], [3, wear, 47])
    const second = read([line(4), line(5)], first)
    assert.deepEqual([second!.seq, wearIn(second)], [5, wear], 'from the last time the log was read')
    assert.deepEqual(wearIn(read([line(6)], second)), wear, 'and the time before that')
    const another = { cycles: [1] }
    assert.deepEqual(wearIn(read([line(4), line(5, another), line(6)], first)), another)
    assert.equal(wearIn(read([line(1, undefined, 'run-b')], first)), undefined, 'another run')
    assert.equal(wearIn(read([line(4, undefined, 'run-a', { present: false })], first)), undefined, 'it was taken out')
    const gone = read([line(4), line(5, null), line(6)], first)
    assert.equal('wear' in gone!.system!.battery!, false, 'it is not known any more')
    assert.equal('wear' in read([line(7)], gone)!.system!.battery!, false)
    assert.equal(read([], first), null)
  })

  test('hostile values are bounded or dropped', () => {
    const battery = (bt: object) => wire({ bt: { b: 1, ...bt } }).system!.battery!
    for (const w of ['14', 1e9, -1e9, null]) assert.equal('watts' in battery({ st: 'd', w }), false, String(w))
    assert.equal(battery({ st: 'd', w: -14 }).watts, -14)
    assert.equal('watts' in battery({ b: 0, st: 'd', w: -14 }), false)
    for (const h of [{ f: 1e9, n: 1e9 }, { f: 40, n: -1 }, { c: [0] }, { c: Array(500).fill('x') }, { f: 46.2 }]) assert.equal(battery({ h }).wear, null, JSON.stringify(h).slice(0, 40))
    for (const h of ['x', 7, [], null]) assert.equal('wear' in battery({ h }), false, 'nothing is said')
    assert.equal('watts' in battery({ st: 'd', ps: 'b', w: 14 }), false, 'what does not go with the rest is not told of another one either')
    assert.equal('wear' in battery({ b: 0, h: { c: [193] } }), false)
    assert.equal(battery({ h: { c: Array(500).fill(9) } }).wear!.cycles!.length, 8)
  })
})

test('all that there is to tell of a computer with 512 cores and eight GPUs, each thing at its longest, is in one line', () => {
  const [GIB, TIB] = [2 ** 30, 2 ** 40]
  const system: MacSystem = {
    net: { iface: 'vEthernet-Defaul', rxBytesPerSec: 123_456_789_012, txBytesPerSec: 123_456_789_012, ageMs: 11_000 },
    disk: { totalBytes: 900 * TIB, usedBytes: 899 * TIB, spaceAgeMs: 155_000, readBytesPerSec: 123_456_789_012, writeBytesPerSec: 123_456_789_012, ioAgeMs: 45_000, volumes: Array.from({ length: MAX_VOLUMES }, (_, i) => ({ name: 'v'.repeat(VOLUME_NAME_MAX), totalBytes: 900 * TIB, usedBytes: 899 * TIB, ...(i === 0 && { main: true as const }) })) },
    gpu: { percent: 100, ageMs: 65_000, name: 'g'.repeat(GPU_NAME_MAX), vram: { used: TIB - 1, total: TIB } },
    gpus: Array.from({ length: 7 }, (_, i) => ({ id: GPU_NUMBERS - 7 + i, percent: 100, ageMs: 65_000, name: 'g'.repeat(GPU_NAME_MAX), vram: { used: TIB - 1, total: TIB }, celsius: 101, watts: 1_234.5 })),
    swap: { used: 64 * TIB - 1, total: 64 * TIB },
    battery: { present: true, percent: 100, state: 'discharging', source: 'battery', minutesRemaining: 99_999, watts: -299.9, wear: { capacity: { now: 199_999, new: 199_999, unit: 'mAh' }, cycles: Array(8).fill(9_999) }, ageMs: 155_000 },
    temp: { cpuC: 101, gpuC: 101, cpuZone: true, ageMs: 65_000 },
    power: { cpuW: 1_234.5, gpuW: 1_234.5, gpusW: 9_876.5, ageMs: 65_000 },
    speed: { mhz: 10_000, baseMhz: 10_000 },
    winMemory: { available: 64 * TIB, committed: 64 * TIB, commitLimit: 64 * TIB, cached: 64 * TIB, pagedPool: 64 * TIB, nonPagedPool: 64 * TIB, ageMs: 11_000 }
  }
  const kinds = Array.from({ length: ABOUT_MAX.kinds }, (_, i) => ({ at: Array.from({ length: 16 }, (_, k) => i + 8 * k), bytes: 512 * GIB, type: 'LPDDR5X', speed: 14_800, top: 16_400, maker: 'Ma'.repeat(ABOUT_MAX.maker / 2), part: 'P1'.repeat(ABOUT_MAX.part / 2), fixed: true as const }))
  const about: About = { system: 'Sy'.repeat(ABOUT_MAX.system / 2), model: 'Mo'.repeat(ABOUT_MAX.model / 2), board: true, memory: { slots: ABOUT_MAX.slots, kinds } }
  const traffic: DayTotals = { today: 20_800, since: 20_000, days: Array.from({ length: DAYS_TOLD }, (_, i) => [20_800 - DAYS_TOLD + 1 + i, DAY_MAX_BYTES, DAY_MAX_BYTES]) }
  const sample = localSample({
    hostname: 'h'.repeat(255), platform: 'win32', release: 'r'.repeat(64), cpuModel: 'm'.repeat(128), cores: 512, uptimeSec: 999_999_999, load: [1_234.56, 1_234.56, 1_234.56], memory: { total: 64 * TIB, free: 64 * TIB - 1 }, system, about,
    cpu: { total: 99.9, system: 99.9, perCore: Array.from({ length: 512 }, () => 100) }, coreGroups: [{ kind: 'performance', start: 0, count: 256 }, { kind: 'efficiency', start: 256, count: 256 }]
  })
  const line = encodeBeacon(sample, { run: 'r'.repeat(16), seq: 999_999_999, intervalMs: 5_000, version: '100.200.300', processes: 'unavailable', told: null, traffic })!
  assert.ok(line.length <= BEACON_MAX_CHARS && BEACON_MAX_CHARS < 8_192, `${line.length} characters`)
  const back = decodeBeacon(line)!
  assert.deepEqual([back.system, back.about, back.traffic, back.perCore?.length], [system, about, traffic, 512])
  // The one after it says none of the three, and whoever reads both has them all the same.
  const next = decodeBeacon(encodeBeacon(sample, { run: 'r'.repeat(16), seq: 1_000_000_000, intervalMs: 5_000, told: sample }))!
  assert.deepEqual([next.about, next.traffic, 'wear' in next.system!.battery!], [undefined, undefined, false])
  const known = withTold(next, [next], back)!
  assert.deepEqual([known.about, known.traffic, known.system!.battery!.wear], [about, traffic, system.battery!.wear])
})

describe('several GPUs', () => {
  const GIB = 2 ** 30
  const other = (id: number, over: Partial<OtherGpu> = {}): OtherGpu => ({ id, percent: 88, name: 'NVIDIA RTX 6000 Ada Generation', vram: { used: 40_123_456_789, total: 48 * GIB }, celsius: 71, watts: 268.4, ...over })
  const several = (gpus: OtherGpu[], gpu: MacSystem['gpu'] = { percent: 12, name: 'NVIDIA RTX 6000 Ada Generation' }): MacSystem => ({ ...SYSTEM, gpu, gpus })
  const lineOf = (system: MacSystem, over: Partial<LocalSample> = {}, max?: number) => encodeBeacon(localSample({ system, ...over }), meta, max)!
  const wireOf = (line: string) => JSON.parse(line.slice(BEACON_PREFIX.length)) as Record<string, unknown>

  test('round-trip: each with its own, one that sleeps, one that says little, and the first by its number', () => {
    const system = several([other(0), other(3, { percent: 0, asleep: true, name: undefined, vram: undefined, celsius: undefined, watts: undefined }), other(4, { vram: { used: 5, total: 9, shared: true }, ageMs: 5_000 })], { percent: 12, id: 7 })
    assert.deepEqual(decodeBeacon(lineOf(system))!.system, JSON.parse(JSON.stringify(system)))
  })

  test('what the computer keeps for one goes with its memory, in a key that earlier versions leave out', () => {
    const kept = { used: 5, total: 9, reserved: true as const }
    const line = lineOf(several([other(1, { vram: kept })], { percent: 12, vram: kept }))
    assert.deepEqual([decodeBeacon(line)!.system!.gpu!.vram, decodeBeacon(line)!.system!.gpus![0]!.vram], [kept, kept])
    const unsaid = lineOf(several([other(1, { vram: { used: 5, total: 9 } })], { percent: 12, vram: { used: 5, total: 9 } }))
    assert.equal(line.length - unsaid.length, 2 * ',"rs":1'.length)
    for (const old of [v100, v110]) assert.deepEqual(old.decodeBeacon(line), old.decodeBeacon(unsaid))
    const read = (rs: unknown) => decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...wireOf(unsaid), gx: [{ k: 1, u: 7, mem: [5, 9], rs }] }))!.system!.gpus![0]!.vram
    assert.deepEqual([read(1), read(0), read('yes'), read(null)], [kept, { used: 5, total: 9 }, { used: 5, total: 9 }, { used: 5, total: 9 }])
  })

  test('with one there is nothing more in the line than there was', () => {
    const line = lineOf(several([]))
    assert.equal(line, lineOf({ ...SYSTEM, gpu: several([]).gpu }))
    assert.equal('gx' in wireOf(line) || 'k' in (wireOf(line).gp as object), false)
  })

  test('what the line grows by, with two and with eight', () => {
    const grows = (count: number): number => lineOf(several(Array.from({ length: count - 1 }, (_, i) => other(i + 1)))).length - lineOf(several([])).length
    assert.deepEqual([grows(2), grows(8)].map((chars) => Math.ceil(chars / 10) * 10), [110, 720])
  })

  test('where it does not fit the others go before the cores, and the first one never goes before them', () => {
    const cores = { cores: 64, cpu: { total: 50, perCore: Array.from({ length: 64 }, () => 50) } }
    const system = several([1, 2, 3].map((id) => other(id)))
    const whole = lineOf(system, cores)
    const without = wireOf(lineOf(system, cores, whole.length - 1))
    assert.deepEqual(['gx', 'gp', 'pc'].map((key) => key in without), [false, true, true])
  })

  test('from another computer: only what is in shape, each number once, and no more than fifteen', () => {
    const read = (gx: unknown, gp: unknown = { u: 5 }) => decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...wireOf(lineOf(SYSTEM)), gp, gx }))!.system!
    const good = { k: 1, u: 7 }
    assert.deepEqual(read([good, { k: 1, u: 9 }, { k: 0, u: 9 }, { u: 9 }, { k: 2 }, { k: 2, u: 101 }, { k: -3, u: 1 }, { k: 2.5, u: 1 }, { k: GPU_NUMBERS, u: 1 }, { k: 1e15, u: 1 }, null, 'x', [1]]).gpus, [{ id: 1, percent: 7 }], 'nor a number that there is not')
    assert.deepEqual([GPU_NUMBERS - 1, GPU_NUMBERS, -1, 'x'].map((k) => read([], { u: 5, k }).gpu!.id), [GPU_NUMBERS - 1, undefined, undefined, undefined])
    assert.deepEqual(read([{ ...good, c: 900, w: -4, o: 'yes', n: 7, mem: [9, 4], a: 'old' }]).gpus, [{ id: 1, percent: 7, ageMs: 3_600_000 }])
    for (const gx of ['x', 7, {}, null, []]) assert.equal('gpus' in read(gx), false, JSON.stringify(gx))
    assert.equal(read(Array.from({ length: 400 }, (_, k) => ({ k: k + 1, u: 1 }))).gpus!.length, 15)
    assert.deepEqual([read([good], null).gpu, read([good], null).gpus?.length], [null, 1], 'the first cannot be told just now')
  })

  test('what they all draw goes beside what the first does, which means what it did', () => {
    const watts = (power: MacSystem['power']) => lineOf({ ...several([other(1)]), power })
    for (const gpusW of [812.4, null]) assert.deepEqual(decodeBeacon(watts({ cpuW: 40, gpuW: 268.4, gpusW }))!.system!.power, { cpuW: 40, gpuW: 268.4, gpusW })
    assert.deepEqual(decodeBeacon(watts({ cpuW: null, gpuW: null, gpusW: 60 }))!.system!.power, { cpuW: null, gpuW: null, gpusW: 60 })
    const [sum, one] = [812.4, undefined].map((gpusW) => watts({ cpuW: 40, gpuW: 268.4, ...(gpusW && { gpusW }) }))
    assert.equal(sum!.length - one!.length, ',"s":812.4'.length)
    for (const old of [v100, v110]) assert.deepEqual(old.decodeBeacon(sum!), old.decodeBeacon(one!), 'for an earlier version it is the same')
    // From another computer, one that is out of shape is not known.
    const read = (s: unknown) => decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...wireOf(one!), pw: { c: 40, g: 268.4, s } }))!.system!.power!.gpusW
    assert.deepEqual([read('all'), read(-3), read(1e9), read(4_000.04)], [null, null, null, 4_000])
  })

  test('1.0.0 and 1.1.0 read it as if there were one', () => {
    const line = lineOf(several([other(1)]))
    for (const old of [v100, v110]) assert.deepEqual([old.decodeBeacon(line)!.seq, old.decodeBeacon(line)!.cpu], [7, localSample().cpu!.total])
    // Every key that an earlier version of this one knows means what it did.
    const { gx: _gx, ...known } = wireOf(line)
    assert.deepEqual(known, wireOf(lineOf({ ...SYSTEM, gpu: several([]).gpu })))
  })
})

describe('compatibility', () => {
  test('1.0.0 and 1.1.0 read a beacon that says what the battery does, and one that says it is in use while plugged in', () => {
    const battery = { present: true, percent: 62, state: 'discharging', source: 'ac', minutesRemaining: 200, watts: -8, wear: { cycles: [193] } } satisfies BatteryReading
    const line = encodeBeacon(localSample({ system: { ...SYSTEM, battery } }), meta)!
    for (const old of [v100, v110]) assert.deepEqual([old.decodeBeacon(line)!.seq, old.decodeBeacon(line)!.cpu], [7, localSample().cpu!.total])
    // What an earlier version of this one reads: every key it knows means what it did.
    const { w, h, ...bt } = (JSON.parse(line.slice(BEACON_PREFIX.length)) as { bt: Record<string, unknown> }).bt
    assert.deepEqual([w, h, bt], [-8, { c: [193] }, { b: 1, p: 62, st: 'd', ps: 'a', m: 200 }])
  })


  test('1.0.0 and 1.1.0 read a 1.2 beacon as they always read beacons', () => {
    const line = encodeBeacon(mac(), { ...meta, processes: true })!
    const sample = mac()
    for (const old of [v100, v110]) {
      const back = old.decodeBeacon(line, 1_800_000_000_123)!
      assert.deepEqual([back.run, back.seq, back.cpu, back.memTotal, back.cores], ['run-a', 7, sample.cpu!.total, sample.memory.total, sample.cores])
      assert.equal(old.readBeacons([{ ts: 1, level: 'info', line }]).length, 1)
    }
    const { files: _files, ...known } = decodeBeacon(line)!.macMemory!
    assert.deepEqual(v110.decodeBeacon(line)!.macMemory, known, '1.1.0 still reads the Mac memory')
  })

  test('this version reads 1.0.0 and 1.1.0 beacons exactly as they did, with nothing of 1.2', () => {
    for (const old of [v100, v110]) {
      const line = old.encodeBeacon(localSample({ platform: 'darwin' }), meta)!
      const back = decodeBeacon(line)!
      assert.equal(back.system, undefined)
      assert.equal(back.publishesProcesses, undefined)
      assert.deepEqual({ ...back, macMemory: undefined }, { ...old.decodeBeacon(line)!, macMemory: undefined })
    }
    const withMemory = v110.encodeBeacon(localSample({ platform: 'darwin', macMemory: macMemory() }), meta)!
    assert.deepEqual(decodeBeacon(withMemory)!.macMemory, v110.decodeBeacon(withMemory)!.macMemory)
  })
})

describe('the 1.3 key: Windows memory', () => {
  const gb = 2 ** 30
  const WIN: MacSystem = {
    ...SYSTEM,
    battery: { present: false, percent: null, state: null, source: 'ac', minutesRemaining: null },
    winMemory: { available: 70 * gb, committed: 40 * gb, commitLimit: 110 * gb, cached: 50 * gb, pagedPool: gb, nonPagedPool: gb / 2 }
  }
  const win = (system: MacSystem = WIN) => localSample({ platform: 'win32', system })

  test('round-trip, with the age of a carried reading', () => {
    assert.deepEqual(decodeBeacon(encodeBeacon(win(), meta)!)!.system, WIN)
    const carried: MacSystem = { ...WIN, winMemory: { ...WIN.winMemory!, cached: null, ageMs: 5_000 } }
    assert.deepEqual(decodeBeacon(encodeBeacon(win(carried), meta)!)!.system, carried)
    const only: MacSystem = { net: null, disk: null, gpu: null, battery: null, winMemory: WIN.winMemory }
    assert.deepEqual(decodeBeacon(encodeBeacon(win(only), meta)!)!.system, only, 'on its own')
    assert.equal('winMemory' in decodeBeacon(encodeBeacon(mac(), meta)!)!.system!, false, 'absent elsewhere')
  })

  test('hostile values are bounded or dropped', () => {
    const line = (wm: unknown) => `${BEACON_PREFIX}${JSON.stringify({ ...JSON.parse(encodeBeacon(win(), meta)!.slice(BEACON_PREFIX.length)), wm })}`
    assert.equal(decodeBeacon(line({ a: -1 }))!.system!.winMemory, undefined, 'no available figure')
    assert.equal(decodeBeacon(line({ a: 2 ** 60 }))!.system!.winMemory, undefined)
    assert.equal(decodeBeacon(line('x'))!.system!.winMemory, undefined)
    const odd = decodeBeacon(line({ a: gb, c: 9 * gb, cl: 4 * gb, k: 'x', pp: -1, np: 2 ** 61, ag: 'old' }))!.system!.winMemory!
    assert.deepEqual(odd, { available: gb, committed: null, commitLimit: 4 * gb, cached: null, pagedPool: null, nonPagedPool: null, ageMs: 3_600_000 })
  })

  test('a line too long sheds it with the other system keys, and older versions ignore it', () => {
    const room = encodeBeacon(localSample({ platform: 'win32' }), meta)!.length + 10
    const tight = decodeBeacon(encodeBeacon(win(), meta, room)!)!
    assert.equal(tight.system, undefined)
    const line = encodeBeacon(win(), meta)!
    for (const old of [v100, v110]) assert.equal(old.decodeBeacon(line)!.memTotal, win().memory.total)
  })
})

describe('watts', () => {
  const raw = (pw: unknown) => `${BEACON_PREFIX}${JSON.stringify({ ...JSON.parse(encodeBeacon(mac(), meta)!.slice(BEACON_PREFIX.length)), pw })}`

  test('round-trip: both figures to one decimal, one alone, with its age', () => {
    const both: MacSystem = { ...SYSTEM, power: { cpuW: 14.4, gpuW: 212.4, ageMs: 2_000 } }
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: both }), meta)!)!.system, both)
    const cpu: MacSystem = { net: null, disk: null, gpu: null, battery: null, power: { cpuW: 127.5, gpuW: null } }
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: cpu }), meta)!)!.system, cpu)
    assert.equal('power' in decodeBeacon(encodeBeacon(mac(), meta)!)!.system!, false, 'absent when not read')
    const none: MacSystem = { ...SYSTEM, power: { cpuW: null, gpuW: null } }
    assert.equal('power' in decodeBeacon(encodeBeacon(localSample({ system: none }), meta)!)!.system!, false)
  })

  test('hostile values are bounded or dropped', () => {
    assert.equal(decodeBeacon(raw({ c: -3, g: 1e9 }))!.system!.power, undefined)
    assert.equal(decodeBeacon(raw('much'))!.system!.power, undefined)
    assert.deepEqual(decodeBeacon(raw({ c: 14.449, g: 'lots' }))!.system!.power, { cpuW: 14.4, gpuW: null })
  })
})

describe('the 1.5 key: temperatures', () => {
  const HOT: MacSystem = { ...SYSTEM, temp: { cpuC: 68, gpuC: 75, ageMs: 10_000 } }
  const raw = (tp: unknown) => `${BEACON_PREFIX}${JSON.stringify({ ...JSON.parse(encodeBeacon(mac(), meta)!.slice(BEACON_PREFIX.length)), tp })}`

  test('round-trip: both figures, a thermal zone, a GPU at rest, on its own', () => {
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: HOT }), meta)!)!.system, HOT)
    const zone: MacSystem = { ...SYSTEM, temp: { cpuC: 41, gpuC: null, cpuZone: true } }
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: zone }), meta)!)!.system, zone)
    const off: MacSystem = { ...SYSTEM, temp: { cpuC: 53, gpuC: null, gpuOff: true } }
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: off }), meta)!)!.system, off)
    const only: MacSystem = { net: null, disk: null, gpu: null, battery: null, temp: { cpuC: 50, gpuC: null } }
    assert.deepEqual(decodeBeacon(encodeBeacon(localSample({ system: only }), meta)!)!.system, only)
    assert.equal('temp' in decodeBeacon(encodeBeacon(mac(), meta)!)!.system!, false, 'absent when not read')
  })

  test('hostile values are bounded or dropped', () => {
    assert.equal(decodeBeacon(raw({ c: 300, g: -4 }))!.system!.temp, undefined)
    assert.equal(decodeBeacon(raw('hot'))!.system!.temp, undefined)
    assert.deepEqual(decodeBeacon(raw({ c: 61.6, z: 'yes', o: 1, g: 70 }))!.system!.temp, { cpuC: 62, gpuC: 70 }, 'a GPU with a figure is not off; only the literal 1')
    assert.deepEqual(decodeBeacon(raw({ g: 40, z: 1, a: 'old' }))!.system!.temp, { cpuC: null, gpuC: 40, ageMs: 3_600_000 }, 'no zone without a CPU figure')
  })

  test('a line too long sheds it with the other system keys, and older versions ignore it', () => {
    const room = encodeBeacon(localSample(), meta)!.length + 10
    assert.equal(decodeBeacon(encodeBeacon(localSample({ system: HOT }), meta, room)!)!.system, undefined)
    const line = encodeBeacon(localSample({ system: HOT }), meta)!
    for (const old of [v100, v110]) assert.equal(old.decodeBeacon(line)!.memTotal, localSample().memory.total)
  })
})
