<script lang="ts">
  import { ICONS, type IconName } from './icons.ts'
  let { name, size = 14 }: { name: IconName; size?: number } = $props()
</script>

<!-- The markup is this file's neighbour, never anything a host says. -->
<svg class="icon {name}" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">{@html ICONS[name]}</svg>

<style>
  svg { flex: none; display: block; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .right, .down { color: var(--muted); stroke-width: 2.4; }
</style>
