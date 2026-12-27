// What the status bar item says (src/status-bar.ts), and that Orca takes all of it: with a text or a tooltip
// that is too long it refuses the whole update, and the item stays as it was. Every host is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { DEFAULT_HEALTH } from '../src/health.ts'
import { givenName } from '../src/host-label.ts'
import { say } from '../dashboard/src/text/index.ts'
import { setLanguage, SOURCE, t } from '../src/i18n.ts'
import { LOCALES } from '../src/locales/index.ts'
import { mergeMachine } from '../src/merge.ts'
import type { LostReading, MachineState, MacMemory } from '../src/model.ts'
import { STATUS_BAR_ID, statusBarView, TEXT_MAX, TOOLTIP_MAX, type StatusBarItem, type StatusBarOptions } from '../src/status-bar.ts'
import { localSample, macMemory } from './helpers.ts'

const GIB = 2 ** 30
type Over = { platform?: string; name?: string; cpu?: number; memory?: number; status?: MachineState['status']; mac?: Partial<MacMemory> }

/** A host read in full; a Mac with `mac`. */
function machine(id: string, { platform, name = id, cpu = 10, memory = 40, status = 'online', mac }: Over = {}): MachineState {
  const sample = localSample({ cpu: { total: cpu, perCore: [cpu] }, memory: { total: 16 * GIB, free: 16 * GIB * (1 - memory / 100) }, ...(platform && { platform }), ...(mac && { platform: 'darwin' as const, macMemory: macMemory(mac) }) })
  const latest = decodeBeacon(encodeBeacon(sample, { run: 'r', seq: 1, intervalMs: 5_000 }))!
  const local = id === 'local'
  return mergeMachine({
    id, name, kind: local ? 'local' : 'remote', now: 0, status, lastSeenAt: 0, latencyMs: 1, error: null,
    local: local ? sample : null,
    beacon: local ? null : { latest, fresh: true, ageMs: 0, pluginKey: 'k', remotePlugin: 'running' },
    health: DEFAULT_HEALTH
  })
}
/** One that Orca alone tells of: how much memory it has free, or its pressure when it is a Mac, and its load. */
const basic = (id: string, name: string, memoryPercent: number, { load1 = 1, mac = false } = {}): MachineState =>
  mergeMachine({
    id, name, kind: 'remote', now: 0, status: 'online', lastSeenAt: 0, latencyMs: 1, error: null,
    diag: { collectedAt: 1, runtimeId: null, host: { totalMemory: 100, availableMemory: 100 - memoryPercent, usedMemory: memoryPercent, memoryPercent, availableMemorySource: mac ? 'memory-pressure' : 'proc-meminfo', cores: 4, load1 } },
    health: DEFAULT_HEALTH
  })
const lost = (machine: MachineState, over: Partial<LostReading> = {}): MachineState => ({ ...machine, online: false, status: 'offline', lost: { how: 'unanswered', since: 1, lastReadingAt: 0, level: 'strained', summary: 'memory 91% of 16 GB', ...over } })
const view = (machines: MachineState[], options: Partial<StatusBarOptions> = {}): StatusBarItem => statusBarView(machines, { shows: 'local', listed: true, ...options })
const said = ({ text, tone }: StatusBarItem): string[] => [text, tone]
/** The hosts in a tooltip, in order. */
const listed = ({ tooltip }: StatusBarItem): string[] => tooltip.split(' | ')

