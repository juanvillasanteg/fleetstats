// A Linux computer's network, disk, GPU and battery (src/linux-system.ts), with invented files: a
// map of paths stands in for /proc and /sys, and the clock only moves when told. No test reads
// this computer's own /proc or /sys.
import { execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { closeSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import os from 'node:os'
import { mock } from 'node:test'
import { fileURLToPath } from 'node:url'
import { afterEach, assert, describe, test } from 'orca/testing'
import {
  hwmonTemps,
  isCpuZone,
  isLinuxInterfaceName,
  isRuntimeSuspended,
  LINUX_SPACE_PATHS,
  LinuxSystemReader,
  listDir,
  NVIDIA_SMI_PATH,
  parseDiskstats,
  parseGpuBusyPercent,
  parseMilliC,
  parseHostEnergy,
  parsePowerSupplies,
  parseProcNetDev,
  parseProcNetIpv6Route,
  parseProcNetRoute,
  physicalDisks,
  type PowerSupply,
  readBytesBounded,
  readKernelLine,
  readTextBounded,
  REFRESH_DEADLINE_MS,
  HOST_ZONE_MIN_C,
  parseHostTemp,
  PROC_OSRELEASE_PATH,
  createWslHostTemp
} from '../src/linux-system.ts'
import { NVIDIA_SMI_ARGS, parseNvidiaSmi, pciPlace, StayingSmi } from '../src/nvidia-smi.ts'
import { FIXED_MS } from '../src/battery.ts'
import type { ExecFile } from '../src/mac-memory.ts'
import { biggestGpu } from '../src/gpus.ts'
import { SYSTEM_MAX_AGE } from '../src/held.ts'
import { heldTemp, QUICK_MS, SYSTEM_CADENCE, WATCHED_CADENCE_MS } from '../src/mac-system.ts'
import type { SystemReader, Watched } from '../src/sampler.ts'
import { answered, fixtureText, flush, gpuFiles, onScreen, readingTimes, smiStarter } from './helpers.ts'

const ROUTE_HEAD = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT'
const routeRow = (iface: string, destination = '00000000', flags = '0003', metric = 100, mask = '00000000'): string =>
  [iface, destination, '010200C0', flags, 0, 0, metric, mask, 0, 0, 0].join('\t').padEnd(127)
const routes = (...rows: string[]): string => [ROUTE_HEAD.padEnd(127), ...rows, ''].join('\n')

const ZEROS = '0'.repeat(32)
const route6Row = (iface: string, metric = '00000400', flags = '00000003', destination = ZEROS, prefix = '00'): string =>
  `${destination} ${prefix} ${ZEROS} 00 fe800000000000000000000000000001 ${metric} 00000002 00000000 ${flags} ${iface.padStart(8)}`

const NET_DEV_HEAD =
  'Inter-|   Receive                                                |  Transmit\n face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed\n'
const netDevRow = (iface: string, rx: number | string, tx: number | string): string => `${iface.padStart(6)}: ${rx}  6120    0    0    0     0          0        11 ${tx}  3018    0    0    0     0       0          0`
const netDev = (...rows: string[]): string => `${NET_DEV_HEAD}${rows.join('\n')}\n`

/** One /proc/diskstats row; `read` and `write` are sectors of 512 bytes. */
const diskRow = (name: string, read: number | string, write: number | string, major = 8): string =>
  `${String(major).padStart(4)} ${'0'.padStart(7)} ${name} 4123 12 ${read} 812 9112 220 ${write} 4120 0 3012 5123 0 0 0 0 30 14`

describe('parsers', () => {
  test('the IPv4 default route: up, all-zero destination and mask, the lowest metric', () => {
    // Wi-Fi is listed first, but the wired interface has the lower metric.
    assert.equal(parseProcNetRoute(fixtureText('linux-net-route.txt')), 'enp3s0')
    assert.equal(parseProcNetRoute(routes(routeRow('wlan0', '00000000', '0003', 600), routeRow('eth0', '00000000', '0003', 600))), 'wlan0', 'the first of equals')
    assert.equal(parseProcNetRoute(routes()), null, 'the header alone')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0', '000200C0', '0001', 100, '00FFFFFF'))), null, 'only a route to the local network')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0', '00000000', '0002'))), null, 'not up')
    assert.equal(parseProcNetRoute(routes(routeRow('*', '00000000', '0201'))), null, 'a route that rejects')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0', '00000000', '0001', 100, '000000FF'))), null, '0.0.0.0/8 is not the default')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0', '00000000', 'zz'))), null, 'flags out of shape')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0', '00000000', '0003', -1))), null, 'metric out of shape')
    // Any name the kernel allows: it is only matched against /proc/net/dev, never run or published
    // as it is (interfaceLabel shapes what is shown).
    assert.equal(parseProcNetRoute(routes(routeRow('9lives'))), '9lives')
    assert.equal(parseProcNetRoute(routes(routeRow('eth0;ls'))), 'eth0;ls')
    assert.equal(parseProcNetRoute(routes(routeRow('a/b'))), null, 'a name the kernel refuses')
    // A blackhole or throw route has no device: the table prints `*` for it, with flags that say
    // nothing of rejecting. It is no default route to read, even with the lowest metric.
    assert.equal(parseProcNetRoute(routes(routeRow('*', '00000000', '0001', 10), routeRow('eth0', '00000000', '0003', 100))), 'eth0')
    assert.equal(parseProcNetRoute(routes(routeRow('*', '00000000', '0001', 10))), null)
    assert.equal(parseProcNetRoute(routes(routeRow('sixteen-chars-xx'))), null, 'longer than the kernel keeps')
    assert.deepEqual(['eth0', '9lives', 'wl-p2', '.', '..', 'a:b', 'a b', ''].map(isLinuxInterfaceName), [true, true, true, false, false, false, false, false])
    assert.equal(parseProcNetRoute(routes(routeRow('eth0'), routeRow('tun0', '00000000', '0003', 50))), 'tun0')
    assert.equal(parseProcNetRoute('eth0 00000000 010200C0 0003'), null, 'a row cut short')
    assert.equal(parseProcNetRoute(42), null)
    assert.equal(parseProcNetRoute('x'.repeat(1024 * 1024 + 1)), null)
  })

  test('the IPv6 default route: hexadecimal metrics, and never the rejecting one on lo', () => {
    // enp3s0 has metric 0x100 (256), wlp2s0 0xc8 (200); lo's rejects everything.
    assert.equal(parseProcNetIpv6Route(fixtureText('linux-net-ipv6-route.txt')), 'wlp2s0')
    assert.equal(parseProcNetIpv6Route(route6Row('lo', 'ffffffff', '00200200')), null)
    assert.equal(parseProcNetIpv6Route(route6Row('lo', '00000001', '00000001')), null, 'lo is never the way out')
    assert.equal(parseProcNetIpv6Route(route6Row('eth0', '00000400', '00000003', '20010db8000100000000000000000000', '40')), null, 'not the default')
    assert.equal(parseProcNetIpv6Route(route6Row('eth0', '00000400', '00000003', ZEROS, '40')), null, 'all zeros, but a prefix of 64')
    assert.equal(parseProcNetIpv6Route(route6Row('eth0', '00000400', '00000000')), null, 'not up')
    assert.equal(parseProcNetIpv6Route(route6Row('', '00000400', '00000003')), null, 'no device')
    assert.equal(parseProcNetIpv6Route(route6Row('eth0', '1024', '00000003')), null, 'metric out of shape')
    assert.equal(parseProcNetIpv6Route(`${route6Row('eth0')}\n${route6Row('wg0', '00000032')}\n`), 'wg0')
    assert.equal(parseProcNetIpv6Route(null), null)
  })

  test('/proc/net/dev: bytes received are the 1st number of a row, bytes sent the 9th', () => {
    const text = fixtureText('linux-net-dev.txt')
    assert.deepEqual(parseProcNetDev(text, 'enp3s0'), { rx: 8_026_786_952, tx: 400_408_552 })
    assert.deepEqual(parseProcNetDev(text, 'lo'), { rx: 48_213_907, tx: 48_213_907 })
    assert.deepEqual(parseProcNetDev(text, 'br-3f9a1c2d4e5f'), { rx: 1_204, tx: 9_120 })
    assert.deepEqual(parseProcNetDev(text, 'wlp2s0'), { rx: 0, tx: 0 })
    assert.equal(parseProcNetDev(text, 'enp3'), null, 'the start of a name is not the name')
    assert.equal(parseProcNetDev(text, 'eth9'), null, 'another interface')
    // An old kernel leaves no space after the colon once the count is wide.
    assert.deepEqual(parseProcNetDev(`${NET_DEV_HEAD}  eth0:1234567890 100 0 0 0 0 0 0 987654321 90 0 0 0 0 0 0\n`, 'eth0'), { rx: 1_234_567_890, tx: 987_654_321 })
    assert.equal(parseProcNetDev(netDev(netDevRow('eth0', '5x', 6)), 'eth0'), null, 'not digits')
    assert.equal(parseProcNetDev(netDev(netDevRow('eth0', 9e20, 6)), 'eth0'), null, 'past a safe integer')
    assert.equal(parseProcNetDev(`${NET_DEV_HEAD}  eth0: 1 2 3 4\n`, 'eth0'), null, 'a row cut short')
    assert.equal(parseProcNetDev(undefined, 'eth0'), null)
  })

  test('whole physical disks: what /sys/block lists, less what only passes traffic on', () => {
    const listing = ['loop0', 'loop1', 'nvme0n1', 'sda', 'dm-0', 'zram0', 'sr0', 'md0']
    assert.deepEqual([...physicalDisks(listing)], ['nvme0n1', 'sda'])
    const kept = ['sda', 'sdaa', 'vda', 'xvda', 'mmcblk0', 'nvme1n1', 'nbd0', 'mtdblock0', 'pmem0']
    assert.deepEqual([...physicalDisks(kept)], kept)
    const left = ['loop12', 'ram15', 'zram1', 'dm-3', 'md127', 'md_d0', 'sr1', 'fd0', 'zd16', 'bcache0', 'drbd0', 'nvme0c0n1']
    assert.deepEqual([...physicalDisks(left)], [], 'none of these is a disk of its own')
    assert.deepEqual([...physicalDisks(['cciss!c0d0'])], ['cciss/c0d0'], 'as /proc/diskstats names it')
    assert.deepEqual([...physicalDisks(['../etc', '', 7, 'sd a', 'sdb'])], ['sdb'])
    assert.equal(physicalDisks(null).size, 0)
  })

  test('/proc/diskstats: sectors read are the 3rd figure, sectors written the 7th, 512 bytes each', () => {
    const text = fixtureText('linux-diskstats.txt')
    const stats = parseDiskstats(text, physicalDisks(['loop0', 'loop1', 'nvme0n1', 'sda', 'dm-0', 'zram0', 'sr0', 'md0']))!
    assert.deepEqual(
      [...stats.entries()],
      [
        ['nvme0n1', { read: 39_120_840 * 512, write: 71_220_480 * 512 }],
        ['sda', { read: 4_120_480 * 512, write: 204_120 * 512 }]
      ],
      'neither the partitions nor the LVM volume over the disk'
    )
    const set = new Set(['sda', 'sdb', 'sdc', 'sdd'])
    const odd = [diskRow('sda', 10, 20), diskRow('sda', 99, 99), diskRow('sdb', 'x', 20), '   8      32 sdc 1 2 3 4', diskRow('sdd', '9'.repeat(19), 1), 'garbage'].join('\n')
    assert.deepEqual([...parseDiskstats(odd, set)!.entries()], [['sda', { read: 5_120, write: 10_240 }]], 'a second row for a disk, and rows out of shape, are left out')
    assert.equal(parseDiskstats(text, new Set())!.size, 0)
    assert.equal(parseDiskstats(null, set), null)
  })

  test("AMD's GPU: one whole number from 0 to 100", () => {
    assert.equal(parseGpuBusyPercent('37\n'), 37)
    assert.equal(parseGpuBusyPercent('0\n'), 0)
    assert.equal(parseGpuBusyPercent('100'), 100)
    assert.equal(parseGpuBusyPercent('101\n'), null)
    assert.equal(parseGpuBusyPercent('-1\n'), null)
    assert.equal(parseGpuBusyPercent('12.5\n'), null)
    assert.equal(parseGpuBusyPercent(''), null)
    assert.equal(parseGpuBusyPercent(null), null)
  })

  test('nvidia-smi: a line for each GPU, and each figure by itself', () => {
    const MIB = 2 ** 20
    const NONE = { place: null, percent: null, tempC: null, watts: null, vram: null, name: null }
    assert.deepEqual(parseNvidiaSmi('17, 37.80, 212.40, 2100, 16376, NVIDIA GeForce RTX 4080, 00000000:01:00.0\r\n0, 40, 6, 10, 4096, NVIDIA T400, 00000000:41:00.0\r\n'), [
      { place: 32, percent: 17, tempC: 38, watts: 212.4, vram: { used: 2100 * MIB, total: 16376 * MIB }, name: 'NVIDIA GeForce RTX 4080' },
      { place: 0x41 * 32, percent: 0, tempC: 40, watts: 6, vram: { used: 10 * MIB, total: 4096 * MIB }, name: 'NVIDIA T400' }
    ])
    assert.deepEqual(parseNvidiaSmi('[N/A], [Not Supported], [N/A], [N/A], [N/A], NVIDIA GB10, 0000000F:01:00.0\n'), [{ ...NONE, place: (0xf * 256 + 1) * 32, name: 'NVIDIA GB10' }], "one that shares the computer's memory reports none")
    assert.deepEqual(parseNvidiaSmi('250, 200, 99999, 5000, 4096, [Unknown Error], here\n9\n'), [{ ...NONE, percent: 9 }], 'more than there can be, and more memory in use than there is')
    assert.deepEqual(parseNvidiaSmi('12 %\n'), [], 'not the format asked for')
    assert.deepEqual(parseNvidiaSmi('45, 50, 3, 4, 5, 6, 7, 8\n'), [])
    assert.deepEqual(parseNvidiaSmi("NVIDIA-SMI has failed because it couldn't communicate with the NVIDIA driver.\n"), [])
    assert.deepEqual(parseNvidiaSmi(7), [])
  })

  test('where a GPU is on the PCI bus, however long its domain is written', () => {
    assert.equal(pciPlace('0000:01:00.0'), 32)
    assert.equal(pciPlace('00000000:01:00.0'), 32)
    assert.equal(pciPlace('0001:C1:1F.0'), (256 + 0xc1) * 32 + 0x1f)
    assert.notEqual(pciPlace('0000:00:05.0'), pciPlace('0000:00:06.0'), "a virtual machine's are often on one bus")
    for (const other of ['0', '01:00.0', '0000:01:00', '']) assert.equal(pciPlace(other), null, other)
  })

  test('the biggest GPU is the one with the most memory of its own, and the first of two alike', () => {
    const [small, big, twin] = [{ own: 2, id: 'a' }, { own: 8, id: 'b' }, { own: 8, id: 'c' }]
    assert.equal(biggestGpu([small, big, twin]), big)
    assert.equal(biggestGpu([twin, big, small]), twin)
    assert.equal(biggestGpu([]), null)
  })

  test('hwmon: the CPU package or die, the GPU edge; millidegrees in range', () => {
    assert.equal(parseMilliC('45000\n'), 45)
    assert.equal(parseMilliC('-5000'), null)
    assert.equal(parseMilliC('200000'), null)
    assert.equal(parseMilliC('hot'), null)
    const core = (label: string | null, c: number) => ({ label, milli: `${c * 1000}\n` })
    assert.deepEqual(hwmonTemps([{ name: 'coretemp\n', inputs: [core('Package id 0', 58), core('Core 0', 66), core('Core 1', 52)] }]), { cpuC: 58, gpuC: null }, "Intel's package, as its own tools show")
    assert.deepEqual(hwmonTemps([{ name: 'coretemp', inputs: [core('Core 0', 66), core('Core 1', 52)] }]), { cpuC: 66, gpuC: null }, 'no package: the hottest core')
    assert.deepEqual(hwmonTemps([{ name: 'k10temp', inputs: [core('Tctl', 71), core('Tccd1', 60)] }]), { cpuC: 71, gpuC: null })
    assert.deepEqual(hwmonTemps([{ name: 'k10temp', inputs: [core('Tctl', 81), core('Tdie', 71)] }]), { cpuC: 71, gpuC: null }, 'Tdie before Tctl, which may be offset')
    assert.deepEqual(hwmonTemps([{ name: 'k10temp', inputs: [core('Tctl', 60), core('Tccd1', 75)] }]), { cpuC: 60, gpuC: null }, 'Tctl before a CCD, as AMD\'s own tools show it')
    assert.deepEqual(hwmonTemps([{ name: 'k10temp', inputs: [core('Tccd1', 63), core('Tccd2', 66)] }]), { cpuC: 66, gpuC: null }, 'neither: the hottest')
    assert.deepEqual(hwmonTemps([{ name: 'cpu_thermal', inputs: [core(null, 49)] }]), { cpuC: 49, gpuC: null }, 'a Raspberry Pi')
    assert.deepEqual(hwmonTemps([{ name: 'cpu_thermal', inputs: [core(null, 12)] }]), { cpuC: 12, gpuC: null }, 'a cold one: only an Apple sensor under 10 °C is off')
    assert.deepEqual(
      hwmonTemps(['soc_thermal', 'bigcore0_thermal', 'bigcore2_thermal', 'littlecore_thermal', 'center_thermal', 'gpu_thermal', 'npu_thermal'].map((name, i) => ({ name, inputs: [core(null, 40 + i)] }))),
      { cpuC: 43, gpuC: 45 },
      "a Rockchip RK3588's zones: its cores' and its GPU's, not the NPU's or the centre's"
    )
    assert.deepEqual(
      hwmonTemps(['aoss0_thermal', 'cpu0_0_top_thermal', 'cpu2_3_btm_thermal', 'cpuss1_top_thermal', 'gpuss_0_thermal', 'gpuss_7_thermal', 'nsp0_thermal', 'mem_thermal', 'camera0_thermal'].map((name, i) => ({ name, inputs: [core(null, 40 + i)] }))),
      { cpuC: 43, gpuC: 45 },
      "a Snapdragon X's zones: its cores', what they share and its GPU's, and nothing else's"
    )
    for (const zone of ['cpu0-thermal', 'cpu3-top-thermal', 'cpu7-middle-thermal', 'cpu7-bottom-thermal', 'cpu0-1-thermal', 'cpuss0-thermal']) assert.equal(isCpuZone(zone), true, `another Snapdragon's ${zone}`)
    for (const zone of ['cdsp0-thermal', 'camss-0-thermal', 'gpuss-0-thermal', 'gpu-top-thermal', 'cpu-board-thermal']) assert.equal(isCpuZone(zone), false, zone)
    assert.deepEqual(hwmonTemps([{ name: 'amdgpu', inputs: [core('edge', 55), core('junction', 70), core('mem', 60)] }, { name: 'nouveau', inputs: [core(null, 41)] }]), { cpuC: null, gpuC: 55 })
    assert.deepEqual(hwmonTemps([{ name: 'nvme', inputs: [core('Composite', 40)] }, { name: 'acpitz', inputs: [core(null, 27)] }]), { cpuC: null, gpuC: null }, 'not a CPU or a GPU')
    assert.equal(isCpuZone('x86_pkg_temp\n'), true)
    assert.equal(isCpuZone('acpitz\n'), false)
    assert.equal(isCpuZone('cpu-thermal\n'), true)
    assert.equal(isCpuZone('bigcore0-thermal'), true)
    assert.equal(isCpuZone('gpu-thermal'), false)
    assert.equal(isCpuZone(null), false)
    assert.equal(isRuntimeSuspended('suspended\n'), true)
    assert.equal(isRuntimeSuspended('suspending\n'), true)
    assert.equal(isRuntimeSuspended('active\n'), false)
    assert.equal(isRuntimeSuspended('unsupported\n'), false)
    assert.equal(isRuntimeSuspended(null), false, 'a status that cannot be read is not "asleep"')
  })
})

