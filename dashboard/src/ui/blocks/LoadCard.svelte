<!-- The processor in a card of its own: its graph, with the programs' part and the system's where the host
     tells them apart, how each core is now, and the highest, lowest and average of it all. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { readOff, type LoadBlock, type Out, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import CoresNow from './CoresNow.svelte'
  import Parts from './Parts.svelte'
  import Extremes from './Extremes.svelte'
  import Title from './Title.svelte'

  type Props = { block: LoadBlock; whose: Whose; look: Look; period: number; now: number }
  let { block, whose, look, period, now }: Props = $props()

  const { chart, pair, height, loads, groups } = $derived(block)
  let reads = $state.raw<Read[] | null>(null)
  /** The core being read, which goes in the same place. */
  let core = $state.raw<Out | null>(null)
  const { figure, note } = $derived(reads ? readOff(chart, reads.at(-1)!) : (core ?? chart))
</script>

<section class="card" data-graph={chart.id}>
  <Title title={chart.title} {note} {figure} />
  <ChartArea drawn={pair ?? chart} axes {height} {whose} {look} {period} {now} keyed={pair !== null} onread={(next) => (reads = next)} />
  {#if pair}<div class="parts"><Parts {pair} {reads} {look} /></div>{/if}
  {#if loads.length}<div class="cores"><CoresNow {loads} {groups} {look} numbered onout={(out) => (core = out)} /></div>{/if}
  <Extremes {chart} />
</section>

<style>
  .card { container-type: inline-size; }
  .parts { margin-top: 8px; }
  .cores { margin-top: 10px; }
</style>
