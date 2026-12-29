// A stretch of a graph that somebody has chosen: its hours, for how much of it there are readings, and what each series of
// the graph has been in it. That is counted by the same rules as for all the time that is looked at (view.ts), of
// which it is a part: the one that has it all says the same. Only where there is a gap does it say more, for what is told of
// all the time goes back no further than that (coveredOf).
import { ALONE_MS } from '../../../src/history.ts'
import { known, type Series, type Span } from '../charts/slots.ts'
import { clock, covered, exactly, partOf } from '../text/figures.ts'
import { say } from '../text/index.ts'
import { addUp, type Read } from './graph.ts'
import { changeIn, counted, ENOUGH, PACE_MS, readIn, summaryOf, within, type Summary } from './history.ts'
import { chartsOf, extremesOf, longestOf, noteOf, valueOf, type Been, type Chart, type Extreme, type MaybeRow, type Note, type Pair, type Row, type Sums } from './view.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** What a series has been in it, with its average as a number too, and the last of its figures apart: what it has come to,
 *  or how it has changed. */
type BeenIn = Been & { mean: number | null; came: Extreme[] }
export type Chosen = {
  /** What of it is in the time that is looked at. */
  span: Span
  hours: string
  /** How long it is or, where there are readings of only a part of it, how much of it that is. */
  time: Note
  isPart: boolean
  /** The time that what it comes to is of. */
  counted: string
  /** Each series of the graph, in their order (chartsOf). */
  been: BeenIn[]
}

/** What there is to say of the stretch that is chosen in a graph; null for none, and once all of it is from before the time
 *  that is looked at. */
export function chosenOf(drawn: Chart | Pair, stretch: Span | null): Chosen | null {
  const charts = chartsOf(drawn)
  const { over } = charts[0]!
  if (!stretch || stretch.to <= over.from) return null
  const span = { from: Math.max(stretch.from, over.from), to: Math.min(stretch.to, over.to) }
  // Of one that goes out by the left, no second is told until there is hardly any of it: they would change all the time.
  const isClose = isToldClosely(stretch, CLOSE_MS) || isToldClosely(span, LEAVING_MS)
  const long = isClose ? exactly(span.to - span.from) : covered(minuteOf(span.to) - minuteOf(span.from))
  const timeOf = (read: number): string => (isWhole(read, span) ? long : isClose ? exactly(read) : covered(read))
  const all = charts.map((chart) => beenIn(chart, span, timeOf))
  // The graph is known for as long as any of them is.
  const read = Math.max(...all.map(({ read }) => read))
  const part = timeOf(read)
  const isPart = part !== long && !charts.some(({ series }) => series.awaited)
  return {
    span,
    hours: `${clock(span.from, isClose)}-${clock(span.to, isClose)}`,
    isPart,
    time: !isPart ? noteOf(long) : read ? noteOf([partOf(part, long), say('stretch.part')]) : noteOf(say('graph.none')),
    counted: read ? part : long,
    been: all.map(({ been }) => been)
  }
}

/** What the heading of a graph says of it. Its hours are told once, where it was chosen, and the others go on saying what
 *  there is now; but for one with readings of only a part of it, or none. */
export const toldOver = (chosen: Chosen | null, isHere: boolean): Chosen | null => (chosen && (isHere || chosen.isPart) ? chosen : null)

const minuteOf = (at: number): number => Math.floor(at / MINUTE) * MINUTE
/** Shorter than this it is told to the second, unless it goes from one minute to another. */
const CLOSE_MS = 5 * MINUTE
const LEAVING_MS = 2 * MINUTE
const isToldClosely = ({ from, to }: Span, under: number): boolean => to - from < under && (from !== minuteOf(from) || to !== minuteOf(to))

/** Less than this is not missing: its text would be the same, or hardly another. */
const SLACK_MS = MINUTE / 2
const isWhole = (read: number, { from, to }: Span): boolean => to - from - read < Math.min(SLACK_MS, (to - from) / 10)

/** An average needs more readings than one. That of a minute has them. */
const LEAST_READINGS = 2
/** A change of less than this, in %, can be of a tenth or of two points: no pace comes of it. */
const LEAST_CHANGE = 2

