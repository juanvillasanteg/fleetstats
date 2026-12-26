<!-- A bar for each core, now. An Apple chip's two kinds of core stand apart, with their names. -->
<script lang="ts">
  import { coreBars, coreSlots } from '../../charts/cores.ts'
  import type { Look } from '../../charts/plan.ts'
  import { noteOf, type CoreGroup, type Out } from '../../model/view.ts'
  import { percent, split } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'

  type Props = { loads: readonly number[]; groups: readonly CoreGroup[]; look: Look; onout: (out: Out | null) => void }
  let { loads, groups, look, onout }: Props = $props()

  const HEIGHT = 42
  let width = $state(0)
  let lit = $state<number | null>(null)
  const named = $derived(groups.some(({ name }) => name !== null))
  const shapes = $derived(coreBars(loads, groups, { width, height: HEIGHT }, look, lit))
  $effect(() => onout(lit === null ? null : { figure: split(percent(loads[lit] ?? 0)), note: noteOf(say('cores.one', { core: lit + 1 })) }))

  function point(event: PointerEvent & { currentTarget: Element }): void {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left
    lit = coreSlots(groups, width).findLast((slot) => slot.x <= x)?.core ?? null
  }
</script>

<div class="cores">
  <div class="bars" bind:clientWidth={width} role="img" aria-label={say('cores.label', { count: loads.length })} onpointermove={point} onpointerleave={() => (lit = null)}>
    <svg class={['graph', lit !== null && 'reading']} aria-hidden="true">{#each shapes as { ink, d } (ink)}<path class={ink} {d} />{/each}</svg>
  </div>
  <div class="count" aria-hidden="true">{loads.length}<br />{say('cores.count', { count: loads.length })}</div>
  {#if named}
    <div class="names">{#each groups as { name, count } (name)}<span class="cut" style:flex="{count} 1 0">{name}</span>{/each}</div>
  {/if}
</div>

<style>
  .cores { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .bars { position: relative; height: 42px; border-radius: 4px; overflow: hidden; }
  .count { min-width: 30px; align-self: center; text-align: right; font-size: 11px; line-height: 13px; color: var(--muted); }
  .names { grid-column: 1; display: flex; gap: 10px; margin-top: 3px; font-size: 11px; line-height: 13px; color: var(--muted); }
</style>
