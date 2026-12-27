<!-- What the cores have done, in a card of their own, seen as the person chooses: a small graph for each,
     or a map of them all. Where there is only one way to see them there is nothing to choose. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { noteOf, type CoresBlock } from '../../model/view.ts'
  import { percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import type { Panel } from '../panel.svelte.ts'
  import Segments from '../Segments.svelte'
  import CoresGraphs from './CoresGraphs.svelte'
  import CoresMap from './CoresMap.svelte'
  import Highest from './Highest.svelte'
  import Title from './Title.svelte'

  type Props = { block: CoresBlock; panel: Panel; look: Look; period: number; now: number }
  let { block, panel, look, period, now }: Props = $props()

  const { loads, groups, cores, views } = $derived(block)
  const view = $derived(views.find((one) => one === panel.prefs.cores) ?? views[0]!)
  const options = $derived(views.map((value) => ({ value, text: say(`cores.view.${value}`) })))
  let read = $state<string | null>(null)
  const onread = (next: string | null): void => void (read = next)
</script>

<section class="card">
  <Title title={noteOf(say('cores.title'))} note={noteOf(read)} longest={say('cores.one.at', { core: loads.length, value: percent(100) })}>
    {#snippet idle()}{#if look.peaks && view === 'graphs' && cores && !cores.each()[0]?.awaited}<Highest peaks="named" />{/if}{/snippet}
    {#if options.length > 1}<Segments name={say('cores.view')} {options} value={view} onpick={(cores) => panel.choose({ cores })} small />{/if}
  </Title>
  {#if view === 'graphs'}
    <CoresGraphs {loads} {groups} {cores} {look} {period} {now} {onread} />
  {:else}
    <CoresMap {loads} {groups} {cores} {look} {period} {now} crowded={options.length === 1} {onread} />
  {/if}
</section>
