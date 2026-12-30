// The settings that Orca keeps, as the panel has them (dashboard/src/data/kept.ts): each is what Orca says that there
// is, whoever changed it and in whatever order its answers come.
import { assert, describe, test } from 'orca/testing'
import { fakeSettings } from '../dashboard/dev/settings.ts'
import { keptLine, type FrameSettings, type Kept } from '../dashboard/src/data/kept.ts'
import { changesIn, settingsIn, type Settings } from '../src/settings.ts'
import { barOf, barWrites, BUSIEST, type Bar } from '../src/status-bar-shows.ts'
import { flush, inStoppedTime } from './helpers.ts'

/** A panel over these settings, with all that it was told. */
function panel(settings: FrameSettings) {
  const told: Kept[] = []
  const line = keptLine(settings, (kept) => told.push(kept))
  const now = (): Partial<Settings> => settingsIn(told.at(-1)?.values ?? {}, told.at(-1)?.all ?? false)
  return { told, now, choose: (next: Partial<Settings>) => line.change(({ values, all }) => changesIn(values, next, all)), check: line.check }
}
/** Orca, that answers to what it is told to keep only when it is let: each of `answers`, in the order that they were asked
 *  for, which says whether it is kept. */
function slow(values: Record<string, unknown>) {
  const orca = fakeSettings(values)
  const answers: ((keeps?: boolean) => void)[] = []
  const written: [string, unknown][] = []
  const set: FrameSettings['set'] = (key, value) => {
    written.push([key, value])
    return new Promise<void>((resolve, reject) => answers.push((keeps = true) => (keeps ? void orca.set(key, value).then(resolve) : reject(new Error('no')))))
  }
  return { orca, answers, written, settings: { ...orca, set } }
}

test('they start as they are in Orca, and are changed there and not here', async () => {
  const orca = fakeSettings({ fahrenheit: true, memoryAlerts: 'x' })
  const { told, now, choose } = panel(orca)
  await flush()
  assert.deepEqual([told.length, now()], [1, settingsIn({ fahrenheit: true })])
  assert.equal(await choose({ fahrenheit: false, cpuBusyPercent: 60 }), true)
  assert.deepEqual([now().fahrenheit, now().cpuBusyPercent, orca.values], [false, 60, { fahrenheit: false, memoryAlerts: 'x', cpuBusyPercent: 60 }])
})

test('what there is already is not written again', async () => {
  const { written, settings } = slow({ fahrenheit: true })
  const { now, choose } = panel(settings)
  await flush()
  assert.equal(await choose({ fahrenheit: true, memoryAlerts: true }), true)
  assert.deepEqual([now(), written], [settingsIn({ fahrenheit: true }), []])
})

test('two panels and what Orca keeps are always the same', async () => {
  const orca = fakeSettings()
  const [one, other] = [panel(orca), panel(orca)]
  await one.choose({ fahrenheit: true })
  await flush()
  assert.deepEqual([one.now().fahrenheit, other.now().fahrenheit], [true, true])
  // Both at once: whichever was last is that of the two.
  await Promise.all([one.choose({ cpuBusyPercent: 60 }), other.choose({ cpuBusyPercent: 65 })])
  await flush()
  assert.deepEqual([one.now().cpuBusyPercent, other.now().cpuBusyPercent, orca.values.cpuBusyPercent], [65, 65, 65])
  await orca.set('fahrenheit', false)
  await flush()
  assert.deepEqual([one.now().fahrenheit, other.now().fahrenheit], [false, false], 'changed by somebody else')
})

test('one is as it was pressed before Orca has kept it, and nothing brings back what there was meanwhile', async () => {
  const { orca, answers, written, settings } = slow({ memoryAlerts: true })
  const { now, choose, check } = panel(settings)
  await flush()
  const pressed = choose({ memoryAlerts: false })
  assert.equal(now().memoryAlerts, false)
  check()
  await orca.set('fahrenheit', true)
  await flush()
  assert.deepEqual([now().memoryAlerts, now().fahrenheit], [false, true], 'and what others change is seen')
  const again = choose({ memoryAlerts: true })
  assert.deepEqual([now().memoryAlerts, written], [true, [['memoryAlerts', false]]], 'and the next one waits for its turn')
  answers[0]!()
  await flush()
  assert.deepEqual([now().memoryAlerts, written.length], [true, 2])
  answers[1]!()
  assert.deepEqual([await pressed, await again, now().memoryAlerts, orca.values.memoryAlerts], [true, true, true, true])
})

