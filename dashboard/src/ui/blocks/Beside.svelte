<!-- Graphs side by side, each with its name, its figure and what is read off it. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { readOff, type Chart, type Out, type Whose } from '../../model/view.ts'
  import Figures from '../Figures.svelte'
  import Hint from '../Hint.svelte'
  import ChartArea from './ChartArea.svelte'

  type Props = { charts: readonly Chart[]; whose: Whose; look: Look; period: number; now: number }
  let { charts, whose, look, period, now }: Props = $props()

  /** What is being read off each. */
  const outs = $state<(Out | null)[]>([])
</script>

<div class="beside">
  {#each charts as chart, i (chart.id)}
    {const { figure, note } = $derived(outs[i] ?? chart)}
    <div class="one" data-graph={chart.id}>
      <h3 class="cut"><Hint note={chart.title} /></h3>
      <Figures {figure} {note} reading={!!outs[i]} />
      <ChartArea drawn={chart} axes={false} height={54} {whose} {look} {period} {now} onread={(reads) => (outs[i] = reads && readOff(chart, reads[0]!))} />
    </div>
  {/each}
</div>

<style>
  .beside { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; }
  h3 { margin: 0; font-size: 11px; font-weight: 400; line-height: 14px; color: var(--muted); }
  .one { display: flex; flex-direction: column; min-width: 0; }
  .one > :global(.figures) { margin-bottom: 6px; }
  /* Both stand on the same line, however much is said over one. */
  .one > :global(.chart) { margin-top: auto; }
  @media (max-width: 350px) { .beside { gap: 14px; } }
</style>
