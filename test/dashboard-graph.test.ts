// The graphs of the panel (dashboard/src/charts): readings by time into equal stretches, and
// those as shapes in three styles. Every value is invented.
import { assert, describe, test } from 'orca/testing'
import { shapesOf, slotsFor, stopsOf, type Look, type Shape, type Spec } from '../dashboard/src/charts/plan.ts'
import { GAP_MS } from '../src/history.ts'
import { frameOf, placeIn, slotAt, slotsOf, type Series } from '../dashboard/src/charts/slots.ts'
import { demoEdges, divide, divideAll, divideDemo, layersOf, readAt, waysOf } from '../dashboard/src/model/graph.ts'

const SEC = 1_000
const MIN = 60 * SEC
/** A round moment, so that stretches start and end on it. */
const NOW = 1_800_000_000_000

/** One reading every `every` ms up to `end`: `value(i)`, the last one with i = 0. */
function readings(count: number, every: number, value: (i: number) => number | null, end = NOW): Series {
  const t = Array.from({ length: count }, (_, i) => end - (count - 1 - i) * every)
  return { t, v: t.map((_, i) => value(count - 1 - i)) }
}
const means = (series: Series, period: number, n: number, now = NOW): (number | null)[] => slotsOf(series, frameOf(period, n, now)).map((slot) => slot && Math.round(slot.mean * 10) / 10)

describe('stretches of time', () => {
  test('they are aligned with the clock, so a new reading changes only the last one', () => {
    const before = frameOf(30 * MIN, 15, NOW + 5 * SEC)
    const after = frameOf(30 * MIN, 15, NOW + 65 * SEC)
    assert.deepEqual(before, after)
    assert.equal(before.end - NOW, 2 * MIN)
    const series = readings(360, 5 * SEC, (i) => i % 50)
    const longer: Series = { t: [...series.t, NOW + 5 * SEC], v: [...series.v, 99] }
    const [a, b] = [slotsOf(series, before), slotsOf(longer, before)]
    assert.deepEqual(a.slice(0, -1), b.slice(0, -1))
    assert.notDeepEqual(a.at(-1), b.at(-1))
  })

  test('each has the average and the highest of its readings, and the one that stands out', () => {
    const series = readings(8, 15 * SEC, (i) => (i === 2 ? 90 : 10))
    const [first, last] = slotsOf(series, frameOf(2 * MIN, 2, NOW))
    assert.deepEqual([first!.mean, first!.peak, first!.pick], [10, 10, 10])
    assert.deepEqual([last!.mean, last!.peak, last!.pick, last!.at], [30, 90, 90, NOW - 30 * SEC])
  })

  test('what stands out in one that is over does not change with what is read after it', () => {
    // 5 and 60 are as far from the 30 around them, and what comes next would tip it either way.
    const series: Series = { t: [NOW - 90 * SEC, NOW - 80 * SEC, NOW - 50 * SEC, NOW - 40 * SEC, NOW - 30 * SEC, NOW - 10 * SEC], v: [30, 30, 5, 30, 60, 30] }
    const picks = [0, 30, 100].map((value) => slotsOf({ t: [...series.t, NOW - SEC], v: [...series.v, value] }, frameOf(90 * SEC, 3, NOW))[1]!.pick)
    assert.equal(new Set(picks).size, 1, String(picks))
  })

  test('a slow beat leaves no holes: a stretch with no reading takes what is between its neighbours', () => {
    assert.deepEqual(means(readings(3, 60 * SEC, (i) => 30 - i * 10), 2 * MIN, 4), [12.5, 20, 22.5, 30])
  })

  test('a long silence is a gap, and so is the time before the first reading', () => {
    const series: Series = { t: [NOW - 9 * MIN, NOW - 1 * MIN, NOW], v: [10, 40, 50] }
    assert.deepEqual(means(series, 10 * MIN, 10), [10, null, null, null, null, null, null, null, 40, 50])
  })

  test('the newest reading holds until it is too old to be now', () => {
    const series = readings(1, SEC, () => 20)
    assert.deepEqual(means(series, 4 * MIN, 4, NOW + 2 * MIN), [null, 20, 20, 20])
    assert.equal(means(series, 4 * MIN, 4, NOW + GAP_MS + MIN).at(-1), null)
  })

  test('missing values are passed over, and nothing at all draws nothing', () => {
    const series: Series = { t: [NOW - 50 * SEC, NOW - 40 * SEC, NOW], v: [10, null, 30] }
    // The second one stands for the 40 s since the time that nothing was read, and the first for 10.
    assert.deepEqual(means(series, MIN, 1), [26])
    assert.deepEqual(means({ t: [], v: [] }, MIN, 3), [null, null, null])
    assert.deepEqual(means({ t: [NOW], v: [undefined] }, MIN, 2), [null, null])
  })

  test('the stretch under the pointer, never outside the graph', () => {
    assert.deepEqual([slotAt(0, 150, 15), slotAt(74, 150, 15), slotAt(150, 150, 15), slotAt(-4, 150, 15)], [0, 7, 14, 0])
  })
})

