<!-- A few small graphs of a host, in one style and one palette. -->
<script lang="ts">
  import { lookOf, type Prefs } from '../data/prefs.ts'
  import { DEMO, divideDemo } from '../model/graph.ts'
  import Layers from './Layers.svelte'

  let { style, colors }: Pick<Prefs, 'style' | 'colors'> = $props()
  const look = $derived(lookOf({ style, colors }))
  const boxes = $state<DOMRectReadOnly[]>([])
</script>

<div class="sample" data-colors={colors} aria-hidden="true">
  {#each DEMO as specs, i (i)}
    {const size = $derived({ width: boxes[i]?.width ?? 0, height: boxes[i]?.height ?? 0 })}
    <div bind:contentRect={boxes[i]}><Layers {specs} {look} {size} divided={specs.map((spec) => divideDemo(spec, style, size.width))} /></div>
  {/each}
</div>

<style>
  .sample { display: grid; grid-template-columns: 2fr 1fr 1fr; gap: 6px; height: 40px; }
  .sample > div { position: relative; min-width: 0; }
</style>
