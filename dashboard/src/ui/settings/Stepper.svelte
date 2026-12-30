<!-- A percentage that goes up and down one by one, or on and on while a button is held. Orca writes all the settings each
     time that one is kept, so it is kept once, when it stops there. -->
<script lang="ts">
  import { onDestroy } from 'svelte'
  import { percent } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Icon from '../Icon.svelte'

  /** Held for as long, it goes on by itself, and as often; and for as long without another step it has stopped, ms. */
  const HOLD = 400
  const AGAIN = 60
  const STOPPED = 400

  type Props = {
    name: string
    /** Null while it is not known, and then there is nothing to change. */
    value: number | null
    min: number
    max: number
    onpick: (value: number) => void
  }
  let { name, value, min, max, onpick }: Props = $props()

  /** Where it has gone and is not kept yet; and what there is, as the ones beside it can have come nearer meanwhile. */
  let going = $state<number | null>(null)
  const shown = $derived(going === null ? value : Math.min(max, Math.max(min, going)))
  const canGo = (by: number): boolean => shown !== null && shown + by >= min && shown + by <= max
  /** For the next step or, with no button held, for it to have stopped. */
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = (then: () => void, ms: number): void => {
    clearTimeout(timer)
    timer = setTimeout(then, ms)
  }

  function step(by: number): void {
    if (canGo(by)) going = shown! + by
  }
  function goOn(by: number): void {
    step(by)
    if (canGo(by)) wait(() => goOn(by), AGAIN)
  }
  function hold(event: MouseEvent, by: number): void {
    if (event.button) return
    step(by)
    wait(() => goOn(by), HOLD)
    window.addEventListener('mouseup', () => wait(keep, STOPPED), { once: true })
  }
  /** With the keyboard, or a screen reader, there is only the click. */
  function press(event: MouseEvent, by: number): void {
    if (event.detail) return
    step(by)
    wait(keep, STOPPED)
  }
  function keep(): void {
    clearTimeout(timer)
    const next = shown
    going = null
    if (next !== null && next !== value) onpick(next)
  }
  onDestroy(keep)
</script>

<!-- Whoever goes to something else, or to another window, has stopped. -->
<div class="stepper" role="group" aria-label={name} onfocusout={({ currentTarget, relatedTarget }) => currentTarget.contains(relatedTarget as Node | null) || keep()}>
  {@render button(-1)}
  <output>{shown === null ? say('step.unknown') : percent(shown)}</output>
  {@render button(1)}
</div>

{#snippet button(by: 1 | -1)}
  <button type="button" aria-label={say(by < 0 ? 'step.less' : 'step.more')} aria-disabled={!canGo(by)} onmousedown={(event) => hold(event, by)} onclick={(event) => press(event, by)}><Icon name={by < 0 ? 'minus' : 'plus'} size={13} /></button>
{/snippet}

<style>
  .stepper { flex: none; display: flex; align-items: center; border-radius: 9px; background: var(--track); }
  output { min-width: 40px; text-align: center; font-weight: 600; }
  button { width: 30px; height: 28px; display: grid; place-items: center; border-radius: 9px; }
  button:hover:not([aria-disabled='true']) { background: color-mix(in srgb, var(--fg) 20%, var(--card)); }
  button[aria-disabled='true'] { color: var(--muted); opacity: .55; cursor: default; }
</style>
