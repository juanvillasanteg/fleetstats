<!-- What is drawn of a graph. Of one series; of two, the second hanging down; or of two and what they add
     up to, the first one over the whole (model/graph.ts). -->
<script lang="ts">
  import type { Look, Size } from '../charts/plan.ts'
  import { HANGS_AT, type Divided, type Toned } from '../model/graph.ts'
  import Graph from './Graph.svelte'

  type Props = { specs: readonly Toned[]; look: Look; divided: readonly Divided[]; size: Size; lit?: number | null }
  let { specs, look, divided, size, lit = null }: Props = $props()

  const SHARES = [HANGS_AT, 1 - HANGS_AT]
  const toneOf = ({ tone }: Toned): string => (tone ? ` tone tone-${tone}` : '')

  /** From the back to the front. */
  const layers = $derived.by(() => {
    const { height } = size
    if (specs.length < 3) return specs.map((spec, i) => ({ spec, divided: divided[i]!, height: specs.length === 1 ? height : height * SHARES[i]!, name: `half${toneOf(spec)}${i ? ' down second' : ''}`, whole: null }))
    // Under a line, enough of each colour to see that one is on top of the other.
    const [first, second, whole] = specs.map((spec) => ({ ...spec, fills: look.style === 'lines' })) as [Toned, Toned, Toned]
    return [
      { spec: whole, divided: divided[2]!, height, name: `over${toneOf(second)} weak second`, whole: null },
      { spec: first, divided: divided[0]!, height, name: `over${toneOf(first)}`, whole: divided[2]!.slots }
    ]
  })
</script>

{#each layers as { spec, divided, height, name, whole }, i (i)}
  <div class={name} style:height="{height}px"><Graph {spec} {look} {divided} {whole} size={{ width: size.width, height }} {lit} /></div>
{/each}

<style>
  .half { position: relative; }
  .down { transform: scaleY(-1); opacity: var(--hung); }
  .over { position: absolute; inset: 0; }
</style>
