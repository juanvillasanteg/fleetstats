<!-- A map of what each core has done: a row for each, stronger the busier. With the pointer over it or
     the arrow keys on it, it says how busy one core was in one stretch of time. -->
<script lang="ts">
  import { mapColumn, mapRow } from '../../charts/cores.ts'
  import type { Look } from '../../charts/plan.ts'
  import { frameOf, slotAt } from '../../charts/slots.ts'
  import type { Cores } from '../../data/cores.ts'
  import { hoursOf, spanOf } from '../../model/graph.ts'
  import type { CoreGroup } from '../../model/view.ts'
  import { percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'

  type Props = { loads: readonly number[]; groups: readonly CoreGroup[]; cores: Cores | null; look: Look; period: number; now: number; label: string; /** The time being read, in words. */ onread: (when: string | null) => void }
  let { loads, groups, cores, look, period, now, label, onread }: Props = $props()

  const COLUMNS = 60
  let width = $state(0)
  let lit = $state<{ column: number; line: number } | null>(null)
  const frame = $derived(frameOf(period, COLUMNS, now))
  // The fast cores of an Apple chip first.
  const order = $derived(groups.flatMap(({ start, count }) => Array.from({ length: count }, (_, i) => start + i)))
  const columns = $derived(cores?.columns(frame) ?? [])
  const row = $derived(mapRow(loads.length))
  const step = $derived(width / COLUMNS)
  const hours = $derived(hoursOf(look.style, width, period, now))
  const at = $derived(lit ?? { column: COLUMNS - 1, line: 0 })
  const core = $derived(order[Math.min(at.line, order.length - 1)] ?? 0)
  const read = $derived(columns[at.column]?.[core])
  const said = $derived(read === undefined ? say('graph.none') : percent(read))
  $effect(() => onread(lit && spanOf(frame, lit.column)))

  const within = (value: number, last: number): number => Math.max(0, Math.min(last, value))
  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const { left, top } = event.currentTarget.getBoundingClientRect()
    lit = { column: slotAt(event.clientX - left, width, COLUMNS), line: within(Math.floor((event.clientY - top) / row), order.length - 1) }
  }
  function onkeydown(event: KeyboardEvent): void {
    const [across, down] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? []
    if (across !== undefined && down !== undefined) lit = { column: within(at.column + across, COLUMNS - 1), line: within(at.line + down, order.length - 1) }
    else if (event.key === 'Home') lit = { ...at, column: 0 }
    else if (event.key === 'End') lit = { ...at, column: COLUMNS - 1 }
    else if (event.key === 'Escape' && lit) lit = null
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  const ordered = (column: readonly number[]): readonly number[] => (groups.length > 1 ? order.map((core) => column[core]!) : column)
</script>

<div class="axes">
  <div
    class="map"
    style:height="{Math.ceil(row * loads.length)}px"
    bind:clientWidth={width}
    role="slider"
    tabindex="0"
    aria-label={label}
    aria-valuemin={1}
    aria-valuemax={COLUMNS}
    aria-valuenow={at.column + 1}
    aria-valuetext={say('graph.then', { span: spanOf(frame, at.column), value: say('cores.one.at', { core: core + 1, value: said }) })}
    onpointermove={point}
    onpointerleave={() => (lit = null)}
    onblur={() => (lit = null)}
    {onkeydown}
  >
    <svg class={['graph', lit && 'reading']} aria-hidden="true">
      {#each columns as column, k (frame.start + k * frame.step)}
        {#if column}
          <g class={[k === lit?.column && 'now']} transform="translate({(k * step).toFixed(2)} 0)">
            {#each mapColumn(ordered(column), Math.max(0, step - 1), row, look) as { ink, d, opacity } (`${ink}${opacity}`)}<path class={ink} {d} {opacity} />{/each}
          </g>
        {/if}
      {/each}
    </svg>
    {#if lit}<i style:left="{(lit.column * step).toFixed(2)}px" style:top="{(lit.line * row).toFixed(2)}px" style:width="{step.toFixed(2)}px" style:height="{row.toFixed(2)}px"></i>{/if}
  </div>
  <div class="count" aria-hidden="true">{#if lit}<b>{read === undefined ? '–' : said}</b><br />{say('cores.one', { core: core + 1 })}{:else}{loads.length}<br />{say('cores.count', { count: loads.length })}{/if}</div>
  <div class="hours" aria-hidden="true">{#each hours as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>
</div>

<style>
  .axes { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 7px; }
  .map { position: relative; background: var(--press); touch-action: pan-y; }
  .map:focus-visible { outline-offset: 3px; }
  .map .reading g:not(.now) { opacity: .4; }
  .map .reading path { opacity: revert-layer; }
  /* The one that is being read, however low its row is. */
  .map i { position: absolute; border-radius: 1px; outline: 1.5px solid var(--fg); pointer-events: none; }
  /* As wide as the longest it says, for the map to stay as it is. */
  .count { min-width: 44px; align-self: center; text-align: right; font-size: 11px; line-height: 14px; color: var(--muted); }
  .count b { font-weight: 600; color: var(--fg); }
  .hours { grid-column: 1; position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); }
</style>
