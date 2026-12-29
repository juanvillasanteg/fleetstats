<!-- The hosts of the status bar, in the settings: a row for each, in the order they have there, and what adds another. A
     row is dragged as a card of the overview is, or moved with Alt and the arrows. -->
<script lang="ts">
  import { flushSync, tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { BAR_NAME_MAX } from '../../../src/bar-text.ts'
  import { withoutHost, type BarHost } from '../../../src/status-bar-shows.ts'
  import { addableTo, changed, rowsIn, withHost } from '../model/bar.ts'
  import { ordered } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import { draggable, moveBy, wayOf } from './drag.ts'
  import { focusIn } from './focus.ts'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import NameField from './NameField.svelte'
  import type { Panel } from './panel.svelte.ts'
  import SystemIcon from './SystemIcon.svelte'

  let { panel, chosen }: { panel: Panel; chosen: BarHost[] } = $props()

  const rows = $derived(rowsIn(chosen, panel.machines, panel.listed))
  const others = $derived(addableTo(chosen, panel.machines))
  const movable = $derived(rows.length > 1)
  /** Those whose name for the bar is being written, as in the list of all the hosts. */
  const naming = new SvelteSet<string>()
  let list = $state<HTMLElement>()
  let adder = $state<HTMLElement>()
  let refused = $state(false)
  let spoken = $state('')

  async function keep(hosts: BarHost[]): Promise<void> {
    refused = false
    refused = !(await panel.barHosts.choose(hosts))
  }
  const penOf = (id: string) => (): HTMLElement | null => list!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .pen`)
  /** What had the focus is not there any more. */
  const focusOn = (to: () => HTMLElement | null | undefined): void =>
    void tick().then(() => {
      if (document.hasFocus() && document.activeElement === document.body) focusIn(list!.closest('[data-layer]')!, to())
    })

  function add(other: (typeof others)[number]): void {
    void keep(withHost(chosen, other))
    focusOn(penOf(other.id))
  }
  function remove(id: string): void {
    void keep(withoutHost(chosen, id))
    focusOn(() => adder)
  }
  function named(id: string, focused: boolean): void {
    naming.delete(id)
    if (focused) focusOn(penOf(id))
  }

  /** Puts the rows in their new order at once, for drag.ts to work out how they get there, and says it. */
  function place(_: string[], after: string[], id: string): void {
    flushSync(() => void keep(ordered(chosen, after)))
    const at = rows.findIndex((row) => row.id === id)
    if (at >= 0) spoken = say('fleet.moved', { host: rows[at]!.name, position: at + 1, count: rows.length })
  }
  function onkeydown(event: KeyboardEvent): void {
    const by = wayOf(event)
    const id = (event.target as Element).closest<HTMLElement>('[data-id]')?.dataset.id
    if (!by || !id || panel.held || event.target instanceof HTMLInputElement) return
    event.preventDefault()
    moveBy(list!, id, by, place)
  }
  /** What is pressed in a row does what it does, and does not begin to move it. With a finger it is moved by its grip. */
  const starts = (pressed: Element, byFinger: boolean): boolean => pressed.closest('.grip') !== null || (!byFinger && !pressed.closest('button, input'))
</script>

<!-- The keys are for the rows in it, whose buttons have the focus. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<ul bind:this={list} {onkeydown} {@attach movable && ((node) => draggable(node, { onhold: (held) => (panel.held = held), onmove: place, starts }))}>
  {#each rows as { id, name, system, tag, gone, gpu, called, own }, i (id)}
    <li class="row" data-id={id}>
      {#if movable}
        <!-- With a screen reader, or the keyboard, pressing it moves the row to the other place. -->
        <button type="button" class="grip" aria-label={say('settings.statusBar.move', { host: name })} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title={say('host.keys')} onclick={(event) => event.detail === 0 && moveBy(list!, id, i ? -1 : 1, place)}><Icon name="grip" /></button>
      {/if}
      {#if gone}<Icon name="warning" size={15} />{:else}<SystemIcon {system} size={15} />{/if}
      {#if naming.has(id)}
        <NameField {called} {own} placeholder={own || say('settings.statusBar.noName')} max={BAR_NAME_MAX} keep={(name) => panel.barHosts.choose(changed(chosen, id, { name }))} onclose={(focused) => named(id, focused)} />
      {:else}
        <span class="who"><b class="cut" title={name}>{name}</b>{#if gone}<small title={say('ssh.how.gone')}>{say('how.gone')}</small>{:else if tag}<small class="tag">{tag}</small>{/if}</span>
        {#if gpu !== null}<button type="button" class="gpu" aria-pressed={gpu} aria-label={say('settings.statusBar.gpu', { host: name })} onclick={() => keep(changed(chosen, id, { gpu: !gpu }))}>GPU</button>{/if}
        <button type="button" class="pen" aria-label={say('settings.statusBar.name', { host: name })} onclick={() => naming.add(id)}><Icon name="pencil" size={13} /></button>
        <button type="button" class="out" aria-label={say('settings.statusBar.remove', { host: name })} onclick={() => remove(id)}><Icon name="close" size={13} /></button>
      {/if}
    </li>
  {/each}
</ul>
{#if others.length}
  <Menu items={others.map((other) => ({ text: other.name, system: other.system, ...(other.tag && { note: other.tag }), act: () => add(other) }))} at="start" look="add" bind:button={adder}><Icon name="plus" size={15} />{say('settings.statusBar.add')}</Menu>
{/if}
<div role="status">{#if refused}<p class="about">{say('settings.refused')}</p>{/if}</div>
<p class="spoken" role="status">{spoken}</p>

<style>
  ul { list-style: none; }
  .row, ul + :global(.pop) { border-top: 1px solid var(--hair); }
  .row { --side: 7px; min-height: 38px; display: flex; align-items: center; gap: 7px; background: var(--card); }
  .row > :global(.warning) { color: var(--muted); }
  .row:has(:global(.refused)) { padding: 6px 0; }
  .who { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px; }
  .who b { font-weight: 500; }
  .who small { flex: none; white-space: nowrap; }
  .row button { flex: none; height: 26px; display: grid; place-items: center; border-radius: 9px; color: var(--muted); }
  :is(.pen, .out) { width: 26px; }
  .out { margin: 0 -6px 0 -7px; }
  :is(.pen, .out, .grip):hover { color: var(--fg); }
  :is(.pen, .out):hover { background: var(--press); }
  .row .gpu { height: 20px; padding: 0 9px; font-size: 11px; background: var(--track); }
  .gpu:hover { color: var(--fg); }
  .row .gpu[aria-pressed='true'] { background: var(--fg); color: var(--bg); font-weight: 600; }
  /* A finger moves the row by it, and does not scroll. */
  .grip { width: 16px; margin: 0 -3px 0 -5px; cursor: grab; touch-action: none; }
  ul + :global(.pop > .add) { width: 100%; min-height: 38px; display: flex; align-items: center; gap: 7px; }
  .about { margin-top: 7px; }

  ul:global(.dragging), ul:global(.dragging) :global(*) { cursor: grabbing !important; }
  ul:global(.dragging) > .row { transition: transform .2s cubic-bezier(.22, .8, .3, 1); }
  .row:global(.lifted) { position: relative; z-index: 5; border-color: transparent; border-radius: 9px; box-shadow: var(--lift); background: color-mix(in srgb, var(--fg) 7%, var(--card)); }
  ul:global(.dragging) > .row:global(.lifted:not(.settling)) { transition: none; }
  @media (max-width: 350px) { .tag { display: none; } .row { gap: 6px; } }
</style>
