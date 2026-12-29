// The plugin's settings that the panel has too (dashboard/src/data/setting.ts): each is what Orca says that there
// is, whoever changed it and in whatever order its answers come. Tried with the unit of the temperatures.
import { assert, describe, test } from 'orca/testing'
import { fakeSettings } from '../dashboard/dev/settings.ts'
import { orcaSetting, orcaSettings, type FrameSettings } from '../dashboard/src/data/setting.ts'
import { BAR_KEYS, barOf, barWrites, BUSIEST, type Bar } from '../src/status-bar-shows.ts'
import { flush } from './helpers.ts'

const kept = (fahrenheit: unknown) => fakeSettings({ fahrenheit })
/** A panel over these settings, with all that it was told. */
function panel(settings: FrameSettings) {
  const told: (boolean | null)[] = []
  return { told, now: () => told.at(-1), choose: orcaSetting(settings, 'fahrenheit', (value) => value === true, (fahrenheit) => told.push(fahrenheit)).choose }
}

test('it starts as it is in Orca, and is changed there and not here', async () => {
  for (const [value, fahrenheit] of [[true, true], [false, false], [undefined, false], ['yes', false]] as const) {
    const { now } = panel(kept(value))
    await flush()
    assert.equal(now(), fahrenheit, String(value))
  }
  const orca = kept(true)
  const { now, choose } = panel(orca)
  await choose(false)
  assert.deepEqual([now(), orca.values], [false, { fahrenheit: false }])
})

test('two panels and the settings of Orca are always the same', async () => {
  const orca = kept(false)
  const [one, other] = [panel(orca), panel(orca)]
  await one.choose(true)
  await flush()
  assert.deepEqual([one.now(), other.now()], [true, true])
  // Both at once: whichever was last is that of the two.
  await Promise.all([one.choose(false), other.choose(true)])
  await flush()
  assert.deepEqual([one.now(), other.now(), orca.values.fahrenheit], [true, true, true])
  await orca.set('fahrenheit', false)
  await flush()
  assert.deepEqual([one.now(), other.now()], [false, false], 'changed in the settings of Orca')
})

test('another setting that changes does not ask for this one', async () => {
  const orca = kept(true)
  let asked = 0
  panel({ ...orca, get: (key) => ((asked += 1), orca.get(key)) })
  await orca.set('beacon', false)
  await flush()
  assert.equal(asked, 1)
})

test('nothing is said to be chosen until it is kept, and what is refused leaves what there was and says so', async () => {
  const orca = kept(false)
  let keep = (): void => {}
  const { told, now, choose } = panel({ ...orca, set: (key, value) => new Promise<void>((resolve) => (keep = resolve)).then(() => orca.set(key, value)) })
  await flush()
  const pressed = choose(true)
  await flush()
  assert.deepEqual(told, [false])
  orca.refuses = true
  keep()
  assert.deepEqual([await pressed, now()], [false, false])
  orca.refuses = false
  const again = choose(true)
  keep()
  assert.deepEqual([await again, now()], [true, true])
})

test('only the last of two that are pressed can be said to have been refused', async () => {
  const orca = kept(false)
  let refuse = (): void => {}
  const { now, choose } = panel({ ...orca, set: (key, value) => (value ? new Promise<void>((_, reject) => (refuse = () => reject(new Error('no')))) : orca.set(key, value)) })
  await flush()
  const first = choose(true)
  await choose(false)
  refuse()
  assert.deepEqual([await first, now()], [true, false])
})

test('an answer that comes after a newer one does not bring back what there was', async () => {
  const orca = kept(false)
  const answers: (() => void)[] = []
  const { told, choose } = panel({
    ...orca,
    get: () => {
      const value = orca.values.fahrenheit
      return new Promise((resolve) => answers.push(() => resolve(value)))
    }
  })
  void choose(true)
  await flush()
  assert.ok(answers.length > 1)
  for (const answer of answers.reverse()) {
    answer()
    await flush()
  }
  assert.deepEqual(told, [true])
})

test('while Orca does not say it, it is not known; but what it has just kept is', async () => {
  const { now, choose } = panel({ ...kept(true), get: () => Promise.reject(new Error('no')) })
  await flush()
  assert.equal(now(), null)
  await choose(true)
  assert.equal(now(), true)
})

