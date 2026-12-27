<!-- What each of the two series of a graph is at, now or in the stretch being read, or how much it has come
     to, beside what tells it from the other. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { chartsOf, peaksOf, timeOf, valueOf, type Pair } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  import Highest from './Highest.svelte'
  import Swatch from './Swatch.svelte'

  type Props = { pair: Pair; reads: readonly Read[] | null; look: Look; /** Whether they say of when it is. */ timed?: boolean; /** What they have come to, and in how long. */ moved?: boolean }
  let { pair, reads, look, timed = false, moved = false }: Props = $props()

  const time = $derived(moved ? timeOf(pair) : null)
  const isTold = $derived(!moved || time !== null)
  /** What is on its way has the room that it will take. */
  const isAwaited = $derived(!isTold && pair.halves[0].series.awaited)
  const peaks = $derived(peaksOf(look, chartsOf(pair)))
</script>

{#if isTold || isAwaited || peaks}
  <ul class={[pair.round ? 'close' : !pair.halves[0].mark && 'names', timed && 'timed', moved && 'moved']} aria-hidden={!isTold || undefined}>
    {#if reads && timed}<li class="when">{#each reads[0]!.when.split(/(?=-)/) as part (part)}<span>{part}</span>{/each}</li>{/if}
    {#if isTold || isAwaited}
      {#each pair.halves as half, i (half.id)}<li class="amount">{#if isTold}<Swatch {pair} {half} {look} at={reads?.[2]?.value ?? pair.whole?.now} />{#if half.mark}<span class="spoken">{`${half.title.text} `}</span>{:else}<Hint note={half.title} />{' '}{/if}<b>{moved ? (half.total ?? '–') : valueOf(half, reads?.[i], 'short')}</b>{:else}&nbsp;{/if}</li>{/each}
      {#if moved}<li>{time ?? '\u00a0'}</li>{/if}
    {/if}
    {#if peaks}<li class="peaks" aria-hidden="true"><Highest {peaks} /></li>{/if}
  </ul>
{/if}

<style>
  /* What there is in each line goes by the width of the card, and not by how long the figures are just now: the card is
     always as tall, also while its graph is read. Each of these widths is what the longest take. */
  ul { list-style: none; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 4px; margin-top: -2px; font-size: 11px; line-height: 14px; color: var(--muted); white-space: nowrap; }
  .close { justify-content: flex-start; column-gap: 16px; }
  .close .peaks { margin-left: auto; }
  /* With no room for all of the time, there is when it starts: the rest goes to a line that is not seen. */
  .timed { column-gap: 1px; }
  .when { flex: 1 1 0; min-width: min-content; max-width: max-content; display: flex; flex-wrap: wrap; height: 14px; overflow: hidden; }
  @container (max-width: 121px) or (159px < width <= 183px) { .when span + span { display: none; } }
  @container (max-width: 225px) { .peaks { flex-basis: 100%; } }
  @container (max-width: 159px) {
    /* One under the other, with the time beside the first, and the peaks beside the second. */
    .timed { display: grid; grid-template-columns: auto auto; column-gap: 0; }
    .timed .amount { grid-column: 1; }
    .timed .when { grid-area: 1 / 2; justify-self: end; }
    .timed .peaks { grid-area: 2 / 2; justify-self: end; }
  }
  @container (114px < width <= 156px) {
    /* The time goes under both, and the peaks beside it. */
    .moved .amount { flex: 1 0 45%; }
    .moved .amount + .amount { text-align: right; }
    .moved .peaks { flex-basis: auto; }
  }
  @container (max-width: 151px) { .names .amount { flex-basis: 100%; } }
  @container (max-width: 114px) {
    .amount { flex-basis: 100%; }
    .moved .amount + .amount { flex-basis: auto; }
    .timed .peaks { grid-area: 3 / 1; justify-self: start; }
  }
  li > :global(em) { min-width: 0; }
  b { font-weight: 500; color: var(--fg); }
</style>