const SIZE = { width: 150, height: 100 }
const spec = (over: Partial<Spec> = {}): Spec => ({ series: readings(360, 5 * SEC, (i) => (i < 24 ? 90 : 40)), top: 100, limit: 85, alarm: true, fills: false, ...over })
function draw(style: Look['style'], over: Partial<Spec> = {}, lit: number | null = null, heat = false): Shape[] {
  const s = spec(over)
  const { frame, slots } = divide(s, style, SIZE.width, 30 * MIN, NOW)
  return shapesOf(s, { style, heat }, slots, frame, SIZE, lit)
}
const inks = (shapes: Shape[]): string => shapes.map(({ ink }) => ink).sort().join(', ')

describe('shapes', () => {
  test('every style draws only finite numbers', () => {
    for (const style of ['bars', 'lines', 'pixels'] as const) {
      for (const over of [{}, { fills: true }, { series: { t: [], v: [] } }, { series: { t: [NOW], v: [50] } }, { limit: null }]) {
        for (const { ink, d } of draw(style, over)) assert.match(d, /^[MLHVCqhvaZ\d\s.-]+$/, `${style} ${ink}`)
      }
    }
  })

  test('bars over the limit have an ink of their own, and so has the newest', () => {
    assert.equal(inks(draw('bars')), 'mean, mean over now')
    assert.equal(inks(draw('bars', { limit: 95, alarm: false })), 'mean, mean now')
  })

  test('an average is drawn over what goes up to the highest, whichever of the two the first bar has', () => {
    // The first ones are steady, and only then does it go up and down.
    for (const limit of [null, 45]) {
      const all = draw('bars', { series: readings(360, 5 * SEC, (i) => (i > 200 ? 40 : 40 + (i % 5) * 4)), limit, alarm: false }).map(({ ink }) => ink.split(' ')[0])
      assert.ok(all.includes('peak') && all.lastIndexOf('peak') < all.indexOf('mean'), String(all))
    }
  })

  test('something that fills is solid steps', () => {
    assert.equal(inks(draw('bars', { fills: true })), 'body, body over, edge, edge over now')
  })

  test('an alarm without a limit marks the newest reading alone', () => {
    const shapes = draw('bars', { limit: null })
    assert.equal(inks(shapes), 'mean, mean over now')
    assert.equal(shapes.find(({ ink }) => ink === 'mean')!.d.split('M').length - 1, 14)
  })

  test('a line has a dot when it ends over its limit, and where it is being read', () => {
    assert.equal(inks(draw('lines')), 'area, dot over, line')
    assert.equal(inks(draw('lines', { limit: 95, alarm: false })), 'area, line')
    assert.equal(inks(draw('lines', { limit: 95, alarm: false }, 3)), 'area, dot, line, rule')
  })

  test('a gap breaks the line in two', () => {
    const series = readings(360, 5 * SEC, (i) => (i > 100 && i < 200 ? null : 40))
    const line = draw('lines', { series }).find(({ ink }) => ink === 'line')!
    assert.equal(line.d.split('M').length - 1, 2)
  })

  test('pixels cross the limit exactly when the reading does', () => {
    const tall = (value: number): number => {
      const [shape] = draw('pixels', { series: readings(360, 5 * SEC, () => value) })
      return Number(/v-([\d.]+)/.exec(shape!.d)![1]) / 4
    }
    assert.deepEqual([tall(84.9), tall(85)], [21, 22])
    assert.equal(tall(0), 1, 'an idle host is a row of dots, and no reading is none')
  })

  test('a heatmap gives each bar the tone of its height, and leaves red for the limit', () => {
    const series = readings(360, 5 * SEC, (i) => (i < 120 ? 90 : i < 240 ? 60 : 5))
    assert.equal(inks(draw('bars', { series, alarm: false }, null, true)), 'mean h0, mean h2, mean over, mean over now')
    assert.equal(inks(draw('bars', { series, limit: null, alarm: false, boundless: true }, null, true)), 'mean flat, mean flat now', 'but not what has no most')
  })

  test('the colour of a line turns to a warning at the limit, with a clean edge', () => {
    assert.deepEqual(stopsOf(spec(), { style: 'lines', heat: false }, SIZE).map(({ at, ink }) => `${ink} ${at}`), [' 0', ' 0.85', 'over 0.85', 'over 1'])
    assert.deepEqual(stopsOf(spec({ limit: null }), { style: 'lines', heat: true }, SIZE).map(({ ink }) => ink), ['h0', 'h0', 'h1', 'h2', 'h3', 'h4', 'h4'])
    assert.deepEqual(stopsOf(spec({ limit: null, boundless: true }), { style: 'lines', heat: true }, SIZE).map(({ ink }) => ink), ['flat', 'flat'], 'with no most, there is no high')
  })

  test('nothing is drawn before the size is known', () => {
    const s = spec()
    const { frame, slots } = divide(s, 'pixels', 0, 30 * MIN, NOW)
    assert.deepEqual(shapesOf(s, { style: 'pixels', heat: false }, slots, frame, { width: 0, height: 0 }, null), [])
    assert.equal(slotsFor('pixels', 0), 4)
  })
})