const AC = (online: 0 | 1): PowerSupply => ({ type: 'Mains\n', online: `${online}\n` })
const MOUSE: PowerSupply = { type: 'Battery\n', scope: 'Device\n' }
/** A laptop battery that counts in energy: 50 Wh when full. Figures are µWh and µW. */
const bat = (status: string, capacity: number | string, energyNow: number, powerNow: number | string, more: PowerSupply = {}): PowerSupply => ({
  type: 'Battery\n',
  scope: null,
  present: '1\n',
  status: `${status}\n`,
  capacity: `${capacity}\n`,
  energy_now: `${energyNow}\n`,
  energy_full: '50000000\n',
  power_now: `${powerNow}\n`,
  charge_now: null,
  charge_full: null,
  current_now: null,
  ...more
})

describe('power supplies', () => {
  test('a laptop on battery: charge, state, and time left from energy over power', () => {
    assert.deepEqual(parsePowerSupplies([AC(0), bat('Discharging', 71, 35_500_000, 10_000_000)]), {
      present: true,
      percent: 71,
      state: 'discharging',
      source: 'battery',
      minutesRemaining: 213,
      watts: -10
    })
    // Some drivers sign the power drawn while discharging.
    assert.equal(parsePowerSupplies([AC(0), bat('Discharging', 71, 35_500_000, '-10000000')]).minutesRemaining, 213)
  })

  test('a laptop charging: time until full from what is missing over power', () => {
    assert.deepEqual(parsePowerSupplies([AC(1), bat('Charging', 80, 40_000_000, 20_000_000)]), {
      present: true,
      percent: 80,
      state: 'charging',
      source: 'ac',
      minutesRemaining: 30,
      watts: 20
    })
    assert.equal(parsePowerSupplies([{ type: 'USB\n', online: '1\n' }, bat('Charging', 80, 40_000_000, 20_000_000)]).source, 'ac', 'a USB-C charger')
    assert.equal(parsePowerSupplies([{ type: 'USB_PD\n', online: '2\n' }, bat('Charging', 80, 40_000_000, 20_000_000)]).source, 'ac', 'a negotiated supply is online as 2')
    assert.equal(parsePowerSupplies([{ type: 'UPS\n', online: '1\n' }, bat('Charging', 80, 40_000_000, 20_000_000)]).source, null, 'a type that is not external power')
  })

  test('charged, held below full, and a status the kernel does not know', () => {
    assert.deepEqual(parsePowerSupplies([AC(1), bat('Full', 100, 50_000_000, 0)]), { present: true, percent: 100, state: 'charged', source: 'ac', minutesRemaining: null, watts: 0 })
    assert.deepEqual(parsePowerSupplies([AC(1), bat('Not charging', 80, 40_000_000, 0)]), { present: true, percent: 80, state: 'not-charging', source: 'ac', minutesRemaining: null, watts: 0 })
    assert.deepEqual(parsePowerSupplies([AC(1), bat('Unknown', 80, 40_000_000, 0)]), { present: true, percent: 80, state: null, source: 'ac', minutesRemaining: null })
    assert.equal(parsePowerSupplies([bat('Levitating', 80, 40_000_000, 5_000_000)]).state, null)
    assert.equal(parsePowerSupplies([bat('constructor', 80, 40_000_000, 5_000_000)]).state, null)
    assert.equal(parsePowerSupplies([bat('Full', 100, 50_000_000, 0)]).source, null, 'no charger listed and nothing discharging: not known')
  })

  test('a battery that counts in charge: µAh over µA', () => {
    const coulomb: PowerSupply = { type: 'Battery', status: 'Discharging', capacity: '50', charge_now: '3000000', charge_full: '6000000', current_now: '1500000' }
    assert.deepEqual(parsePowerSupplies([coulomb]), { present: true, percent: 50, state: 'discharging', source: 'battery', minutesRemaining: 120 })
    assert.equal(parsePowerSupplies([{ ...coulomb, status: 'Charging' }, AC(1)]).minutesRemaining, 120)
    assert.equal(parsePowerSupplies([{ ...coulomb, capacity: null }]).percent, 50, 'no capacity file: what it holds of what it can hold')
  })

  test('the watts: from the power, or the current by the voltage, and which way by its state', () => {
    const watts = (...supplies: PowerSupply[]) => parsePowerSupplies(supplies).watts
    const coulomb: PowerSupply = { type: 'Battery', status: 'Discharging', capacity: '50', current_now: '1250000', voltage_now: '11200000' }
    assert.equal(watts(coulomb), -14)
    assert.equal(watts({ ...coulomb, current_now: '-1250000' }), -14, 'some drivers sign it')
    assert.equal(watts({ ...coulomb, status: 'Charging' }, AC(1)), 14)
    assert.equal(watts({ ...coulomb, voltage_now: null }), undefined)
    assert.equal(watts({ ...coulomb, power_now: '9000000' }), -9, 'what is measured comes before what is worked out')
    assert.equal(watts(bat('Discharging', 71, 35_500_000, 0)), undefined, 'in use, and nothing goes out of it')
    assert.equal(watts(AC(1), bat('Not charging', 80, 40_000_000, 9_000_000)), undefined, 'it does not say which way')
  })

  test('one that a virtual machine makes up has the charge, the state and the time of the real one, and neither its watts nor what it holds', () => {
    // As WSL has it: of 4 Wh whatever the real one holds, and emptying in proportion.
    const real = bat('Discharging', 75, 3_000_000, 1_200_000, { energy_full: '4000000\n', energy_full_design: '4000000\n', cycle_count: '3\n' })
    const told = { present: true, percent: 75, state: 'discharging', source: 'battery', minutesRemaining: 150 }
    for (const [manufacturer, model_name] of [['Microsoft', 'Hyper-V Virtual Battery'], [null, 'VMware Virtual Battery'], ['Virtual Battery 0', 'VB0000'], ['innotek', '1']]) {
      assert.deepEqual(parsePowerSupplies([AC(0), { ...real, manufacturer, model_name }]), told, `${manufacturer} ${model_name}`)
    }
    for (const [manufacturer, model_name] of [['Microsoft', 'M1287768'], ['EXAMPLE', 'DELL 0VIRTUALX'], [null, null]]) {
      assert.deepEqual(parsePowerSupplies([AC(0), { ...real, manufacturer, model_name }]), { ...told, watts: -1.2, wear: { capacity: { now: 4, new: 4, unit: 'Wh' }, cycles: [3] } }, `${manufacturer} ${model_name}`)
    }
  })

  test('plugged in and still running down', () => {
    const { state, source, watts, minutesRemaining } = parsePowerSupplies([AC(1), bat('Discharging', 71, 35_500_000, 8_000_000)])
    assert.deepEqual([state, source, watts, minutesRemaining], ['discharging', 'ac', -8, 266])
  })

  test('how worn it is, in Wh when the voltage it is made for is known', () => {
    const wear = (...supplies: PowerSupply[]) => parsePowerSupplies(supplies).wear
    const own = bat('Full', 100, 46_200_000, 0, { energy_full: '46200000\n', energy_full_design: '57000000\n', cycle_count: '193\n' })
    assert.deepEqual(wear(AC(1), own), { capacity: { now: 46.2, new: 57, unit: 'Wh' }, cycles: [193] })
    const charge: PowerSupply = { type: 'Battery', status: 'Full', charge_full: '4100000', charge_full_design: '5000000', cycle_count: '0' }
    assert.deepEqual(wear({ ...charge, voltage_min_design: '11400000' }), { capacity: { now: 46.7, new: 57, unit: 'Wh' } })
    assert.deepEqual(wear(charge), { capacity: { now: 4_100, new: 5_000, unit: 'mAh' } })
    assert.deepEqual(wear(own, { ...charge, voltage_min_design: '11400000', cycle_count: '45' }), { capacity: { now: 92.9, new: 114, unit: 'Wh' }, cycles: [193, 45] }, 'two of them, each in its own unit')
    assert.deepEqual(wear(charge, charge), undefined, 'charge at two voltages that are not known does not add up')
    assert.deepEqual(wear({ ...own, energy_full_design: null, cycle_count: '-1\n' }), undefined)
    assert.equal('wear' in parsePowerSupplies([bat('Full', 100, 50_000_000, 0)]), false)
  })

  test('two batteries: one that takes and one that waits, and nothing when it is not known of one', () => {
    const [one, other] = [bat('Charging', 40, 20_000_000, 15_000_000), bat('Unknown', 90, 45_000_000, 0)]
    assert.equal(parsePowerSupplies([AC(1), one, other]).watts, 15)
    assert.equal(parsePowerSupplies([AC(0), { ...one, status: 'Discharging' }, { ...one, status: 'Discharging', power_now: '6000000' }]).watts, -21)
    assert.equal(parsePowerSupplies([AC(1), one, { ...other, power_now: null }]).watts, undefined)
    const { state, watts } = parsePowerSupplies([AC(1), one, { ...other, status: 'Discharging', power_now: '6000000' }])
    assert.deepEqual([state, watts], ['discharging', undefined], 'one gives what the other takes')
  })

  test('neither a UPS nor what a mouse has is of the computer', () => {
    const ups = { ...bat('Discharging', 71, 35_500_000, 10_000_000), type: 'UPS\n' }
    for (const other of [ups, { ...ups, type: 'Battery\n', scope: 'Device\n' }]) {
      assert.equal(parsePowerSupplies([other]).present, false)
      assert.equal(parsePowerSupplies([other, AC(1), bat('Charging', 80, 40_000_000, 20_000_000)]).watts, 20)
    }
  })

  test('time left only when it is an estimate', () => {
    const minutes = (supply: PowerSupply) => parsePowerSupplies([supply]).minutesRemaining
    assert.equal(minutes(bat('Discharging', 71, 35_500_000, 0)), null, 'no power figure yet')
    assert.equal(minutes(bat('Discharging', 71, 35_500_000, 'lots')), null)
    assert.equal(minutes(bat('Discharging', 71, 35_500_000, 5_000)), null, '7,100 hours is no estimate')
    assert.equal(minutes(bat('Discharging', 71, 35_500_000, 355_060)), 5_999, 'a hair under 100 hours')
    assert.equal(minutes(bat('Discharging', 0, 1_000, 10_000_000)), null, 'under half a minute')
    assert.equal(minutes(bat('Charging', 100, 50_000_000, 5_000_000)), null, 'nothing left to charge')
    assert.equal(minutes(bat('Charging', 80, 40_000_000, 20_000_000, { energy_full: null })), null, 'charging needs the full figure')
    assert.equal(minutes(bat('Discharging', 71, 35_500_000, 10_000_000, { energy_full: null })), 213, 'discharging does not')
    assert.equal(minutes(bat('Full', 100, 50_000_000, 10_000_000)), null, 'neither charging nor discharging')
  })

  test('figures out of shape are left out, not guessed', () => {
    assert.equal(parsePowerSupplies([bat('Discharging', 171, 35_500_000, 10_000_000)]).percent, null)
    assert.equal(parsePowerSupplies([bat('Discharging', '-5', 35_500_000, 10_000_000)]).percent, null)
    assert.equal(parsePowerSupplies([bat('Discharging', 'high', 35_500_000, 10_000_000)]).percent, null)
    const noCapacity = (now: number) => parsePowerSupplies([bat('Discharging', 0, now, 10_000_000, { capacity: null })]).percent
    assert.equal(noCapacity(25_000_000), 50)
    assert.equal(noCapacity(51_000_000), 100, 'a little over its last full charge is full')
    assert.equal(noCapacity(80_000_000), null, 'far over it, the figures are wrong')
    assert.deepEqual(parsePowerSupplies([{ type: 'x'.repeat(100) }, { type: 7 as unknown as string }, {}]), { present: false, percent: null, state: null, source: null, minutesRemaining: null })
  })

  test('a desktop: no battery of its own, whatever its mouse has', () => {
    const none = { present: false, percent: null, state: null, minutesRemaining: null }
    assert.deepEqual(parsePowerSupplies([]), { ...none, source: null })
    assert.deepEqual(parsePowerSupplies([MOUSE, { ...MOUSE, status: 'Discharging', capacity: '40' }]), { ...none, source: null }, 'a mouse running down is not this computer on battery')
    assert.deepEqual(parsePowerSupplies([AC(1), MOUSE]), { ...none, source: 'ac' })
    assert.deepEqual(parsePowerSupplies([AC(1), bat('Unknown', 0, 0, 0, { present: '0\n' })]), { ...none, source: 'ac' }, 'an empty battery bay')
  })

  test('two batteries are given as one', () => {
    // The first is kept full while the second runs down: 50 + 20 of 100 Wh, 10 W drawn.
    const both = [bat('Unknown', 100, 50_000_000, 0), bat('Discharging', 40, 20_000_000, 10_000_000), AC(0)]
    assert.deepEqual(parsePowerSupplies(both), { present: true, percent: 70, state: 'discharging', source: 'battery', minutesRemaining: 420, watts: -10 })
    const charging = [bat('Full', 100, 50_000_000, 0), bat('Charging', 40, 20_000_000, 15_000_000), AC(1)]
    assert.deepEqual(parsePowerSupplies(charging), { present: true, percent: 70, state: 'charging', source: 'ac', minutesRemaining: 120, watts: 15 })
    assert.equal(parsePowerSupplies([bat('Full', 100, 50_000_000, 0), bat('Full', 100, 50_000_000, 0)]).state, 'charged')
    assert.equal(parsePowerSupplies([bat('Full', 100, 50_000_000, 0), bat('Not charging', 80, 40_000_000, 0)]).state, 'not-charging')
    assert.equal(parsePowerSupplies([bat('Full', 100, 50_000_000, 0), bat('Unknown', 80, 40_000_000, 0)]).state, null, 'one of them says nothing')
    const mixed = [bat('Discharging', 40, 20_000_000, 10_000_000), { type: 'Battery', status: 'Unknown', capacity: '90', charge_now: '1', charge_full: '2', current_now: '0' }]
    assert.deepEqual([parsePowerSupplies(mixed).percent, parsePowerSupplies(mixed).minutesRemaining], [null, null], 'energy and charge do not add up')
  })
})

