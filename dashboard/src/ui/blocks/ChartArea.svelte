<!-- A series, or two in one graph, with its scale on the right, its hours below and what is to come:
     dotted to a limit, or lighter where the system says it. Only what has been can be read. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { divide, divideEstimate, estimatedUntil, HANGS_AT, hoursOf, type Read } from '../../model/graph.ts'
  import { chartsOf, legendOf, valueOf, type Chart, type Pair } from '../../model/view.ts'
  import { clock, inWords } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Graph from '../Graph.svelte'
  import Plot from '../Plot.svelte'

  type Props = { drawn: Chart | Pair; axes: boolean; height: number; host: string; look: Look; period: number; now: number; onread: (reads: Read[] | null) => void }
  let { drawn, axes, height, host, look, period, now, onread }: Props = $props()

  let width = $state(0)
  /** For what is to come. */
  let room = $state(0)
  const charts = $derived(chartsOf(drawn))
  /** The one its scale is of: the only one, or the whole of two. */
  const main = $derived(charts.at(-1)!)
  /** Whether the second of two hangs from the first, each with a scale of its own. */
  const hangs = $derived('halves' in drawn && !drawn.whole)
  const zero = (1 - HANGS_AT) * 100
  const { ahead, next } = $derived(main)
  const until = $derived(ahead?.at ?? (next && estimatedUntil(next, period, now)))
  /** How much of the width is for what has been. */
  const past = $derived(until ? (period / (period + until - now)) * 100 : 100)
  const estimate = $derived(next && divideEstimate(next, look.style, width, room, period, now))
  const legend = $derived(main.charging ? legendOf(main, divide(main, look.style, width, period, now)) : [])
  const current = $derived(main.series.v.at(-1) ?? 0)
  /** One too near the limit gives way to it. With one series hanging from another, the top of each. */
  const marks: Chart['marks'] = $derived(
    hangs
      ? [{ at: 100, text: charts[0]!.marks[0]!.text }, { at: zero, text: '0' }, { at: 0, text: charts[1]!.marks[0]!.text }]
      : main.marks.filter(({ at, strong }) => strong || !main.marks.some((other) => other.strong && (Math.abs(other.at - at) / 100) * height < 13))
  )
  const longest = $derived(marks.reduce((most, { text }) => (text.length > most.length ? text : most), ''))
  const hours = $derived(axes ? hoursOf(look.style, width, period, now) : [])
  const empty = $derived(charts.every(({ series }) => !series.t.length))
  function words(reads: Read[] | null): string {
    const known = (chart: Chart, i: number): string => {
      const read = reads?.[i]
      return (read ? read.value : chart.now) === null ? say('graph.none') : valueOf(chart, read)
    }
    const value = charts.length === 1 ? known(main, 0) : charts.map((chart, i) => `${chart.title.text} ${known(chart, i)}`).join(', ')
    if (reads) return value
    if (ahead) return `${value}. ${say('graph.ahead', { value: main.show(ahead.limit), at: clock(ahead.at) })}`
    return next ? `${value}. ${say('graph.estimated', { value: main.show(next.to), at: clock(next.at) })}` : value
  }
</script>

<div class={['chart', axes && 'axes']} style:--height="{height}px" style:--zero="{100 - zero}%">
  <div class={['area lines', hangs && 'hangs']}>
    <div class="past" style:width="{past}%" bind:clientWidth={width}>
      <Plot specs={charts} {look} {period} {now} label={say('graph.label', { part: drawn.title.text, host, time: inWords(period) })} {words} {onread} />
    </div>
    {#if main.limit !== null && axes}<i class="limit" style:bottom="{(main.limit / main.top) * 100}%"></i>{/if}
    {#if ahead}
      <svg class="ahead" style:width="{100 - past}%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 {100 - current}L100 {100 - ahead.limit}" /></svg>
    {/if}
    {#if estimate}
      <div class={['next weak estimated', next!.charging && 'charging']} style:width="{100 - past}%" bind:clientWidth={room}>
        <Graph spec={{ series: estimate.series, top: main.top, limit: null, alarm: false, fills: false }} look={{ ...look, heat: false }} divided={estimate} size={{ width: room, height }} />
      </div>
    {/if}
    {#if empty}<span class="empty">{say('graph.empty')}</span>{/if}
  </div>
  {#if axes}
    <div class="scale" aria-hidden="true"><b>{longest}</b>{#each marks as { at, text, strong } (at)}<span class={[strong && 'strong', at === 100 && 'top', at === 0 && 'bottom']} style:bottom="{at}%">{text}</span>{/each}</div>
    <div class="hours" aria-hidden="true">
      <div style:width="{past}%">{#each hours as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>
      {#if until}<em>{clock(until)}</em>{/if}
    </div>
  {:else if estimate}
    <div class="ends" aria-hidden="true"><span>{clock(now - period)}</span><span class="now" style:left="{past}%">{say('block.nowTitle')}</span><span>{clock(until!)}</span></div>
  {/if}
  {#if legend.length}<ul>{#each legend as { text, ink } (text)}<li><i class={ink}></i>{text}</li>{/each}</ul>{/if}
</div>

<style>
  .chart { display: grid; }
  .axes { grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .area { position: relative; height: var(--height); min-width: 0; }
  .hangs { background-position: top, 0 var(--zero), bottom; }
  .past { height: 100%; }
  .limit { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--muted); pointer-events: none; }
  .ahead { position: absolute; top: 0; right: 0; height: 100%; background: color-mix(in srgb, var(--fg) 4%, transparent); pointer-events: none; overflow: visible; }
  .ahead path { fill: none; stroke: var(--b0); stroke-width: 2; stroke-dasharray: .1 5; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  .next { position: absolute; top: 0; right: 0; height: 100%; pointer-events: none; }
  .ends { position: relative; }
  .now { position: absolute; translate: -50% 0; }
  ul { grid-column: 1 / -1; list-style: none; display: flex; flex-wrap: wrap; gap: 2px 14px; margin-top: 6px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  li { display: flex; align-items: center; gap: 5px; }
  i:not(.limit) { width: 8px; height: 8px; border-radius: 2.5px; background: var(--b1); }
  .empty { position: absolute; top: 50%; left: 50%; translate: -50% -50%; padding: 0 8px; background: var(--card); font-size: 11px; color: var(--muted); white-space: nowrap; pointer-events: none; }
  .scale { position: relative; min-width: 30px; font-size: 11px; line-height: 11px; color: var(--muted); }
  /* As wide as the longest thing it says. */
  .scale b { display: block; height: 0; overflow: hidden; font-weight: 400; white-space: nowrap; visibility: hidden; }
  .scale span { position: absolute; right: 0; transform: translateY(50%); white-space: nowrap; }
  .scale .top { transform: translateY(80%); }
  .scale .bottom { transform: none; }
  .scale .strong { color: var(--fg); }
  .hours { grid-column: 1; position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours div { position: relative; height: 100%; }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); white-space: nowrap; }
  .hours em { position: absolute; right: 0; top: 4px; font-style: normal; background: var(--card); padding-left: 4px; }
</style>
