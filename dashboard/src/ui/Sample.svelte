<!-- A small graph that ends over its limit, in one style and one palette. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { Colors } from '../data/prefs.ts'
  import { DEMO, divideDemo } from '../model/graph.ts'
  import Graph from './Graph.svelte'

  let { look, colors }: { look: Look; colors: Colors } = $props()
  let box = $state.raw<DOMRectReadOnly>()
  const size = $derived({ width: box?.width ?? 0, height: box?.height ?? 0 })
</script>

<div data-colors={colors}>
  <div class="inside sample" bind:contentRect={box}><div class="tone tone-cpu"><Graph spec={DEMO} {look} {size} divided={divideDemo(look.style, size.width)} /></div></div>
</div>

<style>
  .sample { position: relative; height: 40px; }
</style>