test('what is refused is as it was, and what was chosen of something else waits for nothing and is kept', async () => {
  const { orca, answers, written, settings } = slow({ cpuBusyPercent: 60 })
  const { now, choose } = panel(settings)
  await flush()
  const [first, then] = [choose({ cpuBusyPercent: 50 }), choose({ beacon: false })]
  await flush()
  assert.deepEqual(written, [['cpuBusyPercent', 50], ['beacon', false]])
  answers[0]!(false)
  assert.equal(await first, false)
  assert.deepEqual([now().cpuBusyPercent, now().beacon], [60, false])
  answers[1]!()
  assert.equal(await then, true)
  await flush()
  assert.deepEqual([now().cpuBusyPercent, now().beacon, orca.values], [60, false, { cpuBusyPercent: 60, beacon: false }])
})

test('only the last of two that are chosen of the same can be said to have been refused', async () => {
  const { orca, answers, settings } = slow({ fahrenheit: false })
  const { now, choose } = panel(settings)
  await flush()
  const [first, last] = [choose({ fahrenheit: true }), choose({ fahrenheit: false })]
  await flush()
  answers[0]!(false)
  assert.deepEqual([await first, await last, now().fahrenheit, orca.values], [true, true, false, { fahrenheit: false }], 'and there is nothing to write for the last')
  const [before, then] = [choose({ fahrenheit: true }), choose({ fahrenheit: false })]
  await flush()
  answers[1]!()
  await flush()
  answers[2]!(false)
  assert.deepEqual([await before, await then, now().fahrenheit], [true, false, true])
})

test('an answer that comes after a newer one does not bring back what there was', async () => {
  const orca = fakeSettings({ fahrenheit: false })
  const answers: (() => void)[] = []
  const { told, now, choose } = panel({
    ...orca,
    get: () => {
      const values = { ...orca.values }
      return new Promise((resolve) => answers.push(() => resolve(values)))
    }
  })
  void choose({ fahrenheit: true })
  await flush()
  assert.ok(answers.length > 1)
  for (const answer of answers.reverse()) {
    answer()
    await flush()
  }
  assert.equal(now().fahrenheit, true)
  assert.ok(told.every(({ values }) => values.fahrenheit === true))
})

test('it is asked again by itself until it says them, and no more after that', () => inStoppedTime(async ({ pass }) => {
  const orca = fakeSettings({ beacon: false })
  orca.silent = true
  let asked = 0
  const { now } = panel({ ...orca, get: () => ((asked += 1), orca.get()) })
  await pass(15_000, 5_000)
  assert.deepEqual([asked, now()], [4, {}])
  orca.silent = false
  await pass(5_000)
  assert.deepEqual([asked, now()], [5, settingsIn({ beacon: false })])
  await pass(60_000, 5_000)
  assert.equal(asked, 5)
  // The same when it cannot say what somebody else has changed.
  orca.silent = true
  await orca.set('beacon', true)
  await flush()
  assert.equal(now().beacon, false)
  orca.silent = false
  await pass(5_000)
  assert.equal(now().beacon, true)
}))

test('while Orca does not say them they are not known; but what it has just kept is', () => inStoppedTime(async () => {
  const orca = fakeSettings({ beacon: false })
  let says = false
  const { now, choose, check } = panel({ ...orca, get: () => (says ? orca.get() : Promise.reject(new Error('no'))) })
  await flush()
  assert.deepEqual(now(), {})
  // Also as it usually is: nobody knows that it is.
  await choose({ beacon: true })
  await flush()
  assert.deepEqual([now(), orca.values], [{ beacon: true }, { beacon: true }])
  says = true
  check()
  await flush()
  assert.deepEqual(now(), settingsIn({}))
  says = false
  check()
  await flush()
  assert.deepEqual(now(), settingsIn({}), 'and they are still those once it has')
}))