describe('with nothing wrong', () => {
  test('it has the CPU and the memory of this computer, and the tooltip every host', () => {
    const item = view([machine('local', { name: 'desk', cpu: 12.4, memory: 45 }), machine('env-a')])
    assert.deepEqual(item, { visible: true, text: '12% · 45%', icon: 'gauge', tone: 'neutral', tooltip: 'FleetStats | desk: ok · CPU 12% · mem 45% | env-a: ok · CPU 10% · mem 40%' })
  })

  test('or how many hosts there are, once that is known, and how many of them do not answer', () => {
    const three = [machine('local'), machine('env-a'), machine('env-b')]
    assert.deepEqual(said(view(three, { shows: 'all' })), ['3 hosts', 'neutral'])
    assert.deepEqual(said(view(three.slice(0, 1), { shows: 'all' })), ['1 host', 'neutral'])
    assert.deepEqual(said(view(three.slice(0, 1), { shows: 'all', listed: false })), ['FleetStats', 'neutral'], 'not that there is one, before Orca has said which it has')
    const off = [...three, machine('env-c', { status: 'offline' })]
    assert.deepEqual(said(view(off, { shows: 'all' })), ['4 hosts · 1 offline', 'warning'])
    assert.deepEqual(said(view(off)), ['10% · 40%', 'neutral'], 'which is nothing of this computer')
    assert.match(view(off).tooltip, /env-c: offline$/)
  })

  test('a figure that is not known is left out, and the other then says which it is', () => {
    const known = machine('local', { cpu: 12, memory: 45 })
    const none = { ...known, cpu: { ...known.cpu, percent: null, source: null } }
    assert.equal(view([none]).text, 'mem 45%')
    assert.equal(view([{ ...known, memory: null }]).text, 'CPU 12%')
    assert.equal(view([{ ...known, memory: { ...known.memory!, reliable: false } }]).text, 'CPU 12%')
    assert.equal(view([{ ...none, memory: null }]).text, 'FleetStats', 'as before the first reading')
    assert.equal(view([{ ...known, cpu: { ...known.cpu, source: 'load' } }]).text, '~12% · 45%', 'nor is an estimate passed off as a reading')
    assert.equal(view([{ ...known, memory: { ...known.memory!, kind: 'pressure' } }]).text, 'CPU 12%', 'nor the pressure of a Mac as memory in use')
    assert.equal(view([]).text, 'FleetStats')
  })

  test('the samples in the settings of the panel are what it says with each choice', () => {
    const calm = [machine('local', { cpu: 34, memory: 61 }), machine('env-a'), machine('env-b')]
    for (const shows of ['local', 'all'] as const) assert.equal(say(`settings.statusBar.${shows}.sample`), view(calm, { shows }).text)
  })

  test('a host that is only busy is not over any limit', () => {
    assert.deepEqual(said(view([machine('local'), machine('env-a', { cpu: 80, memory: 80 })])), ['10% · 40%', 'neutral'])
  })

  test('with background monitoring off and no panel, nothing is said of the hosts that are not read', () => {
    const both = [machine('local'), machine('env-a', { name: 'Hot Box', cpu: 99 })]
    for (const [shows, text] of [['local', '10% · 40%'], ['all', '2 hosts']] as const) {
      const item = view(both, { shows, remotesPaused: true })
      assert.deepEqual(said(item), [text, 'neutral'])
      assert.ok(!/Hot Box/.test(item.tooltip))
      assert.match(item.tooltip, /background monitoring is off/)
    }
  })
})

