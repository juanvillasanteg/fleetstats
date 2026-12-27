<!-- Where the graph of each core goes: in rows, and under its name each kind of core that has one. With
     nothing in them (no `cell`), only the room that they take, for the map to take the same. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { CoreGroup } from '../../model/view.ts'
  let { groups, cell }: { groups: readonly CoreGroup[]; cell?: Snippet<[core: number]> } = $props()

  const MANY = 16
  const count = $derived(groups.reduce((sum, group) => sum + group.count, 0))
</script>

{#each groups as { name, start, count: own } (start)}
  {#if name}<h3>{name}</h3>{/if}
  <ol class={[count > MANY && 'many', groups.length === 1 && 'only']}>
    {#each { length: own } as _, i (i)}<li>{@render cell?.(start + i)}</li>{/each}
  </ol>
{/each}

<style>
  h3 { margin: 10px 0 5px; font-size: 11px; font-weight: 400; color: var(--muted); }
  h3:first-child { margin-top: 0; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: minmax(36px, 1fr); gap: 8px 10px; font-size: 11px; line-height: 14px; }
  .many { grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 7px 6px; font-size: 10px; }
  /* A single row of graphs is taller, for the map of as many cores to have rows that can be seen. */
  .only { min-height: 62px; }
  li { display: flex; flex-direction: column; }
  @media (max-width: 350px) { ol { gap: 7px 8px; } .many { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
  @media (max-width: 270px) { ol { grid-template-columns: repeat(3, minmax(0, 1fr)); } .many { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
</style>
