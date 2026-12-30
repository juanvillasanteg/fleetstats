// When a WSL of this Windows is come into and left (src/wsl-reader.ts): it is never turned on, nor kept on. By a Windows
// that is not there and a clock that is moved on; that `wsl.exe` does so is seen by tools/smoke-wsl.ts, on a real one.
import { performance } from 'node:perf_hooks'
import { assert, describe, test } from 'orca/testing'
import type { WslProblem } from '../src/model.ts'
import { Wsls, WslFailure } from '../src/wsl.ts'
import { ageIn, FIRST_WAIT_MS, LOOK_MS, OFF_MS, WslReader } from '../src/wsl-reader.ts'
import { wslIdOf } from '../src/wsl-id.ts'
import { decoded } from './fake-hosts.ts'
import { BOOT, DEBIAN, FakeWindows, UBUNTU } from './fake-wsl.ts'
import { inStoppedTime } from './helpers.ts'

type Sim = {
  windows: FakeWindows
  pass(ms: number, step?: number): Promise<void>
  /** What comes of a reading: what is wrong, or `read`. */
  read(reader?: WslReader): Promise<'read' | WslProblem>
  /** What comes of one every so many ms, for some time: each thing once, and when it began. */
  watch(ms: number, every?: number, reader?: WslReader): Promise<[from: number, what: string][]>
  another(): WslReader
  /** Somebody opens a session a second before, and what ends it. */
  person(id?: string): Promise<() => void>
}

/** A Windows with two WSLs that are off, and what reads the first of them. */
async function simulate(use: (sim: Sim) => Promise<void>): Promise<void> {
  await inStoppedTime(async ({ pass, through }) => {
    const windows = new FakeWindows()
    const readers: WslReader[] = []
    const another = (): WslReader => (readers.push(new WslReader(UBUNTU, new Wsls(windows), '1.2.3')), readers.at(-1)!)
    const own = another()
    const read: Sim['read'] = async (reader = own) =>
      through(reader.read(false).then(() => 'read' as const, (error) => {
        if (error instanceof WslFailure) return error.problem
        throw error
      }))
    const start = performance.now()
    const watch: Sim['watch'] = async (ms, every = 5_000, reader = own) => {
      const said: [number, string][] = []
      const from = performance.now()
      for (let at = from; at < from + ms; at += every) {
        const left = Math.max(0, at - performance.now())
        // Nothing here needs to be told to less than a second over hours.
        await pass(left, left >= 30_000 ? 1_000 : undefined)
        const what = await read(reader)
        if (said.at(-1)?.[1] !== what) said.push([Math.round((at - start) / 1_000), what])
      }
      return said
    }
    const person = async (id: string = UBUNTU): Promise<() => void> => {
      const leave = windows.person(id)
      await pass(1_000)
      return leave
    }
    await use({ windows, pass, read, watch, another, person })
    for (const reader of readers) reader.close()
  })
}

const isOn = (windows: FakeWindows, id: string = UBUNTU): boolean => windows.one(id).on !== null