describe('a battery', () => {
  const charging = [{ from: NOW - 20 * MIN, to: NOW - 10 * MIN }]
  const series = readings(360, 5 * SEC, (i) => (i > 240 ? 30 : i > 120 ? 30 + (240 - i) / 6 : 50))
  const over = { series, limit: null, alarm: false, charging }
  test('is drawn in green while it was charging, in every style', () => {
    assert.equal(inks(draw('bars', over)), 'mean, mean charging, mean now', 'and nothing fainter over a bar, which would pass for what is only estimated')
    assert.equal(inks(draw('lines', over)), 'area, area charging, line, line charging')
    assert.equal(inks(draw('pixels', over)), 'pixels, pixels charging')
    const bars = draw('bars', over).find(({ ink }) => ink === 'mean charging')!
    assert.equal(bars.d.split('M').length - 1, 5, 'ten minutes, in bars of two')
  })
  test('has no other green in a heatmap', () => {
    assert.equal(inks(draw('bars', over, null, true)), 'mean, mean charging, mean now')
    assert.deepEqual(stopsOf(spec(over), { style: 'lines', heat: true }, SIZE).map(({ ink }) => ink), ['', ''])
  })
  test('is one line, that changes colour where it is', () => {
    const [level, green] = ['line', 'line charging'].map((ink) => draw('lines', over).find((shape) => shape.ink === ink)!.d.split('M').slice(1))
    const ends = (d: string): string => d.trim().split(/[ C]/).slice(-2).join(' ')
    assert.deepEqual([level!.length, green!.length], [2, 1])
    assert.ok(green![0]!.startsWith(ends(level![0]!)))
    assert.ok(level![1]!.startsWith(ends(green![0]!)))
  })
  test('that is low is red now, charging or not', () => {
    assert.match(inks(draw('bars', { ...over, alarm: true, charging: [{ from: 0, to: Infinity }] })), /mean charging, mean over now/)
  })
})

