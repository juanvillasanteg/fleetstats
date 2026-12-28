<!-- What is drawn of a graph. Of one series, or its two halves if it goes both ways; of two, the second
     hanging down; or of two and what they add up to, the first one over the whole (model/graph.ts). They move on
     together, and with what is chosen of them (charts.css). -->
<script lang="ts">
  import { getContext } from 'svelte'
  import { edgesOf, type Look, type Size } from '../charts/plan.ts'
  import type { Span } from '../charts/slots.ts'
  import { HANGS_AT, layersOf, waysOf, type Divided, type Toned } from '../model/graph.ts'
  import { isCalm } from './drag.ts'
  import Graph from './Graph.svelte'

  type Props = { specs: readonly Toned[]; look: Look; divided: readonly Divided[]; size: Size; lit?: number | null; /** What is chosen of it: the rest goes dim, but for what is read. */ stretch?: Span | null; now?: number }
  let { specs, look, divided, size, lit = null, stretch = null, now }: Props = $props()

  const SHARES = [HANGS_AT, 1 - HANGS_AT]
  const toneOf = ({ tone }: Toned): string => (tone ? ` tone tone-${tone}` : '')

  /** From the back to the front. */
  const layers = $derived.by(() => {
    const { height } = size
    if (specs[0]!.bothWays) return waysOf(specs[0]!, divided[0]!, look.style, lit).map((way, i) => ({ ...way, height: height / 2, name: `half${i ? ' down' : ''}`, part: false }))
    if (specs.length < 3) return specs.map((spec, i) => ({ spec, divided: divided[i]!, height: specs.length === 1 ? height : height * SHARES[i]!, name: `half${toneOf(spec)}${i ? ' down second' : ''}`, part: false, lit }))
    // Under a line, enough of each colour to see that one is on top of the other.
    const [first, second, whole] = specs.map((spec) => ({ ...spec, fills: look.style === 'lines' })) as [Toned, Toned, Toned]
    const { behind, front, alone } = layersOf(divided, look.style)
    return [
      { spec: whole, divided: behind, height, name: `over${toneOf(second)} weak second${second.tone === first.tone ? ' same' : ''}`, part: false, lit },
      { spec: first, divided: front, height, name: `over${toneOf(first)}`, part: true, lit },
      ...(alone ? [{ spec: whole, divided: alone, height, name: `over${toneOf(first)}`, part: false, lit }] : [])
    ]
  })

  /** A line is read with a mark that is wider than its stretch of time: so much at each side. */
  const MARK_PX = 6
  /** Where in it what is chosen and what is read are, for charts.css to dim the rest. */
  const style = $derived.by(() => {
    const { frame } = divided[0]!
    if (!stretch) return undefined
    // Where none of it is drawn, all is the rest.
    const chosen = edgesOf(stretch, look.style, frame, size.width, now) ?? [0, 0]
    const { start, step } = frame
    const read = lit === null ? null : edgesOf({ from: start + lit * step, to: start + (lit + 1) * step }, look.style, frame, size.width)
    const mark = look.style === 'lines' ? MARK_PX : 0
    return `--from: ${chosen[0]}px; --to: ${chosen[1]}px;${read ? ` --lit-from: ${read[0] - mark}px; --lit-to: ${read[1] + mark}px` : ''}`
  })

  /** Shorter stretches would keep the graph moving most of the time. */
  const ROLLS_FROM_MS = 10_000
  let root: HTMLElement
  let before: Divided['frame'] | null = null
  const isCovered = getContext<(() => boolean) | undefined>('covered')
  // When a stretch of time is over, the graph moves on by one; but not as it is uncovered, for one that
  // was over before.
  $effect(() => {
    const { frame } = divided[0]!
    const moved = before && before.n === frame.n && before.step === frame.step && before.end + before.step === frame.end
    if (moved && frame.step >= ROLLS_FROM_MS && !isCalm()) {
      root.animate([{ transform: `translateX(${100 / frame.n}%)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2, .7, .2, 1)' })
    }
    before = isCovered?.() ? null : frame
  })
</script>

<div class={['layers', style && 'chosen']} {style} bind:this={root}>
  {#each layers as { spec, divided, height, name, part, lit }, i (i)}
    <div class={name} style:height="{height}px"><Graph {spec} {look} {divided} {part} size={{ width: size.width, height }} {lit} /></div>
  {/each}
</div>

<style>
  .layers { position: absolute; inset: 0; }
  .half { position: relative; }
  .down { transform: scaleY(-1); }
  .down.second { opacity: var(--hung); --fade: var(--hung); }
  .over { position: absolute; inset: 0; }
</style>
