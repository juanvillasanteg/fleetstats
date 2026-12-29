// A Mac's network, disk, GPU and battery (src/mac-system.ts), with invented command output.
import { runInNewContext } from 'node:vm'
import { assert, describe, test } from 'orca/testing'
import type { ExecFile, ExecResult } from '../src/mac-memory.ts'
import { SYSTEM_MAX_AGE } from '../src/held.ts'
import {
  CardMemory,
  diskSpaceOf,
  isInterfaceName,
  MAC_BATTERY_KEYS,
  MAC_BATTERY_SCRIPT,
  MAC_GPU_SCRIPT,
  MAC_TEMP_SCRIPT,
  MacSystemReader,
  OSASCRIPT_PATH,
  parseDefaultRoute,
  parseMacTemps,
  parseDiskStats,
  parseGpus,
  parseGpuNames,
  parseNetstat,
  parseMacBattery,
  parseMacWatts,
  parsePmset,
  SMC_KEYS,
  smcKeyList,
  smcKeysFor,
  SYSTEM_CADENCE,
  TEMP_RETRY_MS,
  TEMP_TRIES,
  WATCHED_CADENCE_MS
} from '../src/mac-system.ts'
import { ABOUT_RETRY_MS } from '../src/about.ts'
import { FIXED_MS } from '../src/battery.ts'
import { accelerator, AMD, AMD_SAYS, AMD_SUM, INTEL_CPU, INTEL_SAYS, VRAM } from './fake-hosts.ts'
import type { Watched } from '../src/sampler.ts'
import { flush, inOsascript, onScreen } from './helpers.ts'

const NETSTAT_HEAD = 'Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll'
const netstat = (iface: string, rx: number, tx: number, address = '02:00:00:00:00:01'): string =>
  [
    NETSTAT_HEAD,
    `${iface}        1500  <Link#7>    ${address} 1000     0 ${rx}    900     0 ${tx}     0`,
    `${iface}        1500  192.0.2     192.0.2.10         1000     - ${rx}    900     - ${tx}     -`
  ].join('\n')

const disks = (entries: { id: string; read: number; write: number }[]): string =>
  entries
    .map(
      (e) =>
        `+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id ${e.id}, registered, matched, active, busy 0 (1 ms), retain 6>\n` +
        `      "Statistics" = {"Operations (Write)"=5,"Bytes (Read)"=${e.read},"Errors (Write)"=0,"Bytes (Write)"=${e.write},"Operations (Read)"=9}`
    )
    .join('\n')

const gpus = (...percents: (number | string)[]): string =>
  percents
    .map((p, i) => `+-o AGXAcceleratorExample  <class AGXAcceleratorExample, id 0x1000${i}, registered>\n      "PerformanceStatistics" = {"Tiler Utilization %"=3,"Device Utilization %"=${p},"Renderer Utilization %"=2}`)
    .join('\n')

/** The one that goes before the rest, as `ioreg` tells of it. */
const firstGpu = (text: string) => parseGpus(text)[0]

