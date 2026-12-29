// What a host's page and the panels of its components are made of: cards and blocks, as data. The
// functions of parts/ choose them for each host, and ui/blocks/Block.svelte draws each kind.
import type { DayTotals } from '../../../src/model.ts'
import type { Look, Spec, Style } from '../charts/plan.ts'
import type { Adapter } from '../../../src/model.ts'
import { isIn, known, NOTHING, type Series, type Span } from '../charts/slots.ts'
import type { Cores } from '../data/cores.ts'
import type { GpuPast } from '../data/gpus.ts'
import type { CoresView } from '../data/prefs.ts'
import { clock, covered, degrees, lasting, longestTo, percent, split } from '../text/figures.ts'
import { figure, say } from '../text/index.ts'
import type { Age } from './coming.ts'
import type { Days } from './days.ts'
import { seriesOf, type Fleet, type Machine, type SeriesName } from './fleet.ts'
import { divide, hasPeaks, whenOf, type Estimate, type Read } from './graph.ts'
import { coveredOf, summaryOf, type Summary } from './history.ts'
import type { Part } from './host.ts'
import type { Processes, Weight } from './processes.ts'

/** Everything a card or a panel is worked out from. */
export type Host = {
  machine: Machine
  fleet: Fleet
  /** A WSL whose Windows is in the fleet: the hardware is that computer's. */
  guest: boolean
  cores: Cores | null
  /** What its other GPUs have done, by their ids, while its GPU is on screen. */
  gpus: ReadonlyMap<number, GpuPast>
  processes: Processes
  /** What its card of processes goes by: the person's choice. */
  by: 'cpu' | 'memory'
  /** For how long its first readings have been on their way, if they are. */
  coming: Age | null
  /** Its local addresses, while something shows them: none of a host that is only paired. */
  adapters: readonly Adapter[]
  /** How much it has moved each day, while its network is on screen; null where that is not known. */
  traffic: DayTotals | null
}

/** `most`: the longest that `value` can be, where it is known. */
export type Figure = { value: string; unit: string; red?: boolean; most?: string }
export type Row = { name: string; value: string }
/** `quiet`: it says why there is no figure. */
export type OtherRow = { name: string; value: Note; quiet?: true }
/** What goes beside a figure or a title: a word or two in sight, and all that they stand for (`why`)
 *  for whoever points at them and for a screen reader. Nothing is explained in sight. `most`: the longest that
 *  they can be with any reading, where that changes them. How old a reading is does not count: it is seldom said. */
export type Note = { text: string; why: string; most?: string }
/** What is drawn beside words that say the same: some of the icons of the panel (ui/icons.ts). */
export type Mark = 'check' | 'warning' | 'terminal' | 'key' | 'lock' | 'fingerprint' | 'silent' | 'on' | 'address' | 'vpn' | 'route' | 'server' | 'browser' | 'files' | 'security' | 'plug' | 'network' | 'cpu' | 'bug' | 'search' | 'waiting' | 'host' | 'eye'
/** A line to look at, with its icon, or one of several steps, with none: it has its number. With an `answer`,
 *  `text` is a question for the person to find which one is theirs. */
export type Line = { icon: Mark | null; text: string; answer?: string | undefined }

/** What a series has been in some time: all that is looked at, or a stretch of it that somebody has chosen (stretch.ts). */
export type Been = {
  /** No average until enough has been read. */
  range: { low: string; mean: string | null; high: string } | null
  /** The same with its names, to go under the graph: when it was the highest and the lowest, or when the most
   *  went each way; its average, which of what has gone both ways says nothing; and what it comes to. */
  extremes: Extreme[]
  /** How much of that time there is enough read of to speak of, ms; zero for none. */
  told: number
  /** What it comes to in all in that time, for a rate. */
  total: string | null
}
/** `more` goes after its value, smaller. `spare`: of more than there is room for beside each other, it is one of those
 *  that go. */
export type Extreme = Row & { more?: string; spare?: boolean }