/** A scripted Linux computer: the text of each file now, and a clock that only moves when told.
 *  A directory's listing is the next path segment of every file under it, unless one is given. */
/** A child process as createWslHostTemp uses one: what was written to it, and its output to emit. */
class FakeChild extends EventEmitter {
  written: string[] = []
  killed = false
  stdin = Object.assign(new EventEmitter(), { write: (text: string) => this.written.push(text) })
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined })
  stderr = { resume: () => undefined }
  kill(): void {
    this.killed = true
  }
}

function fakeLinux({ stays = false, ...options }: { platform?: string; heavyAllowed?: () => boolean; isRemote?: boolean; stays?: boolean } = {}) {
  const files = new Map<string, string>()
  const dirs = new Map<string, string[]>()
  const state = { t: 0, smi: '55\n' as string | null, host: null as string | null, hostAsks: 0, hostQuestions: [] as string[], smiTakesMs: 0, batteryTakesMs: 0, /** Those of nvidia-smi started for an answer with one that stays still there. */ both: 0, /** One that is started does not answer until then. */ slow: null as Promise<void> | null, reads: [] as string[], lists: [] as string[], runs: [] as string[][], space: { bsize: 4096, blocks: 250_000_000, bavail: 100_000_000 } as { bsize: number; blocks: number; bavail: number } | null }
  const readFile = async (path: string): Promise<string | null> => {
    state.reads.push(path)
    if (path === '/sys/class/power_supply/BAT0/status') state.t += state.batteryTakesMs
    return files.get(path) ?? null
  }
  const readDir = async (path: string): Promise<string[] | null> => {
    state.lists.push(path)
    const given = dirs.get(path)
    if (given) return [...given]
    const names = new Set<string>()
    for (const file of files.keys()) if (file.startsWith(`${path}/`)) names.add(file.slice(path.length + 1).split('/')[0]!)
    return names.size > 0 ? [...names] : null
  }
  const program = smiStarter(() => state.t)
  const staying = new StayingSmi({ start: program.start, mono: () => state.t })
  const exec: ExecFile = async (file, args) => {
    if (program.running()) state.both += 1
    state.runs.push([file, ...args])
    state.t += state.smiTakesMs
    await state.slow
    return state.smi === null ? { error: Object.assign(new Error('failed'), { code: 9 }), stdout: '' } : { error: null, stdout: state.smi }
  }
  const hostTemp = async (question?: string): Promise<string | null> => {
    state.hostAsks += 1
    state.hostQuestions.push(question ?? 'temp')
    return state.host
  }
  const reader = new LinuxSystemReader({ readFile, readDir, exec, hostTemp, mono: () => state.t, statfs: () => state.space, platform: 'linux', ...options, ...(stays && { staying }) })
  const supply = (name: string, attributes: PowerSupply): void => {
    for (const [file, text] of Object.entries(attributes)) {
      if (typeof text === 'string') files.set(`/sys/class/power_supply/${name}/${file}`, text)
      else files.delete(`/sys/class/power_supply/${name}/${file}`)
    }
  }
  const readsOf = (path: string): number => state.reads.filter((p) => p === path).length
  return { ...program, staying, state, files, dirs, reader, supply, readsOf }
}

/** A laptop: wired default route, one NVMe disk under an LVM volume, an AMD GPU, on its charger. */
function laptop(options: { platform?: string; heavyAllowed?: () => boolean } = {}) {
  const pc = fakeLinux(options)
  const net = { iface: 'enp3s0', rx: 1_000_000, tx: 50_000 }
  const disk = { read: 20_000, write: 10_000 }
  const write = (): void => {
    pc.files.set('/proc/net/route', routes(routeRow(net.iface)))
    pc.files.set('/proc/net/dev', netDev(netDevRow('lo', 77, 77), netDevRow(net.iface, net.rx, net.tx)))
    // The LVM volume repeats the disk's traffic, and must not be counted with it.
    pc.files.set('/proc/diskstats', [diskRow('loop0', 5, 0, 7), diskRow('nvme0n1', disk.read, disk.write, 259), diskRow('nvme0n1p2', disk.read, disk.write, 259), diskRow('dm-0', disk.read, disk.write, 253)].join('\n'))
  }
  write()
  pc.dirs.set('/sys/block', ['loop0', 'nvme0n1', 'dm-0'])
  pc.files.set('/sys/class/drm/version', 'drm 1.1.0 20060810\n')
  pc.files.set('/sys/class/drm/card0-DP-1/status', 'connected\n')
  pc.files.set('/sys/class/drm/renderD128/dev', '226:128\n')
  pc.files.set('/sys/class/drm/card0/device/power/runtime_status', 'active\n')
  pc.files.set('/sys/class/drm/card0/device/gpu_busy_percent', '20\n')
  pc.supply('AC', AC(1))
  pc.supply('BAT0', bat('Charging', 70, 35_000_000, 15_000_000))
  return { ...pc, net, disk, write }
}

