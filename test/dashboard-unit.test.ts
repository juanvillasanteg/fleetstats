// The unit of the temperatures as the panel keeps it (dashboard/src/data/unit.ts): what Orca says that
// there is, whoever changed it and in whatever order its answers come.
import { assert, test } from 'orca/testing'
import { keptSettings, settingsOf } from '../dashboard/dev/settings.ts'
import { unitSetting, type FrameSettings, type Unit } from '../dashboard/src/data/unit.ts'
import { flush } from './helpers.ts'

const kept = (fahrenheit?: unknown) => keptSettings(fahrenheit === undefined ? {} : { fahrenheit })
/** A panel over these settings, with all that it was told. */
function panel(settings: FrameSettings) {
  const told: Unit[] = []
  return { told, now: () => told.at(-1), choose: unitSetting(settings, (unit) => told.push(unit)) }
}
const as = (fahrenheit: boolean | null, refused = false): Unit => ({ fahrenheit, refused })

test('it starts as it is in Orca, and is changed there and not here', async () => {
  for (const [value, fahrenheit] of [[true, true], [false, false], [undefined, false], ['yes', false]] as const) {
    const { now } = panel(settingsOf(kept(value)))
    await flush()
    assert.deepEqual(now(), as(fahrenheit), String(value))
  }
  const orca = kept(true)
  const { now, choose } = panel(settingsOf(orca))
  await choose(false)
  assert.deepEqual([now(), orca.values], [as(false), { fahrenheit: false }])
})

test('two panels and the settings of Orca are always the same', async () => {
  const orca = kept(false)
  const [one, other] = [panel(settingsOf(orca)), panel(settingsOf(orca))]
  await one.choose(true)
  await flush()
  assert.deepEqual([one.now(), other.now()], [as(true), as(true)])
  // Both at once: whichever was last is that of the two.
  await Promise.all([one.choose(false), other.choose(true)])
  await flush()
  assert.deepEqual([one.now(), other.now(), orca.values.fahrenheit], [as(true), as(true), true])
  await settingsOf(orca).set('fahrenheit', false)
  await flush()
  assert.deepEqual([one.now(), other.now()], [as(false), as(false)], 'changed in the settings of Orca')
})

test('another setting that changes does not ask for this one', async () => {
  const orca = kept(true)
  let asked = 0
  const settings = settingsOf(orca)
  panel({ ...settings, get: (key) => ((asked += 1), settings.get(key)) })
  await settings.set('beacon', false)
  await flush()
  assert.equal(asked, 1)
})

test('nothing is said to be chosen until it is kept, and what is refused leaves what there was and says so', async () => {
  const orca = kept(false)
  const settings = settingsOf(orca)
  let keep = (): void => {}
  const { told, now, choose } = panel({ ...settings, set: (key, value) => new Promise<void>((resolve) => (keep = resolve)).then(() => settings.set(key, value)) })
  await flush()
  const pressed = choose(true)
  await flush()
  assert.deepEqual(told, [as(false)])
  orca.refuses = true
  keep()
  await pressed
  assert.deepEqual(now(), as(false, true))
  orca.refuses = false
  const again = choose(true)
  keep()
  await again
  assert.deepEqual(now(), as(true), 'and it is not said any more')
})

test('one that was kept although its answer was lost is not said to have been refused', async () => {
  const settings = settingsOf(kept(false))
  const { now, choose } = panel({
    ...settings,
    async set(key, value) {
      await settings.set(key, value)
      await flush()
      throw Object.assign(new Error('no answer'), { code: 'timeout' })
    }
  })
  await flush()
  await choose(true)
  assert.deepEqual(now(), as(true))
})

test('only the last of two that are pressed can be said to have been refused', async () => {
  const orca = kept(false)
  const settings = settingsOf(orca)
  let refuse = (): void => {}
  const { now, choose } = panel({ ...settings, set: (key, value) => (value ? new Promise<void>((_, reject) => (refuse = () => reject(new Error('no')))) : settings.set(key, value)) })
  await flush()
  const first = choose(true)
  await choose(false)
  refuse()
  await first
  assert.deepEqual(now(), as(false))
})

test('an answer that comes after a newer one does not bring back what there was', async () => {
  const orca = kept(false)
  const answers: (() => void)[] = []
  const { told, choose } = panel({
    ...settingsOf(orca),
    get: () => {
      const value = orca.values.fahrenheit
      return new Promise((resolve) => answers.push(() => resolve(value)))
    }
  })
  void choose(true)
  await flush()
  assert.ok(answers.length > 1)
  for (const answer of answers.toReversed()) {
    answer()
    await flush()
  }
  assert.deepEqual(told, [as(true)])
})

test('while Orca does not say it, it is not known; but what it has just kept is', async () => {
  const { now, choose } = panel({ ...settingsOf(kept(true)), get: () => Promise.reject(new Error('no')) })
  await flush()
  assert.deepEqual(now(), as(null))
  await choose(true)
  assert.deepEqual(now(), as(true))
})
