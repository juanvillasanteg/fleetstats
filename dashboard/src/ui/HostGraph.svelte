<!-- One component of a host on the overview: its name, its figure, its graph and a note. Reading the
     graph changes its figure and its note, and no other's. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { Read } from '../model/graph.ts'
  import { shown, specsOf, type Graph as GraphModel, type Part } from '../model/host.ts'
  import { inLast } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'
  import Plot from './Plot.svelte'

  type Props = { graph: GraphModel; host: string; look: Look; period: number; now: number; onopen: (part: Part) => void }
  let { graph, host, look, period, now, onopen }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  const view = $derived(shown(graph, reads))
  const valueOf = (figure: string): string => (figure === '–' ? say('graph.none') : say('unit.percent', { value: figure }))
  const words = (reads: Read[] | null): string => valueOf(shown(graph, reads).figure)

  const open = (event: MouseEvent): void => {
    event.stopPropagation()
    onopen(graph.part)
  }
</script>

<!-- The whole block opens the component for the mouse; its button is for the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="tap tone tone-{graph.part}" data-part={graph.part} onclick={open}>
  <div class="top">
    <button type="button" class="name" aria-label={say('part.open.value', { part: graph.name, host, value: valueOf(view.figure) })}>{#if graph.short === graph.name}{graph.name}{:else}<span class="long">{graph.name}</span><span class="short">{graph.short}</span>{/if}<Icon name="right" size={11} /></button>
    <b class={['figure', view.red && 'red']}>{view.figure}<small>%</small></b>
  </div>
  <div class="area lines">
    <Plot specs={specsOf(graph)} {look} {period} {now} label={say('graph.label', { part: graph.name, host, time: inLast(period) })} {words} onread={(next) => (reads = next)} onopen={() => onopen(graph.part)} />
  </div>
  <div class="note cut">{view.note}</div>
</div>

<style>
  .tap { display: flex; flex-direction: column; min-width: 0; }
  .top { flex: none; display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 4px; }
  .name { color: var(--muted); white-space: nowrap; }
  .short { display: none; }
  .figure { font-size: 17px; line-height: 21px; letter-spacing: -.02em; white-space: nowrap; }
  .figure small { font-weight: 500; letter-spacing: 0; margin-left: 2px; }
  .area { flex: 1 1 64px; min-height: 64px; max-height: 120px; }
  .note { flex: none; margin-top: 3px; min-height: 15px; font-size: 11px; line-height: 15px; color: var(--muted); }
  @media (max-width: 350px) {
    .name { font-size: 11px; }
    .figure { font-size: 14px; }
  }
  /* "Memory 100%" does not fit there. */
  @media (max-width: 300px) { .long { display: none; } .short { display: inline; } }
</style>
