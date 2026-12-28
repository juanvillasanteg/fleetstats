// A stretch of a graph that somebody has chosen in the panel (dashboard/src/model/stretch.ts): which hours it has, for how
// much of it there are readings, and that its figures are those of what was read in it: with what the panel says of all
// the time and of each bar, they add up. Every value is invented.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { host as sample, KINDS, SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'
import { edgesOf, slotsFor } from '../dashboard/src/charts/plan.ts'
import { frameOf, placesOf, slotsOf, spanOfPlaces, type Series, type Span } from '../dashboard/src/charts/slots.ts'
import { MINUTES, STYLES } from '../dashboard/src/data/prefs.ts'
import type { Fleet, Machine } from '../dashboard/src/model/fleet.ts'
import { divide } from '../dashboard/src/model/graph.ts'
import { changeIn, readIn } from '../dashboard/src/model/history.ts'
import { hostOf, panelOf, partsOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import { brieflyOf, chosenOf, heardOf, meansOf, toldOver, type Chosen } from '../dashboard/src/model/stretch.ts'
import { chart, chartsOf, pairOf, sumsOf, type Chart, type Pair } from '../dashboard/src/model/view.ts'
import { clock, covered, exactly, memoryChange, partOf, wattHours } from '../dashboard/src/text/figures.ts'
import { HistoryRing, MINUTE_MS as MIN, toColumns } from '../src/history.ts'
import type { HistoryPoint } from '../src/model.ts'

const SEC = 1_000
const HOUR = 60 * MIN
/** A round moment, on which the bars of every period end. */
const NOW = Date.UTC(2027, 0, 15, 12)
const plain = (text: string): string => text.replaceAll('\u00a0', ' ')
const fleetOf = (over: Partial<Fleet> = {}): Fleet => ({ machines: [], now: NOW, period: 30 * MIN, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false, ...over })
/** From so many minutes ago to so many. */
const ago = (from: number, to: number): Span => ({ from: NOW - from * MIN, to: NOW - to * MIN })

type Options = Parameters<typeof chart>[3]
/** Readings every `every` ms up to now, each with what there is so many minutes ago; none where that is undefined. */
function readings(value: (minutesAgo: number) => number | null | undefined, every = 5 * SEC, minutes = 30): Series {
  const all: [t: number, v: number | null][] = []
  for (let t = NOW; t > NOW - minutes * MIN; t -= every) {
    const v = value((NOW - t) / MIN)
    if (v !== undefined) all.unshift([t, v])
  }
  return { t: all.map(([t]) => t), v: all.map(([, v]) => v) }
}
const chartOf = (series: Series, options: Partial<Options> = {}, over: Partial<Fleet> = {}): Chart => chart('x', series, fleetOf(over), { title: 'x', now: null, ...options })
const chosenIn = (drawn: Chart | Pair, stretch: Span): Chosen => {
  const chosen = chosenOf(drawn, stretch)
  assert.ok(chosen, 'some of it is in sight')
  return chosen
}
const only = (drawn: Chart, stretch: Span) => chosenIn(drawn, stretch).been[0]!
/** Its figures by their names, without the hour of each. */
const figuresOf = (drawn: Chart, stretch: Span): string[] => only(drawn, stretch).extremes.map(({ name, value, more }) => plain(`${name.replace(/, \d\d:\d\d$/, '')} ${value}${more ? ` ${more}` : ''}`))
/** What a rate comes to, as it is: a text would hide that two halves do not add up to a whole. */
const SUM = { sum: String }
const sumIn = (drawn: Chart, stretch: Span): number => Number(only(drawn, stretch).total)
const near = (one: number, other: number, by = 1e-6): void => assert.ok(Math.abs(one - other) <= by * Math.max(1, Math.abs(other)), `${one} and ${other}`)

/** A host that has done this for so long, with its minutes and its last half hour, as the worker tells of it. */
function past(hours: number, pointAt: (minutesAgo: number) => Partial<HistoryPoint> | null, every = 5 * SEC, now = NOW): Machine {
  const ring = new HistoryRing()
  for (let t = now - hours * HOUR; t <= now; t += every) {
    const point = pointAt((now - t) / MIN)
    if (point) ring.add({ t, cpu: null, mem: null, ...point }, t)
  }
  const history = toColumns(ring.all().filter(({ t }) => t > now - 30 * MIN))
  return { ...sample(KINDS.windows, now), history, past: { kept: ring.minutes(now), awaited: false } }
}
const graphsOf = (machine: Machine, over: Partial<Fleet> = {}): (Chart | Pair)[] => {
  const host = hostOf(machine, fleetOf({ machines: [machine], ...over }), null, processesOf(machine, null, 'machine'))
  return partsOf(host).flatMap(({ part }) =>
    (panelOf(part, host)?.blocks ?? []).flatMap((block): (Chart | Pair)[] => (block.kind === 'graph' ? [block.chart, ...(block.also ? [block.also] : [])] : block.kind === 'pair' ? [block.pair] : block.kind === 'load' ? [block.pair ?? block.chart] : []))
  )
}

describe('which bars, columns or part of a line it has', () => {
  test('those with their middle in it, or the one it is in when it is shorter than that', () => {
    const frame = frameOf(30 * MIN, 30, NOW)
    const places = (from: number, to: number) => placesOf(ago(from, to), frame)
    assert.deepEqual([places(30, 0), places(20, 10), places(20.4, 10.4), places(20.6, 10.6)], [[0, 29], [10, 19], [10, 19], [9, 18]])
    assert.deepEqual([places(5.4, 5.2), places(5.9, 5.8), places(0.2, 0)], [[24, 24], [24, 24], [29, 29]])
    // Going out by the left there is some of it for as long as some is there, and then none.
    assert.deepEqual([places(45, 28), places(45, 29.9), places(45, 30), places(50, 40)], [[0, 1], [0, 0], null, null])
  })

  test('the last one goes only up to now, and is in it while most of that is', () => {
    const now = NOW + 20 * SEC
    const frame = frameOf(30 * MIN, 30, now)
    const upTo = { from: NOW - 5 * MIN, to: now }
    assert.equal(frame.end, NOW + MIN)
    assert.deepEqual([0, 10, 19, 21, 39].map((later) => placesOf(upTo, frame, now + later * SEC)![1]), [29, 29, 29, 28, 28])
  })

  test('from one to another it is as many hours, up to the ends of what is looked at', () => {
    const now = NOW + 20 * SEC
    const over = { from: now - 30 * MIN, to: now }
    for (const n of [15, 30, 87, 120]) {
      const frame = frameOf(30 * MIN, n, now)
      assert.deepEqual([spanOfPlaces(frame, 0, n - 1, over), spanOfPlaces(frame, 3, 5, over)], [over, { from: frame.start + 3 * frame.step, to: frame.start + 6 * frame.step }])
      // And back to the same ones.
      for (let first = 0; first < n; first += 1) for (const last of [first, Math.min(n - 1, first + 4), n - 1]) assert.deepEqual(placesOf(spanOfPlaces(frame, first, last, over), frame, now), [first, last], `${first} to ${last} of ${n}`)
    }
  })

  test('nothing is cut of a bar or of a column of pixels, and a line is at its hours', () => {
    const [width, period] = [333, 30 * MIN]
    for (const style of STYLES) {
      const frame = frameOf(period, slotsFor(style, width), NOW)
      const stretch = ago(20, 10)
      const [left, right] = edgesOf(stretch, style, frame, width)!
      near(left, width / 3, 0.02)
      near(right, (width * 2) / 3, 0.02)
      assert.deepEqual(edgesOf({ from: NOW - period, to: NOW }, style, frame, width), [0, width], style)
      assert.equal(edgesOf(ago(50, 40), style, frame, width), null)
      if (style === 'pixels') assert.equal((width - left) % 4, 0, 'between two columns')
      if (style === 'lines') assert.deepEqual([left, right], [111, 222])
    }
  })
})

describe('its hours', () => {
  const chart = chartOf(readings(() => 30))
  const said = (from: number, to: number, drawn = chart): string => {
    const { hours, time } = chosenIn(drawn, ago(from, to))
    return plain(`${hours} ${time.text}`)
  }
  const at = (minutesAgo: number, seconds = false): string => clock(NOW - minutesAgo * MIN, seconds)

  test('are said to the minute, with how long it is', () => {
    assert.deepEqual([said(20, 8), said(30, 0), said(3, 2)], [`${at(20)}-${at(8)} 12 min`, `${at(30)}-${at(0)} 30 min`, `${at(3)}-${at(2)} 1 min`])
    const long = chartOf(readings(() => 30, MIN, 360), {}, { period: 6 * HOUR })
    assert.deepEqual([said(300, 180, long), said(300, 166, long)].map((text) => text.replace(/^\S+ /, '')), ['2 hours', '2h 14m'])
  })

  test('and to the second when it is short and does not go from one minute to another', () => {
    assert.deepEqual([said(4.5, 4), said(4.75, 2)], [`${at(4.5, true)}-${at(4, true)} 30 s`, `${at(4.75, true)}-${at(2, true)} 2m 45s`])
    // Of a longer one the minutes are enough, and it is as long as from the one to the other.
    assert.equal(said(12.5, 2.25), `${at(13)}-${at(3)} 10 min`)
    assert.equal(said(20.1, 9.9), `${at(21)}-${at(10)} 11 min`)
    assert.deepEqual([exactly(59_700), exactly(170_000), exactly(3 * MIN), exactly(HOUR)].map(plain), ['1 min', '2m 50s', '3 min', '1 hour'])
  })

  test('do not go with the clock: a stretch in which that changes is as long as it lasted', () => {
    // In half of the world one of these has an hour that comes twice or never.
    for (const change of [Date.UTC(2027, 2, 28, 1), Date.UTC(2027, 9, 31, 1), Date.UTC(2027, 2, 14, 10), Date.UTC(2027, 10, 7, 9), Date.UTC(2027, 3, 3, 14), Date.UTC(2027, 8, 25, 14)]) {
      const now = change + 30 * MIN
      const { t, v } = readings(() => 30, MIN, 360)
      const drawn = chartOf({ t: t.map((at) => at - NOW + now), v }, SUM, { now, period: 6 * HOUR })
      const stretch = { from: change - 20 * MIN, to: change + 20 * MIN }
      const { hours, time, been } = chosenIn(drawn, stretch)
      assert.deepEqual([hours, plain(time.text), been[0]!.total], [`${clock(stretch.from)}-${clock(stretch.to)}`, '40 min', String(40 * 60 * 30)])
    }
  })

  test('are never the same twice nor no time at all, while the last of it goes out by the left', () => {
    const stretch = ago(30, 20)
    for (let later = 0; later < 600; later += 1) {
      const { hours, time, span } = chosenIn(chartOf(readings(() => 30), {}, { now: NOW + later * SEC }), stretch)
      const [from, to] = hours.split('-')
      assert.ok(from !== to && !/^0/.test(time.text), `${hours} ${time.text}, ${later} s later`)
      // Nor is it said to be much longer than what is left of it.
      const said = [...time.text.matchAll(/(\d+)\s?(m|s)/g)].reduce((all, [, count, unit]) => all + Number(count) * (unit === 'm' ? MIN : SEC), 0)
      assert.ok(Math.abs(said - (span.to - span.from)) < Math.min(MIN, (span.to - span.from) / 2 + SEC), `${time.text} of ${(span.to - span.from) / SEC} s`)
    }
  })

  test('are still the same as time goes by; what has gone out by the left is not counted, and once it all has there is none', () => {
    const stretch = ago(30, 20)
    const series = readings((minutes) => (minutes > 25 ? 90 : 10), 5 * SEC)
    const later = (minutes: number) => chosenOf(chartOf(series, {}, { now: NOW + minutes * MIN }), stretch)
    assert.deepEqual([0, 4, 8].map((minutes) => plain(`${later(minutes)!.hours} ${later(minutes)!.time.text}`)), [`${at(30)}-${at(20)} 10 min`, `${at(26)}-${at(20)} 6 min`, `${at(22)}-${at(20)} 2 min`])
    assert.deepEqual([later(4)!.been[0]!.range!.high, later(8)!.been[0]!.range!.high], ['90%', '10%'])
    assert.deepEqual([later(10), later(60)], [null, null])
    assert.equal(chosenOf(chart, null), null)
  })
})

describe('its figures', () => {
  /** Uneven in what it is at and in how often it is read. */
  const uneven = (minutes = 30): Series => {
    const t: number[] = []
    for (let at = NOW - minutes * MIN + 3 * SEC, i = 0; at <= NOW; i += 1, at += [2, 5, 11, 60, 3][i % 5]! * SEC) t.push(at)
    return { t, v: t.map((_, i) => 20 + ((i * 37) % 61)) }
  }

  test('of all of it are those that there are with none chosen, of every graph of every host and in every period', () => {
    let compared = 0
    for (const scene of ['three', 'laptops', 'batteries', 'macs', 'gpus', 'limit'] as const) for (const machine of SCENES[scene](NOW)) for (const minutes of [5, 15, 30]) {
      for (const drawn of graphsOf(machine, { period: minutes * MIN })) {
        const { been, counted } = chosenIn(drawn, chartsOf(drawn)[0]!.over)
        for (const [i, all] of chartsOf(drawn).entries()) {
          // Of what was not read for a while, as a GPU that slept, there is less told with none chosen.
          if (!all.told || all.series.v.some((value) => value === null)) continue
          const { range, total, told, extremes } = been[i]!
          assert.deepEqual({ range, total, told }, { range: all.range, total: all.total, told: all.told }, `${scene} ${machine.name} ${all.id}, ${minutes} min`)
          assert.deepEqual(extremes.filter(({ name }) => all.extremes.some((one) => one.name === name)).map(({ name, value }) => ({ name, value })), all.extremes)
          assert.equal(plain(counted), `${minutes} min`)
          compared += 1
        }
      }
    }
    assert.ok(compared > 200, String(compared))
  })

  test('and so with an hour or six, where each minute is one reading', () => {
    const machine = past(6.2, (minutes) => ({ cpu: 20 + (minutes * 7) % 50, mem: 40, rx: 1e6 + ((minutes * 1e5) % 7e5), tx: 2e3, cpuW: 30, gpuW: 80 + (minutes % 9), ...(minutes % 60 < 1 && { cpu: 99 }) }))
    for (const minutes of [60, 360]) for (const later of [0, 5, 25, 55]) for (const drawn of graphsOf(machine, { period: minutes * MIN, now: NOW + later * SEC })) {
      const { been } = chosenIn(drawn, chartsOf(drawn)[0]!.over)
      chartsOf(drawn).forEach(({ range, total }, i) => assert.deepEqual([been[i]!.range, been[i]!.total], [range, total], `${minutes} min, ${later} s later`))
    }
  })

  test('of two that touch come to those of both, wherever they do', () => {
    for (const series of [uneven(), readings(() => 1e6), readings(() => 7, 47 * SEC)]) {
      const drawn = chartOf(series, SUM)
      const whole = sumIn(drawn, drawn.over)
      near(whole, Number(drawn.total))
      for (const cut of [25, 20, 15.02, 11.7, 8, 5]) {
        near(sumIn(drawn, ago(30, cut)) + sumIn(drawn, ago(cut, 0)), whole)
        near(sumIn(drawn, ago(28, cut)) + sumIn(drawn, ago(cut, 3)), sumIn(drawn, ago(28, 3)))
      }
    }
  })

  test('and so where they touch inside a minute, or where the minutes end and the readings begin', () => {
    // The minute that is not over has only its readings.
    const now = NOW + 40 * SEC
    const machine = past(2, (minutes) => ({ rx: 1e6 + ((minutes * 3e5) % 9e5) }), 5 * SEC, now)
    const [traffic] = graphsOf(machine, { period: HOUR, now }).filter((drawn) => drawn.id === 'network') as [Pair]
    const drawn = chartOf(traffic.halves[0].series, SUM, { period: HOUR, now })
    assert.ok(drawn.series.minutes! > 50 && drawn.series.t.length > drawn.series.minutes!)
    const whole = sumIn(drawn, drawn.over)
    near(whole, Number(drawn.total), 1e-3)
    for (const cut of [50, 40.5, 33.3, 12.75, 1.5, 1, 0.5, 0, -0.3]) near(sumIn(drawn, ago(60, cut)) + sumIn(drawn, { from: NOW - cut * MIN, to: now }), whole)
  })

  test('of one bar are those of the bar', () => {
    const series = uneven()
    for (const [n, period] of [[30, 30 * MIN], [15, 30 * MIN], [30, 15 * MIN]] as const) {
      const frame = frameOf(period, n, NOW)
      const drawn = chartOf(series, { show: String }, { period })
      slotsOf(series, frame).forEach((slot, k) => {
        const { mean, range } = only(drawn, spanOfPlaces(frame, k, k, drawn.over))
        // One that is drawn between two others, with no reading of its own, has nothing to tell.
        if (slot!.peak === undefined) return assert.equal(range, null)
        assert.equal(Number(range!.high), slot!.peak)
        if (k && mean !== null) near(mean, slot!.mean)
      })
    }
  })

  test('are of what was read and of the time between, and not of how high the bars are', () => {
    // 100 W for the first ten seconds of each minute, read then, and nothing in the fifty that follow, read once.
    const t: number[] = []
    const v: number[] = []
    for (let start = NOW - 30 * MIN; start < NOW; start += MIN) for (const [after, watts] of [[5, 100], [10, 100], [60, 0]] as const) {
      t.push(start + after * SEC)
      v.push(watts)
    }
    const joules = chartOf({ t, v }, SUM)
    near(sumIn(joules, ago(20, 10)), 10 * 10 * 100)
    assert.equal(Math.round(only(joules, ago(20, 10)).mean!), 17)
    const energy = chartOf({ t, v }, { boundless: true, least: 10, show: (value) => `${Math.round(value)} W`, sum: (all) => wattHours(all / 3_600) })
    assert.deepEqual(figuresOf(energy, ago(20, 10)), ['Highest 100 W', 'Lowest 0 W', 'Average 17 W', 'In 10 min 2.8 Wh'])
  })

  test('never have a highest under their average, nor a lowest over it, whatever minutes it cuts', () => {
    const machine = past(3, (minutes) => ({ cpu: 5 + (minutes * 13) % 90 }))
    const drawn = chartOf(graphsOf(machine, { period: HOUR }).flatMap(chartsOf).find(({ id }) => id === 'tot')!.series, { show: String }, { period: HOUR })
    for (let from = 59.9; from > 3; from -= 1.7) for (const long of [0.2, 0.5, 0.9, 2.3]) {
      const { range, mean } = only(drawn, ago(from, from - long))
      assert.ok(range && mean !== null && Number(range.high) >= mean - 1e-9 && Number(range.low) <= mean + 1e-9, `${from}, ${long}: ${JSON.stringify(range)} ${mean}`)
    }
  })

  test('nor how high a minute got that is only partly in it: that may have been in the rest', () => {
    const machine = past(2, (minutes) => ({ cpu: minutes > 40.2 && minutes < 40.4 ? 99 : 30 }))
    const drawn = chartOf(graphsOf(machine, { period: HOUR }).flatMap(chartsOf).find(({ id }) => id === 'tot')!.series, {}, { period: HOUR })
    assert.deepEqual([only(drawn, ago(45, 40)).range!.high, only(drawn, ago(45, 40.5)).range!.high, only(drawn, ago(40.5, 35)).range!.high], ['99%', '42%', '42%'])
  })

  test('leave out what is only estimated beside what was measured, as those of all the time do', () => {
    const series = readings((minutes) => (minutes > 20 ? 90 : 30))
    const estimated: Series = { ...series, estimated: series.t.map((t) => (t < NOW - 20 * MIN ? 1 : null)) }
    assert.deepEqual(figuresOf(chartOf(estimated), ago(25, 10)), ['Highest 30%', 'Lowest 30%', 'Average 30%'])
    assert.equal(plain(chosenIn(chartOf(estimated), ago(25, 10)).time.text), '10 of 15 min')
    assert.deepEqual(figuresOf(chartOf(estimated), ago(29, 22)), ['High –', 'Low –', 'Average –'])
    // Nobody measured it at all: they are what there is.
    assert.deepEqual(figuresOf(chartOf({ ...series, estimated: series.t.map(() => 1) }), ago(29, 22)), ['Highest 90%', 'Lowest 90%', 'Average 90%'])
  })
})

describe('what was not read', () => {
  /** Nothing from 20 to 12 minutes ago. */
  const broken = readings((minutes) => (minutes < 20 && minutes > 12 ? undefined : 60))
  const drawn = chartOf(broken, SUM)
  const told = (from: number, to: number) => {
    const { time, counted, been } = chosenIn(drawn, ago(from, to))
    return [plain(time.text), plain(counted), been[0]!.range?.mean ?? null, been[0]!.total === null ? null : Math.round(Number(been[0]!.total) / 60 / 60)]
  }

  test('is said, and what it comes to is only of the rest', () => {
    assert.deepEqual(told(30, 0), ['22 of 30 min', '22 min', '60%', 22])
    assert.deepEqual(told(26, 10), ['8 of 16 min', '8 min', '60%', 8])
    assert.match(chosenIn(drawn, ago(26, 10)).time.why, /not read/)
    // Where there is no gap it says nothing of that.
    assert.deepEqual([told(30, 20), told(12, 0), chosenIn(drawn, ago(10, 0)).time.why], [['10 min', '10 min', '60%', 10], ['12 min', '12 min', '60%', 12], ''])
  })

  test('leaves no average nor total when it is most of it, and nothing at all when it is all of it', () => {
    assert.deepEqual(told(21, 11), ['2 of 10 min', '2 min', null, null])
    assert.deepEqual(told(19, 13), ['no reading', '6 min', null, null])
    assert.deepEqual([figuresOf(drawn, ago(21, 11)), figuresOf(drawn, ago(19, 13))], [['Highest 60%', 'Lowest 60%', 'Average –', 'In 2 min –'], ['High –', 'Low –', 'Average –', 'In 6 min –']])
  })

  test('is also what a host had not lived yet, or has not said since it left', () => {
    const young = chartOf(readings((minutes) => (minutes > 10 ? undefined : 60)))
    assert.deepEqual([[16, 4], [30, 0], [10, 0]].map(([from, to]) => plain(chosenIn(young, ago(from!, to!)).time.text)), ['6 of 12 min', '10 of 30 min', '10 min'])
    const gone = chartOf(readings((minutes) => (minutes < 10 ? undefined : 60)))
    assert.deepEqual([[16, 4], [30, 0], [30, 10]].map(([from, to]) => plain(chosenIn(gone, ago(from!, to!)).time.text)), ['6 of 12 min', '20 of 30 min', '20 min'])
  })

  /** All of the graph of the processor of one that has been read since so many minutes ago, looked at for `minutes`. */
  const readSince = (since: number, minutes: number, every: number, now = NOW): Chart => {
    const machine = past(since / 60, () => ({ cpu: 60 }), every, now)
    return graphsOf(minutes > 30 ? machine : { ...machine, past: undefined }, { period: minutes * MIN, now }).flatMap(chartsOf).find(({ id }) => id === 'tot')!
  }

  test('nor is what was before a host came, however little that is, in any period and at any pace', () => {
    /** How much a stretch says that was read of it, in minutes: "50 s of 3 min", "1 of 3 min". */
    const readOf = (text: string): number => {
      const [, count, unit = 'min'] = /^(\d+)(?: (s|min|hours?))? of /.exec(text) ?? assert.fail(text)
      return Number(count) / { s: 60, min: 1, hour: 1 / 60, hours: 1 / 60 }[unit]!
    }
    for (const minutes of MINUTES) for (const every of [2, 30, 60]) for (const late of [0.6, 1.1, 1.8, 2.4]) {
      // Of the half hour and of the six hours nothing is kept from before: there it is not known for as long as a reading.
      if (late < 1 && (minutes === 360 || (minutes === 30 && every === 60))) continue
      const drawn = readSince(minutes - late, minutes, every * SEC)
      const what = `${minutes} min, read since ${late} later, each ${every} s`
      const { time, counted } = chosenIn(drawn, drawn.over)
      assert.match(time.why, /not read/, what)
      // And so in one that begins there: it never says more than there was, nor much less.
      const said = readOf(plain(chosenIn(drawn, { from: drawn.over.from, to: drawn.over.from + 3 * MIN }).time.text))
      assert.ok(said <= 3 - late + 0.01 && said > 3 - late - 1.6, `${said} of the first three, ${what}`)
      // With none chosen it says the same time, but where that is nearly all: then it says that it is all of it.
      if (drawn.told < minutes * MIN) assert.equal(plain(counted), plain(covered(drawn.told)), what)
    }
  })

  test('while one that was read long before has all of it, in every period and at any second', () => {
    for (const minutes of MINUTES) for (const every of [2, 30, 60]) for (const later of [0, 7, 29, 31, 58]) {
      const drawn = readSince(minutes + 25, minutes, every * SEC, NOW + later * SEC)
      const { time } = chosenIn(drawn, drawn.over)
      assert.deepEqual([time.why, / of /.test(time.text)], ['', false], `${minutes} min, each ${every} s, at ${later} s: ${time.text}`)
    }
  })

  test('is nothing at the ends: neither before the first of the half hour that is kept nor since the last reading', () => {
    for (const every of [2, 10, 60, 140]) {
      const seldom = chartOf(readings(() => 60, every * SEC), {}, { now: NOW + (every - 1) * SEC })
      assert.equal(plain(chosenIn(seldom, seldom.over).time.text), '30 min', `every ${every} s`)
    }
  })

  test('is not the time between two readings, however short the stretch: it says as much as there is of it, and never more', () => {
    // Once a minute, as with the panel closed; and nothing from 9 to 3 minutes ago.
    const seldom = readings((minutes) => (minutes < 9 && minutes > 3 ? undefined : 60), MIN)
    const kept = [ago(30, 9), ago(3, 0)]
    for (const period of [5 * MIN, 15 * MIN, 30 * MIN]) {
      const drawn = chartOf(seldom, SUM, { period })
      const frame = frameOf(period, 30, NOW)
      const slots = slotsOf(seldom, frame)
      for (let first = 0; first < 30; first += 1) for (let last = first; last < Math.min(30, first + 8); last += 1) {
        const span = spanOfPlaces(frame, first, last, drawn.over)
        const long = span.to - span.from
        // A reading on its own, with a gap before it, is of a moment.
        const read = kept.reduce((all, { from, to }) => all + Math.max(0, Math.min(to, span.to) - Math.max(from, span.from)), 0) || (seldom.t.some((t) => t > span.from && t <= span.to) ? 5 * SEC : 0)
        const chosen = chosenIn(drawn, span)
        const says = (ms: number): string => (long < 5 * MIN ? exactly(ms) : covered(ms))
        assert.equal(plain(chosen.time.text), plain(read === long ? says(long) : read ? partOf(says(read), says(long)) : 'no reading'), `${chosen.hours} of ${period / MIN} min`)
        assert.equal(toldOver(chosen, false) === null, read === long)
        if (first === last) assert.equal(slots[first] === null, read === 0, `${chosen.hours} is drawn, or is not read`)
      }
    }
    // There is none in it to tell the figures of.
    const between = chartOf(seldom, SUM, { period: 15 * MIN })
    assert.deepEqual([plain(chosenIn(between, ago(12, 11.5)).time.text), figuresOf(between, ago(12, 11.5))], ['30 s', ['High –', 'Low –', 'Average –', 'In 30 s –']])
  })

  test('of one reading alone there is no average, no total and no change, and none is made up', () => {
    const one: Series = { t: [NOW - 10 * MIN], v: [42] }
    assert.deepEqual(figuresOf(chartOf(one, SUM), ago(12, 8)), ['Highest 42%', 'Lowest 42%', 'Average –', 'In 5 s –'])
    assert.deepEqual(figuresOf(chartOf(one, { change: String }), ago(12, 8)).at(-1), 'Change –')
    assert.equal(plain(chosenIn(chartOf(one), ago(12, 8)).time.text), '5 s of 4 min')
    // A bar with one reading, among others: how high it got is known, and an average of one is not said.
    assert.deepEqual(figuresOf(chartOf(readings(() => 42, MIN)), ago(5, 4)), ['Highest 42%', 'Lowest 42%', 'Average –'])
  })

  test('a counter that begins again, as with another adapter, takes away what is not known and nothing else', () => {
    // The reading in which it did says nothing of what was moved.
    const again = readings((minutes) => (Math.abs(minutes - 15) < 0.01 ? null : 1_000))
    const drawn = chartOf(again, SUM)
    assert.equal(again.v.filter((value) => value === null).length, 1)
    near(sumIn(drawn, ago(20, 10)), 10 * 60 * 1_000 - 5_000)
    near(sumIn(drawn, ago(20, 15)) + sumIn(drawn, ago(15, 10)), sumIn(drawn, ago(20, 10)))
    assert.equal(plain(chosenIn(drawn, ago(20, 10)).time.text), '10 min', 'and it is no gap')
  })

  test('in a graph where it was not chosen it is told only that a part of it was not read, or none', () => {
    const drawn = chartOf(readings((m) => (m <= 10 || m >= 20 ? 50 : undefined)))
    const over = (from: number, to: number, isHere: boolean): string | null => {
      const told = toldOver(chosenOf(drawn, ago(from, to)), isHere)
      return told && plain(told.time.text)
    }
    assert.deepEqual([[8, 2], [16, 4], [18, 12]].map(([from, to]) => [over(from!, to!, true), over(from!, to!, false)]), [['6 min', null], ['6 of 12 min', '6 of 12 min'], ['no reading', 'no reading']])
    assert.equal(toldOver(null, true), null)
  })

  test('while what was before is on its way nothing is said of it, not even that it was not read', () => {
    const awaited = chartOf({ ...readings(() => 30), awaited: true }, SUM, { period: HOUR })
    const { time, been } = chosenIn(awaited, ago(50, 10))
    assert.deepEqual([plain(time.text), time.why, been[0]!.extremes.map(({ value }) => value)], ['40 min', '', ['–', '–', '–', '–']])
  })

  test('how much was read counts what is as near as the graphs join it', () => {
    const at = (...minutes: number[]): Series => ({ t: minutes.map((one) => NOW - one * MIN), v: minutes.map(() => 1) })
    const over = ago(30, 0)
    assert.equal(readIn(at(20, 18, 15, 14), ago(25, 5), over), 3 * MIN, 'from 20 to 18 and from 15 to 14')
    assert.equal(readIn(at(29, 27, 1), over, over), 4 * MIN, 'since before what is kept, and up to now')
    assert.equal(readIn(at(29, 27, 1), ago(26, 2), over), 0)
    assert.equal(readIn(at(14, 12, 1), ago(15, 0), ago(15, 0)), 3 * MIN, 'but not where what was read before would be here')
  })

  test('both times are said with what they are counted in once', () => {
    assert.deepEqual([partOf('8 min', '12 min'), partOf('40 s', '2 min'), partOf('1h 50m', '2h 50m')], ['8 of 12 min', '40 s of 2 min', '1h 50m of 2h 50m'])
  })
})

describe('what fits each graph', () => {
  const laptop = SCENES.three(NOW).find(({ id }) => id === 'local')!
  /** The graphs of a battery with this level, and these watts. */
  const battery = (level: (minutesAgo: number) => number | undefined, flow?: (minutesAgo: number) => number): Record<string, Chart> => {
    const { t } = laptop.history
    const kept = t.map((at) => (NOW - at) / MIN).map((minutes) => level(minutes) ?? null)
    const history = { ...laptop.history, bat: kept.map((one) => (one === null ? null : Math.round(one))), bw: flow && t.map((at) => flow((NOW - at) / MIN)) } as Machine['history']
    const system = { ...laptop.system!, battery: { ...laptop.system!.battery!, percent: 50, state: 'discharging', source: 'battery', ...(flow && { watts: flow(0) }) } } as Machine['system']
    return Object.fromEntries(graphsOf({ ...laptop, history, system }).flatMap((drawn) => ('halves' in drawn ? [] : [[drawn.id, drawn]])))
  }

  test('of a battery, how much of it went and how fast', () => {
    const { bat } = battery((minutes) => 50 + minutes * 0.5)
    assert.deepEqual(figuresOf(bat!, ago(24, 4)), ['Highest 62%', 'Lowest 52%', 'Average 57%', 'Used 10% 30%/h'])
    assert.deepEqual(figuresOf(battery((minutes) => 90 - minutes)['bat']!, ago(20, 10)).at(-1), 'Charged 10% 60%/h')
    // With little room it is its average that goes; and so with what the watts come to.
    for (const drawn of [bat!, chartOf(readings(() => 30), SUM)]) assert.deepEqual(only(drawn, ago(24, 4)).extremes.map(({ spare = false }) => spare), [false, false, true, false])
  })

  test('but no pace of a few minutes, of a point, of what turned round or of a time with a gap in it', () => {
    const last = (level: (minutesAgo: number) => number | undefined, from: number, to: number): string => figuresOf(battery(level).bat!, ago(from, to)).at(-1)!
    assert.equal(last((minutes) => 50 + minutes * 2, 10, 6), 'Used 8%')
    assert.equal(last((minutes) => 50 + minutes * 0.05, 28, 4), 'Used 1%')
    assert.equal(last((minutes) => (minutes > 15 ? 65 - minutes : 35 + minutes), 20, 5), 'Change −5%', 'it is what is left of both')
    assert.equal(last((minutes) => (minutes > 10 && minutes < 20 ? undefined : 50 + minutes), 25, 5), 'Used 20%', 'though what went while it slept did go')
  })

  test('of the watts of a battery, what went in and what went out, each on its own', () => {
    const { flow } = battery(() => 50, (minutes) => (minutes > 15 ? 30 : -12))
    assert.deepEqual(figuresOf(flow!, ago(25, 5)), ['Most in +30 W', 'Most out −12 W', 'Went in 5.0 Wh', 'Went out 2.0 Wh'])
    assert.deepEqual(figuresOf(flow!, ago(10, 0)), ['Most out −12 W', 'Average −12 W', 'Went out 2.0 Wh'])
    assert.deepEqual(figuresOf(battery(() => 100, () => 0).flow!, ago(10, 0)), ['Average 0 W'])
  })

  test('of the memory, how much more or less there is after it than as it began', () => {
    const { bat: _, mem } = battery(() => 50) as { bat: Chart; mem: Chart }
    const total = laptop.memory!.total
    const { t } = laptop.history
    const growing = (level: (minutesAgo: number) => number): Chart => ({ ...mem, series: { t, v: t.map((at) => level((NOW - at) / MIN)) } })
    const changeOf = (drawn: Chart, from: number, to: number) => only(drawn, ago(from, to)).extremes.at(-1)!
    const up = growing((minutes) => 60 - minutes)
    assert.deepEqual(changeOf(up, 20, 10), { name: 'Change', value: memoryChange(total * 0.1) })
    assert.match(changeOf(up, 20, 10).value, /^\+\d/)
    assert.match(changeOf(growing((minutes) => 30 + minutes), 20, 10).value, /^−\d/)
    // What it was at as it began is what the reading before it says: two that touch grow as much as both together.
    const by = (from: number, to: number): number => changeIn(up.series, ago(from, to))!.by
    for (const cut of [18, 15.03, 12]) near(by(20, cut) + by(cut, 10), by(20, 10))
    // Nobody knows that when there was no reading for long before.
    const woke: Series = { t: [NOW - 20 * MIN, NOW - 5 * MIN, NOW - 4 * MIN], v: [10, 50, 55] }
    assert.deepEqual([changeIn(woke, ago(10, 0))!.by, changeIn(woke, ago(25, 0))!.by, changeIn(woke, ago(15, 8))], [5, 45, null])
    assert.deepEqual([memoryChange(0), memoryChange(-38 * 2 ** 20), memoryChange(2 ** 31), memoryChange(1e5)].map(plain), ['0 MB', '−38 MB', '+2.0 GB', '0 MB'])
  })

  test('of the memory of each GPU too, and the graphs with no figures under them have them in few words', () => {
    const machine = SCENES.gpus(NOW).find(({ id }) => id === 'two')!
    const graphs = graphsOf(machine).flatMap(chartsOf)
    const [use, vram] = [graphs.find(({ id }) => id === 'gpu')!, graphs.find(({ id }) => id === 'vram')!]
    assert.deepEqual(brieflyOf(only(use, ago(20, 10))).map(({ name }) => name), ['High', 'Low', 'Average'])
    // The first is what is always there.
    assert.deepEqual(brieflyOf(only(vram, ago(20, 10))).map(({ name }) => name), ['Change', 'High', 'Low', 'Average'])
    assert.deepEqual(brieflyOf(only(chartOf({ t: [], v: [] }), ago(20, 10))).map(({ value }) => value), ['–', '–', '–'])
  })

  test('of what comes in and what goes out, what each comes to, in the same columns as always', () => {
    const machine = SCENES.three(NOW).find(({ id }) => id === 'linux-amd')!
    const pair = graphsOf(machine).find(({ id }) => id === 'network') as Pair
    const always = sumsOf(pair, null)
    const names = ({ heads }: typeof always): string[] => heads.map(({ text }) => plain(text))
    const chosen = chosenIn(pair, ago(20, 8))
    const sums = sumsOf(pair, null, chosen)
    assert.deepEqual([names(always), names(sums)], [['Now', 'Low', 'Average', 'High', '30 min'], ['Now', 'Low', 'Average', 'High', '12 min']])
    assert.deepEqual(sums.rows.map(({ cells }) => cells[0]), always.rows.map(({ cells }) => cells[0]), 'what it is at now is still of now')
    assert.deepEqual(sums.rows.map(({ cells }) => cells[4]), chosen.been.map(({ total }) => total))
    // Of too short a one no column goes: nothing moves.
    assert.deepEqual(sumsOf(pair, null, chosenIn(pair, { from: NOW - 5 * SEC, to: NOW })).heads.length, 5)
  })

  test('the total of two chips is not said of a stretch in which one of them was not known all the time', () => {
    const { t } = laptop.history
    const watts = (id: string, value: (minutesAgo: number) => number | null): Chart => chartOf({ t, v: t.map((at) => value((NOW - at) / MIN)) }, { ...SUM, title: id })
    const asleep = (minutes: number): boolean => minutes > 5 && minutes < 15
    const pair = pairOf('power', [watts('cpu', () => 30), watts('gpu', (minutes) => (asleep(minutes) ? null : 100))], [{ tone: 'cpu' }, { tone: 'gpu' }], { title: 'Watts', whole: watts('all', (minutes) => (asleep(minutes) ? null : 130)) })!
    const cells = (from: number, to: number): string[][] => sumsOf(pair, null, chosenIn(pair, ago(from, to))).rows.map(({ cells }) => cells.slice(1))
    assert.deepEqual(cells(29, 19).map((row) => row.map((cell) => cell !== '–')), Array(3).fill([true, true, true, true]))
    const [cpu, gpu, all] = cells(25, 4)
    assert.deepEqual([cpu!.includes('–'), gpu!.at(-1), all], [false, '–', ['–', '–', '–', '–']])
    assert.equal(plain(chosenIn(pair, ago(25, 4)).time.text), '21 min', 'the graph is known for as long as one of them is')
  })

  test('of the processor, the average of each part, which come to that of the whole', () => {
    for (const machine of SCENES.three(NOW)) {
      const pair = graphsOf(machine).find(({ id }) => id === 'tot') as Pair
      for (let from = 29; from > 6; from -= 1.5) {
        const [user, system, all] = meansOf(chosenIn(pair, ago(from, from - 5)), pair).map(({ value }) => value!)
        assert.equal(user! + Math.round(system!), Math.round(all!), `${machine.name}, ${from}`)
      }
    }
  })

  test('and none of a part that was not known all the time: they would not come to it', () => {
    const { t } = laptop.history
    const load = (value: (minutesAgo: number) => number | null): Chart => chartOf({ t, v: t.map((at) => value((NOW - at) / MIN)) })
    const untold = (minutes: number): boolean => minutes > 12 && minutes < 16
    const pair = pairOf('tot', [load((minutes) => (untold(minutes) ? null : 20)), load((minutes) => (untold(minutes) ? null : 10))], [{ tone: 'cpu' }, { tone: 'cpu' }], { title: 'Usage', whole: load(() => 30), round: true })!
    const means = (from: number, to: number) => meansOf(chosenIn(pair, ago(from, to)), pair).map(({ value }) => value && Math.round(value))
    assert.deepEqual([means(10, 2), means(20, 10)], [[20, 10, 30], [null, null, 30]])
  })

  test('all of it is said in words', () => {
    const drawn = chartOf(readings(() => 30))
    const chosen = chosenIn(drawn, ago(20, 8))
    assert.equal(plain(heardOf(chosen, chosen.been[0]!.extremes)), `${clock(NOW - 20 * MIN)}-${clock(NOW - 8 * MIN)}, 12 min: Highest, ${clock(NOW - 8 * MIN)}: 30%. Lowest, ${clock(NOW - 8 * MIN)}: 30%. Average: 30%`)
    const { bat } = battery((minutes) => 50 + minutes * 0.5)
    assert.match(plain(heardOf(chosenIn(bat!, ago(24, 4)), only(bat!, ago(24, 4)).extremes)), /Used: 10%, 30%\/h$/)
  })
})

test('with every period there is to choose from, the bars that a stretch has are those that its hours are of', () => {
  for (const minutes of MINUTES) for (const style of STYLES) for (const width of [150, 300]) {
    const now = NOW + 7 * SEC
    const period = minutes * MIN
    const series = readings(() => 30, minutes > 30 ? MIN : 5 * SEC, minutes)
    const drawn = chartOf(series, {}, { period, now })
    const { frame } = divide(drawn, style, width, period, now)
    for (const [first, last] of [[0, 0], [1, 3], [frame.n - 3, frame.n - 1]] as const) {
      const stretch = spanOfPlaces(frame, first, last, drawn.over)
      const { span } = chosenIn(drawn, stretch)
      assert.deepEqual([span, placesOf(span, frame, now)], [stretch, [first, last]], `${minutes} min, ${style}, ${width}`)
    }
  }
})
