<!-- A small graph in one style and one palette. In the colours of several components it is still one graph,
     drawn once in each and seen only where that one is. -->
<script lang="ts">
  import { lookOf, type Prefs } from '../../data/prefs.ts'
  import { DEMO, demoEdges, divideDemo } from '../../model/graph.ts'
  import type { Part } from '../../model/host.ts'
  import Graph from '../Graph.svelte'

  let { tones, style, colors, peaks }: { tones: readonly Part[] } & Pick<Prefs, 'style' | 'colors' | 'peaks'> = $props()
  const look = $derived(lookOf({ style, colors, peaks }))
  let box = $state.raw<DOMRectReadOnly>()
  const size = $derived({ width: box?.width ?? 0, height: box?.height ?? 0 })
  const divided = $derived(divideDemo(style, size.width, look.peaks))
  /** The mark of what is over the limit is a little larger than the graph, all around. */
  const OUT = -6
  const edges = $derived([OUT, ...demoEdges(tones.length, style, size.width), size.width - OUT])
</script>

<div class="sample" data-colors={colors} data-peaks={look.peaks || undefined} aria-hidden="true" bind:contentRect={box}>
  {#each tones as tone, i (tone)}
    <div class="tone tone-{tone}" style:clip-path="inset({OUT}px {size.width - edges[i + 1]!}px {OUT}px {edges[i]}px)"><Graph spec={DEMO} {look} {size} {divided} /></div>
  {/each}
</div>

<style>
  .sample { position: relative; height: 40px; }
  .sample > div { position: absolute; inset: 0; }
</style>
