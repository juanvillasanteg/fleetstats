<!-- A series with its name and its figure, and its highest, lowest and average unless it is `brief`. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { readOff, type Chart, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import Extremes from './Extremes.svelte'
  import Title from './Title.svelte'

  type Props = { chart: Chart; height: number; brief?: boolean; whose: Whose; look: Look; period: number; now: number }
  let { chart, height, brief = false, whose, look, period, now }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const { figure, note } = $derived(reads ? readOff(chart, reads[0]!) : chart)
</script>

<Title title={chart.title} named={chart.named} {note} {figure} />
<ChartArea drawn={chart} axes {height} {whose} {look} {period} {now} onread={(next) => (reads = next)} />
{#if !brief}<Extremes {chart} />{/if}
