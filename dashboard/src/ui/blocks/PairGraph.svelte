<!-- Two series in one small graph. Its figures are those of its card, or it has its own under it. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { leadOf, timeOf, valueOf, type Out, type Pair, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import Swatch from './Swatch.svelte'

  type Props = { pair: Pair; height: number; leads?: boolean; under?: 'now' | 'moved'; whose: Whose; look: Look; period: number; now: number; onout: (out: Out | null) => void }
  let { pair, height, leads, under, whose, look, period, now, onout }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const time = $derived(timeOf(pair))
  function read(next: Read[] | null): void {
    reads = next
    if (leads) onout(next && leadOf(pair, next))
  }
</script>

<ChartArea drawn={pair} axes={false} {height} {whose} {look} {period} {now} onread={read} />
{#if under === 'moved' && time}
  <ul>{#each pair.halves as half (half.id)}<li><Swatch {pair} {half} {look} /><span class="spoken">{`${half.title.text} `}</span><b>{half.total}</b></li>{/each}<li>{time}</li></ul>
{:else if under === 'now'}
  <ul>
    {#if reads && !leads}<li class="cut">{reads[0]!.when}</li>{/if}
    {#each pair.halves as half, i (half.id)}<li><Swatch {pair} {half} {look} />{#if half.mark}<span class="spoken">{`${half.title.text} `}</span>{:else}{`${half.title.text} `}{/if}<b>{valueOf(half, reads?.[i], 'short')}</b></li>{/each}
  </ul>
{/if}

<style>
  ul { list-style: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: -2px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  @container (max-width: 150px) { .cut { display: none; } }
  li > :global(em) { min-width: 0; }
  b { font-weight: 500; color: var(--fg); }
</style>
