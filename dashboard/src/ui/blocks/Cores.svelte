<!-- What the cores have done, in a card of their own, seen as the person chooses: a small graph for each,
     or a map of them all. Where there is only one way to see them there is nothing to choose. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { noteOf, type CoresBlock } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import type { Panel } from '../panel.svelte.ts'
  import Segments from '../Segments.svelte'
  import CoresGraphs from './CoresGraphs.svelte'
  import CoresGrid from './CoresGrid.svelte'
  import CoresMap from './CoresMap.svelte'
  import Title from './Title.svelte'

  type Props = { block: CoresBlock; panel: Panel; look: Look; period: number; now: number }
  let { block, panel, look, period, now }: Props = $props()

  const { loads, groups, cores, views } = $derived(block)
  const view = $derived(views.find((one) => one === panel.prefs.cores) ?? views[0]!)
  const options = $derived(views.map((value) => ({ value, text: say(`cores.view.${value}`) })))
  const Drawing = $derived(view === 'graphs' ? CoresGraphs : CoresMap)
  let read = $state<string | null>(null)
</script>

<section class="card">
  <Title title={noteOf(say('cores.title'))} note={noteOf(read)}>
    {#if options.length > 1}<Segments name={say('cores.view')} {options} value={view} onpick={(cores) => panel.choose({ cores })} small />{/if}
  </Title>
  <div class="views">
    <!-- The map takes the room of the graphs, if there can be any, by being laid out over it. -->
    {#if view === 'map' && options.length > 1}<div class="room"><CoresGrid {groups} /></div>{/if}
    <Drawing {loads} {groups} {cores} {look} {period} {now} onread={(next) => (read = next)} />
  </div>
</section>

<style>
  .views { display: grid; }
  .views > :global(*) { grid-area: 1 / 1; min-width: 0; }
  .room { visibility: hidden; }
  /* For the longest that is read, "Core 32: 100%", to have its room beside the buttons. */
  @media (max-width: 270px) { section { --side: 3.5px; } }
</style>
