<!-- Every host at once, in the order the person gives them. Those of one computer share a card: it is what is moved. -->
<script lang="ts">
  import { flushSync, setContext } from 'svelte'
  import type { Look } from '../charts/plan.ts'
  import type { Room } from '../model/coming.ts'
  import { shapeOf, type Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import { draggable, moveBy, wayOf } from './drag.ts'
  import HostCard from './HostCard.svelte'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import Coming from './Coming.svelte'
  import { pauseItem, settingsItem, waysOf } from './options.ts'
  import type { Panel, Shown } from './panel.svelte.ts'
  import Periods from './Periods.svelte'
  import { turnRows } from './turn.ts'

  let { panel, look }: { panel: Panel; look: Look } = $props()

  let list = $state<HTMLElement>()
  let spoken = $state('')
  const { computers, whole, folds, adds, notice, now, period, said } = $derived(panel.overview)
  /** Not while there are empty cards: one cannot be moved past them. */
  const movable = $derived(computers.length > 1 && whole)
  setContext('covered', () => panel.still)

  /** Puts the cards in their new order at once, for drag.ts to work out how they get there. */
  const place = (before: string[], after: string[]): void => flushSync(() => panel.reorder(before, after))

  function onkeydown(event: KeyboardEvent): void {
    const by = wayOf(event)
    const id = (event.target as Element).closest<HTMLElement>('[data-moves]')?.dataset.moves
    if (!by || !id || panel.held) return
    // The browser would scroll, even when nothing can be moved.
    event.preventDefault()
    if (!movable) return
    moveBy(list!, id, by, (before, after) => {
      place(before, after)
      const at = computers.findIndex((computer) => computer.id === id)
      const [first] = computers[at]!.hosts
      if (first && 'card' in first) spoken = say('fleet.moved', { host: first.card.name, position: at + 1, count: computers.length })
    })
  }

  /** The height of a host in the grid of them all, by those beside it in its card: what it takes in one line and, whole, from
   *  the least that it takes to the most that its graphs may. The hosts share the height there is. */
  function heightOf(host: Shown | Room, i: number, all: readonly (Shown | Room)[]): string {
    if (host.line) return 'card' in host ? 'auto' : `calc(var(--row) + ${[all[i - 1], all[i + 1]].filter((beside) => !beside?.line).length} * var(--edge))`
    if ('room' in host) return 'minmax(var(--least), var(--graphs))'
    const shape = shapeOf(host.card)
    return shape === 'words' ? 'auto' : `minmax(auto, var(--${shape}))`
  }
  /** The heights of all that is in the list, with what is left between two cards, and in which row each one begins. */
  const grid = $derived.by(() => {
    const rows: string[] = []
    const add = (...heights: string[]): number => {
      if (rows.length) rows.push('var(--gap)')
      return rows.push(...heights) - heights.length + 1
    }
    if (notice) add(notice.alone ? '1fr' : 'auto')
    const starts = computers.map(({ hosts }) => add(...hosts.map(heightOf)))
    if (adds) add('auto')
    return { rows: rows.join(' '), starts }
  })

  /** Which hosts were turned at the first press of several in a row. Once that has opened something or put it in one line,
   *  what is under the pointer has not been chosen by who presses twice. */
  let before: readonly string[] = []
  function onclickcapture(event: MouseEvent): void {
    if (event.detail < 2) before = panel.prefs.turned
    else if (panel.prefs.turned !== before) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const turn = (change: () => void): void => turnRows(list!, () => flushSync(change))

  /** Whether the menu of the ways of a host is open or, with null, that of the button under them all. */
  const isChoosing = (id: string | null): boolean => panel.choosing?.id === id
  const choose = (id: string | null, open: boolean): void => void (panel.choosing = open ? { id } : null)
  const open = (id: string, part: Part | null): void => panel.open(part ? { panel: { host: id, part } } : { page: id })
</script>

<svelte:document {onclickcapture} />

<header class="head">
  <h1>{say('fleet.title')}</h1>
  {#if panel.paused}<span class="muted cut">{say('fleet.paused')}</span>{/if}
  <span class="push"></span>
  {#if folds}
    {const name = $derived(say(`fold.${folds}.all`))}
    <button type="button" class="round" aria-label={name} title={name} onclick={() => turn(() => panel.turnAll())}><Icon name={folds === 'close' ? 'lines' : 'cards'} size={15} /></button>
  {/if}
  <Periods {panel} leaf />
  <Menu name={say('menu.options')} items={[pauseItem(panel), settingsItem(panel)]}><Icon name="more" /></Menu>
</header>
<!-- The keys are for the cards in it, which are focused themselves. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="scroll" data-line={panel.prefs.line} bind:this={list} style:grid-template-rows={grid.rows} {onkeydown} {@attach movable && ((node) => draggable(node, { onhold: (held) => (panel.held = held), onmove: place }))}>
  {#if notice}
    {const { text, more, alone, error } = $derived(notice)}
    <div class={['notice', alone && 'alone']} role="status" title={error}><b>{text}</b>{#if more}<span class="muted">{more}</span>{/if}</div>
  {/if}
  {#each computers as { id, hosts }, at (id)}
    {const rows = $derived(`${grid.starts[at]} / span ${hosts.length}`)}
    {#if hosts.every((host) => 'room' in host)}
      <Coming card {rows} age={hosts[0]!.coming} />
    {:else}
      <section class={['card computer', movable && 'movable', hosts.every(({ line }) => line) && 'low']} data-moves={id} style:grid-row={rows}>
        {#if movable}<i class="grip"></i>{/if}
        {#each hosts as host, i (host.id)}
          {#if 'room' in host}
            <div class={['room', host.line && 'line']}><Coming age={host.coming} /></div>
          {:else}
            <HostCard shown={host} hangs={i > 0} {look} has={panel.prefs.line} signs={panel.prefs.signs} {period} {now} {movable} onopen={(part) => open(host.id, part)} onturn={() => turn(() => panel.turn(host.id))} ways={waysOf(panel, host.id, host.card.ways)} bind:choosing={() => isChoosing(host.id), (open) => choose(host.id, open)} />
          {/if}
        {/each}
      </section>
    {/if}
  {/each}
  {#if adds}
    <!-- With other hosts there, it says what it does only to who points at it and to a screen reader. -->
    {const { alone, soon } = $derived(adds)}
    {const name = $derived(alone ? undefined : say('add.title'))}
    <Menu {name} title={name} items={waysOf(panel)} at="middle" look={['add', alone && 'alone', soon && 'soon']} bind:open={() => isChoosing(null), (open) => choose(null, open)}><Icon name="plus" size={14} />{#if alone}{say('add.title')}{/if}</Menu>
  {/if}
</main>
<p class="spoken" role="status">{spoken}</p>
<p class="spoken" role="status">{said}</p>

<style>
  .head { padding-top: 9px; }
  /* That it is paused is whole with the leaf there too. */
  @media (max-width: 255px) { .head { gap: 4px; } .head :global(.period) { padding: 0 5px; } }
  /* The most that a host takes, whole, by what there is of it (shapeOf): what its graphs may, and the text. The least, when
     there is no room for them all. And what one takes in a line, and what is over the first of a card and under the last. */
  main { --graphs: calc(120px + 152px); --short: calc(120px + 113px); --offered: calc(120px + 137px); --least: 218px; --row: 30px; --edge: 4px; --gap: 10px; display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; gap: 0; }
  main[data-line=both] { --row: 34px; }
  @media (max-width: 350px) {
    main { --least: 216px; --row: 36px; --gap: 8px; }
    main[data-line=both] { --row: 44px; }
  }
  .computer { display: grid; grid-template: subgrid / minmax(0, 1fr); padding: 0; }
  .computer.low { border-radius: 15px; }
  /* What touches an edge of the card is as round. */
  .computer > :global(.host:nth-child(1 of .host)) { border-top-left-radius: inherit; border-top-right-radius: inherit; }
  .computer > :global(.host:nth-last-child(1 of .host)) { border-bottom-left-radius: inherit; border-bottom-right-radius: inherit; }
  .room { display: grid; padding: 12px 14px; }
  .room.line { padding: 8px 14px; }
  /* It can be dragged from anywhere: this only says so. */
  .grip { position: absolute; z-index: 1; left: 50%; top: 4px; width: 26px; height: 3px; margin-left: -13px; border-radius: 2px; background: var(--muted); opacity: 0; transition: opacity .12s; pointer-events: none; }
  .computer:hover .grip { opacity: .6; }
  .computer:global(.lifted) .grip { opacity: 1; }
  /* What a host that opens has not made room for yet is not seen. What hangs from another begins a little over it. */
  main:global(.turning) :global(.host.open) { clip-path: inset(-9px 0 0); }
  .notice { grid-row: 1; padding: 2px 6px; font-size: 11px; line-height: 15px; color: var(--muted); overflow-wrap: anywhere; }
  .notice b { font-weight: 400; }
  .notice.alone { margin: auto; padding: 24px; display: grid; gap: 4px; text-align: center; font-size: 13px; line-height: 18px; }
  .notice.alone b { font-weight: 600; color: var(--fg); }
  /* It is not dragged, nor has a place among the hosts. */
  main > :global(.pop) { grid-row: -2 / -1; justify-self: center; }
  main :global(.add) { min-width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; gap: 6px; border-radius: 16px; background: var(--card); color: var(--muted); white-space: nowrap; }
  main :global(.add.alone) { padding: 0 16px 0 12px; }
  main :global(.add:is(:hover, [aria-expanded=true])) { background: color-mix(in srgb, var(--fg) 9%, var(--card)); color: var(--fg); }
  /* With its menu open it is the cross that closes it. */
  main :global(.add > .icon) { transition: transform .2s; }
  main :global(.add[aria-expanded=true] > .icon) { transform: rotate(45deg); }
  main :global(.soon) { visibility: hidden; }

  main:global(.dragging), main:global(.dragging) :global(*) { cursor: grabbing !important; }
  main:global(.dragging) > :global(.card) { transition: transform .2s cubic-bezier(.22, .8, .3, 1); }
  main:global(.dragging) :global(.host) { background: none; }
  main:global(.dragging) :global(.tap) { pointer-events: none; }
  main > :global(.lifted) { z-index: 5; box-shadow: var(--lift); background: color-mix(in srgb, var(--fg) 7%, var(--card)); }
  main:global(.dragging) > :global(.lifted:not(.settling)) { transition: none; }
</style>
