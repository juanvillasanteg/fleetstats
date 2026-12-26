<!-- A series in a card of its own: what it is, its graph, and its highest, lowest and average. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { readOff, type Chart } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import ChartArea from './ChartArea.svelte'
  import Title from './Title.svelte'

  type Props = { chart: Chart; height: number; host: string; look: Look; period: number; now: number }
  let { chart, height, host, look, period, now }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const { figure, note } = $derived(reads ? readOff(chart, reads[0]!) : chart)
</script>

<section class="card" data-graph={chart.id}>
  <Title title={chart.title} {note} {figure} />
  <ChartArea drawn={chart} axes {height} {host} {look} {period} {now} onread={(next) => (reads = next)} />
  {#if chart.range}
    {const { low, lowAt, mean, high, highAt } = $derived(chart.range)}
    <dl>
      <div><dt>{say('block.highest', { at: highAt })}</dt><dd>{high}</dd></div>
      <div><dt>{say('block.lowest', { at: lowAt })}</dt><dd>{low}</dd></div>
      {#if mean}<div><dt>{say('block.average')}</dt><dd>{mean}</dd></div>{/if}
    </dl>
  {/if}
</section>

<style>
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; margin-top: 7px; padding-top: 7px; border-top: 1px solid var(--hair); }
  dt { font-size: 11px; line-height: 15px; color: var(--muted); white-space: nowrap; }
  dd { font-weight: 600; line-height: 17px; white-space: nowrap; }
</style>