describe('parsers', () => {
  test('the default route names its interface, and only a plain one', () => {
    assert.equal(parseDefaultRoute('   route to: default\ndestination: default\n  interface: en0\n      flags: <UP,GATEWAY,DONE>'), 'en0')
    assert.equal(parseDefaultRoute('  interface: utun3\n'), 'utun3')
    assert.equal(parseDefaultRoute('route: writing to routing socket: not in table'), null)
    assert.equal(parseDefaultRoute('  interface: -rf\n'), null)
    assert.equal(parseDefaultRoute('  interface: en0;ls\n'), null)
    assert.equal(parseDefaultRoute(42), null)
    assert.equal(isInterfaceName('bridge100'), true)
    assert.equal(isInterfaceName('a'.repeat(17)), false)
  })

  test('netstat: the Link row, columns counted from the right', () => {
    assert.deepEqual(parseNetstat(netstat('en0', 802_678_695_260, 40_040_855_250), 'en0'), { rx: 802_678_695_260, tx: 40_040_855_250 })
    // A tunnel has no hardware address: one field fewer in the middle.
    const tunnel = [NETSTAT_HEAD, 'utun3      1380  <Link#20>                       500     0     123456      400     0      65432     0'].join('\n')
    assert.deepEqual(parseNetstat(tunnel, 'utun3'), { rx: 123456, tx: 65432 })
    // An interface that is down is still read.
    assert.deepEqual(parseNetstat(netstat('en1*', 5, 6), 'en1'), { rx: 5, tx: 6 })
    assert.equal(parseNetstat(netstat('en0', 5, 6), 'en9'), null, 'another interface')
    assert.equal(parseNetstat('Name Mtu\nen0 1500 <Link#7> 1 2', 'en0'), null, 'no byte columns')
    assert.equal(parseNetstat(netstat('en0', 5, 6).replace(' 5 ', ' 5x '), 'en0'), null, 'not digits')
    assert.equal(parseNetstat(netstat('en0', 9e20, 6), 'en0'), null, 'past a safe integer')
    assert.equal(parseNetstat('x'.repeat(70_000), 'en0'), null)
  })

  test('ioreg block storage: bytes per driver, by registry id', () => {
    const map = parseDiskStats(disks([{ id: '0x100000ba2', read: 2_000, write: 1_000 }, { id: '0x100062f8a', read: 0, write: 0 }]))
    assert.deepEqual([...map!.entries()], [['0x100000ba2', { read: 2_000, write: 1_000 }], ['0x100062f8a', { read: 0, write: 0 }]])
    const broken = '+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x1, registered>\n      "Statistics" = {"Bytes (Read)"=abc}'
    assert.equal(parseDiskStats(broken)!.size, 0)
    assert.equal(parseDiskStats('      "Statistics" = {"Bytes (Read)"=1,"Bytes (Write)"=2}')!.size, 0, 'statistics without an object line')
    assert.equal(parseDiskStats(null), null)
  })

  test('ioreg GPU: 0 to 100 only, and none from one that does not say', () => {
    const shown = { id: '0x10000', builtIn: false }
    assert.deepEqual(firstGpu(gpus(12)), { ...shown, percent: 12 })
    assert.deepEqual(firstGpu(gpus(4, 37)), { ...shown, percent: 4 }, 'the first of two alike')
    assert.deepEqual(firstGpu(gpus(250)), { ...shown, percent: null })
    assert.deepEqual(firstGpu('+-o IntelAccelerator <class IntelAccelerator, id 0x2>\n      "PerformanceStatistics" = {"GPU Core Utilization"=5}'), { id: '0x2', percent: null, builtIn: true })
    const both = (intel: string) => parseGpus(`+-o ${intel}  <class ${intel}, id 0x2>\n+-o AMDRadeonAccelerator  <class AMDRadeonAccelerator, id 0x3>`)
    // That of 2011's processors has no maker in its name.
    for (const intel of ['IntelAccelerator', 'Gen6Accelerator']) assert.deepEqual(both(intel), [{ id: '0x3', percent: null, builtIn: false }, { id: '0x2', percent: null, builtIn: true }], intel)
    assert.deepEqual(parseGpus(''), [])
  })

  test('ioreg GPU: one of AMD that comes several times is one, with all the figures of the first', () => {
    const again = accelerator(AMD, '0x100000a01', { ...AMD_SAYS, 'Device Utilization %': 1, 'Temperature(C)': 52, 'Total Power(W)': 33, 'inUseVidMemoryBytes': 1 })
    const intel = accelerator('IntelAccelerator', '0x100000a02', INTEL_SAYS, '      "VRAM,totalMB" = 1536\n')
    const says = { id: '0x100000a01', percent: 7, builtIn: false, memory: { used: VRAM.used, sum: AMD_SUM }, tempC: 51, watts: 18 }
    for (const times of [1, 2, 4]) assert.deepEqual(firstGpu(accelerator(AMD, '0x100000a01', AMD_SAYS) + again.repeat(times - 1) + intel), says, `${times}`)
    assert.deepEqual(firstGpu(intel + accelerator(AMD, '0x100000a01', AMD_SAYS) + again), says, 'in whichever order they come')
    // One that said nothing the first time is not completed with what it says later.
    assert.deepEqual(firstGpu(accelerator(AMD, '0x100000a01', {}) + again), { id: '0x100000a01', percent: null, builtIn: false })
    // Two that are alike are two.
    assert.deepEqual(firstGpu(accelerator(AMD, '0x100000a01', { 'Device Utilization %': 5 }) + again.replaceAll('a01', 'a03')), { id: '0x100000a01', percent: 5, builtIn: false })
    assert.deepEqual(firstGpu(intel), { id: '0x100000a02', percent: 3, builtIn: true }, "the processor's own has none of the others' figures, and borrows its memory")
    // Of another maker, what is written the same may be something else.
    assert.deepEqual(firstGpu(accelerator('nvAccelerator', '0x100000a04', AMD_SAYS)), { id: '0x100000a04', percent: 7, builtIn: false })
  })

  test('ioreg GPU: no more than sixteen are taken, and nothing of any other is given to them', () => {
    const many = Array.from({ length: 40 }, (_, i) => accelerator(AMD, `0x${(256 + i).toString(16)}`, i < 16 ? {} : AMD_SAYS)).join('')
    const found = parseGpus(many)
    assert.deepEqual([found.length, found.at(-1)], [16, { id: '0x10f', percent: null, builtIn: false }])
  })

  test('ioreg GPU: what one of AMD does not say is left out', () => {
    const read = (over: Record<string, number>, without: string[] = []) => {
      const { id: _id, percent, builtIn: _builtIn, ...rest } = firstGpu(accelerator(AMD, '0x1', Object.fromEntries(Object.entries({ ...AMD_SAYS, ...over }).filter(([key]) => !without.includes(key)))))!
      return [percent, rest]
    }
    const [memory, rest] = [{ memory: { used: VRAM.used, sum: AMD_SUM } }, { tempC: 51, watts: 18 }]
    assert.deepEqual(read({}, ['Device Utilization %']), [9, { ...memory, ...rest }], 'what it says instead')
    for (const key of ['inUseVidMemoryBytes', 'vramFreeBytes', 'orphanedReusableVidMemoryBytes']) assert.deepEqual(read({}, [key]), [7, rest], key)
    assert.deepEqual(read({ inUseVidMemoryBytes: 0, vramFreeBytes: 0, orphanedReusableVidMemoryBytes: 0 }), [7, rest])
    assert.deepEqual(read({ inUseVidMemoryBytes: 0 }), [7, { memory: { used: 0, sum: AMD_SUM - VRAM.used }, ...rest }])
    assert.deepEqual(read({ 'Temperature(C)': 0, 'Total Power(W)': 0 }), [7, memory], 'a zero is what it says when it does not know')
    assert.deepEqual(read({ 'Temperature(C)': 255, 'Total Power(W)': 65_535 }), [7, memory])
  })

  test('ioreg GPU: one that macOS has turned off is asleep, and its other figures are of before', () => {
    const agc = (off: string) => `      "AGCInfo" = {"fLastSubmissionPID"=0,"poweredOffByAGC"=${off},"fBusyCount"=0}\n`
    const intel = accelerator('IntelAccelerator', '0x2', INTEL_SAYS)
    for (const yes of ['Yes', '1']) assert.deepEqual(firstGpu(accelerator(AMD, '0x1', AMD_SAYS, agc(yes)) + intel), { id: '0x1', percent: 0, builtIn: false, asleep: true, watts: null }, yes)
    for (const no of ['No', '0']) assert.equal(firstGpu(accelerator(AMD, '0x1', AMD_SAYS, agc(no)) + intel)?.percent, 7, no)
    assert.equal(firstGpu(accelerator('IntelAccelerator', '0x2', INTEL_SAYS, agc('Yes')) + accelerator(AMD, '0x1', AMD_SAYS))?.asleep, undefined, 'of another')
    // With no other to go on with it cannot be off: neither on a Mac with an Apple chip.
    assert.deepEqual(firstGpu(accelerator('AGXAcceleratorG14G', '0x3', { 'Device Utilization %': 12 }, agc('Yes'))), { id: '0x3', percent: 12, builtIn: false })
  })

  test('the names of the GPUs, each by its id', () => {
    assert.deepEqual(parseGpuNames(JSON.stringify({ '0xa01': 'AMD Radeon Pro Example\u0000\u0000', '0xa02': 'Intel Example Graphics' })), new Map([['0xa01', 'AMD Radeon Pro Example'], ['0xa02', 'Intel Example Graphics']]))
    assert.deepEqual(parseGpuNames(JSON.stringify({ '0x1': '\u0000', '0x2': 7, '0x3': 'GPU 42 '.repeat(20), 'no id': 'Some GPU' })), new Map([['0x3', 'GPU 42 '.repeat(20).slice(0, 64)]]))
    assert.deepEqual(parseGpuNames('{}'), new Map(), 'there is none to name')
    for (const none of [null, '', 'execution error', '[]']) assert.equal(parseGpuNames(none), null, 'it has not answered')
  })

  test('pmset: each state, and a Mac without a battery', () => {
    const line = (rest: string) => `Now drawing from 'AC Power'\n -InternalBattery-0 (id=1234567)\t${rest} present: true`
    assert.deepEqual(parsePmset(line('81%; charging; 1:05 remaining')), { present: true, percent: 81, state: 'charging', source: 'ac', minutesRemaining: 65 })
    assert.deepEqual(parsePmset(line('100%; charged; 0:00 remaining')), { present: true, percent: 100, state: 'charged', source: 'ac', minutesRemaining: null })
    assert.deepEqual(parsePmset(line('80%; AC attached; not charging')), { present: true, percent: 80, state: 'not-charging', source: 'ac', minutesRemaining: null })
    assert.deepEqual(parsePmset(line('99%; finishing charge; 0:04 remaining')), { present: true, percent: 99, state: 'charging', source: 'ac', minutesRemaining: 4 })
    const onBattery = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1234567)\t55%; discharging; (no estimate) present: true"
    assert.deepEqual(parsePmset(onBattery), { present: true, percent: 55, state: 'discharging', source: 'battery', minutesRemaining: null })
    const draining = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t9%; discharging; 0:21 remaining present: true"
    assert.equal(parsePmset(draining)?.minutesRemaining, 21)
    assert.deepEqual(parsePmset("Now drawing from 'AC Power'\n"), { present: false, percent: null, state: null, source: 'ac', minutesRemaining: null })
    assert.equal(parsePmset("Now drawing from 'UPS Power'\n -InternalBattery-0 (id=1)\t50%; charging; 0:10 remaining present: false")?.present, false)
    assert.equal(parsePmset("Now drawing from 'UPS Power'\n")?.source, 'ups')
    assert.equal(parsePmset(line('81%; levitating; 1:05 remaining'))?.state, null, 'an unknown state')
    assert.equal(parsePmset(line('81%; charging; 1:75 remaining'))?.minutesRemaining, null, 'minutes out of shape')
    assert.equal(parsePmset(line('181%; charging; 1:00 remaining'))?.percent, null)
    assert.equal(parsePmset(line('constructor%; toString; x'))?.present, true, 'a line out of shape keeps only that there is a battery')
    assert.equal(parsePmset('no power line here'), null)
  })

  test('the battery in the I/O registry: the watts, what it holds and how many times it has been charged', () => {
    const said = { Amperage: -1_250, Voltage: 11_200, AppleRawMaxCapacity: 4_100, MaxCapacity: 100, DesignCapacity: 5_000, CycleCount: 193 }
    const read = (over: object = {}) => parseMacBattery(JSON.stringify({ ...said, ...over }))!
    const wear = { capacity: { now: 4_100, new: 5_000, unit: 'mAh' }, cycles: [193] }
    assert.deepEqual(read(), { watts: -14, wear })
    assert.equal(read({ Amperage: 2 ** 32 - 1_250 }).watts, -14, 'as if it had no sign')
    assert.equal(read({ Amperage: 3_750 }).watts, 42)
    assert.equal(read({ Voltage: undefined }).watts, null)
    assert.deepEqual(read({ AppleRawMaxCapacity: undefined }).wear, { cycles: [193] }, '100 is a percentage')
    assert.deepEqual(read({ AppleRawMaxCapacity: undefined, MaxCapacity: 4_100 }).wear, wear, 'and this is not')
    assert.deepEqual(read({ CycleCount: 0, DesignCapacity: 'big' }), { watts: -14 })
    for (const text of ['{}', `{"Amperage":${'9'.repeat(2_000)}}`]) assert.deepEqual(parseMacBattery(text), { watts: null }, text.slice(0, 20))
    for (const text of [null, '', '[]', 'battery', '7', 'null']) assert.equal(parseMacBattery(text), null, 'it has not answered')
  })

  test('disk space: the container size, and used = size − available', () => {
    assert.deepEqual(diskSpaceOf({ bsize: 4096, blocks: 1_000, bavail: 400 }), { total: 4_096_000, used: 2_457_600 })
    assert.equal(diskSpaceOf({ bsize: 4096, blocks: 1_000, bavail: 2_000 }), null)
    assert.equal(diskSpaceOf({ bsize: 0, blocks: 1_000, bavail: 1 }), null)
    assert.equal(diskSpaceOf({ bsize: 4096, blocks: -1, bavail: 0 }), null)
    assert.equal(diskSpaceOf({ bsize: 2 ** 30, blocks: 2 ** 40, bavail: 0 }), null, 'past a safe integer')
    assert.equal(diskSpaceOf(null), null)
  })
})

/** A scripted Mac: what each command prints now, and a clock that only moves when told. */
function fakeMac() {
  const state = { t: 0, iface: 'en0', rx: 1_000_000, tx: 50_000, disks: [{ id: '0xa', read: 10_000_000, write: 5_000_000 }], gpu: 20 as number | null, battery: "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t70%; charging; 0:40 remaining present: true", registry: '{"Amperage":3000,"Voltage":12000}', fail: new Set<string>() }
  const calls: string[] = []
  const exec: ExecFile = async (file, args) => {
    calls.push(file.split('/').pop()!)
    const ok = (stdout: string): ExecResult => ({ error: null, stdout })
    const name = file.split('/').pop()!
    if (state.fail.has(name)) return { error: Object.assign(new Error('failed'), { code: 1 }), stdout: '' }
    if (name === 'route') return ok(`  interface: ${state.iface}\n`)
    if (name === 'netstat') return ok(args.includes(state.iface) ? netstat(state.iface, state.rx, state.tx) : NETSTAT_HEAD)
    if (name === 'ioreg' && args.includes('IOBlockStorageDriver')) return ok(disks(state.disks))
    if (name === 'ioreg') return ok(state.gpu === null ? '' : gpus(state.gpu))
    if (name === 'pmset') return ok(state.battery)
    if (name === 'osascript') return ok(state.registry)
    return ok('')
  }
  const statfs = () => ({ bsize: 4096, blocks: 250_000_000, bavail: 100_000_000 })
  const reader = new MacSystemReader({ exec, mono: () => state.t, statfs, platform: 'darwin', cpuModel: '' })
  return { state, calls, exec, reader }
}

