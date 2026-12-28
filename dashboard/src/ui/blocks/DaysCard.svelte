<!-- What the network has moved each day: the last days added up, and a bar for each, received over sent as in the
     graph of the traffic. The day that is read, with the pointer or the keys, takes the place of today, and so do those
     that are chosen. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { chosenDays, datesOf, drawnOf, movedOf, totalsOf, wordsOf, type Days } from '../../model/days.ts'
  import { HANGS_AT } from '../../model/graph.ts'
  import type { Whose } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import Layers from '../Layers.svelte'
  import type { Stretches } from '../stretches.svelte.ts'
  import Track from '../Track.svelte'
  import Axes from './Axes.svelte'
  import Swatch from './Swatch.svelte'
  import Title from './Title.svelte'

  let { days, stretches, whose, look }: { days: Days; stretches: Stretches; whose: Whose; look: Look } = $props()

  const HEIGHT = 116
  const ID = 'days'
  let box = $state.raw<DOMRectReadOnly>()
  let lit = $state<number | null>(null)
  const width = $derived(box?.width ?? 0)
  const count = $derived(days.days.length)
  const { specs, divided, marks, style } = $derived(drawnOf(days))
  const { frame } = $derived(divided[0]!)
  const stretch = $derived(stretches.of(ID))
  const chosen = $derived(chosenDays(days, stretch))
  const totals = $derived(totalsOf(days, lit, chosen))
  const value = $derived(chosen && lit === null ? chosen.heard : wordsOf(days, totals[0]!))
  const choose = (next: typeof stretch): void => stretches.choose(ID, next)
</script>

<section class="card" data-graph={ID}>
  <Title title={days.title} note={days.note} {chosen} onclear={() => choose(null)} />
  <dl>
    {#each totals as { name, moved }, i (i)}
      <div>
        <dt>{name}</dt>
        {#each days.pair.halves as half, k (half.id)}<dd><Swatch pair={days.pair} {half} {look} /><span class="spoken">{`${half.title.text} `}</span>{movedOf(moved, k)}</dd>{/each}
      </div>
    {/each}
  </dl>
  <div class="chart">
    <div class="area lines" style:height="{HEIGHT}px" style:--zero="{HANGS_AT * 100}%">
      <Track
        {frame} bind:lit bind:box {value}
        label={say('graph.label.one', { ...whose, graph: days.title.text, time: say('graph.last.days', { count }) })}
        choice={{ stretch, over: { from: frame.start, to: frame.end }, onchoose: choose }}
      ><Layers {specs} look={{ ...look, style }} {divided} size={{ width, height: HEIGHT }} {lit} {stretch} /></Track>
    </div>
    <Axes {marks} times={datesOf(days, width)} />
  </div>
</section>

<style>
  .card { container-type: inline-size; }
  dl { display: grid; grid-template-columns: minmax(0, 1.25fr) repeat(3, minmax(0, 1fr)); gap: 7px 8px; margin-bottom: 12px; white-space: nowrap; }
  dt { font-size: 11px; line-height: 15px; color: var(--muted); }
  dd { font-size: 12px; line-height: 17px; }
  dd > :global(em) { min-width: 0; margin-right: 3px; }
  div:first-child > dd { font-weight: 600; }
  .chart { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .area { position: relative; min-width: 0; background-position: top, 0 var(--zero), bottom; }
  /* Four beside each other have room for "28 of 30 days". */
  @container (max-width: 319px) { dl { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
