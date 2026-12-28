<!-- What a series has been: its highest and its lowest, each with when, its average and what it comes to; or the same of the
     stretch of it that is chosen, in as much room. -->
<script lang="ts">
  import type { Been, Chart } from '../../model/view.ts'
  let { chart, been = null }: { chart: Chart; been?: Been | null } = $props()

  const rows = $derived((been ?? chart).extremes)
  /** All of the graph has a line of them: with little room a stretch has no second one, and those that are spare go. */
  const isLine = $derived(chart.extremes.length <= 3)
</script>

{#if chart.extremes.length}
  <dl class={[rows.length > 3 && 'four', isLine && 'line', chart.bothWays && (rows.length < 3 ? 'two' : 'ways')]}>
    {#each rows as { name, value, more, spare }, i (i)}<div class={[spare && 'spare']}><dt>{name}</dt><dd>{value}{#if more}{' '}<small>{more}</small>{/if}</dd></div>{/each}
  </dl>
{:else if chart.series.awaited}
  <!-- The room of what is on its way. -->
  <dl aria-hidden="true"><div><dt>&nbsp;</dt><dd>&nbsp;</dd></div></dl>
{/if}

<style>
  dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 10px; margin-top: 7px; padding-top: 7px; border-top: 1px solid var(--hair); }
  /* What has gone each way has longer names. */
  .ways { grid-template-columns: repeat(3, auto); justify-content: space-between; }
  .two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .four { grid-template-columns: repeat(4, auto); justify-content: space-between; }
  @media (max-width: 350px) {
    .four { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .four.line:not(.ways) { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .four.line .spare { display: none; }
  }
  dt { font-size: 11px; line-height: 15px; color: var(--muted); white-space: nowrap; }
  /* So narrow, names with an hour would touch. */
  @media (max-width: 255px) { dt { font-size: 10px; } }
  dd { font-weight: 600; line-height: 17px; white-space: nowrap; }
  small { line-height: 1; }
</style>
