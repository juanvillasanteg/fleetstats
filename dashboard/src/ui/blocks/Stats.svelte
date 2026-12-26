<!-- Figures with no graph, side by side: an icon, the figure and what it is. -->
<script lang="ts">
  import type { Stat } from '../../model/view.ts'
  import Icon from '../Icon.svelte'
  let { stats }: { stats: readonly Stat[] } = $props()
</script>

<ul>
  {#each stats as { icon, value, name } (icon)}<li><Icon name={icon} size={16} /><b>{value}</b><span>{name}</span></li>{/each}
</ul>

<style>
  ul { list-style: none; display: flex; justify-content: space-around; gap: 6px; padding: 5px 0 3px; }
  li { display: grid; justify-items: center; min-width: 0; text-align: center; white-space: nowrap; }
  li > :global(.icon) { margin-bottom: 4px; color: var(--muted); }
  b { font-size: 17px; line-height: 22px; letter-spacing: -.02em; }
  span { font-size: 11px; line-height: 14px; color: var(--muted); }
</style>
