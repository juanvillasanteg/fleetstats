<!-- A series, or two in one graph, with its scale on the right, its hours below and, lighter, what a battery
     will hold. Only what has been can be read and, in a panel, a stretch of it chosen. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Span } from '../../charts/slots.ts'
  import { addUp, divideEstimate, HANGS_AT, hangingMarks, hoursOf, type Read } from '../../model/graph.ts'
  import { chartsOf, legendOf, peaksOf, valueOf, type Chart, type Pair, type Row, type Whose } from '../../model/view.ts'
  import { clock, inLast } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Graph from '../Graph.svelte'
  import Plot from '../Plot.svelte'
  import Axes from './Axes.svelte'
  import Highest from './Highest.svelte'

  type Props = { drawn: Chart | Pair; axes: boolean; height: number; whose: Whose; look: Look; period: number; now: number; /** What the peaks are is told by whoever shows it. */ keyed?: boolean; onread: (reads: Read[] | null) => void; /** The stretch that is chosen, what is said of it to who does not see it, and its figures where they have no other place. */ stretch?: Span | null; heard?: string | undefined; figures?: readonly Row[] | null; onchoose?: (stretch: Span | null) => void }
  let { drawn, axes, height, whose, look, period, now, keyed = false, onread, stretch = null, heard, figures = null, onchoose }: Props = $props()

  let width = $state(0)
  const charts = $derived(chartsOf(drawn))
  /** The one its scale is of: the only one, or the whole of two. */
  const main = $derived(charts.at(-1)!)
  /** Whether the second of two hangs from the first, each with a scale of its own. */
  const hangs = $derived('halves' in drawn && !drawn.whole)
  const zero = (1 - HANGS_AT) * 100
  const { next } = $derived(main)
  const estimate = $derived(next && divideEstimate(next, main.top, look.style, width, period, now))
  const until = $derived(estimate?.divided.frame.end)
  /** What is to come has as much room as its time in what has been, which is `width` wide. */
  const share = $derived(until ? (until - now) / period : 0)
  const past = $derived(100 / (1 + share))
  const legend = $derived(legendOf(main, look.style, width, period, now))
  const peaks = $derived(keyed ? null : peaksOf(look, charts))
  /** One too near the limit gives way to it. With one series hanging from another, the top of each. */
  const marks: Chart['marks'] = $derived(
    hangs
      ? hangingMarks(charts[0]!.marks[0]!.text, charts[1]!.marks[0]!.text)
      : main.marks.filter(({ at, strong }) => strong || !main.marks.some((other) => other.strong && (Math.abs(other.at - at) / 100) * height < 13))
  )
  const hours = $derived(axes ? hoursOf(look.style, width, period, now, width * share) : [])
  const empty = $derived(charts.every(({ series }) => !series.t.length))
  const shown = (reads: Read[] | null): Read[] | null => (reads && 'halves' in drawn && drawn.round ? addUp(reads) : reads)
  function words(all: Read[] | null): string {
    const reads = shown(all)
    const known = (chart: Chart, i: number): string => {
      const read = reads?.[i]
      return (read ? read.value : chart.now) === null ? say('graph.none') : valueOf(chart, read)
    }
    const valueAt = (i: number): number | null => (reads ? reads[i]!.value : charts[i]!.now)
    // Of a total whose parts are not known, only that.
    const told = charts.flatMap((chart, i) => (charts.length > 2 && valueAt(2) !== null && valueAt(i) === null ? [] : [`${chart.title.text} ${known(chart, i)}`]))
    const value = charts.length === 1 ? known(main, 0) : told.join(', ')
    if (reads) return value
    return next ? `${value}. ${say('graph.estimated', { value: main.show(next.to), at: clock(next.at) })}` : value
  }
</script>

<div class={['chart', axes && 'axes']} style:--height="{height}px" style:--zero="{100 - zero}%">
  <div class={['area lines', hangs && 'hangs']}>
    <div class="past" style:width="{past}%" bind:clientWidth={width}>
      <Plot specs={charts} {look} {period} {now} label={say('graph.label.one', { ...whose, graph: main.spoken ?? drawn.title.text, time: inLast(period) })} {words} onread={(reads) => onread(shown(reads))} {stretch} {heard} {onchoose} />
    </div>
    {#if main.limit !== null && axes}<i class="limit" style:bottom="{(main.limit / main.top) * 100}%"></i>{/if}
    {#if estimate}
      <div class={['estimated weak', stretch && 'far']} style:width="{100 - past}%"><Graph spec={estimate.spec} {look} divided={estimate.divided} size={{ width: width * share, height }} /></div>
    {/if}
    {#if empty}<span class="empty">{say('graph.empty')}</span>{/if}
  </div>
  {#if axes}
    <Axes {marks} times={hours} width={past} end={until ? clock(until) : ''} {figures} />
  {:else if estimate}
    <div class="ends" aria-hidden="true"><span>{clock(now - period)}</span><span class="now" style:--at="{past}%">{say('block.nowTitle')}</span><span>{clock(until!)}</span></div>
  {/if}
  {#if legend.length}<ul>{#each legend as { text, ink } (text)}<li><i class={['swatch', ink]}></i>{text}</li>{/each}</ul>{/if}
  {#if peaks}<div class="peaks"><Highest {peaks} /></div>{/if}
</div>

<style>
  .chart { display: grid; }
  .axes { grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .area { position: relative; height: var(--height); min-width: 0; }
  .hangs { background-position: top, 0 var(--zero), bottom; }
  .past { height: 100%; }
  .limit { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--muted); pointer-events: none; }
  .estimated { position: absolute; top: 0; right: 0; height: 100%; pointer-events: none; }
  .ends { position: relative; }
  /* The hour at the end has its room, however little there is to come. */
  .now { position: absolute; left: min(var(--at), 100% - 50px); translate: -50% 0; }
  ul { grid-column: 1 / -1; list-style: none; display: flex; flex-wrap: wrap; gap: 2px 14px; margin-top: 6px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  .peaks { grid-column: 1 / -1; margin-top: 6px; }
  li { display: flex; align-items: center; gap: 5px; }
  .empty { position: absolute; top: 50%; left: 50%; translate: -50% -50%; padding: 0 8px; background: var(--card); font-size: 11px; color: var(--muted); white-space: nowrap; pointer-events: none; }
</style>