/** A graph with what is read off it, and what it has been over the period. */
export type Chart = Spec & Been & {
  id: string
  /** Its name, and what it needs explained, if anything. */
  title: Note
  /** That is what a maker calls it, and can be long: where there is no room for all of it, it is what gives way. */
  named?: true
  /** Its name for a screen reader, where what is written over it does not say all that it is of. */
  spoken?: string
  /** What it is now, over its foot as the series; null when it is not known. */
  now: number | null
  figure: Figure | null
  /** Beside its figure. */
  note: Note
  /** A value of the graph as text, and where there is hardly room for it. */
  show(value: number): string
  short(value: number): string
  /** The figures beside the graph: where, in % of its height, and what. */
  marks: { at: number; text: string; strong?: boolean }[]
  /** The time that is looked at. */
  over: Span
  /** What a rate comes to over a time, as text. */
  sum?: (total: number) => string
  /** For what is there and not what goes by, as the memory in use: how much more or less of it there is, as text. */
  change?: (by: number) => string
  /** What a battery will hold until it is empty or full, drawn as more of the same graph. */
  next: Estimate | null
}

/** One of the two series of a graph: how it is told from the other, by its mark or by its colour. */
export type Half = Chart & { mark: string; tone: Part }
/** Two series in one graph. With a `whole`, which is what they add up to, one is on top of the other;
 *  without it the second hangs from the first, each in its own scale. `round`: they are percentages, and
 *  add up as they are shown. */
export type Pair = { id: string; title: Note; note: Note; halves: readonly [Half, Half]; whole: Chart | null; round?: boolean }
/** What tells one of them from the other, as it is given: which component it has the colour of, and its
 *  mark when both are of the same one. */
type Told = { tone: Part; mark?: string }

export type Share = { name: string; value: number; text: string; kind: 'part' | 'rest' | 'free' }
/** `red`: it is over a limit, as a disk that is nearly full. */
export type Tube = { name: string; full: number; value: string; red?: boolean }
/** Something that is worth a figure and no graph. */
export type Stat = { icon: 'uptime' | 'processes' | 'latency'; value: string; name: string }
/** A place for a module of memory, and what is in it; `mark` is its number, when something is said of it by
 *  that. What is built in has no slot. */
export type Slot = { size: string | null; type: string | null; fixed: boolean; mark: string }

/** In a panel, over a block in a card of its own: its name, and a word or two and its figure at the other
 *  end. */
type Titled = { title?: Note; note?: Note; figure?: Figure }

export type Block =
  /** In a panel, `also` is another of the same thing, under it in its card, and `rows` is what more there is to tell
   *  of that. `brief`: only what it is at, and not what it has been. */
  | { kind: 'graph'; chart: Chart; /** With its hours and its scale. */ axes: boolean; height: number; /** On a card: it says what the peaks over its bars are. */ highest?: true; also?: Chart; rows?: Row[]; brief?: true }
  /** On a card: whether its figure is this graph's, what is told of each series under it, which is what
   *  it is at or how much it has moved, and whether it has its hours and its scale, and says
   *  what the peaks over its bars are. */
  | { kind: 'pair'; pair: Pair; height: number; leads?: true; under?: 'now' | 'moved'; axes?: true; highest?: true }
  /** Two graphs side by side, each with its figure. */
  | { kind: 'beside'; charts: Chart[] }
  /** One under another, each in a row with its name and its figure. */
  | { kind: 'rows'; charts: Chart[] }
  | { kind: 'coresNow'; loads: readonly number[]; groups: CoreGroup[] }
  /** The others of the same kind that there are, with what each is at, under the name of the one that is told of
   *  over them. */
  | { kind: 'others'; first: string; rows: OtherRow[] }
  | (Titled & { kind: 'shares'; shares: Share[]; total: number; limit: number | null; full: number })
  | (Titled & { kind: 'heaviest'; by: Weight; processes: Processes })
  | (Titled & { kind: 'tubes'; tubes: Tube[] })
  /** `also` is something else of the same kind that is worth telling: its name, and how it is. `even`: it has
   *  the same colour however full it is. `red`: it is over a limit. */
  | (Titled & { kind: 'fill'; full: number; left: string; right: string; also?: (Row & { red: boolean }) | null; even?: true; red?: boolean })
  /** `long`: one under another in a card too, because their values take most of a line. */
  | (Titled & { kind: 'table'; rows: Row[]; long?: boolean })
  | { kind: 'stats'; stats: Stat[] }
  /** `dense`: there are so many that each has room for its size alone. */
  | (Titled & { kind: 'slots'; slots: Slot[]; dense: boolean; rows: Row[] })
  | { kind: 'note'; text: string }

