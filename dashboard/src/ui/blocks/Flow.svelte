<!-- What comes in, upwards, and what goes out, downwards, each in its own scale. -->
<script lang="ts">
  import type { Look } from '../../charts/plan.ts'
  import type { Read } from '../../model/graph.ts'
  import type { Chart, Out } from '../../model/view.ts'
  import { inWords, split } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Plot from '../Plot.svelte'

  type Props = { down: Chart; up: Chart; host: string; look: Look; period: number; now: number; onout: (out: Out | null) => void }
  let { down, up, host, look, period, now, onout }: Props = $props()

  const valueOf = (chart: Chart, read: Read): string => (read.value === null ? '–' : chart.show(read.value))
  function words(reads: Read[] | null): string {
    if (reads) return say('graph.then', { span: reads[0]!.when, value: `${down.title} ${valueOf(down, reads[0]!)}, ${up.title} ${valueOf(up, reads[1]!)}` })
    const current = [down, up].map(({ title, figure }) => `${title} ${figure ? `${figure.value} ${figure.unit}` : say('graph.none')}`)
    return say('graph.now', { value: current.join(', ') })
  }
  function read(reads: Read[] | null): void {
    if (!reads) return onout(null)
    const figure = split(valueOf(down, reads[0]!))
    onout({ figure: { ...figure, value: `↓${figure.value}` }, note: `↑${valueOf(up, reads[1]!)} · ${reads[0]!.when}` })
  }
</script>

<div class="flow"><Plot specs={[down, up]} {look} {period} {now} label={say('graph.label', { part: say('part.network'), host, time: inWords(period) })} {words} onread={read} /></div>

<style>
  .flow { height: 54px; background: linear-gradient(var(--hair) 0 0) 0 60% / 100% 1px no-repeat; }
</style>
