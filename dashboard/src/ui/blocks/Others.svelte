<!-- The others there are of what a card tells of, in a line each, under the name of the first. Where there is room for
     two in a row, they go so. -->
<script lang="ts">
  import type { OtherRow } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  let { first, rows }: { first: string; rows: readonly OtherRow[] } = $props()
</script>

<div>
  <p class="muted cut">{first}</p>
  <ul class={[rows.length > 3 && 'many']}>
    {#each rows as { name, value, quiet }, i (i)}<li><span class="cut">{name}</span><Hint note={value} class={quiet ? 'muted' : 'figure'} /></li>{/each}
  </ul>
</div>

<style>
  p { font-size: 11px; line-height: 14px; }
  ul { list-style: none; display: grid; gap: 5px 20px; margin-top: 9px; padding-top: 9px; border-top: 1px solid var(--hair); }
  li { display: flex; justify-content: space-between; gap: 10px; min-width: 0; line-height: 17px; }
  li > :global(.figure) { font-weight: 600; }
  @container (min-width: 300px) { .many { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