/** What the graph of each day goes by. */
export const BY_DAY = 'days'
/** Each graph with hours in a panel, from its top. */
const drawnIn = (blocks: readonly PanelBlock[]): (Chart | Pair)[] =>
  blocks.flatMap((block): (Chart | Pair)[] => {
    if (block.kind === 'graph') return [block.chart, ...(block.also ? [block.also] : [])]
    if (block.kind === 'pair') return [block.pair]
    return block.kind === 'load' ? [block.chart] : []
  })
/** What each graph with hours or days in a panel goes by. */
export const graphsIn = (blocks: readonly PanelBlock[]): string[] => [...drawnIn(blocks).map(({ id }) => id), ...(blocks.some(({ kind }) => kind === 'days') ? [BY_DAY] : [])]

/** What only a panel has: the processor, the cores over time, seen in one of two ways, what the network has
 *  moved each day, and every process, in a list. */
export type PanelBlock = Block | LoadBlock | CoresBlock | { kind: 'days'; days: Days } | { kind: 'processes' }
/** The graph of the processor, in two parts if they are told apart, and each core now. */
export type LoadBlock = { kind: 'load'; chart: Chart; pair: Pair | null; height: number; loads: readonly number[]; groups: CoreGroup[] }
/** `views` are the ways there are to see them. */
export type CoresBlock = { kind: 'cores'; loads: readonly number[]; groups: CoreGroup[]; cores: Cores | null; views: readonly CoresView[] }

export type CoreGroup = { name: string | null; start: number; count: number }

/** A component on the page of its host: how it is now. */
export type CardView = {
  figure: Figure | null
  /** Beside the figure, or in its place where it is not known. What has two lines goes in one if there is room. */
  note: Note
  /** What goes after the note for as much as there is room: the last is the first to go. */
  more?: readonly string[]
  /** With no room beside the figure for all of that, it goes under it before any is left out. */
  under?: true
  blocks: Block[]
  /** It takes the whole row, wherever it is. */
  wide?: boolean
  /** The component it has the colour of, when it is not its own. */
  tone?: Part
  /** A battery is drawn beside its figure too. */
  battery?: Cell
}
/** What a battery holds, whether it is plugged in, and whether that is little. */
export type Cell = { percent: number; plugged: boolean; low: boolean }
/** A component on its own: how it is, and how it has been. `about` is what it is, by its name, and
 *  `none` what is said when there is nothing of it. */
export type PanelView = {
  /** The model of its chip, and the speed that one is sold with. */
  about?: string | null
  base?: Note | null
  blocks: PanelBlock[]
  none?: Note
}

/** What a component has to say of itself. */
export type PartView = {
  name(): string
  /** It is known also of a host that is not read now. */
  always?: true
  /** Whether the host has it at all. What it has and could not be read is said, not hidden. */
  has(host: Host): boolean
  card(host: Host): CardView | null
  /** Null when there is nothing of it now. */
  panel(host: Host): PanelView | null
}

/** What `show` makes of a reading, or null where there is none. */
export const some = <T, R>(value: T | null | undefined, show: (value: T) => R): R | null => (value === null || value === undefined ? null : show(value))
export const joined = (parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ')
export const sentences = (...parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' ')
export type Word = readonly [text: string, why: string, most?: string]
/** The words of a note one after another, each with what explains it if anything does, and the longest it can be if it changes. */
export function noteOf(...words: readonly (string | Word | null | undefined | false)[]): Note {
  const known = words.flatMap((word): Word[] => (word ? [typeof word === 'string' ? [word, ''] : word] : []))
  const [text, most] = [joined(known.map(([text]) => text)), joined(known.map(([text, , most]) => most ?? text))]
  return { text, why: sentences(...known.map(([, why]) => why)), ...(most !== text && { most }) }
}
/** How hot it is, as a word of a note. */
export const heatOf = ({ fahrenheit }: Fleet) => (celsius: number): Word => [degrees(celsius, fahrenheit), '', degrees(100, fahrenheit)]
export type MaybeRow = readonly [name: string, value: string | null | undefined | false]
/** The rows whose value is known. */
export const knownOf = (rows: readonly MaybeRow[]): Row[] => rows.flatMap(([name, value]) => (value ? [{ name, value }] : []))
/** Them as a table, if there is any. */
export function table(rows: readonly MaybeRow[], title?: Note, long = false): Block[] {
  const known = knownOf(rows)
  return known.length ? [{ kind: 'table', ...(title && { title }), ...(long && { long }), rows: known }] : []
}

/** Readings are refreshed every minute at most: one older than this is told as old. */
const OLD_MS = 3 * 60_000
export const oldOf = (ageMs: number | null | undefined): Word | null =>
  ageMs && ageMs > OLD_MS ? [say('note.ago', { ago: lasting(ageMs) }), say('why.old', { ago: lasting(ageMs) }), ''] : null
/** Beside a GPU that is at rest. */
export const asleep = (): readonly [string, string] => [say('note.asleep'), say('why.asleep')]
/** In the place of a figure that a host gives, and has not given this time. */
export const notNow = (): Note => noteOf([say('note.notNow'), say('why.notNow')])

/** A round number at or a little over `value`, for the top of a graph. */
export function roundUp(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value))
  return ([1, 1.5, 2, 3, 4, 5, 6, 8].find((k) => k * power >= value * 0.999) ?? 10) * power
}