describe("the memory of a card of AMD, of which only what is in use, free and waiting is told", () => {
  const [GB, MB, KB] = [2 ** 30, 2 ** 20, 2 ** 10]
  /** The GB that are told after each of these sums, with one in use. */
  const told = (...sums: number[]) => {
    const card = new CardMemory()
    return sums.map((sum) => card.told({ used: GB, sum })).map((memory) => memory && memory.total / GB)
  }

  test('is of a whole number of GB, a little of which is missing, and not always the same', () => {
    assert.deepEqual(new CardMemory().told({ used: 3 * GB + 5, sum: 8 * GB - 16 * MB }), { used: 3 * GB + 5, total: 8 * GB }, 'in use is what it says')
    assert.deepEqual(told(8 * GB - 12 * MB, 8 * GB - 13 * MB - 20 * KB, 8 * GB - 12 * MB - 4 * KB), [8, 8, 8])
    assert.deepEqual([told(8 * GB - 13 * MB - 20 * KB), told(2 * GB - 30 * MB), told(16 * GB)], [[8], [2], [16]])
  })

  test('is not told when it does not add up, as on an iMac whose three figures come to more than its card has', () => {
    // 4 GB, and what does not fit in them is in use too.
    assert.deepEqual(told(5.6 * GB), [null])
    assert.deepEqual(told(5.6 * GB, 5.7 * GB, 6 * GB - 20 * MB, 5.9 * GB, 7 * GB - 20 * MB), [null, null, null, null, null], 'nor once that they come near another size: they have been less than that')
    assert.deepEqual([told(4 * GB - 40 * MB), told(4 * GB - 100 * MB)], [[null], [null]], 'nor with more missing than has been seen')
  })

  test('once it is known it stays, unless what it says is far from it', () => {
    assert.deepEqual(told(8 * GB - 16 * MB, 8 * GB - 90 * MB, 8 * GB + 90 * MB), [8, 8, 8])
    assert.deepEqual(told(4 * GB - 16 * MB, 6 * GB - 20 * MB, 4 * GB + 90 * MB), [4, null, 4])
    const card = new CardMemory()
    card.told({ used: GB, sum: 8 * GB - 16 * MB })
    assert.deepEqual(card.told({ used: 8 * GB + MB, sum: 8 * GB + 2 * MB }), { used: 8 * GB, total: 8 * GB }, 'no more than all of it')
    assert.equal(card.told({ used: 6 * GB, sum: 9.6 * GB }), null, 'then not all of that is in there')
    assert.deepEqual(card.told({ used: GB, sum: 8 * GB - 17 * MB }), { used: GB, total: 8 * GB })
    assert.deepEqual(told(8 * GB - 16 * MB, 3.9 * GB, 4 * GB - 16 * MB, 8 * GB - 16 * MB), [8, null, 4, null], 'it was of 4 all along')
  })
})

describe('MacSystemReader', () => {
  test('rates from counters between readings; the first reading has none', async () => {
    const mac = fakeMac()
    await mac.reader.refresh()
    const first = mac.reader.snapshot()!
    assert.deepEqual(first.net, { iface: 'en0', rxBytesPerSec: null, txBytesPerSec: null })
    assert.equal(first.disk?.readBytesPerSec, null)
    assert.equal(first.disk?.totalBytes, 1_024_000_000_000)
    assert.equal(first.disk?.usedBytes, 614_400_000_000)
    assert.equal(first.gpu?.percent, 20)
    assert.equal(first.battery?.percent, 70)
    mac.state.t = 5_000
    mac.state.rx += 2_500_000
    mac.state.tx += 500_000
    await mac.reader.refresh()
    const second = mac.reader.snapshot()!
    assert.deepEqual([second.net?.rxBytesPerSec, second.net?.txBytesPerSec], [500_000, 100_000])
    // The slow parts were not read again: they are carried, with their age.
    assert.equal(second.gpu?.ageMs, 5_000)
    assert.equal(second.battery?.ageMs, 5_000)
    assert.equal(second.disk?.spaceAgeMs, 5_000)
    assert.equal(mac.calls.filter((c) => c === 'ioreg').length, 2, 'ioreg once per class so far')
    mac.state.t = SYSTEM_CADENCE.diskIoMs
    const seconds = SYSTEM_CADENCE.diskIoMs / 1000
    mac.state.disks = [{ id: '0xa', read: 10_000_000 + seconds * 1_000_000, write: 5_000_000 + seconds * 100_000 }]
    await mac.reader.refresh()
    const third = mac.reader.snapshot()!
    assert.deepEqual([third.disk?.readBytesPerSec, third.disk?.writeBytesPerSec], [1_000_000, 100_000])
    assert.equal(third.disk?.ioAgeMs, undefined, 'just read')
  })

  test('a disk that appears, goes or resets costs only its own share', async () => {
    const mac = fakeMac()
    mac.state.disks = [{ id: '0xa', read: 1_000, write: 1_000 }, { id: '0xb', read: 9_000_000, write: 9_000_000 }]
    await mac.reader.refresh()
    mac.state.t = SYSTEM_CADENCE.diskIoMs
    mac.state.disks = [{ id: '0xa', read: 1_000 + (SYSTEM_CADENCE.diskIoMs / 1000) * 2_000, write: 1_000 }, { id: '0xc', read: 5, write: 5 }]
    await mac.reader.refresh()
    assert.deepEqual([mac.reader.snapshot()!.disk?.readBytesPerSec, mac.reader.snapshot()!.disk?.writeBytesPerSec], [2_000, 0])
  })

  test('counters that go back, or a new default interface, start the rates again', async () => {
    const mac = fakeMac()
    await mac.reader.refresh()
    mac.state.t = 5_000
    mac.state.rx = 10
    await mac.reader.refresh()
    assert.equal(mac.reader.snapshot()!.net?.rxBytesPerSec, null, 'the counter went back')
    mac.state.t = 10_000
    mac.state.rx = 1_010
    await mac.reader.refresh()
    assert.equal(mac.reader.snapshot()!.net?.rxBytesPerSec, 200)
    // The default route moves to another interface; netstat for the old one finds nothing.
    mac.state.iface = 'en7'
    mac.state.t = 15_000
    await mac.reader.refresh()
    mac.state.t = 20_000
    await mac.reader.refresh()
    const net = mac.reader.snapshot()!.net
    assert.equal(net?.iface, 'en7')
    assert.equal(net?.rxBytesPerSec, null)
  })

  test('a failed read carries the last value until it is too old', async () => {
    const mac = fakeMac()
    await mac.reader.refresh()
    mac.state.fail.add('pmset')
    mac.state.fail.add('ioreg')
    mac.state.t = SYSTEM_CADENCE.batteryMs
    await mac.reader.refresh()
    assert.equal(mac.reader.snapshot()!.battery?.ageMs, SYSTEM_CADENCE.batteryMs)
    mac.state.t = SYSTEM_MAX_AGE.batteryMs + 1
    assert.equal(mac.reader.snapshot()!.battery, null)
    assert.equal(mac.reader.snapshot()!.gpu, null)
  })

  test('a battery has its watts, and one that is plugged in may be in use; a Mac without one is not asked for them', async () => {
    const mac = fakeMac()
    const read = async (battery: string, registry: string): Promise<unknown[]> => {
      Object.assign(mac.state, { battery, registry })
      await mac.reader.refresh()
      mac.state.t += SYSTEM_CADENCE.batteryMs
      const { present, state, source, watts } = mac.reader.snapshot()!.battery!
      return [present, state, source, watts, mac.calls.filter((name) => name === 'osascript').length]
    }
    const plugged = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t70%; "
    assert.deepEqual(await read(`${plugged}charging; 0:40 remaining present: true`, '{"Amperage":3000,"Voltage":12000}'), [true, 'charging', 'ac', 36, 1])
    assert.deepEqual(await read(`${plugged}AC attached; not charging present: true`, '{"Amperage":-500,"Voltage":12000}'), [true, 'discharging', 'ac', -6, 2])
    assert.deepEqual(await read(`${plugged}charging; 0:40 remaining present: true`, 'execution error'), [true, 'charging', 'ac', undefined, 3], 'the rest is still told')
    assert.deepEqual(await read("Now drawing from 'AC Power'\n", '{"Amperage":3000,"Voltage":12000}'), [false, null, 'ac', undefined, 3])
  })

  test('watts that never change are not measured, on a Mac either', async () => {
    const mac = fakeMac()
    const watts: unknown[] = []
    for (let i = 0; i <= FIXED_MS / SYSTEM_CADENCE.batteryMs; i += 1) {
      await mac.reader.refresh()
      watts.push(mac.reader.snapshot()!.battery?.watts)
      mac.state.t += SYSTEM_CADENCE.batteryMs
    }
    assert.deepEqual([watts[0], watts.at(-2), watts.at(-1)], [36, 36, undefined])
    assert.equal(mac.reader.snapshot()!.battery?.minutesRemaining, 40, 'macOS says the time by itself')
  })

  test('how worn it is stays while the script does not answer, and goes when it says that it does not know', async () => {
    const mac = fakeMac()
    const wearAt = async (registry: string): Promise<unknown> => {
      mac.state.registry = registry
      await mac.reader.refresh()
      mac.state.t += SYSTEM_CADENCE.batteryMs
      return mac.reader.snapshot()!.battery!.wear
    }
    const worn = { cycles: [87] }
    assert.deepEqual([await wearAt('{"CycleCount":87}'), await wearAt('execution error'), await wearAt(''), await wearAt('{}'), await wearAt('')], [worn, worn, worn, undefined, undefined])
  })

  test('while memory is critical only the level of the battery is read, and how worn it is stays', async () => {
    const mac = fakeMac()
    mac.state.registry = '{"Amperage":3000,"Voltage":12000,"AppleRawMaxCapacity":5906,"DesignCapacity":6249,"CycleCount":87}'
    let heavy = true
    const reader = new MacSystemReader({ exec: mac.exec, mono: () => mac.state.t, statfs: () => null, platform: 'darwin', cpuModel: '', heavyAllowed: () => heavy })
    await reader.refresh()
    const { watts, ...rest } = reader.snapshot()!.battery!
    assert.deepEqual([watts, rest.wear], [36, { capacity: { now: 5_906, new: 6_249, unit: 'mAh' }, cycles: [87] }])
    heavy = false
    mac.state.t = SYSTEM_CADENCE.batteryMs
    await reader.refresh()
    assert.deepEqual(reader.snapshot()!.battery, rest)
    assert.deepEqual(['pmset', 'osascript'].map((name) => mac.calls.filter((call) => call === name).length), [2, 1])
  })

  test('the I/O Kit reads wait while memory is critical', async () => {
    const mac = fakeMac()
    let heavy = false
    const reader = new MacSystemReader({ exec: async (f, a) => { mac.calls.push(f); return { error: null, stdout: f.endsWith('route') ? '  interface: en0\n' : '' } }, mono: () => 0, statfs: () => null, platform: 'darwin', heavyAllowed: () => heavy })
    await reader.refresh()
    assert.equal(mac.calls.filter((c) => c.endsWith('ioreg')).length, 0)
    heavy = true
    await reader.refresh()
    assert.equal(mac.calls.filter((c) => c.endsWith('ioreg')).length, 2)
    assert.equal(reader.snapshot()!.disk, null, 'no space either: statfs read nothing')
  })

  test('a refresh still running is joined; anything but a Mac reads nothing', async () => {
    const mac = fakeMac()
    const a = mac.reader.refresh()
    const b = mac.reader.refresh()
    assert.equal(a, b)
    await a
    const linux = new MacSystemReader({ exec: async () => { throw new Error('must not run') }, platform: 'linux' })
    await linux.refresh()
    assert.equal(linux.snapshot(), null)
  })

  test('a command that throws, or no default route, gives nothing rather than a guess', async () => {
    const reader = new MacSystemReader({ exec: async () => { throw new Error('spawn EAGAIN') }, mono: () => 0, statfs: () => null, platform: 'darwin' })
    await reader.refresh()
    assert.deepEqual(reader.snapshot(), { net: null, disk: null, gpu: null, battery: null })
  })
})

