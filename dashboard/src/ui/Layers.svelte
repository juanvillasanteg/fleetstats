<!-- What is drawn of a graph. Of one series, or its two halves if it goes both ways; of two, the second
     hanging down; or of two and what they add up to, the first one over the whole (model/graph.ts). -->
<script lang="ts">
  import type { Look, Size } from '../charts/plan.ts'
  import { HANGS_AT, layersOf, waysOf, type Divided, type Toned } from '../model/graph.ts'
  import Graph from './Graph.svelte'

  type Props = { specs: readonly Toned[]; look: Look; divided: readonly Divided[]; size: Size; lit?: number | null }
  let { specs, look, divided, size, lit = null }: Props = $props()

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
</script>

{#each layers as { spec, divided, height, name, part, lit }, i (i)}
  <div class={name} style:height="{height}px"><Graph {spec} {look} {divided} {part} size={{ width: size.width, height }} {lit} /></div>
{/each}

<style>
  .half { position: relative; }
  .down { transform: scaleY(-1); }
  .down.second { opacity: var(--hung); --fade: var(--hung); }
  .over { position: absolute; inset: 0; }
</style>
