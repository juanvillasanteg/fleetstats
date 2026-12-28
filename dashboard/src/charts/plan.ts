// A series as a graph in one of three styles: which shapes it is made of, as SVG paths. Each shape
// has the ink it is drawn with, a class of charts.css, so colours and themes stay in CSS and a new
// reading rewrites only the few paths it changes. No DOM here.
import { isIn, newestIn, placesOf, type Frame, type Series, type Slot, type Span } from './slots.ts'

export type Style = 'lines' | 'bars' | 'pixels'
export type Size = { width: number; height: number }

export type Spec = {
  series: Series
  /** The value at the top of the graph. */
  top: number
  /** What it is at now, as its figure says it: the series has it rounded, and not every one when it is read
   *  many times a second. */
  now?: number | null
  /** From here up it is drawn as a warning; null where nothing is. */
  limit: number | null
  /** It is over a limit of another kind now: only the newest reading is a warning. */
  alarm: boolean
  /** Something that fills up, drawn as solid steps, rather than something that comes and goes. */
  fills: boolean
  /** Traffic and watts: they have no most that is known, and a lot is not worse than a little. They are all
   *  of one colour in a palette that goes by height. */
  boundless?: boolean
  /** What goes in and, below zero, what goes out, of the same thing: up and down from the middle, where there
   *  is none. `top` is as far as it gets on either side. */
  bothWays?: boolean
  /** When it was charging, for a battery: that is drawn in green. Then how high it is has no colour of
   *  its own, not even in a palette that goes by height, whose green would pass for it. */
  charging?: readonly Span[]
}

export type Look = {
  style: Style
  /** Coloured by how high it is, in five steps. */
  heat: boolean
  /** Over each bar, how high it got. */
  peaks?: boolean
}

/** One path and the classes it is drawn with. */
export type Shape = { ink: string; d: string }
/** One step of the colour that runs up a line or its area: `at`, from 0 (the bottom) to 1. */
export type Stop = { at: number; ink: '' | 'flat' | `h${0 | 1 | 2 | 3 | 4}` | 'over'; opacity: number }

/** The side of a pixel with the space after it. */
export const DOT = 4
const DOT_INK = 2.5
/** What is left between a bar and the peak over it: in most palettes the peak is as light as the weaker of two parts. */
const APART = 1
/** Up to where it has the first of the five colours and from where the last, in %. */
const COLD = 38
const WARM = 74

const round = (value: number): number => Math.round(value * 100) / 100
const within = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value))

/** How many stretches of time a graph this wide is divided into. */
export function slotsFor(style: Style, width: number): number {
  if (style === 'pixels') return Math.max(4, Math.floor(width / DOT))
  if (style === 'bars') return width >= 200 ? 30 : 15
  // No more points than there are pixels for.
  return width >= 200 ? 120 : within(Math.floor(width / 2), 4, 56)
}

/** The class that gives something its colour by how high it is, or none in the other palettes. */
export const heatOf = (value: number, look: Pick<Look, 'heat'>): string => (look.heat ? ` h${within(Math.round(((value - COLD) / (WARM - COLD)) * 4), 0, 4)}` : '')

/** The class that gives a battery its colour, which is of whether it was charging and not of how high it is. */
const chargingOf = ({ charging }: Spec, at: number): string => (charging && isIn(charging, at) ? ' charging' : '')

/** The graph's shapes. `lit` is the stretch being read with the pointer or the keys, or null. `part`:
 *  what it is a part of is drawn behind it, and nothing of that shows through. */
export function shapesOf(spec: Spec, look: Look, slots: readonly (Slot | null)[], frame: Frame, size: Size, lit: number | null, part = false): Shape[] {
  if (size.width < 1 || size.height < 1) return []
  const paths = new Map<string, string>()
  const add = (ink: string, d: string): void => void paths.set(ink, (paths.get(ink) ?? '') + d)
  const last = slots.length - 1
  const over = (value: number, k: number): boolean => (spec.limit === null ? spec.alarm && k === last : value >= spec.limit)
  const tint = (value: number, k: number): string => {
    if (over(value, k)) return ' over'
    if (spec.charging) return chargingOf(spec, slots[k]!.at)
    if (spec.boundless) return look.heat ? ' flat' : ''
    return heatOf((value / spec.top) * 100, look)
  }
  const draw = { bars: spec.fills ? steps : bars, lines, pixels }[look.style]
  draw({ spec, slots, frame, ...size, lit, part, add, over, tint })
  return [...paths].map(([ink, d]) => ({ ink, d }))
}

type Pen = Size & {
  spec: Spec
  slots: readonly (Slot | null)[]
  frame: Frame
  lit: number | null
  part: boolean
  add(ink: string, d: string): void
  over(value: number, k: number): boolean
  /** The class of its colour: a warning, a battery that was charging, how high it is in a palette that
   *  goes by that, or none. */
  tint(value: number, k: number): string
}