describe('what goes both ways', () => {
  // Out for ten minutes, nothing for ten more, and in for the last ten.
  const flow = readings(360, 5 * SEC, (i) => (i >= 240 ? -20 - (i % 2) * 10 : i >= 120 ? 0 : 60))
  const both = (style: Look['style'], heat = false, lit: number | null = null) => {
    const whole = spec({ series: flow, top: 80, limit: null, alarm: false, boundless: true, bothWays: true })
    const divided = divide(whole, style, SIZE.width, 30 * MIN, NOW)
    return waysOf(whole, divided, style, lit).map((way) => ({ ...way, shapes: shapesOf(way.spec, { style, heat }, way.divided.slots, way.divided.frame, SIZE, way.lit) }))
  }
  const count = ({ divided }: { divided: { slots: unknown[] } }): number => divided.slots.filter(Boolean).length
  test('goes up in green, and down in the colour of the rest, where there is nothing too', () => {
    for (const heat of [false, true]) {
      const [up, down] = both('bars', heat)
      const plain = heat ? 'mean flat' : 'mean'
      assert.deepEqual([up!.shapes, down!.shapes].map((shapes) => inks(shapes)), ['mean charging, mean charging now', plain])
      assert.deepEqual([count(up!), count(down!)], [5, 10])
    }
    assert.deepEqual(both('pixels').map(({ shapes }) => inks(shapes)), ['pixels charging', 'pixels'])
    assert.deepEqual(both('lines').map(({ shapes }) => inks(shapes)), ['area charging, line charging', 'area, line'])
  })
  test('is as far from the middle as it says, on either side, and what nobody read is on neither', () => {
    const [up, down] = both('bars')
    const means = [up, down].map((way) => way!.divided.slots.map((slot) => slot?.mean ?? null))
    assert.deepEqual(means[0], [...Array(10).fill(null), ...Array(5).fill(60)])
    assert.deepEqual(means[1], [...Array(5).fill(25), ...Array(5).fill(0), ...Array(5).fill(null)])
    const whole = spec({ series: { t: flow.t, v: flow.v.map((value, i) => (i <= 120 ? null : value)) }, top: 80, bothWays: true })
    assert.deepEqual(waysOf(whole, divide(whole, 'bars', SIZE.width, 30 * MIN, NOW), 'bars', null).map(count), [5, 5])
  })
  test('as a line, each half gets to the middle where the other goes on, and only one has the mark of what is read', () => {
    const [up, down] = both('lines')
    const n = up!.divided.slots.length
    assert.equal(count(up!) + count(down!), n + 2, 'one more in each')
    const edge = up!.divided.slots.findIndex(Boolean)
    assert.deepEqual([up!.divided.slots[edge]!.pick, down!.divided.slots[edge + 1]!.pick], [0, 0])
    assert.deepEqual(both('lines', false, edge + 1).map(({ shapes }) => shapes.some(({ ink }) => /^dot/.test(ink))), [true, false])
    assert.deepEqual(both('lines', false, 2).map(({ shapes }) => shapes.some(({ ink }) => /^dot/.test(ink))), [false, true])
  })
})

