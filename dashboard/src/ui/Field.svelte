<!-- Something that a person writes where it is, as the name of a host. Enter, the tick or going somewhere else keeps it;
     Escape and the cross leave it as it was. When it is not kept that is said, and what was written stays. -->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'

  type Props = {
    /** What there is, and what is there while nothing is written. */
    value: string
    placeholder: string
    /** What it is, for a screen reader; and how long it can be. */
    label: string
    max: number
    /** Keeps what was written; what to say when it was not kept, or null. */
    keep: (text: string) => Promise<string | null>
    /** The field is done with, or gone with its host or its page: it is said once, so what comes late closes no other.
     *  `focused`: it had the focus, which has nowhere to go. */
    onclose: (focused: boolean) => void
  }
  let { value, placeholder, label, max, keep, onclose }: Props = $props()

  const before = untrack(() => value)
  let text = $state(before)
  let busy = $state(false)
  let refused = $state<string | null>(null)
  let closed = false
  /** The person is in it, wherever the focus is: another window can have it, or nothing. Who writes in it is, too: the
   *  buttons of another field do not take the focus from this one. */
  let inside = true
  let root = $state<HTMLElement>()
  const isFocused = (): boolean => inside && document.hasFocus() && root?.contains(document.activeElement) === true

  function close(focused = false): void {
    if (closed) return
    closed = true
    onclose(focused)
  }
  onDestroy(close)
  async function save(): Promise<void> {
    if (closed || busy) return
    // One that nobody has touched is not another, whatever there has come to be meanwhile.
    if (text !== before) {
      busy = true
      refused = null
      refused = await keep(text)
      busy = false
      if (refused !== null) return
    }
    close(isFocused())
  }
  /** As it was. Not while it is being saved, when it is late for that. */
  function leave(): void {
    if (!busy) close(isFocused())
  }

  function onkeydown(event: KeyboardEvent): void {
    // While a word is composed, as in Japanese or Chinese, both keys are for that.
    if (event.isComposing) return event.stopPropagation()
    if (event.key === 'Escape') leave()
    else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) void save()
    else return
    event.preventDefault()
  }
  /** Pressing one of the buttons, or between them, is not going out of the field; anywhere else in the panel, it is. */
  function onmousedown(event: MouseEvent): void {
    if (!root?.contains(event.target as Node)) {
      if (inside) go()
    } else if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
  }
  /** The keyboard, or a screen reader, takes the focus to something else. Losing it to nothing is of nobody here:
   *  another window has it, or something has moved. And when the page goes, what comes in front takes it. */
  function onfocusout({ relatedTarget }: FocusEvent): void {
    if (relatedTarget && !root?.contains(relatedTarget as Node) && !root?.closest('[inert]')) go()
  }
  function go(): void {
    inside = false
    void save()
  }
  function oninput(): void {
    inside = true
    refused = null
  }
  function begin(input: HTMLInputElement): void {
    input.focus({ preventScroll: true })
    input.select()
  }
</script>

<svelte:window onmousedowncapture={onmousedown} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['naming', refused !== null && 'refused']} bind:this={root} {onkeydown} onfocusin={() => (inside = true)} {onfocusout}>
  <div class="row">
    <input type="text" aria-label={label} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength={max} {placeholder} readonly={busy} bind:value={text} {oninput} {@attach begin} />
    <button type="button" class="round keep" aria-label={say('name.keep')} onclick={save}><Icon name="check" /></button>
    <button type="button" class="round" aria-label={say('name.leave')} onclick={leave}><Icon name="close" /></button>
  </div>
  <p class="about" role="status">{refused ?? ''}</p>
</div>

<style>
  /* As tall as the title it takes the place of, and its text where that was. */
  .naming { flex: 1; min-width: 0; font-weight: 600; }
  .row { height: 24px; display: flex; align-items: center; gap: 5px; }
  .row input { flex: 1; width: 0; min-width: 0; height: 26px; padding: 0 var(--side, 6px); border-radius: 8px; font: inherit; letter-spacing: inherit; outline: 2px solid var(--ring); outline-offset: -2px; }
  .row .round { width: 26px; height: 26px; }
  .row .keep { background: var(--fg); color: var(--bg); }
  .row .keep:hover { background: var(--hi); }
  .about { padding-left: var(--side, 6px); font-weight: 400; letter-spacing: 0; }
</style>
