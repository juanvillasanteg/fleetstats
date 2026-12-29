<!-- Two series in one graph and in a card of its own, with a table of what each is at and has been, in all the time that is
     looked at or in the stretch that is chosen. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { chosenOf, heardOf, rowsIn, toldOver } from '../../model/stretch.ts'
  import { leadOf, sumsOf, type Chart, type Half, type Pair, type Whose } from '../../model/view.ts'
  import type { Stretches } from '../stretches.svelte.ts'
  import ChartArea from './ChartArea.svelte'
  import Swatch from './Swatch.svelte'
  import Title from './Title.svelte'

  type Props = { pair: Pair; height: number; stretches: Stretches; /** It says what the peaks over its bars are. */ highest: boolean; whose: Whose; look: Look; period: number; now: number }
  let { pair, height, stretches, highest, whose, look, period, now }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const chooser = $derived(stretches.of(pair.id))
  const chosen = $derived(chosenOf(pair, chooser.stretch))
  const sums = $derived(sumsOf(pair, reads, chosen))
  const { heads, rows } = $derived(sums)
  const heard = $derived(chosen ? heardOf(chosen, rowsIn(sums)) : undefined)
  const half = (chart: Chart): chart is Half => 'mark' in chart
</script>

<section class="card" data-graph={pair.id}>
  <Title title={pair.title} note={pair.note} figure={pair.whole && leadOf(pair, reads).figure} chosen={toldOver(chosen, chooser.isHere)} read={pair.whole !== null && reads !== null} onclear={() => chooser.choose(null)} />
  <ChartArea drawn={pair} axes {height} {highest} {whose} {look} {period} {now} onread={(next) => (reads = next)} {chooser} {heard} />
  <table>
    <thead><tr><td></td>{#each heads as { id, text } (id)}<th scope="col" class={id}>{text}</th>{/each}</tr></thead>
    <tbody>
      {#each rows as { chart, cells } (chart.id)}
        <tr class={[!half(chart) && 'whole']}>
          <th scope="row"><div>{#if half(chart)}<Swatch {pair} half={chart} {look} />{/if}<span class={['cut', half(chart) && chart.mark && 'marked']}>{chart.title.text}</span></div></th>
          {#each cells as cell, i (heads[i]!.id)}<td class={heads[i]!.id}>{cell}</td>{/each}
        </tr>
      {/each}
    </tbody>
  </table>
</section>

<style>
  .card { container-type: inline-size; }
  table { width: 100%; margin-top: 7px; border-collapse: collapse; font-size: 12px; line-height: 16px; white-space: nowrap; }
  th, td { padding: 3px 0 3px 8px; text-align: right; font-weight: 400; color: var(--muted); }
  :is(th, td):first-child { padding-left: 0; text-align: left; }
  thead :is(th, td) { padding-top: 6px; border-top: 1px solid var(--hair); font-size: 11px; line-height: 14px; }
  tbody th { color: var(--fg); }
  /* Its room is what the figures leave: with the longest there can be, the name is cut. */
  th div { display: grid; justify-content: start; align-items: center; grid-template-columns: auto minmax(0, max-content); }
  tbody .now, .whole :is(th, td) { font-weight: 600; color: var(--fg); }
  /* The time being read takes its place, and nothing moves. */
  .now { min-width: 70px; }
  /* With less room it all gets smaller and closer first. Nothing goes until it does not fit: a name with
     figures as they usually are, and a column with the longest there can be, "888 MB/s" in each. */
  @container (max-width: 350px) {
    table { font-size: 11px; }
    th, td { padding-left: 6px; }
    .now { min-width: 62px; }
  }
  @container (max-width: 312px) {
    /* The mark says it, and the name is for screen readers. */
    .marked { position: absolute; clip-path: inset(50%); }
  }
  @container (max-width: 292px) { .low { display: none; } }
  @container (max-width: 240px) { th, td { padding-left: 4px; } }
  @container (max-width: 232px) { .mean { display: none; } }
</style>
