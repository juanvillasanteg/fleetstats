<!-- The part of a graph that is drawn and read: with the pointer over it or the arrow keys on it, it
     says what there was at one moment. Of one series; of two, the second hanging down; or of two and
     what they add up to, the first one over the whole (model/graph.ts). -->
<script lang="ts">
  import type { Look, Spec } from '../charts/plan.ts'
  import { slotAt } from '../charts/slots.ts'
  import { divideAll, HANGS_AT, readAt, type Read } from '../model/graph.ts'
  import type { Tone } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import Graph from './Graph.svelte'

  type Props = {
    specs: readonly (Spec & { tone?: Tone })[]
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

  const SHARES = [HANGS_AT, 1 - HANGS_AT]

  let box = $state.raw<DOMRectReadOnly>()
  let lit = $state<number | null>(null)
  const width = $derived(box?.width ?? 0)
  const height = $derived(box?.height ?? 0)
  const divided = $derived(divideAll(specs, look.style, width, period, now))
  /** What is drawn, from the back to the front. */
  const layers = $derived.by(() => {
    if (specs.length < 3) return specs.map((spec, i) => ({ spec, divided: divided[i]!, height: specs.length === 1 ? height : height * SHARES[i]!, name: i ? 'half down' : 'half', whole: null }))
    // Under a line, enough of each colour to see that one is on top of the other.
    const [first, second, whole] = specs.map((spec) => ({ ...spec, fills: look.style === 'lines' })) as [Props['specs'][0], Props['specs'][0], Props['specs'][0]]
    return [
      { spec: whole, divided: divided[2]!, height, name: `over tone tone-${second.tone} second`, whole: null },
      { spec: first, divided: divided[0]!, height, name: `over tone tone-${first.tone}`, whole: divided[2]!.slots }
    ]
  })
  const count = $derived(divided[0]!.slots.length)
  const at = $derived(lit === null ? null : Math.min(lit, count - 1))
  const reads = $derived(at === null ? null : divided.map((one) => readAt(one, look.style, at)))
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
  tabindex={skipped ? -1 : 0}
  aria-label={label}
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
  {#each layers as { spec, divided, height, name, whole }, i (i)}
    <div class={name} style:height="{height}px"><Graph {spec} {look} {divided} {whole} size={{ width, height }} lit={at} /></div>
  {/each}
</div>

<style>
  .plot { position: relative; height: 100%; touch-action: pan-y; overflow: clip; overflow-clip-margin: 6px; }
  .plot:focus-visible { outline-offset: 3px; border-radius: 3px; }
  .half { position: relative; }
  .down { transform: scaleY(-1); opacity: .62; }
  .over { position: absolute; inset: 0; }
</style>