describe('it is never turned on', () => {
  test('one that is off is asked for and not come into, and is read as soon as somebody turns it on', () =>
    simulate(async ({ windows, watch, read, person, pass }) => {
      assert.deepEqual(await watch(60_000), [[0, 'wsl-off']])
      assert.deepEqual([windows.entered, windows.turnedOn, isOn(windows)], [0, [], false])
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
      assert.deepEqual([windows.entered, windows.turnedOn], [1, []])
    }))

  test('another one that is on is nothing to it', () =>
    simulate(async ({ windows, read, person }) => {
      await person(DEBIAN)
      assert.equal(await read(), 'wsl-off')
      assert.equal(windows.entered, 0)
    }))

  test('one that is turned off while it is read is off in the same reading, and stays so', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      await person()
      assert.deepEqual((await watch(15_000)).map(([, what]) => what), ['read'])
      windows.turnOff(UBUNTU)
      assert.equal(await read(), 'wsl-off')
      assert.deepEqual((await watch(60_000)).map(([, what]) => what), ['wsl-off'])
      // Also in the middle of one.
      await person()
      await pass(4_000)
      windows.one(UBUNTU).over = { now: null }
      const reading = read()
      await pass(200)
      windows.turnOff(UBUNTU)
      assert.equal(await reading, 'wsl-off')
      assert.deepEqual([windows.turnedOn, windows.entered], [[], 2])
    }))

  test('from inside too, when the list goes on for a moment saying that it is on', () =>
    simulate(async ({ windows, read, person }) => {
      await person()
      assert.equal(await read(), 'read')
      const { on } = windows.one(UBUNTU)
      windows.turnOff(UBUNTU)
      windows.one(UBUNTU).on = on
      setTimeout(() => (windows.one(UBUNTU).on = null), 200)
      assert.equal(await read(), 'wsl-off')
      assert.deepEqual([windows.turnedOn, windows.entered], [[], 1])
    }))

  test('one that is turned off between asking and coming in is noticed, left in that reading and not come into again', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      await person()
      windows.afterLook = () => windows.turnOff(UBUNTU)
      assert.equal(await read(), 'wsl-off')
      assert.deepEqual(windows.turnedOn, ['Ubuntu'], 'there is no way for it not to happen')
      assert.equal(windows.one(UBUNTU).sessions.size, 0)
      windows.afterLook = () => undefined
      assert.ok(isOn(windows))
      // It turns itself off again, however often it is looked at.
      assert.deepEqual((await watch(14_000, 1_000)).map(([, what]) => what), ['wsl-off'])
      await pass(2_000)
      assert.deepEqual([isOn(windows), await read(), windows.entered], [false, 'wsl-off', 1])
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
    }))

  test('and nothing that a reading does by itself comes in without asking: not even the second try of one with no answer', () =>
    simulate(async ({ windows, read, pass, person, another }) => {
      await person()
      assert.equal(await read(), 'read')
      windows.one(UBUNTU).over = { now: null }
      const reading = read()
      await pass(8_500)
      assert.equal(await reading, 'broken')
      assert.equal(windows.entered, 1)
      // Nor when that is the first question of a session.
      const first = read(another())
      await pass(13_000)
      assert.deepEqual([await first, windows.entered], ['broken', 2])
    }))

  // Those 15 s that it would need to turn itself off, and not many more; or as soon as their session is seen in Windows.
  for (const [listed, from, to] of [[null, 15_000, OFF_MS + 1_000], ['persons', 0, 5_000]] as const) {
    test(`and when it was somebody else who turned it on right then, it is read as soon as that is known, ${listed ? 'by the processes of Windows' : 'also without them'}`, () =>
      simulate(async ({ windows, watch }) => {
        windows.listed = listed
        await windows.person(UBUNTU)()
        // It is off as it is asked, for the last time, and on again before it is come into.
        windows.afterLook = () => {
          windows.turnOff(UBUNTU)
          windows.person(UBUNTU)
          windows.afterLook = () => undefined
        }
        const said = await watch(60_000, 1_000)
        assert.deepEqual(said.map(([, what]) => what), ['wsl-off', 'read'])
        const took = 1_000 * said[1]![0]
        assert.ok(took > from && took <= to, `${took}`)
        assert.deepEqual([windows.entered, windows.turnedOn], [2, []])
      }))
  }

  test('since when it is on is what its first process says', () => {
    const born = (up: string, start: number): number | null => ageIn({ text: `=/proc/uptime\t${up} 9.00\n=/proc/1/stat\t1 (init(Ub untu)) S 0 ${'0 '.repeat(17)}${start} 1 1`, status: 0 })
    assert.deepEqual([born('100.50', 10_000), born('100.50', 10_050), born('nonsense', 1)], [500, 0, null])
    assert.deepEqual([ageIn(null), ageIn({ text: '', status: 1 })], [null, null])
  })
})

