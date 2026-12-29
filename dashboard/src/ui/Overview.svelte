<!-- Every host at once, in the order the person gives them. -->
<script lang="ts">
  import { flushSync, setContext } from 'svelte'
  import type { Look } from '../charts/plan.ts'
  import type { Card, Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import { draggable, glide, movedTo } from './drag.ts'
  import HostCard from './HostCard.svelte'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import Coming from './Coming.svelte'
  import { pauseItem, settingsItem, waysOf } from './options.ts'
  import type { Panel } from './panel.svelte.ts'
  import Periods from './Periods.svelte'

  let { panel, look }: { panel: Panel; look: Look } = $props()

  let list = $state<HTMLElement>()
  let spoken = $state('')
  const { cards, list: places, adds, notice, now, period, said } = $derived(panel.overview)
  /** Not while there are empty cards: one cannot be moved past them. */
  const movable = $derived(cards.length > 1 && places.length === cards.length)
  setContext('covered', () => panel.still)

  /** Puts the cards in their new order at once, for drag.ts to work out how they get there. */
  const place = (before: string[], after: string[]): void => flushSync(() => panel.reorder(before, after))

  function onkeydown(event: KeyboardEvent): void {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    const id = (event.target as Element).closest<HTMLElement>('[data-id]')?.dataset.id
    if (!event.altKey || !by || !id || panel.held) return
    // The browser would scroll, even when nothing can be moved.
    event.preventDefault()
    if (!movable) return
    const from = cards.findIndex((card) => card.id === id)
    const to = from + by
    const card = cards[from]
    if (!card || !cards[to]) return
    const focused = document.activeElement as HTMLElement
    const ids = cards.map(({ id }) => id)
    glide(list!, () => place(ids, movedTo(ids, from, to)))
    // Moving a card in the page takes the focus from what is in it.
    focused.focus({ preventScroll: true })
    focused.closest('[data-id]')?.scrollIntoView({ block: 'nearest' })
    spoken = say('fleet.moved', { host: card.name, position: to + 1, count: cards.length })
  }

  /** Whether the menu of the ways of a host is open or, with null, that of the button under them all. */
  const isChoosing = (id: string | null): boolean => panel.choosing?.id === id
  const choose = (id: string | null, open: boolean): void => void (panel.choosing = open ? { id } : null)
  const open = (card: Card, part: Part | null): void => panel.open(part ? { panel: { host: card.id, part } } : { page: card.id })
</script>

<header class="head">
  <h1>{say('fleet.title')}</h1>
  {#if panel.paused}<span class="muted cut">{say('fleet.paused')}</span>{/if}
  <span class="push"></span>
  <Periods {panel} leaf />
  <Menu name={say('menu.options')} items={[pauseItem(panel), settingsItem(panel)]}><Icon name="more" /></Menu>
</header>
<!-- The keys are for the cards in it, which are focused themselves. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<main class="scroll" bind:this={list} {onkeydown} {@attach movable && ((node) => draggable(node, { onhold: (held) => (panel.held = held), onmove: place }))}>
  {#if notice}
    {const { text, more, alone, error } = $derived(notice)}
    <div class={['notice', alone && 'alone']} role="status" title={error}><b>{text}</b>{#if more}<span class="muted">{more}</span>{/if}</div>
  {/if}
  {#each places as card (card.id)}
    {#if 'room' in card}
      <Coming card age={card.coming} />
    {:else}
      <HostCard {card} {look} {period} {now} {movable} onopen={(part) => open(card, part)} ways={waysOf(panel, card.id, card.ways)} bind:choosing={() => isChoosing(card.id), (open) => choose(card.id, open)} />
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
  /* The most that the card of a host takes: what its graphs may (HostCard.svelte), and the text. And
     the least, when there is no room for them all. */
  main { --tall: calc(120px + 152px); --least: 218px; }
  @media (max-width: 350px) { main { --least: 216px; } }
  main > :global(.coming) { flex: 1 0 var(--least); max-height: var(--tall); }
  .notice { padding: 2px 6px; font-size: 11px; line-height: 15px; color: var(--muted); overflow-wrap: anywhere; }
  .notice b { font-weight: 400; }
  .notice.alone { margin: auto; padding: 24px; display: grid; gap: 4px; text-align: center; font-size: 13px; line-height: 18px; }
  .notice.alone b { font-weight: 600; color: var(--fg); }
  /* It has no data-id, so it is not dragged nor has a place among the hosts. */
  main > :global(.pop) { align-self: center; }
  main :global(.add) { min-width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; gap: 6px; border-radius: 16px; background: var(--card); color: var(--muted); white-space: nowrap; }
  main :global(.add.alone) { padding: 0 16px 0 12px; }
  main :global(.add:is(:hover, [aria-expanded=true])) { background: color-mix(in srgb, var(--fg) 9%, var(--card)); color: var(--fg); }
  /* With its menu open it is the cross that closes it. */
  main :global(.add > .icon) { transition: transform .2s; }
  main :global(.add[aria-expanded=true] > .icon) { transform: rotate(45deg); }
  main :global(.soon) { visibility: hidden; }

  main:global(.dragging), main:global(.dragging) :global(*) { cursor: grabbing !important; }
  main:global(.dragging) > :global(.card) { transition: transform .2s cubic-bezier(.22, .8, .3, 1); }
  main:global(.dragging) :global(.tap) { pointer-events: none; }
  main > :global(.lifted) { z-index: 5; box-shadow: var(--lift); background: color-mix(in srgb, var(--fg) 7%, var(--card)); }
  main:global(.dragging) > :global(.lifted:not(.settling)) { transition: none; }
</style>
