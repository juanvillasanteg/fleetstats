<!-- The part of a graph that is drawn and read: with the pointer over it or the arrow keys on it, it
     says what there was at one moment. In a panel a stretch of it can be chosen. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import { divideAll, labelOf, readAt, whenOf, withPeaks, type Read, type Toned } from '../model/graph.ts'
  import { say } from '../text/index.ts'
  import Layers from './Layers.svelte'
  import type { Chooser } from './stretches.svelte.ts'
  import Track, { type Choice } from './Track.svelte'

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
    /** Only with this can a stretch be chosen; and what there is to say of the one that is, in words. */
    chooser?: Chooser | undefined
    heard?: string | undefined
    skipped?: boolean
  }
  let { specs, look, period, now, label, words, onread, onopen, chooser, heard, skipped }: Props = $props()

  let box = $state.raw<DOMRectReadOnly>()
  let lit = $state<number | null>(null)
  const width = $derived(box?.width ?? 0)
  const height = $derived(box?.height ?? 0)
  const divided = $derived(divideAll(specs, look.style, width, period, now))
  /** What is said is the same with the peaks. */
  const shown = $derived(look.peaks ? withPeaks(specs, divided) : divided)
  const { frame } = $derived(divided[0]!)
  const at = $derived(lit === null ? null : Math.min(lit, frame.n - 1))
  const reads = $derived(at === null ? null : divided.map((one) => readAt(one, look.style, at)))
  $effect(() => onread(reads))
  const since = $derived(specs.find(({ series }) => series.t.length)?.series.since)
  const value = $derived(reads ? say('graph.then', { span: whenOf(reads), value: words(reads) }) : (heard ?? say('graph.now', { value: words(null) })))
  const choice = $derived<Choice | null>(chooser ? { chooser, over: { from: now - period, to: now } } : null)
</script>

<Track {frame} bind:lit bind:box label={labelOf(label, since, period, now)} {value} {choice} {onopen} {skipped}>
  <Layers {specs} {look} divided={shown} size={{ width, height }} lit={at} stretch={chooser?.stretch} {now} />
</Track>
