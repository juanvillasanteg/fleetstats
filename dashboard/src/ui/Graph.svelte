<!-- A graph's paths, as charts/plan.ts gives them. Svelte writes only the ones that change. -->
<script lang="ts">
  import { shapesOf, stopsOf, type Look, type Size, type Spec } from '../charts/plan.ts'
  import type { Divided } from '../model/graph.ts'

  type Props = { spec: Spec; look: Look; divided: Divided; size: Size; lit?: number | null; /** What it is a part of is drawn behind it. */ part?: boolean }
  let { spec, look, divided, size, lit = null, part = false }: Props = $props()

  const id = $props.id()
  const shapes = $derived(shapesOf(spec, look, divided.slots, divided.frame, size, lit, part))
  const gradients = $derived(
    look.style === 'bars' ? [] : [{ name: `${id}-line`, stops: stopsOf(spec, look, size) }, { name: `${id}-area`, stops: stopsOf(spec, look, size, true) }]
  )
  const inked = (ink: string): string | null => (ink === 'area' ? `url(#${id}-area)` : null)
  const stroked = (ink: string): string | null => (ink === 'line' || /^pixels(?!.*over)/.test(ink) ? `url(#${id}-line)` : null)
</script>

<svg class={['graph', lit !== null && 'reading']} aria-hidden="true">
  {#if gradients.length}
    <defs>
      {#each gradients as { name, stops } (name)}
        <linearGradient id={name} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={size.height} y2="0">
          {#each stops as { at, ink, opacity }, i (i)}<stop class={ink} offset={at} stop-opacity={opacity} />{/each}
        </linearGradient>
      {/each}
    </defs>
  {/if}
  {#each shapes as { ink, d } (ink)}<path class={ink} {d} fill={inked(ink)} stroke={stroked(ink)} />{/each}
</svg>
