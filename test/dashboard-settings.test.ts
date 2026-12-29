// What the row of each section of the settings says that is chosen in it (dashboard/src/model/settings.ts). Every host is
// invented.
import { assert, test } from 'orca/testing'
import { host, KINDS } from '../dashboard/dev/samples.ts'
import { COLORS, DEFAULTS, STYLES } from '../dashboard/src/data/prefs.ts'
import { chosenIn, SECTIONS } from '../dashboard/src/model/settings.ts'
import { capital } from '../dashboard/src/text/index.ts'
import { barOf, BUSIEST, STATUS_BAR, STATUS_BAR_HOSTS, STATUS_BAR_OTHERS } from '../src/status-bar-shows.ts'

const machines = ['local', 'nas'].map((id) => host({ ...KINDS.gamer, id, name: id, ...(id === 'local' && { local: true }) }, 1_800_000_000_000))
const said = (over: Partial<Parameters<typeof chosenIn>[0]> = {}) => chosenIn({ hosts: machines, known: true, bar: barOf({}), machines, listed: true, prefs: DEFAULTS, ...over })

test('each section says something as the panel starts, and nothing of what is not known yet', () => {
  assert.deepEqual(said(), { hosts: ['2'], statusBar: ['This computer'], appearance: ['Bars', 'blue'] })
  assert.deepEqual(Object.keys(said()), [...SECTIONS])
  const { hosts, statusBar } = said({ known: false, bar: null, listed: false })
  assert.deepEqual([hosts, statusBar], [[], []])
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
