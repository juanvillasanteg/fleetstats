<!-- A bar for each core, now, that can be read as a graph: with the pointer or with the arrow keys. An
     Apple chip's two kinds of core stand apart, with their names. -->
<script lang="ts">
  import { coreBars, coreLabels, coreSlots } from '../../charts/cores.ts'
  import type { Look } from '../../charts/plan.ts'
  import { noteOf, type CoreGroup, type Out } from '../../model/view.ts'
  import { percent, split } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'

  type Props = { loads: readonly number[]; groups: readonly CoreGroup[]; look: Look; /** With the number of each under it. */ numbered?: boolean; onout: (out: Out | null) => void }
  let { loads, groups, look, numbered = false, onout }: Props = $props()

  const HEIGHT = 42
  let width = $state(0)
  /** The bar being read, by its place: those of an Apple chip are not in the order of their numbers. */
  let lit = $state<number | null>(null)
  const named = $derived(groups.some(({ name }) => name !== null))
  const slots = $derived(coreSlots(groups, width))
  const at = $derived(lit === null ? null : Math.min(lit, slots.length - 1))
  const core = $derived(at === null ? null : slots[at]!.core)
  const shapes = $derived(coreBars(loads, groups, { width, height: HEIGHT }, look, core))
  const loadOf = (core: number): string => percent(loads[core] ?? 0)
  $effect(() => onout(core === null ? null : { figure: split(loadOf(core)), note: noteOf(say('cores.one', { core: core + 1 })) }))

  function point(event: PointerEvent & { currentTarget: Element }): void {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    lit = Math.max(0, slots.findLastIndex((slot) => slot.x <= x))
  }
  function onkeydown(event: KeyboardEvent): void {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    const last = slots.length - 1
    if (by) lit = at === null ? 0 : Math.max(0, Math.min(last, at + by))
    else if (event.key === 'Home') lit = 0
    else if (event.key === 'End') lit = last
    else if (event.key === 'Escape' && lit !== null) lit = null
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const first = $derived(core ?? slots[0]?.core ?? 0)
</script>

<div class="cores">
  <div
    class="bars"
    bind:clientWidth={width}
    role="slider"
    tabindex="0"
    aria-label={say('cores.label', { count: loads.length })}
    aria-valuemin={1}
    aria-valuemax={loads.length}
    aria-valuenow={(at ?? 0) + 1}
    aria-valuetext={say('cores.one.at', { core: first + 1, value: loadOf(first) })}
    onpointermove={point}
    onpointerleave={() => (lit = null)}
    onblur={() => (lit = null)}
    {onkeydown}
  >
    <svg class={['graph', core !== null && 'reading']} aria-hidden="true">{#each shapes as { ink, d } (ink)}<path class={ink} {d} />{/each}</svg>
  </div>
  <div class="count" aria-hidden="true">{loads.length}<br />{say('cores.count', { count: loads.length })}</div>
  {#if numbered}
    <div class="numbers" aria-hidden="true">{#each coreLabels(groups, width) as { core, x } (core)}<span style:left="{x.toFixed(1)}px">{core + 1}</span>{/each}</div>
  {/if}
  {#if named}
    <div class="names">{#each groups as { name, count } (name)}<span class="cut" style:flex="{count} 1 0">{name}</span>{/each}</div>
  {/if}
</div>

<style>
  .cores { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .bars { position: relative; height: 42px; border-radius: 4px; overflow: hidden; touch-action: pan-y; }
  .bars:focus-visible { outline-offset: 3px; }
  .count { min-width: 30px; align-self: center; text-align: right; font-size: 11px; line-height: 13px; color: var(--muted); }
  .numbers { grid-column: 1; position: relative; height: 14px; margin-top: 2px; font-size: 10px; line-height: 14px; color: var(--muted); }
  .numbers span { position: absolute; translate: -50% 0; }
  .names { grid-column: 1; display: flex; gap: 10px; margin-top: 3px; font-size: 11px; line-height: 13px; color: var(--muted); }
</style>
