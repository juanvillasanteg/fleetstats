<!-- A series in a card of its own, or with another of the same thing, and what more there is to tell of that. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Block, Whose } from '../../model/view.ts'
  import type { Stretches } from '../stretches.svelte.ts'
  import Graphed from './Graphed.svelte'
  import Readings from './Readings.svelte'

  type Props = { block: Extract<Block, { kind: 'graph' }>; stretches: Stretches; /** Which graph says what the peaks over its bars are. */ highest: string | null; whose: Whose; look: Look; period: number; now: number }
  let { block, highest, ...drawn }: Props = $props()
  const { chart, also, rows = [], height, brief } = $derived(block)
</script>

<section class="card" data-graph={also ? undefined : chart.id}>
  {#each also ? [chart, also] : [chart] as one (one.id)}
    <div class="graphed" data-graph={also && one.id}><Graphed chart={one} {height} {brief} highest={one.id === highest} {...drawn} /></div>
  {/each}
  {#if rows.length}<div class={['rows', !brief && 'after']}><Readings readings={rows} /></div>{/if}
</section>

<style>
  .graphed + .graphed { margin-top: 14px; }
  .rows { margin-top: 3px; }
  .after { margin-top: 7px; border-top: 1px solid var(--hair); }
</style>
