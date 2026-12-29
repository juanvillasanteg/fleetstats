// A Windows computer's network, disk, GPU and battery (src/win-system.ts), with invented answers
// from a fake PowerShell host.
import { assert, describe, test } from 'orca/testing'
import { FIXED_MS } from '../src/battery.ts'
import type { ExecFile } from '../src/mac-memory.ts'
import { SYSTEM_MAX_AGE } from '../src/held.ts'
import { EnergyMeter, heldPower, isInterfaceName, QUICK_MS, SYSTEM_CADENCE, WATCHED_CADENCE_MS, wattsBetween } from '../src/mac-system.ts'
import type { BatteryReading, MacSystem } from '../src/model.ts'
import type { SystemReader, Watched } from '../src/sampler.ts'
import { flush, gaps, onScreen, readingTimes, smiStarter } from './helpers.ts'
import { HOST_ZONE_MIN_C } from '../src/linux-system.ts'
import { NVIDIA_SMI_ARGS, parseNvidiaSmi, SMI_RESTART_MIN_MS, StayingSmi } from '../src/nvidia-smi.ts'
import { GPU_FIND_MS, interfaceLabel, minutesAtRate, NVIDIA_RETRY_MS, NVIDIA_TRIES, nvidiaAt, nvidiaSmiEnv, nvidiaSmiPaths, parseBatteryAnswer, parseDiskAnswer, parseGpuAnswer, parseMemAnswer, parseNetAnswer, parsePowAnswer, parseTempAnswer, parseVmsAnswer, POWER_RETRY_MS, POWER_TRIES, systemDriveRoot, WindowsSystemReader } from '../src/win-system.ts'

describe('watts from an energy counter', () => {
  test('the energy between two counts over the time between them', () => {
    assert.equal(wattsBetween({ e: 0, t: 0 }, { e: 10_000, t: 2_000 }), 18)
    assert.equal(wattsBetween({ e: 0, t: 0 }, { e: 100, t: 499 }), null, 'too close to average')
    assert.equal(wattsBetween({ e: 500, t: 0 }, { e: 100, t: 2_000 }), null, 'the counter went back')
    assert.equal(wattsBetween({ e: 0, t: 2_000 }, { e: 100, t: 0 }), null)
    assert.equal(wattsBetween({ e: 0, t: 0 }, { e: 1e12, t: 1_000 }), null, 'not a CPU\'s')
    assert.deepEqual(parsePowAnswer({ e: 12_819_970_272, t: 1_184_162_672 }), { e: 12_819_970_272, t: 1_184_162_672 })
    assert.equal(parsePowAnswer({ e: 5 }), null)
    assert.equal(parsePowAnswer({ e: -1, t: 5 }), null)
    assert.equal(parsePowAnswer({ e: 1.5, t: 5 }), null)
    assert.equal(parsePowAnswer(null), null)
  })

  test('a meter measures from the last count it kept, and starts over when the counter goes back', () => {
    const meter = new EnergyMeter()
    assert.equal(meter.note({ e: 1_000, t: 1_000 }), null)
    assert.equal(meter.note({ e: 1_100, t: 1_200 }), null, 'too soon: passed over')
    assert.equal(meter.note({ e: 2_000, t: 2_000 }), 3.6, 'from the first count')
    assert.equal(meter.note({ e: 50, t: 100 }), null, 'the computer restarted')
    assert.equal(meter.note({ e: 1_050, t: 1_100 }), 3.6)
  })

  test('the CPU\'s and the GPU\'s watts are held apart, each until it is too old', () => {
    assert.deepEqual(heldPower({ value: 18, at: 10_000 }, { value: 212.4, at: 4_000 }, 12_000), { value: { cpuW: 18, gpuW: 212.4 }, at: 4_000 })
    assert.deepEqual(heldPower({ value: 18, at: 10_000 }, null, 12_000), { value: { cpuW: 18, gpuW: null }, at: 10_000 })
    assert.deepEqual(heldPower({ value: 18, at: 10_000 }, { value: 200, at: 9_000 }, 12_000, { value: 260, at: 8_000 }), { value: { cpuW: 18, gpuW: 200, gpusW: 260 }, at: 8_000 })
    assert.deepEqual(heldPower(null, null, 12_000, { value: 60, at: 8_000 }), { value: { cpuW: null, gpuW: null, gpusW: 60 }, at: 8_000 }, 'only one that is not the first')
    assert.deepEqual([heldPower({ value: 18, at: 10_000 }, null, 12_000, { value: null, at: 8_000 })?.value, heldPower(null, null, 12_000, { value: null, at: 8_000 })], [{ cpuW: 18, gpuW: null, gpusW: null }, null])
    assert.deepEqual(heldPower({ value: 18, at: 0 }, { value: 30, at: 60_000 }, SYSTEM_MAX_AGE.powerMs + 1), { value: { cpuW: null, gpuW: 30 }, at: 60_000 }, 'too old: left out')
    assert.equal(heldPower(null, null, 0), null)
  })
})

