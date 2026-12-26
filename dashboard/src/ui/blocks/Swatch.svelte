<!-- What tells one of the two series of a graph from the other: its colour, or its mark. -->
<script lang="ts">
  import type { Half, Pair } from '../../model/view.ts'
  let { pair, half }: { pair: Pair; half: Half } = $props()
</script>

{#if half.mark}<em aria-hidden="true">{half.mark}</em>{:else}<i class={['tone', `tone-${half.tone}`, half.id === pair.halves[1].id && 'second']}></i>{/if}

<style>
  em { display: inline-block; min-width: 10px; margin-right: 5px; font-style: normal; font-weight: 600; color: var(--muted); }
  i { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 2.5px; background: var(--b1); }
</style>
