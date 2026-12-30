// A host in one line of the overview: what is on its card, in little. It says every warning that the card does.
import { percent } from '../text/figures.ts'
import { figure, say } from '../text/index.ts'
import type { Battery, Card, Graph } from './host.ts'

type Part = Graph['part']
/** What it is told in, and as they go across. */
export const COLUMNS = ['gpu', 'cpu', 'memory'] as const satisfies readonly Part[]

/** What one of them is at now, as its graph (`short` and `estimated` too). `words`: all that there is to say of it. */
export type Cell = { part: Part; name: string; short: string; value: string; full: number; red: boolean; estimated: boolean; words: string }
/** `words`: the same with the reason, for whoever points at it. */
export type Said = { text: string; words: string; red: boolean }

export type Line = {
  /** Only what is known now. */
  cells: Cell[]
  /** In the place of them: that it is off or on its way, that they are not of now, or what is wrong with how it is read. */
  said: Said[]
  /** The room there is in the disk that has the least, of those that are nearly full; in `words`, that of each. */
  disk: { size: string; full: number; words: string } | null
  /** Only one that is low. */
  battery: Battery | null
  /** All of it, for a screen reader. */
  spoken: string
}

const withReason = (what: string, why: string): string => (why ? say('line.why', { what, why }) : what)

type Read = Pick<Graph, 'part' | 'name' | 'short' | 'kind' | 'estimated' | 'now' | 'red'>
function cellOf({ part, name, short, kind, estimated, now, red }: Read, { why: reason, metric }: Pick<Card, 'why' | 'metric'>): Cell | null {
  if (now === null) return null
  const what = [say('line.figure', { part: name, value: percent(now) }), kind].filter(Boolean).join(', ')
  // Of two over a limit, why it is so is told of the one that sets how the host is.
  const why = red ? (metric === part ? reason : say('line.over')) : ''
  const value = figure(Math.round(now))
  return { part, name, short, value: estimated ? say('line.estimated', { value }) : value, full: now, red, estimated, words: withReason(what, why) }
}

/** Why there are no bars. With readings of now there still can be a reason: how it is read is what has to be looked at. */
function saidOf({ live, how, aside, alarm, trouble }: Card, cells: readonly Cell[]): Said[] {
  // The reason of something wrong with how it is read says that too.
  const saying = (text: string, red: boolean): Said => ({ text, words: trouble ? how.why : withReason(text, how.why), red })
  if (!live) return [saying(trouble?.text ?? how.text, alarm || trouble?.red === true)]
  if (!aside) return []
  const over = cells.filter(({ red }) => red).map(({ name, value, words }): Said => ({ text: say('line.figure', { part: name, value: say('unit.percent', { value }) }), words, red: true }))
  return [saying(aside, trouble?.red === true), ...over]
}

/** What two of them would be at, for the samples of the settings. */
export const demoCells = (): Cell[] =>
  ([['cpu', say('part.cpu'), say('part.cpu'), 34], ['memory', say('part.memory'), say('part.memory.short'), 61]] as const)
    .map(([part, name, short, now]) => cellOf({ part, name, short, now, kind: null, estimated: false, red: false }, { why: '', metric: null })!)

export function lineOf(card: Card): Line {
  const known = COLUMNS.flatMap((part) => card.graphs.filter((graph) => graph.part === part)).map((graph) => cellOf(graph, card)).filter((cell) => cell !== null)
  const said = saidOf(card, known)
  const cells = said.length ? [] : known
  const [least] = card.low
  const disk = least ? { size: least.size, full: least.full, words: card.low.map(({ name, value }) => say('line.disk', { disk: name, room: value })).join(', ') } : null
  const battery = card.battery?.low ? card.battery : null
  const spoken = [
    card.alarm && card.live && card.how.text,
    ...said.map(({ text }) => text),
    ...cells.map(({ words }) => words),
    disk?.words,
    battery && say('line.figure', { part: say('part.battery'), value: percent(battery.percent) }),
    battery?.words
  ].filter(Boolean).join(', ')
  return { cells, said, disk, battery, spoken }
}
