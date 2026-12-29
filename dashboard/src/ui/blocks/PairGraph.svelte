<!-- Two series in one graph on a card. Its figures are those of its card, or it has its own under it. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import { leadOf, type Out, type Pair, type Whose } from '../../model/view.ts'
  import ChartArea from './ChartArea.svelte'
  import Parts from './Parts.svelte'

  type Props = { pair: Pair; height: number; leads?: boolean; under?: 'now' | 'moved'; axes?: boolean; /** What the peaks over its bars are goes under it too. */ highest?: boolean; whose: Whose; look: Look; period: number; now: number; onout: (out: Out | null) => void }
  let { pair, height, leads, under, axes = false, highest = false, whose, look, period, now, onout }: Props = $props()

  let reads = $state.raw<Read[] | null>(null)
  function read(next: Read[] | null): void {
    reads = next
    if (leads) onout(next && leadOf(pair, next))
  }
</script>

<ChartArea drawn={pair} {axes} {height} {whose} {look} {period} {now} onread={read} />
{#if under}<Parts {pair} reads={under === 'now' ? reads : null} {look} {highest} timed={!leads} moved={under === 'moved'} />{/if}
