<!-- What something is at now, large, and a word or two beside it, or in its place. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Figure, Note } from '../model/view.ts'
  import Hint from './Hint.svelte'
  type Props = { figure: Figure | null; note: Note; /** After the note, where there is room for all of it. */ spare?: Note | null; /** What they say is being read off a drawing, and is not what there is now. */ reading: boolean; children?: Snippet }
  let { figure, note, spare = null, reading, children }: Props = $props()

  /** How high it is, but not of what is being read: what is drawn under it stays where it is. */
  let kept = $state(0)
</script>

<div class={['figures', reading && 'reading']} style:min-height={reading ? `${kept}px` : undefined} bind:clientHeight={null, (height: number) => { if (!reading) kept = height }}>
  {#if figure}<b class={['big', figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  {@render children?.()}
  <!-- What does not fit goes to a second line, which is not seen. -->
  <span class={['beside', spare && 'line']}><Hint {note} class="note cut" />{#if spare}<span class="note spare">{' · '}<Hint note={spare} /></span>{/if}</span>
</div>

<style>
  /* Half a figure would be another one: a note with no room beside the large one goes under it. */
  .figures { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; min-width: 0; min-height: 30px; }
  .figures :global(.cell) { align-self: center; }
  .figures :global(.note) { font-size: 11px; line-height: 16px; color: var(--muted); }
  .beside { display: flex; min-width: 0; }
  .reading .beside { flex: 1; }
  .line { flex-wrap: wrap; height: 16px; overflow: hidden; }
  .spare { white-space: pre; }
</style>