describe('LinuxSystemReader', () => {
  afterEach(() => mock.timers.reset())

  test('readings closer than half a second keep the last network rate, and measure over the whole time', async () => {
    const pc = laptop()
    await pc.reader.refresh()
    pc.state.t = 1_000
    pc.net.rx += 100_000
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, 100_000)
    // A panel asking every 200 ms: no rate can be measured over that, so the last one stands.
    for (const t of [1_200, 1_400]) {
      pc.state.t = t
      pc.net.rx += 40_000
      pc.write()
      await pc.reader.refresh()
      assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, 100_000)
    }
    pc.state.t = 1_600
    pc.net.rx += 40_000
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, 200_000, '120 kB in the 600 ms since the last rate')
  })

  test('rates from counters between readings; the first reading has none', async () => {
    const pc = laptop()
    await pc.reader.refresh()
    const first = pc.reader.snapshot()!
    assert.deepEqual(first.net, { iface: 'enp3s0', rxBytesPerSec: null, txBytesPerSec: null })
    assert.equal(first.disk?.readBytesPerSec, null)
    assert.equal(first.disk?.totalBytes, 1_024_000_000_000)
    assert.equal(first.disk?.usedBytes, 614_400_000_000)
    assert.deepEqual(first.gpu, { percent: 20 })
    assert.deepEqual(first.battery, { present: true, percent: 70, state: 'charging', source: 'ac', minutesRemaining: 60, watts: 15 })
    pc.state.t = 5_000
    pc.net.rx += 2_500_000
    pc.net.tx += 500_000
    pc.write()
    await pc.reader.refresh()
    const second = pc.reader.snapshot()!
    assert.deepEqual([second.net?.rxBytesPerSec, second.net?.txBytesPerSec], [500_000, 100_000])
    assert.equal(second.net?.ageMs, undefined, 'just read')
    // The slow parts were not read again: they are carried, with their age.
    assert.equal(second.gpu?.ageMs, 5_000)
    assert.equal(second.battery?.ageMs, 5_000)
    assert.equal(second.disk?.spaceAgeMs, 5_000)
    assert.deepEqual([pc.readsOf('/proc/net/dev'), pc.readsOf('/proc/net/route'), pc.readsOf('/proc/diskstats'), pc.readsOf('/sys/class/drm/card0/device/gpu_busy_percent')], [2, 1, 1, 1])
    pc.state.t = SYSTEM_CADENCE.diskIoMs
    const seconds = SYSTEM_CADENCE.diskIoMs / 1000
    pc.disk.read += seconds * 2_000
    pc.disk.write += seconds * 200
    pc.write()
    await pc.reader.refresh()
    const third = pc.reader.snapshot()!
    assert.deepEqual([third.disk?.readBytesPerSec, third.disk?.writeBytesPerSec], [2_000 * 512, 200 * 512], 'the disk once: not its partition, not the LVM volume over it')
    assert.equal(third.disk?.ioAgeMs, undefined, 'just read')
    pc.state.t = SYSTEM_CADENCE.routeMs
    await pc.reader.refresh()
    assert.equal(pc.readsOf('/proc/net/route'), 2, 'the default route is found again about once a minute')
    assert.equal(pc.readsOf('/proc/net/ipv6_route'), 0, 'never read while there is an IPv4 default')
    assert.equal(pc.state.runs.length, 0, "no child process without NVIDIA's driver")
  })

  test('a disk that appears, goes or resets costs only its own share', async () => {
    const pc = laptop()
    pc.dirs.set('/sys/block', ['sda', 'sdb', 'sdc', 'sdd'])
    pc.files.set('/proc/diskstats', [diskRow('sda', 1_000, 1_000), diskRow('sdb', 9_000_000, 9_000_000), diskRow('sdd', 5_000, 5_000)].join('\n'))
    await pc.reader.refresh()
    pc.state.t = SYSTEM_CADENCE.diskIoMs
    const seconds = SYSTEM_CADENCE.diskIoMs / 1000
    // sda read on; sdb was unplugged; sdc is new; sdd's counters started again.
    pc.files.set('/proc/diskstats', [diskRow('sda', 1_000 + seconds * 4, 1_000), diskRow('sdc', 70_000, 70_000), diskRow('sdd', 12, 6_000)].join('\n'))
    await pc.reader.refresh()
    assert.deepEqual([pc.reader.snapshot()!.disk?.readBytesPerSec, pc.reader.snapshot()!.disk?.writeBytesPerSec], [4 * 512, 0])
  })

  test('no disk traffic without a listing of whole disks, or without a disk in it', async () => {
    const pc = laptop()
    pc.dirs.delete('/sys/block')
    await pc.reader.refresh()
    pc.state.t = SYSTEM_CADENCE.diskIoMs
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.disk?.readBytesPerSec, null, 'which rows are whole disks is not guessed')
    assert.equal(pc.reader.snapshot()!.disk?.totalBytes, 1_024_000_000_000, 'the space is still known')
    pc.dirs.set('/sys/block', ['loop0', 'dm-0'])
    pc.state.t = 2 * SYSTEM_CADENCE.diskIoMs
    await pc.reader.refresh()
    pc.state.t = 3 * SYSTEM_CADENCE.diskIoMs
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.disk?.readBytesPerSec, null)
  })

  test('counters that go back, or a new default interface, start the rates again', async () => {
    const pc = laptop()
    await pc.reader.refresh()
    pc.state.t = 5_000
    pc.net.rx = 10
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, null, 'the counter went back')
    pc.state.t = 10_000
    pc.net.rx = 1_010
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, 200)
    // The cable is pulled: the default route moves to Wi-Fi, and the old interface is gone.
    pc.net.iface = 'wlp2s0'
    pc.write()
    pc.state.t = 15_000
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.iface, 'enp3s0', 'the last reading is carried for now')
    pc.state.t = 20_000
    await pc.reader.refresh()
    const net = pc.reader.snapshot()!.net
    assert.deepEqual(net, { iface: 'wlp2s0', rxBytesPerSec: null, txBytesPerSec: null })
    pc.state.t = 25_000
    pc.net.rx += 5_000
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.rxBytesPerSec, 1_000)
  })

  test('an IPv6 default route serves where there is no IPv4 one; with neither there is no reading', async () => {
    const pc = laptop()
    pc.files.set('/proc/net/route', routes(routeRow('enp3s0', '000200C0', '0001', 100, '00FFFFFF')))
    pc.files.set('/proc/net/ipv6_route', `${route6Row('lo', 'ffffffff', '00200200')}\n${route6Row('enp3s0')}\n`)
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.iface, 'enp3s0')
    const offline = laptop()
    offline.files.set('/proc/net/route', routes())
    await offline.reader.refresh()
    assert.equal(offline.reader.snapshot()!.net, null)
    assert.equal(offline.readsOf('/proc/net/dev'), 0, 'nothing to read counters for')
    // Offline, the route is looked for with every reading, and found as soon as there is one.
    offline.state.t = 5_000
    offline.write()
    await offline.reader.refresh()
    assert.equal(offline.reader.snapshot()!.net?.iface, 'enp3s0')
    assert.equal(offline.readsOf('/proc/net/route'), 2)
  })

  test('an interface whose name a beacon could not carry is still read, under a name it can', async () => {
    const pc = laptop()
    pc.net.iface = '9lives'
    pc.write()
    await pc.reader.refresh()
    pc.state.t = 5_000
    pc.net.rx += 50_000
    pc.write()
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.net, { iface: 'lives', rxBytesPerSec: 10_000, txBytesPerSec: 0 })
  })

  test('hardware files are read one at a time, and nvidia-smi is not run while any NVIDIA GPU sleeps', async () => {
    const pc = laptop()
    let inFlight = 0
    let most = 0
    const reader = new LinuxSystemReader({
      readFile: async (path) => {
        const hardware = path.startsWith('/sys/class/power_supply/') || path.startsWith('/sys/class/drm/') || path.startsWith('/sys/bus/pci/')
        if (hardware) {
          inFlight += 1
          most = Math.max(most, inFlight)
        }
        await Promise.resolve()
        await Promise.resolve()
        if (hardware) inFlight -= 1
        return pc.files.get(path) ?? null
      },
      readDir: async (path) => {
        if (path === '/proc/driver/nvidia/gpus') return ['0000:01:00.0', '0000:02:00.0']
        const names = new Set<string>()
        for (const file of pc.files.keys()) if (file.startsWith(`${path}/`)) names.add(file.slice(path.length + 1).split('/')[0]!)
        return names.size > 0 ? [...names] : null
      },
      exec: async (file, args) => {
        pc.state.runs.push([file, ...args])
        return { error: null, stdout: '55, 50, 60, 1024, 8192, Example, 00000000:01:00.0\n' }
      },
      mono: () => pc.state.t,
      statfs: () => pc.state.space,
      platform: 'linux'
    })
    pc.files.set('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module\n')
    pc.files.set('/sys/bus/pci/devices/0000:01:00.0/power/runtime_status', 'active\n')
    pc.files.set('/sys/bus/pci/devices/0000:02:00.0/power/runtime_status', 'suspended\n')
    await reader.refresh()
    assert.ok(most <= 2, `at most one battery read and one GPU read at a time, saw ${most}`)
    assert.equal(reader.snapshot()?.battery?.percent, 70)
    assert.deepEqual(pc.state.runs, [], 'one GPU awake, one asleep: asking would wake the second')
    assert.equal(reader.snapshot()?.gpu?.percent, 20, 'the AMD card is read all the same')
    // Both awake: asked.
    pc.files.set('/sys/bus/pci/devices/0000:02:00.0/power/runtime_status', 'active\n')
    pc.state.t = SYSTEM_CADENCE.gpuMs
    await reader.refresh()
    assert.equal(pc.state.runs.length, 1)
    assert.equal(reader.snapshot()?.gpu?.percent, 55)
  })

  test('a failed read carries the last value until it is too old', async () => {
    const pc = laptop()
    await pc.reader.refresh()
    pc.state.t = SYSTEM_CADENCE.diskIoMs
    pc.disk.read += 4_000
    pc.write()
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.disk?.readBytesPerSec, (4_000 * 512) / 20)
    // Everything stops answering.
    pc.files.clear()
    pc.dirs.clear()
    pc.state.space = null
    pc.state.t = SYSTEM_CADENCE.batteryMs
    await pc.reader.refresh()
    const carried = pc.reader.snapshot()!
    assert.equal(carried.battery?.ageMs, SYSTEM_CADENCE.batteryMs)
    assert.equal(carried.battery?.percent, 70)
    assert.equal(carried.gpu?.ageMs, SYSTEM_CADENCE.batteryMs)
    assert.equal(carried.disk?.spaceAgeMs, SYSTEM_CADENCE.batteryMs)
    assert.equal(carried.disk?.ioAgeMs, SYSTEM_CADENCE.batteryMs - SYSTEM_CADENCE.diskIoMs)
    assert.equal(carried.disk?.readBytesPerSec, (4_000 * 512) / 20, 'the traffic figures are still young enough')
    assert.equal(carried.net, null, 'the network reading is not')
    pc.state.t = SYSTEM_MAX_AGE.gpuMs + 1
    assert.equal(pc.reader.snapshot()!.gpu, null)
    assert.notEqual(pc.reader.snapshot()!.battery, null)
    pc.state.t = SYSTEM_MAX_AGE.batteryMs + 1
    assert.deepEqual(pc.reader.snapshot(), { net: null, disk: null, gpu: null, battery: null })
  })

  test('the network reading is carried over one failed read, then dropped', async () => {
    const pc = laptop()
    await pc.reader.refresh()
    pc.files.delete('/proc/net/dev')
    pc.state.t = 5_000
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net?.ageMs, 5_000)
    pc.state.t = SYSTEM_MAX_AGE.netMs + 1
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.net, null)
  })

  test('GPU: a card that says nothing gives none', async () => {
    const pc = laptop()
    pc.files.set('/sys/class/drm/card0/device/mem_info_vram_total', '536870912\n')
    pc.files.set('/sys/class/drm/card1/device/power/runtime_status', 'active\n')
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.gpu?.percent, 20)
    // An Intel GPU: a card, but no figure to read without privileges.
    const intel = laptop()
    intel.files.delete('/sys/class/drm/card0/device/gpu_busy_percent')
    await intel.reader.refresh()
    assert.equal(intel.reader.snapshot()!.gpu, null)
    assert.equal(intel.state.runs.length, 0)
    // No graphics at all (a server, a container).
    const none = laptop()
    for (const path of [...none.files.keys()]) if (path.startsWith('/sys/class/drm/')) none.files.delete(path)
    await none.reader.refresh()
    assert.equal(none.reader.snapshot()!.gpu, null)
  })

  test('WSL exposes swap and the projected NVIDIA driver without a native kernel module', async () => {
    const pc = fakeLinux()
    pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
    pc.files.set('/proc/meminfo', 'SwapTotal: 8192 kB\nSwapFree: 6144 kB\n')
    pc.state.smi = '17, 37.80, 61.25, 2100, 16376, NVIDIA GeForce RTX 4080\n'
    await pc.reader.refresh()
    const system = pc.reader.snapshot()
    assert.equal(pc.state.runs[0]?.[0], '/usr/lib/wsl/lib/nvidia-smi')
    assert.deepEqual(system?.power, { cpuW: null, gpuW: 61.3 })
    assert.equal(system?.gpu?.percent, 17)
    assert.equal(system?.temp?.gpuC, 38)
    assert.deepEqual(system?.gpu?.vram, { used: 2100 * 2 ** 20, total: 16376 * 2 ** 20 })
    assert.equal(system?.gpu?.name, 'NVIDIA GeForce RTX 4080')
    assert.deepEqual(system?.swap, { used: 2048 * 1024, total: 8192 * 1024 })
  })

  test('WSL: the CPU temperature is the Windows host\'s thermal zone', async () => {
    const pc = fakeLinux()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    pc.state.host = 'zone 348\r'
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.state.hostAsks, 1)
    assert.deepEqual(pc.state.runs, [], 'no command is run for it: one PowerShell is kept and asked')
    const temp = pc.reader.snapshot()?.temp
    assert.equal(temp?.cpuC, 75)
    assert.equal(temp?.gpuC, null)
    assert.equal(temp?.cpuZone, true, 'a zone, which may not be the CPU\'s own sensor')
    // It is asked again with the temperatures.
    pc.state.host = 'zone 350'
    pc.state.t = SYSTEM_CADENCE.tempMs
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.state.hostAsks, 2)
    assert.equal(pc.reader.snapshot()?.temp?.cpuC, 77)
  })

  test('WSL: no reading waits for PowerShell to answer', async () => {
    let answer: (line: string) => void = () => undefined
    const reader = new LinuxSystemReader({
      readFile: async (path) => (path === PROC_OSRELEASE_PATH ? '6.6.87.2-microsoft-standard-WSL2\n' : null),
      readDir: async () => null,
      hostTemp: () => new Promise((resolve) => (answer = resolve)),
      mono: () => 0,
      statfs: () => null,
      platform: 'linux'
    })
    mock.timers.enable({ apis: ['setTimeout'] })
    const reading = reader.refresh().then(() => 'read')
    await flush()
    mock.timers.tick(1_000)
    assert.equal(await answered(reading), 'read')
    assert.equal(reader.snapshot()?.temp ?? null, null)
    answer('zone 348')
    await flush()
    assert.equal(reader.snapshot()?.temp?.cpuC, 75)
  })

  test('WSL: a host zone too cold to be a CPU\'s gives no temperature, and no other kernel asks Windows', async () => {
    // A desktop board's zone fixed at 290 K (17 °C).
    const cold = fakeLinux()
    cold.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    cold.state.host = 'zone 290'
    await cold.reader.refresh()
    await flush()
    assert.equal(cold.state.hostAsks, 1)
    assert.equal(cold.reader.snapshot()?.temp ?? null, null)
    const native = fakeLinux()
    native.files.set(PROC_OSRELEASE_PATH, '6.8.0-45-generic\n')
    native.state.host = 'zone 348'
    await native.reader.refresh()
    await flush()
    assert.equal(native.state.hostAsks, 0)
    // A machine with its own CPU sensor never asks either.
    const sensors = fakeLinux()
    sensors.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    sensors.files.set('/sys/class/hwmon/hwmon0/name', 'k10temp\n')
    sensors.files.set('/sys/class/hwmon/hwmon0/temp1_input', '51000\n')
    sensors.files.set('/sys/class/hwmon/hwmon0/temp1_label', 'Tctl\n')
    await sensors.reader.refresh()
    await flush()
    assert.equal(sensors.state.hostAsks, 0)
    assert.equal(sensors.reader.snapshot()?.temp?.cpuC, 51)
  })

  test('WSL: when the host zone turns too cold to be the CPU\'s, the figure before it goes at once', async () => {
    const pc = fakeLinux()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    let round = 0
    const after = async (host: string | null) => {
      pc.state.host = host
      pc.state.t = round++ * SYSTEM_CADENCE.tempMs
      await pc.reader.refresh()
      await flush()
      return pc.reader.snapshot()?.temp
    }
    assert.equal((await after('zone 348'))?.cpuC, 75)
    assert.equal(await after('zone 290'), undefined, 'not carried')
    assert.equal((await after('zone 348'))?.cpuC, 75)
    assert.equal((await after(null))?.cpuC, 75, 'no answer says nothing: carried, with its age')
    assert.equal(await after('zone 0'), undefined, 'the host has no zone any more')
    // What the sensors say of the GPU does not go with it.
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'amdgpu\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '44000\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_label', 'edge\n')
    assert.deepEqual([(await after('zone 348'))?.cpuC, pc.reader.snapshot()?.temp?.gpuC], [75, 44])
    assert.deepEqual([(await after('zone 290'))?.cpuC, pc.reader.snapshot()?.temp?.gpuC], [null, 44])
  })

  test('WSL: a board that gives its CPU sensor is read from it, as a sensor and not a zone', async () => {
    const pc = fakeLinux()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    pc.state.host = 'cpu 54\r'
    await pc.reader.refresh()
    await flush()
    const temp = pc.reader.snapshot()?.temp
    assert.equal(temp?.cpuC, 54)
    assert.equal(temp?.cpuZone, undefined)
  })

  test('one PowerShell answers every question, and one that stops answering is replaced', async () => {
    const started: FakeChild[] = []
    const ask = createWslHostTemp(() => {
      const child = new FakeChild()
      started.push(child)
      return child as unknown as ChildProcessWithoutNullStreams
    })
    const first = ask()
    const second = ask('power')
    await flush()
    assert.deepEqual(started[0]!.written, ['temp\n'], 'one question at a time')
    started[0]!.stdout.emit('data', 'cpu 5')
    started[0]!.stdout.emit('data', '4\r\n')
    assert.equal(await first, 'cpu 54\r')
    // Whoever comes now is after the one that waits.
    const next = ask('about 0')
    await flush()
    assert.deepEqual(started[0]!.written, ['temp\n', 'power\n'], 'the energy count alone')
    started[0]!.stdout.emit('data', 'energy 120 4000\r\n')
    assert.equal(await second, 'energy 120 4000\r')
    await flush()
    assert.deepEqual(started[0]!.written.slice(2), ['about 0\n'])
    // A piece of it is longer than any of the others.
    const piece = `about 2 ${'A'.repeat(400)}\r`
    started[0]!.stdout.emit('data', `${piece}\n`)
    assert.equal(await next, piece)
    assert.equal(started.length, 1, 'the same PowerShell')
    // It exits: the question it was asked has no answer, and the next one starts another.
    const third = ask()
    await flush()
    started[0]!.emit('close')
    assert.equal(await third, null)
    const fourth = ask()
    await flush()
    assert.equal(started.length, 2)
    started[1]!.stdout.emit('data', 'zone 348\r\n')
    assert.equal(await fourth, 'zone 348\r')
  })

  test('the host answers with its CPU sensor in °C, or a zone in kelvin', () => {
    assert.deepEqual(parseHostTemp('cpu 54\r\n'), { cpuC: 54 })
    assert.deepEqual(parseHostTemp('zone 348\r\n'), { cpuC: 75, cpuZone: true })
    assert.deepEqual(parseHostTemp('zone 294'), { cpuC: HOST_ZONE_MIN_C + 1, cpuZone: true })
    assert.equal(parseHostTemp('zone 293'), null, 'too cold to be a CPU')
    assert.equal(parseHostTemp('zone 0'), null, 'no zone')
    assert.equal(parseHostTemp('cpu 0'), null)
    assert.equal(parseHostTemp('cpu 300'), null)
    assert.equal(parseHostTemp('348'), null)
    assert.equal(parseHostTemp('zone 348 extra'), null)
    assert.equal(parseHostTemp(''), null)
    assert.equal(parseHostTemp(null), null)
    assert.deepEqual(parseHostTemp('cpu 54 energy 120 4000\r\n'), { cpuC: 54 }, 'with the energy count after it')
    assert.equal(parseHostTemp('energy 120 4000'), null, 'the energy count alone')
  })

  test('the host answers with the energy its CPU has used and when, alone or after the temperature', () => {
    assert.deepEqual(parseHostEnergy('energy 12500000000 1200000000\r\n'), { e: 12_500_000_000, t: 1_200_000_000 })
    assert.deepEqual(parseHostEnergy('zone 348 energy 120 4000\r'), { e: 120, t: 4_000 })
    assert.equal(parseHostEnergy('zone 348'), null, 'a host without the meter')
    assert.equal(parseHostEnergy('energy 120'), null)
    assert.equal(parseHostEnergy('energy -5 4000'), null)
    assert.equal(parseHostEnergy('energy 120 4000 9'), null)
    assert.equal(parseHostEnergy(''), null)
    assert.equal(parseHostEnergy(null), null)
  })

  test('WSL: the CPU\'s watts between two of the host\'s energy counts, asked with every reading', async () => {
    const pc = fakeLinux()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    pc.state.host = 'zone 348 energy 1000000 50000'
    await pc.reader.refresh()
    await flush()
    assert.deepEqual(pc.state.hostQuestions, ['temp'], 'one question brings the temperature and the count')
    assert.equal(pc.reader.snapshot()?.power, undefined, 'one count is no figure')
    // Two seconds on: 10,000 µWh more is 36 J, so 18 W.
    pc.state.host = 'energy 1010000 52000'
    pc.state.t = 2_000
    await pc.reader.refresh()
    await flush()
    assert.deepEqual(pc.state.hostQuestions, ['temp', 'power'])
    assert.deepEqual(pc.reader.snapshot()?.power, { cpuW: 18, gpuW: null })
    assert.equal(pc.reader.snapshot()?.temp?.cpuC, 75, 'the temperature stands')
    // Asked again too soon for the meter to have moved far: the figure stands, and the next is
    // measured from the count before.
    pc.state.host = 'energy 1010500 52100'
    pc.state.t = 3_000
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.reader.snapshot()?.power?.cpuW, 18)
    pc.state.host = 'energy 1015000 53000'
    pc.state.t = 4_000
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.reader.snapshot()?.power?.cpuW, 18, '5,000 µWh over a second')
    // The temperature is due again: the one question brings both.
    pc.state.host = 'zone 350 energy 1035000 83000'
    pc.state.t = SYSTEM_CADENCE.tempMs
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.state.hostQuestions.at(-1), 'temp')
    assert.equal(pc.reader.snapshot()?.temp?.cpuC, 77)
    assert.equal(pc.reader.snapshot()?.power?.cpuW, 2.4)
    // The counter went back (Windows restarted): no figure from it, and the old one grows old.
    pc.state.host = 'energy 500 1000'
    pc.state.t = SYSTEM_CADENCE.tempMs + SYSTEM_MAX_AGE.powerMs + 1
    await pc.reader.refresh()
    await flush()
    assert.equal(pc.reader.snapshot()?.power, undefined)
  })

  test('WSL: a host without the meter gives no watts, and no other kernel asks Windows for them', async () => {
    const pc = fakeLinux()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    pc.state.host = 'zone 348'
    for (const t of [0, 2_000, 4_000]) {
      pc.state.t = t
      await pc.reader.refresh()
      await flush()
    }
    assert.equal(pc.state.hostAsks, 3)
    assert.equal(pc.reader.snapshot()?.power, undefined)
    const native = fakeLinux()
    native.files.set(PROC_OSRELEASE_PATH, '6.8.0-45-generic\n')
    native.state.host = 'energy 1 1'
    for (const t of [0, 2_000, 4_000]) {
      native.state.t = t
      await native.reader.refresh()
      await flush()
    }
    assert.equal(native.state.hostAsks, 0)
    assert.equal(native.readsOf(PROC_OSRELEASE_PATH), 1, 'what the kernel is, is asked once')
  })

  test('GPU: nvidia-smi only where the NVIDIA driver is loaded, by its full path, without a shell', async () => {
    const pc = laptop()
    pc.files.set('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  999.99\n')
    await pc.reader.refresh()
    assert.deepEqual(pc.state.runs, [[NVIDIA_SMI_PATH, ...NVIDIA_SMI_ARGS]])
    assert.deepEqual(pc.state.runs[0], ['/usr/bin/nvidia-smi', '--query-gpu=utilization.gpu,temperature.gpu,power.draw,memory.used,memory.total,name,pci.bus_id', '--format=csv,noheader,nounits'])
    pc.state.t = SYSTEM_CADENCE.gpuMs
    await pc.reader.refresh()
    assert.equal(pc.state.runs.length, 2, 'once each time the GPU is due')
  })

  test('while a panel shows the machine, its GPU and its temperatures are read every few seconds', async () => {
    const pc = fakeLinux()
    pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'k10temp\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '51000\n')
    pc.state.smi = '17, 40, 61.25, 2100, 16376, NVIDIA GeForce RTX 4080\n'
    const tempReads = (): number => pc.readsOf('/sys/class/hwmon/hwmon0/temp1_input')
    const at = async (t: number, watched: boolean): Promise<void> => {
      pc.state.t = t
      await pc.reader.refresh(onScreen(watched))
    }
    await at(0, true)
    await at(2_000, true)
    assert.deepEqual([pc.state.runs.length, tempReads()], [1, 1], 'not with every reading')
    pc.state.smi = '63, 44, 180, 2100, 16376, NVIDIA GeForce RTX 4080\n'
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '58000\n')
    await at(WATCHED_CADENCE_MS, true)
    assert.deepEqual([pc.state.runs.length, tempReads()], [2, 2])
    const system = pc.reader.snapshot()
    assert.deepEqual([system?.gpu?.percent, system?.temp?.cpuC, system?.temp?.gpuC, system?.power?.gpuW], [63, 58, 44, 180])
    // Nobody is looking: back to its own cadence.
    await at(2 * WATCHED_CADENCE_MS, false)
    await at(3 * WATCHED_CADENCE_MS, false)
    assert.deepEqual([pc.state.runs.length, tempReads()], [2, 2])
    await at(WATCHED_CADENCE_MS + SYSTEM_CADENCE.gpuMs, false)
    assert.deepEqual([pc.state.runs.length, tempReads()], [3, 3])
  })

  test('at the pace of a panel that is slower than that, and what powers it as often while one shows another host', async () => {
    const pc = laptop()
    pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'k10temp\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '51000\n')
    pc.state.smi = '17, 40, 61.25, 2100, 16376, NVIDIA GeForce RTX 4080\n'
    pc.supply('AC', AC(1))
    /** How many times each is read in a minute, a reading every 5 s: the GPU, the temperatures and the battery. */
    let from = 0
    const inMinute = async (watched: Watched): Promise<number[]> => {
      const read = () => [pc.state.runs.length, pc.readsOf('/sys/class/hwmon/hwmon0/temp1_input'), pc.readsOf('/sys/class/power_supply/BAT0/status')]
      for (pc.state.t = from += SYSTEM_CADENCE.batteryMs; pc.state.t < from + 5_000; pc.state.t += 5_000) await pc.reader.refresh(watched)
      const before = read()
      for (; pc.state.t < from + 65_000; pc.state.t += 5_000) await pc.reader.refresh(watched)
      from = pc.state.t
      return read().map((times, i) => times - before[i]!)
    }
    assert.deepEqual(await inMinute({ every: 2_000, power: true }), [12, 12, 12])
    assert.deepEqual(await inMinute({ every: 10_000, power: true }), [6, 6, 12])
    assert.deepEqual(await inMinute({ power: true }), [2, 2, 12])
    assert.deepEqual(await inMinute({ every: 10_000 }), [6, 6, 6], 'a host over SSH')
    assert.deepEqual(await inMinute({}), [2, 2, 1])
  })

  test("the disk's traffic goes at the pace of a panel, no more than once a second; but not over SSH, where it is a program each time", async () => {
    const inMinute = async (every: number | undefined, isRemote = false): Promise<number> => {
      const pc = fakeLinux({ isRemote })
      pc.dirs.set('/sys/block', ['nvme0n1'])
      let sectors = 0
      let before = 0
      for (const t of readingTimes(0, 100_000, every)) {
        if (t >= 40_000) before ||= pc.readsOf('/proc/diskstats')
        pc.state.t = t
        pc.files.set('/proc/diskstats', diskRow('nvme0n1', (sectors = t * 2), 0, 259))
        await pc.reader.refresh({ every })
      }
      assert.ok(sectors > 0)
      assert.equal(pc.reader.snapshot()!.disk?.readBytesPerSec, 1_024_000)
      return pc.readsOf('/proc/diskstats') - before
    }
    for (const [every, most, least] of [[100, 60, 54], [1_000, 61, 59], [2_000, 30, 24], [5_000, 12, 12], [10_000, 6, 6], [undefined, 3, 3]] as const) {
      const times = await inMinute(every)
      assert.ok(times <= most && times >= least, `every ${every}: ${times} times a minute`)
      assert.equal(await inMinute(every, true), 3, `over SSH, every ${every}`)
    }
  })

  test('a disk that stops answering is asked as little as ever once the panel is closed', async () => {
    const pc = fakeLinux()
    pc.dirs.set('/sys/block', ['nvme0n1'])
    for (const t of readingTimes(0, 60_000, 1_000)) {
      pc.state.t = t
      pc.files.set('/proc/diskstats', diskRow('nvme0n1', t * 2, 0, 259))
      await pc.reader.refresh({ every: 1_000 })
    }
    pc.files.delete('/proc/diskstats')
    const before = pc.readsOf('/proc/diskstats')
    for (const t of readingTimes(60_000, 360_000)) {
      pc.state.t = t
      await pc.reader.refresh()
    }
    const times = pc.readsOf('/proc/diskstats') - before
    assert.ok(times <= 16, `${times} times in five minutes`)
  })

  test('a GPU read that is slow is not made more often for a panel', async () => {
    // nvidia-smi on a server whose driver has to wake first: seconds each run.
    const pc = fakeLinux()
    pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
    pc.state.smi = '17, 40, 61.25, 2100, 16376, NVIDIA GeForce RTX 4080\n'
    pc.state.smiTakesMs = 2_000
    await pc.reader.refresh(onScreen())
    for (const t of [WATCHED_CADENCE_MS + 2_000, 2 * WATCHED_CADENCE_MS + 2_000, 3 * WATCHED_CADENCE_MS + 2_000]) {
      pc.state.t = t
      await pc.reader.refresh(onScreen())
    }
    assert.equal(pc.state.runs.length, 1)
    pc.state.t = 2_000 + SYSTEM_CADENCE.gpuMs
    pc.state.smiTakesMs = 30
    await pc.reader.refresh(onScreen())
    assert.equal(pc.state.runs.length, 2, 'on its own cadence')
    pc.state.t += WATCHED_CADENCE_MS
    await pc.reader.refresh(onScreen())
    assert.equal(pc.state.runs.length, 3, 'quick again: read for the panel')
  })

  test('temperatures: hwmon with the GPU, a sleeping GPU passed over, nvidia-smi in the same run', async () => {
    const pc = laptop()
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'k10temp\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '61250\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_label', 'Tctl\n')
    pc.files.set('/sys/class/hwmon/hwmon1/name', 'amdgpu\n')
    pc.files.set('/sys/class/hwmon/hwmon1/temp1_input', '48000\n')
    pc.files.set('/sys/class/hwmon/hwmon1/temp1_label', 'edge\n')
    pc.files.set('/sys/class/hwmon/hwmon1/device/power/runtime_status', 'active\n')
    pc.files.set('/sys/class/hwmon/hwmon2/name', 'amdgpu\n')
    pc.files.set('/sys/class/hwmon/hwmon2/temp1_input', '90000\n')
    pc.files.set('/sys/class/hwmon/hwmon2/device/power/runtime_status', 'suspended\n')
    pc.files.set('/sys/class/hwmon/hwmon3/name', 'nvme\n')
    pc.files.set('/sys/class/hwmon/hwmon3/temp1_input', '99000\n')
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.temp, { cpuC: 61, gpuC: 48 })
    assert.equal(pc.readsOf('/sys/class/hwmon/hwmon2/temp1_input'), 0, 'asleep: not woken')
    assert.equal(pc.readsOf('/sys/class/hwmon/hwmon3/temp1_input'), 0, 'not a CPU or a GPU: not read')
    // NVIDIA's driver: its temperature comes with its utilisation, in the one run.
    pc.files.set('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  999.99\n')
    pc.state.smi = '30, 66, [N/A], 1024, 8192\n'
    pc.state.t = SYSTEM_CADENCE.gpuMs
    await pc.reader.refresh()
    assert.equal(pc.state.runs.length, 1)
    assert.deepEqual(pc.reader.snapshot()!.temp, { cpuC: 61, gpuC: 66 })
  })

  test('temperatures: a sensor that never answers holds up only the temperatures, not the GPU', async () => {
    const pc = laptop()
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'coretemp\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '50000\n')
    let hangs = 0
    const reader = new LinuxSystemReader({
      readFile: (path) => {
        if (path === '/sys/class/hwmon/hwmon0/temp1_input') {
          hangs += 1
          return new Promise<string | null>(() => {})
        }
        return Promise.resolve(pc.files.get(path) ?? null)
      },
      readDir: async (path) => {
        const names = new Set<string>()
        for (const file of pc.files.keys()) if (file.startsWith(`${path}/`)) names.add(file.slice(path.length + 1).split('/')[0]!)
        return names.size > 0 ? [...names] : null
      },
      mono: () => pc.state.t,
      statfs: () => pc.state.space,
      platform: 'linux'
    })
    void reader.refresh()
    await flush()
    assert.equal(hangs, 1)
    assert.equal(reader.snapshot()?.gpu?.percent, 20)
    pc.files.set('/sys/class/drm/card0/device/gpu_busy_percent', '70\n')
    pc.state.t = REFRESH_DEADLINE_MS + SYSTEM_CADENCE.gpuMs
    await reader.refresh()
    assert.equal(reader.snapshot()?.gpu?.percent, 70, 'read again on its cadence')
    assert.equal(hangs, 1, 'and the sensor is left alone while its read has not returned')
  })

  test('temperatures: a GPU read that never returns holds up only the GPU, not the temperatures', async () => {
    const pc = laptop()
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'coretemp\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '50000\n')
    const reader = new LinuxSystemReader({
      readFile: (path) => (path === '/sys/class/drm/card0/device/gpu_busy_percent' ? new Promise<string | null>(() => {}) : Promise.resolve(pc.files.get(path) ?? null)),
      readDir: async (path) => {
        const names = new Set<string>()
        for (const file of pc.files.keys()) if (file.startsWith(`${path}/`)) names.add(file.slice(path.length + 1).split('/')[0]!)
        return names.size > 0 ? [...names] : null
      },
      mono: () => pc.state.t,
      statfs: () => pc.state.space,
      platform: 'linux'
    })
    void reader.refresh()
    await flush()
    assert.deepEqual(reader.snapshot()?.temp, { cpuC: 50, gpuC: null })
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '64000\n')
    pc.state.t = REFRESH_DEADLINE_MS + SYSTEM_CADENCE.tempMs
    await reader.refresh()
    assert.deepEqual(reader.snapshot()?.temp, { cpuC: 64, gpuC: null }, 'read again on its cadence')
  })

  test("temperatures: the CPU's and the GPU's, each dropped once too old, as old as the older used", () => {
    const cpu = { value: { cpuC: 55 }, at: 10_000 }
    assert.deepEqual(heldTemp(cpu, { value: { gpuC: 61 }, at: 4_000 }, 12_000), { value: { cpuC: 55, gpuC: 61 }, at: 4_000 })
    assert.deepEqual(heldTemp(cpu, { value: { gpuC: null, gpuOff: true }, at: 12_000 }, 12_000), { value: { cpuC: 55, gpuC: null, gpuOff: true }, at: 10_000 }, 'asleep')
    assert.deepEqual(heldTemp(null, { value: { gpuC: 61 }, at: 4_000 }, 12_000), { value: { cpuC: null, gpuC: 61 }, at: 4_000 })
    assert.deepEqual(heldTemp(cpu, { value: { gpuC: 61 }, at: 0 }, SYSTEM_MAX_AGE.tempMs + 1), { value: { cpuC: 55, gpuC: null }, at: 10_000 }, 'too old: left out')
    assert.equal(heldTemp(null, null, 0), null)
  })

  test('temperatures: a GPU that does not say how busy it is still has its own', async () => {
    const pc = laptop()
    pc.files.delete('/sys/class/drm/card0/device/gpu_busy_percent')
    pc.files.set('/sys/class/hwmon/hwmon0/name', 'nouveau\n')
    pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '52000\n')
    await pc.reader.refresh()
    assert.deepEqual([pc.reader.snapshot()!.gpu, pc.reader.snapshot()!.temp], [null, { cpuC: null, gpuC: 52 }])
  })

  test("temperatures: a CPU without a hwmon chip has its thermal zone's", async () => {
    const pc = laptop()
    pc.files.set('/sys/class/thermal/thermal_zone0/type', 'acpitz\n')
    pc.files.set('/sys/class/thermal/thermal_zone0/temp', '27800\n')
    pc.files.set('/sys/class/thermal/thermal_zone1/type', 'x86_pkg_temp\n')
    pc.files.set('/sys/class/thermal/thermal_zone1/temp', '52000\n')
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.temp, { cpuC: 52, gpuC: null })
    const bare = laptop()
    await bare.reader.refresh()
    assert.equal(bare.reader.snapshot()!.temp, undefined, 'nothing to read: no temperature')
  })

  test('nvidia-smi is asked where its driver lists its GPUs some other way', async () => {
    const pc = laptop()
    pc.files.set('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  999.99\n')
    pc.files.set('/proc/driver/nvidia/gpus/0/information', 'Model: Example\n')
    await pc.reader.refresh()
    assert.equal(pc.state.runs.length, 1)
  })

  test('the GPU read waits while optional work should', async () => {
    let heavy = false
    const pc = laptop({ heavyAllowed: () => heavy })
    pc.files.set('/proc/driver/nvidia/version', 'NVRM version: NVIDIA UNIX x86_64 Kernel Module  999.99\n')
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.gpu, null)
    assert.deepEqual([pc.state.lists.includes('/sys/class/drm'), pc.state.runs.length], [false, 0])
    assert.notEqual(pc.reader.snapshot()!.disk?.totalBytes, null, 'the file reads go on')
    assert.notEqual(pc.reader.snapshot()!.battery, null)
    heavy = true
    pc.state.t = 5_000
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.gpu?.percent, 55)
    assert.equal(pc.state.runs.length, 1)
    const thrower = laptop({ heavyAllowed: () => { throw new Error('no') } })
    await thrower.reader.refresh()
    assert.equal(thrower.reader.snapshot()!.gpu, null)
  })

  test('battery: on battery, then plugged in, each about once a minute', async () => {
    const pc = laptop()
    pc.supply('AC', AC(0))
    pc.supply('BAT0', bat('Discharging', 71, 35_500_000, 10_000_000))
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.battery, { present: true, percent: 71, state: 'discharging', source: 'battery', minutesRemaining: 213, watts: -10 })
    pc.supply('AC', AC(1))
    pc.supply('BAT0', bat('Charging', 72, 36_000_000, 28_000_000))
    pc.state.t = SYSTEM_CADENCE.batteryMs - 1
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.battery?.state, 'discharging', 'not read again yet')
    pc.state.t = SYSTEM_CADENCE.batteryMs
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.battery, { present: true, percent: 72, state: 'charging', source: 'ac', minutesRemaining: 30, watts: 28 })
  })

  test('battery: more often while a panel shows it, if it is quick to answer', async () => {
    const pc = laptop()
    pc.supply('AC', AC(0))
    const wattsAt = async (t: number, watched: boolean, watts: number): Promise<number | undefined> => {
      pc.state.t = t
      pc.supply('BAT0', bat('Discharging', 71, 35_500_000, watts * 1e6))
      await pc.reader.refresh(onScreen(watched))
      return pc.reader.snapshot()!.battery?.watts
    }
    const every = WATCHED_CADENCE_MS
    assert.deepEqual([await wattsAt(0, true, 10), await wattsAt(every - 1, true, 11), await wattsAt(every, true, 12), await wattsAt(2 * every, false, 13)], [-10, -10, -12, -12])
    pc.state.batteryTakesMs = QUICK_MS + 1
    const later = 3 * every
    assert.deepEqual([await wattsAt(later, true, 14), await wattsAt(later + every, true, 15), await wattsAt(later + SYSTEM_CADENCE.batteryMs, true, 16)], [-14, -14, -16], 'one that takes long is left alone')
  })

  test('battery: that of WSL, from the first reading on', async () => {
    const pc = laptop()
    pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
    pc.supply('AC', AC(0))
    pc.supply('BAT0', bat('Discharging', 75, 3_000_000, 1_200_000, { manufacturer: 'Microsoft\n', model_name: 'Hyper-V Virtual Battery\n', energy_full: '4000000\n', energy_full_design: '4000000\n' }))
    for (let i = 0; i <= FIXED_MS / SYSTEM_CADENCE.batteryMs; i += 1) {
      pc.state.t = i * SYSTEM_CADENCE.batteryMs
      await pc.reader.refresh()
      const { ageMs: _, ...told } = pc.reader.snapshot()!.battery!
      assert.deepEqual(told, { present: true, percent: 75, state: 'discharging', source: 'battery', minutesRemaining: 150 }, `minute ${i}`)
    }
  })

  test('battery: its serial number is beside what is read of it, and is not', async () => {
    const pc = laptop()
    pc.supply('BAT0', bat('Discharging', 71, 35_500_000, 10_000_000, { serial_number: '12345\n', manufacturer: 'EXAMPLE\n' }))
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.battery?.watts, -10)
    assert.deepEqual(pc.state.reads.filter((file) => /serial/.test(file)), [])
  })

  test('battery: a desktop has none, and its mouse is asked only what it is', async () => {
    const pc = laptop()
    for (const path of [...pc.files.keys()]) if (path.startsWith('/sys/class/power_supply/')) pc.files.delete(path)
    pc.supply('hidpp_battery_0', { type: 'Battery\n', scope: 'Device\n', status: 'Discharging\n', capacity: '40\n', online: '1\n' })
    await pc.reader.refresh()
    assert.deepEqual(pc.reader.snapshot()!.battery, { present: false, percent: null, state: null, source: null, minutesRemaining: null })
    const asked = pc.state.reads.filter((p) => p.startsWith('/sys/class/power_supply/')).sort()
    assert.deepEqual(asked, ['/sys/class/power_supply/hidpp_battery_0/scope', '/sys/class/power_supply/hidpp_battery_0/type'], 'its charge would be asked of the mouse itself')
    pc.state.t = WATCHED_CADENCE_MS
    await pc.reader.refresh(onScreen())
    assert.equal(pc.state.reads.filter((p) => p.startsWith('/sys/class/power_supply/')).length, asked.length, 'nor is it asked more often while a panel shows it: there is nothing to see')
    // With nothing listed at all, the same.
    const bare = laptop()
    for (const path of [...bare.files.keys()]) if (path.startsWith('/sys/class/power_supply/')) bare.files.delete(path)
    bare.dirs.set('/sys/class/power_supply', [])
    await bare.reader.refresh()
    assert.deepEqual(bare.reader.snapshot()!.battery, { present: false, percent: null, state: null, source: null, minutesRemaining: null })
  })

  test('battery: no power supply directory, or one that cannot be read, says nothing', async () => {
    const pc = laptop()
    for (const path of [...pc.files.keys()]) if (path.startsWith('/sys/class/power_supply/')) pc.files.delete(path)
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.battery, null, 'not the same as a computer without a battery')
    const blind = laptop()
    for (const path of [...blind.files.keys()]) if (path.startsWith('/sys/class/power_supply/')) blind.files.delete(path)
    blind.dirs.set('/sys/class/power_supply', ['AC', 'BAT0'])
    await blind.reader.refresh()
    assert.equal(blind.reader.snapshot()!.battery, null, 'entries, but no type could be read')
  })

  test('a listing cannot lead a read out of its directory', async () => {
    const pc = laptop()
    pc.dirs.set('/sys/class/power_supply', ['../../../etc', 'a/b', '..', '.', 'BAT0'])
    pc.dirs.set('/sys/class/drm', ['card0/../../x', 'card0'])
    await pc.reader.refresh()
    assert.equal(pc.state.reads.some((p) => p.includes('..') || p.includes('/etc') || p.includes('a/b')), false)
    assert.equal(pc.reader.snapshot()!.battery?.percent, 70)
  })

  test('disk space: read about once a minute, and left out when out of shape', async () => {
    const pc = laptop()
    pc.state.space = { bsize: 4096, blocks: 1_000, bavail: 2_000 }
    await pc.reader.refresh()
    assert.equal(pc.reader.snapshot()!.disk, null)
    pc.state.space = { bsize: 4096, blocks: 1_000, bavail: 400 }
    pc.state.t = SYSTEM_CADENCE.spaceMs
    await pc.reader.refresh()
    assert.deepEqual([pc.reader.snapshot()!.disk?.totalBytes, pc.reader.snapshot()!.disk?.usedBytes], [4_096_000, 2_457_600])
    const reader = new LinuxSystemReader({ readFile: async () => null, readDir: async () => null, mono: () => 0, statfs: () => { throw new Error('EIO') }, platform: 'linux' })
    await reader.refresh()
    assert.equal(reader.snapshot()!.disk, null)
  })

  test('a refresh still running is joined; anything but Linux reads nothing', async () => {
    const pc = laptop()
    const a = pc.reader.refresh()
    const b = pc.reader.refresh()
    assert.equal(a, b)
    await a
    assert.equal(pc.readsOf('/proc/net/dev'), 1)
    const never = async (): Promise<never> => {
      throw new Error('must not run')
    }
    // The sampler takes it as it takes a Mac's reader.
    const mac: SystemReader = new LinuxSystemReader({ readFile: never, readDir: never, exec: never, statfs: () => { throw new Error('must not run') }, platform: 'darwin' })
    await mac.refresh()
    assert.equal(mac.snapshot(), null)
    const windows = laptop({ platform: 'win32' })
    await windows.reader.refresh()
    assert.equal(windows.reader.snapshot(), null)
    assert.deepEqual([windows.state.reads.length, windows.state.lists.length, windows.state.runs.length], [0, 0, 0])
  })

  test('reads that throw, or give something that is not text, give nothing rather than a guess', async () => {
    const boom = async (): Promise<never> => {
      throw new Error('EACCES')
    }
    const reader = new LinuxSystemReader({ readFile: boom, readDir: boom, exec: boom, mono: () => 0, statfs: () => null, platform: 'linux' })
    await reader.refresh()
    assert.deepEqual(reader.snapshot(), { net: null, disk: null, gpu: null, battery: null })
    const odd = new LinuxSystemReader({
      readFile: (async () => 42) as unknown as (path: string) => Promise<string | null>,
      readDir: (async () => 'card0') as unknown as (path: string) => Promise<string[] | null>,
      mono: () => 0,
      statfs: () => null,
      platform: 'linux'
    })
    await odd.refresh()
    assert.deepEqual(odd.snapshot(), { net: null, disk: null, gpu: null, battery: null })
  })

  test('the whole laptop from its fixture files', async () => {
    const pc = laptop()
    pc.files.set('/proc/net/route', fixtureText('linux-net-route.txt'))
    pc.files.set('/proc/net/dev', fixtureText('linux-net-dev.txt'))
    pc.files.set('/proc/diskstats', fixtureText('linux-diskstats.txt'))
    pc.dirs.set('/sys/block', ['loop0', 'loop1', 'nvme0n1', 'sda', 'dm-0', 'zram0', 'sr0', 'md0'])
    await pc.reader.refresh()
    pc.state.t = SYSTEM_CADENCE.diskIoMs
    pc.files.set('/proc/net/dev', fixtureText('linux-net-dev.txt').replace('8026786952', '8026986952').replace('400408552', '400428552'))
    pc.files.set('/proc/diskstats', fixtureText('linux-diskstats.txt').replace('nvme0n1 412345 1204 39120840', 'nvme0n1 412345 1204 39121240').replace('sda 20412 310 4120480 30412 1204 88 204120', 'sda 20412 310 4120480 30412 1204 88 204160'))
    await pc.reader.refresh()
    const snapshot = pc.reader.snapshot()!
    assert.deepEqual(snapshot.net, { iface: 'enp3s0', rxBytesPerSec: 10_000, txBytesPerSec: 1_000 })
    assert.deepEqual([snapshot.disk?.readBytesPerSec, snapshot.disk?.writeBytesPerSec], [(400 * 512) / 20, (40 * 512) / 20])
  })
})

