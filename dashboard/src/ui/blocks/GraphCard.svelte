<!-- A series in a card of its own: what it is, its graph, and its highest, lowest and average. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Chart, Out } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'

  type Props = { chart: Chart; height: number; host: string; look: Look; period: number; now: number }
  let { chart, height, host, look, period, now }: Props = $props()

  let out = $state.raw<Out | null>(null)
  const figure = $derived(out?.figure ?? chart.figure)
</script>

<section class="card" data-graph={chart.id}>
  <h2>
    {chart.title}<small class="cut">{out?.note ?? ''}</small>
    {#if figure}<b class={[figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  </h2>
  <ChartArea {chart} axes {height} {host} {look} {period} {now} onout={(read) => (out = read)} />
  {#if chart.summary.length}
    <dl>{#each chart.summary as { name, value }, i (i)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}</dl>
  {/if}
</section>

<style>
  h2 { min-height: 22px; margin-bottom: 9px; white-space: nowrap; }
  h2 > small { flex: 1; text-align: right; }
  b { font-size: 17px; line-height: 22px; letter-spacing: -.02em; }
  h2 b small { margin-left: 2px; font-weight: 500; letter-spacing: 0; }
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; margin-top: 11px; padding-top: 9px; border-top: 1px solid var(--hair); }
  dt { font-size: 11px; line-height: 15px; color: var(--muted); white-space: nowrap; }
  dd { font-weight: 600; line-height: 17px; white-space: nowrap; }
</style>