describe('with a host over a limit', () => {
  test('its name and what it is short of take the place of the rest, whatever is chosen', () => {
    for (const shows of ['local', 'all'] as const) {
      assert.deepEqual(said(view([machine('local'), machine('env-a', { name: 'studio', memory: 91 })], { shows })), ['studio memory 91%', 'warning'])
      assert.deepEqual(said(view([machine('local'), machine('env-a', { name: 'studio', cpu: 97 })], { shows })), ['studio CPU 97%', 'danger'])
    }
    assert.equal(view([machine('env-a', { name: 'A name that is much longer than there is room for', cpu: 99 })]).text, 'A name that is much lon… CPU 99%')
    const two = [machine('local'), machine('env-a', { name: 'studio', memory: 91 }), machine('env-b', { status: 'offline' })]
    assert.deepEqual([view(two, { shows: 'all' }).text, view(two).text], ['studio memory 91% · 1 more offline', 'studio memory 91%'])
  })

  test('this computer needs no name where the rest is of it, and has the one of the panel where there are more', () => {
    const own = { name: 'ABC0123456789', platform: 'win32' }
    assert.deepEqual(said(view([machine('local', { ...own, cpu: 100 }), machine('env-a')])), ['CPU 100%', 'danger'])
    assert.deepEqual(said(view([machine('local', { ...own, memory: 91 }), machine('env-a')])), ['memory 91%', 'warning'])
    assert.deepEqual(said(view([machine('local', { ...own, memory: 91 }), machine('env-a')], { shows: 'all' })), ['Windows memory 91%', 'warning'])
    assert.equal(view([machine('local', { name: 'studio', cpu: 90 })], { shows: 'all' }).text, 'studio CPU 90%', 'one that is not Windows goes by its own')
    assert.equal(view([machine('env-a', { ...own, cpu: 90 })]).text, 'ABC0123456789 CPU 90%', 'and so does another Windows')
    const crowd = [machine('local', { ...own, cpu: 100, memory: 97 }), ...Array.from({ length: 9 }, (_, i) => machine(`workstation-${i + 1}`, { cpu: 97, memory: 97 }))]
    for (const machines of [crowd.slice(0, 1), crowd]) assert.match(listed(view(machines))[1]!, /^Windows(: critical .*)? CPU 100%/)
  })

  test('it is the worst of them, which is also the first in the tooltip', () => {
    const [calm, busy, hot, short] = [machine('local', { name: 'desk' }), machine('env-a', { cpu: 80 }), machine('env-b', { cpu: 90 }), machine('env-c', { memory: 96 })]
    const item = view([calm!, busy!, hot!, short!])
    assert.equal(item.text, 'env-c memory 96%')
    assert.deepEqual(listed(item).map((line) => line.split(':')[0]), ['FleetStats', 'env-c', 'env-b', 'desk', 'env-a'])
    assert.equal(view([machine('env-a', { cpu: 86 }), machine('env-b', { cpu: 92 })]).text, 'env-b CPU 92%', 'of two alike, the busiest')
  })

  test('the pressure of a Mac is said to be that, and never memory in use', () => {
    const near = machine('env-a', { name: 'Mac mini', cpu: 12, mac: { used: 15.1 * GIB, pressure: 'warning', availablePercent: 12, swapUsed: 6.2 * GIB, swapTotal: 7 * GIB } })
    assert.deepEqual(said(view([machine('local'), near])), ['Mac mini memory pressure warning', 'warning'])
    assert.equal(listed(view([near]))[1], 'Mac mini: strained (macOS memory pressure warning, 12% available; memory pressure 88% ≥ 88%) · CPU 12% · RAM 94% used (…')
    assert.equal(view([machine('env-a', { name: 'Mac mini', mac: { availablePercent: 8 } })]).text, 'Mac mini memory pressure 92%')
    const read = view([basic('env-b', 'Build Box', 90, { mac: true })])
    assert.equal(read.text, 'Build Box memory pressure 90%')
    assert.equal(listed(read)[1], 'Build Box: strained (memory pressure 90% ≥ 88%) · CPU ~25% (estimate) · memory pressure 90%')
  })

  test('and as what made it as bad as it is: its share, when that is worse than what macOS says', () => {
    const mac = (over: Partial<MacMemory>): string[] => said(view([machine('env-a', { name: 'Mac mini', mac: over })]))
    assert.deepEqual(mac({ pressure: 'warning', availablePercent: 4 }), ['Mac mini memory pressure 96%', 'danger'])
    assert.deepEqual(mac({ pressure: 'critical', availablePercent: 4 }), ['Mac mini memory pressure critical', 'danger'])
    assert.deepEqual(mac({ pressure: 'critical', availablePercent: 40 }), ['Mac mini memory pressure critical', 'danger'])
    assert.deepEqual(mac({ pressure: 'warning', availablePercent: 40 }), ['Mac mini memory pressure warning', 'warning'])
  })

  test('an estimate of the CPU is never over a limit, and is said to be one', () => {
    const item = view([machine('local'), basic('env-b', 'Basic Box', 20, { load1: 8 })])
    assert.deepEqual(said(item), ['10% · 40%', 'neutral'])
    assert.match(item.tooltip, /Basic Box: ok · CPU ~100% \(estimate\) · mem 20%$/)
    assert.equal(view([basic('env-b', 'Basic Box', 90, { load1: 8 }), machine('env-c', { cpu: 30, memory: 90 })]).text, 'env-c memory 90%', 'nor does it go before one that was measured')
  })

  test('one that stopped answering while its memory was short goes before any at its level, and not before a worse one', () => {
    const gone = lost(machine('env-a', { name: 'studio' }))
    const [strained, critical] = [machine('env-b', { memory: 90 }), machine('env-c', { memory: 97 })]
    assert.deepEqual(said(view([machine('local'), strained!, gone])), ['studio stopped answering', 'danger'])
    assert.deepEqual(said(view([machine('local'), critical!, gone])), ['env-c memory 97%', 'danger'])
    assert.match(view([machine('local'), gone]).tooltip, /^FleetStats \| studio: stopped answering · last reading: memory 91% of 16 GB \| local/)
    assert.equal(view([gone, lost(machine('env-d'), { how: 'stale', since: 2 })]).text, 'env-d readings stopped', 'of two, the last one')
    assert.equal(view([gone], { shows: 'all' }).text, 'studio stopped answering', 'and is not counted again as offline')
  })
})

