<!-- A ring filled up to `full` (0 to 100), in red when it is over a limit. -->
<script lang="ts">
  let { full, size, heat = '', red = false }: { full: number; size: number; heat?: string; red?: boolean } = $props()
</script>

<svg class={['ring', heat, red && 'over']} viewBox="0 0 22 22" width={size} height={size} aria-hidden="true">
  <circle cx="11" cy="11" r="8.5" /><circle class="full" cx="11" cy="11" r="8.5" pathLength="100" stroke-dasharray="{full.toFixed(1)} 100" />
</svg>

<style>
  svg { flex: none; fill: none; stroke: var(--track); stroke-width: 3.5; transform: rotate(-90deg); }
  .full { stroke: var(--b1); }
  .over .full { stroke: var(--red); }
</style>
