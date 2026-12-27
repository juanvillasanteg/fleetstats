<!-- How the cores are laid out, whichever way they are seen: each kind of them under its name, if it has one,
     with a graph for each in rows (`cell`), or a map of them all (`map`) in the room that those graphs would
     take. Where there are too many for graphs (`crowded`), the maps are as tall as they need. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { CoreGroup } from '../../model/view.ts'
  type Props = { groups: readonly CoreGroup[]; cell?: Snippet<[core: number]>; map?: Snippet<[group: CoreGroup]>; crowded?: boolean }
  let { groups, cell, map, crowded = false }: Props = $props()

  const MANY = 16
  const count = $derived(groups.reduce((sum, group) => sum + group.count, 0))
</script>

{#each groups as group (group.start)}
  {#if group.name}<h3>{group.name}</h3>{/if}
  <div class="kind">
    {#if !crowded}
      <ol class={[count > MANY && 'many', map && 'room', group === groups.at(-1) && 'last', groups.length === 1 && 'only']}>
        {#each { length: group.count } as _, i (i)}<li>{@render cell?.(group.start + i)}</li>{/each}
      </ol>
    {/if}
    {@render map?.(group)}
  </div>
{/each}

<style>
  h3 { margin: 10px 0 5px; font-size: 11px; font-weight: 400; color: var(--muted); }
  h3:first-child { margin-top: 0; }
  .kind { display: grid; }
  .kind > :global(*) { grid-area: 1 / 1; min-width: 0; }
  .room { visibility: hidden; }
  ol { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 36px; gap: 8px 10px; font-size: 11px; line-height: 14px; }
  .many { grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 7px 6px; font-size: 10px; }
  /* The last map has the hours under it. With a single row of graphs its own rows could hardly be seen: there is
     room for the hours too, and where there is no other kind to look the same as, the graphs are taller. */
  .last { min-height: 53px; }
  .only { grid-auto-rows: minmax(36px, 1fr); min-height: 62px; }
  li { display: flex; flex-direction: column; }
  @media (max-width: 350px) { ol { gap: 7px 8px; } .many { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
  @media (max-width: 270px) { ol { grid-template-columns: repeat(3, minmax(0, 1fr)); } .many { grid-template-columns: repeat(5, minmax(0, 1fr)); } }
</style>
