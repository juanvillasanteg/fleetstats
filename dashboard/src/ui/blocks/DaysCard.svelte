<!-- What the network has moved each day: the last days added up, and a bar for each, received over sent as in the
     graph of the traffic. The day that is read, with the pointer or the keys, takes the place of today. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { slotAt } from '../../charts/slots.ts'
  import { datesOf, drawnOf, movedOf, totalsOf, wordsOf, type Days } from '../../model/days.ts'
  import { HANGS_AT } from '../../model/graph.ts'
  import type { Whose } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import { stepTo } from '../keys.ts'
  import Layers from '../Layers.svelte'
  import Axes from './Axes.svelte'
  import Swatch from './Swatch.svelte'
  import Title from './Title.svelte'

  let { days, whose, look }: { days: Days; whose: Whose; look: Look } = $props()

  const HEIGHT = 116
  let width = $state(0)
  let lit = $state<number | null>(null)
  const count = $derived(days.days.length)
  const { specs, divided, marks, style } = $derived(drawnOf(days))
  const totals = $derived(totalsOf(days, lit))

  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    lit = slotAt(event.clientX - event.currentTarget.getBoundingClientRect().left, width, count)
  }
  function onkeydown(event: KeyboardEvent): void {
    const next = stepTo(event.key, lit, count)
    if (next === undefined) return
    lit = next
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<section class="card" data-graph="days">
  <Title title={days.title} note={days.note} />
  <dl>
    {#each totals as { name, moved }, i (i)}
      <div>
        <dt>{name}</dt>
        {#each days.pair.halves as half, k (half.id)}<dd><Swatch pair={days.pair} {half} {look} /><span class="spoken">{`${half.title.text} `}</span>{movedOf(moved, k)}</dd>{/each}
      </div>
    {/each}
  </dl>
  <div class="chart">
    <div class="area lines" style:height="{HEIGHT}px" style:--zero="{HANGS_AT * 100}%" bind:clientWidth={width}>
      <div
        class="bars"
        role="slider"
        tabindex="0"
        aria-label={say('graph.label.one', { ...whose, graph: days.title.text, time: say('graph.last.days', { count }) })}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={(lit ?? count - 1) + 1}
        aria-valuetext={wordsOf(days, totals[0]!)}
        onpointermove={point}
        onpointerleave={() => (lit = null)}
        onblur={() => (lit = null)}
        {onkeydown}
      ><Layers {specs} look={{ ...look, style }} {divided} size={{ width, height: HEIGHT }} {lit} /></div>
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
  .bars { height: 100%; touch-action: pan-y; }
  .bars:focus-visible { outline-offset: 3px; border-radius: 3px; }
  /* Four beside each other have room for "28 of 30 days". */
  @container (max-width: 319px) { dl { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