describe('what there is in the status bar, which is several of them', () => {
  const here = { id: 'local' }
  const busy = { id: BUSIEST }
  function bar(settings: FrameSettings) {
    const told: Kept[] = []
    const line = keptLine(settings, (kept) => told.push(kept))
    return { now: () => barOf(told.at(-1)!.values), choose: (next: Partial<Bar>) => line.change(({ values }) => barWrites(values, { ...barOf(values), ...next })) }
  }

  test('writes only what changes, and the list first for who had all the hosts', async () => {
    for (const [values, steps, all] of [
      [{ statusBarHosts: [here] }, [{ others: false }, { hosts: [] }, { on: false }], [['statusBarOthers', false], ['statusBarHosts', []], ['statusBar', 'off']]],
      [{ statusBar: 'all' }, [{ hosts: [busy, here] }, { on: false }], [['statusBarHosts', [busy, here]], ['statusBar', 'local'], ['statusBar', 'off']]]
    ] as const) {
      const { written, answers, settings } = slow({ ...values })
      const { choose } = bar(settings)
      await flush()
      for (const step of steps) {
        const pressed = choose(step as Partial<Bar>)
        for (let i = 0; i < 3; i += 1) {
          answers.shift()?.()
          await flush()
        }
        assert.equal(await pressed, true)
      }
      assert.deepEqual(written, all)
    }
  })

  test('is as it was pressed at once, and what is pressed next goes over what was kept', async () => {
    const { answers, written, settings } = slow({ statusBar: 'all' })
    const { choose, now } = bar(settings)
    await flush()
    const first = choose({ hosts: [busy, here] })
    const second = choose({ on: false })
    assert.deepEqual(now(), { on: false, hosts: [busy, here], others: true })
    for (let i = 0; i < 3; i += 1) {
      await flush()
      answers[i]!()
    }
    assert.deepEqual([await first, await second, now()], [true, true, { on: false, hosts: [busy, here], others: true }])
    assert.deepEqual(written.map(([key, value]) => (key === 'statusBar' ? value : key)), ['statusBarHosts', 'local', 'off'])
  })

  test('two changes of different things, one right after the other, are both kept, and each is as it was if only it is not', async () => {
    const other = { id: 'env-a' }
    for (const refused of [null, 'statusBarHosts', 'statusBarOthers']) {
      const { orca, answers, written, settings } = slow({ statusBar: 'all' })
      const { choose, now } = bar(settings)
      await flush()
      const [added, turned] = [choose({ hosts: [busy, other] }), choose({ others: false })]
      assert.deepEqual(now(), { on: true, hosts: [busy, other], others: false })
      for (let i = 0; i < 5; i += 1) {
        await flush()
        answers[i]?.(written[i]![0] !== refused)
      }
      const is = { on: true, hosts: refused === 'statusBarHosts' ? [busy] : [busy, other], others: refused === 'statusBarOthers' }
      assert.deepEqual([await added, await turned], [refused !== 'statusBarHosts', refused !== 'statusBarOthers'], String(refused))
      await flush()
      assert.deepEqual([now(), barOf(orca.values)], [is, is], String(refused))
    }
  })

  test('is as it was when Orca does not keep it, whichever of them that is', async () => {
    for (const keeps of [0, 1]) {
      const { answers, written, settings } = slow({ statusBar: 'all', statusBarHosts: [{ id: 'env-a' }] })
      const { choose, now } = bar(settings)
      await flush()
      const before = now()
      const pressed = choose({ hosts: [here] })
      assert.deepEqual(now().hosts, [here])
      await flush()
      if (keeps) answers[0]!()
      await flush()
      answers[keeps]!(false)
      assert.deepEqual([await pressed, now(), written.length], [false, before, keeps + 1], 'and nothing else is written')
    }
  })
})
