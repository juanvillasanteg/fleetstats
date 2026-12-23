<!-- A tube filled up to `full` (0 to 100), with the range it has moved in behind, if given. -->
<script lang="ts">
  type Props = { full: number; heat?: string; red?: boolean; range?: { low: number; high: number } | null; tall?: boolean }
  let { full, heat = '', red = false, range = null, tall = false }: Props = $props()
  const within = $derived(Math.max(0, Math.min(100, full)))
</script>

<span class={['tube', heat, red && 'over', tall && 'tall']} aria-hidden="true">
  {#if range}<s style:left="{range.low.toFixed(1)}%" style:right="{(100 - range.high).toFixed(1)}%"></s>{/if}
  <i style:transform="translateX({(within - 100).toFixed(1)}%)"></i>
</span>

<style>
  .tube { position: relative; display: block; height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
  .tall { height: 14px; border-radius: 5px; }
  i { position: absolute; inset: 0; border-radius: inherit; background: var(--b1); }
  s { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: var(--b2); }
  .over i { background: var(--r1); }
</style>
