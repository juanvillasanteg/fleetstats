<!-- The cores in a card of their own, seen as the person chooses: a small graph for each, or a map of
     them all and a list. Where there is only one way to see them there is nothing to choose. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { noteOf, type CoresBlock } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import type { Panel } from '../panel.svelte.ts'
  import Segments from '../Segments.svelte'
  import CoresGraphs from './CoresGraphs.svelte'
  import CoresMap from './CoresMap.svelte'
  import Title from './Title.svelte'

  type Props = { block: CoresBlock; panel: Panel; look: Look; period: number; now: number }
  let { block, panel, look, period, now }: Props = $props()

  const { loads, groups, cores, views } = $derived(block)
  const { view, note } = $derived(views.find(({ view }) => view === panel.prefs.cores) ?? views[0]!)
  const options = $derived(views.map(({ view }) => ({ value: view, text: say(`cores.view.${view}`) })))
  let when = $state<string | null>(null)
  const Drawing = $derived(view === 'graphs' ? CoresGraphs : CoresMap)
</script>

<section class="card">
  <Title title={noteOf(say('cores.title'))} note={noteOf(when ?? note)}>
    {#if options.length > 1}<Segments name={say('cores.view')} {options} value={view} onpick={(cores) => panel.choose({ cores })} small />{/if}
  </Title>
  <Drawing {loads} {groups} {cores} {look} {period} {now} onread={(next) => (when = next)} />
</section>