describe('a Linux that does not behave', () => {
  test('a file that never answers holds up only its own part, and is not read a second time', async () => {
    const pc = laptop()
    const never = new Promise<string | null>(() => {})
    const hung = '/sys/class/power_supply/BAT0/type'
    let hangs = 0
    const reader = new LinuxSystemReader({
      readFile: (path) => {
        if (path === hung) {
          hangs += 1
          return never
        }
        pc.state.reads.push(path)
        return Promise.resolve(pc.files.get(path) ?? null)
      },
      readDir: async (path) => (path === '/sys/block' ? ['nvme0n1'] : path === '/sys/class/power_supply' ? ['AC', 'BAT0'] : null),
      mono: () => pc.state.t,
      statfs: () => pc.state.space,
      platform: 'linux'
    })
    const first = reader.refresh()
    await flush()
    assert.equal(hangs, 1)
    assert.equal(reader.snapshot()?.net?.iface, 'enp3s0', 'the network was read all the same')
    // The refresh is still waiting on the battery: until the deadline, a new one joins it.
    pc.state.t = REFRESH_DEADLINE_MS - 1
    assert.equal(reader.refresh(), first)
    // Past it, the parts that answer are read again, and the network has rates.
    pc.state.t = REFRESH_DEADLINE_MS
    pc.net.rx += 50_000
    pc.write()
    const second = reader.refresh()
    assert.notEqual(second, first)
    await second
    assert.equal(reader.snapshot()?.net?.rxBytesPerSec, 10_000)
    // The battery is due again a minute later, and is left alone: its first read never returned.
    pc.state.t = 120_000
    await reader.refresh()
    assert.equal(hangs, 1)
    assert.equal(reader.snapshot()?.battery, null)
  })

  test('disk space is the real disk where / is a small image that is always full', async () => {
    const GIB = 2 ** 30
    const at = (volumes: Record<string, { bsize: number; blocks: number; bavail: number } | null>) => {
      const asked: string[] = []
      const reader = new LinuxSystemReader({
        readFile: async () => null,
        readDir: async () => null,
        mono: () => 0,
        statfs: (path) => {
          asked.push(path)
          return volumes[path] ?? null
        },
        platform: 'linux'
      })
      return { reader, asked }
    }
    const image = { bsize: 4096, blocks: 2_000, bavail: 0 } // about 8 MB, full: a composefs root
    const disk = { bsize: 4096, blocks: 100 * (GIB / 4096), bavail: 60 * (GIB / 4096) }
    // An ordinary machine: `/` is the disk, and nothing else is asked.
    const usual = at({ '/': disk })
    await usual.reader.refresh()
    assert.deepEqual(usual.asked, ['/'])
    assert.deepEqual([usual.reader.snapshot()?.disk?.totalBytes, usual.reader.snapshot()?.disk?.usedBytes], [100 * GIB, 40 * GIB])
    // Fedora Atomic: the real disk is at /sysroot.
    const atomic = at({ '/': image, '/sysroot': disk, '/var': disk })
    await atomic.reader.refresh()
    assert.deepEqual(atomic.asked, ['/', '/sysroot'])
    assert.equal(atomic.reader.snapshot()?.disk?.totalBytes, 100 * GIB)
    // Nothing of a real size anywhere (a tiny container): `/` as it is, rather than nothing.
    const tiny = at({ '/': image })
    await tiny.reader.refresh()
    assert.deepEqual(tiny.asked, [...LINUX_SPACE_PATHS])
    assert.equal(tiny.reader.snapshot()?.disk?.totalBytes, 4096 * 2_000)
  })
})