describe('it is not kept on', () => {
  test('once there is nobody else in it the next reading leaves, and it turns itself off', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      const leave = await person()
      assert.deepEqual((await watch(20_000)).map(([, what]) => what), ['read'])
      leave()
      assert.equal(await read(), 'wsl-idle')
      assert.equal(windows.one(UBUNTU).sessions.size, 0)
      assert.deepEqual((await watch(14_000, 2_000)).map(([, what]) => what), ['wsl-idle'])
      await pass(3_000)
      assert.deepEqual([isOn(windows), windows.entered, windows.turnedOn], [false, 1, []])
      // Nobody waits for that: it is asked every few seconds.
      await pass(4_000)
      assert.equal(await read(), 'wsl-off')
    }))

  test('what was said of it while it was left alone is no reason to come in: that is asked again', () =>
    simulate(async ({ windows, read, person, pass }) => {
      windows.idleMs = 60 * 60_000
      await person().then((leave) => leave())
      assert.equal(await read(), 'wsl-idle')
      await pass(FIRST_WAIT_MS - 1_000)
      assert.equal(await read(), 'wsl-idle')
      windows.turnOff(UBUNTU)
      await pass(1_500)
      assert.deepEqual([await read(), windows.entered, windows.turnedOn], ['wsl-off', 1, []])
    }))

  test('nor while it is seldom read: it is looked at in between', () =>
    simulate(async ({ windows, read, pass, person }) => {
      const leave = await person()
      assert.equal(await read(), 'read')
      await pass(3 * LOOK_MS + 1_000)
      assert.equal(windows.one(UBUNTU).sessions.size, 2)
      leave()
      await pass(LOOK_MS)
      assert.equal(windows.one(UBUNTU).sessions.size, 0)
      await pass(windows.idleMs)
      assert.equal(isOn(windows), false)
      assert.equal(await read(), 'wsl-off')
    }))

  test('one that takes longer to turn itself off is left alone for longer each time, and it does in the end', () =>
    simulate(async ({ windows, watch, person }) => {
      windows.idleMs = 5 * 60_000
      await person().then((leave) => leave())
      const entered: number[] = []
      const { enter } = windows
      windows.enter = (name) => (entered.push(performance.now()), enter.call(windows, name))
      const said = await watch(20 * 60_000)
      assert.deepEqual(said.map(([, what]) => what), ['wsl-idle', 'wsl-off'])
      // 30 s, a minute, two, four, and in the eight after that it is over.
      const waits = entered.slice(1).map((at, i) => Math.round((at - entered[i]!) / FIRST_WAIT_MS))
      assert.deepEqual(waits, [1, 2, 4, 8])
      assert.deepEqual([isOn(windows), windows.turnedOn], [false, []])
      // Once it has been off, the first wait is the first one again.
      entered.length = 0
      await person().then((leave) => leave())
      await watch(2 * FIRST_WAIT_MS)
      assert.deepEqual(entered.slice(1).map((at, i) => Math.round((at - entered[i]!) / FIRST_WAIT_MS)), [1])
    }))

  test('and where Windows does not list its processes, who comes back into one that was left is seen after that wait, or as soon as it was off in between', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      windows.listed = null
      await person().then((leave) => leave())
      assert.equal(await read(), 'wsl-idle')
      await pass(5_000)
      const leave = await person()
      const said = await watch(60_000)
      assert.deepEqual(said.map(([, what]) => what), ['wsl-idle', 'read'])
      assert.ok(said[1]![0] >= 30 && said[1]![0] <= 35, `${said[1]![0]}`)
      // The wait begins anew once it has been read.
      leave()
      assert.equal(await read(), 'wsl-idle')
      await pass(20_000)
      assert.equal(await read(), 'wsl-off')
      await person()
      await pass(5_000)
      assert.equal(await read(), 'read')
    }))

  test('and once it has been read again that wait is the first one again', () =>
    simulate(async ({ windows, read, person, pass }) => {
      windows.listed = null
      windows.idleMs = 60 * 60_000
      await person().then((leave) => leave())
      assert.equal(await read(), 'wsl-idle')
      await pass(FIRST_WAIT_MS)
      const leave = await person()
      assert.equal(await read(), 'read')
      leave()
      assert.equal(await read(), 'wsl-idle')
      await person()
      await pass(FIRST_WAIT_MS)
      assert.equal(await read(), 'read')
    }))

  test('the person can have it looked at without waiting', () =>
    simulate(async ({ windows, read, another, person }) => {
      windows.listed = null
      const reader = another()
      await person().then((leave) => leave())
      assert.equal(await read(reader), 'wsl-idle')
      await person()
      assert.equal(await read(reader), 'wsl-idle')
      reader.hurry()
      assert.equal(await read(reader), 'read')
    }))

  test('two FleetStats do not take each other for somebody', () =>
    simulate(async ({ windows, read, watch, another, pass, person }) => {
      const other = another()
      const leave = await person()
      assert.deepEqual([await read(), await read(other)], ['read', 'read'])
      assert.equal(windows.one(UBUNTU).sessions.size, 3)
      leave()
      assert.deepEqual([await read(), await read(other)], ['wsl-idle', 'wsl-idle'])
      await pass(16_000)
      assert.equal(isOn(windows), false)
      assert.deepEqual([await watch(30_000).then((said) => said.map(([, what]) => what)), await read(other)], [['wsl-off'], 'wsl-off'])
      assert.equal(windows.entered, 2)
    }))
})

