<!-- A series in a card of its own: what it is, its graph, and its highest, lowest and average. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { readOff, type Chart, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import Extremes from './Extremes.svelte'
  import Title from './Title.svelte'

  type Props = { chart: Chart; height: number; whose: Whose; look: Look; period: number; now: number }
  let { chart, height, whose, look, period, now }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const { figure, note } = $derived(reads ? readOff(chart, reads[0]!) : chart)
</script>

<section class="card" data-graph={chart.id}>
  <Title title={chart.title} {note} {figure} />
  <ChartArea drawn={chart} axes {height} {whose} {look} {period} {now} onread={(next) => (reads = next)} />
  <Extremes {chart} />
</section>
