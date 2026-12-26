// The unit of the temperatures as the panel keeps it (dashboard/src/data/unit.ts): what Orca says that
// there is, whoever changed it and in whatever order its answers come.
import { assert, test } from 'orca/testing'
import { fakeSettings } from '../dashboard/dev/settings.ts'
import { unitSetting, type FrameSettings } from '../dashboard/src/data/unit.ts'
import { flush } from './helpers.ts'

const kept = (fahrenheit: unknown) => fakeSettings({ fahrenheit })
/** A panel over these settings, with all that it was told. */
function panel(settings: FrameSettings) {
  const told: (boolean | null)[] = []
  return { told, now: () => told.at(-1), choose: unitSetting(settings, (fahrenheit) => told.push(fahrenheit)).choose }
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
