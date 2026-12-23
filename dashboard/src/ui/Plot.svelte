<!-- The part of a graph that is drawn and read: with the pointer over it or the arrow keys on it, it
     says what there was at one moment. One series, or two with the second one hanging down. -->
<script lang="ts">
  import type { Look, Spec } from '../charts/plan.ts'
  import { slotAt } from '../charts/slots.ts'
  import { divide, readAt, type Read } from '../model/graph.ts'
  import Graph from './Graph.svelte'

  type Props = {
    specs: readonly [Spec] | readonly [Spec, Spec]
    look: Look
    period: number
    now: number
    label: string
    /** What is read, in words; of now, with null. */
    words: (reads: Read[] | null) => string
    onread: (reads: Read[] | null) => void
    onopen?: () => void
  }
  let { specs, look, period, now, label, words, onread, onopen }: Props = $props()

  /** What comes in has more room than what goes out. */
  const SHARES = [0.6, 0.4]

  let box = $state.raw<DOMRectReadOnly>()
  let lit = $state<number | null>(null)
  const width = $derived(box?.width ?? 0)
  const height = $derived(box?.height ?? 0)
  const halves = $derived(specs.map((spec, i) => ({ spec, divided: divide(spec, look.style, width, period, now), size: { width, height: specs.length === 1 ? height : height * SHARES[i]! } })))
  const count = $derived(halves[0]!.divided.slots.length)
  const at = $derived(lit === null ? null : Math.min(lit, count - 1))
  const reads = $derived(at === null ? null : halves.map(({ divided }) => readAt(divided, look.style, at)))
  $effect(() => onread(reads))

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
  tabindex="0"
  aria-label={label}
  aria-valuemin={1}
  aria-valuemax={count}
  aria-valuenow={(at ?? count - 1) + 1}
  aria-valuetext={words(reads)}
  bind:contentRect={box}
  onpointermove={point}
  onpointerleave={() => (lit = null)}
  onblur={() => (lit = null)}
  {onkeydown}
>
  {#each halves as { spec, divided, size }, i (i)}
    <div class={['half', i > 0 && 'down']} style:height="{size.height}px"><Graph {spec} {look} {divided} {size} lit={at} /></div>
  {/each}
</div>

<style>
  .plot { position: relative; height: 100%; touch-action: pan-y; overflow: clip; overflow-clip-margin: 6px; }
  .plot:focus-visible { outline-offset: 3px; border-radius: 3px; }
  .half { position: relative; }
  .down { transform: scaleY(-1); opacity: .62; }
</style>
