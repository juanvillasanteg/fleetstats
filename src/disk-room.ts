// Which disks of a host are nearly full. It is the only place that says so: the panel draws them in red by it, and
// an alert is sent by it (src/disk-alerts.ts), each time from the same reading, so that both say the same at once.
//
// A disk is nearly full when it has less than a tenth of its room free, and less than 25 GB too. A tenth alone is a
// lot of a large disk, and 25 GB are nearly all of a small one.
//
// Not every disk is judged, because some are always full and nothing is wrong. One that is not still says how much
// room it has.
import { SYSTEM_MAX_AGE } from './held.ts'
import type { DiskReading, MachineState, VolumeReading } from './model.ts'

/** It is nearly full with less than one part of this many free... */
const PARTS = 10
/** ...and with less than this free, in bytes. Disks are counted in units of 1000, as they are sold. */
const LITTLE = 25e9
/** It is out of danger with this many times that much, and not before: the room of a disk goes up and down all the
 *  time, and around the limit it would be nearly full again and again. */
const OUT_OF_DANGER = 1.5
/** What is smaller than this is a partition to start from, or an image that is always full. */
const LEAST = 2 ** 30
/** A drive of Windows smaller than this, and that Windows is not on, is where makers leave what brings the computer
 *  back. */
const WINDOWS_LEAST = 32e9

/** Two figures of what is used of a disk can be of the same one with less than this part of it between them. */
const SAME = 0.01

/** A disk of a host with how much room it has. */
export type Disk = {
  /** Null for the one it runs from when it is not known. */
  name: string | null
  /** The host runs from it. */
  isMain: boolean
  free: number
  total: number
  /** It is nearly full. */
  low: boolean
  /** It has room to spare. One between the two is neither, and so is one that is not judged. */
  clear: boolean
}

/** Whether a disk is one to fill up little by little, by what is known of it. A host with an earlier version says no more
 *  than its name and its size. */
function isJudged({ name, totalBytes, main, readOnly }: VolumeReading, { platform, wsl }: MachineState['host']): boolean {
  // Nothing can be written to it, so it is as full as it was made.
  if (readOnly || totalBytes < LEAST) return false
  // That of a WSL is a file on a disk of its Windows, so much room says nothing. But with none, nothing is written in it.
  if (main) return true
  // What else a WSL has is of its Windows.
  if (wsl) return false
  // Nearly always one that is plugged in, and one with the copies of Time Machine is full by design.
  if (platform === 'darwin') return false
  // By where it is, as "/home". What the desktop mounts as it is plugged in goes by its own name (src/linux-system.ts).
  if (platform === 'linux') return name.startsWith('/')
  // A large one that is plugged in by USB looks the same as one that is inside.
  if (platform === 'win32') return totalBytes >= WINDOWS_LEAST
  return false
}

/** The one of these that a host runs from, if it is among them. In a container none says so, because its root is over one
 *  of them: that is as large as the host says that its own is, to the byte, and as full, but for what is written between
 *  one figure and the other. */
function ownOf(volumes: readonly VolumeReading[], { totalBytes, usedBytes }: DiskReading): VolumeReading | undefined {
  const isAlike = (volume: VolumeReading): boolean => volume.totalBytes === totalBytes && Math.abs(volume.usedBytes - (usedBytes ?? 0)) < totalBytes * SAME
  return volumes.find(({ main }) => main) ?? volumes.find(isAlike)
}

/** The disks of a host that could be read, the one that it runs from first. */
export function disksOf({ host, system }: Pick<MachineState, 'host' | 'system'>): Disk[] {
  if (!system?.disk) return []
  const { totalBytes, usedBytes, spaceAgeMs = 0, volumes = [] } = system.disk
  const listed = ownOf(volumes, system.disk)
  const isKnown = totalBytes !== null && usedBytes !== null
  const own = isKnown ? { name: '', ...listed, main: true, totalBytes, usedBytes } : listed
  // A paired host can go on saying for longer than this one what it read last.
  const isNow = isKnown && spaceAgeMs <= SYSTEM_MAX_AGE.spaceMs
  return [...(own ? [own] : []), ...volumes.filter((volume) => volume !== listed)].filter((volume) => volume.totalBytes > 0).map((volume) => {
    const { name, totalBytes: total, usedBytes: used, main: isMain = false } = volume
    const free = Math.max(0, total - used)
    const limit = Math.min(total / PARTS, LITTLE)
    const judged = (!isMain || isNow) && isJudged(volume, host)
    return { name: name || null, isMain, free, total, low: judged && free < limit, clear: judged && free >= OUT_OF_DANGER * limit }
  })
}

/** Those that are nearly full, the one with the least room first. */
export const lowOf = (disks: readonly Disk[]): Disk[] => disks.filter(({ low }) => low).sort((a, b) => a.free - b.free)

/** How full it is, in %. */
export const fullnessOf = ({ free, total }: Pick<Disk, 'free' | 'total'>): number => (1 - free / total) * 100

/** The size of a disk, or of its room, as it is said: how many of which unit, and with how many decimals. */
export function diskAmount(bytes: number): { value: number; digits: 0 | 1; unit: 'TB' | 'GB' | 'MB' } {
  if (bytes >= 1e12) return { value: bytes / 1e12, digits: 1, unit: 'TB' }
  return bytes >= 1e9 ? { value: bytes / 1e9, digits: 0, unit: 'GB' } : { value: bytes / 1e6, digits: 0, unit: 'MB' }
}
