<!-- What each of the two series of a graph is at, now or in the stretch being read, or how much it has come
     to, beside what tells it from the other. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { timeOf, valueOf, type Pair } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  import Swatch from './Swatch.svelte'

  type Props = { pair: Pair; reads: readonly Read[] | null; look: Look; /** Whether they say of when it is. */ timed?: boolean; /** What they have come to, and in how long. */ moved?: boolean }
  let { pair, reads, look, timed = false, moved = false }: Props = $props()

  const time = $derived(moved ? timeOf(pair) : null)
</script>

{#if !moved || time}
  <ul class={[pair.round && 'close']}>
    {#if reads && timed}<li class="cut">{reads[0]!.when}</li>{/if}
    {#each pair.halves as half, i (half.id)}<li><Swatch {pair} {half} {look} at={reads?.[2]?.value ?? pair.whole?.now} />{#if half.mark}<span class="spoken">{`${half.title.text} `}</span>{:else}<Hint note={half.title} />{' '}{/if}<b>{moved ? (half.total ?? '–') : valueOf(half, reads?.[i], 'short')}</b></li>{/each}
    {#if time}<li>{time}</li>{/if}
  </ul>
{:else if pair.halves[0].series.awaited}
  <!-- The room of what is on its way. -->
  <ul aria-hidden="true"><li>&nbsp;</li></ul>
{/if}

<style>
  ul { list-style: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; margin-top: -2px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  .close { justify-content: flex-start; gap: 2px 16px; }
  @container (max-width: 150px) { .cut { display: none; } }
  li > :global(em) { min-width: 0; }
  b { font-weight: 500; color: var(--fg); }
</style>
