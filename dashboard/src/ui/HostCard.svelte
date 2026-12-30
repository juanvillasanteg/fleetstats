<!-- A host on the overview, whole or in one line. Pressing the line opens it whole; then pressing a component opens its
     panel and, anywhere else, its page. The arrow before its name does the first, and puts it back in one line. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { Prefs } from '../data/prefs.ts'
  import { shapeOf, type Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import HostFact from './HostFact.svelte'
  import HostGraph from './HostGraph.svelte'
  import HostLine from './HostLine.svelte'
  import Icon from './Icon.svelte'
  import Menu, { type Item } from './Menu.svelte'
  import type { Shown } from './panel.svelte.ts'
  import SystemIcon from './SystemIcon.svelte'

  type Props = {
    shown: Shown
    /** It goes under another one of the same computer. */
    hangs: boolean
    look: Look
    /** What it has of each component in one line, and what says which one that is. */
    has: Prefs['line']
    signs: Prefs['signs']
    period: number
    now: number
    movable: boolean
    /** The ways to see more of it, if there is more, and whether their menu is open. */
    ways: Item[]
    choosing: boolean
    onopen: (part: Part | null) => void
    onturn: () => void
  }
  let { shown, hangs, look, has, signs, period, now, movable, ways, choosing = $bindable(), onopen, onturn }: Props = $props()
  const { card, line } = $derived(shown)

  /** What is a target of its own in the card. */
  const open = (part: Part) => (event: MouseEvent): void => {
    event.stopPropagation()
    onopen(part)
  }
  function turn(event: MouseEvent): void {
    event.stopPropagation()
    onturn()
  }
  const keys = $derived(movable ? 'Alt+ArrowUp Alt+ArrowDown' : undefined)
</script>

<!-- All of it is one big target for the mouse. For the keyboard the same is its main button: its arrow, in one line, or
     its name. The arrow is the same button in both, so it keeps the focus. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<section class={['host', line ? 'line' : ['open', shapeOf(card)]]} data-id={card.id} aria-label={card.name} onclick={() => (line ? onturn() : onopen(null))}>
  <header>
    {#if hangs}<i class="hook"></i>{/if}
    <button type="button" class="fold" aria-expanded={!line} aria-label={line ? say('line.host', { host: card.name, what: line.spoken }) : card.name} aria-keyshortcuts={keys} title={say(line ? 'fold.open' : 'fold.close')} data-main={line ? '' : undefined} onclick={turn}><Icon name="right" size={11} /></button>
    <SystemIcon system={card.system} size={line ? 14 : 15} />
    {#if line}
      <HostLine name={card.name} {line} {look} {has} {signs} />
    {:else}
      <button type="button" class="who" data-main aria-label={say('host.open', { host: card.name })} aria-keyshortcuts={keys} title={movable ? say('host.keys') : undefined}>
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
    {/if}
  </header>
  {#if !line}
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
  {/if}
</section>

<style>
  .host { position: relative; isolation: isolate; min-width: 0; padding: 11px 14px 12px; cursor: pointer; }
  /* All that it gains with the height it is given (Overview.svelte) is for its graphs. */
  .open { display: flex; flex-direction: column; }
  .host > :global(.coming) { flex: 1; min-height: calc(var(--least) - 70px); margin-top: 7px; }

  /* Two lines of the same computer go together. Beside one that is whole there is a rule, which takes no room. */
  .line { padding: 0 14px 0 8px; }
  .line:not(:global(.line) + .line) { padding-top: var(--edge); }
  .line:not(:has(+ :global(.line))) { padding-bottom: var(--edge); }
  .line > header { height: var(--row); gap: 7px; }
  .host + :global(.open.host)::after, .open + :global(.line.host)::after { content: ''; position: absolute; inset: 0 0 auto; height: 1px; background: var(--hair); }

  /* The arrow is always in the same place, and what comes with another host hangs from that of the one before. */
  .fold { flex: none; width: 20px; height: 21px; margin: 0 -9px 0 -6px; display: grid; place-items: center; border-radius: 7px; }
  .line .fold { margin: 0 -3px 0 0; }
  .fold:hover { background: var(--hair); }
  .fold:hover > :global(.icon) { color: var(--fg); }
  .fold > :global(.icon) { transition: transform .16s; }
  .fold[aria-expanded=true] > :global(.icon) { transform: rotate(90deg); }
  .hook { flex: none; position: relative; width: 11px; height: 21px; margin: 0 -11px 0 -6px; }
  .line .hook { margin: 0 -5px 0 0; }
  .open .hook + .fold { margin-left: 0; }
  .hook::before { content: ''; position: absolute; left: 9px; top: -9px; width: 7px; height: 20px; border: solid color-mix(in srgb, var(--fg) 26%, var(--card)); border-width: 0 0 1.5px 1.5px; border-bottom-left-radius: 6px; }
  /* After another line that hangs, it goes on from that one. */
  :global(.line:has(.hook)) + .line .hook::before { top: calc(5px - var(--row)); height: calc(var(--row) + 6px); }

  /* What would open lights up: a component, or the whole card. */
  .line:hover, .open:hover:not(:has(:is(:global(.tap), .fold):hover)) { background: var(--press); }
  .open:hover:not(:has(:is(:global(.tap), .fold):hover)) > header > :global(.right) { color: var(--fg); }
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
  .open > header > :global(.system-icon) { margin-right: -7px; }
  /* What it is goes beside its name where there is room for some of it, and is else in a second line, which is not seen. */
  .who { flex: 1; min-width: 0; height: 21px; overflow: hidden; display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 7px; }
  .who b { max-width: 100%; font-size: 17px; line-height: 21px; letter-spacing: -.01em; }
  .tag { flex: 1 1 36px; max-width: max-content; color: var(--muted); font-size: 11px; }
  .how { flex: none; font-size: 14px; line-height: 19px; font-weight: 500; }
  .battery { display: inline-flex; align-items: center; gap: 5px; }

  /* Three columns with a GPU; without one the CPU takes two. */
  .parts { flex: 1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); grid-template-rows: minmax(0, 1fr) auto; gap: 9px 14px; margin-top: 7px; }
  .open:is(.short, .offered) .parts { grid-template-rows: minmax(0, 1fr); }
  .n1 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .n1 > :global(:first-child) { grid-column: 1 / -1; }
  .n2 > :global(:nth-child(odd)) { grid-column: span 2; }

  @media (max-width: 395px) { .host :global(.top .icon) { display: none; } }
  @media (max-width: 350px) {
    .open { padding-left: 11px; padding-right: 11px; }
    .host:has(.battery) .tag { display: none; }
    .line { padding-left: 4px; padding-right: 10px; }
    .line > header { gap: 6px; }
    .open > header { gap: 8px; }
    .open > header > :global(.system-icon) { margin-right: -2px; }
    .fold { width: 17px; }
    .open .fold { margin: 0 -4px 0 -7px; }
    .open .hook { margin: 0 -6px 0 -7px; }
    .parts { gap: 8px 10px; }
    .host :global(.tap)::before { inset: -3px -5px; }
  }
  @media (hover: none) { .host :global(.tap .icon) { opacity: .6; } }
</style>
