<!-- A series drawn large, with its scale on the right, its hours below and what is to come, dotted. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { hoursOf, type Read } from '../../model/graph.ts'
  import { readOff, type Chart, type Out } from '../../model/view.ts'
  import { clock, inWords } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Plot from '../Plot.svelte'

  type Props = { chart: Chart; axes: boolean; height: number; host: string; look: Look; period: number; now: number; onout: (out: Out | null) => void }
  let { chart, axes, height, host, look, period, now, onout }: Props = $props()

  let width = $state(0)
  const ahead = $derived(chart.ahead)
  /** How much of the width is for what has been. */
  const past = $derived(ahead ? (period / (period + ahead.at - now)) * 100 : 100)
  const current = $derived(chart.series.v.at(-1) ?? 0)
  /** One too near the limit gives way to it. */
  const marks = $derived(chart.marks.filter(({ at, strong }) => strong || !chart.marks.some((other) => other.strong && (Math.abs(other.at - at) / 100) * height < 13)))
  const hours = $derived(axes ? hoursOf(look.style, width, period, now) : [])
  const empty = $derived(!chart.series.t.length)
  const words = (reads: Read[] | null): string => {
    if (!reads) return say('graph.now', { value: chart.figure ? `${chart.figure.value} ${chart.figure.unit}` : say('graph.none') })
    const { value, when } = reads[0]!
    return say('graph.then', { span: when, value: value === null ? say('graph.none') : chart.show(value) })
  }
</script>

<div class={['chart', axes && 'axes']} style:--height="{height}px">
  <div class="area lines">
    <div class="past" style:width="{past}%" bind:clientWidth={width}>
      <Plot specs={[chart]} {look} {period} {now} label={say('graph.label', { part: chart.title, host, time: inWords(period) })} {words} onread={(reads) => onout(reads && readOff(chart, reads[0]!))} />
    </div>
    {#if chart.limit !== null && axes}<i class="limit" style:bottom="{(chart.limit / chart.top) * 100}%"></i>{/if}
    {#if ahead}
      <svg class="ahead" style:width="{100 - past}%" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 {100 - current}L100 {100 - ahead.limit}" /></svg>
    {/if}
    {#if empty}<span class="empty">{say('graph.empty')}</span>{/if}
  </div>
  {#if axes}
    <div class="scale" aria-hidden="true">{#each marks as { at, text, strong } (at)}<span class={[strong && 'strong', at === 100 && 'top', at === 0 && 'bottom']} style:bottom="{at}%">{text}</span>{/each}</div>
    <div class="hours" aria-hidden="true">
      <div style:width="{past}%">{#each hours as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>
      {#if ahead}<em>{clock(ahead.at)}</em>{/if}
    </div>
  {/if}
</div>

<style>
  .chart { display: grid; }
  .axes { grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .area { position: relative; height: var(--height); min-width: 0; }
  .past { height: 100%; }
  .limit { position: absolute; left: 0; right: 0; border-top: 1px dashed var(--muted); pointer-events: none; }
  .ahead { position: absolute; top: 0; right: 0; height: 100%; background: color-mix(in srgb, var(--fg) 4%, transparent); pointer-events: none; overflow: visible; }
  .ahead path { fill: none; stroke: var(--b0); stroke-width: 2; stroke-dasharray: .1 5; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  .empty { position: absolute; top: 50%; left: 50%; translate: -50% -50%; padding: 0 8px; background: var(--card); font-size: 11px; color: var(--muted); white-space: nowrap; pointer-events: none; }
  .scale { position: relative; min-width: 30px; font-size: 11px; line-height: 11px; color: var(--muted); }
  .scale span { position: absolute; right: 0; transform: translateY(50%); white-space: nowrap; }
  .scale .top { transform: translateY(80%); }
  .scale .bottom { transform: none; }
  .scale .strong { color: var(--fg); }
  .hours { grid-column: 1; position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours div { position: relative; height: 100%; }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); white-space: nowrap; }
  .hours em { position: absolute; right: 0; top: 4px; font-style: normal; background: var(--card); padding-left: 4px; }
</style>
