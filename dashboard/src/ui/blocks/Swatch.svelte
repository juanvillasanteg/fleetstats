<!-- What tells one of the two series of a graph from the other: its colour, or its mark. `at` is what they
     come to, now or in the stretch being read. -->
<script lang="ts">
  import type { Half, Pair } from '../../model/view.ts'
  import { heatOf, type Look } from '../../charts/plan.ts'
  let { pair, half, look, at = pair.whole?.now }: { pair: Pair; half: Half; look: Look; at?: number | null } = $props()
  /** As in its graph (plan.ts), where the colour says how high it is: what has no most is all of one. */
  const height = $derived(half.boundless ? 'flat' : heatOf(((at ?? 0) / half.top) * 100, look))
  const tone = $derived(look.heat ? height : `tone tone-${half.tone}`)
</script>

{const second = $derived(half.id === pair.halves[1].id)}
{#if half.mark}
  <em class={['tone', `tone-${half.tone}`, second && 'second']} aria-hidden="true">{half.mark}</em>
{:else}
  <i class={['swatch', tone, second && 'weak second', half.tone === pair.halves[0].tone && 'same']}></i>
{/if}

<style>
  em { display: inline-block; min-width: 10px; margin-right: 5px; font-style: normal; font-weight: 600; color: color-mix(in srgb, var(--tone) var(--marks), var(--muted)); }
  i { display: inline-block; margin-right: 6px; }
</style>