/** The average of each stretch, or the newest reading, and how high it got in it where that is asked for. */
function bars({ spec, slots, width, height, lit, add, tint }: Pen): void {
  const step = width / slots.length
  const inset = step * 0.14
  const tallOf = (value: number): number => Math.max(1.5, round(within(value / spec.top, 0, 1) * height))
  slots.forEach((slot, k) => {
    if (!slot) return
    const x = round(k * step + inset)
    const right = round((k + 1) * step - inset)
    /** Its two sides and its round top, from a foot that is still to be closed. */
    const rise = (foot: number, tall: number, r: number): string => `M${x} ${foot}V${round(height - tall + r)}q0 ${-r} ${r} ${-r}H${round(right - r)}q${r} 0 ${r} ${r}V${foot}`
    const tall = tallOf(slot.mean)
    // The last ones change with each reading: they are apart from the others, which stay as they are.
    const now = k === (lit ?? slots.length - 1) ? ' now' : ''
    add(`mean${tint(slot.whole ?? slot.mean, k)}${now}`, `${rise(height, tall, Math.min(2, tall))}Z`)
    if (slot.high === undefined) return
    const [from, to] = [tall + APART, tallOf(slot.high)]
    // The foot of the peak is hollow, as the top of the bar under it is round.
    if (to > from) add(`peak${now}`, `${rise(round(height - from + 2), to, Math.min(2, to - from))}q0 -2 -2 -2H${round(x + 2)}q-2 0 -2 2Z`)
  })
}

/** Where the bar at `k` of `n` begins in a graph `width` wide, and where a column of pixels does: these end at the right,
 *  and what is left over is before the first one. */
const barAt = (k: number, n: number, width: number): number => Math.round((k * width) / n)
const columnAt = (k: number, n: number, width: number): number => width - (n - k) * DOT
/** The same of a moment, in a line. */
const momentAt = (at: number, { start, end }: Frame, width: number): number => within((at - start) / (end - start), 0, 1) * width

/** Solid steps with a line on top. */
function steps({ spec, slots, width, height, lit, add, tint }: Pen): void {
  const x = (k: number): number => barAt(k, slots.length, width)
  slots.forEach((slot, k) => {
    if (!slot) return
    const y = round(height - within(slot.mean / spec.top, 0, 1) * height)
    const colour = tint(slot.mean, k)
    const now = k === (lit ?? slots.length - 1) ? ' now' : ''
    add(`body${colour}${now && lit !== null ? ' now' : ''}`, `M${x(k)} ${height}V${y}H${x(k + 1)}V${height}Z`)
    add(`edge${colour}${now}`, `M${x(k)} ${y}h${x(k + 1) - x(k)}v1.5H${x(k)}Z`)
  })
}

type Point = readonly [x: number, y: number]

/** Through every point and never past one: flat at a peak or a dip. */
function curve(points: readonly Point[]): string {
  const slope = points.slice(1).map((q, k) => (q[1] - points[k]![1]) / (q[0] - points[k]![0] || 1e-6))
  const at = points.map((_, k) => {
    const a = slope[k - 1]
    const b = slope[k]
    return a === undefined || b === undefined || a * b <= 0 ? 0 : (2 * a * b) / (a + b)
  })
  let d = `M${round(points[0]![0])} ${round(points[0]![1])}`
  for (let k = 1; k < points.length; k += 1) {
    const p = points[k - 1]!
    const q = points[k]!
    const third = (q[0] - p[0]) / 3
    d += `C${round(p[0] + third)} ${round(p[1] + at[k - 1]! * third)} ${round(q[0] - third)} ${round(q[1] - at[k]! * third)} ${round(q[0])} ${round(q[1])}`
  }
  return d
}

const dot = (x: number, y: number, r: number): string => `M${round(x - r)} ${round(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`

/** The newest reading of a series inside the frame. */
function newest({ t, v }: Series, frame: Frame): { at: number; value: number } | null {
  const i = newestIn(v)
  return i >= 0 && t[i]! > frame.start ? { at: t[i]!, value: v[i]! } : null
}