describe('the script for the battery', () => {
  /** It runs here for real, as `osascript` runs it, but with an I/O registry that is invented. */
  function registry(properties: Record<string, unknown> | null) {
    const asked: string[] = []
    const left = new Set<number>()
    const { ObjC, $ } = {
      ObjC: { import: () => undefined, bindFunction: () => undefined, unwrap: (value: unknown) => (value as { is: unknown } | null)?.is },
      $: Object.assign((text: string) => ({ is: text }), {
        IOServiceMatching: (name: string) => ({ is: name }),
        IOServiceGetMatchingService: (_port: number, { is }: { is: string }) => (is === 'AppleSmartBattery' && properties ? (left.add(7), 7) : 0),
        IORegistryEntryCreateCFProperty: (service: number, key: { is: string }) => {
          assert.ok(left.has(service))
          asked.push(key.is)
          return Object.hasOwn(properties!, key.is) ? { is: properties![key.is] } : null
        },
        IOObjectRelease: (service: number) => void left.delete(service)
      })
    }
    const run = (script: string, name: string): string => runInNewContext(`${script}\n${name}()`, { ObjC, $ }) as string
    return { asked, left, run }
  }
  const all = { Amperage: -1_250, Voltage: 11_200, AppleRawMaxCapacity: 4_100, MaxCapacity: 100, DesignCapacity: 5_000, CycleCount: 193, Serial: 'EXAMPLE', BatterySerialNumber: 'EXAMPLE', IsCharging: false }

  test('asks for each figure by its name, and for nothing that is beside them', () => {
    const { asked, left, run } = registry(all)
    const said = run(MAC_BATTERY_SCRIPT, 'run')
    assert.deepEqual(parseMacBattery(said), { watts: -14, wear: { capacity: { now: 4_100, new: 5_000, unit: 'mAh' }, cycles: [193] } })
    assert.deepEqual([asked, left.size], [[...MAC_BATTERY_KEYS], 0])
    assert.equal(MAC_BATTERY_KEYS.some((key) => /serial/i.test(key)), false)
    assert.equal(/CreateCFProperties|serial/i.test(MAC_BATTERY_SCRIPT), false, 'nor for all of them at once')
  })

  test('leaves out what is not there or is no figure, and says nothing of a Mac without a battery', () => {
    assert.equal(registry({ Voltage: 11_200, CycleCount: 'many' }).run(MAC_BATTERY_SCRIPT, 'run'), '{"Voltage":11200}')
    assert.equal(registry(null).run(MAC_BATTERY_SCRIPT, 'run'), '{}')
  })
})

describe('the script for the names of the GPUs', () => {
  type Entry = { id: bigint; is: string; up?: number; model?: Buffer | string }
  /** The registry as it is: what drives each GPU, and over it, however far, the card that has its name. */
  function registry(entries: Record<number, Entry>) {
    const asked: string[] = []
    const held: number[] = []
    const take = (n: number): number => (n && held.push(n), n)
    const waiting = Object.keys(entries).map(Number).filter((n) => entries[n]!.is === 'IOAccelerator')
    const run = inOsascript({
      IOServiceGetMatchingServices: (_port: number, name: string, to: Buffer) => (assert.equal(name, 'IOAccelerator'), to.writeUInt32LE(take(900)), 0),
      IOIteratorNext: (from: number) => (assert.equal(from, 900), take(waiting.shift() ?? 0)),
      IOObjectConformsTo: (n: number, name: string) => Number(entries[n]!.is === name),
      IORegistryEntryGetRegistryEntryID: (n: number, to: Buffer) => (to.writeBigUInt64LE(entries[n]!.id), 0),
      IORegistryEntryGetParentEntry: (n: number, _plane: string, to: Buffer) => (entries[n]!.up ? (to.writeUInt32LE(take(entries[n]!.up!)), 0) : 1),
      IORegistryEntryCreateCFProperty: (n: number, key: string) => (assert.ok(held.includes(n)), asked.push(`${entries[n]!.is} ${key}`), entries[n]!.model ?? null),
      IOObjectRelease: (n: number) => void held.splice(held.indexOf(n), held.includes(n) ? 1 : assert.fail(`${n} was not held`))
    })
    return { asked, held, run: () => run(MAC_GPU_SCRIPT) }
  }
  const mac = { id: 1n, is: 'IOPlatformExpertDevice', model: Buffer.from('MacBookPro99,1\0') }

  test('gives each the name of the card it is on, and asks for nothing else', () => {
    const { asked, held, run } = registry({
      1: mac,
      2: { id: 2n, is: 'IOPCIDevice', up: 1, model: Buffer.from('AMD Radeon Pro Example\0') }, 3: { id: 3n, is: 'IOService', up: 2 }, 4: { id: 0x100000a01n, is: 'IOAccelerator', up: 3 },
      5: { id: 5n, is: 'IOPCIDevice', up: 1, model: 'Intel Example Graphics' }, 6: { id: 0x1100000a02n, is: 'IOAccelerator', up: 5 }
    })
    assert.deepEqual(parseGpuNames(run()), new Map([['0x100000a01', 'AMD Radeon Pro Example'], ['0x1100000a02', 'Intel Example Graphics']]))
    assert.deepEqual([asked, held], [['IOPCIDevice model', 'IOPCIDevice model'], []])
  })

  test('leaves out one whose card does not say it, and one that is on none: what is over them all is the Mac', () => {
    const { asked, held, run } = registry({ 1: mac, 2: { id: 2n, is: 'IOPCIDevice', up: 1 }, 3: { id: 3n, is: 'IOAccelerator', up: 2 }, 4: { id: 4n, is: 'IOAccelerator', up: 1 } })
    assert.deepEqual([run(), asked, held], ['{}', ['IOPCIDevice model'], []])
    assert.equal(registry({}).run(), '{}')
  })
})

