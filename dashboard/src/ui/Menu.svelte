<!-- A button and the menu it opens: arrow keys to move, Escape or a press elsewhere to close. -->
<script lang="ts" module>
  import type { System } from '../model/fleet.ts'
  import type { IconName } from './icons.ts'
  export type Item = {
    text: string
    /** The same for a screen reader, where the text says too little by itself. */
    spoken?: string
    /** Before it, for a host. */
    system?: System | null
    /** Under the text, and at the end of the line. */
    detail?: string
    note?: string
    red?: boolean
    icon?: IconName
    /** One that is on or off, or one of several: the item shows a tick when it is on. */
    on?: boolean
    act: () => void
  }
  /** What the items after it are about. */
  export type Heading = { heading: string }
</script>

<script lang="ts">
  import { tick, type Snippet } from 'svelte'
  import Icon from './Icon.svelte'
  import SystemIcon from './SystemIcon.svelte'

  type Props = { name: string; items: readonly (Item | Heading | 'line')[]; start?: boolean; look?: string; children: Snippet }
  let { name, items, start = false, look = 'round', children }: Props = $props()

  let open = $state(false)
  let root: HTMLElement
  const buttons = (): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('[role^=menuitem]')]

  async function toggle(event: MouseEvent): Promise<void> {
    open = !open
    await tick()
    // Opened with the keyboard (a click with no pointer), the first item is ready to use.
    if (open && event.detail === 0) buttons()[0]?.focus()
  }
  function close(): void {
    open = false
    root.querySelector('button')?.focus({ preventScroll: true })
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

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="pop" bind:this={root} {onkeydown}>
  <button type="button" class={look} aria-haspopup="menu" aria-expanded={open} aria-label={name} onclick={toggle}>{@render children()}</button>
  {#if open}
    <div class={['menu', start && 'start']} role="menu" aria-label={name}>
      {#each items as item, i (i)}
        {#if item === 'line'}
          <hr />
        {:else if 'heading' in item}
          <p>{item.heading}</p>
        {:else}
          <button type="button" role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on} aria-label={item.spoken} onclick={() => pick(item)}>
            <span class={['mark', item.icon && 'muted']}>{#if item.icon}<Icon name={item.icon} />{:else if item.on}<Icon name="check" />{/if}</span>
            <span class="text"><span class="name">{#if item.system}<SystemIcon system={item.system} size={15} />{/if}<span class="cut">{item.text}</span></span>{#if item.detail}<small class="cut">{item.detail}</small>{/if}</span>
            {#if item.note}<small class={[item.red && 'red']}>{item.note}</small>{/if}
          </button>
        {/if}
      {/each}
    </div>
  {/if}
</div>

<style>
  .pop { position: relative; min-width: 0; flex: none; max-width: 100%; }
  .menu {
    position: absolute; z-index: 9; top: calc(100% + 6px); right: 0; width: 226px; max-height: calc(100vh - 80px); overflow: hidden auto; scrollbar-width: none; padding: 5px;
    border-radius: 13px; border: 1px solid color-mix(in srgb, var(--fg) 14%, var(--bg)); background: color-mix(in srgb, var(--fg) 9%, var(--orca-popover, var(--bg))); box-shadow: var(--lift); animation: pop .12s ease-out;
  }
  .menu.start { right: auto; left: 0; width: min(250px, 100vw - 55px); }
  :global(.light) .menu { background: var(--orca-popover, var(--bg)); }
  @keyframes pop { from { opacity: 0; transform: translateY(-5px); } }
  .menu button { width: 100%; min-height: 32px; display: flex; align-items: center; gap: 7px; padding: 4px 9px 4px 6px; border-radius: 8px; }
  .menu button:is(:hover, :focus-visible) { background: color-mix(in srgb, var(--fg) 12%, transparent); outline: none; }
  p { padding: 5px 9px 2px 27px; font-size: 11px; color: var(--muted); }
  hr { margin: 5px 9px; border: 0; border-top: 1px solid color-mix(in srgb, var(--fg) 14%, transparent); }
  .mark { width: 14px; flex: none; }
  .text { flex: 1; min-width: 0; }
  .text > * { display: block; line-height: 16px; }
  .text > .name { display: flex; align-items: center; gap: 6px; }
</style>
