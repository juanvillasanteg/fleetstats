<!-- A graph's paths, as charts/plan.ts gives them. Svelte writes only the ones that change. -->
<script lang="ts">
  import { getContext } from 'svelte'
  import { shapesOf, stopsOf, type Look, type Size, type Spec } from '../charts/plan.ts'
  import type { Divided } from '../model/graph.ts'
  import { isCalm } from './drag.ts'

  type Props = { spec: Spec; look: Look; divided: Divided; size: Size; lit?: number | null; /** What this is a part of, when that is drawn behind it. */ whole?: Divided['slots'] | null }
  let { spec, look, divided, size, lit = null, whole = null }: Props = $props()

  const id = $props.id()
  const shapes = $derived(shapesOf(spec, look, divided.slots, divided.frame, size, lit, whole))
  const gradients = $derived(
    look.style === 'bars' ? [] : [{ name: `${id}-line`, stops: stopsOf(spec, look, size) }, { name: `${id}-area`, stops: stopsOf(spec, look, size, true) }]
  )
  const inked = (ink: string): string | null => (ink === 'area' ? `url(#${id}-area)` : null)
  const stroked = (ink: string): string | null => (ink === 'line' || /^pixels(?!.*over)/.test(ink) ? `url(#${id}-line)` : null)

  /** Shorter stretches would keep the graph moving most of the time. */
  const ROLLS_FROM_MS = 10_000
  let svg: SVGSVGElement
  let before: Divided['frame'] | null = null
  const isCovered = getContext<(() => boolean) | undefined>('covered')
  // When a stretch of time is over, the graph moves on by one; but not as it is uncovered, for one that
  // was over before.
  $effect(() => {
    const { frame } = divided
    const moved = before && before.n === frame.n && before.step === frame.step && before.end + before.step === frame.end
    if (moved && frame.step >= ROLLS_FROM_MS && !isCalm()) {
      svg.animate([{ transform: `translateX(${100 / frame.n}%)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2, .7, .2, 1)' })
    }
    before = isCovered?.() ? null : frame
  })
</script>

<svg bind:this={svg} class={['graph', lit !== null && 'reading']} aria-hidden="true">
  {#if gradients.length}
    <defs>
      {#each gradients as { name, stops } (name)}
        <linearGradient id={name} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={size.height} y2="0">
          {#each stops as { at, ink, opacity }, i (i)}<stop class="stop-{ink}" offset={at} stop-opacity={opacity} />{/each}
        </linearGradient>
      {/each}
    </defs>
  {/if}
  {#each shapes as { ink, d } (ink)}<path class={ink} {d} fill={inked(ink)} stroke={stroked(ink)} />{/each}
</svg>
