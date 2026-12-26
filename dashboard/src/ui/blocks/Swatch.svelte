<!-- What tells one of the two series of a graph from the other: its colour, or its mark. -->
<script lang="ts">
  import type { Half, Pair } from '../../model/view.ts'
  let { pair, half }: { pair: Pair; half: Half } = $props()
</script>

{const second = $derived(half.id === pair.halves[1].id)}
{#if half.mark}
  <em class={['tone', `tone-${half.tone}`, second && 'second']} aria-hidden="true">{half.mark}</em>
{:else}
  <i class={['swatch tone', `tone-${half.tone}`, second && 'weak second']}></i>
{/if}

<style>
  em { display: inline-block; min-width: 10px; margin-right: 5px; font-style: normal; font-weight: 600; color: color-mix(in srgb, var(--tone) var(--marks), var(--muted)); }
  i { display: inline-block; margin-right: 6px; }
</style>
