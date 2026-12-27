<!-- The name of a host, written where it is. Enter, the tick or going somewhere else keeps it; Escape and the cross
     leave it as it was. When it is not kept that is said, and what was written stays. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { TEXT_LIMITS } from '../../../src/bounds.ts'
  import { nameToKeep } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'

  type Props = {
    /** What the host is called now, and what it goes by without that. */
    name: string
    own: string
    /** Keeps another, or an empty one to go by its own; false when it was not kept. */
    keep: (name: string) => Promise<boolean>
    /** `focused`: the focus was still here, and has nowhere to go. */
    onclose: (focused: boolean) => void
  }
  let { name, own, keep, onclose }: Props = $props()

  const before = untrack(() => name)
  let text = $state(before)
  let busy = $state(false)
  let refused = $state(false)
  let closed = false
  let root = $state<HTMLElement>()

  function close(): void {
    // Taking the field out of the page is going out of it too.
    if (closed) return
    closed = true
    onclose(document.hasFocus() && root?.contains(document.activeElement) === true)
  }
  async function save(): Promise<void> {
    if (closed || busy) return
    // One that nobody has touched is not another, whatever the host has come to be called meanwhile.
    const next = text === before ? null : nameToKeep(text, name, own)
    if (next === null) return close()
    busy = true
    refused = false
    const isKept = await keep(next)
    busy = false
    if (isKept) close()
    else refused = true
  }

  function onkeydown(event: KeyboardEvent): void {
    // While a word is composed, as in Japanese or Chinese, both keys are for that.
    if (event.isComposing) return event.stopPropagation()
    if (event.key === 'Escape') close()
    else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) void save()
    else return
    event.preventDefault()
  }
  /** Pressing one of the buttons, or between them, is not going out of the field. */
  function onmousedown(event: MouseEvent): void {
    if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
  }
  /** The person goes somewhere else. When it is the field that goes, with its host or its page, nobody has said that
   *  the name is ready: a moment later it is not there, or cannot be used. */
  function onfocusout({ relatedTarget }: FocusEvent): void {
    if (root?.contains(relatedTarget as Node | null)) return
    queueMicrotask(() => root?.isConnected && !root.closest('[inert]') && void save())
  }
  function begin(input: HTMLInputElement): void {
    input.focus({ preventScroll: true })
    input.select()
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class={['naming', refused && 'refused']} bind:this={root} {onkeydown} {onmousedown} {onfocusout}>
  <div class="row">
    <input type="text" aria-label={say('name.field')} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength={TEXT_LIMITS.label} placeholder={own} readonly={busy} bind:value={text} oninput={() => (refused = false)} {@attach begin} />
    <button type="button" class="round keep" aria-label={say('name.keep')} onclick={save}><Icon name="check" /></button>
    <button type="button" class="round" aria-label={say('name.leave')} onclick={close}><Icon name="close" /></button>
  </div>
  <p class="about" role="status">{refused ? say('name.refused') : ''}</p>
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
