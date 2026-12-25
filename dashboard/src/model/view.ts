// What a host's page and the panels of its components are made of: cards and blocks, as data. The
// functions of parts/ choose them for each host, and ui/blocks/Block.svelte draws each kind.
import type { Spec } from '../charts/plan.ts'
import { NOTHING, type Series } from '../charts/slots.ts'
import type { Cores } from '../data/cores.ts'
import { clock, lasting, percent, split } from '../text/figures.ts'
import { say } from '../text/index.ts'
import type { MachineView } from '../../../src/model.ts'
import type { Age } from './coming.ts'
import { seriesOf, type Fleet, type SeriesName } from './fleet.ts'
import type { Read } from './graph.ts'
import { summaryOf, toldOf, type Forecast } from './history.ts'
import type { Processes, Weight } from './processes.ts'

/** Everything a card or a panel is worked out from. */
export type Host = {
  machine: MachineView
  fleet: Fleet
  /** A WSL whose Windows is in the fleet: the hardware is that computer's. */
  guest: boolean
  cores: Cores | null
  processes: Processes
  /** What its card of processes goes by: the person's choice. */
  by: 'cpu' | 'memory'
  /** For how long its first readings have been on their way, if they are. */
  coming: Age | null
}

/** The components that share a colour of the cool palette. */
export type Tone = 'cpu' | 'memory' | 'gpu' | 'rest'
export type Figure = { value: string; unit: string; red?: boolean }
export type Row = { name: string; value: string }

/** A graph with what is read off it. */
export type Chart = Spec & {
  id: string
  title: string
  /** What it is now; null when it is not known. */
  figure: Figure | null
  /** A value of the graph as text. */
  show(value: number): string
  /** The figures beside the graph: where, in % of its height, and what. */
  marks: { at: number; text: string; strong?: boolean }[]
  summary: Row[]
  /** Where it is heading, when it is worth drawing. */
  ahead: Forecast | null
}

export type Share = { name: string; value: number; text: string; kind: 'part' | 'rest' | 'free' }
export type Tube = { name: string; full: number; value: string; red?: boolean }
export type Chip = { name: string; celsius: number; value: string }

export type Block =
  | { kind: 'graph'; chart: Chart; /** With its hours and its scale. */ axes: boolean; height: number }
  | { kind: 'flow'; down: Chart; up: Chart }
  | { kind: 'coresNow'; loads: readonly number[]; groups: CoreGroup[] }
  | { kind: 'cores'; title: string; loads: readonly number[]; groups: CoreGroup[]; cores: Cores | null; note: string; about: string }
  | { kind: 'shares'; title: string | null; note: string; shares: Share[]; total: number; limit: number | null; full: number; about: string | null }
  | { kind: 'heaviest'; title: string | null; note: string; by: Weight; /** How many of them. */ count: number; processes: Processes; about: string | null }
  | { kind: 'levels'; rows: { word: string; range: string; share: number; time: string; red: boolean }[] }
  | { kind: 'cells'; title: string | null; note: string; count: number; used: number; full: number }
  | { kind: 'chips'; title: string | null; chips: Chip[]; large: boolean }
  | { kind: 'tubes'; title: string | null; note: string; tubes: Tube[] }
  | { kind: 'fill'; full: number; left: string; right: string; red: boolean; /** Little is what is bad. */ flip: boolean }
  | { kind: 'charge'; title: string; note: string; /** Minutes so far and to come. */ past: number; next: number; from: number; now: number; to: number; ends: string }
  | { kind: 'table'; rows: Row[] }
  | { kind: 'note'; text: string }

/** What only a panel has: every process, in a list with a state of its own. */
export type PanelBlock = Block | { kind: 'processes' }

export type CoreGroup = { name: string | null; start: number; count: number }

/** A component on the page of its host: how it is now. */
export type CardView = {
  figure: Figure | null
  /** Beside the figure. */
  note: string
  say: string
  blocks: Block[]
  /** A battery is drawn beside its figure too. */
  battery?: { percent: number; plugged: boolean; low: boolean }
}
/** A component on its own: how it is, and how it has been. */
export type PanelView = { say: string; blocks: PanelBlock[] }

