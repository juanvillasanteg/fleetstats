// How many notifications there can be of one machine in any hour, of its memory (src/alerts.ts) and of its disks
// (src/disk-alerts.ts). A hostile or flapping machine cannot flood.
//
// Of its memory there are at most 6. Strained alerts stop at 3, and critical alerts and reminders at 5, of everything
// but "stopped answering", which has up to 2 of its own; so one is always left for it, and a critical alert always has
// room after strained ones. A machine that stays critical is reminded every 10 minutes, five times an hour.
//
// Its disks have up to 2, while there is room for them in those 6. They take the place of strained ones, and never of
// what is critical nor of "stopped answering", which do not count them: with both there can be 8.

/** What a notification is: the first at a level, a reminder, "stopped answering", or of a disk. */
export type AlertKind = 'strained' | 'critical' | 'reminder' | 'lost' | 'disk'

const CAP = { windowMs: 60 * 60_000, total: 6, strained: 3, reminder: 5, critical: 5, lost: 2, disk: 2 } as const

export class AlertCap {
  private readonly now: () => number
  private readonly log: (line: string) => void
  /** What was sent in the last hour, by machine. */
  private readonly sent = new Map<string, { at: number; kind: AlertKind }[]>()
  /** When one was last held back, by what it was of and its machine, so that it is logged once an hour. */
  private readonly heldBack = new Map<string, number>()

  /** `now`: the worker's steady clock. */
  constructor(now: () => number, log: (line: string) => void = () => {}) {
    this.now = now
    this.log = log
  }

  /** Whether there is room for one more of this kind, which then counts as sent. */
  take(id: string, kind: AlertKind): boolean {
    const now = this.now()
    const sent = (this.sent.get(id) ?? []).filter(({ at }) => now - at < CAP.windowMs)
    const [disks, lost] = (['disk', 'lost'] as const).map((one) => sent.filter((other) => other.kind === one).length) as [number, number]
    const counted = kind === 'disk' || kind === 'strained' ? sent.length : sent.length - disks
    const own = kind === 'disk' ? disks : kind === 'lost' ? lost : counted - lost
    const hasRoom = counted < CAP.total && own < CAP[kind]
    if (hasRoom) sent.push({ at: now, kind })
    else this.holdBack(`${kind === 'disk' ? 'disk' : 'memory'} alert for ${id}`, sent.length, now)
    this.sent.set(id, sent)
    return hasRoom
  }

  private holdBack(what: string, sent: number, now: number): void {
    if (now - (this.heldBack.get(what) ?? Number.NEGATIVE_INFINITY) < CAP.windowMs) return
    this.heldBack.set(what, now)
    this.log(`${what} held back: ${sent} sent in the last hour`)
  }
}
