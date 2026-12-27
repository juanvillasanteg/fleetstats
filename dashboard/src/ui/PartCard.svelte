<!-- A component on the page of its host: name, figure and drawing, always in that order. It fits half a
     row or a whole one. Pressing it anywhere opens its panel. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { PageCard } from '../model/page.ts'
  import type { Out } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Block from './blocks/Block.svelte'
  import Figures from './Figures.svelte'
  import Icon from './Icon.svelte'
  import Segments from './Segments.svelte'

  type Props = { card: PageCard; host: string; look: Look; period: number; now: number; by: 'cpu' | 'memory'; onby: (by: 'cpu' | 'memory') => void; onopen: () => void }
  let { card, host, look, period, now, by, onby, onopen }: Props = $props()

  /** What is being read off its drawing, in place of what it is now. */
  let out = $state.raw<Out | null>(null)
  const { figure, note } = $derived(out ?? card)
  const whose = $derived({ part: card.name, host })
  /** Whether there are processes to sort, in the card that lists them. */
  const sorted = $derived(card.part === 'processes' && card.blocks.some((block) => block.kind === 'heaviest' && !block.processes.none))
  const sorts = [{ value: 'cpu' as const, text: say('part.cpu') }, { value: 'memory' as const, text: say('part.memory') }]
</script>

<!-- One big target for the mouse; the button with its name is the same for the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<section class={['card tone', `tone-${card.tone}`, card.wide && 'wide']} data-part={card.part} onclick={onopen}>
  <h2>
    <button type="button" aria-label={say('part.open', { part: card.name, host })}><Icon name={card.part} size={15} /><span class="cut">{card.name}</span></button>
    {#if sorted}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <span class="by" onclick={(event) => event.stopPropagation()}><Segments name={say('processes.sort')} options={sorts} value={by} onpick={onby} small /></span>
    {/if}
    <Icon name="right" size={12} />
  </h2>
  {#if figure || note.text}<Figures {figure} {note} more={out ? undefined : card.more} under={card.under} reading={out !== null}>{#if card.battery}<BatteryCell {...out?.battery ?? card.battery} />{/if}</Figures>{/if}
  {#if card.blocks.length}
    <div class="zone">
      {#each card.blocks as block, i (i)}<Block {block} {whose} {look} {period} {now} onout={(read) => (out = read)} />{/each}
    </div>
  {/if}
</section>

<style>
  .card { display: flex; flex-direction: column; container-type: inline-size; cursor: pointer; }
  .wide { grid-column: 1 / -1; }
  .card:hover:not(:has(.by:hover)) { background: var(--press); }
  .card:hover:not(:has(.by:hover)) h2 > :global(.right) { color: var(--fg); }
  h2 button { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; }
  .by { flex: none; }
  /* Beside a taller card, what is drawn stays at the foot. A long name in it is cut: it does not widen it. */
  .zone { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin-top: auto; padding-top: 8px; }
  h2 + .zone { margin-top: 0; padding-top: 2px; }
  /* What is read off these graphs goes beside the large figure, with when that was. Where the longest have no room there
     they have a line of their own, which is always there: the card stays as tall. */
  @container (max-width: 199px) {
    [data-part='network'] > :global(.figures) { min-height: 46px; }
    [data-part='network'] > :global(.reading > .note) { flex-basis: 100%; }
  }
  @container (max-width: 128px) {
    [data-part='power'] > :global(.figures) { min-height: 46px; }
    [data-part='power'] > :global(.reading > .note) { flex-basis: 100%; }
  }
  @container (max-width: 130px) { h2 button :global(.icon) { display: none; } }
</style>