describe('two series that add up', () => {
  // They stand out at different moments: the first when the second falls.
  const first = readings(360, 5 * SEC, (i) => (i % 12 === 3 ? 90 : 20))
  const second = readings(360, 5 * SEC, (i) => (i % 12 === 3 ? 1 : 60))
  const sum: Series = { t: first.t, v: first.v.map((value, i) => value! + second.v[i]!) }
  const specs = [first, second, sum].map((series) => spec({ series, top: 200, limit: null, alarm: false }))
  const all = (style: Look['style'], some = specs) => divideAll(some, style, SIZE.width, 30 * MIN, NOW)

  test('are read at the same moments, and the parts always come to the whole', () => {
    for (const style of ['bars', 'lines', 'pixels'] as const) {
      const [a, b, whole] = all(style)
      for (const k of whole!.slots.keys()) {
        const [x, y, z] = [a, b, whole].map((one) => readAt(one!, style, k))
        assert.ok(Math.abs(x!.value! + y!.value! - z!.value!) < 1e-9, `${style} ${k}`)
        assert.equal(new Set([x!.when, y!.when, z!.when]).size, 1)
      }
    }
  })
  /** All three with these readings of one of the parts missing, and of the whole. */
  const without = (which: 0 | 1, isMissing: (i: number) => boolean): Spec[] =>
    specs.map((one, k) => (k === which || k === 2 ? { ...one, series: { t: one.series.t, v: one.series.v.map((value, i) => (isMissing(i) ? null : value)) } } : one))
  test('while one is not known the other is as it was, and there is no whole', () => {
    for (const style of ['bars', 'lines', 'pixels'] as const) {
      const [a, b, whole] = all(style, without(1, (i) => i < 200))
      const before = divide(specs[0]!, style, SIZE.width, 30 * MIN, NOW).slots
      assert.deepEqual([b!.slots[0], whole!.slots[0]], [null, null], style)
      assert.ok(a!.slots.every((slot) => slot !== null), style)
      assert.equal(a!.slots[1]!.mean, before[1]!.mean, style)
      assert.equal(a!.slots[1]!.peak, a!.slots[1]!.mean, 'with nothing over it that would pass for the second')
      const drawn = shapesOf(specs[0]!, { style, heat: false }, a!.slots, a!.frame, SIZE, null, true)
      assert.ok(Math.min(...drawn.flatMap(({ d }) => [...d.matchAll(/M(-?[\d.]+)/g)].map(([, x]) => Number(x)))) < SIZE.width / 20, 'and it is drawn from the start')
    }
  })
  test('nor does one come to more than the whole where only some moments of a stretch have both', () => {
    // What the first drew alone was more than the two together later, in the same stretch.
    const alone = readings(360, 5 * SEC, (i) => (i % 12 < 6 ? 20 : 150))
    const some = without(1, (i) => i % 12 < 6).map((one, k) => (k === 0 ? { ...one, series: alone } : one))
    const [a, , whole] = all('bars', some)
    for (const [k, slot] of whole!.slots.entries()) assert.ok(a!.slots[k]!.mean <= slot!.mean, `${k}: ${a!.slots[k]!.mean} of ${slot!.mean}`)
  })
  test('and the second alone, where the first is not known, is behind it as the whole would be', () => {
    const divided = all('bars', without(0, (i) => i < 200))
    assert.deepEqual([divided[0]!.slots[0], divided[2]!.slots[0]], [null, null])
    const { behind, alone } = layersOf(divided, 'bars')
    assert.equal(behind.slots[0], divided[1]!.slots[0])
    assert.equal(behind.slots.at(-1), divided[2]!.slots.at(-1))
    assert.equal(alone, null)
  })
  test('where only the whole is known it is drawn as one that has no parts, and not as if it were all of the second', () => {
    // As the processor of a host whose first readings do not tell the system's part.
    const missing = (i: number): boolean => i < 200
    const some = specs.map((one, k) => (k === 2 ? one : { ...one, series: { t: one.series.t, v: one.series.v.map((value, i) => (missing(i) ? null : value)) } }))
    for (const style of ['bars', 'lines', 'pixels'] as const) {
      const divided = all(style, some)
      const { behind, front, alone } = layersOf(divided, style)
      const which = divided[2]!.slots.map((_, k) => [behind, front, alone!].map(({ slots }) => (slots[k] ? 1 : 0)).join(''))
      assert.deepEqual([...new Set(which)], style === 'lines' ? ['001', '111', '110'] : ['001', '110'], `${style}: a line has no hole between one and the other`)
      assert.equal(alone!.slots[0], divided[2]!.slots[0])
    }
  })
  /** A load that goes from 6 to 70% in the middle of a stretch, and the system's part of it, which is known
   *  only where `isTold`. */
  const told = (isTold: (i: number) => boolean, t = first.t): Spec[] => {
    const load = t.map((_, i) => (i < t.length / 2 + 6 ? 6 : 70))
    const system = load.map((value, i) => (isTold(i) ? value * 0.6 : null))
    return [system.map((value, i) => value !== null ? load[i]! - value : null), system, load].map((v) => spec({ series: { t, v }, limit: null, alarm: false }))
  }
  test('a bar has its parts while they are known for three quarters of it at least, and a moment if they are known at it; else they say only the whole', () => {
    const from = 186
    const cases: [name: string, isTold: (i: number) => boolean, always?: true][] = [['from then on', (i) => i >= from], ['until then', (i) => i < from], ['one in three not', (i) => i % 3 !== 0], ['but once', (i) => i !== from, true]]
    for (const [name, isTold, always] of cases) for (const style of ['bars', 'lines', 'pixels'] as const) {
      const some = told(isTold)
      const divided = all(style, some)
      const { frame, slots } = divided[2]!
      let whole = 0
      slots.forEach((slot, k) => {
        const [user, system, sum] = divided.map((one) => readAt(one, style, k).value)
        assert.ok(slot && sum !== null, name)
        const readings = first.t.flatMap((t, i) => (t > frame.start + k * frame.step && t <= frame.start + (k + 1) * frame.step ? [i] : []))
        // The last one is not over.
        const isApart = style === 'bars' ? readings.filter(isTold).length >= readings.length * 0.75 : isTold(first.t.indexOf(slot.at))
        if (k < slots.length - 1) assert.equal(user !== null && system !== null, isApart, `${name}, ${style}, ${k}`)
        assert.equal(user === null, system === null)
        if (user === null) return void (whole += 1)
        assert.ok(Math.abs(user! + system! - sum!) < 1e-9, `${name}, ${style}, ${k}: ${user} and ${system} of ${sum}`)
        assert.ok(Math.abs(system! - sum! * 0.6) < 1e-9, 'six tenths of it, as in every reading that says so')
      })
      assert.ok(always ? whole <= (style === 'bars' ? 0 : 1) : whole > 0, `${name}, ${style}: ${whole}`)
      // And one without them is drawn whole.
      const { alone, behind } = layersOf(divided, 'bars')
      assert.deepEqual((alone ?? { slots: slots.map(() => null) }).slots.map(Boolean), behind.slots.map((slot) => !slot))
    }
  })
  test('a reading that does not have them counts in what the stretch comes to, which is shared out as the rest of it', () => {
    // At 40%, a quarter of it for the system, but for one reading at the most that does not say.
    const load = readings(900, 2 * SEC, (i) => (i === 63 ? 100 : 40))
    const then = load.t.at(-64)!
    const system = load.v.map((value) => (value === 100 ? null : 10))
    const parts = [system.map((value) => value && 30), system, load.v].map((v) => spec({ series: { t: load.t, v }, limit: 85, alarm: false }))
    /** What there is in the stretch with that reading. */
    const drawn = (style: Look['style'], some = parts) => all(style, some).map(({ frame, slots }) => slots[placeIn(frame, then)]!)
    const [user, own, whole] = drawn('bars')
    assert.deepEqual([user, own, whole].map((slot) => Math.round(slot!.mean * 100) / 100), [30.75, 10.25, 41])
    assert.equal(user!.whole, whole!.mean)
    // A line and a column of pixels are of the moment that stands out, though nobody knows its parts.
    for (const style of ['lines', 'pixels'] as const) {
      const [first, second, peak] = drawn(style)
      assert.deepEqual([first, second, peak!.pick, peak!.at], [null, null, 100, then], style)
      const divided = all(style, parts)
      assert.equal(divided[0]!.slots.filter((slot) => slot === null).length, 1, 'and only of that one')
      const { alone } = layersOf(divided, style)
      const shapes = shapesOf(parts[2]!, { style, heat: false }, alone!.slots, alone!.frame, SIZE, null)
      if (style === 'lines') assert.match(shapes.find(({ ink }) => ink === 'line')!.d, /^M[^M]*C[^M]* 0C[^M]*$/, 'one line, up to the top and down again')
    }
    // Of a stretch that did nothing but in that reading, nobody knows what it did.
    const idle = [system.map((value) => value && 0), system.map((value) => value && 0), load.v.map((value) => (value === 100 ? value : 0))].map((v) => spec({ series: { t: load.t, v }, limit: 85, alarm: false }))
    assert.deepEqual(drawn('bars', idle).map((slot) => slot && Math.round(slot.mean * 10) / 10), [null, null, 1.7])
    assert.deepEqual(all('bars', idle).map(({ slots }) => slots[0]!.mean), [0, 0, 0])
  })
  test('they come to the whole too where nothing was read, between what was before and after', () => {
    // Read each 2 s and then once a minute, as when nobody looks at it, up and down, and with or without its parts for a while.
    const t = [...Array.from({ length: 90 }, (_, i) => NOW - 9 * MIN + i * 2 * SEC), ...Array.from({ length: 6 }, (_, i) => NOW - (5 - i) * MIN - 7 * SEC)]
    const load = t.map((_, i) => 40 + 35 * Math.sin(i * 1.7))
    for (const isTold of [() => true, (i: number) => i < 91, (i: number) => i > 91]) for (const period of [5 * MIN, 30 * MIN]) for (const style of ['bars', 'lines', 'pixels'] as const) {
      const system = load.map((value, i) => (isTold(i) ? value * (0.5 + 0.4 * Math.sin(i * 2.9)) : null))
      const parts = [system.map((value, i) => (value === null ? null : load[i]! - value)), system, load].map((v) => spec({ series: { t, v }, limit: null, alarm: false }))
      const divided = divideAll(parts, style, 300, period, NOW)
      let summed = 0
      divided[2]!.slots.forEach((slot, k) => {
        const [user, own, whole] = divided.map((one) => readAt(one, style, k).value)
        if (user === null || own === null) return
        summed += 1
        assert.ok(slot && Math.abs(user! + own! - whole!) < 1e-9, `${style}, ${k}: ${user} and ${own} of ${whole}`)
      })
      // In the last five minutes there may be none with its parts.
      assert.ok(summed > 2 || (period === 5 * MIN && !isTold(95)), `${style}, ${period}: ${summed}`)
    }
  })
  test('a bar has the colour of the whole, for both of its parts to have the same', () => {
    const [a] = all('bars')
    const ink = (limit: number | null, heat: boolean): string => inks(shapesOf({ ...specs[0]!, top: 100, limit }, { style: 'bars', heat }, a!.slots, a!.frame, SIZE, null, true))
    // Each part is under 70, and the two of them over.
    assert.deepEqual([ink(70, false), ink(90, false)], ['mean over, mean over now', 'mean, mean now'])
    assert.equal(ink(null, true), 'mean h4, mean h4 now', 'that of 82, and not of 26')
  })
  test('one is drawn over the whole, and nothing shows through it', () => {
    const inkOf = (style: Look['style']): string => {
      const [a] = all(style)
      return inks(shapesOf(specs[0]!, { style, heat: false }, a!.slots, a!.frame, SIZE, null, true))
    }
    assert.equal(inkOf('bars'), 'mean, mean now', 'without the faint part, which would pass for the second')
    assert.equal(inkOf('lines'), 'area, line, under')
  })
})