type Heading = { title: string; /** What explains it. */ why?: string | null | false; note?: Note }
type ChartOptions = Heading & {
  show?: (value: number) => string
  axis?: (value: number) => string
  /** The least the top of the graph stands for over its foot; 100, a percentage, when not given. */
  least?: number
  /** What the foot of the graph stands for, when it is not zero. */
  foot?: number
  limit?: number | null
  alarm?: boolean
  fills?: boolean
  now: number | null
  next?: Chart['next']
  charging?: Chart['charging']
  boundless?: boolean
  bothWays?: boolean
  sum?: Chart['sum']
  change?: Chart['change']
}

/** A series of a host with everything drawn around it, or null where it was never read. */
export function chartOf({ machine, fleet }: Pick<Host, 'machine' | 'fleet'>, name: SeriesName, options: ChartOptions): Chart | null {
  const series = seriesOf(machine, name)
  return series || typeof options.now === 'number' ? chart(name, series ?? NOTHING, fleet, options) : null
}

/** The same readings, `by` less. */
function lowered(series: Series, by: number): Series {
  const less = (values: Series['v']): Series['v'] => values.map((value) => (known(value) ? value - by : value))
  return { ...series, v: less(series.v), ...(series.high && { high: less(series.high) }), ...(series.low && { low: less(series.low) }) }
}

export function chart(id: string, read: Series, { period, now }: Fleet, options: ChartOptions): Chart {
  const { title, why, note = noteOf(), show: said = percent, axis: short = said, foot = 0, least, limit = null, alarm = false, fills = false, boundless = false, bothWays = false, next = null, charging, now: latest, sum, change } = options
  // It is drawn by how much each reading is over the foot, and says what it is.
  const series = foot ? lowered(read, foot) : read
  const current = latest === null ? null : latest - foot
  const show = (value: number): string => said(value + foot)
  const axis = (value: number): string => short(value + foot)
  const summary = summaryOf(series, period, now)
  const told = coveredOf(series, period, now)
  const { high = 0, low = 0 } = summary ?? {}
  const top = least === undefined ? 100 : roundUp(Math.max(least, high, current ?? 0, ...(bothWays ? [-low, -(current ?? 0)] : [])))
  const marks: Chart['marks'] = [
    { at: 100, text: axis(top) },
    { at: 50, text: bothWays ? '0' : axis(top / 2) },
    { at: 0, text: bothWays ? axis(top) : foot ? axis(0) : '0' }
  ]
  if (limit !== null) marks.splice(1, 0, { at: (limit / top) * 100, text: show(limit), strong: true })
  // Nothing is known of what a single reading comes to.
  const total = told && sum ? some(summaryOf(series, told, now), (all) => sum(all.sum)) : null
  const mean = summary && told ? show(summary.mean) : null
  return {
    id, title: noteOf([title, why || '']), note, series, top, limit, alarm, fills, boundless, bothWays, show, short: axis, marks, next, now: current, over: { from: now - period, to: now }, ...(charging && { charging }), ...(sum && { sum }), ...(change && { change }),
    figure: current === null ? null : { ...split(show(current)), red: alarm, most: boundless ? figure(longestTo(top)) : split(show(100)).value },
    range: summary && { low: show(low), mean, high: show(high) },
    extremes: summary ? knownOf([...extremesOf({ show, bothWays }, summary, mean), [say('block.inTime', { time: covered(told) }), !bothWays && total]]) : [],
    told, total
  }
}