describe('nobody waits for that when they come back', () => {
  const [HOUR, DAY] = [60 * 60_000, 24 * 60 * 60_000]

  for (const alone of [10_000, HOUR, 9 * HOUR]) {
    test(`with it alone for ${alone / 1_000} s, it is read with the first reading once somebody has opened it, and come into no more than that`, () =>
      simulate(async ({ windows, read, watch, person, pass }) => {
        // It never turns itself off, or not for days.
        windows.idleMs = 10 * DAY
        await person().then((leave) => leave())
        await watch(alone, Math.min(5 * 60_000, alone / 5))
        await pass(5_000)
        const { entered } = windows
        assert.equal(await read(), 'wsl-idle')
        const leave = await person()
        await pass(4_000)
        assert.deepEqual([await read(), windows.entered], ['read', entered + 1])
        // And the wait begins anew after that.
        leave()
        assert.deepEqual((await watch(FIRST_WAIT_MS - 5_000)).map(([, what]) => what), ['wsl-idle'])
        assert.equal(windows.entered, entered + 1)
        await watch(15_000)
        assert.equal(windows.entered, entered + 2)
      }))
  }

  test('also who was only on their way in when it was left', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      windows.idleMs = 10 * DAY
      await person().then((leave) => leave())
      await watch(HOUR, 5 * 60_000)
      await pass(5_000)
      windows.startMs = 2_500
      // Somebody opens another one, and this one right before it is looked at for that.
      windows.person(DEBIAN)
      await pass(3_000)
      windows.person(UBUNTU)
      assert.equal(await read(), 'wsl-idle')
      assert.equal((await watch(FIRST_WAIT_MS + 10_000)).at(-1)![1], 'read')
    }))

  test('who opens another one is not in this one, and it is only looked at once for that', () =>
    simulate(async ({ windows, watch, person, pass }) => {
      windows.idleMs = 10 * DAY
      await person().then((leave) => leave())
      await watch(HOUR, 60_000)
      const { entered } = windows
      await person(DEBIAN)
      await pass(2_000)
      assert.deepEqual((await watch(5 * 60_000)).map(([, what]) => what), ['wsl-idle'])
      assert.equal(windows.entered, entered + 1)
    }))

  test('nor is one that is gone at once a reason to come in, as what another FleetStats asks', () =>
    simulate(async ({ windows, read, watch, person, pass }) => {
      windows.idleMs = 10 * DAY
      await person().then((leave) => leave())
      await watch(HOUR, 5 * 60_000)
      const { entered } = windows
      for (let i = 0; i < 10; i += 1) {
        await pass(5_000)
        const leave = await person(DEBIAN)
        assert.equal(await read(), 'wsl-idle')
        leave()
      }
      assert.equal(windows.entered, entered)
    }))

  test('one that is turned off while that is asked is not come into', () =>
    simulate(async ({ windows, read, person, pass }) => {
      const { sessions } = windows
      windows.sessions = async () => {
        windows.turnOff(UBUNTU)
        return sessions.call(windows)
      }
      await person().then((leave) => leave())
      assert.equal(await read(), 'wsl-idle')
      await person(DEBIAN)
      await pass(5_000)
      assert.deepEqual([await read(), windows.entered, windows.turnedOn], ['wsl-off', 1, []])
    }))

  test('whatever it was left alone for', () =>
    simulate(async ({ windows, read, watch, person, pass }) => {
      windows.idleMs = 10 * DAY
      windows.one(UBUNTU).over = { born: '' }
      await person().then((leave) => leave())
      await watch(HOUR, 5 * 60_000)
      await pass(5_000)
      windows.one(UBUNTU).over = {}
      assert.equal(await read(), 'broken')
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
    }))

  test('nor does what was waited for before count once somebody is seen in it, however the session ends', () =>
    simulate(async ({ windows, read, watch, person, pass }) => {
      windows.idleMs = 10 * DAY
      await person().then((leave) => leave())
      await watch(HOUR, 5 * 60_000)
      await pass(5_000)
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
      // It is read so seldom that its session ends in between.
      windows.listed = null
      await pass(5 * 60_000, 1_000)
      assert.deepEqual([windows.one(UBUNTU).sessions.size, await read()], [1, 'read'])
    }))

  test('and how often that was for nothing is forgotten once it is read', () =>
    simulate(async ({ windows, read, watch, person, pass }) => {
      windows.idleMs = 10 * DAY
      await person().then((leave) => leave())
      for (let i = 0; i < 10; i += 1) {
        await person(DEBIAN)
        await watch(9 * 60_000, 60_000)
      }
      await person().then(async (leave) => {
        assert.equal((await watch(3 * HOUR, 5 * 60_000)).at(-1)![1], 'read')
        leave()
      })
      assert.equal(await read(), 'wsl-idle')
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
    }))

  // By how long this one would take to turn itself off, if it was not come into.
  for (const [idle, every] of [[60_000, 20_000], [10 * 60_000, 60_000], [10 * 60_000, 9 * 60_000], [HOUR, 5 * 60_000]] as const) {
    test(`and going on opening others, one every ${every / 1_000} s, does not keep it on when it needs ${idle / 1_000} s to turn itself off`, () =>
      simulate(async ({ windows, watch, person }) => {
        windows.idleMs = idle
        await person().then((leave) => leave())
        for (let at = 0; at < 6 * HOUR && isOn(windows); at += every) {
          await person(DEBIAN)
          await watch(every - 1_000, every / 4)
        }
        assert.deepEqual([isOn(windows), windows.turnedOn], [false, []], `${windows.entered} times`)
      }))
  }

  test('nor do two FleetStats that see each other come in', () =>
    simulate(async ({ windows, read, another, person, pass }) => {
      windows.idleMs = 10 * 60_000
      windows.listed = 'all'
      const other = another()
      await person().then((leave) => leave())
      for (let at = 0; at < 2 * HOUR && isOn(windows); at += 10_000) {
        await Promise.all([read(), read(other)])
        await pass(10_000)
      }
      assert.deepEqual([isOn(windows), windows.turnedOn], [false, []], `${windows.entered} times`)
    }))

  test('it is only asked while one that is on is left alone, and not with every reading', () =>
    simulate(async ({ windows, watch, person, pass }) => {
      await watch(60_000)
      const leave = await person()
      await pass(5_000)
      await watch(60_000)
      assert.equal(windows.asked.sessions, 0, 'off, and read')
      windows.idleMs = 10 * DAY
      leave()
      await watch(60_000, 500)
      assert.ok(windows.asked.sessions > 5 && windows.asked.sessions <= 15, `${windows.asked.sessions} in a minute`)
    }))
})

