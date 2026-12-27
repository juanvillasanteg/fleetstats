<!-- Graphs one under another, each with its name and its figure, or why there is none. While one is read it
     says of when, and what there was then. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { peaksOf, valueOf, type Chart, type Whose } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  import ChartArea from './ChartArea.svelte'
  import Highest from './Highest.svelte'

  type Props = { charts: readonly Chart[]; whose: Whose; look: Look; period: number; now: number }
  let { charts, whose, look, period, now }: Props = $props()

  const HEIGHT = 32
  const peaks = $derived(peaksOf(look, charts))
  /** What is being read off each. */
  const reads = $state<(Read | null)[]>([])
</script>

{#each charts as chart, i (chart.id)}
  {const read = $derived(reads[i])}
  <div class="row" data-graph={chart.id}>
    <h3><span>{chart.title.text}</span><small class="cut">{#if read}{read.when}{:else}<Hint note={chart.note} />{/if}</small>{#if read || chart.now !== null}<b>{valueOf(chart, read ?? undefined, 'short')}</b>{/if}</h3>
    <ChartArea drawn={chart} axes={false} height={HEIGHT} {whose} {look} {period} {now} keyed onread={(all) => (reads[i] = all && all[0]!)} />
  </div>
{/each}
{#if peaks}<div class="peaks"><Highest {peaks} /></div>{/if}

<style>
  .row { min-width: 0; }
  /* As far from the last of them as when it is of one. */
  .peaks { margin-top: -2px; }
  h3 { display: flex; align-items: baseline; gap: 6px; margin: 0 0 3px; font-size: 13px; font-weight: 400; line-height: 17px; }
  span { color: var(--muted); }
  small { flex: 1; }
  b { font-weight: 600; }
</style>