describe('what there is in the status bar, which is several of them', () => {
  const here = { id: 'local' }
  const busy = { id: BUSIEST }
  /** Orca keeps what it is told to only when it is let: each of `answers`, in the order that they were asked for, which
   *  says whether it is kept. Without `isSlow`, at once. */
  function bar(values: Record<string, unknown>, isSlow = false) {
    const orca = fakeSettings(values)
    const answers: ((keeps?: boolean) => void)[] = []
    const written: [string, unknown][] = []
    const told: (Bar | null)[] = []
    const set: FrameSettings['set'] = (key, value) => {
      written.push([key, value])
      return isSlow ? new Promise<void>((resolve, reject) => answers.push((keeps = true) => (keeps ? void orca.set(key, value).then(resolve) : reject(new Error('no'))))) : orca.set(key, value)
    }
    const line = orcaSettings({ ...orca, set }, { keys: BAR_KEYS, known: barOf, writes: barWrites }, (bar) => told.push(bar), { atOnce: true })
    return { orca, answers, written, told, now: () => told.at(-1)!, ...line }
  }

  test('is as the worker takes it, and is told once for all of them', async () => {
    for (const values of [{}, { statusBar: 'off' }, { statusBar: 'all' }, { statusBarHosts: [busy, here], statusBarOthers: false }]) {
      const { told, orca } = bar(values)
      await flush()
      assert.deepEqual(told, [barOf(values)])
      await orca.set('fahrenheit', true)
      await flush()
      assert.equal(told.length, 1, 'and hears of no other')
      await orca.set('statusBar', 'off')
      await flush()
      assert.equal(told.at(-1)!.on, false)
    }
  })

  test('writes only what changes, and the list first for who had all the hosts', async () => {
    const one = bar({ statusBarHosts: [here] })
    await flush()
    await one.choose({ ...one.now(), others: false })
    await one.choose({ ...one.now(), hosts: [] })
    await one.choose({ ...one.now(), on: false })
    assert.deepEqual(one.written, [['statusBarOthers', false], ['statusBarHosts', []], ['statusBar', 'off']])
    const all = bar({ statusBar: 'all' })
    await flush()
    await all.choose({ ...all.now(), hosts: [busy, here] })
    await all.choose({ ...all.now(), on: false })
    assert.deepEqual(all.written, [['statusBarHosts', [busy, here]], ['statusBar', 'local'], ['statusBar', 'off']])
  })

  test('is as it was pressed before Orca has kept it, and what is pressed next is written after that', async () => {
    const { answers, written, choose, check, now, orca } = bar({ statusBar: 'all' }, true)
    await flush()
    const before = now()
    const first = choose({ ...before, hosts: [busy, here] })
    const second = choose({ ...before, hosts: [busy, here], on: false })
    assert.equal(now().on, false)
    check()
    await flush()
    assert.deepEqual([now().on, written.length], [false, 1], 'nothing brings back what there was, and the first is not done yet')
    for (let i = 0; i < 3; i += 1) {
      answers[i]!()
      await flush()
    }
    assert.deepEqual([await first, await second, now()], [true, true, { on: false, hosts: [busy, here], others: true }])
    assert.deepEqual(written.map(([key, value]) => (key === 'statusBar' ? value : key)), ['statusBarHosts', 'local', 'off'])
    await orca.set('statusBar', 'local')
    await flush()
    assert.equal(now().on, true, 'and then Orca has the last word again')
  })

  test('is as it was when Orca does not keep it, whichever of them that is', async () => {
    for (const keeps of [0, 1]) {
      const { answers, written, choose, now } = bar({ statusBar: 'all', statusBarHosts: [{ id: 'env-a' }] }, true)
      await flush()
      const before = now()
      const pressed = choose({ ...before, hosts: [here] })
      assert.deepEqual(now().hosts, [here])
      await flush()
      if (keeps) answers[0]!()
      await flush()
      answers[keeps]!(false)
      assert.deepEqual([await pressed, now(), written.length], [false, before, keeps + 1], 'and nothing else is written')
    }
  })
})
