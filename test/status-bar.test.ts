// What the status bar item says (src/status-bar.ts), and that Orca takes all of it: with a text or a tooltip
// that is too long it refuses the whole update, and the item stays as it was. Every host is invented.
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { BAR_NAME_MAX, barNameOf, TEXT_MAX, withoutDomain } from '../src/bar-text.ts'
import { decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { DEFAULT_HEALTH, type HealthSettings } from '../src/health.ts'
import { givenName } from '../src/host-label.ts'
import { setLanguage, SOURCE, t } from '../src/i18n.ts'
import { LOCALES } from '../src/locales/index.ts'
import { mergeMachine } from '../src/merge.ts'
import type { LostReading, MachineState, MacMemory } from '../src/model.ts'
import { BUSIEST, type Bar, type BarHost } from '../src/status-bar-shows.ts'
import { StatusBar, STATUS_BAR_ID, statusBarView, TOOLTIP_MAX, type StatusBarItem, type StatusBarOptions, type StatusBarView } from '../src/status-bar.ts'
import { localSample, macMemory } from './helpers.ts'

const GIB = 2 ** 30
type Over = { platform?: string; name?: string; cpu?: number; memory?: number; status?: MachineState['status']; mac?: Partial<MacMemory>; /** How busy each of its GPUs is. */ gpus?: number[]; health?: HealthSettings }

/** A host read in full; a Mac with `mac`. */
function machine(id: string, { platform, name = id, cpu = 10, memory = 40, status = 'online', mac, gpus, health = DEFAULT_HEALTH }: Over = {}): MachineState {
  const system = gpus && { net: null, disk: null, battery: null, gpu: { percent: gpus[0]! }, ...(gpus.length > 1 && { gpus: gpus.slice(1).map((percent, i) => ({ id: i + 1, percent })) }) }
  const sample = localSample({ ...(system && { system }), cpu: { total: cpu, perCore: [cpu] }, memory: { total: 16 * GIB, free: 16 * GIB * (1 - memory / 100) }, ...(platform && { platform }), ...(mac && { platform: 'darwin' as const, macMemory: macMemory(mac) }) })
  const latest = decodeBeacon(encodeBeacon(sample, { run: 'r', seq: 1, intervalMs: 5_000 }))!
  const local = id === 'local'
  return mergeMachine({
    id, name, kind: local ? 'local' : 'remote', now: 0, status, lastSeenAt: 0, latencyMs: 1, error: null,
    local: local ? sample : null,
    beacon: local ? null : { latest, fresh: true, ageMs: 0, pluginKey: 'k', remotePlugin: 'running' },
    health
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
/** What the person has chosen: this computer until they do. */
const THIS = [{ id: 'local' }]
/** Or the one that works the most of the others. */
const BUSY = [{ id: BUSIEST }]
type Options = Partial<Omit<StatusBarOptions, 'bar'> & Bar>
const optionsOf = ({ on = true, hosts = THIS, others = true, ...rest }: Options = {}): StatusBarOptions => ({ bar: { on, hosts, others }, listed: true, now: 0, ...rest })
const view = (machines: MachineState[], options?: Options): StatusBarItem => {
  const item = statusBarView(machines, optionsOf(options))
  assert.ok(item.visible)
  return item
}
const said = ({ text, tone }: StatusBarItem): string[] => [text, tone]
/** The hosts in a tooltip, in order. */
const listed = ({ tooltip }: StatusBarItem): string[] => tooltip.split(' | ')

describe('with nothing wrong', () => {
  test('it has the CPU and the memory of this computer, and the tooltip every host', () => {
    const item = view([machine('local', { name: 'desk', cpu: 12.4, memory: 45 }), machine('env-a')])
    assert.deepEqual(item, { visible: true, text: '12% · 45%', icon: 'gauge', tone: 'neutral', tooltip: 'FleetStats · 2 hosts | desk: ok · CPU 12% · mem 45% | env-a: ok · CPU 10% · mem 40%' })
  })

  test('how many hosts there are, once that is known, and which of them are off are only in the tooltip, and no warning', () => {
    const three = [machine('local'), machine('env-a'), machine('env-b')]
    const first = (machines: MachineState[], options?: Options): string => listed(view(machines, options))[0]!
    assert.deepEqual([first(three), first(three.slice(0, 1)), first(three, { listed: false })], ['FleetStats · 3 hosts', 'FleetStats', 'FleetStats'], 'nothing with one, nor before Orca has said which it has')
    const off = [...three, machine('env-c', { status: 'offline' })]
    for (const hosts of [THIS, BUSY]) {
      const item = view(off, { hosts, busiest: 'env-a' })
      assert.deepEqual([item.tone, listed(item)[0], listed(item)[2]], ['neutral', 'FleetStats · 3 of 4 hosts', 'env-c: offline'], 'which one, before the others')
      assert.ok(!/host|offline| of /.test(item.text), item.text)
    }
  })

  test('and which one works the most of the others, always by its name, this computer too', () => {
    const all = [machine('local', { name: 'ABC0123456789', platform: 'win32' }), machine('env-a', { name: 'studio.lan', cpu: 39 }), machine('env-b', { name: 'render-farm-second-floor-02' })]
    const says = (busiest: string | null, machines = all, hosts: BarHost[] = BUSY): string => view(machines, { hosts, busiest }).text
    assert.deepEqual([says('env-a'), says('local'), says('env-b')], ['studio 39% · 40%', 'Windows 10% · 40%', 'render-farm…d-floor-02 10% · 40%'])
    assert.equal(says('local', [machine('local', { name: 'desk.lan' })]), 'desk 10% · 40%')
    assert.equal(says('local', [{ ...all[0]!, called: 'Laptop' }]), 'Laptop 10% · 40%', 'the one that the person gives it here')
    assert.deepEqual([says(null), says('gone')], ['FleetStats', 'FleetStats'])
    assert.equal(says('env-a', all, [...THIS, ...BUSY]), '10% · 40% | studio 39% · 40%')
    assert.equal(says('local', all, [...BUSY, { id: 'env-a', gpu: true }]), 'Windows 10% · 40% | studio 39% · 40%')
    assert.equal(says(null, all, [...THIS, ...BUSY]), '10% · 40%', 'and nothing is in its place when there is no other')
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

  test('a host that is only busy is not over any limit', () => {
    assert.deepEqual(said(view([machine('local'), machine('env-a', { cpu: 80, memory: 80 })])), ['10% · 40%', 'neutral'])
  })

  test('with background monitoring off and no panel, nothing is said of the hosts that are not read', () => {
    const item = view([machine('local'), machine('env-a', { name: 'Hot Box', cpu: 99 })], { remotesPaused: true })
    assert.deepEqual(said(item), ['10% · 40%', 'neutral'])
    assert.ok(!/Hot Box/.test(item.tooltip))
    assert.match(item.tooltip, /^FleetStats · 2 hosts \| .*background monitoring is off/)
  })
})

describe('with the hosts that are chosen', () => {
  const own = machine('local', { name: 'desk', cpu: 34, memory: 61, gpus: [12] })
  const other = (over: Over = {}): MachineState => machine('env-a', { name: 'studio-wsl', cpu: 64, memory: 48, gpus: [97, 3], ...over })
  const [here, there] = [{ id: 'local' }, { id: 'env-a' }] as const
  const says = (hosts: BarHost[], machines = [own, other()], options: Options = {}): string => view(machines, { hosts, ...options }).text

  test('each has its CPU and its memory, in the order they were put in, and this computer has no name', () => {
    assert.equal(says([here, there]), '34% · 61% | studio-wsl 64% · 48%')
    assert.equal(says([there, here]), 'studio-wsl 64% · 48% | 34% · 61%')
    assert.equal(says([there]), 'studio-wsl 64% · 48%')
    assert.match(view([own, machine('env-b'), other()], { hosts: [there] }).tooltip, /^FleetStats · 3 hosts \| studio-wsl: .* \| desk: .* \| env-b: /, 'and they are the first in the tooltip')
  })

  test('its GPU is the third figure for who wants it, the first of several, and only the tooltip says that it is that', () => {
    const both = [{ ...here, gpu: true as const }, { ...there, gpu: true as const }]
    assert.equal(says(both), '34% · 61% · 12% | studio-wsl 64% · 48% · 97%')
    assert.deepEqual(listed(view([own, other()], { hosts: both })).slice(1), ['desk: ok · CPU 34% · mem 61% · GPU 12%', 'studio-wsl: ok · CPU 64% · mem 48% · GPU 97%'])
    assert.ok(!view([own, other()], { hosts: [here, there] }).tooltip.includes('GPU'))
    assert.equal(says([both[1]!], [machine('env-a', { name: 'studio' })]), 'studio 10% · 40%', 'nothing is said of one that is not there')
    const only = { ...other(), memory: null }
    assert.deepEqual([says([both[1]!], [only]), listed(view([only], { hosts: [both[1]!] }))[1]], ['studio-wsl CPU 64%', 'studio-wsl: ok · CPU 64% · GPU 97%'], 'nor where it would be taken for the second')
  })

  test('what the person calls one goes first: only for the bar, here in the panel, or its own without the domain', () => {
    const called = { ...other({ name: 'studio.example.com' }), called: 'Studio, 2.0' }
    assert.equal(says([{ ...there, name: 'box' }], [called]), 'box 64% · 48%')
    assert.equal(says([there], [called]), 'Studio, 2.0 64% · 48%')
    assert.equal(says([there], [other({ name: 'studio.example.com' })]), 'studio 64% · 48%')
    assert.equal(says([{ ...here, name: 'me' }, there]), 'me 34% · 61% | studio-wsl 64% · 48%', 'this computer too, if it is given one')
    assert.match(view([called], { hosts: [{ ...there, name: 'box' }] }).tooltip, /Studio, 2\.0: ok/, 'the tooltip has the whole one')
  })

  test('one that does not answer, or is not being read, has a word in the place of its figures, which is no warning', () => {
    const word = (machine: MachineState, options: Options = {}): string[] => said(view([own, machine], { hosts: [here, { ...there, gpu: true }], ...options }))
    assert.deepEqual(word(other({ status: 'offline' })), ['34% · 61% | studio-wsl offline', 'neutral'])
    assert.deepEqual(word(other({ status: 'connecting' })), ['34% · 61% | studio-wsl connecting', 'neutral'])
    assert.deepEqual(word(other(), { remotesPaused: true }), ['34% · 61% | studio-wsl paused', 'neutral'])
    const paused = view([own, other({ cpu: 99 })], { hosts: [there], remotesPaused: true })
    assert.deepEqual([paused.text, listed(paused).slice(1, 3)], ['studio-wsl paused', ['studio-wsl: paused', 'desk: ok · CPU 34% · mem 61%']])
    assert.match(paused.tooltip, /background monitoring is off/)
  })

  test('an old figure is never said, in the bar nor in the tooltip', () => {
    const MINUTE = 60_000
    const fromOrca = basic('env-a', 'studio', 40)
    for (const machine of [other(), fromOrca]) {
      const at = (now: number): StatusBarItem => view([own, machine], { hosts: [{ ...there, gpu: true }], now })
      assert.match(at(MINUTE).text, /%/)
      const old = at(2 * MINUTE)
      assert.ok(old.text.endsWith(' connecting'), old.text)
      assert.match(listed(old)[1]!, /^studio(-wsl)?: connecting$/)
    }
    // Its CPU comes from its plugin, and what is in use of its memory from Orca, each in its own time.
    const both = { ...other(), memory: { ...fromOrca.memory! }, updatedAt: 2 * MINUTE }
    for (const [lastSeenAt, text, line] of [[0, 'CPU 64%', 'CPU 64% · GPU 97%'], [MINUTE, '64% · 40%', 'ok · CPU 64% · mem 40% · GPU 97%']] as const) {
      const item = view([{ ...both, lastSeenAt }], { hosts: [{ ...there, gpu: true }], now: 2 * MINUTE })
      assert.deepEqual([item.text.replace(' · 97%', ''), listed(item)[1]], [`studio-wsl ${text}`, `studio-wsl: ${line}`], 'its level is of both')
    }
    // Of the rest only that they are there.
    const hot = other({ cpu: 99 })
    assert.deepEqual(listed(view([own, hot, fromOrca], { now: 2 * MINUTE })).slice(1), ['studio-wsl: online', 'desk: ok · CPU 34% · mem 61%', 'studio: online'])
    assert.equal(listed(view([own, { ...both, health: hot.health, cpu: hot.cpu, updatedAt: 0, lastSeenAt: 2 * MINUTE }], { now: 2 * MINUTE }))[1], 'studio-wsl: mem 40%', 'nor why it is as bad as it was')
    const crowd = Array.from({ length: 9 }, (_, i) => machine(`env-${i}`, { name: `workstation-${i} of the second floor`, cpu: 97 }))
    const tight = view([own, ...crowd], { others: false, now: 2 * MINUTE }).tooltip
    assert.ok(tight.includes('workstation-0') && !/97%/.test(tight), `nor where there is little room: ${tight}`)
    const stale = lost(other(), { how: 'stale' })
    assert.deepEqual([MINUTE, 2 * MINUTE].map((now) => listed(view([own, { ...stale, online: true, status: 'online' }], { now }))[1]), ['studio-wsl: readings stopped · last reading: memory 91% of 16 GB · now CPU 64% · mem 48%', 'studio-wsl: readings stopped · last reading: memory 91% of 16 GB'])
  })

  test('nor does an old one, or an estimate, count for which works the most, nor one that is in the bar already', () => {
    const MINUTE = 60_000
    const all = (machines: MachineState[], now: number, hosts: BarHost[] = BUSY, options: Options = {}): string => {
      const item = new StatusBar().see(machines, optionsOf({ hosts, now, ...options }))
      return item.visible ? item.text : ''
    }
    const busy = basic('env-b', 'plain-box', 40, { load1: 8 })
    assert.deepEqual([all([own, other(), busy], MINUTE), all([own, other(), busy], 2 * MINUTE), all([busy], MINUTE)], ['studio-wsl 64% · 48%', 'desk 34% · 61%', 'FleetStats'])
    const third = machine('env-c', { cpu: 20 })
    assert.equal(all([own, other(), third], 0, [there, ...BUSY]), 'studio-wsl 64% · 48% | desk 34% · 61%')
    assert.equal(all([own, other(), third], 0, [here, ...BUSY]), '34% · 61% | studio-wsl 64% · 48%')
    assert.equal(all([own], 0, [here, ...BUSY]), '34% · 61%')
    // Nobody knows it while the others are not read.
    assert.deepEqual([all([own, other()], 0, BUSY, { remotesPaused: true }), all([own], 0, BUSY, { remotesPaused: true })], ['FleetStats', 'desk 34% · 61%'])
  })

  test('one that is not in the fleet is left out until it comes back', () => {
    assert.equal(says([here, there], [own]), '34% · 61%')
    assert.equal(says([there], [own]), 'FleetStats')
    assert.equal(says([here, there]), '34% · 61% | studio-wsl 64% · 48%')
  })

  test('with none there is no item, until a host is over a limit, or never for who wants nothing of the others', () => {
    const none = (machines: MachineState[], others = true): StatusBarView => statusBarView(machines, optionsOf({ hosts: [], others }))
    assert.deepEqual(none([own, other(), machine('env-c', { status: 'offline' })]), { visible: false })
    const short = [own, other({ memory: 91 })]
    const item = none(short)
    assert.deepEqual(item.visible && said(item), ['studio-wsl memory 91%', 'warning'])
    assert.deepEqual(none(short, false), { visible: false })
    const mine = none([machine('local', { name: 'desk', memory: 91 }), other()])
    assert.deepEqual(mine.visible && said(mine), ['desk memory 91%', 'warning'], 'this one has its name: nothing else says which it is')
    assert.deepEqual(statusBarView(short, optionsOf({ on: false })), { visible: false })
  })

  test('for who wants nothing of the others only one that is in the bar takes its place, and the tooltip has them all', () => {
    const hot = machine('env-b', { name: 'attic', cpu: 97 })
    const worse = [own, other({ memory: 91 }), hot]
    const only = (hosts: BarHost[], machines = worse, busiest: string | null = null): StatusBarItem => view(machines, { hosts, others: false, busiest })
    assert.deepEqual(said(only([here])), ['34% · 61%', 'neutral'])
    assert.deepEqual(listed(only([here])).map((line) => line.split(':')[0]), ['FleetStats · 3 hosts', 'attic', 'studio-wsl', 'desk'])
    assert.deepEqual(said(only([here, there])), ['studio-wsl memory 91%', 'warning'], 'and it is not said how many more there are out of it')
    assert.deepEqual(said(only([there, ...BUSY], worse, 'env-b')), ['attic CPU 97% · 1 more', 'danger'], 'the busiest is in the bar while it is that one')
    assert.deepEqual(said(only([there, ...BUSY], worse, 'local')), ['studio-wsl memory 91%', 'warning'])
  })

  test('one over a limit takes their place, whether it is one of them or not', () => {
    const hot = machine('env-b', { name: 'attic.lan', cpu: 97 })
    for (const hosts of [[here], [there], [here, there], [{ id: 'env-b' }]]) assert.deepEqual(said(view([own, other(), hot], { hosts })), ['attic CPU 97%', 'danger'])
    const mine = machine('local', { name: 'desk', cpu: 97 })
    assert.deepEqual([[here], [here, there], [there], [{ ...here, name: 'me' }]].map((hosts) => says(hosts, [mine, other()])), ['CPU 97%', 'desk CPU 97%', 'desk CPU 97%', 'me CPU 97%'], 'this computer needs no name only where the item is always of it')
    assert.equal(says([{ ...there, name: 'box' }], [own, other({ memory: 91 })]), 'box memory 91%')
  })
})

describe('the names of the hosts that are chosen', () => {
  const LONG = 'render-farm-second-floor-02'
  const characters = (text: string): string[] => [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map(({ segment }) => segment)
  /** The longest figures of a host that is not over any limit: those of who has raised them. */
  const LIMITS = { busy: 100, strained: 100, critical: 100 }
  const full = (id: string, name: string, gpu: boolean): MachineState => machine(id, { name, cpu: 99.6, memory: 99.6, gpus: gpu ? [100] : undefined, health: { cpu: LIMITS, memory: LIMITS } })

  test('lose their domain, unless they are an address', () => {
    const before = ['db-02.lan', 'db-02.eu.example.com', 'git@nas.lan', 'nas.lan:2222', 'nas', '192.0.2.30', '192.0.2.30:22', 'git@192.0.2.30', '2001:db8::1', '[2001:db8::1]:22', 'Mac mini 2.0', '.lan']
    assert.deepEqual(before.map(withoutDomain), ['db-02', 'db-02', 'git@nas', 'nas:2222', ...before.slice(4)])
    const [one, other] = [machine('env-a', { name: 'web.eu.example.com' }), machine('env-b', { name: 'web.us.example.com' })]
    assert.equal(view([one, other], { hosts: [{ id: 'env-a' }, { id: 'env-b' }] }).text, 'web.eu.example.com 10% · 40% | web.us.example.com 10% · 40%', 'where that is what tells them apart, it stays')
    assert.deepEqual(barNameOf({ ...one, called: 'web.eu' }), { short: 'web.eu', whole: 'web.eu' }, 'nor is what a person writes a name of the network')
  })

  test('are cut in the middle, and the same with each reading', () => {
    const says = (over: Over): string => view([machine('env-a', { name: LONG, ...over })], { hosts: [{ id: 'env-a', gpu: true }] }).text
    assert.equal(says({}), 'render-farm…d-floor-02 10% · 40%')
    for (const over of [{ cpu: 3 }, { cpu: 80, memory: 80 }, { gpus: [4] }, { gpus: [100] }, { status: 'offline' as const }]) assert.ok(says(over).startsWith('render-farm…d-floor-02 '), says(over))
    const two = (cpu: number, gpu: number): string => view([machine('env-a', { name: LONG, cpu, gpus: [gpu] }), machine('env-b', { name: 'studio-of-the-attic-01' })], { hosts: [{ id: 'env-a', gpu: true }, { id: 'env-b', gpu: true }] }).text
    assert.equal(new Set([two(3, 4), two(80, 99), two(12, 100)].map((text) => text.replaceAll(/\d+%/g, ''))).size, 1)
  })

  test('are told apart also when they only differ in what is cut, or in nothing', () => {
    const names = (one: string, other: string): string[] => view([machine('env-a', { name: one }), machine('env-b', { name: other })], { hosts: [{ id: 'env-a' }, { id: 'env-b' }] }).text.split(' | ').map((text) => text.replace(' 10% · 40%', ''))
    assert.deepEqual(names(LONG, 'render-farm-second-floor-03'), ['render-far…-floor-02', 'render-far…-floor-03'])
    assert.deepEqual(names('render-farm-the-attic-floor-02', 'render-farm-the-first-floor-02'), ['render-fa…c-floor-02', 'render-fa…t-floor-02'])
    assert.deepEqual(names('nas', 'nas'), ['nas #1', 'nas #2'], 'by their place, which is that of the settings')
    assert.deepEqual(names('nas.lan', 'nas.lan'), ['nas #1', 'nas #2'])
  })

  test('from right to left leave the figures in their order, with a word that Orca does not take out', () => {
    const says = (name: string, over: Over = {}): string => view([machine('env-a', { name, ...over })], { hosts: [{ id: 'env-a' }] }).text
    assert.equal(says('خادم'), 'خادم CPU 10% · 40%')
    assert.equal(says('שרת'), 'שרת CPU 10% · 40%')
    assert.equal(says('خادم', { status: 'offline' }), 'خادم offline')
  })

  test('whatever they are, the figures are whole, no character is broken, two are never the same and the tooltip has them, in every language', () => {
    const NAMES = ['a', 'nas', LONG, 'render-farm-second-floor-03', 'render-farm-seventh-floor-02', 'M'.repeat(64), `${'M'.repeat(63)}N`, `N${'M'.repeat(63)}`, `${'M'.repeat(32)}N${'M'.repeat(31)}`, '👩‍💻'.repeat(12), `${'👩‍💻'.repeat(10)}👨‍👩‍👧‍👦`, '🖥️'.repeat(20), 'e\u0301'.repeat(32), `a${'\u0301'.repeat(60)}`, `b${'\u0301'.repeat(60)}`, 'خادم التصميم في الطابق الثاني رقم ٠٢', 'خادم التصميم في الطابق الثاني رقم ٠٣', '二楼渲染农场的第一台工作站用来做动画和特效零二', '二楼渲染农场的第一台工作站用来做动画和特效零三', 'db-02.eu.example.com', '192.0.2.130', '2001:db8:85a3:8d3:1319:8a2e:370:7348']
    const pairs = NAMES.flatMap((one) => NAMES.map((other) => [one, other] as const))
    try {
      for (const id of Object.keys(LOCALES)) {
        setLanguage(id)
        for (const gpu of [false, true]) {
          for (const [one, other] of pairs) {
            const hosts = [{ id: 'env-a', ...(gpu && { gpu }) }, { id: 'env-b', ...(gpu && { gpu }) }]
            const item = view([full('local', 'desk', gpu), full('env-a', one, gpu), full('env-b', other, gpu)], { hosts })
            const what = `${id}: ${item.text} / ${item.tooltip}`
            assert.ok(item.text.length <= TEXT_MAX && item.tooltip.length <= TOOLTIP_MAX, what)
            const figures = `100% · 100%${gpu ? ' · 100%' : ''}`
            const shown = item.text.split(' | ').map((text) => (assert.ok(text.endsWith(` ${figures}`), what), text.slice(0, -figures.length - 1).replace(/ CPU$/, '')))
            assert.equal(new Set(shown).size, 2, what)
            assert.ok(shown.every((name) => name.length > 0 && name.length <= BAR_NAME_MAX), what)
            for (const [i, name] of [one, other].entries()) {
              assert.ok(item.tooltip.includes(name), what)
              const own = characters(name)
              assert.ok(characters(shown[i]!.replace(/ ?#\d$/, '')).every((each) => each === '…' || own.includes(each)), what)
            }
          }
        }
      }
    } finally {
      setLanguage(SOURCE)
    }
  })
})

describe('with a host over a limit', () => {
  test('its name and what it is short of take the place of the rest, whatever is chosen', () => {
    for (const hosts of [THIS, BUSY]) {
      assert.deepEqual(said(view([machine('local'), machine('env-a', { name: 'studio', memory: 91 })], { hosts })), ['studio memory 91%', 'warning'])
      assert.deepEqual(said(view([machine('local'), machine('env-a', { name: 'studio', cpu: 97 })], { hosts })), ['studio CPU 97%', 'danger'])
    }
    assert.equal(view([machine('env-a', { name: 'A name that is much longer than there is room for', cpu: 99 })]).text, 'A name that…s room for CPU 99%')
    const two = [machine('local'), machine('env-a', { name: 'studio', memory: 91 }), machine('env-b', { status: 'offline' })]
    for (const hosts of [THIS, BUSY]) {
      assert.equal(view(two, { hosts }).text, 'studio memory 91%', 'one that is off is not another')
      const more = [...two, machine('env-c', { cpu: 90 }), machine('env-d', { memory: 97 })]
      assert.deepEqual(said(view(more, { hosts, busiest: 'env-c' })), ['env-d memory 97% · 2 more', 'danger'])
    }
    assert.equal(view([machine('local', { cpu: 97 }), machine('env-c', { cpu: 90 })]).text, 'CPU 97% · 1 more')
  })

  test('this computer needs no name where the rest is of it, and has the one of the panel where there are more', () => {
    const own = { name: 'ABC0123456789', platform: 'win32' }
    assert.deepEqual(said(view([machine('local', { ...own, cpu: 100 }), machine('env-a')])), ['CPU 100%', 'danger'])
    assert.deepEqual(said(view([machine('local', { ...own, memory: 91 }), machine('env-a')])), ['memory 91%', 'warning'])
    assert.deepEqual(said(view([machine('local', { ...own, memory: 91 }), machine('env-a')], { hosts: BUSY })), ['Windows memory 91%', 'warning'])
    assert.equal(view([machine('local', { name: 'studio', cpu: 90 })], { hosts: BUSY }).text, 'studio CPU 90%', 'one that is not Windows goes by its own')
    assert.equal(view([machine('env-a', { ...own, cpu: 90 })]).text, 'ABC0123456789 CPU 90%', 'and so does another Windows')
    const crowd = [machine('local', { ...own, cpu: 100, memory: 97 }), ...Array.from({ length: 9 }, (_, i) => machine(`workstation-${i + 1}`, { cpu: 97, memory: 97 }))]
    for (const machines of [crowd.slice(0, 1), crowd]) assert.match(listed(view(machines))[1]!, /^Windows(: critical .*)? CPU 100%/)
  })

  test('it is the worst of them, which is also the first in the tooltip', () => {
    const [calm, busy, hot, short] = [machine('local', { name: 'desk' }), machine('env-a', { cpu: 80 }), machine('env-b', { cpu: 90 }), machine('env-c', { memory: 96 })]
    const item = view([calm!, busy!, hot!, short!])
    assert.equal(item.text, 'env-c memory 96% · 1 more')
    assert.deepEqual(listed(item).map((line) => line.split(':')[0]), ['FleetStats · 4 hosts', 'env-c', 'env-b', 'desk', 'env-a'])
    assert.equal(view([machine('env-a', { cpu: 86 }), machine('env-b', { cpu: 92 })]).text, 'env-b CPU 92% · 1 more', 'of two alike, the busiest')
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
    assert.equal(view([basic('env-b', 'Basic Box', 90, { load1: 8 }), machine('env-c', { cpu: 30, memory: 90 })]).text, 'env-c memory 90% · 1 more', 'nor does it go before one that was measured')
  })

  test('one that stopped answering while its memory was short goes before any at its level, and not before a worse one', () => {
    const gone = lost(machine('env-a', { name: 'studio' }))
    const [strained, critical] = [machine('env-b', { memory: 90 }), machine('env-c', { memory: 97 })]
    assert.deepEqual(said(view([machine('local'), strained!, gone])), ['studio stopped answering · 1 more', 'danger'])
    assert.deepEqual(said(view([machine('local'), critical!, gone])), ['env-c memory 97% · 1 more', 'danger'])
    assert.match(view([machine('local'), gone]).tooltip, /^FleetStats · 1 of 2 hosts \| studio: stopped answering · last reading: memory 91% of 16 GB \| local/)
    assert.equal(view([gone, lost(machine('env-d'), { how: 'stale', since: 2 })]).text, 'env-d readings stopped · 1 more', 'of two, the last one')
    assert.equal(view([gone], { hosts: BUSY }).text, 'studio stopped answering')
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
    const called = (name: string) => view(Array.from({ length: 4 }, (_, i) => ({ ...machine(`env-${i}`, { cpu: 99 }), called: givenName(name) })), { hosts: BUSY })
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
            for (const hosts of [THIS, BUSY]) {
              for (const remotesPaused of [false, true]) {
                const item = view(machines, { hosts, remotesPaused, busiest: 'workstation-1' })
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