describe('when it cannot be read', () => {
  test('after a session that ends by itself it waits, with the WSL on', () =>
    simulate(async ({ windows, read, watch, pass, person }) => {
      await person()
      await pass(4_000)
      assert.equal(await read(), 'read')
      const [session] = [...windows.one(UBUNTU).sessions].filter(({ ours }) => ours)
      session!.ssh!.emit('close', 1)
      windows.one(UBUNTU).sessions.delete(session!)
      const said = await watch(40_000)
      assert.deepEqual(said.map(([, what]) => what), ['broken', 'read'])
      assert.ok(said[1]![0] >= 30, `${said[1]![0]}`)
    }))

  for (const [what, make] of [
    ['wsl-gone', (windows: FakeWindows) => void windows.wsls.shift()],
    ['wsl-forbidden', (windows: FakeWindows) => void (windows.problem = 'wsl-forbidden')],
    ['wsl-no-interop', (windows: FakeWindows) => void (windows.interop = false)],
    ['broken', (windows: FakeWindows) => void (windows.isMute = true)]
  ] as const) {
    test(`it says ${what}, and there is no session left`, () =>
      simulate(async ({ windows, read, person }) => {
        await person()
        make(windows)
        assert.equal(await read(), what)
        assert.deepEqual(windows.wsls.flatMap(({ sessions }) => [...sessions]).filter(({ ours }) => ours), [])
        assert.equal(windows.entered, what === 'wsl-no-interop' ? 1 : 0)
      }))
  }

  // Each time that it is come into it has to begin anew to turn itself off.
  for (const [what, make] of [
    ['does not say since when it is on', (windows: FakeWindows) => void (windows.one(UBUNTU).over = { born: '' })],
    ['has the programs of Windows turned off', (windows: FakeWindows) => void (windows.interop = false)],
    ['does not say who is in it', (windows: FakeWindows) => void (windows.one(UBUNTU).over = { others: null })],
    ['ends every session', (windows: FakeWindows) => void (windows.one(UBUNTU).over = { born: null })]
  ] as const) {
    for (const idleMs of [10 * 60_000, 70 * 60_000]) {
      // As seldom as a reading that goes wrong is tried.
      test(`one that ${what} is left alone for longer each time, and turns itself off (${idleMs / 60_000} min)`, () =>
        simulate(async ({ windows, watch, person }) => {
          windows.idleMs = idleMs
          make(windows)
          await person().then((leave) => leave())
          await watch(4 * idleMs, idleMs / 20)
          assert.deepEqual([isOn(windows), windows.turnedOn], [false, []], `${windows.entered} times`)
          assert.ok(windows.entered < 12, `${windows.entered} times`)
        }))
    }
  }

  test('one that was closed meanwhile starts nothing', () =>
    simulate(async ({ windows, another, pass, person }) => {
      await person()
      const reader = another()
      const reading = reader.read(false).then(() => 'read', (error: Error) => error.message)
      await pass(0)
      reader.close()
      await pass(1_000)
      assert.deepEqual([await reading, windows.entered], ['WSL reading stopped', 0])
      // And closed in the middle of a session, that ends, and is looked at no more.
      assert.equal(await Promise.race([reader.read(false).then(() => 'read'), pass(1_000).then(() => 'late')]), 'read')
      assert.equal(windows.one(UBUNTU).sessions.size, 2)
      reader.close()
      const { list } = windows.asked
      await pass(2 * LOOK_MS)
      assert.deepEqual([windows.one(UBUNTU).sessions.size, windows.asked.list], [1, list])
    }))

  test('with many readings and many of them, which are on is not asked more often', () =>
    simulate(async ({ windows, pass, person }) => {
      const wsls = new Wsls(windows)
      const readers = [UBUNTU, DEBIAN].map((id) => new WslReader(id, wsls, null))
      for (let i = 0; i < 60; i += 1) {
        await Promise.all([...readers.map((reader) => reader.read().catch(() => null)), pass(1_000)])
      }
      assert.ok(windows.asked.list <= 15, `${windows.asked.list} in a minute`)
    }))

  test('nor of one that is on and left alone', () =>
    simulate(async ({ windows, watch, person }) => {
      windows.idleMs = 60 * 60_000
      await person().then((leave) => leave())
      assert.deepEqual((await watch(60_000, 500)).map(([, what]) => what), ['wsl-idle'])
      assert.ok(windows.asked.list <= 18, `${windows.asked.list} in a minute`)
      assert.equal(windows.entered, 2)
    }))
})

