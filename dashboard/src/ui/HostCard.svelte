<!-- A host on the overview. Pressing a component opens its panel; anywhere else, the host. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { Card, Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import HostFact from './HostFact.svelte'
  import HostGraph from './HostGraph.svelte'
  import Icon from './Icon.svelte'
  import Menu, { type Item } from './Menu.svelte'
  import SystemIcon from './SystemIcon.svelte'

  type Props = {
    card: Card
    look: Look
    period: number
    now: number
    movable: boolean
    /** The ways to see more of it, if there is more, and whether their menu is open. */
    ways: Item[]
    choosing: boolean
    onopen: (part: Part | null) => void
  }
  let { card, look, period, now, movable, ways, choosing = $bindable(), onopen }: Props = $props()

  /** What is a target of its own in the card. */
  const open = (part: Part) => (event: MouseEvent): void => {
    event.stopPropagation()
    onopen(part)
  }
</script>

<!-- The card is one big target for the mouse; the button with its name is the same for the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<section class={['card host', (card.live || card.coming) && 'live', card.live && !card.facts.length && 'short', movable && 'movable']} data-id={card.id} aria-label={card.name} onclick={() => onopen(null)}>
  {#if movable}<i class="grip"></i>{/if}
  <header>
    <SystemIcon system={card.system} size={15} />
    <button type="button" class="who" aria-label={say('host.open', { host: card.name })} aria-keyshortcuts={movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined} title={movable ? say('host.keys') : undefined}>
      <b class="cut">{card.name}</b>{#if card.tag}<span class="tag cut">{card.tag}</span>{/if}
    </button>
    {#if card.watts}
      <button type="button" class="tap" data-part="power" title={card.watts.words} onclick={open('power')} aria-label={say('part.open.value', { part: say('part.power'), host: card.name, value: card.watts.value })}>{card.watts.value}</button>
    {/if}
    {#if card.battery}
      {const { percent, plugged, low, words } = $derived(card.battery)}
      <button type="button" class="tap battery" data-part="battery" title={words} onclick={open('battery')} aria-label={say('part.open.value', { part: say('part.battery'), host: card.name, value: `${percent}%, ${words}` })}>
        <BatteryCell {percent} {plugged} {low} /><span class={[low && 'red']}>{percent}%</span>
      </button>
    {/if}
    <Icon name="right" size={12} />
  </header>
  <p class="how cut"><Hint note={card.how} class={card.alarm ? 'red' : 'muted'} />{#if card.aside}<span class="muted">{` · ${card.aside}`}</span>{/if}</p>
  {#if card.last}<p class="muted">{card.last}</p>{/if}
  {#if card.graphs.length}
    <div class="parts n{card.graphs.length}">
      {#each card.graphs as graph (graph.part)}
        <HostGraph {graph} host={card.name} {look} {period} {now} {onopen} />
      {/each}
      {#each card.facts as fact, i (fact?.id ?? i)}
        {#if fact}<HostFact {fact} host={card.name} {look} {onopen} />{:else}<span></span>{/if}
      {/each}
    </div>
  {:else if card.coming}
    <Coming age={card.coming} />
  {/if}
  {#if ways.length}
    <Menu name={say('more.title', { host: card.name })} items={ways} at="start" look="tap offer" bind:open={choosing}>{say('more.open')}<Icon name="right" size={11} /></Menu>
  {/if}
</section>

<style>
  .host { padding: 11px 14px 12px; cursor: pointer; }
  /* The hosts share the height there is, and what each one gains is for its graphs, up to 120 px:
     a card is that and 152 px of text, or 113 without figures under the graphs. */
  .host.live { flex: 1 0 auto; max-height: var(--tall); display: flex; flex-direction: column; }
  .host > :global(.coming) { flex: 1; min-height: calc(var(--least) - 70px); margin-top: 7px; }
  .host.live.short { max-height: calc(120px + 113px); }
  .host.live.short:has(:global(.offer)) { max-height: calc(120px + 137px); }
  /* It can be dragged from anywhere: this only says so. */
  .grip { position: absolute; left: 50%; top: 4px; width: 26px; height: 3px; margin-left: -13px; border-radius: 2px; background: var(--muted); opacity: 0; transition: opacity .12s; }
  .host:hover .grip { opacity: .6; }
  .host:global(.lifted) .grip { opacity: 1; }
  /* What would open lights up: a component, or the whole card. */
  .host:hover:not(:has(:global(.tap:hover))) { background: var(--press); }
  .host:hover:not(:has(:global(.tap:hover))) > header > :global(.right) { color: var(--fg); }
  .host :global(.tap) { position: relative; }
  .host :global(.tap)::before { content: ''; position: absolute; z-index: -1; inset: -4px -6px; border-radius: 10px; background: var(--ground); opacity: 0; }
  .host :global(.tap:hover) { --ground: color-mix(in srgb, var(--fg) 8%, var(--card)); }
  .host :global(.tap:hover)::before { opacity: 1; }
  .host :global(.tap:active)::before { background: color-mix(in srgb, var(--fg) 13%, var(--card)); }
  .host :global(.tap .icon) { display: inline-block; margin: 0 -13px -1px 2px; color: var(--fg); opacity: 0; }
  .host :global(.tap:is(:hover, :focus-visible, :has(:focus-visible)) .icon) { opacity: 1; }
  .host :global(.tap:hover .name) { color: var(--fg); }

  /* There where a card has the figures under its graphs, which such a host does not have. */
  .host > :global(.pop) { align-self: flex-start; margin-top: 9px; }
  .host :global(.offer) { display: flex; align-items: center; gap: 3px; font-size: 11px; line-height: 15px; color: var(--muted); }
  .host :global(.offer:is(:hover, [aria-expanded=true])) { color: var(--fg); }
  .host :global(.offer > .icon) { display: block; margin: 0; color: inherit; opacity: 1; }

  header { display: flex; align-items: center; gap: 13px; min-width: 0; white-space: nowrap; }
  header > :global(.system-icon) { margin-right: -7px; }
  .who { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 7px; }
  .who b { flex: 0 1 auto; font-size: 17px; line-height: 21px; letter-spacing: -.01em; }
  .tag { flex: 0 1000 auto; color: var(--muted); font-size: 11px; }
  .how { font-size: 14px; line-height: 19px; font-weight: 500; }
  .battery { display: inline-flex; align-items: center; gap: 5px; }

  /* Three columns with a GPU; without one the CPU takes two. */
  .parts { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr) auto; gap: 9px 14px; margin-top: 7px; }
  .short .parts { grid-template-rows: minmax(0, 1fr); }
  .n1 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .n1 > :global(:first-child) { grid-column: 1 / -1; }
  .n2 > :global(:nth-child(odd)) { grid-column: span 2; }

  @media (max-width: 395px) { .host :global(.top .icon) { display: none; } }
  @media (max-width: 350px) {
    .host { padding-left: 11px; padding-right: 11px; }
    .host:has(.battery) .tag { display: none; }
    header { gap: 8px; }
    header > :global(.system-icon) { margin-right: -2px; }
    .parts { gap: 8px 10px; }
    .host :global(.tap)::before { inset: -3px -5px; }
  }
  @media (hover: none) { .host :global(.tap .icon) { opacity: .6; } }
</style>