describe('the script for the SMC', () => {
  /** An SMC with these keys: the type of each, and its bytes. */
  const smc = (keys: Record<string, readonly [type: string, ...bytes: number[]]>) => inOsascript({
    IOServiceGetMatchingService: () => 3, IOServiceClose: () => 0, IOObjectRelease: () => 0, mach_task_self: () => 1,
    IOServiceOpen: (_service: number, _task: number, _type: number, to: Buffer) => (to.writeUInt32LE(5), 0),
    IOConnectCallStructMethod: (_connection: number, _method: number, asked: Buffer, _size: number, to: Buffer) => {
      const [type, ...bytes] = keys[Buffer.from(asked.subarray(0, 4)).reverse().toString()] ?? []
      if (type === undefined) to[40] = 132
      else if (asked[42] === 9) (to.writeUInt32LE(bytes.length, 28), Buffer.from(type).reverse().copy(to, 32))
      else Buffer.from(bytes).copy(to, 48)
      return 0
    }
  })
  const float = (value: number): number[] => [...Buffer.from(Float32Array.of(value).buffer)]

  test('reads each figure as its type says, and none whose type it does not know', () => {
    const keys = {
      TC1C: ['sp78', 0x32, 0x40], TC2C: ['sp78', 0xff, 0x00], PCPT: ['sp87', 0x0c, 0x40], PAAA: ['sp96', 0x0c, 0x40], PBBB: ['sp5a', 0x0c, 0x40], PCCC: ['spf0', 0x00, 0x18],
      PDDD: ['fpe2', 0xff, 0xfd], PEEE: ['fp88', 0x18, 0x80], PFFF: ['flt ', ...float(24.5)],
      PGGG: ['ui16', 0x00, 0x18], PHHH: ['sp88', 0x18, 0x00], PIII: ['sp87', 0x0c], PJJJ: ['flt ', ...float(Number.NaN)], PKKK: ['si16', 0x00, 0x18]
    } as const
    const said = smc(keys)(MAC_TEMP_SCRIPT, [JSON.stringify([...Object.keys(keys), 'NONE'])])
    assert.deepEqual(JSON.parse(said), { TC1C: 50.3, TC2C: -1, PCPT: 24.5, PAAA: 49, PBBB: 3.1, PCCC: 24, PDDD: 16_383.3, PEEE: 24.5, PFFF: 24.5 })
  })

  test('is asked once for the temperatures and the watts of a Mac with Intel, and for no watts of any other', () => {
    const intel = SMC_KEYS.intel!
    const said = smc({ TC1C: ['sp78', 0x32, 0x00], TGDD: ['sp78', 0x2d, 0x00], PCPT: ['sp87', 0x0c, 0x40], PC0R: ['flt ', ...float(40)], PSTR: ['flt ', ...float(60)] })(MAC_TEMP_SCRIPT, [JSON.stringify(smcKeyList(intel))])
    assert.deepEqual([parseMacTemps(said, intel), parseMacWatts(said, intel)], [{ cpuC: 50, gpuC: 45 }, 24.5])
    assert.deepEqual(Object.entries(SMC_KEYS).filter(([, { watts }]) => watts).map(([kind]) => kind), ['intel'])
    assert.deepEqual(smcKeyList(intel).filter((key) => key.startsWith('P')), ['PCPT'], "nor what goes into the processor's supply, or what the whole computer draws")
  })

  test('says no watts that are not there, are none or cannot be', () => {
    for (const text of ['{}', '{"PCPT":0}', '{"PCPT":-3}', '{"PCPT":90000}', '{"PCPT":"24"}', 'execution error', null]) assert.equal(parseMacWatts(text, SMC_KEYS.intel!), null, String(text))
    assert.equal(parseMacWatts('{"PCPT":24.5}', SMC_KEYS.m2!), null)
  })
})

const PLUGGED = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; charging; 0:40 remaining present: true"
const ON_BATTERY = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t55%; discharging; 3:00 remaining present: true"
const NO_BATTERY = "Now drawing from 'AC Power'\n"

