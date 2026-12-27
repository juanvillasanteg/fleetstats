<!-- The map of one kind of core, or of all of them if they are of one: a row for each, stronger the busier.
     It is as tall as where it is. -->
<script lang="ts">
  import { mapColumn } from '../../charts/cores.ts'
  import type { Look } from '../../charts/plan.ts'
  import { slotAt, type Frame } from '../../charts/slots.ts'

  type Props = {
    /** The first of its cores, and how many there are. */
    start: number
    count: number
    /** How busy every core was in each stretch of time. */
    columns: readonly (readonly number[] | null)[]
    frame: Frame
    width: number
    look: Look
    /** The least it is tall, px. */
    least: number
    /** What is being read, if anything is: the column, in every kind, and the core, in its own. */
    column: number | null
    core: number
    onpoint: (column: number, core: number) => void
    onleave: () => void
  }
  let { start, count, columns, frame, width, look, least, column, core, onpoint, onleave }: Props = $props()

  let height = $state(0)
  // As numbers of its own: they are the same with each reading, and what is over is not drawn again.
  const from = $derived(start)
  const to = $derived(start + count)
  const row = $derived(height / count)
  const step = $derived(width / columns.length)

  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const { left, top } = event.currentTarget.getBoundingClientRect()
    onpoint(slotAt(event.clientX - left, width, columns.length), start + slotAt(event.clientY - top, height, count))
  }
</script>

<!-- The keys are for the control that it is in. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="drawn" style:min-height="{least}px" bind:clientHeight={height} onpointermove={point} onpointerleave={onleave}>
  <svg class={['graph', column !== null && 'reading']} aria-hidden="true">
    {#each columns as loads, k (frame.start + k * frame.step)}
      {#if loads}
        <g class={[k === column && 'now']} transform="translate({(k * step).toFixed(2)} 0)">
          {#each mapColumn(loads.slice(from, to), Math.max(0, step - 1), row, look) as { ink, d, opacity } (`${ink}${opacity}`)}<path class={ink} {d} {opacity} />{/each}
        </g>
      {/if}
    {/each}
  </svg>
  {#if column !== null && core >= from && core < to}<i style:left="{(column * step).toFixed(2)}px" style:top="{((core - from) * row).toFixed(2)}px" style:width="{step.toFixed(2)}px" style:height="{row.toFixed(2)}px"></i>{/if}
</div>

<style>
  .drawn { flex: 1; position: relative; background: var(--press); touch-action: pan-y; }
  .reading g:not(.now) { opacity: .4; }
  .reading path { opacity: revert-layer; }
  /* The one that is being read, however low its row is. */
  i { position: absolute; border-radius: 1px; outline: 1.5px solid var(--fg); pointer-events: none; }
</style>