describe('what is read of it', () => {
  test('is what a WSL has of its own, with the mark that tells it from any other, and nothing of its computer', () =>
    simulate(async ({ windows, another, pass, person }) => {
      await person()
      const reader = another()
      let lines!: Awaited<ReturnType<WslReader['read']>>
      for (let i = 0; i < 3; i += 1) {
        void reader.read().then((got) => (lines = got))
        await pass(5_000)
      }
      const { beacon, list } = decoded(lines)
      assert.deepEqual([beacon.wslId, beacon.hostname, beacon.version, beacon.cpu], [wslIdOf(BOOT, `pid:[${windows.one(UBUNTU).on!.space}]`), 'box', '1.2.3', 75])
      assert.ok(beacon.wslId && beacon.memTotal > 0 && list!.rows.length > 0 && beacon.system?.net && beacon.system.disk?.totalBytes)
      const { gpu, gpus, temp, power, speed, battery } = beacon.system!
      assert.deepEqual([gpu ?? null, gpus ?? null, temp ?? null, power ?? null, speed ?? null, battery ?? null], [null, null, null, null, null, null])
      assert.deepEqual(beacon.about, { system: 'Example Linux 12 (test)' })
      // What it moved is told from another's by the id that Windows gave it. That goes nowhere but where such marks do.
      assert.equal(lines.at(-1)!.counted!.who, `wsl ${UBUNTU} box`)
      assert.equal(/6f0f4e8a|Ubuntu|0b0f4e8a/.exec(lines.map(({ line }) => line).join())?.[0], undefined)
    }))

  test('and it is asked for nothing of that, nor to start a PowerShell', () =>
    simulate(async ({ windows, pass, another, person }) => {
      const asked = new Set<string>()
      const { enter } = windows
      windows.enter = (name) => {
        const child = enter.call(windows, name)
        child.stdin.on('data', (text) => String(text).split('\n').forEach((line) => asked.add(line.split(' ')[0]!)))
        return child
      }
      await person()
      const reader = another()
      for (let i = 0; i < 14; i += 1) {
        void reader.read(true, { every: 5_000 })
        await pass(5_000)
      }
      for (const question of ['born', 'others', 'now', 'once', 'about', 'processes']) assert.ok(asked.has(question), question)
      for (const question of ['gpu', 'temp', 'battery', 'base', 'helper', 'windows']) assert.ok(!asked.has(question), question)
    }))
})
