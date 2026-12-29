<!-- The processor in a card of its own: its graph, with the programs' part and the system's where the host
     tells them apart, how each core is now, and the highest, lowest and average of it all. In a stretch that is
     chosen, each part is told by its average. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { chosenOf, heardOf, meansOf, partsIn, toldOver } from '../../model/stretch.ts'
  import { readOff, type LoadBlock, type Out, type Whose } from '../../model/view.ts'
  import type { Stretches } from '../stretches.svelte.ts'
  import ChartArea from './ChartArea.svelte'
  import CoresNow from './CoresNow.svelte'
  import Parts from './Parts.svelte'
  import Extremes from './Extremes.svelte'
  import Title from './Title.svelte'

  type Props = { block: LoadBlock; stretches: Stretches; /** It says what the peaks over its bars are. */ highest: boolean; whose: Whose; look: Look; period: number; now: number }
  let { block, stretches, highest, whose, look, period, now }: Props = $props()

  const { chart, pair, height, loads, groups } = $derived(block)
  let reads = $state.raw<Read[] | null>(null)
  /** The core being read, which goes in the same place. */
  let core = $state.raw<Out | null>(null)
  const chooser = $derived(stretches.of(chart.id))
  const chosen = $derived(chosenOf(pair ?? chart, chooser.stretch))
  const been = $derived(chosen && chosen.been.at(-1)!)
  const means = $derived(chosen && pair && meansOf(chosen, pair))
  const read = $derived(reads ? readOff(chart, reads.at(-1)!) : core)
  const { figure, note } = $derived(read ?? chart)
  const heard = $derived(chosen && been ? heardOf(chosen, [...been.extremes, ...(pair && means ? partsIn(pair, means) : [])]) : undefined)
</script>

<section class="card" data-graph={chart.id}>
  <Title title={chart.title} {note} {figure} chosen={toldOver(chosen, chooser.isHere)} read={read !== null} onclear={() => chooser.choose(null)} />
  <ChartArea drawn={pair ?? chart} axes {height} {whose} {look} {period} {now} highest={highest && !pair} onread={(next) => (reads = next)} {chooser} {heard} />
  {#if pair}<div class="parts"><Parts {pair} reads={reads ?? means} {look} {highest} /></div>{/if}
  {#if loads.length}<div class="cores"><CoresNow {loads} {groups} {look} numbered onout={(out) => (core = out)} /></div>{/if}
  <Extremes {chart} {been} />
</section>

<style>
  .card { container-type: inline-size; }
  .parts { margin-top: 8px; }
  .cores { margin-top: 10px; }
</style>
