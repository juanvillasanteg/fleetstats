// Disk alerts: a desktop notification each time that a disk of a host gets nearly full, which src/disk-room.ts says.
//
// - It is sent on the first reading that shows it, as the panel is red from that one on: a disk's room is no guess.
// - One for each time. The next one of the same disk is only after a reading with room to spare: around the limit there
//   is none. Of a disk that is not there, or that could not be read, nothing new is known.
// - Which disks have been told of is kept, for a worker that starts again, as with each update of the plugin, not to tell
//   of them once more. A disk that was nearly full before anything was read is told of once. Orca writes all of a
//   plugin's store each time, so this is written only when it changes.
// - There are at most two an hour for a host, apart from those of its memory (src/alerts.ts). One that does not fit waits.
// - It says how much room is left and of how much, and never the name of the disk: that is what a person wrote or a
//   path, and Orca hands alerts on to the phones paired with it. Nor is the name kept, but only a mark of it.
import { plainName } from './alerts.ts'
import { COUNT_LIMITS, lastEntries } from './bounds.ts'
import { diskAmount, lowOf, type Disk } from './disk-room.ts'
import { t } from './i18n.ts'
import { Kept, markOf, type Store } from './kept.ts'
import { MAX_VOLUMES } from './mac-system.ts'

const KEY = 'disksTold'
/** The mark of the disk that a host runs from. */
const MAIN = 'main'
/** Hosts and disks of each that are kept: more than there can be at once, the oldest going first. */
const HOSTS_MAX = 3 * COUNT_LIMITS.environments
const DISKS_MAX = 3 * MAX_VOLUMES
/** What was told before is read at the start. Once this long has gone by since the first time that Orca could not, a disk
 *  is told of anyway: twice is better than never. */
const WAIT_MS = 60_000
/** How many there can be of a host in any hour. */
const HOUR_MS = 60 * 60_000
const HOUR_MAX = 2

/** The disks of a host in a reading of it (disksOf). `wsl`: it is one, which can have the name of its Windows. */
export type DisksRead = { id: string; name: string; wsl?: boolean; disks: readonly Disk[] }

export type DiskNotice = { id: string; kind: 'disk'; title: string; body: string }

export type DiskAlertsDeps = {
  /** The worker's steady clock. */
  now: () => number
  storage: Store
  enabled: () => boolean
  log: (message: string) => void
}

const sizeOf = (bytes: number): string => {
  const { value, digits, unit } = diskAmount(bytes)
  return `${value.toFixed(digits)} ${unit}`
}

export class DiskAlerts {
  private readonly deps: DiskAlertsDeps
  /** The marks of the disks of each host that have been told of, and have had no room to spare since. */
  private readonly told = new Map<string, Set<string>>()
  private readonly kept: Kept
  /** When it could not be read for the first time. */
  private failedAt: number | null = null
  /** When each was sent in the last hour, by host. */
  private readonly sent = new Map<string, number[]>()

  constructor(deps: DiskAlertsDeps) {
    this.deps = deps
    this.kept = new Kept({
      storage: deps.storage,
      key: KEY,
      take: (id, marks) => {
        for (const mark of lastEntries(marks, DISKS_MAX)) if (typeof mark === 'string') this.add(id, mark)
      },
      give: () => [...this.told].map(([id, marks]) => [id, [...marks]]),
      failed: () => {
        this.failedAt ??= deps.now()
        deps.log('the disks that were told of could not be read or written')
      }
    })
  }

  /** A new reading of a host's disks. Gives the notifications to show, the one with the least room first. With these
   *  alerts turned off there is none, and none counts as told. */
  see({ id, name, wsl, disks }: DisksRead): DiskNotice[] {
    if (!this.told.has(id) && !disks.some(({ low }) => low)) return []
    if (!this.kept.isRead && (this.failedAt === null || this.deps.now() - this.failedAt < WAIT_MS)) {
      void this.load()
      return []
    }
    const marks = new Map(disks.map((disk) => [disk, disk.isMain ? MAIN : markOf(disk.name ?? '')]))
    // Two disks can have one name, and so one mark: it is told again once all of them have room to spare.
    for (const mark of this.told.get(id) ?? []) {
      const those = disks.filter((disk) => marks.get(disk) === mark)
      if (those.length > 0 && those.every(({ clear }) => clear)) this.remove(id, mark)
    }
    return lowOf(disks).flatMap((disk): DiskNotice[] => {
      const mark = marks.get(disk)!
      if (this.told.get(id)?.has(mark) || !this.deps.enabled() || !this.fits(id)) return []
      this.add(id, mark)
      this.keep()
      const body = t(disk.isMain ? 'alert.disk' : 'alert.otherDisk', { free: sizeOf(disk.free), total: sizeOf(disk.total) })
      return [{ id, kind: 'disk', title: plainName(name, id) + (wsl ? ' (WSL)' : ''), body }]
    })
  }

  /** Host `id` is `to` from now on: they are the same computer. */
  move(id: string, to: string): void {
    const marks = this.told.get(id)
    if (!marks) return
    this.told.delete(id)
    for (const mark of marks) this.add(to, mark)
    this.keep()
  }

  /** The person has taken host `id` out. */
  forget(id: string): Promise<void> {
    this.told.delete(id)
    return this.kept.forget(id)
  }

  load(): Promise<void> {
    return this.kept.load()
  }

  save(): Promise<void> {
    return this.kept.save()
  }

  /** Whether there is room for one more of this host in the hour, which then counts as sent. */
  private fits(id: string): boolean {
    const now = this.deps.now()
    const sent = (this.sent.get(id) ?? []).filter((at) => now - at < HOUR_MS)
    if (sent.length >= HOUR_MAX) return false
    this.sent.set(id, [...sent, now])
    return true
  }

  private keep(): void {
    this.kept.touch()
    void this.kept.save()
  }

  private add(id: string, mark: string): void {
    const marks = this.told.get(id) ?? new Set()
    this.told.set(id, marks.add(mark))
    if (marks.size > DISKS_MAX) marks.delete(marks.values().next().value!)
    if (this.told.size > HOSTS_MAX) this.told.delete(this.told.keys().next().value!)
  }

  private remove(id: string, mark: string): void {
    const marks = this.told.get(id)!
    marks.delete(mark)
    if (marks.size === 0) this.told.delete(id)
    this.keep()
  }
}
