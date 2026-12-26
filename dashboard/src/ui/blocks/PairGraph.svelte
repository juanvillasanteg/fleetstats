<!-- Two series in one graph on a card. Its figures are those of its card, or it has its own under it. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { leadOf, timeOf, type Out, type Pair, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import Parts from './Parts.svelte'
  import Swatch from './Swatch.svelte'

  type Props = { pair: Pair; height: number; leads?: boolean; under?: 'now' | 'moved'; axes?: boolean; whose: Whose; look: Look; period: number; now: number; onout: (out: Out | null) => void }
  let { pair, height, leads, under, axes = false, whose, look, period, now, onout }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const time = $derived(timeOf(pair))
  function read(next: Read[] | null): void {
    reads = next
    if (leads) onout(next && leadOf(pair, next))
  }
</script>

<ChartArea drawn={pair} {axes} {height} {whose} {look} {period} {now} onread={read} />
{#if under === 'moved' && time}
  <ul>{#each pair.halves as half (half.id)}<li><Swatch {pair} {half} {look} /><span class="spoken">{`${half.title.text} `}</span><b>{half.total}</b></li>{/each}<li>{time}</li></ul>
{:else if under === 'moved' && pair.halves[0].series.since === null}
  <!-- The room of what is on its way. -->
  <ul aria-hidden="true"><li>&nbsp;</li></ul>
{:else if under === 'now'}
  <Parts {pair} {reads} {look} timed={!leads} />
{/if}

<style>
  ul { list-style: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: -2px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  li > :global(em) { min-width: 0; }
  b { font-weight: 500; color: var(--fg); }
</style>
