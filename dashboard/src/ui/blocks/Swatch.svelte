<!-- What tells one of the two series of a graph from the other: its colour, or its mark. -->
<script lang="ts">
  import type { Half, Pair } from '../../model/view.ts'
  import type { Look } from '../../charts/plan.ts'
  let { pair, half, look }: { pair: Pair; half: Half; look: Look } = $props()
  /** As in its graph (plan.ts): what has no most is all of one colour where that says how high it is. */
  const tone = $derived(look.heat && half.boundless ? 'flat' : `tone tone-${half.tone}`)
</script>

{const second = $derived(half.id === pair.halves[1].id)}
{#if half.mark}
  <em class={['tone', `tone-${half.tone}`, second && 'second']} aria-hidden="true">{half.mark}</em>
{:else}
  <i class={['swatch', tone, second && 'weak second']}></i>
{/if}

<style>
  em { display: inline-block; min-width: 10px; margin-right: 5px; font-style: normal; font-weight: 600; color: color-mix(in srgb, var(--tone) var(--marks), var(--muted)); }
  i { display: inline-block; margin-right: 6px; }
</style>