describe('reading files', () => {
  const path = (name: string): string => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

  test('a file is read whole, refused past the cap, and null when it cannot be read', async () => {
    // These read this test's own fixture files, as fixtureText does: nothing of this computer's.
    assert.equal(await readTextBounded(path('linux-net-dev.txt')), fixtureText('linux-net-dev.txt'))
    const long = fixtureText('beacon-1.1.0.ts')
    assert.ok(Buffer.byteLength(long) > 4_096, 'longer than the first chunk read')
    assert.equal(await readTextBounded(path('beacon-1.1.0.ts')), long)
    assert.equal(await readTextBounded(path('beacon-1.1.0.ts'), Buffer.byteLength(long)), long, 'exactly the cap')
    assert.equal(await readTextBounded(path('beacon-1.1.0.ts'), Buffer.byteLength(long) - 1), null, 'one byte over')
    assert.equal(await readTextBounded(path('linux-net-dev.txt'), 100), null)
    assert.equal((await readBytesBounded(path('linux-stat-systemd.txt')))?.length, Buffer.byteLength(fixtureText('linux-stat-systemd.txt')))
    assert.equal(await readKernelLine(path('linux-stat-systemd.txt')), fixtureText('linux-stat-systemd.txt'))
    assert.equal(await readKernelLine(path('beacon-1.1.0.ts')), long, 'more than fits in one read')
    for (const read of [readTextBounded, readKernelLine]) {
      assert.equal(await read(path('linux-no-such-file.txt')), null)
      assert.equal(await read(path('')), null, 'a directory')
    }
  })

  test('every file is closed, also one that is given up on', async () => {
    // The system gives the lowest number that is free.
    const free = (): number => {
      const file = openSync(path('linux-net-dev.txt'), 'r')
      closeSync(file)
      return file
    }
    const before = free()
    for (const [name, most] of [['linux-net-dev.txt'], ['linux-net-dev.txt', 100], ['']] as const) {
      await readBytesBounded(path(name), most)
      assert.equal(free(), before, name || 'a directory')
    }
  })

  test('a directory is listed in order, or null', async () => {
    const names = await listDir(path(''))
    assert.equal(names?.includes('linux-net-dev.txt'), true)
    // Only Bun would give them in another (npm run test:bun).
    assert.deepEqual(names, [...names!].sort())
    assert.equal(await listDir(path('linux-no-such-directory')), null)
    assert.equal(await listDir(path('linux-net-dev.txt')), null, 'a file')
  })

  // The last one: Bun closes what it had with a program a little after it ends, and one above counts what is open.
  test('a file that does not answer stops nothing else', () => {
    if (process.platform === 'win32') return
    const folder = mkdtempSync(`${os.tmpdir()}/fleetstats-silent-`)
    try {
      // A pipe says nothing until somebody writes in it. In a process of its own: if what reads it stopped
      // everything, no limit here would come either.
      execFileSync('mkfifo', [`${folder}/silent`])
      const reads = `const [reader, silent] = process.argv.slice(-2)
      import(reader).then(async ({ readKernelLine }) => {
        const line = readKernelLine(silent)
        require('node:fs').writeFileSync(silent, 'at last')
        console.log(await line)
      })`
      const said = execFileSync(process.execPath, ['-e', reads, new URL('../src/linux-system.ts', import.meta.url).href, `${folder}/silent`], { encoding: 'utf8', timeout: 60_000 })
      assert.equal(said.trim(), 'at last')
    } finally {
      rmSync(folder, { recursive: true })
    }
  })
})

/** A Linux computer with several GPUs, each of which can be made to work or to sleep. */
function manyGpus(options: Parameters<typeof fakeLinux>[0] = {}) {
  const pc = fakeLinux(options)
  const GIB = 2 ** 30
  const files = gpuFiles((path, text) => pc.files.set(path, text))
  pc.files.set('/sys/class/hwmon/hwmon0/name', 'k10temp\n')
  pc.files.set('/sys/class/hwmon/hwmon0/temp1_input', '50000\n')
  const smi = new Map<string, string>()
  /** NVIDIA's GPU on bus `bus`, and its figures as nvidia-smi says them. */
  const nvidia = (bus: string, line: string, status?: string): void => {
    files.nvidia(bus, status)
    smi.set(bus, `${line}, 00000000:${bus}:00.0\n`)
    pc.state.smi = [...smi.values()].join('')
  }
  /** What is shown of the GPU after a reading at `t`. */
  const shown = async (t: number) => {
    pc.state.t = t
    await pc.reader.refresh()
    const { gpu, temp, power } = pc.reader.snapshot()!
    return { percent: gpu?.percent ?? null, name: gpu?.name ?? null, gib: gpu?.vram ? gpu.vram.total / GIB : null, celsius: temp?.gpuC ?? null, asleep: temp?.gpuOff === true, watts: power?.gpuW ?? null }
  }
  return { ...pc, amd: files.amd, nvidia, shown }
}

