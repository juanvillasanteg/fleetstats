<!-- What something is at now, large, and a word or two beside it, or in its place. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { Cell, Figure, Note } from '../model/view.ts'
  import { longest } from '../text/figures.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Hint from './Hint.svelte'
  type Props = { figure: Figure | null; note: Note; /** What goes after the note, for as much as there is room. */ more?: readonly string[]; /** They go under the figure before any of that is left out. */ under?: boolean; /** What they say is being read off a drawing, and is not what there is now. */ reading: boolean; /** What it holds, to draw it after the figure. */ battery?: Cell | undefined }
  let { figure, note, more = [], under = false, reading, battery }: Props = $props()

  const lines = $derived(note.text.split('\n'))
  /** How high they would be with the longest figures there can be. The note goes under the large one by that, and not by
   *  what there is now: the card is as tall with any reading. One of two lines has a rule of its own. */
  let longestHigh = $state(0)
  const most = $derived(note.text && lines.length === 1 ? figure?.most : undefined)
  let row: HTMLElement
  /** How high it was when it began to be read: what is drawn under it stays where it is. It is not observed, as the
   *  longest is: that one changes it, and the browser says so as an error when what holds it is observed too. */
  let kept = $state(0)
  $effect.pre(() => void (kept = reading ? untrack(() => kept || row.clientHeight) : 0))
</script>

<div class={['figures', reading && 'reading', most && longestHigh > 30 && 'below']} style:min-height={reading ? `${kept}px` : undefined} bind:this={row}>
  {#if figure && most}
    <span class="longest" aria-hidden="true" bind:clientHeight={longestHigh}>
      <b data-text={most}><small data-text={figure.unit}></small></b>{#if battery}<i></i>{/if}<span data-text={longest([note.text, ...(under ? more : [])].join(' · '))}></span>
    </span>
  {/if}
  {#if figure}<b class={['big', figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>{/if}
  {#if battery}<BatteryCell {...battery} />{/if}
  {#if more.length}
    <span class={['note tail', under && 'under']}><Hint {note} class="cut" />{#each more as text (text)}<span>{` · ${text}`}</span>{/each}</span>
  {:else if lines.length > 1}
    <Hint {note} class="note both">{#each lines as line, i (i)}<span>{#if i}<i>{' · '}</i>{/if}{line}</span>{/each}</Hint>
  {:else}
    <Hint {note} class="note cut" />
  {/if}
</div>

<style>
  /* Half a figure would be another one: a note with no room beside the large one goes under it. */
  .figures, .longest { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; min-width: 0; min-height: 30px; }
  .figures { position: relative; }
  .below > :global(.note) { flex-basis: 100%; }
  /* Never seen. In it the battery is only as wide as it is. */
  .longest { position: absolute; inset: 0 0 auto; overflow: hidden; visibility: hidden; pointer-events: none; white-space: nowrap; }
  .longest [data-text]::before { content: attr(data-text); }
  .longest i { width: 23px; margin: 0; }
  .figures :global(.cell) { align-self: center; }
  .figures :global(.note), .longest > span { font-size: 11px; line-height: 16px; color: var(--muted); }
  .reading :global(.note) { flex: 1; }
  /* As wide as the note, and what is left of the line is for what goes after it: with no room for one of
     them, that one and the next go to a line that is not seen. */
  .tail { flex: 1 1 0; display: flex; flex-wrap: wrap; min-width: min-content; max-width: 100%; height: 16px; overflow: hidden; white-space: pre; }
  .under { flex-basis: auto; }
  /* One after the other or, with no room beside 100%, whatever there is now, one under the other. The second line
     takes no height, for nothing to move. The dot is before its line, in the gap: at the start it is out of sight. */
  .figures > :global(.both) { flex: 1 1 0; display: flex; flex-wrap: wrap; column-gap: 9px; min-width: min-content; max-width: calc(100% - 62px); height: 11px; line-height: 11px; white-space: pre; clip-path: inset(0 0 -11px); }
  i { display: inline-block; width: 9px; margin-left: -9px; text-align: center; font-style: normal; }
</style>
