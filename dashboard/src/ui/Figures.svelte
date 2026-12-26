<!-- What something is at now, large, and a word or two beside it, or in its place. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Figure, Note } from '../model/view.ts'
  import Hint from './Hint.svelte'
  let { figure, note, children }: { figure: Figure | null; note: Note; children?: Snippet } = $props()
</script>

<div class="figures">
  {#if figure}<b class={['big', figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  {@render children?.()}
  <Hint {note} class="note cut" />
</div>

<style>
  .figures { display: flex; align-items: baseline; gap: 8px; min-width: 0; height: 30px; }
  .figures :global(.cell) { align-self: center; }
  .figures :global(.note) { flex: 1; font-size: 11px; line-height: 28px; color: var(--muted); }
</style>