/** The figures under a graph with their names: how far it got and when, and its average. */
export function extremesOf({ show, bothWays }: Pick<Chart, 'show' | 'bothWays'>, { high, highAt, low, lowAt }: Summary, mean: string | null): MaybeRow[] {
  if (bothWays) {
    return [
      [say('block.mostIn', { at: clock(highAt) }), high > 0 && show(high)],
      [say('block.mostOut', { at: clock(lowAt) }), low < 0 && show(low)],
      [say('block.average'), !(high > 0 && low < 0) && mean]
    ]
  }
  return [[say('block.highest', { at: clock(highAt) }), show(high)], [say('block.lowest', { at: clock(lowAt) }), show(low)], [say('block.average'), mean]]
}

/** Two series in one graph, and what tells each one; null without both, which would be half of one.
 *  With a `whole` they are drawn on its scale, and are over a limit when it is. */
export function pairOf(id: string, [first, second]: readonly [Chart | null, Chart | null], told: readonly [Told, Told], { title, why, note = noteOf(), whole = null, round = false }: Heading & { whole?: Chart | null; round?: boolean }): Pair | null {
  if (!first || !second) return null
  const scale = whole && { top: whole.top, limit: whole.limit, alarm: whole.alarm }
  const half = (chart: Chart, which: Told): Half => ({ ...chart, ...scale, mark: '', ...which })
  return { id, title: noteOf([title, why || '']), note, halves: [half(first, told[0]), half(second, told[1])], whole, round }
}

/** The component a graph is of, and its host: for its name to be of no other on the same page. */
export type Whose = { part: string; host: string }

/** How high a small graph is, on a card. */
const SMALL = 54
export const graph = (chart: Chart | null, height: number, onCard: { highest?: true } = {}): Block[] => (chart ? [{ kind: 'graph', chart, axes: true, height, ...onCard }] : [])
export const smallGraph = (chart: Chart | null): Block[] => (chart ? [{ kind: 'graph', chart, axes: false, height: SMALL }] : [])
export const pairGraph = (pair: Pair | null, { height = SMALL, ...onCard }: { height?: number; leads?: true; under?: 'now' | 'moved'; axes?: true; highest?: true } = {}): Block[] => (pair ? [{ kind: 'pair', pair, height, ...onCard }] : [])

/** What is being read off a drawing, in place of what is now: a figure and what goes beside it. */
export type Out = { figure: Figure; note: Note; battery?: Cell }

/** How high it got in the stretch being read, when that is not what it says. */
export function highOf({ value, peak }: Read, show: (value: number) => string): string | null {
  const high = value === null || peak === null ? null : show(peak)
  return high === null || high === show(value!) ? null : high
}

/** A graph's, in the stretch being read. */
export function readOff(chart: Chart, read: Read): Out {
  const high = highOf(read, chart.show)
  const note = high === null ? read.when : say('block.upTo', { span: read.when, value: high })
  return {
    figure: { ...split(valueOf(chart, read)), red: chart.limit !== null && read.value !== null && read.value >= chart.limit },
    note: noteOf(note),
    ...(chart.charging && { battery: { percent: read.value ?? 0, plugged: read.at !== null && isIn(chart.charging, read.at), low: false } })
  }
}

/** The series of a graph, in the order they are read in: the one that is a whole is the last. */
export const chartsOf = (drawn: Chart | Pair): Chart[] => ('halves' in drawn ? [...drawn.halves, ...(drawn.whole ? [drawn.whole] : [])] : [drawn])

/** What is said of the peaks over the bars of some graphs: what they are, where any of them can have some and was read
 *  in this time; only its room, while what was before is on its way; or nothing. */
export type Peaks = 'named' | 'awaited'
export function peaksOf({ peaks }: Look, charts: readonly Chart[]): Peaks | null {
  const all = peaks ? charts.filter(hasPeaks) : []
  if (all.some(({ range }) => range)) return 'named'
  return all.some(({ series }) => series.awaited) ? 'awaited' : null
}
/** Which graph of a panel says it: the first that has something to say, or will have it when what is on its way comes. */
export const highestIn = (look: Look, blocks: readonly PanelBlock[]): string | null => drawnIn(blocks).find((drawn) => peaksOf(look, chartsOf(drawn)))?.id ?? null

