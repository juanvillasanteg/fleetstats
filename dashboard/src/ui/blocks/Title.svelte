<!-- Over what is in a card of its own in a panel: what it is, a word or two of it and its figure. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Figure, Note } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  let { title, note, figure = null, children }: { title: Note; note?: Note; figure?: Figure | null; children?: Snippet } = $props()
</script>

<h2>
  <Hint note={title} /><small class="cut">{#if note}<Hint {note} />{/if}</small>
  {#if figure}<b class={[figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  {@render children?.()}
</h2>

<style>
  h2 { display: flex; align-items: center; gap: 8px; min-height: 22px; margin-bottom: 9px; line-height: 18px; white-space: nowrap; }
  h2 > small { flex: 1; text-align: right; }
  b { font-size: 17px; line-height: 22px; letter-spacing: -.02em; }
  b small { margin-left: 2px; font-weight: 500; letter-spacing: 0; }
</style>