describe('with a panel open, one nvidia-smi stays and says it at its pace', () => {
  const says = (percent: number, celsius: number, bus = '01'): string => `${percent}, ${celsius}, 80, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:${bus}:00.0\n`
  const controlOf = (bus: string): string => `/sys/bus/pci/devices/0000:${bus}:00.0/power/control`
  /** A desktop: of its own Linux, whose kernel puts no GPU to sleep, or a WSL. */
  function desktop({ wsl = false } = {}) {
    const pc = manyGpus({ stays: true })
    pc.dirs.set('/sys/class/power_supply', [])
    if (wsl) {
      pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
      pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
    } else {
      pc.nvidia('01', says(17, 40).split(', 00000000')[0]!)
      pc.files.set(controlOf('01'), 'on\n')
    }
    pc.state.smi = says(17, 40)
    /** What is told of the GPU after a reading at `t`, and how old how busy it is is. */
    const at = async (t: number, every: number | null = 1_000): Promise<unknown[]> => {
      pc.state.t = t
      await pc.reader.refresh(every ? { every } : {})
      await flush()
      assert.equal(pc.state.both, 0, 'never two at once')
      const { gpu, temp } = pc.reader.snapshot()!
      return [gpu?.percent ?? null, temp?.gpuC ?? null, ...(gpu?.ageMs ? [gpu.ageMs] : [])]
    }
    /** Readings of every second up to `to`, with a line before each. */
    const goOn = async (to: number, text: string | null = says(50, 60)): Promise<void> => {
      while (pc.state.t < to) {
        if (text) pc.running()?.says(text)
        await at(pc.state.t + 1_000)
      }
    }
    return { ...pc, at, goOn }
  }

  for (const wsl of [false, true]) {
    test(`${wsl ? 'WSL' : 'Linux'}: it is started once it is known what there is, no other is while it is there, and it ends with the panel`, async () => {
      const pc = desktop({ wsl })
      const file = wsl ? '/usr/lib/wsl/lib/nvidia-smi' : '/usr/bin/nvidia-smi'
      assert.deepEqual([await pc.at(0), pc.state.runs, pc.made.length], [[17, 40], [[file, ...NVIDIA_SMI_ARGS]], 0])
      await pc.at(1_000)
      assert.deepEqual(pc.made.map(({ at, file, every, env }) => [at, file, every, env]), [[1_000, file, 1_000, {}]])
      for (let t = 2_000; t <= 60_000; t += 1_000) {
        pc.running()!.says(says(t % 97, 40 + (t % 7)))
        assert.deepEqual(await pc.at(t), [t % 97, 40 + (t % 7), 1_000], 'as it was when its line came')
      }
      assert.deepEqual([pc.state.runs.length, pc.made.length, pc.reader.snapshot()!.power?.gpuW, pc.reader.snapshot()!.gpu?.vram], [1, 1, 80, { used: 2 ** 31, total: 2 ** 34 }])
      await pc.at(65_000, null)
      assert.deepEqual([pc.staying.isThere, pc.made[0]!.smi.signals], [false, ['SIGKILL']])
      for (let t = 70_000; t <= 125_000; t += 5_000) assert.notEqual((await pc.at(t, null))[0], null)
      assert.equal(pc.state.runs.length, 3, 'every half a minute again')
      // As the plugin is turned off, at once.
      await pc.goOn(130_000)
      assert.ok(pc.staying.isThere)
      pc.staying.stop()
      await flush()
      await pc.goOn(200_000)
      assert.deepEqual([pc.staying.isThere, pc.made.length], [false, 2])
    })
  }

  test('none is started while one that is to answer is running', async () => {
    const pc = desktop()
    await pc.at(0, null)
    let answers = (): void => undefined
    pc.state.slow = new Promise<void>((resolve) => (answers = resolve))
    pc.state.t = 30_000
    const asked = pc.reader.refresh()
    await flush()
    assert.equal(pc.state.runs.length, 2)
    // The panel is opened just then.
    pc.state.t = 30_100
    void pc.reader.refresh({ every: 1_000 })
    await flush()
    assert.equal(pc.made.length, 0)
    answers()
    await asked
    await pc.at(32_000)
    assert.equal(pc.made.length, 1)
  })

  test('never with a battery, plugged in or not, whenever it is known; nor where that is not known', async () => {
    for (const wsl of [false, true]) {
      const pc = desktop({ wsl })
      await pc.goOn(30_000)
      assert.ok(pc.staying.isThere)
      pc.dirs.delete('/sys/class/power_supply')
      pc.supply('AC', AC(1))
      pc.supply('BAT0', bat('Charging', 70, 35_000_000, 15_000_000))
      await pc.goOn(62_000)
      assert.equal(pc.staying.isThere, false, 'it is read once a minute')
      await pc.goOn(180_000)
      assert.equal(pc.made.length, 1)
      const unknown = desktop({ wsl })
      unknown.dirs.delete('/sys/class/power_supply')
      await unknown.goOn(60_000)
      assert.deepEqual([unknown.made.length, unknown.state.runs.length], [0, 12], 'asked every 5 s, as ever')
    }
  })

  test('never where the kernel may put one of NVIDIA to sleep, which it would not let: nor while that is not known', async () => {
    for (const control of ['auto\n', '', null]) {
      const pc = desktop()
      if (control === null) pc.files.delete(controlOf('01'))
      else pc.files.set(controlOf('01'), control)
      await pc.goOn(60_000)
      assert.deepEqual([pc.made.length, pc.state.runs.length], [0, 12], `asked every 5 s, as ever: ${JSON.stringify(control)}`)
    }
    // Those there are cannot be listed: nobody knows whether one may.
    const unlisted = desktop()
    for (const path of [...unlisted.files.keys()]) if (path.startsWith('/proc/driver/nvidia/gpus/')) unlisted.files.delete(path)
    await unlisted.goOn(60_000)
    assert.deepEqual([unlisted.made.length, unlisted.state.runs.length], [0, 12])
    // Another that may, though it is not the first.
    const two = desktop()
    two.nvidia('41', '0, 30, 5, 10, 4096, NVIDIA T400')
    two.files.set(controlOf('41'), 'auto\n')
    await two.goOn(60_000)
    assert.equal(two.made.length, 0)
    // From now on it may: it ends, and one that sleeps is not woken.
    const pc = desktop()
    await pc.goOn(30_000)
    assert.ok(pc.staying.isThere)
    pc.files.set(controlOf('01'), 'auto\n')
    pc.nvidia('01', '0, 30, 5, 10, 16384, NVIDIA GeForce RTX 4080', 'suspended')
    await pc.goOn(37_000)
    assert.equal(pc.staying.isThere, false)
    const runs = pc.state.runs.length
    await pc.goOn(120_000)
    assert.deepEqual([pc.made.length, pc.state.runs.length], [1, runs])
  })

  test("nor when the first is another maker's, or its driver has gone", async () => {
    const other = desktop()
    other.amd(0, 24, 30, 50)
    await other.goOn(60_000)
    assert.equal(other.made.length, 0)
    const pc = desktop()
    await pc.goOn(30_000)
    for (const path of [...pc.files.keys()]) if (path.startsWith('/proc/driver/nvidia')) pc.files.delete(path)
    await pc.goOn(37_000)
    assert.deepEqual([pc.staying.isThere, pc.made.length], [false, 1])
  })

  test('silent, it is ended; nothing old is told as if it were of now, and one that is started for an answer gives it', async () => {
    for (const wsl of [false, true]) {
      const pc = desktop({ wsl })
      await pc.goOn(10_000, says(97, 90))
      const told: unknown[][] = []
      while (pc.state.t < 20_000) told.push([pc.state.t + 1_000, ...(await pc.at(pc.state.t + 1_000))])
      assert.deepEqual(told.map(([, percent]) => percent), [97, 97, 97, 97, 97, 97, 97, null, 17, 17], String(told))
      // It does not answer either: it is still the first one, for when it does.
      while (pc.made.length < 2) await pc.at(pc.state.t + 1_000)
      pc.running()!.ends()
      pc.state.smi = null
      for (let i = 0; i < 10; i += 1) assert.deepEqual(await pc.at(pc.state.t + 1_000), [null, null])
      pc.state.smi = says(33, 44)
      while ((await pc.at(pc.state.t + 1_000))[0] === null) assert.ok(pc.state.t < 60_000)
      assert.deepEqual((await pc.at(pc.state.t + 500)).slice(0, 2), [33, 44])
    }
  })

  test('each of several has its own, whatever order they come in; and one that is taken out goes', async () => {
    const pc = desktop()
    pc.nvidia('41', '5, 70, 250, 512, 16384, NVIDIA GeForce RTX 4080')
    pc.files.set(controlOf('41'), 'on\n')
    const others = (): unknown => pc.reader.snapshot()!.gpus?.map(({ percent, celsius }) => [percent, celsius])
    await pc.goOn(10_000, says(66, 77, '41') + says(50, 60))
    assert.deepEqual([(await pc.at(10_500)).slice(0, 2), others()], [[50, 60], [[66, 77]]])
    pc.running()!.says(says(67, 78, '41'))
    assert.deepEqual([(await pc.at(11_000)).slice(0, 2), others()], [[50, 60], [[67, 78]]])
    for (const path of [...pc.files.keys()]) if (path.includes('0000:41')) pc.files.delete(path)
    await pc.goOn(20_000)
    assert.deepEqual([others(), pc.staying.isThere], [undefined, true])
  })
})

/** WSL on a laptop with an NVIDIA GPU, as it is on battery. */
function wslLaptop() {
  const pc = fakeLinux()
  pc.files.set(PROC_OSRELEASE_PATH, '6.6.87.2-microsoft-standard-WSL2\n')
  pc.dirs.set('/usr/lib/wsl/lib', ['libcuda.so', 'nvidia-smi'])
  pc.state.smi = '17, 41, 12.5, 512, 8192, NVIDIA GeForce RTX 4060 Laptop GPU, 00000000:01:00.0\n'
  pc.state.host = 'cpu 61'
  const powered = (by: 'battery' | 'mains'): void => {
    pc.supply('AC1', AC(by === 'mains' ? 1 : 0))
    pc.supply('BAT1', bat(by === 'mains' ? 'Charging' : 'Discharging', 70, 35_000_000, 15_000_000))
  }
  powered('battery')
  /** What is said of the GPU after a reading at `t`, and how many times it has been asked. */
  const read = async (t: number, watched = false) => {
    pc.state.t = t
    await pc.reader.refresh(onScreen(watched))
    const { gpu, temp, power } = pc.reader.snapshot()!
    return { asked: pc.state.runs.length, percent: gpu?.percent ?? null, celsius: temp?.gpuC ?? null, watts: power?.gpuW ?? null }
  }
  return { ...pc, powered, read }
}

describe('WSL, which cannot tell whether the GPU of its laptop is asleep', () => {
  const NONE = { percent: null, celsius: null, watts: null }
  const READ = { percent: 17, celsius: 41, watts: 12.5 }

  test('on battery nvidia-smi is never started, and nothing is said of the GPU', async () => {
    const pc = wslLaptop()
    for (let t = 0; t <= 5 * SYSTEM_CADENCE.batteryMs; t += WATCHED_CADENCE_MS) assert.deepEqual(await pc.read(t, true), { ...NONE, asked: 0 })
    const system = pc.reader.snapshot()!
    assert.deepEqual([system.gpu, system.temp?.cpuC, system.battery?.source], [null, 61, 'battery'], 'the rest is read')
  })

  test('the first reading waits to know what powers it, however long that takes', async () => {
    for (const by of ['battery', 'mains'] as const) {
      const pc = wslLaptop()
      pc.powered(by)
      let answer = (): void => undefined
      const known = new Promise<void>((resolve) => (answer = resolve))
      const reader = new LinuxSystemReader({
        readFile: async (path) => {
          if (path.startsWith('/sys/class/power_supply/')) await known
          return pc.files.get(path) ?? null
        },
        readDir: async (path) => pc.dirs.get(path) ?? (path === '/sys/class/power_supply' ? ['AC1', 'BAT1'] : null),
        exec: async (file) => {
          pc.state.runs.push([file])
          return { error: null, stdout: pc.state.smi! }
        },
        hostTemp: async () => null,
        mono: () => 0,
        statfs: () => null,
        platform: 'linux'
      })
      const reading = reader.refresh()
      await flush()
      assert.deepEqual(pc.state.runs, [])
      answer()
      await reading
      assert.deepEqual([pc.state.runs.length, reader.snapshot()!.gpu?.percent], by === 'battery' ? [0, undefined] : [1, 17])
    }
  })

  test('unplugged, the GPU goes with the reading that sees it, and is back when it is plugged in', async () => {
    const pc = wslLaptop()
    pc.powered('mains')
    assert.deepEqual(await pc.read(0), { ...READ, asked: 1 })
    pc.powered('battery')
    assert.deepEqual(await pc.read(45_000), { ...READ, asked: 2 }, 'what powers it is read once a minute')
    assert.deepEqual(await pc.read(60_000), { ...NONE, asked: 2 }, 'though it was read a moment ago')
    assert.deepEqual(await pc.read(90_000), { ...NONE, asked: 2 })
    pc.powered('mains')
    assert.deepEqual(await pc.read(120_000), { ...READ, asked: 3 }, 'at once')
  })

  test('where it is not known what powers it, it is asked: a desktop, or a battery that does not say', async () => {
    const without: Record<string, (pc: ReturnType<typeof wslLaptop>) => void> = {
      'no supplies at all': (pc) => { for (const path of [...pc.files.keys()]) if (path.startsWith('/sys/class/power_supply/')) pc.files.delete(path) },
      'none listed': (pc) => pc.dirs.set('/sys/class/power_supply', []),
      'a battery that says nothing': (pc) => pc.supply('BAT1', { status: 'Unknown\n' })
    }
    for (const [what, change] of Object.entries(without)) {
      const pc = wslLaptop()
      change(pc)
      assert.deepEqual(await pc.read(0), { ...READ, asked: 1 }, what)
    }
    // It was on battery, and that cannot be read any more: until it is too old, it still is.
    const pc = wslLaptop()
    await pc.read(0)
    pc.dirs.set('/sys/class/power_supply', ['gone'])
    assert.equal((await pc.read(SYSTEM_MAX_AGE.batteryMs)).asked, 0)
    assert.equal((await pc.read(SYSTEM_MAX_AGE.batteryMs + SYSTEM_CADENCE.gpuMs)).asked, 1)
  })

  test('a Linux of its own asks on battery too: there the kernel says whether the GPU sleeps', async () => {
    const pc = manyGpus()
    pc.supply('AC', AC(0))
    pc.supply('BAT0', bat('Discharging', 70, 35_000_000, 15_000_000))
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 4060 Laptop GPU')
    assert.equal((await pc.shown(0)).percent, 40)
    assert.equal((await pc.shown(SYSTEM_CADENCE.gpuMs)).percent, 40)
    assert.equal(pc.state.runs.length, 2)
  })
})

