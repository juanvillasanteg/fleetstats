// The beacon's 1.2 keys (src/beacon.ts): network, disk, GPU, battery and the process-line flag,
// round trip, hostile values, how a line too long sheds them, and 1.0.0 / 1.1.0 both ways.
import { assert, describe, test } from 'orca/testing'
import { BEACON_PREFIX, decodeBeacon, encodeBeacon, readBeaconLog, withWear } from '../src/beacon.ts'
import { toColumns } from '../src/history.ts'
import { systemPointOf } from '../src/merge.ts'
import type { BeaconRecord, MacSystem } from '../src/model.ts'
import * as v100 from './fixtures/beacon-1.0.0.ts'
import * as v110 from './fixtures/beacon-1.1.0.ts'
import { localSample, macMemory } from './helpers.ts'

const meta = { run: 'run-a', seq: 7, intervalMs: 5_000 }
const SYSTEM: MacSystem = {
  net: { iface: 'en0', rxBytesPerSec: 4_200_000, txBytesPerSec: 310_000 },
  disk: { totalBytes: 994_662_584_320, usedBytes: 412_000_000_000, spaceAgeMs: 35_000, readBytesPerSec: 2_100_000, writeBytesPerSec: 640_000, ioAgeMs: 5_000 },
  gpu: { percent: 12, ageMs: 10_000 },
  battery: { present: true, percent: 82, state: 'charging', source: 'ac', minutesRemaining: 38, ageMs: 20_000 }
}
const mac = () => localSample({ platform: 'darwin', macMemory: macMemory(), system: SYSTEM })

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
    const wire = (extra: Record<string, unknown>) => {
      const base = JSON.parse(encodeBeacon(localSample(), meta)!.slice(BEACON_PREFIX.length)) as Record<string, unknown>
      return decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...base, ...extra }))!
    }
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
    const big = localSample({ cores: 1_500, cpu: { total: 50, perCore: Array.from({ length: 1_500 }, () => 50) }, system: SYSTEM })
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
  const wire = (extra: Record<string, unknown>) => {
    const base = JSON.parse(encodeBeacon(localSample(), meta)!.slice(BEACON_PREFIX.length)) as Record<string, unknown>
    return decodeBeacon(BEACON_PREFIX + JSON.stringify({ ...base, ...extra }))!
  }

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

  test('how worn it is goes only in a beacon that is told to say it, in few letters', () => {
    const sample = localSample({ system: { ...inUse, battery: { ...inUse.battery!, wear } } })
    const [plain, told, gone] = [encodeBeacon(sample, meta)!, encodeBeacon(sample, { ...meta, wear })!, encodeBeacon(sample, { ...meta, wear: null })!]
    assert.ok(told.length - plain.length < 40, `${told.length - plain.length} characters more`)
    assert.deepEqual([plain, told, gone].map((line) => decodeBeacon(line)!.wear), [undefined, wear, null])
    assert.deepEqual(decodeBeacon(encodeBeacon(sample, { ...meta, wear: { capacity: { now: 4_100, new: 5_000, unit: 'mAh' } } }))!.wear, { capacity: { now: 4_100, new: 5_000, unit: 'mAh' } })
  })

  test('and is then that of every beacon of the same run, until another one says otherwise', () => {
    const line = (seq: number, told?: object, run = 'run-a', system = inUse) => ({ ts: seq, level: 'info', line: encodeBeacon(localSample({ system }), { ...meta, run, seq, ...told })! })
    const read = (lines: object[], before: BeaconRecord | null = null): BeaconRecord | null => {
      const { records, latest } = readBeaconLog(lines)
      return withWear(latest, records, before)
    }
    const first = read([line(1, { wear }), line(2), line(3)])
    assert.deepEqual([first!.seq, first!.system!.battery!.wear, first!.system!.battery!.percent], [3, wear, 47])
    const second = read([line(4), line(5)], first)
    assert.deepEqual([second!.seq, second!.system!.battery!.wear], [5, wear], 'from the last time the log was read')
    assert.deepEqual(read([line(6)], second)!.system!.battery!.wear, wear, 'and the time before that')
    const another = { cycles: [1] }
    assert.deepEqual(read([line(4), line(5, { wear: another }), line(6)], first)!.system!.battery!.wear, another)
    for (const [lines, why] of [[[line(4, { wear: null }), line(5)], 'it is not known any more'], [[line(1, {}, 'run-b')], 'another run'], [[line(4, {}, 'run-a', { ...inUse, battery: { ...inUse.battery!, present: false } })], 'it was taken out']] as const) {
      assert.equal(read([...lines], first)!.system!.battery!.wear, undefined, why)
    }
    assert.equal(read([], first), null)
  })

  test('hostile values are bounded or dropped', () => {
    for (const w of ['14', 1e9, null, Number.NaN]) assert.equal('watts' in wire({ bt: { b: 1, w } }).system!.battery!, false, String(w))
    assert.equal('watts' in wire({ bt: { b: 0, w: -14 } }).system!.battery!, false)
    for (const bh of [{ f: 1e9, n: 1e9 }, { f: 40, n: -1 }, { c: [0] }, { c: Array(500).fill('x') }, { f: 46.2 }]) assert.equal(wire({ bh }).wear, null, JSON.stringify(bh).slice(0, 40))
    for (const bh of ['x', 7, [], null]) assert.equal(wire({ bh }).wear, undefined, 'nothing is said')
    assert.equal(wire({ bh: { c: Array(500).fill(9) } }).wear!.cycles!.length, 8)
  })

  test('a line too long goes without it', () => {
    const tight = encodeBeacon(localSample({ hostname: 'h'.repeat(200), system: inUse, macMemory: macMemory() }), { ...meta, wear }, 700)!
    const back = decodeBeacon(tight)!
    assert.deepEqual([back.system, back.wear], [undefined, undefined])
  })
})

describe('compatibility', () => {
  test('1.0.0 and 1.1.0 read a beacon that says what the battery does, and one that says it is in use while plugged in', () => {
    const battery = { present: true, percent: 62, state: 'discharging', source: 'ac', minutesRemaining: 200, watts: -8 } as const
    const line = encodeBeacon(localSample({ system: { ...SYSTEM, battery } }), { ...meta, wear: { cycles: [193] } })!
    for (const old of [v100, v110]) assert.deepEqual([old.decodeBeacon(line)!.seq, old.decodeBeacon(line)!.cpu], [7, localSample().cpu!.total])
    // What an earlier version of this one reads: every key it knows means what it did.
    const { w, ...bt } = (JSON.parse(line.slice(BEACON_PREFIX.length)) as { bt: Record<string, unknown> }).bt
    assert.deepEqual([w, bt], [-8, { b: 1, p: 62, st: 'd', ps: 'a', m: 200 }])
  })


  test('1.0.0 and 1.1.0 read a 1.2 beacon as they always read beacons', () => {
    const line = encodeBeacon(mac(), { ...meta, processes: true })!
    const sample = mac()
    for (const old of [v100, v110]) {
      const back = old.decodeBeacon(line, 1_800_000_000_123)!
      assert.deepEqual([back.run, back.seq, back.cpu, back.memTotal, back.cores], ['run-a', 7, sample.cpu!.total, sample.memory.total, sample.cores])
      assert.equal(old.readBeacons([{ ts: 1, level: 'info', line }]).length, 1)
    }
    assert.deepEqual(v110.decodeBeacon(line)!.macMemory, decodeBeacon(line)!.macMemory, '1.1.0 still reads the Mac memory')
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
