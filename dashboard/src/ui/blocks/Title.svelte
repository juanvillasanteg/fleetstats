<!-- Over what is in a card of its own in a panel: what it is, a word or two of it and its figure. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Figure, Note } from '../../model/view.ts'
  import Hint from '../Hint.svelte'
  import Pill from './Pill.svelte'
  let { title, named = false, note, longest, figure = null, idle, chosen = null, read = false, onclear, children }: { title: Note; /** It is a name of any length: it gives way, and not what is beside it. */ named?: boolean; note?: Note; /** The longest that the note can be: it always has its room, and what is beside it gives way. */ longest?: string; figure?: Figure | null; /** What goes there while the note is empty. */ idle?: Snippet; /** The stretch that is chosen in its graph, which goes in the place of the note and the figure but while something is being `read`. */ chosen?: { hours: string; time: Note } | null; read?: boolean; onclear?: () => void; children?: Snippet } = $props()
  const isSaid = $derived(!chosen || read)
</script>

<h2 class={[children && 'with']}>
  <Hint note={title} class={named || longest || chosen ? 'cut' : undefined} />{#if isSaid}<small class={['cut', (named || longest) && 'whole']} data-longest={longest}>{#if note?.text}<Hint {note} />{:else}{@render idle?.()}{/if}</small>{/if}
  {#if figure}<b class={[figure.red && 'red', !isSaid && 'room']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  {#if chosen}<Pill hours={chosen.hours} time={chosen.time} aside={read} onclear={() => onclear?.()} />{/if}
  {@render children?.()}
</h2>

<style>
  h2 { display: flex; align-items: center; gap: 8px; min-height: 22px; margin-bottom: 9px; line-height: 18px; white-space: nowrap; }
  /* A note of two lines takes as much as the figure beside it, and nothing moves. */
  h2 > small { flex: 1; text-align: right; white-space: pre; line-height: 11px; }
  /* With buttons, which are taller: they do not touch what is under them, and it stays where it is with a
     note of two lines too. */
  .with { min-height: 22px; margin-bottom: 10px; }
  /* What gives way is first the sides of the buttons, and then the title. */
  h2 > .whole { flex: 1 0 auto; }
  .whole::before { content: attr(data-longest); display: block; height: 0; overflow: hidden; visibility: hidden; }
  b { font-size: 17px; line-height: 22px; letter-spacing: -.02em; }
  /* The heading is as tall without it. */
  .room { width: 0; margin-left: -8px; visibility: hidden; }
  b small { margin-left: 2px; font-weight: 500; letter-spacing: 0; }
</style>