/** What a series has been in `span`, and for how much of it there are readings, ms, as `timeOf` says that. */
function beenIn(chart: Chart, span: Span, timeOf: (read: number) => string): { been: BeenIn; read: number } {
  const { over, show, sum, change, bothWays } = chart
  const [period, now] = [over.to - over.from, over.to]
  const series = counted(chart.series, over.from)
  const cut = within(series, span)
  const summary = summaryOf(cut, period, now)
  const { minutes = 0 } = cut
  const count = cut.v.reduce<number>((all, value, i) => all + (known(value) ? (i < minutes ? LEAST_READINGS : 1) : 0), 0)
  // Between two readings that are joined it was read, with none in it to tell more of. One on its own is of a moment.
  const read = readIn(series, span, over) || (count ? ALONE_MS : 0)
  const isRead = isWhole(read, span)
  const long = span.to - span.from
  const told = summary && count >= LEAST_READINGS && read >= long * ENOUGH ? (isRead ? long : read) : 0
  const mean = summary && told ? summary.mean : null
  const said = mean === null ? null : show(mean)
  const cameTo = (all: Summary | null): string | null => (told && sum && all ? sum(all.sum) : null)
  const total = cameTo(summary)
  const own = summary ? extremesOf(chart, summary, said) : inBrief(null)
  const came = bothWays
    ? eachWay(cut, (way) => cameTo(summaryOf(way, period, now)))
    : [...(sum ? [{ name: say('block.inTime', { time: timeOf(read || long) }), value: total ?? '–' }] : []), ...(change ? [changeOf(chart, series, span, isRead)] : [])]
  // That is what a stretch is chosen for: the average gives way to it, or all that there is of what goes both ways.
  const isSpare = (i: number): boolean => came.length > 0 && (bothWays || i === 2)
  return {
    read,
    been: {
      told, total, mean, came,
      range: summary && { low: show(summary.low), mean: said, high: show(summary.high) },
      extremes: [...own.flatMap(([name, value], i): Extreme[] => (value === false ? [] : [{ name, value: value ?? '–', spare: isSpare(i) }])), ...came]
    }
  }
}

/** What went into a battery and what went out of it, each if any did. */
function eachWay(cut: Series, cameTo: (of: Series) => string | null): Extreme[] {
  return ([['stretch.in', 1], ['stretch.out', -1]] as const).flatMap(([name, sign]) => {
    const v = cut.v.map((value) => (known(value) ? Math.max(0, value * sign) : null))
    const value = v.some(Boolean) && cameTo({ ...cut, v })
    return value ? [{ name: say(name), value }] : []
  })
}

/** How much more or less there is; of a battery that went only one way, how much was used or charged, and at what pace. Of
 *  one reading alone there is no saying, nor is there a pace of a time with a gap in it. */
function changeOf({ change, show, charging }: Chart, series: Series, span: Span, isRead: boolean): Extreme {
  const { by, ms, oneWay } = changeIn(series, span) ?? { by: 0, ms: 0, oneWay: true }
  if (!charging || !oneWay) return { name: say('stretch.change'), value: ms ? change!(by) : '–' }
  const name = say(by > 0 ? 'stretch.charged' : 'stretch.used')
  if (!ms) return { name, value: '–' }
  const isPaced = isRead && ms >= PACE_MS && Math.abs(by) >= LEAST_CHANGE
  return { name, value: show(Math.abs(by)), ...(isPaced && { more: say('unit.perHour', { value: show(Math.abs(by / ms) * HOUR) }) }) }
}

/** The same figures in few words, for a graph that has none under it: where there is no room for all of them, the last
 *  one goes. */
export function brieflyOf({ range, came }: BeenIn): Row[] {
  return [...came, ...inBrief(range).map(([name, value]) => ({ name, value: value || '–' }))]
}
const inBrief = (range: Been['range']): MaybeRow[] => [[say('block.high'), range?.high], [say('block.low'), range?.low], [say('block.average'), range?.mean]]

/** What each series of a graph was at on average, to be told in the place of what it is at. Of a part that is known for less
 *  time than its whole there is no saying: they would not add up. */
export function meansOf({ span, been }: Chosen, pair: Pair): Read[] {
  const longest = longestOf(been)
  const reads = been.map(({ mean, told }): Read => ({ value: told === longest ? mean : null, peak: null, when: '', at: span.to }))
  return pair.round ? addUp(reads) : reads
}

/** What each part of a graph was at on average, by its name; and what each row of a table says, but what it is at now. */
export const partsIn = ({ halves }: Pair, means: readonly Read[]): Row[] => halves.map((half, i) => ({ name: half.title.text, value: valueOf(half, means[i]) }))
export const rowsIn = ({ heads: [, ...heads], rows }: Sums): Row[] =>
  rows.map(({ chart, cells: [, ...cells] }) => ({ name: chart.title.text, value: heads.map(({ text }, i) => `${text} ${cells[i]}`).join(', ') }))

/** A stretch in words, with these figures of it, for a screen reader. */
export const heardOf = ({ hours, time }: Chosen, figures: readonly Extreme[]): string =>
  say('graph.then', { span: `${hours}, ${time.text}`, value: figures.map(({ name, value, more }) => `${name}: ${value}${more ? `, ${more}` : ''}`).join('. ') })
