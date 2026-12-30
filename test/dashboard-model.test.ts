// What the panel works out of a host's readings (dashboard/src/model): how it is and why, and
// a card that leaves out whatever is missing. Every value is invented.
import { readdirSync, readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { host, SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'
import { en } from '../dashboard/src/text/en.ts'
import { clock, degrees, diskSize, gibTotal, inWords, lasting, memorySize, span, spanShort, speed, speedFull, watts } from '../dashboard/src/text/figures.ts'
import { figure, say, type Key } from '../dashboard/src/text/index.ts'
import type { Fleet } from '../dashboard/src/model/fleet.ts'
import { hoursOf } from '../dashboard/src/model/graph.ts'
import { changeOf, lastOf, overSince, summaryOf } from '../dashboard/src/model/history.ts'
import { batteryOf, cardOf, gpuName, shown, type Card } from '../dashboard/src/model/host.ts'
import { awaitedOf, isKnown, noticeOf } from '../dashboard/src/model/notice.ts'
import { limitOf, statusOf } from '../dashboard/src/model/status.ts'
import { howOf, wrongOf } from '../dashboard/src/model/story.ts'
import type { FleetView } from '../dashboard/src/data/binding.ts'
import type { MachineView, MacSystem } from '../src/model.ts'

const SEC = 1_000
const MIN = 60 * SEC
const GIB = 2 ** 30
const NOW = 1_800_000_000_000

/** The space between a figure and its unit does not break. Here it is written as any other. */
const written = { ...en }
Object.assign(en, JSON.parse(JSON.stringify(en).replaceAll('\u00a0', ' ')))

const fleetOf = (machines: readonly MachineView[], over: Partial<Fleet> = {}): Fleet => ({ machines, now: NOW, period: 30 * MIN, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false, ...over })
const card = (machine: MachineView, others: readonly MachineView[] = [], over: Partial<Fleet> = {}): Card => cardOf(machine, fleetOf([machine, ...others], over))

type Values = readonly [cpu: number, memory: number]
/** A host read every 5 s: `values(i)` ago, the newest with i = 0. */
function machine(values: (i: number) => Values = () => [20, 40], over: Partial<MachineView> = {}): MachineView {
  const t = Array.from({ length: 360 }, (_, i) => NOW - (359 - i) * 5 * SEC)
  const all = t.map((_, i) => values(359 - i))
  const [cpu, memory] = values(0)
  const level = (value: number, limits: { busy: number; strained: number; critical: number }) => (value >= limits.critical ? 'critical' : value >= limits.strained ? 'strained' : value >= limits.busy ? 'busy' : 'ok')
  const [a, b] = [level(cpu, THRESHOLDS.cpu), level(memory, THRESHOLDS.memory)] as const
  const order = ['ok', 'busy', 'strained', 'critical'] as const
  return {
    id: 'a', name: 'host-a', kind: 'remote', tier: 'full', status: 'online', online: true, lastSeenAt: NOW, latencyMs: 20, error: null,
    host: { hostname: 'a', platform: 'linux', arch: 'x64', cpuModel: null, cores: 8, uptimeSec: 100 },
    cpu: { percent: cpu, source: 'beacon', perCore: null, groups: null },
    memory: { total: 32 * GIB, used: (memory / 100) * 32 * GIB, available: (1 - memory / 100) * 32 * GIB, percent: memory, source: 'beacon', reliable: true },
    load: null,
    health: { level: order[Math.max(order.indexOf(a), order.indexOf(b))]!, reasons: [], cpu: a, memory: b },
    beacon: { state: 'fresh', ageMs: 0, seq: 1, pluginKey: null, remotePlugin: 'running' },
    updatedAt: NOW, history: { t, cpu: all.map((x) => x[0]), mem: all.map((x) => x[1]) },
    ...over
  } as MachineView
}
const nothing: MacSystem = { net: null, disk: null, gpu: null, battery: null }

describe('texts', () => {
  test('a sentence takes its values, and the plural of its number', () => {
    assert.equal(say('story.above', { metric: 'CPU', limit: '85%', time: inWords(3 * MIN) }), 'CPU has been above 85% for 3 minutes.')
    assert.equal(inWords(40 * SEC), 'a minute')
    assert.equal(inWords(60 * MIN), 'an hour')
    assert.deepEqual([say('note.cores', { count: 1 }), say('note.cores', { count: 8 })], ['1 core', '8 cores'])
  })
  test('every plural has its form for any number', () => {
    // These say their number above the word, in a line of its own; and the slots say which they are.
    for (const [key, text] of Object.entries(en)) if (typeof text !== 'string' && !['cores.count', 'stat.processes', 'modules.slot'].includes(key)) assert.ok(text.other.includes('{count}'), key)
  })
  test('no text is left with a hole in it: a value that is not given shows its name', () => {
    assert.equal(say('host.tag.wsl' as Key), 'WSL on {host}')
  })
  test('a figure and its unit are never parted at the end of a line', () => {
    for (const [key, text] of Object.entries(written)) if (typeof text === 'string' && /^(unit|time)\./.test(key)) assert.equal(text.includes(' '), false, key)
  })
  test('figures have two or three digits, and the unit people know', () => {
    assert.deepEqual([speed(0), speed(29_400), speed(1_120_000), speed(46e6), speed(2.4e9)], ['0K', '29K', '1.1M', '46M', '2.4G'])
    assert.equal(speedFull(1_120_000), '1.1 MB/s')
    assert.deepEqual([watts(8.24), watts(9.97), watts(654.3)], ['8.2 W', '10 W', '654 W'])
    assert.deepEqual([diskSize(497e9), diskSize(1.5e12), diskSize(4e8)], ['497 GB', '1.5 TB', '400 MB'])
    assert.deepEqual([memorySize(812 * 2 ** 20), memorySize(22.7 * GIB)], ['812 MB', '22.7 GB'])
    assert.deepEqual([0, 4_096, 2 ** 19 - 1, 2 ** 19].map(memorySize), ['0 MB', '<1 MB', '<1 MB', '1 MB'], 'a little is not nothing')
    assert.deepEqual([gibTotal(31.7 * GIB), gibTotal(1.9 * GIB), gibTotal(8 * GIB)], ['32', '1.9', '8'])
    assert.deepEqual([degrees(71, false), degrees(71, true)], ['71 °C', '160 °F'])
    assert.equal(figure(1234.5, 1), '1,234.5')
  })
  test('the time the graphs cover is said in hours from one up, for whenever there are longer ones', () => {
    assert.deepEqual([5, 30, 60, 360].map(span), ['5 min', '30 min', '1 hour', '6 hours'])
    assert.deepEqual([5, 15, 30, 60, 360].map(spanShort), ['5m', '15m', '30m', '1h', '6h'], 'and in short on its button')
    const hours = (period: number): number => hoursOf('bars', 320, period * MIN, NOW).length
    assert.ok([5, 15, 30, 60, 360].map(hours).every((count) => count >= 2 && count <= 5))
  })
  test('no text is left that nothing says', () => {
    const root = new URL('../dashboard/src/', import.meta.url)
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((name) => /\.(ts|svelte)$/.test(name) && !name.endsWith('en.ts'))
    const said = files.map((name) => readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8')).join('\n')
    const built = [...said.matchAll(/`([a-zA-Z.]+\.)\$\{/g)].map(([, family]) => family!)
    assert.deepEqual(Object.keys(en).filter((key) => !said.includes(`'${key}'`) && !built.some((family) => key.startsWith(family))), [])
  })
  test('lengths of time are short on a card', () => {
    assert.deepEqual([lasting(40 * SEC), lasting(12 * MIN), lasting(134 * MIN), lasting(103 * 60 * MIN)], ['40 s', '12 min', '2h 14m', '4d 7h'])
    assert.match(clock(NOW), /^\d\d:\d\d$/)
    assert.match(clock(NOW, true), /^\d\d:\d\d:\d\d$/)
  })
})

describe('history', () => {
  const series = (values: readonly (number | null)[], every = 5 * SEC) => ({ t: values.map((_, i) => NOW - (values.length - 1 - i) * every), v: values })
  test('average and extremes cover the period alone', () => {
    assert.deepEqual(summaryOf(series([90, 10, null, 20, 30]), 20 * SEC, NOW), { mean: 20, sum: 300, high: 30, highAt: NOW, low: 10, lowAt: NOW - 15 * SEC })
    assert.equal(summaryOf(series([null]), MIN, NOW), null)
  })
  test('the last value that was read', () => {
    assert.equal(lastOf(series([10, 20, null])), 20)
    assert.equal(lastOf(null), null)
  })
  test('a short dip does not end the time over a limit, and a long one does', () => {
    const over = (values: number[]) => overSince(series(values, 20 * SEC), 85)
    assert.deepEqual(over([10, 10, 10, 10, 90, 80, 80, 90, 90]), { at: NOW - 80 * SEC, whole: false })
    assert.deepEqual(over([90, 80, 80, 80, 80, 90, 90]), { at: NOW - 20 * SEC, whole: false })
    assert.deepEqual(over([90, 90, 90]), { at: NOW - 40 * SEC, whole: true })
    assert.equal(over([90, 90, 80]), null)
  })
  test('a host that was silent is not taken to have been over its limit meanwhile: it is only known since then', () => {
    assert.deepEqual(overSince({ t: [NOW - 20 * MIN, NOW - 5 * SEC, NOW], v: [90, 90, 90] }, 85), { at: NOW - 5 * SEC, whole: true })
  })
  test('a jump says when, a slope how long, and noise is neither', () => {
    const jump = changeOf(series(Array.from({ length: 360 }, (_, i) => (i < 200 ? 5 : 60))), 30 * MIN, NOW, 15)
    assert.ok(jump && 'at' in jump)
    assert.equal(jump.at, NOW - 159 * 5 * SEC)
    assert.deepEqual([Math.round(jump.from), Math.round(jump.to)], [5, 60])
    const slope = changeOf(series(Array.from({ length: 360 }, (_, i) => 20 + i / 10)), 30 * MIN, NOW, 15)
    assert.ok(slope && 'over' in slope && slope.to > slope.from)
    assert.equal(changeOf(series(Array.from({ length: 360 }, (_, i) => 20 + (i % 9))), 30 * MIN, NOW, 15), null)
  })
  test('there is no change to tell of a host that has just started', () => {
    assert.equal(changeOf(series([5, 5, 80, 80]), 30 * MIN, NOW, 15), null)
  })
})

describe('how a host is', () => {
  const word = (m: MachineView): string => statusOf(m).level
  test('idle needs everything quiet, its GPU too', () => {
    assert.equal(word(machine(() => [4, 30])), 'idle')
    assert.equal(word(machine(() => [4, 70])), 'ok')
    assert.equal(word(machine(() => [4, 30], { system: { ...nothing, gpu: { percent: 60 } } })), 'ok')
  })
  test('the worse of CPU and memory sets it, and only strained is a warning', () => {
    assert.deepEqual(statusOf(machine(() => [72, 30])), { level: 'busy', alarm: false, metric: 'cpu' })
    assert.deepEqual(statusOf(machine(() => [72, 90])), { level: 'strained', alarm: true, metric: 'memory' })
    assert.deepEqual(statusOf(machine(() => [97, 90])), { level: 'critical', alarm: true, metric: 'cpu' })
  })
  test('where there is little room only what is wrong is told: a warning in red, or that it does not answer', () => {
    const wrong = (m: MachineView): unknown => {
      const said = wrongOf(m, fleetOf([m]))
      return said && [said.text, said.red, said.why === howOf(m, fleetOf([m])).why]
    }
    const [offline, connecting] = [{ online: false, status: 'offline' }, { online: false, status: 'connecting' }] as const
    assert.deepEqual([[20, 40], [72, 30], [5, 5]].map((values) => wrong(machine(() => values as [number, number]))), [null, null, null])
    assert.deepEqual([wrong(machine(() => [90, 30])), wrong(machine(() => [97, 30]))], [['Strained', true, true], ['Critical', true, true]])
    assert.deepEqual([wrong(machine(undefined, offline)), wrong(machine(undefined, connecting))], [['Offline', false, true], null])
    assert.deepEqual(wrong(machine(undefined, { ...offline, lost: { since: NOW - 5 * MIN } as MachineView['lost'] })), ['Offline', true, true], 'short of memory')
  })
  test('one that is not answering, not read yet, or not judged', () => {
    const none = { cpu: { percent: null, source: null, perCore: null, groups: null }, memory: null } as Partial<MachineView>
    assert.equal(word(machine(undefined, { ...none, online: false, status: 'offline' })), 'offline')
    assert.equal(word(machine(undefined, { ...none, online: false, status: 'connecting' })), 'connecting')
    assert.equal(word(machine(undefined, none)), 'waiting')
    assert.equal(word(machine(undefined, { health: { level: 'unknown', reasons: [], cpu: null, memory: null } })), 'unknown')
  })
  test('what is never judged has no limit: an estimated CPU and a Mac\'s memory in use', () => {
    const m = machine()
    assert.deepEqual([limitOf(m, 'cpu', THRESHOLDS), limitOf(m, 'memory', THRESHOLDS)], [85, 88])
    assert.equal(limitOf({ ...m, cpu: { ...m.cpu, source: 'load' } }, 'cpu', THRESHOLDS), null)
    assert.equal(limitOf({ ...m, memory: { ...m.memory!, kind: 'used' } }, 'memory', THRESHOLDS), null)
  })
})

describe('why', () => {
  const story = (m: MachineView, over: Partial<Fleet> = {}): string => card(m, [], over).how.why
  test('what is over its limit, and since when', () => {
    assert.equal(story(machine((i) => [i < 36 ? 91 : 30, 40])), 'CPU has been above 85% for 3 minutes.')
    assert.equal(story(machine(() => [20, 90])), 'Memory has been above 88% for at least 30 minutes.')
    assert.equal(story(machine((i) => [i < 2 ? 91 : 30, 40])), 'CPU is above 85%.')
  })
  test('a GPU that is full, and what changed, before the averages', () => {
    const gpu = (v: (i: number) => number): Partial<MachineView> => {
      const m = machine()
      return { system: { ...nothing, gpu: { percent: v(0) } }, history: { ...m.history, gpu: m.history.t.map((_, i) => v(359 - i)) } }
    }
    assert.equal(story(machine(undefined, gpu((i) => (i < 60 ? 98 : 3)))), 'GPU has been above 90% for 5 minutes.')
    assert.match(story(machine(undefined, gpu((i) => (i < 200 ? 60 : 3)))), /^GPU went from 3% to 60% at \d\d:\d\d\.$/)
    assert.equal(story(machine()), 'CPU averages 20% and memory 40%.')
  })
  test('the averages are those of the period on screen', () => {
    const m = machine((i) => [i < 60 ? 20 : 26, 40])
    assert.equal(story(m, { period: 5 * MIN }), 'CPU averages 20% and memory 40%.')
    assert.equal(story(m), 'CPU averages 25% and memory 40%.')
  })
  test('with too little read there are no averages: it says how it is now', () => {
    const young = (minutes: number, values?: (i: number) => Values, over: Partial<Fleet> = {}): string => {
      const m = machine(values)
      const from = 360 - minutes * 12
      return story({ ...m, history: { t: m.history.t.slice(from), cpu: m.history.cpu.slice(from), mem: m.history.mem.slice(from) } }, over)
    }
    const falling = (i: number): Values => [i < 2 ? 20 : 26, 40]
    assert.equal(young(0.5, falling), 'CPU is at 20% and memory at 40%.')
    assert.equal(young(14, falling), 'CPU is at 20% and memory at 40%.')
    assert.equal(young(16, falling), 'CPU averages 26% and memory 40%.')
    assert.equal(young(3, falling, { period: 5 * MIN }), 'CPU averages 26% and memory 40%.', 'it is enough of a shorter period')
    // Over its limit since before it was read: for how long is not known.
    assert.equal(young(6, () => [91, 40]), 'CPU is above 85%.')
    assert.equal(young(20, () => [91, 40]), 'CPU has been above 85% for at least 20 minutes.')
    assert.equal(young(6, (i) => [i < 36 ? 91 : 30, 40]), 'CPU has been above 85% for 3 minutes.', 'but when it was seen to start, it is')
  })
  test('an average is not put beside a figure of now', () => {
    const m = machine((i) => [i < 5 ? 20 : 26, 40])
    const mem = m.history.mem.map((value, i) => (i < 350 ? null : value))
    assert.equal(story({ ...m, history: { ...m.history, mem } }), 'CPU is at 20% and memory at 40%.')
  })
  test('an estimate says so, and tells no jumps', () => {
    const m = machine((i) => [i < 200 ? 60 : 5, 40])
    assert.match(story({ ...m, cpu: { ...m.cpu, source: 'load' } }), /^CPU is around \d+% and memory at 40%\.$/)
  })
  test('only the half that is read', () => {
    const m = machine()
    assert.equal(story({ ...m, memory: null }), 'CPU averages 20%.')
    assert.equal(story({ ...m, cpu: { ...m.cpu, percent: null }, history: { ...m.history, cpu: m.history.t.map(() => null) } }), 'Memory averages 40%.')
  })
  test('a Mac short of memory: by its pressure, by its own word, or by its swap', () => {
    const mac = (level: 'busy' | 'strained', percent: number, pressure: number): MachineView => {
      const m = machine(() => [20, pressure])
      return { ...m, health: { level, reasons: [], cpu: 'ok', memory: level }, memory: { ...m.memory!, kind: 'used', percent, pressurePercent: pressure }, history: { ...m.history, ram: m.history.t.map(() => percent) } }
    }
    assert.equal(story(mac('strained', 97, 90)), 'Memory pressure has been above 88% for at least 30 minutes.')
    assert.equal(story(mac('strained', 97, 50)), 'The Mac says its memory is short.')
    assert.equal(story(mac('busy', 93, 50)), 'Memory has been above 90% for at least 30 minutes.')
    assert.equal(story(mac('busy', 80, 50)), 'Memory is full and is going to disk.')
  })
  test('a host that is gone says since when, and what it was doing', () => {
    const m = machine(undefined, { online: false, status: 'offline', lastSeenAt: NOW - 134 * MIN, cpu: { percent: null, source: null, perCore: null, groups: null }, memory: null })
    const gone = card(m)
    assert.match(gone.how.why, /^Last seen 2h 14m ago, at \d\d:\d\d\.$/)
    assert.deepEqual([gone.how.text, gone.aside, gone.last], ['Offline', '2h 14m ago', 'Last reading: CPU 20%, memory 40%'], 'and in sight, only since when')
    assert.deepEqual([gone.live, gone.graphs, gone.facts, gone.watts, gone.battery], [false, [], [], null, null])
    const lost = card({ ...m, lost: { how: 'unanswered', since: NOW - 3 * MIN, lastReadingAt: null, level: 'critical', summary: '' } })
    assert.deepEqual([lost.alarm, lost.aside, lost.how.why], [true, '3 min ago, short of memory', 'It stopped answering 3 min ago, short of memory.'])
    const never = card({ ...m, lastSeenAt: null, history: { t: [], cpu: [], mem: [] } })
    assert.deepEqual([never.aside, never.how.why], ['no answer yet', 'It has not answered yet.'])
  })
  test('readings that stopped are not told as now', () => {
    const m = machine()
    const { aside, how } = cardOf(m, fleetOf([m], { now: NOW + 5 * MIN }))
    assert.deepEqual([aside, how.why], ['read 5 min ago', 'Its last reading is 5 min old.'])
    assert.equal(card(m).aside, '', 'and of one that is read there is only the word')
  })
})

describe('a card', () => {
  const parts = (c: Card): string => c.graphs.map(({ part }) => part).join(' ')
  const names = (c: Card): string => c.facts.map((fact) => fact?.id ?? '-').join(' ')
  const all = (scene: keyof typeof SCENES): Card[] => {
    const machines = SCENES[scene](NOW)
    return machines.map((m) => cardOf(m, fleetOf(machines)))
  }

  test('every kind of host has one, with nothing undefined in it', () => {
    for (const scene of Object.keys(SCENES) as (keyof typeof SCENES)[]) {
      for (const c of all(scene)) {
        const text = JSON.stringify(c, (key, value) => (key === 'series' ? null : value === undefined ? 'UNDEFINED' : Number.isNaN(value) ? 'NAN' : value))
        assert.equal(/UNDEFINED|NAN|undefined|\{\w+\}/.exec(text)?.[0] ?? '', '', `${scene} ${c.name}: ${text}`)
      }
    }
  })
  test('each figure is under its graph, and what is missing leaves no name behind', () => {
    const [laptop, wsl, amd] = all('three') as [Card, Card, Card]
    assert.deepEqual([parts(laptop), names(laptop)], ['cpu gpu memory', 'disk vram network'])
    assert.deepEqual([parts(wsl), names(wsl)], ['cpu memory', 'disk network'])
    assert.equal(laptop.facts[1]!.part, 'gpu', 'its memory is in the panel of the GPU')
    assert.deepEqual([laptop.graphs[1]!.note, amd.graphs[1]!.note], ['Iris Xe', '71 °C · 318 W'])
    const [macbook, , basic] = all('macs') as [Card, Card, Card]
    assert.equal(names(macbook), 'disk - network', 'a Mac\'s GPU has no memory of its own to tell')
    assert.deepEqual([parts(basic), basic.facts], ['cpu memory', []])
    assert.deepEqual(basic.graphs.map(({ note }) => note), ['estimated · 10 cores', 'pressure'])
  })
  test('its system goes before its name, and what else it is, after it', () => {
    const [laptop, wsl, amd] = all('three') as [Card, Card, Card]
    const [mac, , build] = all('macs') as [Card, Card, Card]
    const said = ({ system, tag }: Card): string => `${system}: ${tag}`
    assert.deepEqual([laptop, wsl, amd, mac, build].map(said), ['windows: This computer', 'linux: WSL on Windows', 'linux: ', 'mac: This computer', 'mac: '])
    const windows = { ...machine(), host: { ...machine().host, platform: 'win32' } } as MachineView
    assert.equal(said(card(windows)), 'windows: ')
  })
  test('a WSL is said to be one, wherever its Windows is', () => {
    const tags = all('wsl').map(({ tag }) => tag)
    assert.deepEqual(tags, ['This computer', 'WSL on Windows', 'WSL', 'WSL'], 'also by an earlier version')
    const own = { ...machine(), kind: 'local', host: { ...machine().host, platform: 'linux', wsl: true } } as MachineView
    assert.equal(card(own).tag, 'This computer, WSL')
    assert.equal(card({ ...own, kind: 'remote', online: false }).tag, 'WSL', 'and when it does not answer')
  })
  test('one whose system is not known has no icon, and says what is known of it', () => {
    // An earlier version does not say it, and nor does Orca of a host without the plugin.
    for (const platform of [null, undefined, 'freebsd', 'toString']) {
      const unknown = { ...machine(), host: { ...machine().host, platform } } as MachineView
      assert.deepEqual([card(unknown).system, card(unknown).tag], [null, 'Remote'], String(platform))
      assert.equal(card({ ...unknown, tier: 'basic' }).tag, 'Remote', 'that there is little to see has its own line on the card')
    }
  })
  test('a WSL leaves its temperature, watts, battery and how full its disk is to its Windows', () => {
    const [laptop, wsl] = all('three') as [Card, Card]
    assert.equal(wsl.tag, 'WSL on Windows')
    assert.deepEqual([wsl.watts, wsl.battery, wsl.graphs[0]!.note], [null, null, '16 cores'])
    assert.deepEqual([wsl.facts[0]!.value, wsl.facts[0]!.full], ['108 GB used', null])
    assert.equal(laptop.watts!.words, `CPU ${laptop.watts!.value}`)
  })
  test('one with only its CPU or only its memory still has a card', () => {
    const m = machine()
    const disk = { ...nothing, disk: { totalBytes: 1e12, usedBytes: 4e11, readBytesPerSec: null, writeBytesPerSec: null } }
    assert.deepEqual([parts(card({ ...m, memory: null, system: disk })), names(card({ ...m, memory: null, system: disk }))], ['cpu', 'disk'])
    assert.equal(parts(card({ ...m, cpu: { ...m.cpu, percent: null }, history: { t: [], cpu: [], mem: [] } })), 'memory')
  })
  test('memory the host cannot tell is left out', () => {
    const m = machine()
    assert.equal(parts(card({ ...m, memory: { ...m.memory!, kind: 'unavailable', reliable: false } })), 'cpu')
  })
  test('a GPU that stops being read keeps its place while its history lasts', () => {
    const m = machine()
    const c = card({ ...m, system: { ...nothing }, history: { ...m.history, gpu: m.history.t.map(() => 30) } })
    assert.deepEqual([parts(c), shown(c.graphs[1]!, null).figure], ['cpu gpu memory', '–'])
  })
  test('traffic with no figure yet is a dash', () => {
    assert.equal(card(machine(undefined, { system: { ...nothing, net: { iface: 'eth0', rxBytesPerSec: null, txBytesPerSec: null } } })).facts[1]!.value, '↓– ↑–')
  })
  test('a warning is on the figure over its limit and no other', () => {
    const c = card(machine(() => [20, 90]))
    assert.deepEqual(c.graphs.map(({ red }) => red), [false, true])
    assert.deepEqual(shown(c.graphs[1]!, [{ value: 40, peak: 44, when: '13:44-13:46', at: NOW }]), { figure: '40', note: '13:44-13:46', red: false })
  })
  test('names are short enough for a third of a card', () => {
    assert.deepEqual(['NVIDIA GeForce RTX 4080', 'Intel(R) Iris(R) Xe Graphics', 'AMD Radeon RX 7900 XTX', '', null].map(gpuName), ['RTX 4080', 'Iris Xe', 'Radeon RX 7900 XTX', null, null])
  })
  test('a battery is low only when nothing feeds it', () => {
    const b = { present: true, percent: 12, state: 'discharging', source: 'battery', minutesRemaining: 9 } as const
    assert.deepEqual(batteryOf(b), { percent: 12, plugged: false, low: true, words: 'on battery' })
    assert.deepEqual(batteryOf({ ...b, state: 'charging', source: 'ac' }), { percent: 12, plugged: true, low: false, words: 'charging' })
    assert.equal(batteryOf({ ...b, present: false }), null)
    assert.equal(batteryOf({ ...b, percent: null }), null)
  })
})

describe('what is said instead of the hosts, or above them', () => {
  const ready = (over: object): FleetView => ({ ready: true, error: null, machines: [host({ id: 'a', name: 'a', platform: 'linux', cores: 4, memory: [8, { at: [[0, 40], [30, 40]] }], cpu: { at: [[0, 5], [30, 5]] } }, NOW)], cli: null, ...over }) as unknown as FleetView
  test('starting, failing, and nothing to say', () => {
    assert.equal(noticeOf(null)?.text, 'Connecting to Orca…')
    assert.equal(noticeOf({ ready: false, error: null, machines: [] })?.text, 'Connecting to Orca…')
    const failed = noticeOf({ ready: false, error: 'unavailable', machines: [] })!
    assert.equal(failed.text, 'Orca is not answering')
    assert.match(failed.more!, /^Trying again\. .* Settings > Plugins, or restart Orca/, 'and what to do, instead of the error as it came')
    assert.ok(!failed.more!.includes('unavailable'))
    assert.equal(noticeOf(ready({})), null)
    // Above the hosts there is nothing to say, but those that are still to come are only empty cards.
    assert.deepEqual([awaitedOf(null), awaitedOf(ready({}))], ['Connecting to Orca…', 'The first readings are on their way.'])
  })
  test('hosts that cannot be read are told above the ones that can', () => {
    assert.deepEqual(noticeOf(ready({ cli: { error: null, runError: 'it timed out' } })), { text: 'Other hosts cannot be read: it timed out', more: null, alone: false })
    // With what to do, and not in the words of the worker, which can be in another language.
    assert.match(noticeOf(ready({ cli: { error: 'no CLI' } }))!.text, /^Other hosts cannot be read, because the orca command.* was not found\. Restart Orca and, if it goes on, install it again\.$/)
    assert.equal(noticeOf(ready({ omitted: 2 }))?.text, '2 more hosts do not fit here.')
  })
  test('another can be added once Orca has said which hosts it has, also while it fails to say them again', () => {
    const known = (over: object = {}, cli: object = {}): boolean => isKnown(ready({ cli: { error: null, listed: true, ...cli }, ...over }))
    assert.deepEqual([known(), known({ omitted: 2 }), known({ error: 'timed out' }), known({}, { error: 'no CLI' }), known({}, { runError: 'it failed' })], [true, true, true, true, true])
    assert.deepEqual([isKnown(null), known({ ready: false }), known({ machines: [] }), known({}, { listed: undefined }), known({}, { listed: undefined, runError: 'it failed' })], [false, false, false, false, false])
  })
})
