// Which disks are nearly full: the one rule there is for it, for the panel and for the alerts. Every disk is invented.
import { assert, describe, test } from 'orca/testing'
import { diskAmount, disksOf, lowOf } from '../src/disk-room.ts'
import { LinuxSystemReader, linuxVolumePlaces, PROC_MOUNTINFO_PATH } from '../src/linux-system.ts'
import { decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { DiskAlerts } from '../src/disk-alerts.ts'
import type { DiskReading, MachineState, VolumeReading } from '../src/model.ts'
import { localSample } from './helpers.ts'

const GB = 1e9
type Host = Pick<MachineState, 'host' | 'system'>
const disk = (free: number | null, total: number, volumes?: VolumeReading[]): DiskReading => ({ totalBytes: free === null ? null : total, usedBytes: free === null ? null : total - free, readBytesPerSec: 0, writeBytesPerSec: 0, ...(volumes && { volumes }) })
const machine = (platform: string | null, reading: DiskReading | null, more: Partial<MachineState['host']> = {}): Host => ({
  host: { hostname: 'box', platform, arch: 'x64', cpuModel: null, cores: 4, uptimeSec: 1, ...more },
  system: reading && { net: null, disk: reading, gpu: null, battery: null }
})
const volume = (name: string, free: number, total: number, more: Partial<VolumeReading> = {}): VolumeReading => ({ name, totalBytes: total, usedBytes: total - free, ...more })
/** The one it runs from. */
const OWN = 'its own'
const named = ({ name, isMain }: { name: string | null; isMain: boolean }): string | null => (isMain ? OWN : name)
/** The names of those that are nearly full, the one with the least room first. */
const low = (host: Host): (string | null)[] => lowOf(disksOf(host)).map(named)
/** The names of all that are judged: they are nearly full, or have room to spare. */
const judged = (host: Host): (string | null)[] => disksOf(host).filter((one) => one.low || one.clear).map(named)
const roomy = disk(500 * GB, 1_000 * GB)

describe('the limit', () => {
  // The size of each, and how much free is just not little: a tenth up to 250 GB, and 25 GB from there on.
  for (const [total, limit] of [[32 * GB, 3.2 * GB], [64 * GB, 6.4 * GB], [256 * GB, 25 * GB], [1_000 * GB, 25 * GB], [4_000 * GB, 25 * GB]] as const) {
    test(`of a disk of ${total / GB} GB is ${limit / GB} GB, to the byte`, () => {
      for (const platform of ['win32', 'linux', 'darwin']) {
        assert.deepEqual(low(machine(platform, disk(limit - 1, total))), [OWN], `${platform}: just under it`)
        assert.deepEqual(low(machine(platform, disk(limit, total))), [], `${platform}: at it`)
      }
      const at = (free: number) => disksOf(machine('linux', disk(free, total)))[0]!
      assert.deepEqual([at(0).low, at(total).low], [true, false], 'full, and empty')
      assert.deepEqual([at(limit * 1.5 - 1).clear, at(limit * 1.5).clear], [false, true], 'it has room to spare with half as much again')
      assert.deepEqual([at(limit * 1.2).low, at(limit * 1.2).clear], [false, false], 'and between the two it is neither')
    })
  }

  test('the one with the least room comes first, whichever it runs from', () => {
    const others = [volume('/home', 9 * GB, 500 * GB), volume('/data', 2 * GB, 900 * GB), volume('/srv', 400 * GB, 900 * GB)]
    assert.deepEqual(low(machine('linux', disk(5 * GB, 100 * GB, [volume('/', 5 * GB, 100 * GB, { main: true }), ...others]))), ['/data', OWN, '/home'])
  })

  test('is of each disk, also of two with the same name, as long ones that are cut', () => {
    const disks = disksOf(machine('linux', { ...roomy, volumes: [volume('/srv/one', 1 * GB, 500 * GB), volume('/srv/one', 400 * GB, 500 * GB)] }))
    assert.deepEqual(disks.map((one) => one.low), [false, true, false])
  })
})

describe('what is not known is not said', () => {
  test('a disk that could not be read is neither well nor full, and the others are what they are', () => {
    assert.deepEqual(judged(machine('linux', null)), [], 'nothing of its disks')
    assert.deepEqual(judged(machine('linux', disk(null, 0))), [], 'only what they read and write')
    assert.deepEqual(low(machine('linux', disk(null, 0, [volume('/home', 1 * GB, 500 * GB)]))), ['/home'])
  })

  test('nor a reading that is older than it may be', () => {
    const at = (spaceAgeMs: number) => low(machine('linux', { ...disk(1 * GB, 500 * GB), spaceAgeMs }))
    assert.deepEqual([at(180_000), at(180_001)], [[OWN], []])
  })
})

describe('what is full by design is not judged, and says how much it has as ever', () => {
  const others = (platform: string | null, ...volumes: VolumeReading[]) => judged(machine(platform, { ...roomy, volumes: [volume('main', 500 * GB, 1_000 * GB, { main: true }), ...volumes] }))

  test('of a WSL, all but its own, which runs out as any other: the rest are of its Windows, or as good as', () => {
    const disks = (free: number): DiskReading => disk(free, 1_081 * GB, [volume('/', free, 1_081 * GB, { main: true }), volume('/mnt/c', 1 * GB, 500 * GB)])
    assert.deepEqual(low(machine('linux', disks(1 * GB), { wsl: true })), [OWN])
    assert.deepEqual(judged(machine('linux', disks(900 * GB), { wsl: true })), [OWN], 'by its kernel')
    assert.deepEqual(judged(machine('linux', disks(1 * GB))), [OWN, '/mnt/c'], 'any other Linux')
    assert.deepEqual(disksOf(machine('linux', disks(1 * GB), { wsl: true })).map(({ free }) => free / GB), [1, 1], 'and how much room each has is told')
  })

  test('of a Mac, only the one it starts from: the others are plugged in, and that of Time Machine is always full', () => {
    assert.deepEqual(others('darwin', volume('Copies', 1 * GB, 8_000 * GB), volume('Work', 1 * GB, 500 * GB)), [OWN])
  })

  test('of Linux, not what the desktop mounts as it is plugged in, by the name that the reader gives it', () => {
    const text = [
      '/dev/nvme0n1p2 / ext4 rw,relatime 0 0', '/dev/nvme0n1p3 /home ext4 rw 0 0', '/dev/sda1 /var xfs rw 0 0', '/dev/sdb1 /mnt/data ext4 rw 0 0',
      '/dev/sdc1 /media/ana/PHOTOS exfat rw 0 0', '/dev/sdd1 /run/media/ana/Copies ext4 rw 0 0', '/dev/sde1 /srv/golden ext4 ro 0 0', '/dev/nvme0n1p1 /boot/efi vfat rw 0 0'
    ].join('\n')
    const places = linuxVolumePlaces(text, '/')
    const volumes = places.map(({ name, main, readOnly }) => volume(name, 1 * GB, 500 * GB, { ...(main && { main }), ...(readOnly && { readOnly }) }))
    assert.deepEqual(volumes.map(({ name }) => name), ['/', '/home', '/var', '/mnt/data', 'PHOTOS', 'Copies', '/srv/golden'], 'all are listed')
    assert.deepEqual(judged(machine('linux', { ...disk(1 * GB, 500 * GB), volumes })), [OWN, '/home', '/var', '/mnt/data'])
  })

  test('of Windows, not a small drive that it is not on, where makers leave what brings it back', () => {
    assert.deepEqual(others('win32', volume('RECOVERY (E:)', 1 * GB, 16 * GB), volume('Tools (F:)', 1 * GB, 32 * GB - 1), volume('Data (D:)', 1 * GB, 32 * GB)), [OWN, 'Data (D:)'])
    assert.deepEqual(low(machine('win32', disk(1 * GB, 31 * GB))), [OWN], 'the one it is on is, however small')
  })

  test('nor an image or a partition to start from', () => {
    assert.deepEqual(judged(machine('linux', disk(0, 2 ** 30 - 1))), [])
    assert.deepEqual(judged(machine('linux', disk(0, 2 ** 30))), [OWN])
    assert.deepEqual(others('linux', volume('/efi', 0, 5e8)), [OWN])
  })

  test('nor what nothing can be written to, also when it runs from it', () => {
    assert.deepEqual(others('linux', volume('/srv/golden', 0, 500 * GB, { readOnly: true })), [OWN])
    assert.deepEqual(judged(machine('linux', disk(0, 4 * GB, [volume('/', 0, 4 * GB, { main: true, readOnly: true })]))), [])
  })

  test('nor another one of a host that does not say what system it has', () => {
    assert.deepEqual(others(null, volume('/home', 1 * GB, 500 * GB)), [OWN])
  })
})

describe('a container, whose own disk is in no list of mounts', () => {
  // As that of `docker run -v <folder>:/data`, with other names: its root is an overlay on the same disk as that folder.
  const MOUNTS = [
    '1002 515 0:94 / / rw,relatime - overlay overlay rw,lowerdir=/var/lib/images/2/fs:/var/lib/images/1/fs,upperdir=/var/lib/images/3/fs,workdir=/var/lib/images/3/work',
    '1004 1002 0:143 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw',
    '1005 1002 0:144 / /dev rw,nosuid - tmpfs tmpfs rw,size=65536k,mode=755',
    '1010 1002 8:64 / /archive rw,relatime - ext4 /dev/sde rw',
    '1011 1002 8:48 /srv/files /data rw,relatime - ext4 /dev/sdd rw,discard,errors=remount-ro,data=ordered',
    ...['hostname', 'hosts', 'resolv.conf'].map((file, i) => `${1012 + i} 1002 8:48 /var/lib/docker/containers/c1/${file} /etc/${file} rw,relatime - ext4 /dev/sdd rw,discard,errors=remount-ro,data=ordered`)
  ].join('\n')
  const TOTAL = 1_081_101_176_832
  const statfs = (free: number, total = TOTAL) => ({ bsize: 4096, blocks: total / 4096, bavail: Math.floor(free / 4096) })
  /** Its disks, as its reader gives them: a block of its own disk was written between one figure and the other. */
  async function read(free: number, archive: [free: number, total: number], mounts = MOUNTS): Promise<Host> {
    const reader = new LinuxSystemReader({
      readFile: async (path) => (path === PROC_MOUNTINFO_PATH ? mounts : null), readDir: async () => null, exec: async () => ({ error: new Error('no'), stdout: '' }), mono: () => 0, platform: 'linux',
      statfs: () => statfs(free), statfsAsync: async (path) => (path === '/data' ? statfs(free - 4096) : statfs(...archive))
    })
    await reader.refresh()
    return machine('linux', reader.snapshot()!.disk)
  }

  test('has that disk once, by the size that both say, and the others as they are', async () => {
    const host = await read(9 * GB, [500 * GB, 512e9])
    assert.deepEqual(host.system!.disk!.volumes!.map(({ name, main }) => [name, main]), [['/archive', undefined], ['/data', undefined]], 'which its reader does not know')
    assert.deepEqual(disksOf(host).map(({ name, isMain, low }) => [name, isMain, low]), [['/data', true, true], ['/archive', false, false]])
    const alerts = new DiskAlerts({ now: () => 0, storage: { get: async () => null, set: async () => {} }, enabled: () => true, log: () => {} })
    await alerts.load()
    assert.deepEqual(alerts.see({ id: 'env-a', name: 'box', disks: disksOf(host) }).map(({ body }) => body), ['Its disk is nearly full: 9 GB free of 1.1 TB'])
  })

  test('and with another as large it is the one that is as full, for the other not to go unseen', async () => {
    const [own, archive] = disksOf(await read(400 * GB, [2 * GB, TOTAL]))
    assert.deepEqual([own!.name, own!.low, archive!.name, archive!.low], ['/data', false, '/archive', true])
  })

  test('and with only another as large, and not as full, both are told, each with its own figures', async () => {
    const without = MOUNTS.split('\n').filter((line) => !line.includes(' /data ')).join('\n')
    const disks = disksOf(await read(400 * GB, [2 * GB, TOTAL], without))
    assert.deepEqual(disks.map(({ name, isMain, free, low }) => [name, isMain, Math.round(free / GB), low]), [[null, true, 400, false], ['/archive', false, 2, true]])
    // What is written between one figure and the other is less than one part in a hundred of it.
    const names = (apart: number) => disksOf(machine('linux', disk(100 * GB, 500 * GB, [volume('/archive', 100 * GB - apart, 500 * GB)]))).map(({ name }) => name)
    assert.deepEqual([names(5 * GB - 1), names(5 * GB)], [['/archive'], [null, '/archive']])
  })

  test('which is so only there: two disks of a size are two where one of them is its own', () => {
    // Its own is as full as the other when it is read again.
    const twins = [volume('/', 2 * GB, 500 * GB, { main: true }), volume('/home', 1 * GB, 500 * GB)]
    assert.deepEqual(disksOf(machine('linux', disk(1 * GB, 500 * GB, twins))).map(({ name, isMain, low }) => [name, isMain, low]), [['/', true, true], ['/home', false, true]])
  })
})

describe('what can be written to, on Linux', () => {
  const only = (text: string) => linuxVolumePlaces(text, '/').map(({ name, readOnly }) => [name, readOnly ?? false])

  test('is told by its filesystem and not by one of its mounts, as where the root is only read', () => {
    const line = (id: number, path: string, mount: string, own: string) => `${id} 1 8:${id === 3 ? 2 : 1} / ${path} ${mount},relatime shared:1 - ext4 /dev/sd${id === 3 ? 'b' : 'a'}1 ${own},errors=remount-ro`
    assert.deepEqual(only([line(1, '/', 'ro', 'rw'), line(2, '/var', 'rw', 'rw'), line(3, '/srv/golden', 'ro', 'ro')].join('\n')), [['/', false], ['/srv/golden', true]])
  })

  test('and where that is not known, by any of its mounts, in any order', () => {
    const [read, written] = ['/dev/sda1 / ext4 ro,relatime 0 0', '/dev/sda1 /var ext4 rw,relatime 0 0']
    for (const lines of [[read, written], [written, read]]) assert.deepEqual(only(lines.join('\n')), [['/', false]])
    assert.deepEqual(only(read), [['/', true]])
  })

  test('a beacon says it, and one with an earlier version is read as before', () => {
    const volumes = [volume('/', 5 * GB, 100 * GB, { main: true }), volume('/srv/golden', 0, 50 * GB, { readOnly: true })]
    const line = encodeBeacon(localSample({ platform: 'linux', system: { net: null, disk: disk(5 * GB, 100 * GB, volumes), gpu: null, battery: null } }), { run: 'run-a', seq: 1, intervalMs: 5_000 })!
    assert.deepEqual(decodeBeacon(line)!.system!.disk!.volumes, volumes)
    assert.match(line, /\["\/",100000000000,95000000000,1\],\["\/srv\/golden",50000000000,50000000000,0,1\]/, 'what is as ever takes no more room')
    assert.deepEqual(decodeBeacon(line.replace(',0,1]', ',0]'))!.system!.disk!.volumes!.map(({ readOnly }) => readOnly), [undefined, undefined])
  })
})

test('sizes are of units of 1000, as disks are sold', () => {
  assert.deepEqual([18e9, 999e9, 1e12, 1.96e12, 750e6].map(diskAmount), [
    { value: 18, digits: 0, unit: 'GB' }, { value: 999, digits: 0, unit: 'GB' }, { value: 1, digits: 1, unit: 'TB' }, { value: 1.96, digits: 1, unit: 'TB' }, { value: 750, digits: 0, unit: 'MB' }
  ])
})