describe('answers', () => {
  test('net: the adapter and its two counters, or nothing', () => {
    assert.deepEqual(parseNetAnswer({ n: 'Ethernet', rx: 802_678_695_260, tx: 40_040_855_250 }), { name: 'Ethernet', rx: 802_678_695_260, tx: 40_040_855_250 })
    assert.equal(parseNetAnswer({ n: 'x'.repeat(1_000), rx: 0, tx: 0 })?.name.length, 256)
    assert.equal(parseNetAnswer(null), null, 'no adapter with a default gateway, or the read failed')
    assert.equal(parseNetAnswer({ n: '', rx: 1, tx: 2 }), null)
    assert.equal(parseNetAnswer({ n: 7, rx: 1, tx: 2 }), null)
    assert.equal(parseNetAnswer({ n: 'Ethernet', rx: 1.5, tx: 2 }), null, 'not a whole number')
    assert.equal(parseNetAnswer({ n: 'Ethernet', rx: -1, tx: 2 }), null)
    assert.equal(parseNetAnswer({ n: 'Ethernet', rx: 1, tx: 9e20 }), null, 'past a safe integer')
    assert.equal(parseNetAnswer({ n: 'Ethernet', rx: '1', tx: 2 }), null)
    assert.equal(parseNetAnswer({ n: 'Ethernet', rx: 1 }), null)
    assert.equal(parseNetAnswer([{ n: 'Ethernet', rx: 1, tx: 2 }]), null)
    assert.equal(parseNetAnswer('Ethernet'), null)
  })

  test('an adapter name becomes a label a beacon can carry', () => {
    const cases: [string, string][] = [
      ['Ethernet', 'Ethernet'],
      ['Wi-Fi', 'Wi-Fi'],
      ['Ethernet 2', 'Ethernet-2'],
      ['vEthernet (Default Switch)', 'vEthernet-Defaul'],
      ['Local Area Connection* 12', 'Local-Area-Conne'],
      ['Wi-Fi (guest) ', 'Wi-Fi-guest'],
      ['2nd adapter', 'nd-adapter'],
      ['イーサネット 2', 'net'],
      ['Сеть', 'net'],
      ['---', 'net'],
      ['', 'net'],
      ['a', 'a'],
      ['up; rm -rf', 'up-rm--rf']
    ]
    for (const [name, label] of cases) {
      assert.equal(interfaceLabel(name), label, name)
      assert.equal(isInterfaceName(interfaceLabel(name)), true, name)
    }
    assert.equal(isInterfaceName(interfaceLabel('x'.repeat(300))), true)
  })

  test('disk and GPU', () => {
    assert.deepEqual(parseDiskAnswer({ r: 2_000, w: 1_000 }), { read: 2_000, write: 1_000 })
    assert.equal(parseDiskAnswer({ r: 2_000 }), null)
    assert.equal(parseDiskAnswer({ r: 2_000, w: -5 }), null)
    assert.equal(parseDiskAnswer({ r: 2 ** 60, w: 1 }), null)
    assert.equal(parseDiskAnswer(null), null)
    const percents = (...rows: unknown[]) => parseGpuAnswer(rows).map(({ reading }) => reading?.percent ?? null)
    assert.deepEqual(percents({ p: 37.4 }, { p: 0 }, { p: 100 }), [37, 0, 100])
    assert.deepEqual(percents({ i: 'a' }, { p: 250 }, { p: -1 }, { p: '12' }, { p: Number.NaN }), [null, null, null, null, null], 'the first answer has none')
    assert.deepEqual(percents(null, 12, 'x', []), [])
    for (const none of [null, 12, { p: 12 }]) assert.deepEqual(parseGpuAnswer(none), [], 'no GPU counters')
  })

  test("the GPU's name and memory: its own, or the computer's for one that has next to none", () => {
    const GB = 2 ** 30
    const answer = (row: object) => parseGpuAnswer([{ p: 4, ...row }])[0]?.reading
    assert.deepEqual(answer({ n: 'NVIDIA GeForce RTX 4080', d: [2 * GB, 16 * GB], s: [GB, 30 * GB] }), { percent: 4, name: 'NVIDIA GeForce RTX 4080', vram: { used: 2 * GB, total: 16 * GB } })
    assert.deepEqual(answer({ n: 'Intel(R) Iris(R) Xe Graphics', d: [0, GB / 8], s: [GB, 16 * GB] }), { percent: 4, name: 'Intel(R) Iris(R) Xe Graphics', vram: { used: GB, total: 16.125 * GB, shared: true } })
    assert.deepEqual(answer({ n: 'A', d: [9 * GB, 8 * GB], s: [0, 0] })?.vram, { used: 8 * GB, total: 8 * GB }, 'never more in use than there is')
    assert.deepEqual(answer({ n: 'A', d: [0, 0], s: [GB, null] }), { percent: 4, name: 'A' }, 'how much it may borrow is not known')
    assert.deepEqual(answer({ n: ' ', d: 'x', s: [1] }), { percent: 4 })
    assert.deepEqual(answer({ n: 'x'.repeat(200) })?.name?.length, 64)
  })

  test('what the computer keeps for the GPU in its processor is told apart, by the bits of what kind Windows says it is, and by nothing else', () => {
    const GB = 2 ** 30
    const memory = (t: unknown, own = [GB, 4 * GB]) => parseGpuAnswer([{ i: 'a', n: 'AMD Radeon(TM) Graphics', d: own, s: [GB, 16 * GB], p: 4, t }])[0]!.reading!.vram
    const [IN_PROCESSOR, APART, INDIRECT] = [0x20, 0x10, 0x40]
    const own = { used: GB, total: 4 * GB }
    for (const kind of [IN_PROCESSOR, IN_PROCESSOR + 3, IN_PROCESSOR + 0x2000]) assert.deepEqual(memory(kind), { ...own, reserved: true }, String(kind))
    for (const kind of [undefined, 0, 3, APART, APART + 3, INDIRECT + 2]) assert.deepEqual(memory(kind), own, `it does not say so: ${kind}`)
    for (const kind of [null, '32', '', true, [32], {}, -32, 32.5, Number.NaN, 2 ** 32 + 32, 2 ** 60, IN_PROCESSOR + APART]) assert.deepEqual(memory(kind), own, `it makes no sense: ${JSON.stringify(kind)}`)
    for (const kind of [undefined, IN_PROCESSOR, INDIRECT, IN_PROCESSOR + APART, 'x']) assert.deepEqual(memory(kind, [0, GB / 8]), { used: GB, total: 16.125 * GB, shared: true }, 'with next to none it borrows, as ever')
    assert.deepEqual(memory(APART, [0, GB / 8]), { used: 0, total: GB / 8 }, 'one that is not in the processor has its own, however little')
    assert.deepEqual(memory(APART, [0, 0])!.shared, true, 'unless it has none')
  })

  test('what tells a GPU from another, and the line of nvidia-smi that is about the same one', () => {
    const [nvidia, other] = parseGpuAnswer([{ i: '0x00000000_0x0000a001', v: 4318, b: 32, d: [1, 9], p: 4 }, { i: 'a', v: 4098, b: null }])
    assert.deepEqual([nvidia!.id, nvidia!.nvidia, nvidia!.place, nvidia!.own], ['0x00000000_0x0000a001', true, 32, 9])
    assert.deepEqual([other!.id, other!.nvidia, other!.place, other!.own], ['a', false, null, 0])
    const line = (bus: string, celsius: number): string => `0, ${celsius}, 30, 1, 2, Example, 00000000:${bus}:00.0`
    const [first, second] = parseNvidiaSmi(`${line('01', 40)}\n${line('41', 70)}`)
    assert.equal(nvidiaAt([first!, second!], 0x41 * 32), second)
    assert.equal(nvidiaAt([first!, second!], null), null, 'either could be: neither is')
    assert.equal(nvidiaAt([first!], null), first, 'there is no other')
    assert.equal(nvidiaAt([first!], 0x41 * 32), null)
    assert.equal(nvidiaAt([], 32), null)
  })

  test('mem: Task Manager\'s memory figures; a figure out of shape is left out', () => {
    const gb = 2 ** 30
    assert.deepEqual(parseMemAnswer({ a: 70 * gb, c: 40 * gb, cl: 110 * gb, k: 50 * gb, pp: gb, np: gb / 2 }), {
      available: 70 * gb,
      committed: 40 * gb,
      commitLimit: 110 * gb,
      cached: 50 * gb,
      pagedPool: gb,
      nonPagedPool: gb / 2
    })
    assert.deepEqual(parseMemAnswer({ a: 70 * gb, c: null, cl: null, k: null, pp: null, np: null }), { available: 70 * gb, committed: null, commitLimit: null, cached: null, pagedPool: null, nonPagedPool: null }, 'a counter missing')
    assert.equal(parseMemAnswer({ a: 70 * gb, c: 120 * gb, cl: 110 * gb })?.committed, null, 'more committed than the limit')
    assert.equal(parseMemAnswer({ a: 70 * gb, k: -1 })?.cached, null)
    assert.equal(parseMemAnswer({ a: 70 * gb, pp: 1.5 })?.pagedPool, null)
    assert.equal(parseMemAnswer({ a: 2 ** 60 }), null, 'more than Windows can have')
    assert.equal(parseMemAnswer({ c: gb }), null, 'no available figure')
    assert.equal(parseMemAnswer(null), null)
    assert.equal(parseMemAnswer('70'), null)
  })

  test('battery: each state, a computer without one, and what Windows does not know', () => {
    assert.deepEqual(parseBatteryAnswer({ line: 1, flag: 8, pct: 81, secs: -1 }), { present: true, percent: 81, state: 'charging', source: 'ac', minutesRemaining: null })
    assert.deepEqual(parseBatteryAnswer({ line: 1, flag: 9, pct: 97, secs: 600 }), { present: true, percent: 97, state: 'charging', source: 'ac', minutesRemaining: null }, 'high and charging; time left is for a battery in use only')
    assert.deepEqual(parseBatteryAnswer({ line: 0, flag: 0, pct: 55, secs: 5_430 }), { present: true, percent: 55, state: 'discharging', source: 'battery', minutesRemaining: 91 })
    assert.deepEqual(parseBatteryAnswer({ line: 0, flag: 4, pct: 3, secs: -1 }), { present: true, percent: 3, state: 'discharging', source: 'battery', minutesRemaining: null }, 'critical, no estimate')
    assert.deepEqual(parseBatteryAnswer({ line: 1, flag: 1, pct: 100, secs: -1 }), { present: true, percent: 100, state: 'charged', source: 'ac', minutesRemaining: null })
    assert.deepEqual(parseBatteryAnswer({ line: 1, flag: 1, pct: 80, secs: -1 }), { present: true, percent: 80, state: 'not-charging', source: 'ac', minutesRemaining: null }, 'held at a charge limit')
    // A desktop.
    assert.deepEqual(parseBatteryAnswer({ line: 1, flag: 128, pct: 100, secs: -1 }), { present: false, percent: null, state: null, source: 'ac', minutesRemaining: null })
    assert.deepEqual(parseBatteryAnswer({ line: 255, flag: 128, pct: 255, secs: -1 }), { present: false, percent: null, state: null, source: null, minutesRemaining: null })
    assert.equal(parseBatteryAnswer({ line: 1, flag: 255, pct: 100, secs: -1 }), null, 'status unknown: no reading, not a full battery')
    assert.deepEqual(parseBatteryAnswer({ line: 255, flag: 2, pct: 255, secs: -1 }), { present: true, percent: null, state: null, source: null, minutesRemaining: null }, 'neither the line nor the charge known')
    assert.equal(parseBatteryAnswer({ line: 0, flag: 0, pct: 181, secs: 60 })?.percent, null)
    assert.equal(parseBatteryAnswer({ line: 0, flag: 0, pct: 50, secs: 0 })?.minutesRemaining, null)
    assert.equal(parseBatteryAnswer({ line: 0, flag: 0, pct: 50, secs: 1e12 })?.minutesRemaining, null, 'no estimate that long')
    assert.equal(parseBatteryAnswer({ line: 0, flag: 0, pct: 50, secs: '900' })?.minutesRemaining, null)
    assert.equal(parseBatteryAnswer({ line: 1, pct: 50, secs: -1 }), null, 'no flags')
    assert.equal(parseBatteryAnswer({ line: 1, flag: 1.5, pct: 50, secs: -1 }), null)
    assert.equal(parseBatteryAnswer({ line: 1, flag: 4096, pct: 50, secs: -1 }), null)
    assert.equal(parseBatteryAnswer(null), null)
    assert.equal(parseBatteryAnswer('charging'), null)
  })

  test('battery: the watts from the rate, and how worn it is', () => {
    const own = { line: 0, flag: 0, pct: 50, secs: 5_430, rate: -14_237, left: 23_000, full: 46_200, design: 57_000, cycles: null }
    const told = (over: object) => parseBatteryAnswer({ ...own, ...over })!
    assert.deepEqual(told({}), { present: true, percent: 50, state: 'discharging', source: 'battery', minutesRemaining: 91, watts: -14.237, wear: { capacity: { now: 46.2, new: 57, unit: 'Wh' } } })
    assert.deepEqual([told({ line: 1, flag: 8, rate: 42_000 }).watts, told({ line: 1, flag: 8, rate: -42_000 }).watts, told({ rate: null }).watts, told({ rate: 4_294_967_295 }).watts], [42, undefined, undefined, undefined])
    assert.deepEqual([told({ cycles: [193] }).wear?.cycles, told({ cycles: [0] }).wear?.cycles, told({ cycles: 193 }).wear?.cycles], [[193], undefined, undefined], 'a count of 0 is that Windows does not know')
    for (const over of [{ design: null }, { full: '46200' }, { design: 0 }]) assert.equal(told(over).wear, undefined, JSON.stringify(over))
  })

  test('battery: plugged in and still in use, where Windows only says that it does not charge', () => {
    const held = { line: 1, flag: 0, pct: 62, secs: -1, left: 28_000, full: 46_200, design: 57_000 }
    const said = (over: object) => {
      const { state, source, watts, minutesRemaining } = parseBatteryAnswer({ ...held, ...over })!
      return [state, source, watts, minutesRemaining]
    }
    assert.deepEqual(said({ rate: -8_000 }), ['not-charging', 'ac', -8, null])
    assert.deepEqual(said({ rate: -8_000, pct: 100 }), ['charged', 'ac', -8, null])
    assert.deepEqual(said({ rate: 0 }), ['not-charging', 'ac', 0, null])
    assert.deepEqual(said({ rate: -300, pct: 100 }), ['charged', 'ac', 0, null], 'a charged one always loses a little')
  })

  test('battery: with a UPS or in a virtual machine, the level, the state and the time alone', async () => {
    const report = { rate: -12_000, left: 30_000, full: 60_000, design: 57_000, cycles: [193], ms: 1, own: false }
    assert.deepEqual(parseBatteryAnswer({ line: 0, flag: 0, pct: 90, secs: 1_800, ...report }), { present: true, percent: 90, state: 'discharging', source: 'battery', minutesRemaining: 30 })
    // The time is that of all of them together, or is a proportion, which is the same of a made up one.
    const win = fakeWindows()
    const said = async (bat: object): Promise<unknown> => {
      win.state.bat = bat
      win.state.t += SYSTEM_CADENCE.batteryMs
      await win.reader.refresh()
      return win.reader.snapshot()!.battery
    }
    const told = { present: true, percent: 50, state: 'discharging', source: 'battery', minutesRemaining: 150 }
    for (let i = 0; i < 2 + FIXED_MS / SYSTEM_CADENCE.batteryMs; i += 1) assert.deepEqual(await said({ line: 0, flag: 0, pct: 50, secs: -1, ...report }), told)
    assert.deepEqual(await said({ line: 1, flag: 0, pct: 50, secs: -1, ...report }), { ...told, state: 'not-charging', source: 'ac', minutesRemaining: null }, 'and it does what Windows says')
  })

  test('battery: the time until full or empty at the rate it goes at, and nothing where the figures do not add up', () => {
    const at = (rate: unknown, left: unknown, full: unknown = 60_000, state: BatteryReading['state'] = 'charging') => minutesAtRate({ rate, left, full }, state)
    assert.equal(at(30_000, 45_000), 30)
    assert.equal(at(-12_000, 30_000, 60_000, 'discharging'), 150)
    assert.equal(at(3_000, 59_400), 12, 'nearly full, at the slower rate it has then')
    assert.equal(at(2_500, 0), 24 * 60, 'the slowest there is')
    assert.equal(at(-2_500, 60_000, 60_000, 'discharging'), 24 * 60, 'unplugged when full')
    assert.deepEqual([at(2_499, 0), at(40, 59_800), at(0, 45_000)], [null, null, null], 'next to no rate, however little is to go')
    assert.deepEqual([at(-12_000, 30_000), at(12_000, 30_000, 60_000, 'discharging')], [null, null], 'the other way')
    assert.deepEqual([at(30_000, 60_000), at(30_000, 59_999), at(30_000, 60_001), at(-30_000, 60_001, 60_000, 'discharging')], [null, null, null, null], 'full, or more than it can hold')
    assert.deepEqual([at(null, 45_000), at(30_000, null), at(30_000, 45_000, null), at('30000', 45_000), at(30_000, -1), at(0, 0, 0)], [null, null, null, null, null, null])
    for (const state of ['charged', 'not-charging', null] as const) assert.equal(at(30_000, 45_000, 60_000, state), null, 'plugged in and not charging, whatever the rate')
    for (const answer of [null, 'charging', {}, { line: 1, flag: 8, pct: 75, secs: -1 }]) assert.equal(minutesAtRate(answer, 'charging'), null, 'Windows does not have it')
  })

  test('temp: the hottest thermal zone (kelvin), as a zone; never a GPU', () => {
    // The counter's raw value is whole kelvin.
    assert.deepEqual(parseTempAnswer({ z: 334 }), { cpuC: 61, cpuZone: true })
    assert.deepEqual(parseTempAnswer({ z: 301, g: 652 }), { cpuC: 28, cpuZone: true }, 'a GPU figure is not asked for, nor taken')
    assert.equal(parseTempAnswer({ z: 290 }), null, 'a board zone fixed at 17 °C is not the CPU')
    assert.equal(parseTempAnswer({ z: 293 }), null, 'just under the minimum')
    assert.equal(parseTempAnswer({ z: 294 })?.cpuC, HOST_ZONE_MIN_C + 1, 'just over it')
    assert.equal(parseTempAnswer({ z: null }), null, 'no thermal zone')
    assert.equal(parseTempAnswer({ z: 0 }), null, 'zero kelvin is no reading')
    assert.equal(parseTempAnswer({ z: 273.15 + 200 }), null, 'out of range')
    assert.equal(parseTempAnswer({ z: '330' }), null)
    assert.equal(parseTempAnswer(null), null)
    assert.equal(parseTempAnswer([330]), null)
  })

  test('the system drive, C: when the variable is not a drive', () => {
    assert.equal(systemDriveRoot({ SystemDrive: 'D:' }), 'D:\\')
    assert.equal(systemDriveRoot({ SYSTEMDRIVE: 'e:' }), 'e:\\')
    assert.equal(systemDriveRoot({}), 'C:\\')
    assert.equal(systemDriveRoot({ SystemDrive: 'C:\\Users' }), 'C:\\')
    assert.equal(systemDriveRoot({ SystemDrive: '..' }), 'C:\\')
  })
})

const GIB = 2 ** 30
/** Two GPUs, as `gpu` says each: an NVIDIA one on PCI bus 1, and the processor's own. */
const RTX = { i: '0x00000000_0x0000a001', v: 0x10de, b: 32, n: 'NVIDIA GeForce RTX 4080', d: [2 * GIB, 16 * GIB], s: [0, 30 * GIB] }
const BUILT_IN = { i: '0x00000000_0x0000a002', v: 0x1002, b: null, n: 'AMD Radeon(TM) Graphics', d: [GIB / 4, GIB / 2], s: [GIB, 30 * GIB] }
const answer = (card: object, percent: number): unknown => [{ ...card, p: percent }]

/** A scripted Windows computer: what PowerShell answers to each command now, and a clock that
 *  only moves when told. */
