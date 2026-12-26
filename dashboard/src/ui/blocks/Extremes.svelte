<!-- What a series has been: its highest and its lowest, each with when, its average and what it comes to. -->
<script lang="ts">
  import { covered } from '../../text/figures.ts'
  import type { Chart } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  let { chart }: { chart: Chart } = $props()
</script>

{#if chart.range}
  {const { low, lowAt, mean, high, highAt } = $derived(chart.range)}
  <dl class={[chart.total && 'four']}>
    <div><dt>{say('block.highest', { at: highAt })}</dt><dd>{high}</dd></div>
    <div><dt>{say('block.lowest', { at: lowAt })}</dt><dd>{low}</dd></div>
    {#if mean}<div><dt>{say('block.average')}</dt><dd>{mean}</dd></div>{/if}
    {#if chart.total}<div><dt>{say('block.inTime', { time: covered(chart.told) })}</dt><dd>{chart.total}</dd></div>{/if}
  </dl>
{:else if chart.series.since === null}
  <!-- The room of what is on its way. -->
  <dl aria-hidden="true"><div><dt>&nbsp;</dt><dd>&nbsp;</dd></div></dl>
{/if}

<style>
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; margin-top: 7px; padding-top: 7px; border-top: 1px solid var(--hair); }
  .four { grid-template-columns: repeat(4, auto); justify-content: space-between; }
  @media (max-width: 350px) { .four { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  dt { font-size: 11px; line-height: 15px; color: var(--muted); white-space: nowrap; }
  dd { font-weight: 600; line-height: 17px; white-space: nowrap; }
</style>