describe('Orca takes all that is said', () => {
  const ten = (over: Over = {}): MachineState[] => Array.from({ length: 10 }, (_, i) => machine(i ? `workstation-${i}` : 'local', over))

  test('with as many hosts as fit, those in trouble first, and how many more there are', () => {
    const all = ten()
    all[7] = machine('workstation-7', { memory: 91 })
    const item = view(all)
    const [, first, ...others] = listed(item)
    assert.match(first!, /^workstation-7: strained \(memory 91% ≥ 88%\)/)
    const count = others.length
    assert.ok(count >= 4, item.tooltip)
    assert.equal(others.at(-1), `${10 - count} more hosts`)
    assert.equal(listed(view(ten().slice(0, 3))).length, 4, 'and says nothing of it when they all do')
  })

  test('those in trouble before anybody else, with only the reason where there is no room for more', () => {
    const all = ten()
    const wrong = [2, 5, 8].map((i) => machine(`workstation-${i}`, { name: `workstation-${i} of the second floor`, cpu: 91 + i, memory: 97 }))
    for (const one of wrong) all[Number(one.id.at(-1))] = one
    const lines = listed(view(all))
    assert.match(lines[1]!, /^workstation-8 of the second floor: critical \(.*\) · CPU 99% · mem 97%$/, 'the worst has all of it')
    assert.deepEqual(lines.slice(2), ['workstation-5 of the se… CPU 96%', 'workstation-2 of the se… memory 97%', '7 more hosts'])
  })

  test('and when not even so, how many of those that are left are in trouble', () => {
    const all = Array.from({ length: 12 }, (_, i) => machine(i ? `env-${i}` : 'local', { name: `workstation-${i} of the second floor`, ...(i < 9 && { memory: 97 }) }))
    const lines = listed(view(all))
    const [shown, left] = [lines.slice(1, -1), lines.at(-1)!]
    assert.ok(shown.length >= 4 && shown.every((line) => line.endsWith('memory 97%')), lines.join('\n'))
    assert.equal(left, `${12 - shown.length} more hosts (${9 - shown.length} in trouble)`)
  })

  test('the note about the paired hosts whole, whatever there is to say of this computer', () => {
    const own = machine('local', { name: 'M'.repeat(60), cpu: 80, memory: 80, mac: { used: 15.9 * GIB, availablePercent: 25, swapUsed: 60.5 * GIB, swapTotal: 64 * GIB } })
    try {
      setLanguage('es')
      const { text, tooltip } = view([own, machine('env-a')], { remotesPaused: true })
      assert.equal(text, '80% · 99%')
      assert.deepEqual([tooltip.length, tooltip.endsWith(`… | ${t('status.paused')}`)], [TOOLTIP_MAX, true], tooltip)
    } finally {
      setLanguage(SOURCE)
    }
  })

  test('a name that the person gives, whatever it has', () => {
    const called = (name: string) => view(Array.from({ length: 4 }, (_, i) => ({ ...machine(`env-${i}`, { cpu: 99 }), called: givenName(name) })), { shows: 'all' })
    assert.match(called('Attic').text, /^Attic/)
    assert.ok(/Attic/.test(called('Attic').tooltip) && !/env-/.test(called('Attic').tooltip), called('Attic').tooltip)
    assert.match(called('{name}{what}').text, /^\{name\}\{what\}/, 'and what it has is not filled in')
    for (const name of ['M'.repeat(500), '👩‍💻'.repeat(40), 'e\u0301'.repeat(200), '\u202eNAS\u202c'.repeat(30), 'a | b · c', 'a\nb']) {
      const { text, tooltip } = called(name)
      assert.ok(text.length <= TEXT_MAX && tooltip.length <= TOOLTIP_MAX, `${name.slice(0, 10)}: ${text.length} and ${tooltip.length}`)
      assert.ok(!/[\u202a-\u202e\u2066-\u2069\n]/.test(text + tooltip))
    }
  })

  test('in every language, with the longest names and everything there can be to say', async () => {
    const long = 'M'.repeat(128)
    const short: Partial<MacMemory> = { used: 15.9 * GIB, pressure: 'critical', availablePercent: 3, swapUsed: 60.5 * GIB, swapTotal: 64 * GIB, sustainedSwapOutsPerSec: 9_000 }
    const all = [ten(), ten({ name: long }), ten({ name: long, mac: short }), ten({ name: long, cpu: 99, memory: 99 }), [lost(machine('env-a', { name: long })), ...ten({ status: 'offline' })], ten({ name: '🖥️'.repeat(60), cpu: 96 }), []]
    const took: string[] = []
    const worker = {
      default: async (orca: OrcaWorkerApi) => {
        for (const id of Object.keys(LOCALES)) {
          setLanguage(id)
          for (const machines of all) {
            for (const shows of ['local', 'all'] as const) {
              for (const remotesPaused of [false, true]) {
                const item = view(machines, { shows, remotesPaused })
                assert.ok(item.text.length <= TEXT_MAX && item.tooltip.length <= TOOLTIP_MAX, `${id}: ${item.text} / ${item.tooltip}`)
                assert.ok(!/[\n{}]|undefined|NaN/.test(item.text + item.tooltip), `${id}: ${item.tooltip}`)
                const paused = remotesPaused && machines.some(({ kind }) => kind === 'remote')
                assert.ok(!paused || item.tooltip.endsWith(` | ${t('status.paused')}`), `${id}: ${item.tooltip}`)
                await orca.host.call('statusBar.update', { id: STATUS_BAR_ID, ...item })
                took.push(item.text)
              }
            }
          }
        }
      },
      deactivate: async () => {}
    }
    try {
      const mounted = await mountWorker(worker, { host: mockHost({ settings: {} }) })
      assert.deepEqual([mounted.refusals, took.length], [[], Object.keys(LOCALES).length * all.length * 4])
      await mounted.deactivate()
    } finally {
      setLanguage(SOURCE)
    }
  })
})