function fakeWindows({ stays = false, ...options }: { heavyAllowed?: () => boolean; exec?: ExecFile; stays?: boolean } = {}) {
  const state = {
    t: 0,
    /** `{}` with no network. */
    net: { n: 'Ethernet 2', rx: 1_000_000, tx: 50_000 } as unknown,
    nic: null as unknown,
    /** What `net` and `nic` say of how many there are; null as from a Windows that cannot be asked. */
    count: null as string | null,
    disk: { r: 10_000_000, w: 5_000_000 } as unknown,
    gpu: [{ p: 20 }] as unknown,
    bat: { line: 1, flag: 8, pct: 70, secs: -1 } as unknown,
    temp: null as unknown,
    pow: null as unknown,
    vms: { t: 70_000, s: 9 } as unknown,
    fail: new Set<string>(),
    /** Nothing is answered until then. */
    slow: null as Promise<void> | null
  }
  const calls: string[] = []
  const timeouts = new Set<number>()
  /** The adapter that `net` found last, the only one that `nic` reads: `state.nic` where a test gives the
   *  counters of that one, or else those of `state.net`, which stay as they were once that is another one. */
  let found: unknown = null
  const nameOf = (adapter: unknown): unknown => (adapter as { n: string } | null)?.n
  const host = {
    request: async (command: string, timeoutMs: number): Promise<unknown> => {
      calls.push(command)
      timeouts.add(timeoutMs)
      await state.slow
      if (state.fail.has(command)) return null
      const counted = (adapter: unknown): unknown => (state.count === null ? adapter : { ...(adapter as object | null), k: state.count })
      if (command === 'nic') return counted(found && (nameOf(state.nic) === nameOf(found) ? state.nic : (found = nameOf(state.net) === nameOf(found) ? state.net : found)))
      if (command === 'net') {
        found = nameOf(state.net) ? state.net : null
        return counted(state.net)
      }
      return (state as Record<string, unknown>)[command] ?? null
    }
  }
  const paths: string[] = []
  const statfs = (path: string) => {
    paths.push(path)
    return { bsize: 4096, blocks: 250_000_000, bavail: 100_000_000 }
  }
  // No nvidia-smi unless a test gives one.
  const missing: ExecFile = async () => ({ error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), stdout: '' })
  const program = smiStarter(() => state.t)
  const staying = new StayingSmi({ start: program.start, mono: () => state.t })
  const reader = new WindowsSystemReader({ host, mono: () => state.t, statfs, platform: 'win32', env: { SystemDrive: 'D:' }, exec: missing, ...options, ...(stays && { staying }) })
  const count = (command: string) => calls.filter((c) => c === command).length
  return { ...program, staying, state, calls, timeouts, paths, reader, count }
}

