// The plugin's settings that the panel has too (dashboard/src/data/setting.ts): each is what Orca says that there
// is, whoever changed it and in whatever order its answers come. Tried with the unit of the temperatures.
import { assert, describe, test } from 'orca/testing'
import { fakeSettings } from '../dashboard/dev/settings.ts'
import { orcaSetting, type FrameSettings } from '../dashboard/src/data/setting.ts'
import { statusBarShows } from '../src/status-bar-shows.ts'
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

test('one that is not a yes or a no is as the worker takes it, and each hears only of its own', async () => {
  for (const [value, shows] of [['off', 'off'], ['all', 'all'], ['local', 'local'], [undefined, 'local'], ['everything', 'local']] as const) {
    const told: (string | null)[] = []
    const orca = fakeSettings({ statusBar: value })
    const { choose, check } = orcaSetting(orca, 'statusBar', statusBarShows, (shows) => told.push(shows))
    const unit = panel(orca)
    await flush()
    assert.deepEqual(told, [shows], String(value))
    assert.equal(await choose('all'), true)
    await flush()
    assert.deepEqual([told.at(-1), orca.values.statusBar, unit.told], ['all', 'all', [false]])
    // Orca does not tell of this one.
    orca.values.statusBar = 'off'
    await flush()
    assert.equal(told.at(-1), 'all')
    check()
    await flush()
    assert.equal(told.at(-1), 'off')
  }
})

describe('one that is told at once', () => {
  /** A setting whose changes Orca answers one by one, when it is told to: whether it keeps each. */
  function slow() {
    const orca = kept(1)
    const answers: ((keeps: boolean) => void)[] = []
    const told: (number | null)[] = []
    const line = orcaSetting({ ...orca, set: (key, value) => new Promise<void>((resolve, reject) => answers.push((keeps) => (keeps ? void orca.set(key, value).then(resolve) : reject(new Error('no'))))) }, 'fahrenheit', Number, (value) => told.push(value), { atOnce: true })
    return { orca, answers, told, ...line, now: () => told.at(-1) }
  }

  test('is as it was pressed before Orca has kept it, and nothing brings back what there was meanwhile', async () => {
    const { orca, answers, told, choose, check, now } = slow()
    await flush()
    const first = choose(2)
    const second = choose(3)
    assert.deepEqual(told, [1, 2, 3])
    check()
    answers[0]!(true)
    assert.equal(await first, true)
    await flush()
    assert.deepEqual([now(), orca.values.fahrenheit], [3, 2], 'the first one that is kept is not the last one that was pressed')
    answers[1]!(true)
    assert.equal(await second, true)
    assert.deepEqual([now(), orca.values.fahrenheit], [3, 3])
    await orca.set('fahrenheit', 5)
    await flush()
    assert.equal(now(), 5, 'and then Orca has the last word again')
  })

  test('is as it was when Orca does not keep it', async () => {
    const { answers, choose, now } = slow()
    await flush()
    const pressed = choose(2)
    assert.equal(now(), 2)
    answers[0]!(false)
    assert.deepEqual([await pressed, now()], [false, 1])
  })
})
