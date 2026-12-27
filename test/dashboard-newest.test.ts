// The last bar or column of a graph of the panel, which is the newest reading until its time is over: what it
// is, what it says when it is read, and when there is nothing in it that could be taken for now. Every value
// is invented.
import { assert, describe, test } from 'orca/testing'
import { shapesOf, slotsFor, type Look, type Spec, type Style } from '../dashboard/src/charts/plan.ts'
import { frameOf, slotsOf, type Series } from '../dashboard/src/charts/slots.ts'
import { coreHistory, type Cores } from '../dashboard/src/data/cores.ts'
import { CORE_MINUTES } from '../dashboard/src/data/past.ts'
import { MINUTES } from '../dashboard/src/data/prefs.ts'
import type { Fleet, Machine } from '../dashboard/src/model/fleet.ts'
import { addUp, divide, divideAll, divideCores, divideDemo, divideEstimate, plainSpec, readAt, spanOf, waysOf, withPeaks, type Divided, type Read, type Toned } from '../dashboard/src/model/graph.ts'
import { cardOf, shown, specsOf } from '../dashboard/src/model/host.ts'
import { cardsOf, hostOf, panelOf, partsOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import { chartsOf, readOff, valueOf, type Chart, type Pair, type PanelBlock } from '../dashboard/src/model/view.ts'
import { clock, percent } from '../dashboard/src/text/figures.ts'
import { SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'
import { SixHours } from '../dashboard/dev/six-hours.ts'
import { GAP_MS, toColumns } from '../src/history.ts'
import type { MachineView } from '../src/model.ts'

const SEC = 1_000
const MIN = 60 * SEC
/** A round moment, at which every stretch of any period ends. */
const HOUR = 1_800_000_000_000
/** Some way into the stretch that goes on, whatever the period and the width: even one of 10 s. It is not in
 *  the same second as the middle of its 5 s, by which what the cores do is told. */
const NOW = HOUR + 4 * MIN + 26 * SEC + 300

const PERIODS = MINUTES.map((minutes) => minutes * MIN)
const DRAWN = ['bars', 'pixels'] as const satisfies readonly Style[]
const WIDTHS = [150, 300]
/** Each way to draw a graph that ends with the newest reading. */
const all = DRAWN.flatMap((style) => PERIODS.flatMap((period) => WIDTHS.map((width) => ({ style, period, width, name: `${style} of ${period / MIN} min, ${width} px` }))))

const COUNT = 4_320
/** Six hours read every 5 s up to `end`: `value(i)`, the last one with i = 0. */
function readings(value: (i: number) => number | null, end = NOW): Series {
  const t = Array.from({ length: COUNT }, (_, i) => end - (COUNT - 1 - i) * 5 * SEC)
  return { t, v: t.map((_, i) => value(COUNT - 1 - i)) }
}
/** Up and down, and never the same twice in a row. */
const restless = (i: number): number => 40 + 25 * Math.sin(i * 1.7) + 10 * Math.sin(i / 50)
const after = ({ t, v }: Series, at: number, value: number | null): Series => ({ t: [...t, at], v: [...v, value] })
const last = <T>(values: readonly T[]): T => values.at(-1)!
const readLast = (divided: Divided, style: Style): Read => readAt(divided, style, divided.slots.length - 1)
const inks = (spec: Spec, look: Look, { slots, frame }: Divided, width: number): string[] => shapesOf(spec, look, slots, frame, { width, height: 100 }, null).map(({ ink }) => ink)

describe('the last bar of a graph', () => {
  const series = readings(restless)

  test('is the newest reading, and changes with each one, whatever the period', () => {
    for (const { style, period, width, name } of all) {
      const now = divide(plainSpec(series), style, width, period, NOW)
      assert.equal(readLast(now, style).value, restless(0), name)
      for (const value of [3, 88]) {
        const next = divide(plainSpec(after(series, NOW + 2 * SEC, value)), style, width, period, NOW + 2 * SEC)
        assert.equal(readLast(next, style).value, value, name)
        // The narrowest columns may have moved on meanwhile.
        if (next.frame.end !== now.frame.end) continue
        assert.deepEqual(next.slots.slice(0, -1), now.slots.slice(0, -1), `${name}: and nothing before it does`)
      }
    }
  })

  test('is drawn as the others are as soon as its time is over', () => {
    for (const { style, period, width, name } of all) {
      const frame = frameOf(period, slotsFor(style, width), NOW)
      assert.deepEqual(divide(plainSpec(series), style, width, period, NOW).slots.slice(0, -1), slotsOf(series, frame).slice(0, -1), name)
      // The same readings, and the first one of the next stretch.
      const longer = after(readings((i) => restless(i + 1), frame.end - SEC), frame.end + SEC, 12)
      const moved = divide(plainSpec(longer), style, width, period, frame.end + SEC)
      const over = slotsOf(longer, moved.frame)
      assert.deepEqual([moved.slots.at(-2), readLast(moved, style).value], [over.at(-2), 12], name)
      // Which is not the last reading that it had, but where there is one alone.
      if (frame.step >= 30 * SEC) assert.ok(Math.abs(over.at(-2)!.mean - restless(1)) > 0.01, name)
    }
  })

  test('says that reading and when it was taken when it is pointed at, and the others their time', () => {
    for (const { style, period, width, name } of all) {
      const divided = divide(plainSpec(series), style, width, period, NOW)
      const { value, peak, when, at } = readLast(divided, style)
      assert.deepEqual([value, peak, when, at], [restless(0), null, clock(NOW, true), NOW], name)
      const before = readAt(divided, style, divided.slots.length - 2)
      assert.notEqual(before.when, when, name)
      if (style === 'bars' && divided.frame.step >= MIN) assert.match(before.when, /^\d\d:\d\d-\d\d:\d\d$/, name)
    }
  })

  test('of what goes both ways is on the side of the newest reading, whatever its stretch came to', () => {
    for (const { style, period, width, name } of all) for (const now of [30, -30]) {
      // The rest of the stretch went the other way, and by more.
      const spec = plainSpec(readings((i) => (i ? -2 * now : now)), { bothWays: true, now })
      const divided = divide(spec, style, width, period, NOW)
      assert.equal(readLast(divided, style).value, now, name)
      const [up, down] = waysOf(spec, divided, style, null).map((way) => last(way.divided.slots))
      assert.deepEqual([up?.mean, down?.mean], now > 0 ? [30, undefined] : [undefined, 30], name)
    }
  })

  test('has the colour of what is drawn: red over the limit, and the tone of its height', () => {
    // An average under the limit and a reading over it, and the other way round.
    const cases = [{ now: 95, before: 20, over: true, heat: 'h4' }, { now: 10, before: 92, over: false, heat: 'h0' }]
    for (const { now, before, over, heat } of cases) for (const period of PERIODS) {
      const own = readings((i) => (i ? before : now))
      const of = (look: Look, limit: number | null): string => inks(plainSpec(own, { limit }), look, divide(plainSpec(own), look.style, 150, period, NOW), 150).find((ink) => ink.startsWith('mean') && ink.endsWith('now'))!
      assert.equal(of({ style: 'bars', heat: false }, 85), over ? 'mean over now' : 'mean now')
      assert.equal(of({ style: 'bars', heat: true }, null), `mean ${heat} now`)
      const { slots } = divide(plainSpec(own), 'pixels', 150, period, NOW)
      assert.equal(last(slots)!.pick, now, 'and a column of pixels is as tall as it')
    }
    // What fills up is drawn as steps, and a battery is green while it charges.
    const full = readings((i) => (i ? 20 : 95))
    assert.ok(inks(plainSpec(full, { fills: true, limit: 85 }), { style: 'bars', heat: false }, divide(plainSpec(full, { fills: true }), 'bars', 150, 60 * MIN, NOW), 150).includes('edge over now'))
    for (const style of DRAWN) {
      const plugged = plainSpec(series, { charging: [{ from: NOW - SEC, to: Number.POSITIVE_INFINITY }] })
      const green = inks(plugged, { style, heat: false }, divide(plugged, style, 150, 360 * MIN, NOW), 150).filter((ink) => ink.includes('charging'))
      assert.deepEqual(green, [style === 'bars' ? 'mean charging now' : 'pixels charging'], 'plugged in a moment ago')
    }
  })

  test('is what the figure says, which the history has rounded, or not yet when it is read many times a second', () => {
    for (const { style, period, width, name } of all) {
      const rounded = readings((i) => Math.round(restless(i) * 10) / 10)
      for (const now of [45.46, 45.5, 7, 99]) {
        const { mean, pick } = last(divide(plainSpec(rounded, { now }), style, width, period, NOW).slots)!
        assert.deepEqual([mean, pick], [now, now], name)
      }
    }
  })

  test('a line is as it was: it gets to the newest reading by itself', () => {
    for (const period of PERIODS) for (const width of WIDTHS) {
      const spec = plainSpec(series, { now: 7 })
      const divided = divide(spec, 'lines', width, period, NOW)
      assert.deepEqual(divided, { frame: divided.frame, slots: slotsOf(series, divided.frame) })
      const both = divideAll([spec, spec, spec], 'lines', width, period, NOW)
      assert.ok(both.every((one) => one.frame.newest === undefined))
    }
  })

  test('what is only estimated and the sample of the settings are as they were', () => {
    const { divided } = divideEstimate({ level: 60, to: 0, at: NOW + 40 * MIN, charging: false }, 100, 'bars', 150, 30 * MIN, NOW)
    assert.deepEqual([divided.frame.newest, last(divided.slots)!.mean], [undefined, 60 * (1 - 29 / 40)], 'its last bar is of the 29 minutes')
    for (const style of DRAWN) {
      const demo = divideDemo(style, 60)
      assert.deepEqual([demo.frame.newest, last(demo.slots)!.mean], [undefined, 94], style)
    }
  })
})

describe('the last bar, with no reading of now', () => {
  /** Of a width whose stretches end at every even hour. */
  const HELD = [{ style: 'bars', width: 200 }, { style: 'pixels', width: 120 }] as const

  test('of a host that is not read any more is the average of its time again, and says its time', () => {
    for (const { style, width } of HELD) for (const [late, isNow] of [[GAP_MS, true], [GAP_MS + 1, false]] as const) {
      const series = readings(restless, NOW)
      const spec = plainSpec(series, { now: restless(0) })
      const divided = divide(spec, style, width, 360 * MIN, NOW + late)
      const { value, when } = readLast(divided, style)
      assert.equal(divided.frame.newest, isNow ? NOW : undefined, `${style}, ${late}`)
      if (isNow) assert.deepEqual([value, when], [restless(0), clock(NOW, true)])
      else {
        assert.deepEqual(divided.slots, slotsOf(series, divided.frame), style)
        assert.notEqual(value, restless(0))
        assert.notEqual(when, clock(NOW, true))
      }
    }
  })

  test('a reading that is missing is passed over until the one before it is too old', () => {
    for (const { style, width } of HELD) {
      const missing = (count: number): Divided => divide(plainSpec(readings((i) => (i < count ? null : restless(i))), { now: null }), style, width, 360 * MIN, NOW)
      assert.deepEqual([readLast(missing(3), style).value, readLast(missing(3), style).when], [restless(3), clock(NOW - 15 * SEC, true)])
      assert.equal(missing(30).frame.newest, NOW - GAP_MS)
      assert.equal(missing(31).frame.newest, undefined)
    }
  })

  test('a figure that the history leaves out, as a memory that cannot be trusted, is not drawn at the time of another reading', () => {
    for (const { style, width } of HELD) for (const period of PERIODS) {
      const divided = divide(plainSpec(readings((i) => (i < 6 ? null : 45)), { now: 97 }), style, width, period, NOW)
      assert.deepEqual([readLast(divided, style).value, divided.frame.newest], [45, NOW - 30 * SEC], `${style}, ${period / MIN}`)
    }
  })

  test('of a stretch that has just begun is still what was read last, and not what stood out before it', () => {
    // The newest reading is of the stretch before, in which there was a peak too.
    const at = HOUR - SEC
    const series = readings((i) => (i === 3 ? 95 : 20 + (i % 2)), at)
    for (const { style, width } of HELD) for (const period of PERIODS) {
      const now = HOUR + SEC
      const { slots, frame } = divide(plainSpec(series), style, width, period, now)
      const { mean, pick, at: taken } = last(slots)!
      assert.deepEqual([mean, pick, taken, frame.newest], [20, 20, at, at], `${style}, ${period / MIN}`)
      assert.equal(readAt({ frame, slots }, style, slots.length - 1).when, clock(at, true))
    }
    // Two that add up too. And with nothing from so recently, there is nothing.
    const both = divideAll([15, 5, 20].map((value) => plainSpec(readings(() => value, at))), 'bars', 200, 360 * MIN, HOUR + SEC)
    assert.deepEqual(both.map(({ slots }) => last(slots)!.mean), [15, 5, 20])
    assert.equal(last(divide(plainSpec(readings(restless, HOUR - GAP_MS)), 'bars', 200, 360 * MIN, HOUR + SEC).slots), null)
  })

  test('of which there is only the average of a minute is not a reading', () => {
    // Its minutes, and nothing since the last one was over.
    const t = Array.from({ length: 360 }, (_, i) => HOUR + 4 * MIN - (359 - i) * MIN - MIN / 2)
    const series: Series = { t, v: t.map((_, i) => 20 + (i % 9)), minutes: 360, high: t.map(() => 60), low: t.map(() => 10) }
    const lost = divide(plainSpec(series, { now: null }), 'bars', 150, 360 * MIN, NOW)
    assert.deepEqual([lost.frame.newest, lost.slots], [undefined, slotsOf(series, lost.frame)])
    // But one at the very end of a minute is in it, and is of that moment.
    const { slots, frame } = divide(plainSpec(series, { now: 33 }), 'bars', 150, 360 * MIN, HOUR + 4 * MIN)
    assert.deepEqual([last(slots)!.mean, frame.newest], [33, HOUR + 4 * MIN])
  })
})

describe('the last bar of two that add up', () => {
  const load = (i: number): number => Math.round(restless(i) * 10) / 10
  const share = (i: number): number => Math.round((load(i) / 3 + 4 * Math.sin(i * 2.9)) * 10) / 10
  /** The programs' part, the system's and the whole. `told`: whether the parts were known at each moment. */
  const parts = (told: (i: number) => boolean, now: { user?: number | null; system?: number | null; all?: number | null } = {}): Spec[] => [
    plainSpec(readings((i) => (told(i) ? load(i) - share(i) : null)), { now: now.user }),
    plainSpec(readings((i) => (told(i) ? share(i) : null)), { now: now.system }),
    plainSpec(readings(load), { now: now.all })
  ]
  const lasts = (specs: readonly Spec[], style: Style, width: number, period: number): Read[] => divideAll(specs, style, width, period, NOW).map((one) => readLast(one, style))

  test('has the three of the same moment, and they add up as they are drawn and as they are written', () => {
    for (const { style, period, width, name } of all) {
      // As the processor's: what is left for the programs is worked out from the other two, rounded.
      const divided = divideAll(parts(() => true, { all: 45.44, system: 10.6, user: 34 }), style, width, period, NOW)
      const reads = divided.map((one) => readLast(one, style))
      const [user, system, whole] = reads.map(({ value }) => value!)
      assert.deepEqual([system, whole], [10.6, 45.44], name)
      assert.ok(Math.abs(user! + system! - whole!) < 1e-9, name)
      assert.deepEqual(addUp(reads).map(({ value }) => percent(value!)), ['34%', '11%', '45%'], name)
      assert.deepEqual(reads.map(({ when, peak, at }) => [when, peak, at]), new Array(3).fill([clock(NOW, true), null, NOW]), name)
      // And from the readings alone.
      assert.deepEqual(lasts(parts(() => true), style, width, period).map(({ value }) => Math.round(value! * 10) / 10), [Math.round((load(0) - share(0)) * 10) / 10, share(0), load(0)], name)
    }
  })

  test('goes by that moment alone: with its parts if they are known then, and whole if they are not', () => {
    for (const { style, period, width, name } of all) {
      const back = lasts(parts((i) => i < 2 || i > 3), style, width, period)
      assert.ok(back.every(({ value }) => value !== null), name)
      const [user, system, whole] = lasts(parts((i) => i > 0), style, width, period)
      assert.deepEqual([user!.value, system!.value, whole!.value], [null, null, load(0)], name)
      assert.deepEqual([user!.when, system!.when], [clock(NOW, true), clock(NOW, true)], `${name}: all three say of when it is`)
    }
  })

  test('has no parts while only the whole has a figure of a reading that the history does not have yet', () => {
    // Read many times a second, and the system's part is not told this time: with that of the one before, the programs' would be under nothing.
    for (const { style, period, width, name } of all) {
      const now = lasts([10, 10, 20].map((value, k) => plainSpec(readings(() => value), { now: [null, null, 3][k]! })), style, width, period)
      assert.deepEqual(now.map(({ value }) => value), [null, null, 3], name)
    }
  })

  test('both parts have the colour of the whole', () => {
    // 60 and 35, over a limit of 85 that neither of them gets to; and the average of the stretch, under it.
    const specs = [[60, 5], [35, 5], [95, 10]].map(([now, before]) => plainSpec(readings((i) => (i ? before! : now!)), { limit: 85 }))
    const divided = divideAll(specs, 'bars', 150, 60 * MIN, NOW)
    for (const k of [0, 1, 2]) assert.ok(inks(specs[k]!, { style: 'bars', heat: false }, divided[k]!, 150).includes('mean over now'), String(k))
  })

  test('one part alone, while there is no whole, is at its own newest reading', () => {
    const [user, system] = [readings(load), readings(() => null)]
    const specs = [user, system, system].map((series) => plainSpec(series))
    for (const style of DRAWN) {
      const divided = divideAll(specs, style, 150, 360 * MIN, NOW)
      assert.deepEqual(divided.map((one) => readLast(one, style).value), [load(0), null, null])
    }
  })

  test('when they are not read any more it is as the others', () => {
    const divided = divideAll(parts(() => true, { all: 50, system: 10, user: 40 }), 'bars', 150, 360 * MIN, NOW + GAP_MS + 1)
    const before = last(slotsOf(readings(load), divided[2]!.frame))!.mean
    assert.deepEqual([divided[2]!.frame.newest, last(divided[2]!.slots)!.mean], [undefined, before])
    assert.ok(Math.abs(last(divided[0]!.slots)!.mean + last(divided[1]!.slots)!.mean - before) < 1e-9)
  })
})

/** The hosts of the samples as the worker sends them: rounded, and with what they did in six hours. */
function sent(scene: keyof typeof SCENES, now: number): { machines: Machine[]; coresOf: (id: string, long: boolean) => Cores | null } {
  const six = new SixHours()
  const cores = coreHistory()
  const views: MachineView[] = SCENES[scene](now)
  const kept = new Map(views.filter(({ online, history }) => online && history.t.length).map((machine) => [machine.id, six.of(machine)]))
  const machines = views.map((machine): Machine => {
    const { ring } = kept.get(machine.id) ?? {}
    return ring ? { ...machine, history: toColumns(ring.all()), past: { kept: ring.minutes(now), awaited: false } } : machine
  })
  cores.record(machines)
  for (const [id, one] of kept) cores.recall(id, one.cores?.pack() ?? null)
  const coresOf = (id: string, long: boolean): Cores | null => {
    const packed = long && kept.get(id)?.cores?.packMinutes(now)
    return cores.of(id, packed ? { kept: CORE_MINUTES.add(null, packed, Number.POSITIVE_INFINITY), awaited: false } : undefined)
  }
  return { machines, coresOf }
}
/** The hosts as they are while so much time is looked at: what there was before the half hour is only for more. */
const lookedAt = (machines: readonly Machine[], period: number): Machine[] => (period > 30 * MIN ? [...machines] : machines.map(({ past: _, ...machine }) => machine))
const fleetOf = (machines: readonly Machine[], period: number, now: number): Fleet => ({ machines, now, period, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false })
const drawnIn = (blocks: readonly PanelBlock[]): (Chart | Pair)[] =>
  blocks.flatMap((block): (Chart | Pair)[] => {
    if (block.kind === 'graph') return [block.chart]
    if (block.kind === 'pair') return [block.pair]
    if (block.kind === 'load') return [block.pair ?? block.chart]
    return block.kind === 'beside' || block.kind === 'rows' ? block.charts : []
  })

describe('the last bar of every graph there is', () => {
  // At some moment of a minute, and at the very end of one.
  for (const now of [NOW, HOUR]) test(`says the same as the figure it goes with, ${now === HOUR ? 'at the end of a minute' : 'in any period'}`, () => {
    const seen = new Set<string>()
    for (const scene of ['three', 'macs', 'linux', 'laptops', 'batteries', 'odd', 'restarted'] as const) {
      const { machines } = sent(scene, now)
      for (const period of PERIODS) {
        const fleet = fleetOf(lookedAt(machines, period), period, now)
        for (const machine of fleet.machines) {
          const { graphs } = cardOf(machine, fleet)
          const host = hostOf(machine, fleet, null, processesOf(machine, null, 'machine'))
          const all = drawnIn([...cardsOf(host).flatMap(({ blocks }) => blocks), ...partsOf(host).flatMap(({ part }) => panelOf(part, host).blocks)])
          for (const style of DRAWN) {
            const where = `${scene}, ${machine.name}, ${style} of ${period / MIN} min`
            for (const graph of graphs) {
              const reads = divideAll(specsOf(graph), style, 100, period, now).map((one) => readLast(one, style))
              assert.deepEqual([shown(graph, reads).figure, shown(graph, reads).red], [shown(graph, null).figure, shown(graph, null).red], `${where}: ${graph.part}`)
              assert.ok(reads.every(({ when }) => when === clock(now, true)))
            }
            for (const drawn of all) {
              const charts = chartsOf(drawn)
              const raw = divideAll(charts, style, 300, period, now).map((one) => readLast(one, style))
              const reads = 'halves' in drawn && drawn.round ? addUp(raw) : raw
              charts.forEach((chart, i) => {
                if (chart.now === null) return
                assert.equal(valueOf(chart, reads[i]!), valueOf(chart), `${where}: ${chart.id}`)
                assert.equal(reads[i]!.when, clock(now, true), `${where}: ${chart.id}`)
                if (chart.figure && chart.limit !== null) assert.equal(readOff(chart, reads[i]!).figure.red, chart.figure.red, `${where}: ${chart.id}`)
                seen.add(chart.id)
              })
            }
          }
        }
      }
    }
    assert.deepEqual([...seen].sort(), ['bat', 'cput', 'cpuw', 'down', 'dr', 'dw', 'flow', 'gpu', 'gput', 'gpuw', 'mem', 'power', 'pressure', 'sys', 'tot', 'up', 'user', 'vram'])
  })
})

describe('the peaks over the bars of every graph there is', () => {
  test('are never over the top of it, nor under its bar, and change nothing else', () => {
    const seen = new Map<string, number>()
    for (const scene of ['three', 'macs', 'linux', 'laptops', 'batteries', 'limit', 'odd', 'restarted'] as const) for (const period of PERIODS) {
      const { machines } = sent(scene, NOW)
      const fleet = fleetOf(lookedAt(machines, period), period, NOW)
      for (const machine of fleet.machines) {
        const host = hostOf(machine, fleet, null, processesOf(machine, null, 'machine'))
        for (const drawn of drawnIn(partsOf(host).flatMap(({ part }) => panelOf(part, host).blocks))) for (const width of WIDTHS) {
          const charts = chartsOf(drawn)
          const divided = divideAll(charts, 'bars', width, period, NOW)
          withPeaks(charts, divided).forEach(({ frame, slots }, i) => {
            const chart = charts[i]!
            const highs = slots.flatMap((slot) => (slot?.high === undefined ? [] : [{ high: slot.high, mean: slot.mean }]))
            // The top is a round number, which can be a thousandth short of the highest: that is not seen.
            for (const { high, mean } of highs) assert.ok(high > mean && high * 0.999 <= chart.top, `${scene}, ${machine.name}, ${chart.id} of ${period / MIN} min: ${mean} to ${high} of ${chart.top}`)
            seen.set(chart.id, (seen.get(chart.id) ?? 0) + highs.length)
            assert.deepEqual({ frame, slots: slots.map((slot) => slot && (({ high: _, ...rest }) => rest)(slot)) }, divided[i])
          })
        }
      }
    }
    const none = [...seen].flatMap(([id, count]) => (count ? [] : [id])).sort()
    // What fills up, a battery and what goes in and out of it; and the parts of what is known as a whole.
    assert.deepEqual(none, ['bat', 'flow', 'mem', 'pressure', 'sys', 'user'])
    assert.deepEqual([...seen.keys()].filter((id) => !none.includes(id)).sort(), ['cput', 'cpuw', 'down', 'dr', 'dw', 'gpu', 'gput', 'gpuw', 'power', 'tot', 'up', 'vram'])
  })
})

describe('the processor in the overview', () => {
  /** What is drawn of it there, and on the page of its host. */
  const both = (machine: Machine, period: number, machines: readonly Machine[] = [machine]): [there: readonly Toned[], onPage: readonly Toned[]] => {
    const fleet = fleetOf(machines, period, NOW)
    const isIt = ({ part }: { part: string }): boolean => part === 'cpu'
    const [chart] = drawnIn(cardsOf(hostOf(machine, fleet, null, processesOf(machine, null, 'machine'))).find(isIt)!.blocks)
    return [specsOf(cardOf(machine, fleet).graphs.find(isIt)!), chartsOf(chart!)]
  }

  test('is drawn as on the page of its host, with its programs and its system or whole, in every period', () => {
    const count = { apart: 0, whole: 0 }
    /** All that says how it is drawn. */
    const drawn = ({ series, now, top, limit, alarm, fills, charging, boundless = false, bothWays = false, tone = 'cpu' }: Toned) => ({ series, now, top, limit, alarm, fills, charging, boundless, bothWays, tone })
    for (const scene of ['three', 'macs', 'linux', 'sparse', 'limit', 'odd', 'restarted'] as const) for (const period of PERIODS) {
      const machines = lookedAt(sent(scene, NOW).machines, period)
      for (const machine of machines) {
        if (!machine.online || machine.cpu.percent === null) continue
        const [there, onPage] = both(machine, period, machines)
        assert.deepEqual(there.map(drawn), onPage.map(drawn), `${scene}, ${machine.name}, ${period / MIN} min`)
        count[there.length === 3 ? 'apart' : 'whole'] += 1
      }
    }
    assert.ok(count.apart > 40 && count.whole > 10, JSON.stringify(count))
  })

  test('has two parts that come to as much as its bar, in every period, and is whole where they are not known', () => {
    for (const machine of sent('three', NOW).machines) for (const { style, period, width, name } of all) {
      const [there] = both(lookedAt([machine], period)[0]!, period)
      const [user, system, whole] = divideAll(there, style, width, period, NOW)
      whole!.slots.forEach((slot, k) => {
        const [one, other, sum] = [user!, system!, whole!].map((part) => readAt(part, style, k).value)
        // While it slept there is nothing of any of them.
        assert.ok(slot ? Math.abs(one! + other! - sum!) < 1e-9 : one === null && other === null, `${name}, ${k}`)
      })
    }
    // Not in the older half of the half hour, nor in this reading. And one that never tells them has nothing but the whole.
    const [machine] = lookedAt(sent('three', NOW).machines, 30 * MIN) as [Machine]
    const { cpu: { system: _, ...cpu }, history: { cs, ...history } } = machine
    const half = { ...history, cs: cs!.map((value, i, { length }) => (i < length / 2 || i === length - 1 ? null : value)) }
    const means = divideAll(both({ ...machine, cpu, history: half }, 30 * MIN)[0], 'bars', 100, 30 * MIN, NOW).map(({ slots }) => slots.map((slot) => slot !== null))
    const isTold = means[2]!.map((_, k) => k > 6 && k < 14)
    assert.deepEqual(means, [isTold, isTold, means[2]!.map(() => true)])
    assert.deepEqual(both({ ...machine, cpu, history }, 30 * MIN)[0].map(({ series }) => series.v), [history.cpu])
  })
})

describe('the newest reading of the cores', () => {
  const { machines, coresOf } = sent('three', NOW)
  const machine = machines[2]!
  const loads = machine.cpu.perCore!

  test('is the last column of their map, and the others are as they were', () => {
    for (const period of PERIODS) {
      const cores = coresOf(machine.id, period > 30 * MIN)!
      const divided = divideCores(cores, loads, 60, period, NOW)
      const before = cores.columns(frameOf(period, 60, NOW))
      assert.deepEqual([last(divided.columns), divided.frame.newest], [loads, NOW], String(period / MIN))
      assert.deepEqual(divided.columns.slice(0, -1), before.slice(0, -1))
      assert.notDeepEqual(last(before), loads)
      assert.deepEqual([spanOf(divided.frame, 59), spanOf(divided.frame, 58) === spanOf(divided.frame, 59)], [clock(NOW, true), false])
    }
  })

  test('and the last bar of the graph of each one, which its figure says, at the moment it was taken', () => {
    for (const { style, period, width, name } of all) {
      const cores = coresOf(machine.id, period > 30 * MIN)!
      cores.each().forEach((series, core) => {
        const read = readLast(divide(plainSpec(series, { now: loads[core]! }), style, width, period, NOW), style)
        assert.deepEqual([read.value, read.when, read.peak], [loads[core], clock(NOW, true), null], name)
      })
    }
  })

  test('is there as soon as a column begins, and not for a host that is not read any more', () => {
    const cores = coresOf(machine.id, true)!
    const period = 360 * MIN
    const late = divideCores({ ...cores, last: NOW - GAP_MS - 1 }, loads, 60, period, NOW)
    assert.deepEqual([late.frame.newest, last(late.columns)], [undefined, last(cores.columns(late.frame))])
    assert.match(spanOf(late.frame, 59), /^\d\d:\d\d-\d\d:\d\d$/)
    const { frame } = divideCores(cores, loads, 60, period, NOW)
    const begun = divideCores({ ...cores, last: frame.end }, loads, 60, period, frame.end + SEC)
    assert.deepEqual([last(begun.columns), begun.frame.newest], [loads, frame.end])
    assert.deepEqual(divideCores(null, loads, 60, period, NOW).columns, [])
  })
})