/** What a component has to say of itself. */
export type PartView = {
  tone: Tone
  /** Its name on this host: a GPU's memory is not always its own. */
  name(host: Host): string
  /** Whether the host has it at all. What it has and could not be read is said, not hidden. */
  has(host: Host): boolean
  card(host: Host): CardView | null
  panel(host: Host): PanelView
}

/** What `show` makes of a reading, or null where there is none. */
export const some = <T, R>(value: T | null | undefined, show: (value: T) => R): R | null => (value === null || value === undefined ? null : show(value))
export const joined = (parts: readonly (string | null | undefined)[]): string => parts.filter(Boolean).join(' · ')
export const sentences = (...parts: readonly (string | null | undefined | false)[]): string => parts.filter(Boolean).join(' ')
/** The rows whose value is known. */
export const table = (rows: readonly (readonly [name: string, value: string | null | undefined])[]): Block => ({ kind: 'table', rows: rows.flatMap(([name, value]) => (value ? [{ name, value }] : [])) })
export const note = (text: string): Block => ({ kind: 'note', text })

/** Readings are refreshed every minute at most: one older than this is told as old. */
const OLD_MS = 3 * 60_000
export const oldNote = (ageMs: number | null | undefined): string | null => (ageMs && ageMs > OLD_MS ? say('say.old', { ago: lasting(ageMs) }) : null)

/** A round number at or a little over `value`, for the top of a graph. */
export function roundUp(value: number): number {
  const power = 10 ** Math.floor(Math.log10(value))
  return ([1, 1.5, 2, 3, 4, 5, 6, 8].find((k) => k * power >= value * 0.999) ?? 10) * power
}

type ChartOptions = {
  title: string
  show?: (value: number) => string
  axis?: (value: number) => string
  /** The least the top of the graph stands for; 100, a percentage, when not given. */
  least?: number
  limit?: number | null
  alarm?: boolean
  fills?: boolean
  now?: number | null
  ahead?: Forecast | null
}

/** A series of a host with everything drawn around it, or null where it was never read. */
export function chartOf(host: Host, name: SeriesName, options: ChartOptions): Chart | null {
  const series = seriesOf(host.machine, name)
  return series || typeof options.now === 'number' ? chart(name, series ?? NOTHING, host.fleet, options) : null
}

export function chart(id: string, series: Series, { period, now }: Fleet, options: ChartOptions): Chart {
  const { title, show = percent, axis = show, least, limit = null, alarm = false, fills = false, ahead = null } = options
  const summary = summaryOf(series, period, now)
  const current = options.now === undefined ? (series.v.at(-1) ?? null) : options.now
  const top = least === undefined ? 100 : roundUp(Math.max(least, summary?.high ?? 0, current ?? 0))
  const marks: Chart['marks'] = [
    { at: 100, text: axis(top) },
    { at: 50, text: axis(top / 2) },
    { at: 0, text: '0' }
  ]
  if (limit !== null) marks.splice(1, 0, { at: (limit / top) * 100, text: show(limit), strong: true })
  return {
    id, title, series, top, limit, alarm, fills, show, marks, ahead,
    figure: current === null ? null : { ...split(show(current)), red: alarm },
    summary: summary
      ? [
          { name: say('block.highest', { at: clock(summary.highAt) }), value: show(summary.high) },
          { name: say('block.lowest', { at: clock(summary.lowAt) }), value: show(summary.low) },
          ...(toldOf(series, period, now) ? [{ name: say('block.average'), value: show(summary.mean) }] : [])
        ]
      : []
  }
}

export const graph = (chart: Chart | null, height = 150): Block[] => (chart ? [{ kind: 'graph', chart, axes: true, height }] : [])
export const smallGraph = (chart: Chart | null): Block[] => (chart ? [{ kind: 'graph', chart, axes: false, height: 54 }] : [])

/** What is being read off a drawing, in place of what is now: a figure and what is said beside it. */
export type Out = { figure: Figure; note: string }

/** A graph's, in the stretch being read. */
export function readOff(chart: Chart, read: Read): Out {
  const figure = read.value === null ? { value: '–', unit: '' } : split(chart.show(read.value))
  const peak = read.peak === null || read.value === null || chart.fills ? null : chart.show(read.peak)
  const note = peak && peak !== chart.show(read.value!) ? say('block.upTo', { span: read.when, value: peak }) : read.when
  return { figure: { ...figure, red: chart.limit !== null && read.value !== null && read.value >= chart.limit }, note }
}