describe('reading a graph', () => {
  const at = (value: string): RegExp => new RegExp(`^${value}$`)
  test('a bar gives its average and its stretch, a line the moment of its reading', () => {
    const s = spec()
    const bars = readAt(divide(s, 'bars', 150, 30 * MIN, NOW), 'bars', 13)
    assert.equal(bars.value, 40)
    assert.match(bars.when, at('\\d\\d:\\d\\d-\\d\\d:\\d\\d'))
    assert.match(readAt(divide(s, 'lines', 150, 5 * MIN, NOW), 'lines', 10).when, at('\\d\\d:\\d\\d:\\d\\d'))
  })
  test('where nothing was read there is no value', () => {
    assert.equal(readAt(divide(spec({ series: { t: [NOW], v: [50] } }), 'bars', 150, 30 * MIN, NOW), 'bars', 0).value, null)
  })
  test('the sample of the settings fills any width, and changes colour between two of its bars or columns', () => {
    for (const style of ['bars', 'lines', 'pixels'] as const) for (const width of [20, 60, 94.66, 97]) {
      const { slots } = divideDemo(style, width)
      assert.ok(slots.every((slot) => slot !== null && slot.mean >= 14), `${style}, ${width}`)
      const edges = demoEdges(3, style, width)
      assert.ok(edges.length === 2 && edges[0]! > 0 && edges[0]! < edges[1]! && edges[1]! < width, `${style}, ${width}: ${edges}`)
      if (width < 60 || style === 'lines') continue
      // Where each one is, from its left to its right.
      const step = style === 'bars' ? width / slots.length : 4
      const [from, to] = style === 'bars' ? [step * 0.14, step * 0.86] : [0.25, 2.75]
      const first = style === 'bars' ? 0 : width - slots.length * step
      for (const edge of edges) for (const k of slots.keys()) assert.ok(edge <= first + k * step + from + 0.01 || edge >= first + k * step + to - 0.01, `${style}, ${width}: ${edge} is in ${k}`)
    }
    assert.deepEqual(demoEdges(1, 'bars', 90), [])
  })
})
