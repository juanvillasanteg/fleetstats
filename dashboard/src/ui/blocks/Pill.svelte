<!-- The stretch of a graph that is chosen, in the heading of its card: from when to when it goes, how long it is or how
     much of it was read, and a cross to go back to all of the graph. -->
<script lang="ts">
  import type { Note } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import Hint from '../Hint.svelte'
  import Icon from '../Icon.svelte'
  let { hours, time, aside = false, onclear }: { hours: string; time: Note; /** Something else is said in its place just now. It is still there for the keyboard. */ aside?: boolean; onclear: () => void } = $props()

  function clear(event: MouseEvent & { currentTarget: HTMLElement }): void {
    // The button goes with what it is of: the keyboard goes on from the graph.
    event.currentTarget.closest('[data-graph]')!.querySelector<HTMLElement>('.plot')!.focus({ preventScroll: true })
    onclear()
  }
</script>

<span class={['pill', aside && 'spoken']}>
  <b>{hours}</b><Hint note={time} class="cut" />
  <button type="button" aria-label={say('stretch.all')} title={say('stretch.all')} onclick={clear}><Icon name="close" size={10} /></button>
</span>

<style>
  /* It takes no more height than the text beside it, whatever that is. The title gives way to all of it, and only then
     does its time. */
  .pill { flex: none; max-width: calc(100% - 8px); display: flex; align-items: center; gap: 6px; height: 20px; margin: -2px 0 -1px auto; translate: 0 -.5px; padding-left: 8px; border-radius: 8px; font-size: 11px; font-weight: 400; background: color-mix(in srgb, var(--fg) 11%, var(--card)); color: var(--muted); }
  b { color: var(--fg); letter-spacing: 0; }
  button { flex: none; width: 22px; height: 20px; display: grid; place-items: center; margin-left: -4px; border-radius: 8px; color: var(--muted); }
  button:hover { background: color-mix(in srgb, var(--fg) 20%, var(--card)); color: var(--fg); }
</style>
