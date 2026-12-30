// A host in one line of the overview: what is on its card, in little. It says every warning that the card does.
import { percent } from '../text/figures.ts'
import { figure, say } from '../text/index.ts'
import type { Battery, Card, Graph } from './host.ts'
import type { Note } from './view.ts'

type Part = Graph['part']
/** What it is told in, and as they go across. */
export const COLUMNS = ['gpu', 'cpu', 'memory'] as const satisfies readonly Part[]

/** What one of them is at now, as its graph (`short` too). `words`: all that there is to say of it. */
export type Cell = { part: Part; name: string; short: string; value: string; full: number; red: boolean; words: string }
export type Said = Note & { red: boolean }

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

function cellOf({ part, name, short, kind, now, red }: Graph, { how, metric }: Card): Cell | null {
  if (now === null) return null
  const what = [say('line.figure', { part: name, value: percent(now) }), kind].filter(Boolean).join(', ')
  // Of two over a limit, why it is so is told of the one that sets how the host is.
  const why = red && (metric === part ? how.why : say('line.over'))
  return { part, name, short, value: figure(Math.round(now)), full: now, red, words: why ? say('line.why', { what, why }) : what }
}

/** Why there are no bars. With readings of now there still can be a reason: how it is read is what has to be looked at. */
function saidOf({ live, how, aside, alarm, trouble }: Card, cells: readonly Cell[]): Said[] {
  if (!live) return [{ text: trouble?.text ?? how.text, why: how.why, red: alarm || trouble?.red === true }]
  if (!aside) return []
  const over = cells.filter(({ red }) => red).map(({ name, value, words }): Said => ({ text: say('line.figure', { part: name, value: say('unit.percent', { value }) }), why: words, red: true }))
  return [{ text: aside, why: how.why, red: trouble?.red === true }, ...over]
}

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