describe('temperatures (the SMC)', () => {
  const M2 = SMC_KEYS.m2!
  // Figures as an M2 Pro gave them: P-cores off at rest (under 10), E-cores warm, the GPU off.
  const M2_REST = { Tp01: 6.7, Tp05: 4.6, Tp1h: 51.1, Tp1t: 53.4, Tg0f: 5.7, Tg0j: 5.7 }
  const M2_GPU = { Tp01: 67.8, Tp05: 66.3, Tp1h: 67, Tg0f: 73.8, Tg0j: 75.1 }

  test("each kind of Mac's keys, from the CPU's name; none for a chip that is not known", () => {
    assert.equal(smcKeysFor('Apple M1 Max'), SMC_KEYS.m1)
    assert.equal(smcKeysFor('Apple M2 Pro'), SMC_KEYS.m2)
    assert.equal(smcKeysFor('Apple M3'), SMC_KEYS.m3)
    assert.equal(smcKeysFor('Apple M4'), SMC_KEYS.m4)
    assert.equal(smcKeysFor('Apple M4 Max'), SMC_KEYS.m4Pro, "an M4 Pro's and Max's GPU keys are their own")
    assert.equal(smcKeysFor('Apple M5 Ultra'), SMC_KEYS.m5)
    assert.equal(smcKeysFor('Apple M6 Pro'), SMC_KEYS.m6)
    assert.equal(smcKeysFor('Apple A18 Pro'), SMC_KEYS.a18Pro)
    assert.equal(smcKeysFor('Intel(R) Core(TM) i9-9980HK CPU @ 2.40GHz'), SMC_KEYS.intel)
    for (const unknown of ['Apple M10', 'Apple M7', 'Apple M1 (Virtual)', 'VirtualApple @ 2.50GHz', '', null, 7]) {
      assert.equal(smcKeysFor(unknown), null, String(unknown))
    }
    assert.equal(SMC_KEYS.intel!.cpu.includes('Tp0P'), false, "an Intel Mac's Tp0P is its power board")
    for (const [kind, keys] of Object.entries(SMC_KEYS)) {
      const list = smcKeyList(keys)
      assert.ok(list.length <= 64, `${kind}: the script reads at most 64`)
      assert.ok(list.every((k) => /^[A-Za-z0-9]{4}$/.test(k)), kind)
    }
  })

  test('the hottest CPU core and GPU sensor; a GPU whose sensors are all off is at rest', () => {
    assert.deepEqual(parseMacTemps(JSON.stringify(M2_REST), M2), { cpuC: 53, gpuC: null, gpuOff: true })
    assert.deepEqual(parseMacTemps(JSON.stringify(M2_GPU), M2), { cpuC: 68, gpuC: 75 })
    assert.deepEqual(parseMacTemps(JSON.stringify({ Tp01: 50 }), M2), { cpuC: 50, gpuC: null }, 'no GPU key answered: not at rest, unknown')
  })

  test("an M2 Max at rest, every core's key off: the CPU from its Tf0 keys, never while a core reads", () => {
    // As an M2 Max (Mac14,6, macOS 27.2) gave them at rest and with every core busy.
    const rest = { Tp1h: 6.7, Tp1t: 4.6, Tp1p: 6.7, Tp1l: 4.6, Tp01: 6.7, Tp05: 4.6, Tp09: 6.7, Tp0D: 4.6, Tp0X: 6.7, Tp0b: 4.6, Tp0f: 6.7, Tp0j: 4.6, Tf04: 35.5, Tf08: 34.8, Tf09: 35.1, Tf0A: 35, Tf0B: 35.1, Tf0E: 35.5, Tg0f: 39.9, Tg0j: 39.6 }
    const busy = { ...rest, Tp1h: 52.2, Tp1t: 49.3, Tp01: 52.6, Tp09: 53.1, Tp0f: 53.1, Tf04: 52.6, Tf08: 52, Tf09: 52.2, Tf0E: 57, Tg0f: 45.5, Tg0j: 46.2 }
    assert.deepEqual(parseMacTemps(JSON.stringify(rest), M2), { cpuC: 36, gpuC: 40 })
    assert.deepEqual(parseMacTemps(JSON.stringify(busy), M2), { cpuC: 53, gpuC: 46 }, 'the cores, not the spares')
    assert.deepEqual(parseMacTemps(JSON.stringify(M2_REST), M2), { cpuC: 53, gpuC: null, gpuOff: true }, "an M2 Pro's warm E-cores are still its figure")
    assert.ok(smcKeyList(M2).includes('Tf04'))
  })

  test("only the chip's own keys count: an M1 Max's Tp0I is not one of its cores", () => {
    // As this M1 Max gave them, at rest: its table's keys, and others it has that start Tp or Tg.
    const m1Max = { Tp01: 41.6, Tp02: 50.9, Tp05: 42.4, Tp06: 52.1, Tp09: 40.7, Tp0D: 39.9, Tp0H: 40.8, Tp0I: 50.4, Tp0T: 40, Tp0b: 37.5, Tg04: 27.8, Tg05: 35.6, Tg0D: 34.2, Tg0L: 36, Tg0T: 35.8 }
    assert.deepEqual(parseMacTemps(JSON.stringify(m1Max), SMC_KEYS.m1!), { cpuC: 42, gpuC: 36 })
  })

  test("an Intel Mac's cores, else its die or proximity; never its power board", () => {
    const intel = SMC_KEYS.intel!
    assert.deepEqual(parseMacTemps(JSON.stringify({ TC0P: 48.25, TC1C: 55, TC2C: 57.5, TCGC: 50, TG0P: 44.5, Tp0P: 70 }), intel), { cpuC: 58, gpuC: 50 })
    assert.deepEqual(parseMacTemps(JSON.stringify({ TC0P: 48, TG0P: 44.5, Tp0P: 70 }), intel), { cpuC: 48, gpuC: 45 }, 'proximity, with no core key')
    assert.equal(parseMacTemps(JSON.stringify({ Tp0P: 70, TB0T: 31 }), intel), null)
  })

  test('figures out of shape are left out, never guessed', () => {
    assert.equal(parseMacTemps(JSON.stringify({ Tp01: 140, Tp05: '60', Tg0f: -3, Tg0j: 140 }), M2), null, 'a GPU key out of range is no sign it is at rest')
    assert.equal(parseMacTemps('{}', M2), null)
    assert.equal(parseMacTemps('not json', M2), null)
    assert.equal(parseMacTemps('[1,2]', M2), null)
    assert.equal(parseMacTemps('null', M2), null)
    assert.equal(parseMacTemps(7, M2), null)
    assert.equal(parseMacTemps(`{"Tp01":50,"x":"${'a'.repeat(70_000)}"}`, M2), null, 'too long')
  })

  test('the script only reads: it sends the SMC no command but a key info (9) and a read (5)', () => {
    assert.ok(MAC_TEMP_SCRIPT.startsWith('function run(argv) {'))
    assert.equal(MAC_TEMP_SCRIPT.includes('${'), false)
    assert.ok(MAC_TEMP_SCRIPT.includes("IOServiceMatching('AppleSMC')"))
    // Every SMC call goes through call(), which sets the command byte from its first argument.
    assert.equal(MAC_TEMP_SCRIPT.match(/IOConnectCallStructMethod\(conn/g)?.length, 1)
    assert.ok(MAC_TEMP_SCRIPT.includes('a[42] = cmd;'))
    assert.ok(MAC_TEMP_SCRIPT.includes('function call(cmd, key, size) {'))
    assert.deepEqual([...MAC_TEMP_SCRIPT.matchAll(/(?<!function )\bcall\(([^,)]*),/g)].map((m) => m[1]).sort(), ['5', '9'], 'every call but its definition')
    assert.equal(MAC_TEMP_SCRIPT.split('a[42]').length, 2, 'the command byte is set nowhere else')
  })

  function smcMac(answers: (string | null)[], cpuModel = 'Apple M2 Pro') {
    const state = { t: 0, heavy: true }
    const runs: string[][] = []
    const exec: ExecFile = async (file, args) => {
      if (file !== OSASCRIPT_PATH) return { error: null, stdout: file.endsWith('route') ? '  interface: en0\n' : '' }
      runs.push([...args])
      const answer = answers.length > 1 ? answers.shift()! : answers[0]!
      return answer === null ? { error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }), stdout: '' } : { error: null, stdout: `${answer}\n` }
    }
    const reader = new MacSystemReader({ exec, mono: () => state.t, statfs: () => null, platform: 'darwin', heavyAllowed: () => state.heavy, volumeName: () => null, cpuModel })
    return { state, runs, reader }
  }

  test("the chip's keys are read on the cadence; carried with their age, then dropped", async () => {
    const mac = smcMac([JSON.stringify(M2_REST), JSON.stringify(M2_GPU)])
    await mac.reader.refresh()
    assert.deepEqual(mac.reader.snapshot()!.temp, { cpuC: 53, gpuC: null, gpuOff: true })
    assert.deepEqual(mac.runs[0], ['-l', 'JavaScript', '-e', MAC_TEMP_SCRIPT, JSON.stringify(smcKeyList(M2))])
    mac.state.t = 5_000
    await mac.reader.refresh()
    assert.equal(mac.runs.length, 1, 'on its cadence')
    assert.equal(mac.reader.snapshot()!.temp?.ageMs, 5_000)
    mac.state.t = SYSTEM_CADENCE.tempMs
    await mac.reader.refresh()
    assert.deepEqual(mac.reader.snapshot()!.temp, { cpuC: 68, gpuC: 75 })
    mac.state.t = SYSTEM_CADENCE.tempMs + SYSTEM_MAX_AGE.tempMs + 1
    mac.state.heavy = false
    await mac.reader.refresh()
    assert.equal(mac.runs.length, 2, 'not asked while optional work should wait')
    assert.equal(mac.reader.snapshot()!.temp, undefined, 'too old: gone')
  })

  /** A Mac with Intel and two GPUs, and what each of its programs says now, if it answers. */
  function intelMac() {
    const state = {
      t: 0, intel: 0, amd: { 'Device Utilization %': 0 } as Record<string, number>, id: '0x100000a01', agc: '', agcIntel: '', more: '', outside: true, battery: PLUGGED as string | null, smc: {} as Record<string, number> | null,
      names: '{"0x100000a01":"AMD Radeon Pro Example","0x100000a02":"Intel Example Graphics"}' as string | null, slow: 0, slowGpu: 0, remote: false, now: 0
    }
    const asked = { gpu: 0, smc: 0, names: 0, power: 0 }
    const exec: ExecFile = async (file, args) => {
      const said = (stdout: string | null): ExecResult => (stdout === null ? { error: new Error('timed out'), stdout: '' } : { error: null, stdout })
      if (file.endsWith('pmset')) {
        asked.power += 1
        return said(state.battery)
      }
      if (args.includes('IOAccelerator')) {
        asked.gpu += 1
        state.t += state.slowGpu
        const amd = accelerator(AMD, state.id, state.amd, state.agc)
        return said(accelerator('IntelAccelerator', '0x100000a02', { ...INTEL_SAYS, 'Device Utilization %': state.intel }, state.agcIntel) + (state.outside ? amd + amd : '') + state.more)
      }
      if (args.includes(MAC_GPU_SCRIPT)) {
        asked.names += 1
        return said(state.names)
      }
      if (!args.includes(MAC_TEMP_SCRIPT)) return said('')
      asked.smc += 1
      // Once the GPU has answered.
      await new Promise((resolve) => setImmediate(resolve))
      state.t += state.slow
      return said(state.smc && JSON.stringify(state.smc))
    }
    // Of another computer the clock stands still while it answers, and what times its answers is this one's.
    const reader = new MacSystemReader({ exec, mono: () => (state.remote ? state.now : state.t), timer: () => state.t, statfs: () => null, platform: 'darwin', volumeName: () => null, cpuModel: INTEL_CPU })
    const read = async (over: Partial<typeof state> = {}, watched: Watched = {}) => {
      Object.assign(state, over)
      state.now = state.t
      await reader.refresh(watched)
      // The names come when they come.
      await flush()
      return reader.snapshot()!
    }
    return { state, asked, read }
  }
  /** One whose processor and GPU say their watts. */
  const withWatts = (over: Partial<ReturnType<typeof intelMac>['state']> = {}) => {
    const mac = intelMac()
    Object.assign(mac.state, { amd: AMD_SAYS, smc: { TC1C: 60, PCPT: 9 }, ...over })
    return mac
  }
  /** How many times each was read from `from` to `to`, with a panel that asks for a reading `every` so long. */
  async function readsIn({ state, asked, read }: ReturnType<typeof intelMac>, from: number, to: number, { watched = true, every = WATCHED_CADENCE_MS, pace = 2_000 } = {}) {
    const before = { ...asked }
    for (let t = from; t < to; t += every) {
      state.t = t
      await read({}, watched ? { every: pace } : {})
    }
    return [asked.gpu - before.gpu, asked.smc - before.smc]
  }

  test("an Intel Mac with two GPUs: whichever works, the use and the temperature are of the one that is not the processor's", async () => {
    const { read } = intelMac()
    const shown = async (over: Parameters<typeof read>[0]) => {
      const { gpu, temp } = await read(over)
      return [gpu?.percent, temp?.gpuC, temp?.gpuOff]
    }
    assert.deepEqual(await shown({ intel: 100, smc: { TC1C: 80, TCGC: 82, TGDD: 41, TG0P: 38 } }), [0, 41, undefined], "only the processor's works")
    assert.deepEqual(await shown({ t: SYSTEM_CADENCE.gpuMs, intel: 2, amd: { 'Device Utilization %': 95 }, smc: { TC1C: 80, TCGC: 82, TGDD: 74, TG0P: 60 } }), [95, 74, undefined], 'only the other works')
    assert.deepEqual(await shown({ t: 2 * SYSTEM_CADENCE.gpuMs, amd: { 'Device Utilization %': 0 }, smc: { TC1C: 80, TCGC: 82, TGDD: 0 } }), [0, null, true], 'at rest, with its sensor off')
    assert.deepEqual(await shown({ t: 3 * SYSTEM_CADENCE.gpuMs, intel: 30, outside: false, smc: { TC1C: 60, TCGC: 61 } }), [30, 61, undefined], 'with only one, its own, as ever')
  })

  test('an Intel Mac with one of AMD: its name, its memory, its temperature and its watts, and those of the processor', async () => {
    const { asked, read } = intelMac()
    const first = await read({ amd: AMD_SAYS, smc: { TC1C: 80, TGDD: 74, PCPT: 24.5 } })
    assert.deepEqual([first.gpu, first.temp, first.power], [{ percent: 7, name: 'AMD Radeon Pro Example', vram: VRAM }, { cpuC: 80, gpuC: 51 }, { cpuW: 24.5, gpuW: 18 }], 'the temperature is what it says itself')
    // Without the other, nothing is left of what it said.
    const alone = await read({ t: SYSTEM_CADENCE.gpuMs, outside: false, intel: 30, smc: { TC1C: 60, TCGC: 61, PCPT: 9 } })
    assert.deepEqual([alone.gpu, alone.temp, alone.power], [{ percent: 30, name: 'Intel Example Graphics', id: 1 }, { cpuC: 60, gpuC: 61 }, { cpuW: 9, gpuW: null }])
    assert.equal(asked.names, 1, 'it was told of both at once')
    // The SMC may have watts and no temperature that is known.
    const cold = await read({ t: 2 * SYSTEM_CADENCE.gpuMs, smc: { PCPT: 12 } })
    assert.deepEqual([cold.power, cold.temp?.ageMs], [{ cpuW: 12, gpuW: null }, SYSTEM_CADENCE.tempMs])
  })

  test('one that does not say its temperature once keeps what it said, and not that of another sensor', async () => {
    const { read } = intelMac()
    const heat = async (over: Parameters<typeof read>[0]) => (await read(over)).temp?.gpuC
    const { 'Temperature(C)': _said, ...silent } = AMD_SAYS
    const smc = { TC1C: 60, TGDD: 70 }
    assert.deepEqual([await heat({ amd: AMD_SAYS, smc }), await heat({ t: SYSTEM_CADENCE.gpuMs, amd: silent })], [51, 51])
    assert.equal(await heat({ t: SYSTEM_MAX_AGE.tempMs + SYSTEM_CADENCE.gpuMs, smc }), 70, 'until that is too old')
  })

  test('one that macOS has turned off is at 0 and asleep, with its name and nothing of what it said before', async () => {
    const { read } = intelMac()
    const smc = { TC1C: 60, TGDD: 44, PCPT: 9 }
    await read({ amd: AMD_SAYS, smc })
    const { gpu, temp, power } = await read({ t: SYSTEM_CADENCE.gpuMs, agc: '      "AGCInfo" = {"poweredOffByAGC"=Yes}\n' })
    assert.deepEqual([gpu, temp, power], [{ percent: 0, name: 'AMD Radeon Pro Example' }, { cpuC: 60, gpuC: null, gpuOff: true }, { cpuW: 9, gpuW: null }])
  })

  test("the processor's own beside another is told of too, with the sensor that is its own, and goes on being itself when it is left alone", async () => {
    const { asked, read } = intelMac()
    const smc = { TC1C: 80, TCGC: 66, TGDD: 41 }
    await read({ amd: AMD_SAYS, intel: 12, smc })
    const both = await read({ t: SYSTEM_CADENCE.gpuMs, amd: AMD_SAYS, intel: 15 })
    assert.deepEqual([both.gpu?.id, both.gpus], [undefined, [{ id: 1, percent: 15, name: 'Intel Example Graphics', celsius: 66 }]])
    assert.deepEqual(both.power, { cpuW: null, gpuW: 18 }, "its watts are in the processor's")
    assert.equal(asked.names, 1)
    const alone = await read({ t: 2 * SYSTEM_CADENCE.gpuMs, outside: false, intel: 30 })
    assert.deepEqual([alone.gpu?.id, alone.gpu?.percent, alone.gpus], [1, 30, undefined])
    const back = await read({ t: 3 * SYSTEM_CADENCE.gpuMs, outside: true, amd: AMD_SAYS, intel: 30 })
    assert.deepEqual([back.gpu?.id, back.gpus?.map(({ id }) => id)], [undefined, [1]], 'the system does not give its id to any other')
  })

  test('one that macOS has turned off is at 0 and asleep beside the first, and nothing of what it said is left', async () => {
    const { read } = intelMac()
    const off = await read({ amd: AMD_SAYS, agcIntel: '      "AGCInfo" = {"poweredOffByAGC"=Yes}\n', smc: { TC1C: 80 } })
    assert.deepEqual(off.gpus?.map(({ percent, asleep }) => [percent, asleep]), [[0, true]])
  })

  test('of two that are not in the processor, each has only the temperature that it says itself', async () => {
    const { read } = intelMac()
    const { 'Temperature(C)': _said, ...silent } = AMD_SAYS
    const { gpu, gpus, temp, power } = await read({ amd: silent, more: accelerator(AMD, '0x100000a08', { ...AMD_SAYS, 'Device Utilization %': 44 }), smc: { TC1C: 60, TGDD: 90 } })
    assert.deepEqual([gpu?.percent, temp?.gpuC, gpus?.map(({ percent, celsius, watts }) => [percent, celsius, watts])], [7, null, [[44, 51, 18], [0, undefined, undefined]]], 'the sensor does not say of which it is')
    assert.deepEqual([power?.gpuW, power?.gpusW], [18, 36])
  })

  test('the temperature that the SMC gives of a GPU is not given of another', async () => {
    const { read } = intelMac()
    const { 'Temperature(C)': _said, ...silent } = AMD_SAYS
    assert.equal((await read({ amd: silent, smc: { TC1C: 60, TGDD: 70 } })).temp?.gpuC, 70)
    assert.equal((await read({ t: SYSTEM_CADENCE.gpuMs, id: '0x100000a09', smc: null })).temp?.gpuC, null)
  })

  test('the memory of a card of AMD stays when a little of it is missing, and is not that of another', async () => {
    const { read } = intelMac()
    const less = { ...AMD_SAYS, orphanedReusableVidMemoryBytes: AMD_SAYS.orphanedReusableVidMemoryBytes - 300 * 1024 }
    assert.deepEqual([(await read({ amd: AMD_SAYS })).gpu?.vram, (await read({ t: SYSTEM_CADENCE.gpuMs, amd: less })).gpu?.vram], [VRAM, VRAM])
    // Another, whose figures do not add up.
    assert.equal((await read({ t: 2 * SYSTEM_CADENCE.gpuMs, id: '0x100000a09', amd: { ...AMD_SAYS, vramFreeBytes: 1_100_001_280 } })).gpu?.vram, undefined)
  })

  test('the names are asked for again when they do not come, a few times, or when there is another GPU', async () => {
    const { asked, read } = intelMac()
    for (let i = 0; i < 5; i += 1) assert.deepEqual((await read({ names: null, t: i * SYSTEM_CADENCE.gpuMs, amd: AMD_SAYS })).gpu, { percent: 7, vram: VRAM }, 'the rest is still told')
    assert.equal(asked.names, 2)
    for (let i = 0; i < 40; i += 1) await read({ t: ABOUT_RETRY_MS[0] + i * 60_000 })
    assert.equal(asked.names, 1 + ABOUT_RETRY_MS.length)

    const other = intelMac()
    const nameAt = async (minute: number, over: Parameters<typeof other.read>[0] = {}) => (await other.read({ t: minute * 60_000, amd: AMD_SAYS, ...over })).gpu?.name
    const intel = '{"0x100000a02":"Intel Example Graphics"}'
    assert.deepEqual([await nameAt(0, { names: null }), await nameAt(1), await nameAt(11, { names: intel, outside: false })], [undefined, undefined, 'Intel Example Graphics'])
    // One in a case of its own is plugged in, and has no name.
    for (let i = 12; i < 15; i += 1) assert.equal(await nameAt(i, { outside: true }), undefined)
    assert.equal(other.asked.names, 4)
    // What was asked in vain before it was answered does not count for a new one.
    assert.deepEqual([await nameAt(15, { id: '0x100000a05', names: null }), await nameAt(16, { names: '{"0x100000a05":"AMD Radeon Pro Example"}' })], [undefined, 'AMD Radeon Pro Example'])
    // Only what the last answer said is kept.
    await nameAt(17, { id: '0x100000a01', names: intel })
    assert.equal(other.asked.names, 7)
  })

  test('while a panel shows an Intel Mac that is plugged in, its watts are read every few seconds', async () => {
    const first = (over: Parameters<typeof withWatts>[0], how?: Parameters<typeof readsIn>[3]) => readsIn(withWatts(over), 0, SYSTEM_CADENCE.gpuMs, how)
    for (const every of [1_000, 2_500, 5_000]) assert.deepEqual(await first({}, { every }), [6, 6], `${every}`)
    assert.deepEqual(await first({}, { watched: false }), [1, 1])
    assert.deepEqual(await first({ battery: NO_BATTERY }), [6, 6])
    assert.deepEqual(await first({ battery: ON_BATTERY }), [1, 1], 'nobody knows whether reading it keeps the GPU awake')
    assert.deepEqual(await first({ battery: null }), [1, 1], 'nor what it is drawing from')
    assert.deepEqual(await first({ amd: { 'Device Utilization %': 7 }, smc: { TC1C: 60 } }), [1, 1], 'nor what says no watts')
    // Asleep it says none.
    assert.deepEqual(await first({ agc: '      "AGCInfo" = {"poweredOffByAGC"=Yes}\n' }), [1, 6])
    // One with an Apple chip is read as ever.
    const apple = smcMac([JSON.stringify(M2_REST)])
    for (; apple.state.t < SYSTEM_CADENCE.tempMs; apple.state.t += WATCHED_CADENCE_MS) await apple.reader.refresh(onScreen())
    assert.equal(apple.runs.length, 1)
  })

  test('that ends as soon as it is unplugged, or no watts come', async () => {
    const mac = withWatts()
    assert.deepEqual(await readsIn(mac, 0, 15_000), [3, 3])
    mac.state.battery = ON_BATTERY
    assert.deepEqual(await readsIn(mac, 15_000, 40_000), [0, 0])
    assert.deepEqual(await readsIn(mac, 40_000, 100_000), [2, 2])
    mac.state.battery = PLUGGED
    assert.deepEqual(await readsIn(mac, 100_000, 115_000), [3, 3])
    Object.assign(mac.state, { amd: { 'Device Utilization %': 7 }, smc: { TC1C: 60 } })
    assert.deepEqual(await readsIn(mac, 115_000, 175_000), [2, 2], 'once more, and then as ever')
  })

  test('whether it is plugged in is asked no more often than that, and never of a Mac without a battery', async () => {
    const powerIn = async (battery: string) => {
      const mac = withWatts({ battery })
      await readsIn(mac, 0, 60_000, { every: 500 })
      return mac.asked.power
    }
    // Once a minute is that of the battery itself.
    assert.deepEqual([await powerIn(ON_BATTERY) <= 13, await powerIn(PLUGGED) <= 13, await powerIn(NO_BATTERY)], [true, true, 1])
    const desktop = withWatts({ battery: NO_BATTERY })
    await readsIn(desktop, 0, 15_000)
    desktop.state.battery = null
    assert.deepEqual(await readsIn(desktop, 15_000, 45_000), [6, 6], 'it has none either when it does not say')
  })

  test('at the pace of a panel that is slower than that', async () => {
    const mac = withWatts()
    assert.deepEqual(await readsIn(mac, 0, 60_000, { pace: 10_000 }), [6, 6])
    assert.deepEqual(await readsIn(withWatts(), 0, 60_000, { pace: 10_000, every: 4_998 }), [7, 7], 'with a reading that begins a little sooner than the one before did')
  })

  test('while a panel shows another host, what powers it is asked as often, and the battery is read again once that is another', async () => {
    const mac = withWatts()
    const source = async (t: number): Promise<unknown[]> => {
      const { battery } = await mac.read({ t }, { power: true })
      return [battery?.source, battery?.state]
    }
    for (let t = 0; t < 30_000; t += WATCHED_CADENCE_MS) assert.deepEqual(await source(t), ['ac', 'charging'])
    assert.deepEqual([mac.asked.gpu, mac.asked.smc], [1, 1], 'and nothing else is')
    mac.state.battery = ON_BATTERY
    assert.deepEqual(await source(30_000), ['battery', 'discharging'])
    mac.state.battery = null
    assert.deepEqual(await source(35_000), ['battery', 'discharging'], 'as it was while it does not say')
    mac.state.battery = PLUGGED
    assert.deepEqual(await source(40_000), ['ac', 'charging'])
    const asked = mac.asked.power
    for (let t = 41_000; t < 45_000; t += 1_000) await source(t)
    assert.equal(mac.asked.power, asked, 'not with every reading')
    // One with no battery is asked once a minute, as ever.
    const desktop = withWatts({ battery: NO_BATTERY })
    for (let t = 0; t < 55_000; t += WATCHED_CADENCE_MS) await desktop.read({ t }, { power: true })
    assert.equal(desktop.asked.power, 1)
  })

  test('it is known with the first reading after it is unplugged, though that begins a little sooner than the one before did', async () => {
    const mac = withWatts()
    const step = WATCHED_CADENCE_MS - 2
    for (let i = 0; i < 4; i += 1) {
      mac.state.battery = i % 2 ? ON_BATTERY : PLUGGED
      const { battery } = await mac.read({ t: i * step }, { power: true })
      assert.equal(battery?.source, i % 2 ? 'battery' : 'ac', `reading ${i}`)
    }
  })

  test('the rest does not wait to know whether it is plugged in', async () => {
    let answer = (_said: ExecResult): void => undefined
    let t = 0
    const done: string[] = []
    const exec: ExecFile = async (file, args) => {
      const name = file.split('/').pop()!
      if (name === 'pmset' && t > 0) return new Promise((resolve) => (answer = resolve))
      done.push(args.includes('IOAccelerator') ? 'gpu' : name)
      return { error: null, stdout: name === 'pmset' ? PLUGGED : name === 'route' ? '  interface: en0\n' : name === 'netstat' ? netstat('en0', 5, 6) : args.includes('IOAccelerator') ? accelerator(AMD, '0x1', AMD_SAYS) : '' }
    }
    const reader = new MacSystemReader({ exec, mono: () => t, statfs: () => null, platform: 'darwin', volumeName: () => null, cpuModel: INTEL_CPU })
    await reader.refresh(onScreen())
    done.length = 0
    t = WATCHED_CADENCE_MS
    const read = reader.refresh(onScreen())
    await flush()
    assert.deepEqual(done, ['netstat'])
    answer({ error: null, stdout: PLUGGED })
    await read
    assert.deepEqual(done, ['netstat', 'gpu'])
  })

  test('one that takes long is read as ever for some minutes, so that one on the edge does not come and go', async () => {
    for (const remote of [false, true]) for (const [slow, at] of [['slowGpu', 0], ['slow', 1]] as const) {
      const mac = withWatts({ remote, [slow]: 400 })
      const often = async (from: number, to: number) => (await readsIn(mac, from * 60_000, to * 60_000))[at]
      assert.equal(await often(0, 0.25), 1, slow)
      mac.state[slow] = 0
      assert.equal(await often(0.5, 4.5), 8, slow)
      assert.equal(await often(6, 7), 12, slow)
      // The other is not slow for that.
      assert.equal((await readsIn(mac, 7 * 60_000, 8 * 60_000))[1 - at], 12)
    }
  })

  test('an SMC that fails for a while is not given up sooner because it was being read more often', async () => {
    for (const fails of [null, {}]) {
      const mac = withWatts()
      await readsIn(mac, 0, 20_000)
      mac.state.smc = fails
      assert.equal((await readsIn(mac, 20_000, 75_000))[1], 2, 'half a minute between them')
      mac.state.smc = { TC1C: 60, PCPT: 9 }
      assert.equal((await readsIn(mac, 80_000, 95_000))[1], 3)
    }
  })

  test('a chip that is not known is never asked; one that answers no temperature, a few times only', async () => {
    const unknown = smcMac(['{}'], 'Apple M10')
    await unknown.reader.refresh()
    assert.equal(unknown.runs.length, 0)
    const none = smcMac(['{}'])
    for (let i = 0; i < TEMP_TRIES + 2; i++) {
      none.state.t = i * SYSTEM_CADENCE.tempMs
      await none.reader.refresh()
    }
    assert.equal(none.runs.length, TEMP_TRIES)
    assert.equal(none.reader.snapshot()!.temp, undefined)
    const flaky = smcMac(['{}', '{}', JSON.stringify(M2_GPU), '{}', '{}', JSON.stringify(M2_GPU)])
    for (let i = 0; i < 6; i++) {
      flaky.state.t = i * SYSTEM_CADENCE.tempMs
      await flaky.reader.refresh()
    }
    assert.equal(flaky.runs.length, 6, 'misses count only in a row')
  })

  test('a script that fails (timed out, too busy, stopped) is asked less often, never given up on', async () => {
    const mac = smcMac([null, null, null, null, JSON.stringify(M2_GPU)])
    for (let i = 0; i < TEMP_TRIES + 3; i++) {
      mac.state.t = i * SYSTEM_CADENCE.tempMs
      await mac.reader.refresh()
    }
    assert.equal(mac.runs.length, TEMP_TRIES, 'after a few in a row, not on every cadence')
    mac.state.t = (TEMP_TRIES - 1) * SYSTEM_CADENCE.tempMs + TEMP_RETRY_MS
    await mac.reader.refresh()
    assert.equal(mac.runs.length, TEMP_TRIES + 1, 'then again after TEMP_RETRY_MS')
    mac.state.t += TEMP_RETRY_MS
    await mac.reader.refresh()
    assert.deepEqual(mac.reader.snapshot()!.temp, { cpuC: 68, gpuC: 75 }, 'and read when it answers')
    mac.state.t += SYSTEM_CADENCE.tempMs
    await mac.reader.refresh()
    assert.equal(mac.runs.length, TEMP_TRIES + 3, 'back on its cadence')
  })
})
