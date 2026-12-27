<!-- A map of what each core has done, each kind of them under its name. With the pointer over it or the arrow
     keys on it, it says how busy one core was in one stretch of time. It is one control, however many kinds
     there are. -->
<script lang="ts">
  import { mapRow } from '../../charts/cores.ts'
  import type { Look } from '../../charts/plan.ts'
  import type { Cores } from '../../data/cores.ts'
  import { divideCores, hoursOf, labelOf, spanOf } from '../../model/graph.ts'
  import type { CoreGroup } from '../../model/view.ts'
  import { inLast, percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import { stepTo } from '../keys.ts'
  import CoresGrid from './CoresGrid.svelte'
  import CoresKind from './CoresKind.svelte'

  type Props = { loads: readonly number[]; groups: readonly CoreGroup[]; cores: Cores | null; look: Look; period: number; now: number; /** There are too many for a graph of each, whose room it would take. */ crowded: boolean; /** What is being read, in words: when, and under it which core and how busy it was. */ onread: (when: string | null) => void }
  let { loads, groups, cores, look, period, now, crowded, onread }: Props = $props()

  const COLUMNS = 60
  let width = $state(0)
  /** What is being read. */
  let lit = $state<{ column: number; core: number } | null>(null)
  const { frame, columns } = $derived(divideCores(cores, loads, COLUMNS, period, now))
  // The fast cores of an Apple chip first.
  const order = $derived(groups.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i)))
  const hours = $derived(hoursOf(look.style, width, period, now))
  const column = $derived(lit?.column ?? COLUMNS - 1)
  // There can be fewer than when it was pointed at: then it is the last one.
  const core = $derived(order.at(lit ? order.indexOf(lit.core) : 0)!)
  const kind = $derived(groups.find(({ start, count }) => core >= start && core < start + count)!.name)
  const read = $derived(columns[column]?.[core])
  const saidOf = (none: string): string => say('cores.one.at', { core: core + 1, value: read === undefined ? none : percent(read) })
  $effect(() => onread(lit && `${spanOf(frame, column)}\n${saidOf('–')}`))

  function onkeydown(event: KeyboardEvent): void {
    const down = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    const next = stepTo(event.key, lit && column, COLUMNS)
    if (down) lit = { column, core: order[Math.max(0, Math.min(order.length - 1, order.indexOf(core) + down))]! }
    else if (next === undefined) return
    else lit = next === null ? null : { column: next, core }
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<div
  class="map"
  bind:clientWidth={width}
  role="slider"
  tabindex="0"
  aria-label={labelOf(say('cores.map', { time: inLast(period) }), cores?.since, period, now)}
  aria-valuemin={1}
  aria-valuemax={COLUMNS}
  aria-valuenow={column + 1}
  aria-valuetext={say('graph.then', { span: spanOf(frame, column), value: kind ? say('cores.one.of', { kind, one: saidOf(say('graph.none')) }) : saidOf(say('graph.none')) })}
  onblur={() => (lit = null)}
  {onkeydown}
>
  <CoresGrid {groups} {crowded}>
    {#snippet map(group)}
      <div class="axes">
        <CoresKind
          start={group.start} count={group.count} {columns} {frame} {width} {look}
          least={crowded ? mapRow(order.length) * group.count : 0}
          column={lit && column} {core}
          onpoint={(column, core) => (lit = { column, core })}
          onleave={() => (lit = null)}
        />
        {#if group === groups.at(-1)}<div class="hours" aria-hidden="true">{#each hours as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>{/if}
      </div>
    {/snippet}
  </CoresGrid>
</div>

<style>
  .map:focus-visible { outline-offset: 3px; }
  .axes { display: flex; flex-direction: column; }
  .hours { position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); }
</style>
