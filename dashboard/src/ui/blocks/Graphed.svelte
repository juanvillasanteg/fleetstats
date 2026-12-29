<!-- A series with its name and its figure, and its highest, lowest and average unless it is `brief`: that has only those of
     the stretch that is chosen, in the place of its hours. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { brieflyOf, chosenOf, heardOf, toldOver } from '../../model/stretch.ts'
  import { readOff, type Chart, type Whose } from '../../model/view.ts'
  import type { Stretches } from '../stretches.svelte.ts'
  import ChartArea from './ChartArea.svelte'
  import Extremes from './Extremes.svelte'
  import Title from './Title.svelte'

  type Props = { chart: Chart; height: number; brief?: boolean; stretches: Stretches; /** It says what the peaks over its bars are. */ highest: boolean; whose: Whose; look: Look; period: number; now: number }
  let { chart, height, brief = false, stretches, highest, whose, look, period, now }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const chooser = $derived(stretches.of(chart.id))
  const chosen = $derived(chosenOf(chart, chooser.stretch))
  const been = $derived(chosen && chosen.been[0]!)
  const { figure, note } = $derived(reads ? readOff(chart, reads[0]!) : chart)
</script>

<Title title={chart.title} named={chart.named} {note} {figure} chosen={toldOver(chosen, chooser.isHere)} read={reads !== null} onclear={() => chooser.choose(null)} />
<ChartArea drawn={chart} axes {height} {highest} {whose} {look} {period} {now} onread={(next) => (reads = next)} {chooser} heard={chosen && been ? heardOf(chosen, been.extremes) : undefined} figures={brief && been ? brieflyOf(been) : null} />
{#if !brief}<Extremes {chart} {been} />{/if}
