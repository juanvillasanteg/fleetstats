<!-- What each core has done: a map of the period, a row for each and stronger the busier, and then
     each one with its load and the range it has moved in. The rows follow the pointer on the map. -->
<script lang="ts">
  import { mapColumn, mapRow } from '../../charts/cores.ts'
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { frameOf, slotAt } from '../../charts/slots.ts'
  import type { Cores } from '../../data/cores.ts'
  import { hoursOf, spanOf } from '../../model/graph.ts'
  import type { CoreGroup } from '../../model/view.ts'
  import { inWords, percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Tube from './Tube.svelte'

  type Props = { title: string; note: string; about: string; loads: readonly number[]; groups: readonly CoreGroup[]; cores: Cores | null; look: Look; period: number; now: number }
  let { title, note, about, loads, groups, cores, look, period, now }: Props = $props()

  const COLUMNS = 60
  let width = $state(0)
  let lit = $state<number | null>(null)
  const frame = $derived(frameOf(period, COLUMNS, now))
  // In the order they are listed: the fast cores of an Apple chip first.
  const order = $derived(groups.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i)))
  const columns = $derived(cores?.columns(frame) ?? [])
  const ranges = $derived(cores?.ranges(now - period) ?? [])
  const row = $derived(mapRow(loads.length))
  const step = $derived(width / COLUMNS)
  const read = $derived(lit === null ? null : (columns[lit] ?? null))
  const hours = $derived(hoursOf(look.style, width, period, now))

  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const { left } = event.currentTarget.getBoundingClientRect()
    lit = slotAt(event.clientX - left, width, COLUMNS)
  }
  const ordered = (column: readonly number[]): readonly number[] => (groups.length > 1 ? order.map((core) => column[core]!) : column)
</script>

<h2>{title}<small>{lit !== null && read ? spanOf(frame, lit) : note}</small></h2>
<div class="axes">
  <div class="map" style:height="{Math.ceil(row * loads.length)}px" bind:clientWidth={width} role="img" aria-label={say('cores.map', { time: inWords(period) })} onpointermove={point} onpointerleave={() => (lit = null)}>
    <svg class={['graph', read && 'reading']} aria-hidden="true">
      {#each columns as column, k (frame.start + k * frame.step)}
        {#if column}
          <g class={[k === lit && 'now']} transform="translate({(k * step).toFixed(2)} 0)">
            {#each mapColumn(ordered(column), Math.max(0, step - 1), row, look) as { ink, d, opacity } (`${ink}${opacity}`)}<path class={ink} {d} {opacity} />{/each}
          </g>
        {/if}
      {/each}
    </svg>
  </div>
  <div class="count" aria-hidden="true">{loads.length}<br />{say('cores.count', { count: loads.length })}</div>
  <div class="hours" aria-hidden="true">{#each hours as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>
</div>
{#if about}<p class="about">{about}</p>{/if}
{#each groups as { name, start, count } (start)}
  {#if name}<h3>{name}</h3>{/if}
  <ol class={['list', loads.length > 32 && 'many']}>
    {#each { length: count } as _, i (i)}
      {const core = $derived(start + i)}
      {const load = $derived((read ?? loads)[core] ?? 0)}
      {const range = $derived(ranges[core] && { low: Math.min(load, ranges[core].low), high: Math.max(load, ranges[core].high) })}
      <li><span>{core + 1}</span><Tube full={load} heat={heatOf(load, look)} {range} /><b>{percent(load)}</b></li>
    {/each}
  </ol>
{/each}

<style>
  h2 { display: flex; align-items: center; min-height: 18px; line-height: 18px; }
  h2 small { margin-left: auto; }
  h3 { margin: 10px 0 0; font-size: 11px; font-weight: 400; color: var(--muted); }
  .axes { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; margin-top: 9px; }
  .map { position: relative; background: var(--press); touch-action: pan-y; }
  .map .reading g:not(.now) { opacity: .4; }
  .map .reading path { opacity: revert-layer; }
  .count { min-width: 30px; align-self: center; text-align: right; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours { grid-column: 1; position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); }
  .about { margin-top: 6px; font-size: 11px; line-height: 15px; color: var(--muted); text-wrap: pretty; }
  .list { list-style: none; margin: 10px 0 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1px 20px; }
  .list li { display: grid; grid-template-columns: 18px minmax(0, 1fr) 34px; align-items: center; gap: 6px; height: 19px; font-size: 11px; }
  .list span:first-child { color: var(--muted); }
  .list b { font-weight: 400; text-align: right; }
  .many { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0 10px; }
  .many li { grid-template-columns: 19px minmax(0, 1fr) 29px; gap: 3px; height: 16px; }
  @media (max-width: 350px) { .many { grid-template-columns: repeat(3, minmax(0, 1fr)); } .list { column-gap: 12px; } }
</style>