describe('a computer with more than one GPU', () => {
  const NEXT = SYSTEM_CADENCE.gpuMs
  const RTX = { name: 'NVIDIA GeForce RTX 4080', gib: 16, asleep: false }
  /** AMD's driver says neither its name nor its watts, and its memory is only for choosing. */
  const AMD = { name: null, gib: null, watts: null, asleep: false }

  test("the processor's own beside an NVIDIA one: whichever works, every figure is the NVIDIA one's", async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 100, 78)
    pc.nvidia('01', '0, 38, 7.5, 1024, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(0), { ...RTX, percent: 0, celsius: 38, watts: 7.5 }, 'only the other works')
    pc.amd(0, 0.5, 2, 45)
    pc.nvidia('01', '97, 71, 288, 9000, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 97, celsius: 71, watts: 288 }, 'only it works')
  })

  test("an AMD card with more memory than the NVIDIA one: every figure is AMD's", async () => {
    const pc = manyGpus()
    pc.amd(0, 24, 3, 41)
    pc.nvidia('01', '99, 80, 200, 7000, 8192, NVIDIA GeForce RTX 3070')
    assert.deepEqual(await pc.shown(0), { ...AMD, percent: 3, celsius: 41 })
    pc.amd(0, 24, 96, 77)
    pc.nvidia('01', '0, 35, 9, 100, 8192, NVIDIA GeForce RTX 3070')
    assert.deepEqual(await pc.shown(NEXT), { ...AMD, percent: 96, celsius: 77 })
  })

  test('two AMD cards, the bigger second: its use and its own sensor, whichever works', async () => {
    const pc = manyGpus()
    pc.amd(0, 2, 100, 82)
    pc.amd(1, 16, 0, 36)
    assert.deepEqual(await pc.shown(0), { ...AMD, percent: 0, celsius: 36 })
    pc.amd(0, 2, 1, 44)
    pc.amd(1, 16, 88, 69)
    assert.deepEqual(await pc.shown(NEXT), { ...AMD, percent: 88, celsius: 69 })
  })

  test('the only one there is: nothing is read to choose it', async () => {
    const pc = manyGpus()
    pc.amd(0, 16, 55, 61)
    assert.deepEqual(await pc.shown(0), { ...AMD, percent: 55, celsius: 61 })
    assert.deepEqual([...pc.state.reads, ...pc.state.lists].filter((path) => path.startsWith('/sys/class/drm')).sort(), ['/sys/class/drm', '/sys/class/drm/card0/device/device', '/sys/class/drm/card0/device/gpu_busy_percent', '/sys/class/drm/card0/device/power/runtime_status'])
  })

  test('several of NVIDIA: the biggest by itself, with nothing added up; the first of two alike', async () => {
    const pc = manyGpus()
    pc.nvidia('01', '100, 83, 70, 3000, 4096, NVIDIA T400')
    pc.nvidia('41', '5, 45, 30.5, 512, 16384, NVIDIA GeForce RTX 4080')
    pc.nvidia('81', '90, 75, 290, 16000, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(0), { ...RTX, percent: 5, celsius: 45, watts: 30.5 })
    pc.nvidia('41', '70, 66, 250, 512, 16384, NVIDIA GeForce RTX 4080')
    pc.nvidia('81', '0, 33, 12, 16, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 70, celsius: 66, watts: 250 }, 'always the same one')
  })

  test('an NVIDIA one that sleeps, as on a laptop: at 0 and said to be asleep, never woken, and nothing of the other', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 4060 Laptop GPU', 'suspended')
    const asleep = { percent: 0, gib: null, celsius: null, asleep: true, watts: null }
    assert.deepEqual(await pc.shown(0), { ...asleep, name: null }, 'its name is not known yet')
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 4060 Laptop GPU')
    assert.deepEqual(await pc.shown(NEXT), { percent: 40, name: 'NVIDIA GeForce RTX 4060 Laptop GPU', gib: 8, celsius: 60, asleep: false, watts: 80 }, 'something uses it')
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 4060 Laptop GPU', 'suspended')
    assert.deepEqual(await pc.shown(2 * NEXT), { ...asleep, name: 'NVIDIA GeForce RTX 4060 Laptop GPU' }, 'at once: nothing is carried from when it worked')
    assert.equal(pc.state.runs.length, 1, 'only while it was awake')
    // NVIDIA's driver wakes it to answer this one, up to 550.
    assert.deepEqual(pc.state.reads.filter((path) => path.endsWith('/information')), [])
  })

  test('an AMD card that sleeps: only what does not wake it is read, and it is still the one that is shown', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.amd(1, 8, 99, 88, 'suspended')
    assert.deepEqual(await pc.shown(0), { ...AMD, percent: 0, celsius: null, asleep: true })
    assert.deepEqual(pc.state.reads.filter((path) => /card1\/|hwmon2\//.test(path)).sort(), ['/sys/class/drm/card1/device/device', '/sys/class/drm/card1/device/mem_info_vram_total', '/sys/class/drm/card1/device/power/runtime_status', '/sys/class/hwmon/hwmon2/device/power/runtime_status', '/sys/class/hwmon/hwmon2/name'])
    pc.amd(1, 8, 35, 58)
    assert.deepEqual(await pc.shown(NEXT), { ...AMD, percent: 35, celsius: 58 })
  })

  test('while another NVIDIA one sleeps none is asked, and the last figures are carried, then dropped', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
    pc.nvidia('41', '0, 30, 5, 10, 4096, NVIDIA T400')
    await pc.shown(0)
    pc.nvidia('41', '0, 30, 5, 10, 4096, NVIDIA T400', 'suspended')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 40, celsius: 60, watts: 80 })
    assert.equal(pc.state.runs.length, 1)
    assert.deepEqual(await pc.shown(SYSTEM_MAX_AGE.gpuMs + 1), { percent: null, name: null, gib: null, celsius: null, asleep: false, watts: null }, 'and the first is not another because of that')
    assert.deepEqual(pc.reader.snapshot()!.gpus, [{ id: 1, percent: 0, name: 'NVIDIA T400', asleep: true }, { id: 2, percent: 64, celsius: 70 }])
  })

  test("nvidia-smi that fails: its last figures are carried, on WSL too, and then the processor's own are shown, if it has them", async () => {
    for (const wsl of [false, true]) {
      const pc = manyGpus()
      pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
      if (wsl) {
        for (const path of [...pc.files.keys()]) if (path.startsWith('/proc/driver/nvidia')) pc.files.delete(path)
        pc.dirs.set('/usr/lib/wsl/lib', ['nvidia-smi'])
      } else pc.amd(0, 0.5, 64, 70)
      const read = { ...RTX, percent: 40, celsius: 60, watts: 80 }
      assert.deepEqual(await pc.shown(0), read)
      pc.state.smi = null
      assert.deepEqual(await pc.shown(NEXT), read, wsl ? 'WSL' : 'Linux')
      const nothing = { percent: null, name: null, gib: null, celsius: null, asleep: false, watts: null }
      const later = SYSTEM_MAX_AGE.gpuMs + 1
      assert.equal((await pc.shown(later)).percent, wsl ? null : 64)
      assert.deepEqual(await pc.shown(later + NEXT), wsl ? nothing : { ...AMD, percent: 64, celsius: 70 }, 'its sensor is read once it is known to be the one')
    }
  })

  test('an NVIDIA one that is awake and never answers does not hide the other', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 60, 70)
    pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
    pc.state.smi = null
    for (const t of [0, NEXT, 2 * NEXT, 3 * NEXT]) assert.deepEqual(await pc.shown(t), { ...AMD, percent: 60, celsius: 70 })
    pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(4 * NEXT), { ...RTX, percent: 40, celsius: 60, watts: 80 }, 'it answers at last')
  })

  test('one of AMD that is awake and never says how busy it is does not hide the other either', async () => {
    const pc = manyGpus()
    pc.amd(0, 8, null, 50)
    pc.amd(1, 4, 55, 66)
    for (const t of [0, NEXT, 2 * NEXT]) assert.deepEqual(await pc.shown(t), { ...AMD, percent: 55, celsius: 66 })
    pc.amd(0, 8, 12, 50)
    assert.equal((await pc.shown(3 * NEXT)).percent, 12)
    pc.amd(0, 8, null, 50)
    assert.equal((await pc.shown(4 * NEXT)).percent, 12, 'one read that fails is not enough to leave it')
  })

  test('an NVIDIA one whose first line has no memory is asked again until it is known how big it is', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 77, 70)
    pc.nvidia('01', '35, 58, 75, [N/A], [N/A], NVIDIA GeForce RTX 4080')
    assert.equal((await pc.shown(0)).percent, 77)
    pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 40, celsius: 60, watts: 80 })
  })

  test('a line of nvidia-smi with no memory or no name: what was known of that GPU still tells which is the biggest', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 77, 70)
    pc.nvidia('01', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080')
    await pc.shown(0)
    pc.nvidia('01', '35, 58, 75, [N/A], [N/A], [Unknown Error]')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 35, gib: null, celsius: 58, watts: 75 }, 'how much of it is in use is not known')
  })

  test('NVIDIA ones that are smaller are the others, and a bigger one that comes is the first', async () => {
    const pc = manyGpus()
    pc.amd(0, 24, 3, 41)
    pc.nvidia('01', '99, 80, 200, 7000, 8192, NVIDIA GeForce RTX 3070')
    for (const t of [0, NEXT, 2 * NEXT, 3 * NEXT]) assert.deepEqual(await pc.shown(t), { ...AMD, percent: 3, celsius: 41 })
    pc.nvidia('41', '50, 60, 300, 9000, 32768, NVIDIA RTX 5000 Ada Generation')
    assert.deepEqual(await pc.shown(4 * NEXT), { percent: 50, name: 'NVIDIA RTX 5000 Ada Generation', gib: 32, celsius: 60, asleep: false, watts: 300 }, 'a new one is')
    assert.deepEqual(pc.reader.snapshot()!.gpus!.map(({ id, percent, celsius }) => [id, percent, celsius]), [[0, 3, 41], [1, 99, 80]])
  })

  test('another GPU from now on: nothing is carried from the one before', async () => {
    const pc = manyGpus()
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 3070')
    await pc.shown(0)
    pc.nvidia('41', '7, [N/A], [N/A], 100, 16384, NVIDIA GeForce RTX 4080')
    assert.deepEqual(await pc.shown(NEXT), { ...RTX, percent: 7, celsius: null, watts: null }, 'a bigger one, plugged in, that does not say all yet')
  })

  /** What is said of the others after a reading at `t`. */
  const others = async (pc: ReturnType<typeof manyGpus>, t: number, watched = false) => {
    pc.state.t = t
    await pc.reader.refresh(onScreen(watched))
    return pc.reader.snapshot()!.gpus
  }
  const T400 = '3, 40, 9, 512, 4096, NVIDIA T400'
  const FOUR = '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080'

  test('the others: each with its own use, memory, temperature and watts, and always in the same order', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.nvidia('01', T400)
    pc.nvidia('41', FOUR)
    const small = { id: 1, percent: 3, name: 'NVIDIA T400', vram: { used: 512 * 2 ** 20, total: 4 * 2 ** 30 }, celsius: 40, watts: 9 }
    await others(pc, 0)
    assert.deepEqual(await others(pc, NEXT), [small, { id: 2, percent: 64, celsius: 70 }])
    assert.equal(pc.reader.snapshot()!.gpu!.id, undefined, 'the first there was')
    pc.nvidia('01', T400.replace('3, 40, 9', '99, 80, 30'))
    pc.nvidia('41', FOUR.replace('40, 60', '0, 30'))
    assert.deepEqual(await others(pc, 2 * NEXT), [{ ...small, percent: 99, celsius: 80, watts: 30 }, { id: 2, percent: 64, celsius: 70 }], 'whichever works')
    assert.equal(pc.state.runs.length, 3, 'one answer for all of them')
    assert.deepEqual(pc.reader.snapshot()!.power, { cpuW: null, gpuW: 80, gpusW: 110 }, 'that of AMD does not say what it draws')
  })

  test('with only one there are no others, nor a number for it', async () => {
    const pc = manyGpus()
    pc.nvidia('01', FOUR)
    assert.equal(await others(pc, 0), undefined)
    assert.deepEqual(Object.keys(pc.reader.snapshot()!.gpu!), ['percent', 'vram', 'name'])
  })

  test("a laptop's: the processor's own is read while the other sleeps, which is asked nothing", async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.nvidia('01', '40, 60, 80, 2048, 8192, NVIDIA GeForce RTX 4060 Laptop GPU', 'suspended')
    await others(pc, 0)
    for (let t = 0; t <= 2 * NEXT; t += WATCHED_CADENCE_MS) assert.deepEqual(await others(pc, t, true), [{ id: 1, percent: 64, celsius: 70 }])
    assert.deepEqual([pc.state.runs, pc.reader.snapshot()!.gpu!.percent, pc.reader.snapshot()!.temp!.gpuOff], [[], 0, true])
    assert.deepEqual([...new Set(pc.state.reads.filter((path) => path.startsWith('/sys/bus/pci')))], ['/sys/bus/pci/devices/0000:01:00.0/power/runtime_status'])
  })

  test('another that sleeps says so and is not woken; and one that may go to sleep is left in peace to do it', async () => {
    const pc = manyGpus()
    pc.amd(0, 16, 20, 50)
    pc.amd(1, 8, 99, 88, 'suspended')
    const control = (how: string): void => ['/sys/class/drm/card1', '/sys/class/hwmon/hwmon2'].forEach((path) => pc.files.set(`${path}/device/power/control`, `${how}\n`))
    control('auto')
    assert.deepEqual(await others(pc, 0), [{ id: 1, percent: 0, asleep: true }])
    const asked = () => [pc.readsOf('/sys/class/drm/card1/device/gpu_busy_percent'), pc.readsOf('/sys/class/hwmon/hwmon2/temp1_input')]
    assert.deepEqual(asked(), [0, 0])
    pc.amd(1, 8, 99, 88)
    await others(pc, NEXT)
    const before = asked()
    for (let t = NEXT + WATCHED_CADENCE_MS; t < 2 * NEXT; t += WATCHED_CADENCE_MS) assert.equal((await others(pc, t, true))![0]!.percent, 99)
    assert.deepEqual(asked(), before, 'a panel shows it: every 5 s would keep it awake')
    await others(pc, 2 * NEXT, true)
    assert.deepEqual(asked(), before.map((times) => times + 1))
    // Nothing puts this one to sleep.
    control('on')
    await others(pc, 2 * NEXT + WATCHED_CADENCE_MS, true)
    assert.deepEqual(asked(), before.map((times) => times + 2))
  })

  test('one that is unplugged goes at once with all that was known of it, and what comes in its place is another', async () => {
    const pc = manyGpus()
    pc.amd(0, 0.5, 64, 70)
    pc.nvidia('41', FOUR)
    assert.deepEqual((await pc.shown(0)).name, 'NVIDIA GeForce RTX 4080')
    const unplug = (): void => {
      for (const path of [...pc.files.keys()]) if (/nvidia|0000:41/.test(path)) pc.files.delete(path)
      pc.state.smi = null
    }
    unplug()
    assert.deepEqual(await pc.shown(NEXT), { ...AMD, percent: 64, celsius: 70 })
    assert.deepEqual([pc.reader.snapshot()!.gpu!.id, pc.reader.snapshot()!.gpus], [1, undefined])
    pc.nvidia('41', FOUR)
    await pc.shown(2 * NEXT)
    assert.deepEqual([pc.reader.snapshot()!.gpu!.id, pc.reader.snapshot()!.gpus!.map(({ id }) => id)], [2, [1]], 'it may not be the same')
  })

  test('a card with the number of the one before, and of another model, is another', async () => {
    const pc = manyGpus()
    pc.amd(0, 16, 20, 50)
    pc.amd(1, 8, 99, 88)
    pc.files.set('/sys/class/drm/card1/device/device', '0x73df\n')
    assert.equal((await others(pc, 0))![0]!.id, 1)
    pc.files.set('/sys/class/drm/card1/device/device', '0x744c\n')
    assert.equal((await others(pc, NEXT))![0]!.id, 2)
  })

  test('the first of two alike stays the first when another like it comes before it', async () => {
    const pc = manyGpus()
    pc.nvidia('41', FOUR)
    await pc.shown(0)
    pc.nvidia('01', FOUR.replace('40, 60', '7, 33'))
    pc.state.smi = ['7, 33, 80, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:01:00.0', '40, 60, 80, 2048, 16384, NVIDIA GeForce RTX 4080, 00000000:41:00.0'].join('\n')
    assert.equal((await pc.shown(NEXT)).percent, 40)
    assert.deepEqual(pc.reader.snapshot()!.gpus!.map(({ id, percent }) => [id, percent]), [[1, 7]])
  })

  test('what the kernel lists, once with no answer, as over SSH: the only GPU goes on as it was, beside a card that says nothing', async () => {
    const pc = manyGpus()
    pc.nvidia('01', FOUR)
    // The processor's own graphics, whose driver gives no figure.
    pc.files.set('/sys/class/drm/card0/device/power/runtime_status', 'active\n')
    const was = await pc.shown(0)
    const files = [...pc.files]
    for (const [path] of files) if (!path.startsWith('/sys/class/hwmon')) pc.files.delete(path)
    assert.deepEqual(await pc.shown(NEXT), was, 'as when a file cannot be read')
    for (const [path, text] of files) pc.files.set(path, text)
    assert.deepEqual([await pc.shown(2 * NEXT), pc.reader.snapshot()!.gpu!.id], [was, undefined])
  })

  test('one of several that nvidia-smi says nothing of once is not another when it does', async () => {
    const pc = manyGpus()
    for (const bus of ['01', '41', '81']) pc.nvidia(bus, FOUR)
    const all = pc.state.smi!
    const told = async (t: number, smi = all) => {
      pc.state.smi = smi
      return (await others(pc, t))!.map(({ id, ageMs = 0, watts }) => [id, ageMs, watts])
    }
    assert.deepEqual(await told(0), [[1, 0, 80], [2, 0, 80]])
    const without = all.split('\n').filter((line) => !line.includes(':41:')).join('\n')
    const drawn = () => pc.reader.snapshot()!.power!.gpusW
    assert.deepEqual([await told(NEXT, without), drawn()], [[[1, NEXT, 80], [2, 0, 80]], 240])
    assert.deepEqual([await told(2 * NEXT), drawn()], [[[1, 0, 80], [2, 0, 80]], 240])
    // For so long that nobody knows what it draws: not that all of them draw less.
    for (const n of [3, 4, 5]) await told(n * NEXT, without)
    assert.deepEqual([drawn(), pc.reader.snapshot()!.power!.gpuW], [null, 80])
  })

  test('the sensor of one that may go to sleep is read as often as the rest of it, though each read takes a moment', async () => {
    const pc = manyGpus()
    pc.amd(0, 16, 20, 50)
    pc.amd(1, 8, 99, 88)
    for (const path of ['/sys/class/drm/card1', '/sys/class/hwmon/hwmon2']) pc.files.set(`${path}/device/power/control`, 'auto\n')
    const readAt: number[] = []
    const get = pc.files.get.bind(pc.files)
    let start = 0
    pc.files.get = (path) => {
      pc.state.t += 2
      if (path === '/sys/class/hwmon/hwmon2/temp1_input') readAt.push(start)
      return get(path)
    }
    for (start = 0; start <= 4 * NEXT; start += WATCHED_CADENCE_MS) await others(pc, start, true)
    // The first time it is not known yet whose it is.
    assert.deepEqual(readAt.filter((t) => t >= NEXT), [1, 2, 3, 4].map((n) => n * NEXT))
  })

  test('as many as sixteen', async () => {
    const pc = manyGpus()
    for (let n = 1; n <= 20; n += 1) pc.nvidia(n.toString(16).padStart(2, '0'), FOUR)
    assert.equal((await others(pc, 0))!.length, 15)
  })
})
