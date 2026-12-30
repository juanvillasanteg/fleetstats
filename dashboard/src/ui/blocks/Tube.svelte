<!-- A tube filled up to `full` (0 to 100), in red when it is over a limit. -->
<script lang="ts">
  let { full, heat = '', tall = false, red = false, estimated = false, least = 0 }: { full: number; heat?: string; tall?: boolean; red?: boolean; /** It is not measured. */ estimated?: boolean; /** What is always seen of it, in px. */ least?: number } = $props()
  /** Of an estimate, as much within its edge. */
  const seen = $derived(estimated ? least + 2 : least)
  const within = $derived(Math.max(0, Math.min(100, full)))
</script>

<span class={['tube', heat, tall && 'tall', red && 'over', estimated && 'estimated']} aria-hidden="true">
  <i style:transform="translateX(max({seen}px - 100%, {(within - 100).toFixed(1)}%))"></i>
</span>

<style>
  .tube { position: relative; display: block; height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
  .tall { height: 14px; border-radius: 5px; }
  i { position: absolute; inset: 0; border-radius: inherit; background: var(--b1); }
  .over i { background: var(--red); }
  /* Weaker, as an estimate in a graph. In some palettes that is nearly as light as what is left, so its edge stays. */
  .estimated i { border: 1px solid var(--b1); background: color-mix(in srgb, var(--b1) 40%, var(--card)); }
</style>
