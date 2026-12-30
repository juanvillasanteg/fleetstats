<!-- What the status bar has, in the settings: a row for each, in the order they have there, what adds another, and whether
     the hosts that are not there come when they are over a limit. A row is dragged as a card of the overview is, or moved
     with Alt and the arrows. -->
<script lang="ts">
  import { flushSync, tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { BAR_NAME_MAX } from '../../../src/bar-text.ts'
  import { BUSIEST, withoutHost, type Bar } from '../../../src/status-bar-shows.ts'
  import { addableTo, changed, rowsIn, withHost, type Listed } from '../model/bar.ts'
  import { ordered } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import { draggable, moveBy, wayOf } from './drag.ts'
  import { focusIn } from './focus.ts'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import Menu, { type Item } from './Menu.svelte'
  import NameField from './NameField.svelte'
  import type { Panel } from './panel.svelte.ts'
  import SystemIcon from './SystemIcon.svelte'

  let { panel, bar }: { panel: Panel; bar: Bar } = $props()

  const chosen = $derived(bar.hosts)
  const rows = $derived(rowsIn(chosen, panel.machines, panel.listed))
  const addable = $derived(addableTo(chosen, panel.machines))
  const movable = $derived(rows.length > 1)
  /** Those whose name for the bar is being written, as in the list of all the hosts. */
  const naming = new SvelteSet<string>()
  let list = $state<HTMLElement>()
  let adder = $state<HTMLElement>()
  let refused = $state(false)
  let spoken = $state('')

  async function keep(change: Partial<Bar>): Promise<void> {
    refused = false
    refused = !(await panel.changeBar(change))
  }
  const rename = (id: string, name: string): Promise<boolean> => panel.changeBar({ hosts: changed(chosen, id, { name }) })
  /** Its name, or what takes it out where it has none to give. */
  const buttonOf = (id: string) => (): HTMLElement | null => list!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] :is(.pen, .out)`)
  /** What had the focus is not there any more. */
  const focusOn = (to: () => HTMLElement | null | undefined): void =>
    void tick().then(() => {
      if (document.hasFocus() && document.activeElement === document.body) focusIn(list!.closest('[data-layer]')!, to())
    })

  function add(one: Listed): void {
    void keep({ hosts: withHost(chosen, one) })
    focusOn(buttonOf(one.id))
  }
  const itemOf = (one: Listed): Item => ({ text: one.name, ...(one.id === BUSIEST ? { sign: 'gauge' } : { system: one.system }), ...(one.aside && { note: one.aside }), act: () => add(one) })
  function remove(id: string): void {
    void keep({ hosts: withoutHost(chosen, id) })
    focusOn(() => adder)
  }
  /** The button of the first press of several in a row. What comes to its place, as when a row is taken out or added, has
   *  not been chosen by who presses twice. */
  let pressed: Element | null = null
  function onclickcapture(event: MouseEvent): void {
    const button = (event.target as Element).closest('button')
    if (event.detail < 2) pressed = button
    else if (button !== pressed) event.stopPropagation()
  }
  function named(id: string, focused: boolean): void {
    naming.delete(id)
    if (focused) focusOn(buttonOf(id))
  }

  /** Puts the rows in their new order at once, for drag.ts to work out how they get there, and says it. */
  function place(_: string[], after: string[], id: string): void {
    flushSync(() => void keep({ hosts: ordered(chosen, after) }))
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
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
<div class="rows" {onclickcapture}>
  <ul bind:this={list} {onkeydown} {@attach movable && ((node) => draggable(node, { onhold: (held) => (panel.held = held), onmove: place, starts }))}>
    {#each rows as { id, name, aside, system, gone, gpu, naming: names }, i (id)}
      <li class="row" data-id={id} data-moves={id}>
        {#if movable}
          <!-- With a screen reader, or the keyboard, pressing it moves the row to the other place. -->
          <button type="button" class="grip" aria-label={say('settings.statusBar.move', { host: name })} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title={say('host.keys')} onclick={(event) => event.detail === 0 && moveBy(list!, id, i ? -1 : 1, place)}><Icon name="grip" /></button>
        {/if}
        {#if gone || id === BUSIEST}<Icon name={gone ? 'warning' : 'gauge'} size={15} />{:else}<SystemIcon {system} size={15} />{/if}
        {#if names && naming.has(id)}
          <NameField {...names} placeholder={names.own || say('settings.statusBar.noName')} max={BAR_NAME_MAX} keep={(name) => rename(id, name)} onclose={(focused) => named(id, focused)} />
        {:else}
          <span class="who"><b class="cut" title={name}>{name}</b>{#if aside}<small class="cut" title={aside}>{aside}</small>{/if}{#if gone}<small title={say('ssh.how.gone')}>{say('how.gone')}</small>{/if}</span>
          {#if gpu !== null}<button type="button" class="tick" aria-pressed={gpu} aria-label={say('settings.statusBar.gpu', { host: name })} onclick={() => keep({ hosts: changed(chosen, id, { gpu: !gpu }) })}>{say('part.gpu')}</button>{/if}
          {#if names}<button type="button" class="pen" aria-label={say('settings.statusBar.name', { host: name })} onclick={() => naming.add(id)}><Icon name="pencil" size={13} /></button>{/if}
          <button type="button" class="out" aria-label={say('settings.statusBar.remove', { host: name })} onclick={() => remove(id)}><Icon name="close" size={13} /></button>
        {/if}
      </li>
    {/each}
  </ul>
  {#if addable.length}
    <Menu items={addable.map(itemOf)} at="start" look="add" bind:button={adder}><Icon name="plus" size={15} />{say('settings.statusBar.add')}</Menu>
  {/if}
  <div class="row">
    <Icon name="warning" size={15} />
    <span class="who"><Hint note={{ text: say('settings.statusBar.others'), why: say(`settings.statusBar.others.${bar.others ? 'on' : 'off'}`) }} /></span>
    <button type="button" class="tick" aria-pressed={bar.others} aria-label={say('settings.statusBar.others')} onclick={() => keep({ others: !bar.others })}>{say(bar.others ? 'settings.on' : 'settings.off')}</button>
  </div>
</div>
<div role="status">{#if refused}<p class="about">{say('settings.refused')}</p>{/if}</div>
<p class="spoken" role="status">{spoken}</p>

<style>
  ul { list-style: none; }
  .row, .rows > :global(.pop) { border-top: 1px solid var(--hair); }
  .row { --side: 7px; min-height: 38px; display: flex; align-items: center; gap: 7px; background: var(--card); }
  .row > :global(.warning) { color: var(--muted); }
  .row:has(:global(.refused)) { padding: 6px 0; }
  .who { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px; }
  .who b { font-weight: 500; }
  /* What is beside a name gives way before it. */
  .who small { flex: none; white-space: nowrap; }
  .who small.cut { flex: 0 1000 auto; }
  .row button { flex: none; height: 26px; display: grid; place-items: center; border-radius: 9px; color: var(--muted); }
  :is(.pen, .out) { width: 26px; }
  .out { margin: 0 -6px 0 -7px; }
  :is(.pen, .out, .grip):hover { color: var(--fg); }
  :is(.pen, .out):hover { background: var(--press); }
  .row .tick { height: 20px; padding: 0 9px; font-size: 11px; background: var(--track); }
  .tick:hover { color: var(--fg); }
  .row .tick[aria-pressed='true'] { background: var(--fg); color: var(--bg); font-weight: 600; }
  /* A finger moves the row by it, and does not scroll. */
  .grip { width: 16px; margin: 0 -3px 0 -5px; cursor: grab; touch-action: none; }
  .rows > :global(.pop > .add) { width: 100%; min-height: 38px; display: flex; align-items: center; gap: 7px; }
  .about { margin-top: 7px; }

  ul:global(.dragging), ul:global(.dragging) :global(*) { cursor: grabbing !important; }
  ul:global(.dragging) > .row { transition: transform .2s cubic-bezier(.22, .8, .3, 1); }
  .row:global(.lifted) { position: relative; z-index: 5; border-color: transparent; border-radius: 9px; box-shadow: var(--lift); background: color-mix(in srgb, var(--fg) 7%, var(--card)); }
  ul:global(.dragging) > .row:global(.lifted:not(.settling)) { transition: none; }
  @media (max-width: 350px) { .row { gap: 6px; } }
</style>