/** What a series is at as text: now, or in the stretch being read. */
export function valueOf(chart: Chart, read?: Read, how: 'show' | 'short' = 'show'): string {
  const value = read ? read.value : chart.now
  return value === null ? '–' : chart[how](value)
}

/** The figure of a graph of two series: their whole, or the first with the second beside it. */
export function leadOf({ halves, whole }: Pair, reads: readonly Read[] | null): Out {
  if (whole) return reads ? readOff(whole, reads[2]!) : { figure: whole.figure ?? split('–'), note: whole.note }
  const [first, second] = halves
  const figure = split(valueOf(first, reads?.[0]))
  return { figure: { ...figure, value: first.mark + figure.value }, note: noteOf(second.mark + valueOf(second, reads?.[1], 'short'), reads?.[0]!.when) }
}

/** For how long, in ms, the series of a graph have been read: as long as the one that has been for longest. */
export const longestOf = (been: readonly Pick<Been, 'told'>[]): number => Math.max(...been.map(({ told }) => told))
/** What time the totals of a pair are of, as text. */
export const timeOf = (pair: Pair): string | null => {
  const told = longestOf(chartsOf(pair))
  return told ? covered(told) : null
}

/** What the graph of a battery has at this moment and at this size, and the classes each thing is drawn
 *  with (charts.css). Nothing for any other. */
export function legendOf(chart: Chart, style: Style, width: number, period: number, now: number): { text: string; ink: string }[] {
  const { charging, next } = chart
  if (!charging) return []
  const drawn = divide(chart, style, width, period, now).slots.flatMap((slot) => (slot ? [isIn(charging, slot.at)] : []))
  return [
    ...(drawn.includes(false) ? [{ text: say('block.level'), ink: '' }] : []),
    ...(drawn.includes(true) ? [{ text: say('block.charging'), ink: 'charging' }] : []),
    ...(next ? [{ text: say('block.estimated'), ink: next.charging ? 'weak charging' : 'weak' }] : [])
  ]
}

/** The table under a graph of two series: a row for each and for their whole, with what it is at (now,
 *  or in the stretch being read) and what it has been, in all the time that is looked at or in the stretch that is
 *  `chosen`. A column of which nothing is known is left out, but not for a stretch alone: nothing moves for that. */
export type Sums = { heads: Column[]; rows: { chart: Chart; cells: string[] }[] }
type Column = { id: 'now' | 'low' | 'mean' | 'high' | 'total'; text: string }
type Cells = Column & { cells: (string | null | undefined)[] }
export function sumsOf(pair: Pair, reads: readonly Read[] | null, chosen: { been: readonly Been[]; counted: string } | null = null): Sums {
  const charts = chartsOf(pair)
  const always = columnsOf(charts, timeOf(pair) ?? '')
  const all = chosen ? columnsOf(chosen.been, chosen.counted) : always
  const known = all.filter(({ cells }, i) => cells.some(Boolean) || always[i]!.cells.some(Boolean))
  return {
    heads: [{ id: 'now', text: reads ? whenOf(reads) : say('block.nowTitle') }, ...known.map(({ id, text }) => ({ id, text }))],
    rows: charts.map((chart, i) => ({ chart, cells: [valueOf(chart, reads?.[i]), ...known.map(({ cells }) => cells[i] ?? '–')] }))
  }
}

/** What each of two series has been, and their whole where there is one, and what they have come to in this `time`. */
function columnsOf(been: readonly Been[], time: string): Cells[] {
  const longest = longestOf(been)
  /** Not of a whole that is known for less time than its parts: one of them can have been over all that is known of it. */
  const ranges = been.map(({ range, told }, i) => (i === 2 && told !== longest ? null : range))
  return [
    { id: 'low', text: say('block.low'), cells: ranges.map((range) => range?.low) },
    { id: 'mean', text: say('block.average'), cells: ranges.map((range) => range?.mean) },
    { id: 'high', text: say('block.high'), cells: ranges.map((range) => range?.high) },
    // What one came to in less time than another would not be of the time that is over it.
    { id: 'total', text: time, cells: been.map(({ total, told }) => (told === longest ? total : null)) }
  ]
}
