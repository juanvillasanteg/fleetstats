<!-- Small graphs in one style and one palette, side by side. -->
<script lang="ts">
  import { lookOf, type Prefs } from '../data/prefs.ts'
  import { divideDemo, type Toned } from '../model/graph.ts'
  import Graph from './Graph.svelte'

  let { of, style, colors }: { of: readonly Toned[] } & Pick<Prefs, 'style' | 'colors'> = $props()
  const look = $derived(lookOf({ style, colors }))
  /** All of them are as large as the first. */
  let box = $state.raw<DOMRectReadOnly>()
  const size = $derived({ width: box?.width ?? 0, height: box?.height ?? 0 })
</script>

<div class="sample" data-colors={colors} aria-hidden="true">
  {#each of as spec, i (i)}
    <div class="tone tone-{spec.tone}" bind:contentRect={null, (rect: DOMRectReadOnly) => { if (!i) box = rect }}><Graph {spec} {look} {size} divided={divideDemo(spec, style, size.width)} /></div>
  {/each}
</div>

<style>
  .sample { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 8px; height: 40px; }
  .sample > div { position: relative; min-width: 0; }
</style>
