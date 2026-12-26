<!-- The part of a graph that is drawn and read: with the pointer over it or the arrow keys on it, it
     says what there was at one moment. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import { slotAt } from '../charts/slots.ts'
  import { divideAll, holeOf, readAt, type Read, type Toned } from '../model/graph.ts'
  import { clock } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Layers from './Layers.svelte'

  type Props = {
    specs: readonly Toned[]
    look: Look
    period: number
    now: number
    label: string
    /** What was read, in words; what it is now, with null. */
    words: (reads: Read[] | null) => string
    onread: (reads: Read[] | null) => void
    onopen?: () => void
    /** It is one of several that the arrow keys go through, and the Tab key is for another. */
    skipped?: boolean
  }
  let { specs, look, period, now, label, words, onread, onopen, skipped = false }: Props = $props()

  let box = $state.raw<DOMRectReadOnly>()
  let lit = $state<number | null>(null)
  const width = $derived(box?.width ?? 0)
  const height = $derived(box?.height ?? 0)
  const divided = $derived(divideAll(specs, look.style, width, period, now))
  const count = $derived(divided[0]!.slots.length)
  const at = $derived(lit === null ? null : Math.min(lit, count - 1))
  const reads = $derived(at === null ? null : divided.map((one) => readAt(one, look.style, at)))
  $effect(() => onread(reads))
  /** Where there is nothing yet of the host, for a longer time than what is kept of it: that part of the
   *  width, and until when. */
  const series = $derived(specs.find(({ series }) => series.t.length)?.series)
  const hole = $derived(series ? holeOf(series, period, now) : 0)
  const since = $derived(hole ? clock(series!.since!) : '')
  /** What it takes to say so, in two lines. */
  const ROOM = 38

  function point(event: PointerEvent & { currentTarget: HTMLElement }): void {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    lit = slotAt(event.clientX - left, width, count)
  }
  function onkeydown(event: KeyboardEvent): void {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (by) lit = Math.max(0, Math.min(count - 1, (at ?? count - 1) + by))
    else if (event.key === 'Home') lit = 0
    else if (event.key === 'End') lit = count - 1
    else if (event.key === 'Enter' && onopen) onopen()
    else if (event.key === 'Escape' && lit !== null) lit = null
    else return
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<div
  class="plot"
  role="slider"
  tabindex={skipped ? -1 : 0}
  aria-label={since ? say('graph.label.since', { label, at: since }) : label}
  aria-valuemin={1}
  aria-valuemax={count}
  aria-valuenow={(at ?? count - 1) + 1}
  aria-valuetext={reads ? say('graph.then', { span: reads[0]!.when, value: words(reads) }) : say('graph.now', { value: words(null) })}
  bind:contentRect={box}
  onpointermove={point}
  onpointerleave={() => (lit = null)}
  onblur={() => (lit = null)}
  {onkeydown}
>
  <Layers {specs} {look} {divided} size={{ width, height }} lit={at} />
  {#if hole * width >= ROOM}<span style:width="{hole * 100}%" aria-hidden="true"><i>{say('graph.since', { at: since })}</i></span>{/if}
</div>

<style>
  .plot { position: relative; height: 100%; touch-action: pan-y; overflow: clip; overflow-clip-margin: 6px; }
  span { position: absolute; top: 0; bottom: 0; left: 0; display: grid; place-items: center; font-size: 11px; line-height: 13px; color: var(--muted); text-align: center; pointer-events: none; }
  i { padding: 0 4px; font-style: normal; background: var(--card); }
  .plot:focus-visible { outline-offset: 3px; border-radius: 3px; }
</style>
