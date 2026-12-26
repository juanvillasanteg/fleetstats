<!-- A tube filled up to `full` (0 to 100). -->
<script lang="ts">
  let { full, heat = '', tall = false }: { full: number; heat?: string; tall?: boolean } = $props()
  const within = $derived(Math.max(0, Math.min(100, full)))
</script>

<span class={['tube', heat, tall && 'tall']} aria-hidden="true">
  <i style:transform="translateX({(within - 100).toFixed(1)}%)"></i>
</span>

<style>
  .tube { position: relative; display: block; height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
  .tall { height: 14px; border-radius: 5px; }
  i { position: absolute; inset: 0; border-radius: inherit; background: var(--b1); }
</style>
