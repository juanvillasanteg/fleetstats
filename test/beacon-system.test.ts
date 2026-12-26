// The beacon's 1.2 keys (src/beacon.ts): network, disk, GPU, battery and the process-line flag,
// round trip, hostile values, how a line too long sheds them, and 1.0.0 / 1.1.0 both ways.
import { assert, describe, test } from 'orca/testing'
import { BEACON_PREFIX, decodeBeacon, encodeBeacon, readBeaconLog, withTold } from '../src/beacon.ts'
import { toColumns } from '../src/history.ts'
import { MAX_VOLUMES, VOLUME_NAME_MAX } from '../src/mac-system.ts'
import { systemPointOf } from '../src/merge.ts'
import type { About, BatteryReading, BatteryWear, BeaconRecord, LocalSample, MacSystem } from '../src/model.ts'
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

test('a laptop with everything there is to tell, on the line that says it all, leaves nothing out', () => {
  const GIB = 2 ** 30
  const system: MacSystem = {
    net: { iface: 'vEthernet-Defaul', rxBytesPerSec: 123_456_789, txBytesPerSec: 123_456_789, ageMs: 5_000 },
    disk: { totalBytes: 2 ** 41, usedBytes: 2 ** 40, spaceAgeMs: 55_000, readBytesPerSec: 3_456_789_012, writeBytesPerSec: 3_456_789_012, ioAgeMs: 15_000, volumes: Array.from({ length: MAX_VOLUMES }, (_, i) => ({ name: `${i}${'long-name-'.repeat(8)}`.slice(0, VOLUME_NAME_MAX), totalBytes: 2 ** 41, usedBytes: 2 ** 40, ...(i === 0 && { main: true as const }) })) },
    gpu: { percent: 97, ageMs: 5_000, name: 'NVIDIA GeForce RTX 4090 Laptop GPU with a name as long as it can'.slice(0, 64), vram: { used: 16 * GIB - 1, total: 16 * GIB } },
    swap: { used: 32 * GIB - 1, total: 32 * GIB },
    battery: { present: true, percent: 100, state: 'discharging', source: 'battery', minutesRemaining: 5_999, watts: -123.4, wear: { capacity: { now: 123.4, new: 156.7, unit: 'Wh' }, cycles: [1_234, 1_234] }, ageMs: 55_000 },
    temp: { cpuC: 101, gpuC: 101, cpuZone: true, ageMs: 25_000 },
    power: { cpuW: 123.4, gpuW: 123.4, ageMs: 25_000 },
    winMemory: { available: 2 ** 36 - 1, committed: 2 ** 36 - 1, commitLimit: 2 ** 36 - 1, cached: 2 ** 36 - 1, pagedPool: 2 ** 32 - 1, nonPagedPool: 2 ** 32 - 1, ageMs: 5_000 }
  }
  const kinds = [0, 2].map((at) => ({ at: [at, at + 1], bytes: 32 * GIB, type: 'DDR5', speed: 5_600, top: 6_400, maker: 'Example maker 16', part: 'PART-NUMBER-OF-32-LETTERS-IN-ALL' }))
  const about: About = { system: 'Windows 11 Pro for Workstations 25H2', model: 'Example Laptop 16 inches Gen 12 with a name that is long', memory: { slots: 4, kinds } }
  const sample = localSample({ hostname: 'a-computer-with-a-long-name.example.internal', platform: 'win32', cores: 32, cpu: { total: 100, system: 12.3, perCore: Array.from({ length: 32 }, () => 100) }, coreGroups: [{ kind: 'performance', start: 0, count: 16 }, { kind: 'efficiency', start: 16, count: 16 }], system, about })
  const line = encodeBeacon(sample, { ...meta, version: '10.20.30', processes: true, told: null })!
  const back = decodeBeacon(line)!
  assert.deepEqual([back.system, back.about, back.perCore?.length], [system, about, 32])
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
