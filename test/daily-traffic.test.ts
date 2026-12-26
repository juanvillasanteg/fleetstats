// How much is moved each day (src/daily-traffic.ts): which day it is, what is counted and what cannot be known,
// and that it is still there after Orca closes, whatever happens to what was kept. Everything is invented.
import { assert, describe, test } from 'orca/testing'
import { DailyTraffic, DAYS_KEPT, SAVE_MS } from '../src/daily-traffic.ts'
import { DAYS_TOLD, dayOf } from '../src/days.ts'
import type { DayTotals } from '../src/model.ts'
import { dice, fakeStore, inZone } from './helpers.ts'

const [SECOND, MINUTE, HOUR, DAY] = [1_000, 60_000, 3_600_000, 86_400_000]
const [MB, GB] = [1e6, 1e9]
const TUESDAY = Date.UTC(2027, 0, 12) / DAY
/** 10:00 of that day, in whichever time zone this is. */
const ten = (): number => new Date(2027, 0, 12, 10).getTime()

const ZONES = ['UTC', 'Europe/Madrid', 'Asia/Kolkata', 'America/St_Johns', 'Pacific/Chatham', 'Australia/Lord_Howe', 'America/Santiago', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']

/** A computer with its counters, and Orca open on it or not. */
class Computer {
  now: number
  booted: number
  adapter = 'eth0'
  counters = new Map<string, { rx: number; tx: number }>()
  traffic!: DailyTraffic
  readonly disk = fakeStore()
  readonly logged: string[] = []
  private reads = 0

  constructor(now = ten(), up = 5 * HOUR) {
    this.now = now
    this.booted = now - up
  }
  get counter(): { rx: number; tx: number } {
    let counter = this.counters.get(this.adapter)
    if (!counter) this.counters.set(this.adapter, (counter = { rx: 0, tx: 0 }))
    return counter
  }
  async open(): Promise<this> {
    this.traffic = new DailyTraffic({ ...(this.disk.store as object), now: () => this.now, log: (line: string) => void this.logged.push(line) } as never)
    await this.traffic.load()
    return this
  }
  move(rx: number, tx = rx / 10): this {
    this.counter.rx += rx
    this.counter.tx += tx
    return this
  }
  /** A reading, `after` some time. */
  read(after = 5 * SECOND, says: { rx: number; tx: number } = this.counter): this {
    this.now += after
    this.traffic.see('local', { netCount: { of: this.adapter, ...says, at: (this.reads += 1) }, uptimeSec: Math.round((this.now - this.booted) / 1_000) })
    return this
  }
  /** The clock is set, by so much. Some work out from it for how long they have been on, as a Mac does. */
  setClock(by: number, uptimeToo = false): this {
    this.now += by
    if (!uptimeToo) this.booted += by
    return this
  }
  /** Two readings with nothing moved, for all there was before to be counted. */
  settle(): this {
    return this.read().read()
  }
  restart(): this {
    this.booted = this.now
    this.counters.clear()
    return this
  }
  get told(): DayTotals | null {
    return this.traffic.of('local')
  }
  /** What there is of a day, or undefined where it was not counted. */
  on(day: number): [number, number] | undefined {
    const found = this.told?.days.find(([one]) => one === day)
    return found && [found[1], found[2]]
  }
}
const opened = (now?: number, up?: number): Promise<Computer> => new Computer(now, up).open()

describe('the day it is', () => {
  test('is that of the calendar in every time zone, on days of 23 and of 25 hours too', async () => {
    for (const zone of ZONES) {
      await inZone(zone, () => {
        const written = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' })
        const long = new Map<number, number>()
        // A year, with each of its changes of the clock.
        for (let at = Date.UTC(2027, 0, 1, 0, 0, 1); at < Date.UTC(2028, 0, 2); at += 15 * MINUTE) {
          const [month, day, year] = written.format(at).split('/').map(Number) as [number, number, number]
          assert.equal(dayOf(at), Date.UTC(year, month - 1, day) / DAY, `${zone}, ${new Date(at).toISOString()}`)
          long.set(dayOf(at), (long.get(dayOf(at)) ?? 0) + 0.25)
        }
        const hours = [...long.values()].slice(1, -1)
        const changes = zone === 'Australia/Lord_Howe' ? [23.5, 24.5] : ['Europe/Madrid', 'America/St_Johns', 'Pacific/Chatham', 'America/Santiago'].includes(zone) ? [23, 25] : []
        assert.deepEqual([...new Set(hours)].filter((length) => length !== 24).sort(), changes, zone)
      })
    }
  })

  test('starts and ends at its midnight, to the second', async () => {
    for (const zone of ZONES) {
      await inZone(zone, () => {
        const midnight = new Date(2027, 0, 13).getTime()
        assert.deepEqual([dayOf(midnight - 1), dayOf(midnight), dayOf(midnight + DAY - 1), dayOf(midnight + DAY)].map((day) => day - TUESDAY), [0, 1, 1, 2], zone)
      })
    }
  })
})

describe('what is counted', () => {
  test('is how far the counters go, whatever the time between two readings', async () => {
    const pc = (await opened()).move(700 * GB).read()
    for (const after of [500, 5 * SECOND, 40 * SECOND, 2 * HOUR]) pc.move(3 * MB, MB).read(after)
    pc.settle()
    assert.deepEqual(pc.told, { today: TUESDAY, since: TUESDAY, days: [[TUESDAY, 12 * MB, 4 * MB]] }, 'and not what they said before the first one')
  })

  test('is nothing yet, and not zero, until there is something to compare', async () => {
    const pc = await opened()
    assert.equal(pc.told, null)
    assert.equal(pc.read().told, null)
    pc.traffic.see('local', { uptimeSec: 100 })
    assert.equal(pc.told, null, 'without an adapter')
    assert.deepEqual(pc.settle().on(TUESDAY), [0, 0], 'and now it is known that there was none')
  })

  test('leaves out a reading that is told again because the next one failed', async () => {
    const pc = (await opened()).read()
    for (let i = 0; i < 4; i += 1) {
      pc.move(MB, MB).read()
      const { rx, tx } = pc.counter
      for (let again = 0; again < 3; again += 1) pc.traffic.see('local', { netCount: { of: 'eth0', rx, tx, at: i + 2 }, uptimeSec: 18_000 })
    }
    assert.deepEqual(pc.settle().on(TUESDAY), [4 * MB, 4 * MB])
    const odd = { of: 'eth0', rx: 51 * GB, tx: 51 * GB, at: 99 }
    for (let again = 0; again < 3; again += 1) pc.traffic.see('local', { netCount: odd, uptimeSec: 18_100 })
    assert.deepEqual(pc.move(MB, MB).settle().on(TUESDAY), [5 * MB, 5 * MB], 'one that is wrong is not confirmed by itself')
  })

  test('goes on from where they are when they go back, as with an adapter that was turned off', async () => {
    const pc = (await opened()).move(50 * GB).read().move(2 * MB, 2 * MB).settle()
    pc.counters.clear()
    pc.move(MB, MB).read().move(3 * MB, 3 * MB).settle()
    assert.deepEqual(pc.on(TUESDAY), [5 * MB, 5 * MB], 'without what there was of them at the first reading, which can be of any time')
  })

  test('is all that they say once the computer has started again', async () => {
    const pc = (await opened()).move(50 * GB).read().move(2 * MB, 2 * MB).settle()
    pc.restart().move(4 * MB, 3 * MB).read(90 * SECOND).settle()
    assert.deepEqual(pc.on(TUESDAY), [6 * MB, 5 * MB])
  })

  test('does not take a clock that is put right for a start', async () => {
    const pc = (await opened()).move(50 * GB).read().move(MB, MB).settle()
    // A Mac over SSH works out for how long it has been on from its clock.
    pc.booted += 40 * SECOND
    pc.adapter = 'en7'
    pc.move(9 * GB).settle()
    assert.deepEqual(pc.on(TUESDAY), [MB, MB])
  })

  test('leaves out what a counter says for a moment, too low or too high', async () => {
    for (const odd of [0, 12, 51 * GB, 700 * GB, Number.MAX_SAFE_INTEGER]) {
      const pc = (await opened()).move(50 * GB, 50 * GB).read().move(MB, MB).settle()
      pc.read(5 * SECOND, { rx: odd, tx: odd })
      pc.move(MB, MB).read().move(MB, MB).settle()
      assert.deepEqual(pc.on(TUESDAY), [3 * MB, 3 * MB], String(odd))
    }
  })

  test('is not more than there was when two of these come one after the other', async () => {
    const pc = (await opened()).move(50 * GB).read().move(MB, MB).settle()
    pc.counters.clear()
    pc.move(MB).read().read(5 * SECOND, { rx: 90 * GB, tx: 90 * GB })
    pc.move(MB, MB).read().move(MB, MB).settle()
    assert.deepEqual(pc.on(TUESDAY), [2 * MB, 2 * MB])
  })

  test('goes on when the clock is put back a little, and leaves out what there was when it is by much', async () => {
    const pc = (await opened()).move(50 * GB).read().move(MB, MB).settle()
    pc.move(2 * MB, 2 * MB).setClock(-7 * SECOND).read().move(4 * MB, 4 * MB).settle()
    assert.deepEqual(pc.on(TUESDAY), [7 * MB, 7 * MB])
    pc.move(GB, GB).setClock(-3 * HOUR).read().move(MB, MB).settle()
    assert.deepEqual(pc.on(TUESDAY), [8 * MB, 8 * MB], 'nobody knows when that was')
  })

  test('begins again when a host over SSH is another computer, whatever its counters and its uptime say', async () => {
    const pc = (await opened()).settle().move(MB, MB).settle()
    let at = 100
    const read = (who: string, rx: number, uptimeSec: number): void => {
      pc.now += 5 * SECOND
      pc.traffic.see('env-a', { who, netCount: { of: 'eth0', rx, tx: rx, at: (at += 1) }, uptimeSec })
    }
    for (const rx of [30 * GB, 30 * GB + MB, 30 * GB + MB]) read('build one', rx, 9_000)
    // One that started later, which is not the first one started again; and the alias taken to a third.
    for (const rx of [70 * GB, 70 * GB + MB, 70 * GB + MB]) read('db two', rx, 600)
    for (const rx of [90 * GB, 90 * GB + MB, 90 * GB + MB]) read('db three', rx, 90_000)
    assert.deepEqual(pc.traffic.of('env-a')!.days, [[TUESDAY, 3 * MB, 3 * MB]])
  })

  test('goes on from a counter that has jumped further than any adapter goes', async () => {
    const pc = (await opened()).read().move(MB, MB).settle()
    pc.move(5e15, 0).read().move(MB, MB).settle()
    assert.deepEqual(pc.on(TUESDAY), [2 * MB, 2 * MB])
  })

  test('does not add up what goes through a VPN and what that takes of the adapter under it', async () => {
    const pc = (await opened()).move(20 * GB, 0).read().move(5 * MB, 0).settle()
    const wired = pc.counter
    for (let i = 0; i < 10; i += 1) {
      pc.adapter = 'tun0'
      pc.move(MB, 0).read().read()
      wired.rx += 1.1 * MB
    }
    pc.adapter = 'eth0'
    pc.read().move(2 * MB, 0).settle()
    assert.deepEqual(pc.on(TUESDAY), [16 * MB, 0], '5 before it, 9 of the 10 through it, for one was before its first reading, and 2 after')
  })

  test('does not add up another adapter\'s past when it takes the place of the first', async () => {
    const pc = (await opened()).read().move(MB, MB).settle()
    pc.adapter = 'wlan0'
    pc.move(80 * GB).read().move(MB, MB).settle()
    pc.adapter = 'eth0'
    pc.move(30 * GB).settle()
    assert.deepEqual(pc.on(TUESDAY), [2 * MB, 2 * MB])
  })

  test('is of the day it is read on, and around midnight of the next one', async () => {
    await inZone('Asia/Kolkata', async () => {
      const midnight = new Date(2027, 0, 13).getTime()
      const pc = (await opened(midnight - 12 * SECOND)).read().move(MB, MB).read()
      assert.equal(dayOf(pc.now), TUESDAY)
      pc.move(5 * MB, 5 * MB).read().move(7 * MB, 7 * MB).settle()
      assert.deepEqual([pc.on(TUESDAY), pc.on(TUESDAY + 1), pc.told!.today], [[MB, MB], [12 * MB, 12 * MB], TUESDAY + 1])
    })
  })

  test('stays on its day when the clock changes and when the computer is taken somewhere else', async () => {
    await inZone('Europe/Madrid', async () => {
      // The Sunday of 25 hours, a reading every minute, 10 kB in each.
      const from = new Date(2027, 9, 31).getTime()
      const pc = await opened(from - 5 * MINUTE)
      while (pc.now < from + 26 * HOUR) pc.move(10_000, 10_000).read(MINUTE)
      const sunday = dayOf(from)
      assert.deepEqual(pc.on(sunday), [25 * 60 * 10_000, 25 * 60 * 10_000])
      const before = pc.told!
      // To the west it is Sunday again; to the east, Monday already.
      process.env.TZ = 'America/Los_Angeles'
      assert.deepEqual([pc.told!.today, pc.on(sunday)], [sunday, before.days.find(([day]) => day === sunday)!.slice(1)])
      pc.move(MB, MB).settle()
      assert.equal(pc.on(sunday)![0], 25 * 60 * 10_000 + MB + 10_000, 'where it goes on')
      process.env.TZ = 'Asia/Tokyo'
      const { today, days } = pc.move(3 * MB, 3 * MB).settle().told!
      assert.deepEqual([today, days.find(([day]) => day === sunday)![1]], [sunday + 1, 25 * 60 * 10_000 + MB + 10_000])
    })
  })
})

describe('while Orca was closed', () => {
  const closed = async (now = ten()): Promise<Computer> => {
    const pc = (await opened(now)).move(50 * GB).read().move(MB, MB).settle()
    await pc.traffic.save()
    return pc
  }

  test('what was moved is counted if it is of the same day', async () => {
    const pc = await closed()
    await pc.move(2 * GB, GB).open()
    pc.read(6 * HOUR).settle()
    assert.deepEqual(pc.on(TUESDAY), [2 * GB + MB, GB + MB])
  })

  test('and all since the computer started, if that was today', async () => {
    const pc = await closed()
    pc.now += 20 * HOUR
    await pc.restart().move(4 * GB, GB).open()
    pc.read(30 * MINUTE).settle()
    assert.deepEqual([pc.on(TUESDAY), pc.on(TUESDAY + 1)], [[MB, MB], [4 * GB, GB]])
  })

  test('but only what the counters have gone on when they are already past what they were', async () => {
    const pc = (await opened()).move(200 * MB, 200 * MB).read().settle()
    await pc.traffic.save()
    pc.now += HOUR
    await pc.restart().move(4 * GB, 4 * GB).open()
    pc.read(30 * MINUTE).settle()
    // Whether it did start again is only as sure as its clock: less than there was, and never more.
    assert.deepEqual(pc.on(TUESDAY), [3_800 * MB, 3_800 * MB])
  })

  test('is missing when the clock was ahead as it closed: nobody knows whether there was a midnight', async () => {
    // The second time, it is of the day on which it is opened, by a clock that was wrong.
    for (const ahead of [2 * DAY, 23 * HOUR]) for (const uptimeToo of [false, true]) {
      const pc = await closed()
      await pc.setClock(ahead, uptimeToo).settle().traffic.save()
      await pc.setClock(-ahead, uptimeToo).move(30 * GB, 30 * GB).open()
      pc.read(20 * HOUR).move(MB, MB).settle()
      assert.deepEqual(pc.on(TUESDAY + 1), [MB, MB], `${ahead / HOUR} h, ${uptimeToo}`)
    }
  })

  test('is missing when nobody knows of which day it is, and so are the days that were not counted', async () => {
    const pc = await closed()
    await pc.move(2 * GB, GB).open()
    pc.read(4 * DAY).move(MB, MB).settle()
    assert.deepEqual(pc.told, { today: TUESDAY + 4, since: TUESDAY, days: [[TUESDAY, MB, MB], [TUESDAY + 4, MB, MB]] })
  })

  test('and so when it started before that midnight, whatever it has been doing since', async () => {
    const pc = await closed()
    pc.now += 6 * HOUR
    await pc.restart().move(4 * GB, GB).open()
    pc.read(14 * HOUR).settle()
    assert.deepEqual(pc.told!.days, [[TUESDAY, MB, MB], [TUESDAY + 1, 0, 0]])
  })

  test('and when the counters are others, or have gone back', async () => {
    for (const change of [(pc: Computer) => void (pc.adapter = 'wlan0'), (pc: Computer) => pc.counters.clear()]) {
      const pc = await closed()
      change(pc)
      await pc.move(2 * GB, GB).open()
      pc.read(HOUR).move(MB, MB).settle()
      assert.deepEqual(pc.on(TUESDAY), [2 * MB, 2 * MB])
    }
  })

  test('nothing is lost when only Orca is cut off, and no more than since the last time it was written when all is', async () => {
    const only = (await closed()).move(3 * MB, 3 * MB).settle()
    await only.open()
    assert.deepEqual(only.move(MB, MB).settle().on(TUESDAY), [5 * MB, 5 * MB])
    const all = (await closed()).move(3 * MB, 3 * MB).settle()
    await all.restart().open()
    assert.deepEqual(all.move(MB, MB).read(70 * SECOND).settle().on(TUESDAY), [2 * MB, 2 * MB])
  })
})

test('whatever happens to a computer in two months, no day has more than what it moved', async () => {
  for (let seed = 1; seed <= 12; seed += 1) {
    const roll = dice(seed)
    const pc = await opened(ten(), HOUR)
    /** What went through its adapters each day, a VPN's only once. */
    const truth = new Map<number, number>()
    let running = true
    const moves = (bytes: number, day: number): void => {
      truth.set(day, (truth.get(day) ?? 0) + bytes)
      if (pc.adapter === 'tun0') {
        const under = pc.counters.get('eth0') ?? { rx: 0, tx: 0 }
        under.rx += bytes
        pc.counters.set('eth0', under)
        // What a VPN gives is less than what it takes.
        pc.move(Math.floor(bytes * 0.9), 0)
      } else pc.move(bytes, 0)
    }
    for (const end = pc.now + 60 * DAY; pc.now < end; ) {
      const event = roll(100)
      if (event < 3) pc.restart()
      else if (event < 6) pc.counters.delete(pc.adapter)
      else if (event < 14) pc.adapter = ['eth0', 'wlan0', 'tun0'][roll(3)]!
      else if (event < 20) {
        if (running) await pc.traffic.save()
        else await pc.open()
        running = !running
      } else if (event < 22 && running) await pc.open()
      // Some hours, or a few readings.
      const [times, every] = event % 5 === 0 ? [1 + roll(14), HOUR] : [3 + roll(20), 5 * SECOND]
      for (let i = 0; i < times; i += 1) {
        moves(roll(50) * MB, dayOf(pc.now))
        if (!running) pc.now += every
        else if (event % 11 === 0 && i === 1) pc.read(every, { rx: roll(9) * GB, tx: 0 })
        else pc.read(every)
      }
    }
    if (!running) await pc.open()
    pc.settle()
    const { days } = pc.told!
    assert.ok(days.length > 15, `${seed}: ${days.length} days`)
    let [counted, moved] = [0, 0]
    for (const [day, rx] of days) {
      // A reading that straddles its midnight has some of the day before.
      assert.ok(rx <= (truth.get(day) ?? 0) + 50 * MB, `${seed}, day ${day - TUESDAY}: ${rx} of ${truth.get(day)}`)
      counted += rx
      moved += truth.get(day) ?? 0
    }
    assert.ok(counted > moved * 0.3, `${seed}: and much of it is there, for all that goes wrong: ${counted} of ${moved}`)
  }
})

describe('what is kept', () => {
  /** Some days with a reading of 1 MB each, saved every evening. */
  async function lived(count: number): Promise<Computer> {
    const pc = await opened()
    for (let i = 0; i < count; i += 1) {
      pc.settle().move(MB, MB).settle()
      await pc.traffic.save()
      pc.now += DAY
    }
    pc.now -= DAY
    return pc
  }

  test('is still there after Orca closes, for as many days as are told of and no more than a few others', async () => {
    const pc = await lived(DAYS_KEPT + 25)
    const before = pc.told!
    assert.deepEqual([before.days.length, before.today - before.since], [DAYS_TOLD, DAYS_KEPT - 1])
    await pc.open()
    assert.deepEqual(pc.told, before)
    const kept = pc.disk.files.storage.traffic as { local: { days: unknown[] } }
    assert.equal(kept.local.days.length, DAYS_KEPT)
  })

  test('is a pair of figures for each day, and of the adapter only what tells it from another', async () => {
    const pc = await opened()
    pc.adapter = 'Home of Example'
    pc.settle().move(MB, 2 * MB).settle()
    await pc.traffic.save()
    pc.now += DAY
    pc.settle().settle()
    await pc.traffic.save()
    const { local } = pc.disk.files.storage.traffic as { local: { days: unknown; from: object } }
    assert.deepEqual([local.days, Object.keys(local.from).sort()], [[[TUESDAY, MB, 2 * MB], [TUESDAY + 1, 0, 0]], ['of', 'rx', 'tx', 'up', 'when', 'who']])
    assert.deepEqual([Object.keys(pc.disk.files.storage), pc.disk.files.settings], [['traffic'], {}], 'in one place')
    assert.equal(/Home|Example/.test(JSON.stringify([pc.disk.files, pc.logged])), false)
  })

  test('is written once each time it is asked for, and not when there is nothing new', async () => {
    const pc = await lived(3)
    assert.deepEqual(pc.disk.writes, { storage: 3, settings: 0 })
    await pc.traffic.save()
    assert.deepEqual(pc.disk.writes, { storage: 3, settings: 0 })
    for (let i = 0; i < 10; i += 1) {
      pc.settle()
      await pc.traffic.save()
    }
    assert.deepEqual(pc.disk.writes, { storage: 13, settings: 0 })
    assert.ok(SAVE_MS >= 5 * MINUTE, 'a reading comes every 5 s')
  })

  test('begins again when it cannot be understood any more, and says since when', async () => {
    for (const broken of [undefined, null, 'half of it', [], { local: 7 }, { local: { days: 'x' } }]) {
      const pc = await lived(4)
      pc.disk.files.storage.traffic = broken
      await pc.open()
      assert.equal(pc.told, null, JSON.stringify(broken))
      pc.settle().move(MB, MB).settle()
      await pc.traffic.save()
      await pc.open()
      assert.deepEqual(pc.told, { today: TUESDAY + 3, since: TUESDAY + 3, days: [[TUESDAY + 3, MB, MB]] })
    }
  })

  test('when it is cut short, has still the days that can be read, of the hosts there can be', async () => {
    const pc = await lived(4)
    pc.disk.files.storage.traffic = { local: { days: [[TUESDAY + 3, 5, 6], [TUESDAY + 2], [TUESDAY + 1, -4, 2], ['x', 1, 1], [TUESDAY, 1, 1.5], null], from: { of: 'x' } }, 'a b': { days: [[TUESDAY, 1, 1]] } }
    await pc.open()
    assert.deepEqual([pc.told!.days, pc.logged], [[[TUESDAY + 3, 5, 6]], []])
    await pc.settle().traffic.save()
    assert.deepEqual(Object.keys(pc.disk.files.storage.traffic as object), ['local'])
  })

  test('is not taken for lost when it cannot be read just now, and what was counted meanwhile is added', async () => {
    const pc = await lived(2)
    pc.disk.refuses.storage = 'reading'
    const before = structuredClone(pc.disk.files)
    await pc.open()
    pc.settle().move(3 * MB, 3 * MB).settle()
    await pc.traffic.save()
    assert.deepEqual([pc.disk.files, pc.on(TUESDAY + 1), pc.logged.length], [before, [3 * MB, 3 * MB], 2])
    pc.disk.refuses.storage = false
    await pc.traffic.save()
    await pc.open()
    assert.deepEqual(pc.told!.days, [[TUESDAY, MB, MB], [TUESDAY + 1, 4 * MB, 4 * MB]])
  })

  test('of a host that is another one from now on is of that one, unless it has its own; and goes when it is forgotten', async () => {
    const pc = await opened()
    pc.disk.files.storage.traffic = Object.fromEntries(['ssh-1', 'ssh-2', 'env-b'].map((id, i) => [id, { days: [[TUESDAY, i + 1, 0]], from: null }]))
    await pc.open()
    const days = (...ids: string[]): (number | undefined)[] => ids.map((id) => pc.traffic.of(id)?.days[0]![1])
    pc.traffic.move('ssh-1', 'env-a')
    pc.traffic.move('ssh-2', 'env-b')
    pc.traffic.move('nobody', 'env-c')
    assert.deepEqual(days('env-a', 'env-b', 'env-c', 'ssh-1', 'ssh-2'), [1, 3, undefined, undefined, undefined])
    await pc.traffic.forget('env-a')
    assert.deepEqual([days('env-a'), Object.keys(pc.disk.files.storage.traffic as object)], [[undefined], ['env-b']])
    // Also while the store does not answer, with what is there and what has been counted since.
    pc.disk.refuses.storage = 'reading'
    await pc.open()
    for (const at of [1, 2, 3]) pc.traffic.see('env-b', { netCount: { of: 'eth0', rx: at, tx: at, at }, uptimeSec: 9_000 })
    assert.deepEqual(days('env-b'), [1])
    await pc.traffic.forget('env-b')
    pc.disk.refuses.storage = false
    await pc.settle().traffic.save()
    assert.deepEqual([days('env-b'), Object.keys(pc.disk.files.storage.traffic as object)], [[undefined], ['local']])
  })

  test('what cannot be written is written the next time', async () => {
    const pc = (await opened()).settle().move(MB, MB).settle()
    pc.disk.refuses.storage = 'writing'
    await pc.traffic.save()
    pc.disk.refuses.storage = false
    await pc.traffic.save()
    await pc.open()
    assert.deepEqual(pc.on(TUESDAY), [MB, MB])
  })

  test('a clock that was wrong for a while takes the place of no day, nor changes since when there is something', async () => {
    for (const wrong of [Date.UTC(1970, 0, 1, 5), Date.UTC(2055, 5, 5, 5)]) {
      const pc = await lived(DAYS_KEPT - 5)
      const { days, since } = pc.told!
      const right = pc.now
      pc.now = wrong
      pc.move(MB, MB).settle().move(MB, MB).settle()
      await pc.traffic.save()
      pc.now = right
      pc.settle()
      await pc.traffic.save()
      await pc.open()
      assert.deepEqual([pc.told!.days, pc.told!.since], [days, since], String(wrong))
    }
  })
})
