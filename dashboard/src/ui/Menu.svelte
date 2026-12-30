<!-- A button and the menu it opens: arrow keys to move, Escape or a press elsewhere to close. With only one thing to
     choose there is no menu: the button does it. It is over everything, so nothing cuts it, and it takes no room
     from what its button is in: under the button or, where it does not fit, over it. -->
<script lang="ts" module>
  import type { System } from '../model/fleet.ts'
  import type { IconName } from './icons.ts'
  export type Item = {
    /** What it is of, where they come and go while they are on screen: the focus goes with it, and not with its place. */
    key?: string
    text: string
    /** The same for a screen reader, where the text says too little by itself. */
    spoken?: string
    /** Before it, for a host; or for what is among them and is not one. */
    system?: System | null
    sign?: IconName
    /** For whoever points at it, and for a screen reader. */
    why?: string | undefined
    /** Under the text, and at the end of the line. */
    detail?: string
    note?: string
    red?: boolean
    icon?: IconName
    /** The logo of a system in the place of the icon. */
    logo?: System
    /** One that is on or off, or one of several: the item shows a tick when it is on, at its end if it has an icon. */
    on?: boolean
    act: () => void
  }
</script>

<script lang="ts">
  import { onDestroy, tick, type Snippet } from 'svelte'
  import type { ClassValue } from 'svelte/elements'
  import { focusIn } from './focus.ts'
  import Icon from './Icon.svelte'
  import SystemIcon from './SystemIcon.svelte'

  type Props = {
    /** What the button is called, where its content does not say it, and the same for whoever points at it. */
    name?: string | undefined
    title?: string | undefined
    items: readonly (Item | 'line')[]
    /** Which side of the button it goes by, or its middle. */
    at?: 'start' | 'middle' | 'end'
    look?: ClassValue
    /** The one that opens it. */
    button?: HTMLElement | undefined
    open?: boolean
    /** There is nothing to choose for now. The button keeps the focus, and what it says. */
    disabled?: boolean
    children: Snippet
  }
  let { name, title, items, at = 'end', look = 'round', button = $bindable(), open = $bindable(false), disabled = false, children }: Props = $props()

  const id = $props.id()
  let root: HTMLElement
  const only = $derived(items.length === 1 && items[0] !== 'line' ? items[0] : null)
  const hasIcon = ({ icon, logo }: Item): boolean => Boolean(icon || logo)
  /** Some have an icon or a tick, so the text of all of them begins after that. */
  const hasMarks = $derived(items.some((item) => item !== 'line' && (hasIcon(item) || item.on !== undefined)))
  const buttons = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role^=menuitem]')]

  async function toggle(event: MouseEvent): Promise<void> {
    if (disabled) return
    if (only) return only.act()
    open = !open
    await tick()
    // Opened with the keyboard (a click with no pointer), the first item is ready to use. Else its button has the
    // keys, which not every browser gives to what is pressed.
    if (open) (event.detail === 0 ? buttons()[0] : button)?.focus()
  }
  function close(): void {
    open = false
    button?.focus({ preventScroll: true })
  }
  function onkeydown(event: KeyboardEvent): void {
    if (!open) return
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    if (event.key === 'Escape') close()
    else if (event.key === 'Tab') return void (open = false)
    else if (by) {
      const all = buttons()
      const at = all.indexOf(document.activeElement as HTMLElement)
      // With none of them in focus yet, the first one down and the last one up.
      const next = at < 0 && by < 0 ? all.length - 1 : at + by
      all[(next + all.length) % all.length]?.focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  function pick(item: Item): void {
    close()
    item.act()
  }
  $effect(() => {
    // There were several, and there is nothing to choose any more.
    if ((only || disabled) && open) close()
  })
  $effect.pre(() => {
    void items
    if (!open || !root?.contains(document.activeElement)) return
    // One that goes with the focus leaves it to the button: without it the keys would be for what is behind.
    void tick().then(() => {
      if (open && document.activeElement === document.body) button?.focus({ preventScroll: true })
    })
  })
  /** The host that it is of, where that is one of several. */
  let host: Element | null = null
  /** It is over everything, so it closes when something comes up over what its button is in. */
  function show(menu: HTMLElement): () => void {
    menu.showPopover()
    host = menu.closest('[data-id]')
    const covered = new MutationObserver(leave)
    covered.observe(menu.closest('[data-layer]')!, { attributeFilter: ['inert'] })
    return () => covered.disconnect()
  }
  /** It goes and nobody has closed it, with the focus that it had: that goes to the name of its host, to what else there is
   *  to press of it or, without it, to the first of what is in front. */
  function leave(): void {
    if (!open) return
    open = false
    void tick().then(() => {
      if (document.hasFocus() && document.activeElement === document.body) focusIn(document.querySelector('[data-layer]:not([inert])')!, host?.querySelector('[data-main]'), host?.querySelector('button'))
    })
  }
  onDestroy(leave)
  /** The press that closes the menu does nothing else. */
  function outside(event: PointerEvent): void {
    if (!open || root.contains(event.target as Node)) return
    open = false
    event.stopPropagation()
    const swallow = (click: Event): void => click.stopPropagation()
    window.addEventListener('click', swallow, { capture: true, once: true })
    window.addEventListener('pointerup', () => setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0), { once: true })
  }
</script>

<svelte:window onpointerdowncapture={outside} onblur={() => (open = false)} />

<!-- What it is in, as a card that opens and can be dragged, does not hear of what is pressed here. The list of the cards
     listens for itself, and Svelte would tell this after it: so the press that could begin to drag is stopped on its way.
     And the menu can have the focus, which a press on its edge would take out of it, and Escape would be for what is
     behind. -->
<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="pop" bind:this={root} style:--button="--{id}" {onkeydown} onclick={(event) => event.stopPropagation()}>
  <button type="button" {id} class={look} bind:this={button} aria-haspopup={only ? undefined : 'menu'} aria-expanded={only ? undefined : open} aria-disabled={disabled || undefined} aria-label={name} {title} onclick={toggle}>{@render children()}</button>
  {#if open}
    <div class="menu {at}" role="menu" tabindex="-1" aria-labelledby={id} popover="manual" onpointerdowncapture={(event) => event.stopPropagation()} {@attach show}>
      {#each items as item, i (item === 'line' ? `line ${i}` : (item.key ?? i))}
        {#if item === 'line'}
          <hr />
        {:else}
          <button type="button" role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on} aria-label={item.spoken} title={item.why} onclick={() => pick(item)}>
            {#if hasMarks}<span class={['mark', hasIcon(item) && 'muted']} aria-hidden="true">{#if item.icon}<Icon name={item.icon} />{:else if item.logo}<SystemIcon system={item.logo} size={14} />{:else if item.on}<Icon name="check" />{/if}</span>{/if}
            <span class="text"><span class="name">{#if item.system}<SystemIcon system={item.system} size={15} />{:else if item.sign}<Icon name={item.sign} size={15} />{/if}<span class="cut">{item.text}</span></span>{#if item.detail}<small class="cut">{item.detail}</small>{/if}</span>
            {#if item.note}<small class={[item.red && 'red']}>{item.note}</small>{/if}
            {#if item.on && hasIcon(item)}<Icon name="check" />{/if}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .pop { min-width: 0; flex: none; max-width: 100%; }
  .pop > button { anchor-name: var(--button); }
  /* The margins keep it off the edges of the panel, on the sides where it could reach them, and it is as wide as it can
     there: the browser takes one that does not fit across for one that fits nowhere. One that cannot put it beside
     anything has it in the middle. */
  .menu {
    width: min(226px, 100% - 7px); max-height: calc(100vh - 80px); overflow: hidden auto; scrollbar-width: none; padding: 5px; color: inherit;
    border-radius: 13px; border: 1px solid color-mix(in srgb, var(--fg) 14%, var(--bg)); background: color-mix(in srgb, var(--fg) 9%, var(--orca-popover, var(--bg))); box-shadow: var(--lift); animation: pop .12s ease-out;
  }
  @supports (position-area: bottom) {
    .menu { position-anchor: var(--button); position-area: bottom span-left; position-try-fallbacks: flip-block; margin: 6px 0 6px 7px; }
    .menu.start { position-area: bottom span-right; margin: 6px 7px 6px 0; }
    .menu.middle { position-area: bottom; margin: 6px 7px; width: min(226px, 100% - 14px); }
  }
  :global(.light) .menu { background: var(--orca-popover, var(--bg)); }
  @keyframes pop { from { opacity: 0; transform: translateY(-5px); } }
  .menu button { width: 100%; min-height: 32px; display: flex; align-items: center; gap: 7px; padding: 4px 9px; border-radius: 8px; }
  .menu button:has(> .mark) { padding-left: 6px; }
  .menu button:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--fg) 12%, transparent); outline: none; }
  hr { margin: 5px 9px; border: 0; border-top: 1px solid color-mix(in srgb, var(--fg) 14%, transparent); }
  .mark { width: 14px; flex: none; }
  .text { flex: 1; min-width: 0; }
  .text > * { display: block; line-height: 16px; }
  .text > .name { display: flex; align-items: center; gap: 6px; }
</style>
