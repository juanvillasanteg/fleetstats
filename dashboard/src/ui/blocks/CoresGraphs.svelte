<!-- A small graph for each core, with what it is at. Each is read on its own, as any other graph. With
     the keyboard, up and down go from one to another. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import { NOTHING } from '../../charts/slots.ts'
  import type { Cores } from '../../data/cores.ts'
  import { plainSpec, type Read } from '../../model/graph.ts'
  import { highOf, some, type CoreGroup } from '../../model/view.ts'
  import { inLast, percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Plot from '../Plot.svelte'
  import CoresGrid from './CoresGrid.svelte'

  type Props = { loads: readonly number[]; groups: readonly CoreGroup[]; cores: Cores | null; look: Look; period: number; now: number; /** The time being read, in words, and under it how high it got then. */ onread: (when: string | null) => void }
  let { loads, groups, cores, look, period, now, onread }: Props = $props()

  const series = $derived(cores?.each() ?? [])
  /** What is being read off each. */
  const reads = $state<(Read | null)[]>([])
  /** The one that said last what is read off it. */
  let told: number | null = null
  /** The one that the Tab key goes to. */
  let first = $state<number | null>(null)
  const start = $derived(first ?? groups[0]?.start ?? 0)
  let root: HTMLElement

  const loadOf = (core: number, read: Read | null | undefined): string | null => some(read ? read.value : loads[core], percent)
  function read(core: number, next: Read | null): void {
    reads[core] = next
    // The one that is left can say so after the one that is entered has spoken: that is not listened to.
    if (next) told = core
    else if (told !== core) return
    const high = next && highOf(next, percent)
    onread(next && (high ? `${next.when}\n${say('note.upTo', { value: high })}` : next.when))
  }
  /** The same for a screen reader. */
  function words(core: number, read: Read | undefined): string {
    const value = loadOf(core, read) ?? say('graph.none')
    const high = read && highOf(read, percent)
    return high ? say('block.upTo', { span: value, value: high }) : value
  }
  function onkeydown(event: KeyboardEvent): void {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (!by) return
    const plots = [...root.querySelectorAll<HTMLElement>('.plot')]
    plots[plots.indexOf(event.target as HTMLElement) + by]?.focus()
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<!-- The keys are for the graphs in it, which are focused themselves. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={root} {onkeydown}>
  <CoresGrid {groups}>
    {#snippet cell(core)}
      <p><span>{core + 1}</span><b>{loadOf(core, reads[core]) ?? '–'}</b></p>
      <div class="area" onfocusin={() => (first = core)}>
        <Plot
          specs={[plainSpec(series[core] ?? NOTHING, { now: loads[core]! })]}
          {look} {period} {now}
          skipped={core !== start}
          label={say('cores.graph', { core: core + 1, time: inLast(period) })}
          words={(all) => words(core, all?.[0])}
          onread={(all) => read(core, all && all[0]!)}
        />
      </div>
    {/snippet}
  </CoresGrid>
</div>

<style>
  p { display: flex; justify-content: space-between; }
  span { color: var(--muted); }
  b { font-weight: 500; }
  /* As tall as its row leaves it, whatever is drawn in it. */
  .area { flex: 1; contain: size; border-bottom: 1px solid var(--hair); border-radius: 3px 3px 0 0; background: var(--press); }
</style>
