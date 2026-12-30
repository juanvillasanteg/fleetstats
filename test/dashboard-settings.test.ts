// What the row of each section of the settings says that is chosen in it (dashboard/src/model/settings.ts). Every host is
// invented.
import { assert, describe, test } from 'orca/testing'
import { host, KINDS } from '../dashboard/dev/samples.ts'
import { COLORS, DEFAULTS, STYLES } from '../dashboard/src/data/prefs.ts'
import { areUsual, LIMITS, limitRows, usualLimits, withLimit, type Limited } from '../dashboard/src/model/limits.ts'
import { limitsOf } from '../dashboard/src/model/parts/limits.ts'
import { chosenIn, everyWith, SECTIONS } from '../dashboard/src/model/settings.ts'
import { capital, say } from '../dashboard/src/text/index.ts'
import { DEFAULT_HEALTH } from '../src/limits.ts'
import { changesIn, readSettings, settingsIn } from '../src/settings.ts'
import { barOf, BUSIEST, STATUS_BAR, STATUS_BAR_HOSTS, STATUS_BAR_OTHERS } from '../src/status-bar-shows.ts'

const machines = ['local', 'nas'].map((id) => host({ ...KINDS.gamer, id, name: id, ...(id === 'local' && { local: true }) }, 1_800_000_000_000))
const said = (over: Partial<Parameters<typeof chosenIn>[0]> = {}) => chosenIn({ hosts: machines, known: true, bar: barOf({}), machines, listed: true, kept: settingsIn({}), prefs: DEFAULTS, ...over })

test('each section says something as the panel starts, and nothing of what is not known yet', () => {
  assert.deepEqual(said(), { hosts: ['2'], statusBar: ['This computer'], appearance: ['Bars', 'blue'], limits: [], advanced: [] })
  assert.deepEqual(Object.keys(said()), [...SECTIONS])
  const { hosts, statusBar, limits } = said({ known: false, bar: null, listed: false, kept: {} })
  assert.deepEqual([hosts, statusBar, limits], [[], [], []])
  // Any of them, and also the one of a Mac.
  assert.deepEqual([{ cpuStrainedPercent: 80 }, { ramUsedBusyPercent: 80 }, { cpuStrainedPercent: 85 }].map((values) => said({ kept: settingsIn(values) }).limits), [['Changed'], ['Changed'], []])
})

test('the status bar says each host in its order, by the name it has there, or what there is with none', () => {
  const bar = (hosts: unknown, more: object = {}): string[] => said({ bar: barOf({ [STATUS_BAR_HOSTS]: hosts, ...more }) }).statusBar
  assert.deepEqual(bar([{ id: 'nas' }, { id: 'local', name: 'me' }]), ['nas', 'me'])
  assert.deepEqual(bar([{ id: 'local' }, { id: BUSIEST }]), ['This computer', 'the busiest'])
  assert.deepEqual(bar([{ id: BUSIEST }, { id: 'local' }]), ['The busiest', 'This computer'], 'with a capital where it begins')
  assert.deepEqual(bar([{ id: 'gone', was: 'Attic' }]), ['Attic'], 'one that Orca does not have now is still chosen')
  assert.deepEqual([bar([]), bar([], { [STATUS_BAR_OTHERS]: false }), bar([], { [STATUS_BAR]: 'off' })], [['Only warnings'], ['Nothing'], ['Off']])
})

test('every style and palette has its name, which has a capital only by itself', () => {
  for (const style of STYLES) for (const colors of COLORS) {
    const [first, then] = said({ prefs: { style, colors } }).appearance
    assert.ok(first === capital(first!) && then !== capital(then!), `${first}, ${then}`)
  }
  assert.deepEqual([capital('the busiest'), capital(''), capital('ñu'), capital('工作站')], ['The busiest', '', 'Ñu', '工作站'])
})

describe('the limits', () => {
  const numbers = (values: Record<string, unknown>, what: Limited = 'cpu') => limitRows(settingsIn(values), what).map(({ value, min, max }) => [value, min, max])

  test('go one after another, each as far as the next, and can be any number', () => {
    assert.deepEqual(numbers({}), [[70, 1, 85], [85, 70, 95], [95, 85, 100]])
    assert.deepEqual(numbers({}, 'mac'), [[90, 1, 100]])
    assert.deepEqual(numbers({ cpuBusyPercent: 72, cpuStrainedPercent: 72 }), [[72, 1, 72], [72, 72, 95], [95, 72, 100]], 'two can be the same')
  })

  test('are changed as they are seen, also when they are kept in another order', () => {
    const values = { memoryBusyPercent: 90, memoryStrainedPercent: 50 }
    const limits = limitRows(settingsIn(values), 'memory')
    assert.deepEqual(limits.map(({ value }) => value), [50, 90, 95])
    const next = { ...values, ...Object.fromEntries(changesIn(settingsIn(values), withLimit(limits, 'memoryBusyPercent', 51))) }
    assert.deepEqual(readSettings(next).health.memory, { busy: 51, strained: 90, critical: 95 })
    // Of those in order only that one is written.
    assert.deepEqual(changesIn(settingsIn({}), withLimit(limitRows(settingsIn({}), 'cpu'), 'cpuStrainedPercent', 84)), [['cpuStrainedPercent', 84]])
  })

  test('go back to the usual ones, and to nothing when they are', () => {
    const values = { cpuBusyPercent: 60, ramUsedBusyPercent: 80, beacon: false }
    assert.deepEqual([areUsual(settingsIn(values)), areUsual(settingsIn({ beacon: false })), areUsual({})], [false, true, true])
    assert.deepEqual(changesIn(settingsIn(values), usualLimits), [['cpuBusyPercent', 70], ['ramUsedBusyPercent', 90]])
  })

  test('are told in their words wherever they are', () => {
    const said = limitsOf(DEFAULT_HEALTH.cpu)
    assert.equal(said, 'Busy from 70%, red from 85%, critical from 95%.')
    for (const level of ['busy', 'strained', 'critical'] as const) assert.ok(said.toLowerCase().includes(say(`settings.limits.${level}`).toLowerCase()), level)
  })

  test('are not known while Orca does not say them, nor changed', () => {
    for (const what of Object.keys(LIMITS) as Limited[]) assert.ok(limitRows({}, what).every(({ value }) => value === null))
  })
})

test('how often the others are read is one of a few, or the one that there is', () => {
  assert.deepEqual(everyWith(60), [15, 30, 60, 300, 600, 3_600])
  assert.deepEqual(everyWith(45), [15, 30, 45, 60, 300, 600, 3_600])
  assert.deepEqual(everyWith(undefined), everyWith(60))
  for (const slowIntervalSeconds of everyWith(60)) assert.equal(settingsIn({ slowIntervalSeconds }).slowIntervalSeconds, slowIntervalSeconds, 'and all of them can be')
})