function lines({ spec, slots, frame, width, height, lit, part, add, over, tint }: Pen): void {
  const x = (at: number): number => momentAt(at, frame, width)
  const y = (value: number): number => (1 - within(value / spec.top, 0, 1)) * height
  // Stretches that follow one another are one line; a missing one breaks it.
  const runs: { ink: string; points: Point[] }[] = []
  slots.forEach((slot, k) => {
    if (!slot) return
    const ink = chargingOf(spec, slot.at)
    const before = slots[k - 1] ? runs.at(-1)! : null
    // One of another colour goes on from where the last one ends.
    if (before?.ink !== ink) runs.push({ ink, points: before ? [before.points.at(-1)!] : [] })
    runs.at(-1)!.points.push([x(slot.at), y(slot.pick)])
  })
  const end = newest(spec.series, frame)
  const tip = slots.at(-1) ? runs.at(-1)!.points : null
  if (end && tip && x(end.at) > tip.at(-1)![0]) tip.push([x(end.at), y(end.value)])
  // The graph starts at its left edge where it was read before that too.
  if (slots[0]) runs[0]!.points.unshift([0, runs[0]!.points[0]![1]])
  for (const { ink, points: run } of runs) {
    if (run.length === 1) {
      add('dot', dot(run[0]![0], run[0]![1], 1.25))
      continue
    }
    const d = curve(run)
    const area = `${d}L${round(run.at(-1)![0])} ${height}L${round(run[0]![0])} ${height}Z`
    if (part) add('under', area)
    add(`area${ink}`, area)
    add(`line${ink}`, d)
  }
  const mark = (at: number, value: number, k: number): void => add(`dot${tint(value, k)}`, dot(x(at), y(value), 3.5))
  const read = lit === null ? null : slots[lit]
  if (read) {
    add('rule', `M${round(x(read.at)) - 0.5} 0h1V${height}h-1Z`)
    mark(read.at, read.pick, lit!)
  } else if (end && tip && over(end.value, slots.length - 1)) mark(end.at, end.value, slots.length - 1)
}

/** A column of dots for each stretch, at least one where there was a reading. */
function pixels({ spec, slots, width, height, lit, add }: Pen): void {
  const rows = Math.max(3, Math.floor(height / DOT))
  const limit = pixelLimit(spec, height)
  slots.forEach((slot, k) => {
    if (!slot) return
    let tall = within(Math.round((slot.pick / spec.top) * rows), 1, rows)
    // The limit falls between two rows: over it there is a dot of warning at least, under it none.
    if (spec.limit !== null && limit !== null) tall = slot.pick >= spec.limit ? Math.max(tall, limit + 1) : Math.min(tall, limit)
    const alarm = spec.limit === null && spec.alarm && k === slots.length - 1
    const x = round(columnAt(k, slots.length, width) + 1.5)
    const colour = alarm ? ' over' : chargingOf(spec, slot.at)
    add(`pixels${colour}${k === lit ? ' now' : ''}`, `M${x} ${height}v${-tall * DOT}`)
  })
}

const pixelLimit = (spec: Spec, height: number): number | null => (spec.limit === null ? null : Math.round((spec.limit / spec.top) * Math.max(3, Math.floor(height / DOT))))

/** Where a span of a graph `width` wide begins and ends, in px: a line at those moments, and bars and columns of pixels
 *  between the first and the last one that it has, with nothing cut. Null where it has none (placesOf). */
export function edgesOf(span: Span, style: Style, frame: Frame, width: number, now?: number): [left: number, right: number] | null {
  const places = placesOf(span, frame, now)
  if (!places) return null
  if (style === 'lines') return [round(momentAt(span.from, frame, width)), round(momentAt(span.to, frame, width))]
  const edge = (k: number): number => (style === 'bars' ? barAt(k, frame.n, width) : k === 0 ? 0 : round(columnAt(k, frame.n, width)))
  return [edge(places[0]), edge(places[1] + 1)]
}

/** The colour that runs up a line (or its pixels), and up the area under it when `area` is given:
 *  its tone, or the five that go by height, and the warning from the limit up. */
export function stopsOf(spec: Spec, look: Look, size: Size, area = false): Stop[] {
  const rows = look.style === 'pixels' ? pixelLimit(spec, size.height) : null
  const limit = rows !== null ? (rows * DOT - (DOT - DOT_INK) / 2) / Math.max(1, size.height) : spec.limit === null ? null : spec.limit / spec.top
  const opacity = (at: number): number => (area ? round((spec.fills ? 0.16 : 0.04) + at * (spec.fills ? 0.26 : 0.36)) : 1)
  const only = look.heat && spec.boundless ? 'flat' : ''
  const inks: [number, Stop['ink']][] = look.heat && !spec.charging && !only
    ? [
        [0, 'h0'],
        ...([0, 1, 2, 3, 4] as const).map((k): [number, Stop['ink']] => [(COLD + ((WARM - COLD) * k) / 4) / 100, `h${k}`]),
        [1, 'h4']
      ]
    : [
        [0, only],
        [1, only]
      ]
  const under = limit === null || limit >= 1 ? inks : inks.filter(([at]) => at < limit)
  const stops = under.map(([at, ink]) => ({ at, ink, opacity: opacity(at) }))
  if (under !== inks) {
    const edge = round(limit!)
    stops.push({ at: edge, ink: under.at(-1)![1], opacity: opacity(edge) }, { at: edge, ink: 'over', opacity: opacity(edge) }, { at: 1, ink: 'over', opacity: opacity(1) })
  }
  return stops
}