describe('WindowsSystemReader', () => {
  test('rates from counters between readings; the first reading has none', async () => {
    const win = fakeWindows()
    await win.reader.refresh()
    const first = win.reader.snapshot()!
    assert.deepEqual(first.net, { iface: 'Ethernet-2', rxBytesPerSec: null, txBytesPerSec: null })
    assert.equal(first.disk?.readBytesPerSec, null)
    assert.equal(first.disk?.totalBytes, 1_024_000_000_000)
    assert.equal(first.disk?.usedBytes, 614_400_000_000)
    assert.deepEqual(win.paths, ['D:\\'], 'the system drive')
    assert.equal(first.gpu?.percent, 20)
    assert.deepEqual(first.battery, { present: true, percent: 70, state: 'charging', source: 'ac', minutesRemaining: null })
    assert.deepEqual(win.calls, ['net', 'mem', 'disk', 'gpu', 'bat', 'vol', 'temp', 'pow', 'speed'], 'the network first (no counters), then the memory; the thermal zone and what the processor does last')
    win.state.t = 5_000
    win.state.net = { n: 'Ethernet 2', rx: 3_500_000, tx: 550_000 }
    await win.reader.refresh()
    const second = win.reader.snapshot()!
    assert.deepEqual([second.net?.rxBytesPerSec, second.net?.txBytesPerSec], [500_000, 100_000])
    assert.equal(second.net?.ageMs, undefined, 'just read')
    // The slow parts were not read again: they are carried, with their age.
    assert.equal(second.gpu?.ageMs, 5_000)
    assert.equal(second.battery?.ageMs, 5_000)
    assert.equal(second.disk?.spaceAgeMs, 5_000)
    assert.deepEqual([win.count('net'), win.count('nic'), win.count('disk'), win.count('gpu'), win.count('bat'), win.paths.length], [1, 1, 1, 1, 1, 1])
    win.state.t = SYSTEM_CADENCE.diskIoMs
    const seconds = SYSTEM_CADENCE.diskIoMs / 1000
    win.state.disk = { r: 10_000_000 + seconds * 1_000_000, w: 5_000_000 + seconds * 100_000 }
    await win.reader.refresh()
    const third = win.reader.snapshot()!
    assert.deepEqual([third.disk?.readBytesPerSec, third.disk?.writeBytesPerSec], [1_000_000, 100_000])
    assert.equal(third.disk?.ioAgeMs, undefined, 'just read')
    assert.equal(win.timeouts.size, 1, 'one timeout for every request')
  })

  test('how long the virtual machines have run is said to who asks', async () => {
    const win = fakeWindows()
    const said: unknown[] = []
    const heard = (guests: unknown): void => void said.push(guests)
    await win.reader.refresh(onScreen(), heard)
    assert.deepEqual(win.calls.slice(0, 2), ['vms', 'net'])
    win.state.vms = null
    await win.reader.refresh(onScreen(), heard)
    assert.deepEqual(said, [{ ms: 70_000, set: 9 }, null])
    await win.reader.refresh(onScreen())
    assert.equal(win.count('vms'), 2, 'nor is it asked when nobody wants to know')
    assert.deepEqual([{ t: 0, s: 0 }, { t: -1, s: 0 }, { t: '5', s: 0 }, { t: 5 }, { s: 5 }, null, 5].map(parseVmsAnswer), [{ ms: 0, set: 0 }, null, null, null, null, null, null])
  })

  test('it is asked before all that waits, and also while the rest of an earlier reading is being read, but once at a time', async () => {
    const asked: { command: string; ahead?: boolean; answer: (value: unknown) => void }[] = []
    const host = { request: (command: string, _ms: number, ahead?: boolean) => new Promise<unknown>((answer) => void asked.push({ command, ahead, answer })) }
    const reader = new WindowsSystemReader({ host, mono: () => 0, statfs: () => null, platform: 'win32', env: {}, heavyAllowed: () => false })
    const commands = (): string[] => asked.splice(0).map(({ command, ahead }) => (ahead ? `${command} first` : command))
    const told: [string, number | null][] = []
    const refresh = (name: string): Promise<void> => reader.refresh({}, (guests) => void told.push([name, guests?.ms ?? null]))
    const first = refresh('first')
    const answers = [...asked]
    assert.deepEqual(commands(), ['vms first', 'net', 'mem', 'bat', 'vol'])
    const second = refresh('second')
    assert.deepEqual(commands(), [], 'it is on its way')
    const answer = (command: string, value: unknown): void => answers.find((one) => one.command === command)!.answer(value)
    answer('vms', { t: 5, s: 0 })
    await flush()
    const third = refresh('third')
    answers.push(...asked)
    assert.deepEqual(commands(), ['vms first'], 'the network has not answered yet')
    let over = 0
    for (const one of [first, second, third]) void one.then(() => (over += 1))
    for (const command of ['net', 'mem', 'bat', 'vol']) answer(command, null)
    await flush()
    assert.deepEqual([told, over], [[['first', 5], ['second', 5]], 2], 'who waits for the third waits for this too')
    answers.at(-1)!.answer({ t: 6, s: 0 })
    await flush()
    assert.deepEqual([told.slice(2), over], [[['third', 6]], 3])
  })

  test('the first GPU answer is none, so the second is asked for with the next reading, once', async () => {
    const win = fakeWindows()
    win.state.gpu = null
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.gpu, null)
    win.state.t = 5_000
    win.state.gpu = [{ p: 42.6 }]
    await win.reader.refresh()
    assert.equal(win.count('gpu'), 2, 'not half a minute later')
    assert.deepEqual(win.reader.snapshot()!.gpu, { percent: 43 })
    win.state.t = 10_000
    await win.reader.refresh()
    assert.equal(win.count('gpu'), 2, 'then on its cadence')
    win.state.t = 5_000 + SYSTEM_CADENCE.gpuMs
    await win.reader.refresh()
    assert.equal(win.count('gpu'), 3)
    // A computer without the counters answers null every time: asked again once, then on cadence.
    const none = fakeWindows()
    none.state.gpu = null
    for (const t of [0, 5_000, 10_000, 15_000]) {
      none.state.t = t
      await none.reader.refresh()
    }
    assert.equal(none.count('gpu'), 2)
    assert.equal(none.reader.snapshot()!.gpu, null)
  })

  test('counters that go back, or another adapter, start the rates again', async () => {
    const win = fakeWindows()
    await win.reader.refresh()
    win.state.t = 5_000
    win.state.net = { n: 'Ethernet 2', rx: 10, tx: 50_000 }
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.net?.rxBytesPerSec, null, 'the counter went back')
    win.state.t = 10_000
    win.state.net = { n: 'Ethernet 2', rx: 1_010, tx: 50_000 }
    await win.reader.refresh()
    assert.deepEqual([win.reader.snapshot()!.net?.rxBytesPerSec, win.reader.snapshot()!.net?.txBytesPerSec], [200, 0])
    // The default gateway moves to another adapter, whose counters happen to be higher.
    win.state.t = 15_000
    win.state.net = { n: 'Wi-Fi', rx: 9_000_000, tx: 9_000_000 }
    await win.reader.refresh()
    assert.deepEqual(win.reader.snapshot()!.net, { iface: 'Wi-Fi', rxBytesPerSec: null, txBytesPerSec: null })
    // Two adapters that share a label are still two adapters.
    win.state.t = 20_000
    win.state.net = { n: 'Wi-Fi', rx: 9_100_000, tx: 9_100_000 }
    await win.reader.refresh()
    win.state.t = 25_000
    win.state.net = { n: 'Wi-Fi!', rx: 9_500_000, tx: 9_500_000 }
    await win.reader.refresh()
    assert.deepEqual(win.reader.snapshot()!.net, { iface: 'Wi-Fi', rxBytesPerSec: null, txBytesPerSec: null })
    // Two readings on top of each other give no rate.
    win.state.t = 25_100
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.net?.rxBytesPerSec, null)
  })

  /** Reads the network every `step` ms from `from` to `to`, with `before(t)` first: what each one gives. */
  async function readNet(win: ReturnType<typeof fakeWindows>, from: number, to: number, step: number, before: (t: number) => void) {
    const given: [string | undefined, number | null | undefined, number | null | undefined][] = []
    for (let t = from; t <= to; t += step) {
      win.state.t = t
      before(t)
      await win.reader.refresh()
      const net = win.reader.snapshot()!.net
      given.push([net?.iface, net?.rxBytesPerSec, net?.txBytesPerSec])
    }
    return given
  }
  /** An adapter that has carried 1,000 bytes in and 100 out each second, from `start`. */
  const busy = (n: string, t: number, start = 0) => ({ n, rx: start + t, tx: start + t / 10 })

  test('the network adapter is looked for once a minute, and only its counters are read in between', async () => {
    const win = fakeWindows({ heavyAllowed: () => false })
    const given = await readNet(win, 0, 120_000, 5_000, (t) => void (win.state.net = busy('Wi-Fi', t)))
    assert.deepEqual([win.count('net'), win.count('nic')], [3, 22])
    assert.deepEqual(given[0], ['Wi-Fi', null, null])
    assert.deepEqual(new Set(given.slice(1).map(String)), new Set(['Wi-Fi,1000,100']), 'no reading goes without its speed')
  })

  test('another adapter, while the one before goes on: within a minute, and the counters of the two are never mixed', async () => {
    const win = fakeWindows({ heavyAllowed: () => false })
    // The cable is plugged in at 10 s, and the wifi still says something now and then.
    const given = await readNet(win, 0, 70_000, 5_000, (t) => {
      win.state.net = t < 10_000 ? busy('Wi-Fi', t) : busy('Ethernet', t, 9_000_000)
      win.state.nic = t <= 60_000 ? busy('Wi-Fi', t) : null
    })
    assert.deepEqual(given.slice(1, 12).map(String), Array(11).fill('Wi-Fi,1000,100'))
    assert.deepEqual(given.slice(12), [['Ethernet', null, null], ['Ethernet', 1_000, 100], ['Ethernet', 1_000, 100]], 'no speed until it has been read twice')
  })

  test('an adapter that stops is looked for with the next reading, and one that was quiet already is not', async () => {
    const win = fakeWindows({ heavyAllowed: () => false })
    // The wifi goes off after its reading at 10 s. The cable has carried less than it.
    const change = (t: number): void => void (win.state.net = t <= 10_000 ? busy('Wi-Fi', t, 9_000_000) : busy('Ethernet', t))
    assert.deepEqual((await readNet(win, 0, 20_000, 5_000, change)).slice(2), [['Wi-Fi', 1_000, 100], ['Ethernet', null, null], ['Ethernet', 1_000, 100]])
    assert.equal(win.count('net'), 2)
    // One that carries nothing from the start, and one that stops and is still the one in use.
    for (const last of [0, 20_000]) for (const step of [1_000, 5_000]) {
      const quiet = fakeWindows({ heavyAllowed: () => false })
      const given = await readNet(quiet, 0, 55_000, step, (t) => void (quiet.state.net = busy('Wi-Fi', Math.min(t, last))))
      assert.deepEqual(given.at(-1), ['Wi-Fi', 0, 0])
      assert.equal(quiet.count('net'), last ? 2 : 1, `every ${step} ms, until ${last}`)
    }
    // One that carries something now and then does not stop each time, for a panel that reads it so often.
    const slow = fakeWindows({ heavyAllowed: () => false })
    await readNet(slow, 0, 55_000, 1_000, (t) => void (slow.state.net = busy('Wi-Fi', t - (t % 4_000))))
    assert.equal(slow.count('net'), 1)
  })

  test('counters that cannot be read, or that go back: the adapter is looked for in the same reading', async () => {
    const win = fakeWindows({ heavyAllowed: () => false })
    await readNet(win, 0, 5_000, 5_000, (t) => void (win.state.net = busy('Wi-Fi', t)))
    // PowerShell has been started again, or the adapter is not there.
    win.state.fail.add('nic')
    assert.deepEqual(await readNet(win, 10_000, 10_000, 1, (t) => void (win.state.net = busy('Wi-Fi', t))), [['Wi-Fi', 1_000, 100]])
    assert.equal(win.count('net'), 2)
    win.state.fail.delete('nic')
    // Its place is now of another one, which has carried little.
    win.state.nic = { n: 'Wi-Fi', rx: 5, tx: 5 }
    assert.deepEqual(await readNet(win, 15_000, 15_000, 1, (t) => void (win.state.net = busy('Ethernet', t))), [['Ethernet', null, null]])
    assert.equal(win.count('net'), 3)
  })

  test('with no network an adapter is looked for every half minute, and with the next reading if that fails', async () => {
    const win = fakeWindows({ heavyAllowed: () => false })
    // It is there again just after it was looked for at 40 s.
    const change = (t: number): void => void (win.state.net = t > 5_000 && t <= 40_000 ? {} : busy('Wi-Fi', t))
    const given = await readNet(win, 0, 75_000, 5_000, (t) => {
      change(t)
      if (t === 10_000) win.state.fail.add('nic')
      else win.state.fail.delete('nic')
    })
    assert.deepEqual([win.count('net'), win.count('nic')], [4, 3], 'at 0, 10, 40 and 70 s, and nothing is read in between')
    assert.deepEqual(given.slice(-4), [[undefined, undefined, undefined], [undefined, undefined, undefined], ['Wi-Fi', 1_000, 100], ['Wi-Fi', 1_000, 100]], 'with what it has carried since it was last read')
    const failing = fakeWindows({ heavyAllowed: () => false })
    failing.state.fail.add('net')
    await readNet(failing, 0, 10_000, 5_000, () => {})
    failing.state.fail.delete('net')
    assert.deepEqual(await readNet(failing, 15_000, 20_000, 5_000, (t) => void (failing.state.net = busy('Wi-Fi', t))), [['Wi-Fi', null, null], ['Wi-Fi', 1_000, 100]])
  })

  /** One that also says how many adapters, addresses and routes there are. */
  function counting() {
    const win = fakeWindows({ heavyAllowed: () => false })
    win.state.count = '4 6 30 4 9 40'
    return win
  }

  test('with a count of the adapters, none is looked for while it is the same, but every 10 minutes', async () => {
    const win = counting()
    const given = await readNet(win, 0, 1_200_000, 5_000, (t) => void (win.state.net = busy('Wi-Fi', t)))
    assert.equal(win.count('net'), 3)
    assert.deepEqual(new Set(given.slice(1).map(String)), new Set(['Wi-Fi,1000,100']), 'no reading goes without its speed')
  })

  test('another adapter, while the one before goes on, is seen with the next reading when the count is another', async () => {
    const win = counting()
    // A VPN connects at 21 s, and Windows puts it first. It goes at 41 s, with the wifi as it was all along.
    const given = await readNet(win, 0, 60_000, 5_000, (t) => {
      const isOn = t > 21_000 && t < 41_000
      win.state.count = isOn ? '5 7 36 5 10 44' : '4 6 30 4 9 40'
      win.state.net = isOn ? busy('Example VPN', t, 9_000_000) : busy('Wi-Fi', t)
      win.state.nic = busy('Wi-Fi', t)
    })
    assert.deepEqual(given.slice(4), [['Wi-Fi', 1_000, 100], ['Example-VPN', null, null], ...Array(3).fill(['Example-VPN', 1_000, 100]), ['Wi-Fi', null, null], ...Array(3).fill(['Wi-Fi', 1_000, 100])])
    assert.equal(win.count('net'), 3)
  })

  test('a network whose gateway comes after its address is looked for twice, and no speed comes of the two together', async () => {
    const win = counting()
    // The cable has its address at 21 s and its gateway at 23 s, when it is the one in use.
    const given = await readNet(win, 0, 45_000, 1_000, (t) => {
      win.state.count = t < 21_000 ? '4 6 30 4 9 40' : t < 23_000 ? '4 7 33 4 9 40' : '4 7 34 4 9 40'
      win.state.net = t < 23_000 ? busy('Wi-Fi', t) : busy('Ethernet', t, 9_000_000)
      win.state.nic = busy('Wi-Fi', t)
    })
    assert.equal(given.findIndex(([iface]) => iface === 'Ethernet'), 31, '10 s after the first time')
    assert.deepEqual(new Set(given.slice(1).filter((_, i) => i !== 30).map(([, rx]) => rx)), new Set([1_000]))
    assert.equal(win.count('net'), 3)
  })

  test('a count that changes all the time does not have the adapters listed with every reading', async () => {
    for (const step of [500, 5_000]) {
      const win = counting()
      const given = await readNet(win, 0, 60_000, step, (t) => {
        win.state.count = `4 6 ${t} 4 9 40`
        win.state.net = busy('Wi-Fi', t)
      })
      assert.equal(win.count('net'), 7, `every ${step} ms`)
      assert.deepEqual(new Set(given.slice(1).map(String)), new Set(['Wi-Fi,1000,100']))
    }
  })

  test('nor does a network so quiet that it stops all the time', async () => {
    for (const step of [1_000, 5_000]) {
      const win = counting()
      // It moves something every 6 s, and nothing in between.
      await readNet(win, 0, 60_000, step, (t) => void (win.state.net = busy('Wi-Fi', t - (t % 6_000))))
      assert.ok(win.count('net') <= 7, `${win.count('net')} times, every ${step} ms`)
    }
  })

  test('one that goes as another comes, with as many as there were, is seen as it stops or is not there', async () => {
    for (const isThere of [true, false]) {
      const win = counting()
      const given = await readNet(win, 0, 30_000, 5_000, (t) => {
        win.state.net = t <= 10_000 ? busy('Wi-Fi', t) : busy('Ethernet', t, 9_000_000)
        if (t === 15_000 && !isThere) win.state.fail.add('nic')
        else win.state.fail.delete('nic')
      })
      assert.deepEqual(given.slice(2), [['Wi-Fi', 1_000, 100], ['Ethernet', null, null], ...Array(3).fill(['Ethernet', 1_000, 100])])
      assert.equal(win.count('net'), 2)
    }
  })

  test('a list that fails takes nothing of what is read meanwhile, and there are 10 s between one and the next', async () => {
    const win = counting()
    // The count is another from 21 s on, and none can be listed until 60 s.
    const given = await readNet(win, 0, 80_000, 1_000, (t) => {
      win.state.count = t < 21_000 ? '4 6 30 4 9 40' : '5 7 36 5 10 44'
      win.state.net = t < 21_000 ? busy('Wi-Fi', t) : busy('Ethernet', t, 9_000_000)
      win.state.nic = busy('Wi-Fi', t)
      if (t >= 21_000 && t < 60_000) win.state.fail.add('net')
      else win.state.fail.delete('net')
    })
    assert.deepEqual(new Set(given.slice(1, 60).map(String)), new Set(['Wi-Fi,1000,100']))
    assert.equal(win.count('net'), 6, 'at 0, 21, 31, 41, 51 and 61 s')
    assert.deepEqual(given.slice(60, 63), [['Wi-Fi', 1_000, 100], ['Ethernet', null, null], ['Ethernet', 1_000, 100]])
  })

  test('nor are the counters of an adapter that went back, when none can be listed, taken for those of the one before', async () => {
    const win = counting()
    await readNet(win, 0, 5_000, 5_000, (t) => void (win.state.net = busy('Wi-Fi', t)))
    win.state.fail.add('net')
    win.state.nic = { n: 'Wi-Fi', rx: 5, tx: 5 }
    await readNet(win, 10_000, 15_000, 5_000, () => {})
    assert.deepEqual([win.count('net'), win.reader.netCount()], [3, { of: 'Wi-Fi', rx: 5_000, tx: 500, at: 5_000 }], 'looked for in each reading')
    win.state.fail.delete('net')
    assert.deepEqual(await readNet(win, 20_000, 20_000, 1, (t) => void (win.state.net = busy('Ethernet', t))), [['Ethernet', null, null]])
  })

  test('with no network, one that cannot be asked is not taken for another count, and where there is none nothing is asked in between', async () => {
    const win = counting()
    await readNet(win, 0, 120_000, 5_000, (t) => {
      win.state.net = {}
      if (t >= 20_000) win.state.fail.add('nic')
    })
    assert.equal(win.count('net'), 1)
    win.state.fail.delete('nic')
    const none = fakeWindows({ heavyAllowed: () => false })
    await readNet(none, 0, 120_000, 5_000, () => void (none.state.net = {}))
    assert.deepEqual([none.count('net'), none.count('nic')], [5, 0])
  })

  test('with no network nothing is listed until the count is another, and then with the next reading', async () => {
    const win = counting()
    const given = await readNet(win, 0, 300_000, 5_000, (t) => {
      win.state.count = t <= 200_000 ? '4 5 24 4 7 30' : '4 6 30 4 9 40'
      win.state.net = t <= 200_000 ? {} : busy('Wi-Fi', t)
    })
    assert.equal(win.count('net'), 2)
    assert.deepEqual(given.slice(40, 43), [[undefined, undefined, undefined], ['Wi-Fi', null, null], ['Wi-Fi', 1_000, 100]])
  })

  test('from when the count cannot be read the adapter is looked for once a minute, and from when it can no more', async () => {
    const win = counting()
    const looked: number[] = []
    await readNet(win, 0, 600_000, 5_000, (t) => {
      if (win.count('net') > looked.length) looked.push(t - 5_000)
      win.state.count = t >= 100_000 && t < 200_000 ? null : '4 6 30 4 9 40'
      win.state.net = busy('Wi-Fi', t)
    })
    assert.deepEqual(looked, [0, 100_000, 160_000, 220_000])
  })

  test('a disk total that went back gives no rate for that reading', async () => {
    const win = fakeWindows()
    await win.reader.refresh()
    const seconds = SYSTEM_CADENCE.diskIoMs / 1000
    win.state.t = SYSTEM_CADENCE.diskIoMs
    win.state.disk = { r: 10_000_000 + seconds * 3_000, w: 5_000_000 + seconds * 2_000 }
    await win.reader.refresh()
    assert.deepEqual([win.reader.snapshot()!.disk?.readBytesPerSec, win.reader.snapshot()!.disk?.writeBytesPerSec], [3_000, 2_000])
    // A disk is taken out: its bytes leave the read total; writes on the others went on.
    win.state.t = 2 * SYSTEM_CADENCE.diskIoMs
    win.state.disk = { r: 500, w: 5_000_000 + seconds * 2_000 + seconds * 700 }
    await win.reader.refresh()
    assert.deepEqual([win.reader.snapshot()!.disk?.readBytesPerSec, win.reader.snapshot()!.disk?.writeBytesPerSec], [null, 700])
    win.state.t = 3 * SYSTEM_CADENCE.diskIoMs
    win.state.disk = { r: 100, w: 100 }
    await win.reader.refresh()
    const both = win.reader.snapshot()!.disk
    assert.deepEqual([both?.readBytesPerSec, both?.writeBytesPerSec, both?.ioAgeMs], [null, null, undefined], 'nothing carried from before')
    win.state.t = 4 * SYSTEM_CADENCE.diskIoMs
    win.state.disk = { r: 100 + seconds * 10, w: 100 }
    await win.reader.refresh()
    assert.deepEqual([win.reader.snapshot()!.disk?.readBytesPerSec, win.reader.snapshot()!.disk?.writeBytesPerSec], [10, 0])
  })

  test('a failed read carries the last value until it is too old', async () => {
    const win = fakeWindows()
    await win.reader.refresh()
    for (const command of ['net', 'nic', 'disk', 'gpu', 'bat']) win.state.fail.add(command)
    win.state.t = 5_000
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.net?.ageMs, 5_000)
    win.state.t = SYSTEM_MAX_AGE.netMs + 1
    assert.equal(win.reader.snapshot()!.net, null)
    win.state.t = SYSTEM_CADENCE.batteryMs
    await win.reader.refresh()
    assert.equal(win.count('bat'), 2, 'asked again when due')
    assert.equal(win.reader.snapshot()!.battery?.ageMs, SYSTEM_CADENCE.batteryMs)
    assert.equal(win.reader.snapshot()!.gpu?.ageMs, SYSTEM_CADENCE.batteryMs)
    win.state.t = SYSTEM_MAX_AGE.gpuMs + 1
    assert.equal(win.reader.snapshot()!.gpu, null)
    win.state.t = SYSTEM_MAX_AGE.batteryMs + 1
    assert.equal(win.reader.snapshot()!.battery, null)
    // The network comes back: a rate over the whole gap, from the counters kept.
    win.state.fail.delete('net')
    win.state.t = 200_000
    win.state.net = { n: 'Ethernet 2', rx: 1_000_000 + 200 * 1_000, tx: 50_000 }
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.net?.rxBytesPerSec, 1_000)
  })

  /** The minutes the reader gives at each of `answers` of `bat`, a minute apart. */
  async function minutesOf(...answers: object[]): Promise<(number | null | undefined)[]> {
    const win = fakeWindows()
    const minutes = []
    for (const bat of answers) {
      win.state.bat = bat
      await win.reader.refresh()
      minutes.push(win.reader.snapshot()!.battery?.minutesRemaining)
      win.state.t += SYSTEM_CADENCE.batteryMs
    }
    return minutes
  }
  const charging = { line: 1, flag: 8, pct: 75, secs: -1, rate: 30_000, left: 45_000, full: 60_000 }
  /** In use at 12 W, of which `secs` is what Windows itself says is left. */
  const inUse = (secs: number) => ({ line: 0, flag: 0, pct: 50, secs, rate: -12_000, left: 30_000, full: 60_000 })

  test('the time until the battery is full comes with the first reading, and goes with the charge', async () => {
    const held = { ...charging, flag: 0, pct: 80, left: 48_000 }
    assert.deepEqual(await minutesOf(charging, { ...charging, left: 50_000, rate: 10_000 }, held), [30, 60, null])
  })

  test("while it is in use, Windows' own estimate; that of the rate only where it has none, and the two never take turns", async () => {
    const [none, hour] = [inUse(-1), inUse(3_600)]
    assert.deepEqual(await minutesOf(none, none, hour, none, hour), [150, 150, 60, 60, 60], 'none for a moment: the last one is carried')
    assert.deepEqual(await minutesOf(hour, none, none, none, none, none, hour), [60, 60, 60, 60, 150, 150, 60], 'none for longer than a reading is kept')
    const out = { line: 1, flag: 128, pct: 100, secs: -1 }
    assert.deepEqual(await minutesOf(hour, charging, none, hour, out, none), [60, 30, 150, 60, null, 150], 'plugged in, or taken out: it starts again')
  })

  test('plugged in, and in use all the same: the time that is left at that rate, and not the one it had before', async () => {
    const weak = { line: 1, flag: 0, pct: 50, secs: -1, rate: -8_000, left: 30_000, full: 60_000 }
    assert.deepEqual(await minutesOf(inUse(3_600), weak), [60, 225])
    const win = fakeWindows()
    const states = []
    win.state.bat = weak
    for (let i = 0; i <= FIXED_MS / SYSTEM_CADENCE.batteryMs; i += 1) {
      await win.reader.refresh()
      const { state, watts, minutesRemaining } = win.reader.snapshot()!.battery!
      states.push([state, watts, minutesRemaining])
      win.state.t += SYSTEM_CADENCE.batteryMs
    }
    assert.deepEqual([states[0], states.at(-1)], [['discharging', -8, 225], ['not-charging', undefined, null]], 'unless it always says the same')
  })

  test('a rate that is always the same is none, and neither is the time that comes of it', async () => {
    const steps = FIXED_MS / SYSTEM_CADENCE.batteryMs
    const told = await minutesOf(...Array(steps + 2).fill(inUse(-1)))
    assert.deepEqual([told.slice(0, steps), told.slice(steps)], [Array(steps).fill(150), [null, null]])
    assert.deepEqual((await minutesOf(...Array(steps + 2).fill(inUse(3_600)))).at(-1), 60, "Windows' own is of what it has measured")
  })

  test('a battery that is quick to answer is read more often while a panel shows this computer, and the time left still changes once a minute', async () => {
    const win = fakeWindows()
    const readAt = async (t: number, watched: boolean, rate: number): Promise<unknown[]> => {
      win.state.t = t
      win.state.bat = { ...inUse(-1), rate, ms: QUICK_MS }
      await win.reader.refresh(onScreen(watched))
      const { watts, minutesRemaining } = win.reader.snapshot()!.battery!
      return [watts, minutesRemaining]
    }
    const every = WATCHED_CADENCE_MS
    assert.deepEqual([await readAt(0, true, -12_000), await readAt(every, true, -30_000), await readAt(2 * every, false, -20_000)], [[-12, 150], [-30, 150], [-30, 150]])
    assert.deepEqual(await readAt(SYSTEM_CADENCE.batteryMs + every, false, -30_000), [-30, 60])
    // One that is slow holds up what else is asked, and a computer without one has nothing to say.
    for (const bat of [{ ...inUse(-1), ms: QUICK_MS + 1 }, { line: 1, flag: 128, pct: 100, secs: -1 }, null]) {
      const other = fakeWindows()
      other.state.bat = bat
      const asked: number[] = []
      for (const t of [0, every, SYSTEM_CADENCE.batteryMs]) {
        other.state.t = t
        await other.reader.refresh(onScreen())
        asked.push(other.count('bat'))
      }
      assert.deepEqual(asked, [1, 1, 2], JSON.stringify(bat))
    }
  })

  test('the thermal zone: asked last, on its cadence, carried with its age, then dropped', async () => {
    const win = fakeWindows()
    win.state.temp = { z: 330 }
    await win.reader.refresh()
    assert.deepEqual(win.reader.snapshot()!.temp, { cpuC: 57, gpuC: null, cpuZone: true })
    win.state.t = 5_000
    await win.reader.refresh()
    assert.equal(win.count('temp'), 1, 'on its cadence')
    assert.equal(win.reader.snapshot()!.temp?.ageMs, 5_000)
    win.state.temp = null
    win.state.t = SYSTEM_CADENCE.tempMs
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.temp?.ageMs, SYSTEM_CADENCE.tempMs, 'a failed read carries the last')
    win.state.t = SYSTEM_MAX_AGE.tempMs + 1
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.temp, undefined, 'too old: gone')
  })

  test('a zone too cold to be the CPU: never shown, and the figure before it goes at once', async () => {
    const win = fakeWindows()
    win.state.temp = { z: 290 }
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.temp, undefined, 'no temperature rather than a wrong one')
    win.state.temp = { z: 330 }
    win.state.t = SYSTEM_CADENCE.tempMs
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.temp?.cpuC, 57)
    win.state.temp = { z: 290 }
    win.state.t = 2 * SYSTEM_CADENCE.tempMs
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.temp, undefined, 'not carried')
  })

  /** A desktop (no battery) whose nvidia-smi answers `answers` in turn, the last one ever after;
   *  null is a run that fails, 'missing' one that cannot start. */
  function nvidiaDesktop(answers: (string | null | 'missing' | Promise<string>)[], options: { battery?: unknown; stays?: boolean } = {}) {
    const runs: { file: string; args: readonly string[]; env: Record<string, string> | undefined }[] = []
    const exec: ExecFile = async (file, args, opts) => {
      runs.push({ file, args, env: opts.env })
      const answer = await (answers.length > 1 ? answers.shift()! : answers[0]!)
      if (answer === 'missing') return { error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), stdout: '' }
      return answer === null ? { error: Object.assign(new Error('failed'), { code: 9 }), stdout: '' } : { error: null, stdout: answer }
    }
    const win = fakeWindows({ exec, stays: options.stays })
    win.state.gpu = answer(RTX, 20)
    win.state.bat = 'battery' in options ? options.battery : { line: 1, flag: 128, pct: 100, secs: -1 }
    return { ...win, runs }
  }
  const refreshAt = async (win: ReturnType<typeof fakeWindows>, t: number) => {
    win.state.t = t
    await win.reader.refresh()
  }

  test("nvidia-smi on a computer with no battery: the NVIDIA GPU's own, by its full path, with the zone's row as it was", async () => {
    const win = nvidiaDesktop(['31, 52, 180.5, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\r\n'])
    win.state.temp = { z: 301 }
    await refreshAt(win, 0)
    assert.equal(win.runs.length, 0, 'not before the battery has been read')
    await refreshAt(win, 5_000)
    assert.deepEqual(win.reader.snapshot()!.temp, { cpuC: 28, gpuC: 52, cpuZone: true, ageMs: 5_000 })
    assert.deepEqual(win.reader.snapshot()!.power, { cpuW: null, gpuW: 180.5 })
    assert.equal(win.runs[0]!.file, 'C:\\Windows\\System32\\nvidia-smi.exe')
    assert.deepEqual(win.runs[0]!.args, NVIDIA_SMI_ARGS)
    assert.equal(win.calls.filter((c) => c.includes('nvidia')).length, 0, 'never through PowerShell')
    await refreshAt(win, 10_000)
    assert.equal(win.runs.length, 1, 'on its cadence')
    const zoneless = nvidiaDesktop(['40, 61\n'])
    await refreshAt(zoneless, 0)
    await refreshAt(zoneless, 5_000)
    assert.deepEqual(zoneless.reader.snapshot()!.temp, { cpuC: null, gpuC: 61 }, 'no thermal zone: the GPU alone')
  })

  test("two GPUs: whichever works, every figure is of the one with the most memory of its own", async () => {
    const line = (percent: number, celsius: number, watts: number): string => `${percent}, ${celsius}, ${watts}, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n`
    const win = nvidiaDesktop([line(0, 38, 7.5), line(60, 71, 280)])
    const shown = async (t: number, builtIn: number, nvidia: number) => {
      win.state.gpu = [{ ...BUILT_IN, p: builtIn }, { ...RTX, p: nvidia }]
      await refreshAt(win, t)
      const { gpu, temp, power } = win.reader.snapshot()!
      return [gpu?.percent, gpu?.name, gpu?.vram?.total, temp?.gpuC, power?.gpuW]
    }
    await shown(0, 0, 0)
    assert.deepEqual(await shown(SYSTEM_CADENCE.gpuMs, 100, 0), [0, RTX.n, 16 * GIB, 38, 7.5], "only the processor's own works")
    assert.deepEqual(await shown(2 * SYSTEM_CADENCE.gpuMs, 3, 60), [60, RTX.n, 16 * GIB, 71, 280], 'only the other works')
  })

  test('two alike: the temperature and the watts are of the one the rest is about', async () => {
    const lines = '99, 84, 310, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n1, 41, 25.5, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:41:00.0\n'
    const shown = async (b: number | null) => {
      const win = nvidiaDesktop([lines])
      win.state.gpu = answer({ ...RTX, b }, 1)
      await refreshAt(win, 0)
      await refreshAt(win, 5_000)
      return [win.reader.snapshot()!.temp?.gpuC, win.reader.snapshot()!.power?.gpuW]
    }
    assert.deepEqual(await shown(0x41 * 32), [41, 25.5])
    assert.deepEqual(await shown(32), [84, 310])
    assert.deepEqual(await shown(null), [undefined, undefined], 'Windows did not say which: left out, neither the hottest nor both added up')
  })

  test('Windows does not say which GPU is which: nvidia-smi is run all the same, and its only line is shown', async () => {
    const one = '31, 52, 180.5, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n'
    const shown = async (lines: string, gpu: unknown, options: { battery?: unknown } = {}) => {
      const win = nvidiaDesktop([lines], options)
      win.state.gpu = gpu
      for (const t of [0, 5_000, 10_000]) await refreshAt(win, t)
      const { gpu: read, temp, power } = win.reader.snapshot()!
      return [read?.percent, temp?.gpuC, power?.gpuW, win.runs.length]
    }
    assert.deepEqual(await shown(one, null), [undefined, 52, 180.5, 1], 'no counters')
    assert.deepEqual(await shown(one, [{ p: 7 }]), [7, 52, 180.5, 1], 'only how busy it is')
    assert.deepEqual(await shown(`${one}1, 41, 25.5, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:41:00.0\n`, null), [undefined, undefined, undefined, 1], 'it could be either')
    assert.deepEqual(await shown(one, null, { battery: { line: 1, flag: 8, pct: 70, secs: -1 } }), [undefined, undefined, undefined, 0], 'never on a laptop')
  })

  test('WMI is asked again, now and then, for a GPU it did not list or for where one is; never for what it has said', async () => {
    const finds = async (gpu: unknown) => {
      const win = nvidiaDesktop(['31, 52\n'])
      win.state.gpu = gpu
      const counts: number[] = []
      for (const t of [0, 5_000, GPU_FIND_MS - SYSTEM_CADENCE.gpuMs, GPU_FIND_MS, GPU_FIND_MS + SYSTEM_CADENCE.gpuMs, 2 * GPU_FIND_MS]) {
        await refreshAt(win, t)
        counts.push(win.count('find'))
      }
      return counts
    }
    assert.deepEqual(await finds(null), [0, 0, 0, 1, 1, 2], 'no GPU')
    assert.deepEqual(await finds(answer({ ...RTX, b: null }, 4)), [0, 0, 0, 1, 1, 2], 'one of NVIDIA, and not where it is')
    assert.deepEqual(await finds(answer(RTX, 4)), [0, 0, 0, 0, 0, 0])
    assert.deepEqual(await finds(answer(BUILT_IN, 4)), [0, 0, 0, 0, 0, 0], "another maker's: nobody asks where it is")
  })

  test('an answer that does not say which GPU it is about says nothing of the one that is known', async () => {
    const win = nvidiaDesktop(['0, 38, 7.5, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n'])
    win.state.gpu = answer(RTX, 0)
    await refreshAt(win, 0)
    await refreshAt(win, 5_000)
    win.state.gpu = [{ p: 90 }]
    await refreshAt(win, SYSTEM_CADENCE.gpuMs)
    const { gpu, temp, power } = win.reader.snapshot()!
    assert.deepEqual([gpu?.percent, gpu?.name, gpu?.ageMs, temp?.gpuC, power?.gpuW], [0, RTX.n, SYSTEM_CADENCE.gpuMs, 38, 7.5], 'as when there is no answer')
    win.state.gpu = answer(RTX, 4)
    await refreshAt(win, 2 * SYSTEM_CADENCE.gpuMs)
    assert.equal(win.reader.snapshot()!.gpu?.percent, 4)
  })

  test("an NVIDIA GPU that is not the first: nvidia-smi says its own temperature and watts, and nothing of the first", async () => {
    const win = nvidiaDesktop(['99, 84, 310, 1, 8192, NVIDIA GeForce RTX 3070, 00000000:01:00.0\n'])
    win.state.gpu = [{ ...BUILT_IN, d: [GIB, 24 * GIB], p: 3 }, { ...RTX, d: [GIB, 8 * GIB], p: 99 }]
    for (const t of [0, 5_000, 5_000 + SYSTEM_CADENCE.tempMs]) await refreshAt(win, t)
    const { gpu, gpus, temp, power } = win.reader.snapshot()!
    assert.deepEqual([gpu?.name, gpu?.percent, temp, power], ['AMD Radeon(TM) Graphics', 3, undefined, { cpuW: null, gpuW: null, gpusW: 310 }])
    assert.deepEqual(gpus, [{ id: 1, percent: 99, name: RTX.n, vram: { used: GIB, total: 8 * GIB }, celsius: 84, watts: 310 }])
  })

  describe('which GPU is the first, when Windows says that one is in the processor', () => {
    const [IN_PROCESSOR, APART] = [0x23, 0x13]
    /** What is told of a processor's own with 4 GB kept for it, and of an NVIDIA one with these GB. Each reading has what
     *  kind each of them is. */
    const told = async (own: number, ...readings: (readonly [builtIn: unknown, other: unknown])[]) => {
      const win = nvidiaDesktop(['99, 84, 310, 1, 8192, NVIDIA GeForce RTX 3070, 00000000:01:00.0\n'])
      for (const [i, [builtIn, other]] of [readings[0]!, ...readings, readings.at(-1)!].entries()) {
        win.state.gpu = [{ ...BUILT_IN, d: [GIB, 4 * GIB], p: 3, t: builtIn }, { ...RTX, d: [GIB / 4, own * GIB], p: 99, t: other }]
        await refreshAt(win, i * SYSTEM_CADENCE.tempMs)
        // Each has its number once it is told of.
        win.reader.snapshot()
      }
      return win.reader.snapshot()!
    }
    const numbered = ({ gpu, gpus }: MacSystem): unknown[] => [gpu!, ...gpus!].map(({ name, id = 0 }) => [name, id])

    test('it is another that has memory of its own; and with none that has, or where Windows says nothing, the one with the most', async () => {
      for (const [builtIn, other, own, first, why] of [
        [IN_PROCESSOR, APART, 2, RTX.n, 'however much is kept for that one'],
        [IN_PROCESSOR, APART, 0.5, RTX.n, 'however little it has'],
        [IN_PROCESSOR, undefined, 2, RTX.n, 'though it does not say that it is not'],
        [IN_PROCESSOR, undefined, 0.5, BUILT_IN.n, 'which may be in the processor too'],
        [IN_PROCESSOR, IN_PROCESSOR, 2, BUILT_IN.n, 'both are'],
        [APART, APART, 2, BUILT_IN.n, 'neither is'],
        [undefined, undefined, 2, BUILT_IN.n, 'as ever'],
        [undefined, undefined, 16, RTX.n, 'as ever'],
        ['x', 0x40, 2, BUILT_IN.n, 'as ever']
      ] as const) assert.equal((await told(own, [builtIn, other])).gpu!.name, first, `${builtIn}, ${other} with ${own} GB: ${why}`)
    })

    test('its memory, its temperature and its watts are those that are told first', async () => {
      const { gpu, gpus, temp, power } = await told(2, [IN_PROCESSOR, APART])
      assert.deepEqual([gpu!.vram, temp!.gpuC, power], [{ used: GIB / 4, total: 2 * GIB }, 84, { cpuW: null, gpuW: 310 }])
      assert.deepEqual(gpus!.map(({ vram }) => vram), [{ used: GIB, total: 4 * GIB, reserved: true }])
    })

    test('when it is known only later another is the first from then on, and each goes on with its number', async () => {
      assert.deepEqual(numbered(await told(2, [undefined, undefined])), [[BUILT_IN.n, 0], [RTX.n, 1]])
      assert.deepEqual(numbered(await told(2, [undefined, undefined], [IN_PROCESSOR, APART])), [[RTX.n, 1], [BUILT_IN.n, 0]])
    })
  })

  test('none of NVIDIA: nvidia-smi is not run', async () => {
    const win = nvidiaDesktop(['99, 84\n'])
    win.state.gpu = [{ ...BUILT_IN, p: 3 }, { ...BUILT_IN, i: '0x00000000_0x0000c003', p: 9 }]
    for (const t of [0, 5_000, 5_000 + SYSTEM_CADENCE.tempMs]) await refreshAt(win, t)
    assert.deepEqual([win.reader.snapshot()!.gpus?.map(({ percent }) => percent), win.runs.length], [[9], 0])
  })

  test('four alike: each line of nvidia-smi goes to the one that is where it says, whatever order they come in', async () => {
    const places = [1, 0x21, 0x41, 0x61].map((bus) => bus * 32)
    const line = (bus: string, n: number): string => `1, ${40 + n}, ${100 + n}, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:${bus}:00.0\n`
    const win = nvidiaDesktop([line('61', 3) + line('01', 0) + line('41', 2) + line('21', 1)])
    win.state.gpu = places.map((b, n) => ({ ...RTX, i: `0x00000000_0x0000a00${n}`, b, p: 10 * n }))
    for (const t of [0, 5_000]) await refreshAt(win, t)
    const { gpu, gpus, temp, power } = win.reader.snapshot()!
    assert.equal(power!.gpusW, 406)
    assert.deepEqual([[gpu!.percent, temp!.gpuC, power!.gpuW], ...gpus!.map(({ percent, celsius, watts }) => [percent, celsius, watts])], [0, 1, 2, 3].map((n) => [10 * n, 40 + n, 100 + n]))
    // Windows does not say where one of them is: the line that is left could be of it, or of one that Windows does not list.
    win.state.gpu = places.map((b, n) => ({ ...RTX, i: `0x00000000_0x0000b00${n}`, b: n === 2 ? null : b, p: n }))
    for (const runs of [1, 2]) await refreshAt(win, 5_000 + runs * SYSTEM_CADENCE.tempMs)
    assert.deepEqual(win.reader.snapshot()!.gpus!.map(({ celsius }) => celsius), [41, undefined, 43])
  })

  test('one outside that is taken out goes with all that was known of it, and the one that is left is not taken for it', async () => {
    const win = nvidiaDesktop(['31, 52, 180, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n'])
    const told = async (t: number, gpu: unknown) => {
      win.state.gpu = gpu
      await refreshAt(win, t)
      const { gpu: first, gpus } = win.reader.snapshot()!
      return [first?.id ?? 0, first?.percent, gpus?.map(({ id, percent }) => [id, percent])]
    }
    await told(0, [RTX, BUILT_IN])
    assert.deepEqual(await told(5_000, [{ ...RTX, p: 31 }, { ...BUILT_IN, p: 4 }]), [0, 31, [[1, 4]]])
    assert.deepEqual(await told(40_000, [{ ...BUILT_IN, p: 5 }]), [1, 5, undefined])
    // Windows gives another id to what is plugged in, even if it is the same.
    assert.deepEqual(await told(80_000, [{ ...RTX, i: '0x00000000_0x0000f001', p: 8 }, { ...BUILT_IN, p: 6 }]), [2, 8, [[1, 6]]])
  })

  test('two of NVIDIA, and Windows says where neither is: the only line there is could be of either', async () => {
    const win = nvidiaDesktop(['31, 52, 180, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n'])
    win.state.gpu = [{ ...RTX, b: null, p: 31 }, { ...RTX, i: '0x00000000_0x0000a00f', b: null, p: 4 }]
    for (const t of [0, 5_000]) await refreshAt(win, t)
    const { gpus, temp, power } = win.reader.snapshot()!
    assert.deepEqual([win.runs.length, temp, power, gpus!.map(({ celsius, watts }) => [celsius, watts])], [1, undefined, undefined, [[undefined, undefined]]])
  })

  test('the only one is the first whatever Windows calls it: before it says so, and once its driver has started again', async () => {
    const win = nvidiaDesktop([null])
    const told: unknown[] = []
    for (const [n, gpu] of [{ p: 1 }, { ...RTX, p: 2 }, null, { ...RTX, i: '0x00000000_0x0000f001', p: 3 }].entries()) {
      win.state.gpu = gpu && [gpu]
      await refreshAt(win, n * SYSTEM_CADENCE.gpuMs)
      const { gpu: first, gpus } = win.reader.snapshot()!
      told.push([first?.id, first?.percent, gpus])
    }
    assert.deepEqual(told, [[undefined, 1, undefined], [undefined, 2, undefined], [undefined, 2, undefined], [undefined, 3, undefined]])
  })

  test('another GPU from now on, as one outside that is taken out: nothing is carried from the one before', async () => {
    const win = nvidiaDesktop(['31, 52, 180, 1, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0\n'])
    await refreshAt(win, 0)
    await refreshAt(win, 5_000)
    assert.deepEqual([win.reader.snapshot()!.gpu?.name, win.reader.snapshot()!.temp?.gpuC, win.reader.snapshot()!.power?.gpuW], [RTX.n, 52, 180])
    // The first answer about it has no use yet.
    win.state.gpu = [BUILT_IN]
    await refreshAt(win, SYSTEM_CADENCE.gpuMs)
    assert.deepEqual([win.reader.snapshot()!.gpu, win.reader.snapshot()!.temp, win.reader.snapshot()!.power], [null, undefined, undefined])
    win.state.gpu = null
    await refreshAt(win, 2 * SYSTEM_CADENCE.gpuMs)
    win.state.gpu = answer(BUILT_IN, 12)
    await refreshAt(win, 3 * SYSTEM_CADENCE.gpuMs)
    assert.deepEqual([win.reader.snapshot()!.gpu?.name, win.reader.snapshot()!.gpu?.percent], [BUILT_IN.n, 12])
  })

  test("nvidia-smi gets a ProgramFiles when the worker has none, as Orca's does; one there is kept", async () => {
    // Orca starts a worker with only a few variables, and NVML does not start without one of these.
    const win = nvidiaDesktop(['31, 52\n'])
    await win.reader.refresh()
    win.state.t = 5_000
    await win.reader.refresh()
    assert.equal(win.runs[0]!.env!.ProgramFiles, 'C:\\Program Files')
    assert.equal(win.runs[0]!.env!.SystemDrive, 'D:', 'the rest as it was')
    const orca = { PATH: 'C:\\Windows\\system32', SYSTEMDRIVE: 'C:', SystemRoot: 'C:\\WINDOWS', ELECTRON_RUN_AS_NODE: '1' }
    assert.deepEqual(nvidiaSmiEnv(orca), { ...orca, ProgramFiles: 'C:\\Program Files' })
    assert.deepEqual(nvidiaSmiEnv({ ...orca, PROGRAMFILES: '' }), { ...orca, ProgramFiles: 'C:\\Program Files' }, 'an empty one is none, and not left beside it')
    assert.deepEqual(nvidiaSmiEnv({ ...orca, ProgramW6432: 'E:\\Programs' }), { ...orca, ProgramW6432: 'E:\\Programs' })
    assert.deepEqual(nvidiaSmiEnv({ ...orca, programfiles: 'E:\\Programs' }), { ...orca, programfiles: 'E:\\Programs' }, 'in any case')
    assert.deepEqual(nvidiaSmiEnv({ ...orca, ProgramFiles: 'E:\\Programs', ProgramW6432: 'F:\\Programs' }).ProgramW6432, 'F:\\Programs', 'what is there is not changed')
  })

  test('nvidia-smi is never run on a laptop, nor where the battery is not known', async () => {
    for (const battery of [{ line: 1, flag: 8, pct: 70, secs: -1 }, { line: 255, flag: 255, pct: 100, secs: -1 }, null]) {
      const win = nvidiaDesktop(['40, 61\n'], { battery })
      for (let i = 0; i < 4; i++) await refreshAt(win, i * SYSTEM_CADENCE.batteryMs)
      assert.equal(win.runs.length, 0, JSON.stringify(battery))
    }
  })

  test('nvidia-smi: the Program Files copy where System32 has none; with neither, never again', async () => {
    assert.deepEqual(nvidiaSmiPaths({ SystemRoot: 'D:\\Win', ProgramW6432: 'E:\\Programs' }), ['D:\\Win\\System32\\nvidia-smi.exe', 'E:\\Programs\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'])
    const old = nvidiaDesktop(['missing', '20, 45\n'])
    await refreshAt(old, 0)
    await refreshAt(old, 5_000)
    assert.deepEqual(old.runs.map((r) => r.file), ['C:\\Windows\\System32\\nvidia-smi.exe', 'C:\\Program Files\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe'])
    assert.equal(old.reader.snapshot()!.temp?.gpuC, 45)
    const none = nvidiaDesktop(['missing'])
    for (let i = 0; i < 5; i++) await refreshAt(none, i * SYSTEM_CADENCE.tempMs + 5_000)
    assert.equal(none.runs.length, 2, 'each place tried once')
  })

  test('nvidia-smi that fails carries the last figure, and is asked less often after a few in a row', async () => {
    const win = nvidiaDesktop(['30, 55\n', null, null, null, null, '30, 58\n'])
    await refreshAt(win, 0)
    await refreshAt(win, 5_000)
    await refreshAt(win, 5_000 + SYSTEM_CADENCE.tempMs)
    assert.equal(win.reader.snapshot()!.temp?.gpuC, 55, 'carried')
    for (let i = 2; i <= NVIDIA_TRIES + 2; i++) await refreshAt(win, 5_000 + i * SYSTEM_CADENCE.tempMs)
    assert.equal(win.runs.length, 1 + NVIDIA_TRIES, 'after a few in a row, not on every cadence')
    assert.equal(win.reader.snapshot()!.temp, undefined, 'too old: gone')
    await refreshAt(win, 5_000 + NVIDIA_TRIES * SYSTEM_CADENCE.tempMs + NVIDIA_RETRY_MS)
    await refreshAt(win, 5_000 + NVIDIA_TRIES * SYSTEM_CADENCE.tempMs + 2 * NVIDIA_RETRY_MS)
    assert.equal(win.reader.snapshot()!.temp?.gpuC, 58, 'read again when it answers')
  })

  test('the CPU\'s watts: between two energy counts, with every reading; a computer without the meter is asked rarely', async () => {
    const win = fakeWindows()
    win.state.pow = { e: 1_000_000, t: 50_000 }
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.power, undefined, 'one count is no figure')
    // Five seconds on: 20,000 µWh more is 72 J, so 14.4 W.
    win.state.pow = { e: 1_020_000, t: 55_000 }
    await refreshAt(win, 5_000)
    assert.deepEqual(win.reader.snapshot()!.power, { cpuW: 14.4, gpuW: null })
    assert.equal(win.count('pow'), 2, 'with every reading')
    // No answer: the figure is carried with its age, then dropped.
    win.state.pow = null
    await refreshAt(win, 10_000)
    assert.deepEqual(win.reader.snapshot()!.power, { cpuW: 14.4, gpuW: null, ageMs: 5_000 })
    await refreshAt(win, 5_000 + SYSTEM_MAX_AGE.powerMs + 1)
    assert.equal(win.reader.snapshot()!.power, undefined)
    const none = fakeWindows()
    for (let i = 0; i < POWER_TRIES + 4; i += 1) await refreshAt(none, i * 5_000)
    assert.equal(none.count('pow'), POWER_TRIES, 'no meter: not asked with every reading')
    await refreshAt(none, (POWER_TRIES - 1) * 5_000 + POWER_RETRY_MS)
    assert.equal(none.count('pow'), POWER_TRIES + 1, 'asked again now and then')
  })

  test('while a panel shows this computer, the GPU is read every few seconds, and nvidia-smi is not started for it', async () => {
    const win = nvidiaDesktop(['31, 52, 180\r\n'])
    const at = async (t: number, watched: boolean): Promise<void> => {
      win.state.t = t
      await win.reader.refresh(onScreen(watched))
    }
    await at(0, true)
    await at(2_000, true)
    assert.deepEqual([win.count('gpu'), win.runs.length], [1, 1], 'not with every reading')
    await at(WATCHED_CADENCE_MS, true)
    await at(2 * WATCHED_CADENCE_MS, true)
    assert.deepEqual([win.count('gpu'), win.runs.length], [3, 1], 'nvidia-smi starts its driver library each run')
    await at(3 * WATCHED_CADENCE_MS, false)
    assert.equal(win.count('gpu'), 3, 'nobody is looking: back to its own cadence')
    await at(2 * WATCHED_CADENCE_MS + SYSTEM_CADENCE.gpuMs, false)
    assert.deepEqual([win.count('gpu'), win.runs.length], [4, 2])
  })

  test("the disk's traffic and the thermal zone go at the pace of a panel, never faster nor more than once a second; without one, as ever", async () => {
    for (const [every, most, least] of [[100, 60, 54], [500, 60, 48], [1_000, 61, 59], [2_000, 30, 24], [5_000, 12, 12], [10_000, 6, 6], [60_000, 3, 3], [undefined, 3, 3]] as const) {
      const win = fakeWindows()
      win.state.temp = { z: 330 }
      const times: Record<'disk' | 'temp' | 'gpu', number[]> = { disk: [], temp: [], gpu: [] }
      for (const t of readingTimes(0, 90_000, every)) {
        const before = [win.count('disk'), win.count('temp'), win.count('gpu')]
        win.state.t = t
        await win.reader.refresh({ every })
        if (win.count('disk') > before[0]!) times.disk.push(t)
        if (win.count('temp') > before[1]!) times.temp.push(t)
        if (win.count('gpu') > before[2]!) times.gpu.push(t)
      }
      const inMinute = times.disk.filter((t) => t >= 20_000 && t < 80_000).length
      assert.ok(inMinute <= most && inMinute >= least, `every ${every}: ${inMinute} times a minute`)
      if (every) assert.ok(Math.min(...gaps(times.disk), ...gaps(times.temp)) >= Math.min(20_000, every < 1_000 ? 1_000 : every * 0.75), `every ${every}: ${gaps(times.disk).slice(0, 8)}`)
      // The rest is read with the first reading there is after 5 s, and with each one when that is the pace.
      if (every && every <= 5_000) assert.ok(Math.max(...gaps(times.gpu)) < 5_100 + (every < 5_000 ? every : 0), `every ${every}: ${gaps(times.gpu)}`)
      // How full it is goes on at its own pace: an alert is sent by it.
      assert.equal(win.paths.length, 2, `every ${every}`)
    }
  })

  test('what this computer does not have is not asked for every second', async () => {
    for (const temp of [null, { z: 290 }]) {
      const win = fakeWindows()
      Object.assign(win.state, { temp, disk: null })
      for (const t of readingTimes(0, 60_000, 1_000)) {
        win.state.t = t
        await win.reader.refresh({ every: 1_000 })
      }
      assert.ok(win.count('temp') <= 12, `${win.count('temp')} times a minute`)
      assert.equal(win.count('disk'), 3)
    }
  })

  test('a disk that stops answering is asked as little as ever once the panel is closed', async () => {
    const win = fakeWindows()
    const read = async (times: readonly number[], every?: number): Promise<void> => {
      for (const t of times) {
        win.state.t = t
        await win.reader.refresh({ every })
      }
    }
    await read(readingTimes(0, 60_000, 1_000), 1_000)
    win.state.fail.add('disk')
    const before = win.count('disk')
    await read(readingTimes(60_000, 360_000))
    assert.ok(win.count('disk') - before <= 16, `${win.count('disk') - before} times in five minutes`)
  })

  test('what the disk moved in a moment is not told for long once the panel is closed', async () => {
    const win = fakeWindows()
    /** 200 MB in two seconds, just before the panel is closed, and nothing else. */
    const [from, to] = [58_000, 60_000]
    const movedAt = (t: number): number => (200e6 * Math.min(Math.max(t - from, 0), to - from)) / (to - from)
    let told = 0
    let last = 0
    for (const t of [...readingTimes(0, to, 2_000), ...readingTimes(to, 180_000)]) {
      win.state.t = t
      win.state.disk = { r: 10_000_000 + Math.round(movedAt(t)), w: 5_000_000 }
      await win.reader.refresh({ every: t <= to ? 2_000 : undefined })
      told += ((win.reader.snapshot()!.disk?.readBytesPerSec ?? 0) * (t - last)) / 1_000
      last = t
    }
    assert.ok(told >= 100e6 && told <= 600e6, `${Math.round(told / 1e6)} MB, and not ten times that`)
    // And then as ever.
    const before = win.count('disk')
    for (const t of readingTimes(180_000, 240_000)) {
      win.state.t = t
      await win.reader.refresh()
    }
    assert.ok(win.count('disk') - before <= 3)
  })

  describe('with a panel open, one nvidia-smi stays and says it at its pace', () => {
    const says = (celsius: number, watts = 200, bus = '01'): string => `31, ${celsius}, ${watts}, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:${bus}:00.0\r\n`
    function shownDesktop(answers: Parameters<typeof nvidiaDesktop>[0] = [says(40)], options: { battery?: unknown } = {}) {
      const win = nvidiaDesktop(answers, { ...options, stays: true })
      /** What is told of the GPU after a reading at `t`, and how old it is. */
      const at = async (t: number, every: number | null = 1_000): Promise<unknown[]> => {
        win.state.t = t
        const [runs, isThere] = [win.runs.length, win.running() !== undefined]
        await win.reader.refresh(every ? { every } : {})
        await flush()
        if (win.runs.length > runs) assert.ok(!isThere, 'never two at once')
        const { temp, power } = win.reader.snapshot()!
        return [temp?.gpuC ?? null, power?.gpuW ?? null, ...(temp?.ageMs ? [temp.ageMs] : [])]
      }
      return { ...win, at }
    }

    test('it is started once it is known that there is no battery and that nvidia-smi answers, and then no other is', async () => {
      const pc = shownDesktop()
      assert.deepEqual([await pc.at(0), pc.runs.length, pc.made.length], [[null, null], 0, 0])
      assert.deepEqual([await pc.at(1_000), pc.runs.length, pc.made.length], [[40, 200], 1, 0])
      await pc.at(2_000)
      assert.deepEqual(pc.made.map(({ at, file, every, env }) => [at, file, every, env.ProgramFiles]), [[2_000, 'C:\\Windows\\System32\\nvidia-smi.exe', 1_000, 'C:\\Program Files']])
      for (let t = 3_000; t <= 120_000; t += 1_000) {
        pc.running()!.says(says(40 + (t % 7), 100 + (t % 11)))
        assert.deepEqual(await pc.at(t), [40 + (t % 7), 100 + (t % 11), 1_000], 'as it was when its line came')
      }
      assert.deepEqual([pc.runs.length, pc.made.length], [1, 1])
    })

    test('closed, it ends with the next reading, and what it said last is told until it is asked again, as without a panel', async () => {
      const pc = shownDesktop()
      for (const t of [0, 1_000, 2_000, 3_000]) await pc.at(t)
      pc.running()!.says(says(66))
      await pc.at(4_000)
      assert.deepEqual(await pc.at(5_000, null), [66, 200, 2_000])
      assert.deepEqual([pc.staying.isThere, pc.made[0]!.smi.signals], [false, ['SIGKILL']])
      for (let t = 10_000; t < 34_000; t += 5_000) assert.equal((await pc.at(t, null))[0], 66)
      assert.equal(pc.runs.length, 1)
      assert.deepEqual([await pc.at(35_000, null), pc.runs.length], [[40, 200], 2])
      // As the plugin is turned off, at once.
      for (const t of [36_000, 37_000]) await pc.at(t)
      assert.ok(pc.staying.isThere)
      pc.staying.stop()
      await flush()
      for (const t of [50_000, 90_000]) await pc.at(t)
      assert.deepEqual([pc.staying.isThere, pc.made.length], [false, 2])
    })

    test('also while PowerShell takes long over a reading', async () => {
      const pc = shownDesktop()
      for (const t of [0, 1_000, 2_000]) await pc.at(t)
      let answer = (): void => undefined
      pc.state.slow = new Promise<void>((resolve) => (answer = resolve))
      pc.state.t = 3_000
      const slow = pc.reader.refresh({ every: 1_000 })
      pc.state.t = 8_000
      void pc.reader.refresh({})
      await flush()
      assert.equal(pc.staying.isThere, false)
      answer()
      await slow
    })

    test('none is started while one that is to answer is running', async () => {
      let answers = (_text: string): void => undefined
      const pc = shownDesktop([says(40), new Promise<string>((resolve) => (answers = resolve))])
      for (const t of [0, 5_000]) await pc.at(t, null)
      pc.state.t = 35_000
      const asked = pc.reader.refresh()
      await flush()
      assert.equal(pc.runs.length, 2)
      // The panel is opened just then.
      pc.state.t = 36_000
      void pc.reader.refresh({ every: 1_000 })
      await flush()
      assert.equal(pc.made.length, 0)
      answers(says(41))
      await asked
      await pc.at(37_000)
      assert.equal(pc.made.length, 1)
    })

    test('never with a battery, whenever it is known: late, or one that comes', async () => {
      const [NONE, SOME] = [{ line: 1, flag: 128, pct: 100, secs: -1 }, { line: 1, flag: 8, pct: 70, secs: -1 }]
      for (const battery of [SOME, null, { line: 255, flag: 255, pct: 100, secs: -1 }]) {
        const pc = shownDesktop(undefined, { battery })
        for (let t = 0; t < 180_000; t += 1_000) await pc.at(t)
        assert.deepEqual([pc.runs.length, pc.made.length], [0, 0], JSON.stringify(battery))
      }
      const late = shownDesktop(undefined, { battery: null })
      for (let t = 0; t < 60_000; t += 1_000) await late.at(t)
      late.state.bat = SOME
      for (let t = 60_000; t < 120_000; t += 1_000) await late.at(t)
      assert.deepEqual([late.runs.length, late.made.length], [0, 0])
      const comes = shownDesktop(undefined, { battery: NONE })
      for (let t = 0; t < 50_000; t += 1_000) {
        await comes.at(t)
        comes.running()?.says(says(50))
      }
      assert.ok(comes.staying.isThere)
      comes.state.bat = SOME
      while (comes.count('bat') < 2) {
        await comes.at((comes.state.t += 1_000))
        comes.running()!.says(says(50))
      }
      await comes.at((comes.state.t += 1_000))
      assert.equal(comes.staying.isThere, false)
      for (let t = 120_000; t < 300_000; t += 1_000) await comes.at(t)
      assert.deepEqual([comes.runs.length, comes.made.length], [1, 1])
    })

    test('silent, it is ended; nothing old is told as if it were of now, and one that is started for an answer gives it', async () => {
      const pc = shownDesktop([says(40), says(45), null])
      for (const t of [0, 1_000, 2_000]) await pc.at(t)
      pc.running()!.says(says(90, 400))
      const told: unknown[][] = []
      for (let t = 3_000; t <= 13_000; t += 1_000) told.push([t, ...(await pc.at(t))])
      assert.deepEqual(told.slice(0, 8).map(([t, celsius, , age]) => [t, celsius, age]), [3, 4, 5, 6, 7, 8, 9, 10].map((s) => [s * 1_000, 90, (s - 2) * 1_000]), 'until it is known not to come')
      assert.deepEqual(told.slice(8), [[11_000, null, null], [12_000, 45, 200], [13_000, 45, 200, 1_000]])
      // The next one dies at once each time, and nvidia-smi does not answer either.
      while (pc.made.length < 2) await pc.at((pc.state.t += 1_000))
      pc.running()!.ends()
      assert.deepEqual(await pc.at((pc.state.t += 1_000)), [null, null])
      const [from, before] = [pc.state.t, pc.made.length]
      while (pc.state.t < from + 600_000) {
        assert.deepEqual(await pc.at((pc.state.t += 1_000)), [null, null])
        pc.running()?.ends()
      }
      assert.ok(pc.made.length - before <= 6, `${pc.made.length - before} times in ten minutes`)
      // It works again.
      while (!pc.running()) await pc.at((pc.state.t += 1_000))
      pc.running()!.says(says(51))
      assert.deepEqual((await pc.at((pc.state.t += 500))).slice(0, 2), [51, 200])
    })

    test('it writes as often as the panel is drawn and no more than once a second, and is another when that changes', async () => {
      const pc = shownDesktop()
      await pc.at(0)
      let t = 0
      for (const [every, pace] of [[100, 1_000], [500, 1_000], [1_000, 1_000], [2_000, 2_000], [5_000, 5_000], [10_000, 10_000]] as const) {
        for (const end = t + 30_000; t < end; ) {
          await pc.at((t += 1_000), every)
          if (t % pace === 0) pc.running()?.says(says(50))
        }
        assert.equal(pc.made.at(-1)!.every, pace)
      }
      assert.equal(pc.made.length, 4)
      assert.ok(Math.min(...gaps(pc.made.map(({ at }) => at))) >= SMI_RESTART_MIN_MS)
    })

    test('it ends when the one of NVIDIA has gone, and there is none where nvidia-smi has never answered', async () => {
      const pc = shownDesktop()
      for (let t = 0; t < 10_000; t += 1_000) await pc.at(t)
      pc.state.gpu = answer(BUILT_IN, 4)
      for (let t = 10_000; t < 17_000; t += 1_000) await pc.at(t)
      assert.deepEqual([pc.staying.isThere, pc.made.length], [false, 1])
      for (const never of [null, 'missing', 'Failed to initialize NVML: Unknown Error\r\n'] as const) {
        const none = shownDesktop([never])
        for (let t = 0; t < 120_000; t += 1_000) await none.at(t)
        assert.equal(none.made.length, 0, String(never))
      }
    })

    test('each of several has its own, in whatever order they come and however late some do', async () => {
      const pc = shownDesktop([says(40, 100) + says(60, 300, '41')])
      pc.state.gpu = [{ ...RTX, p: 5 }, { ...RTX, i: '0x00000000_0x0000a00f', b: 0x41 * 32, p: 9 }]
      for (const t of [0, 1_000, 2_000]) await pc.at(t)
      const others = (): unknown => pc.reader.snapshot()!.gpus!.map(({ celsius, watts }) => [celsius, watts])
      pc.running()!.says(says(61, 310, '41'))
      assert.deepEqual([(await pc.at(3_000)).slice(0, 2), others(), pc.reader.snapshot()!.power!.gpusW], [[40, 100], [[61, 310]], 410])
      pc.running()!.says(says(62, 320, '41') + says(42, 110))
      assert.deepEqual([(await pc.at(4_000)).slice(0, 2), others()], [[42, 110], [[62, 320]]])
    })
  })

  test('at the pace of a panel that is slower than that, and what powers it as often while one shows another host', async () => {
    const win = fakeWindows()
    Object.assign(win.state, { temp: { z: 330 }, bat: { ...inUse(-1), rate: -9_000, ms: QUICK_MS } })
    const parts = ['gpu', 'temp', 'bat'] as const
    /** How many times each is read in a minute, a reading every 5 s. */
    const inMinute = async (watched: Watched): Promise<number[]> => {
      win.state.t += SYSTEM_CADENCE.batteryMs
      await win.reader.refresh(watched)
      const before = parts.map(win.count)
      for (let i = 0; i < 12; i += 1) {
        win.state.t += 5_000
        await win.reader.refresh(watched)
      }
      return parts.map((part, i) => win.count(part) - before[i]!)
    }
    assert.deepEqual(await inMinute({ every: 2_000, power: true }), [12, 12, 12])
    assert.deepEqual(await inMinute({ every: 10_000, power: true }), [6, 6, 12])
    assert.deepEqual(await inMinute({ power: true }), [2, 2, 12])
    assert.deepEqual(await inMinute({}), [2, 2, 1])
    win.state.bat = { ...inUse(-1), rate: -9_000, ms: QUICK_MS + 1 }
    assert.deepEqual((await inMinute({ every: 10_000, power: true }))[2], 1, 'one that is slow is asked as ever')
  })

  test('disk traffic and the GPU wait while optional work should', async () => {
    let heavy = false
    const win = fakeWindows({ heavyAllowed: () => heavy })
    await win.reader.refresh()
    assert.deepEqual(win.calls, ['net', 'mem', 'bat', 'vol'], 'the memory is not optional, nor the drives (no counters)')
    assert.equal(win.reader.snapshot()!.gpu, null)
    assert.equal(win.reader.snapshot()!.disk?.totalBytes, 1_024_000_000_000, 'space needs no request')
    heavy = true
    win.state.t = 5_000
    win.state.net = { n: 'Ethernet 2', rx: 2_000_000, tx: 60_000 }
    await win.reader.refresh()
    assert.deepEqual(win.calls, ['net', 'mem', 'bat', 'vol', 'nic', 'mem', 'disk', 'gpu', 'temp', 'pow', 'speed'])
  })

  test('the memory: read with every reading, carried with its age, then dropped', async () => {
    const win = fakeWindows()
    const gb = 2 ** 30
    ;(win.state as Record<string, unknown>).mem = { a: 70 * gb, c: 40 * gb, cl: 110 * gb, k: 50 * gb, pp: gb, np: gb / 2 }
    await win.reader.refresh()
    assert.deepEqual(win.reader.snapshot()!.winMemory, { available: 70 * gb, committed: 40 * gb, commitLimit: 110 * gb, cached: 50 * gb, pagedPool: gb, nonPagedPool: gb / 2 })
    win.state.fail.add('mem')
    win.state.t = 5_000
    await win.reader.refresh()
    assert.equal(win.reader.snapshot()!.winMemory?.ageMs, 5_000)
    win.state.t = 12_001
    assert.equal(win.reader.snapshot()!.winMemory, undefined)
    assert.equal(win.count('mem'), 2)
  })

  test('a refresh still running is joined; anything but Windows asks nothing', async () => {
    const win = fakeWindows()
    // What the sampler asks of a system reader, checked by the compiler.
    const reader: SystemReader = win.reader
    await Promise.all([reader.refresh(), reader.refresh()])
    assert.equal(win.count('net'), 1)
    const asked: string[] = []
    const mac = new WindowsSystemReader({ host: { request: async (command) => (asked.push(command), null) }, statfs: () => { throw new Error('must not run') }, platform: 'darwin' })
    await mac.refresh()
    assert.equal(mac.snapshot(), null)
    assert.deepEqual(asked, [])
  })

  test('a host that throws or answers nonsense, and a drive that cannot be read, give nothing rather than a guess', async () => {
    const throwing = new WindowsSystemReader({ host: { request: () => { throw new Error('gone') } }, mono: () => 0, statfs: () => { throw new Error('EIO') }, platform: 'win32', env: {} })
    await throwing.refresh()
    assert.deepEqual(throwing.snapshot(), { net: null, disk: null, gpu: null, battery: null })
    const rejecting = new WindowsSystemReader({ host: { request: () => Promise.reject(new Error('gone')) }, mono: () => 0, statfs: () => null, platform: 'win32', env: {} })
    await rejecting.refresh()
    assert.deepEqual(rejecting.snapshot(), { net: null, disk: null, gpu: null, battery: null })
    const nonsense = new WindowsSystemReader({ host: { request: async () => ({ n: ['x'], rx: 'many', r: {}, p: 'full', flag: 'on' }) }, mono: () => 0, statfs: () => ({ bsize: 0, blocks: 1, bavail: 0 }), platform: 'win32', env: {} })
    await nonsense.refresh()
    assert.deepEqual(nonsense.snapshot(), { net: null, disk: null, gpu: null, battery: null })
    const broken = new WindowsSystemReader({ host: { request: async () => null }, mono: () => 0, heavyAllowed: () => { throw new Error('no') }, statfs: () => null, platform: 'win32', env: {} })
    await broken.refresh()
    assert.equal(broken.snapshot()?.net, null)
  })
})
