<!-- A component on the page of its host: name, figure, what it says and its drawing, always in that
     order. It fits half a row or a whole one. Pressing it anywhere opens its panel. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { PageCard } from '../model/page.ts'
  import type { Out } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Block from './blocks/Block.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Segments from './Segments.svelte'

  type Props = { card: PageCard; panel: Panel; host: string; look: Look; by: 'cpu' | 'memory'; onby: (by: 'cpu' | 'memory') => void; onopen: () => void }
  let { card, panel, host, look, by, onby, onopen }: Props = $props()

  /** What is being read off its drawing, in place of what it is now. */
  let out = $state.raw<Out | null>(null)
  const figure = $derived(out?.figure ?? card.figure)
  const note = $derived(out?.note ?? card.note)
  /** Whether there are processes to sort, in the card that lists them. */
  const sorted = $derived(card.part === 'processes' && card.blocks.some((block) => block.kind === 'heaviest' && !block.processes.why))
  const sorts = [{ value: 'cpu' as const, text: say('part.cpu') }, { value: 'memory' as const, text: say('part.memory') }]
</script>

<!-- One big target for the mouse; the button with its name is the same for the keyboard. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<section class={['card tone', `tone-${card.part === 'processes' ? by : card.tone}`, card.wide && 'wide']} data-part={card.part} onclick={onopen}>
  <h2>
    <button type="button" aria-label={say('part.open', { part: card.name, host })}><Icon name={card.part} size={15} /><span class="cut">{card.name}</span></button>
    {#if sorted}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <span class="by" onclick={(event) => event.stopPropagation()}><Segments name={say('processes.sort')} options={sorts} value={by} onpick={onby} /></span>
    {/if}
    <Icon name="right" size={12} />
  </h2>
  {#if figure}
    <div class="figures">
      <b class={['big', figure.red && 'red']}>{figure.value}<small>{figure.unit}</small></b>
      {#if card.battery}<BatteryCell {...card.battery} />{/if}
      <span class="note cut">{note}</span>
    </div>
  {/if}
  {#if card.say}<p>{card.say}</p>{/if}
  <div class="zone">
    {#each card.blocks as block, i (i)}<Block {block} {panel} {host} {look} onout={(read) => (out = read)} />{/each}
  </div>
</section>

<style>
  .card { display: flex; flex-direction: column; container-type: inline-size; cursor: pointer; }
  .wide { grid-column: 1 / -1; }
  .card:hover:not(:has(.by:hover)) { background: var(--press); }
  .card:hover:not(:has(.by:hover)) h2 > :global(.right) { color: var(--fg); }
  h2 button { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; }
  h2 button :global(.icon) { color: var(--tone); }
  .by { flex: none; margin: -3px 0; }
  .by :global(.segments) { background: var(--track); }
  .by :global(.segments button) { flex: none; padding: 1px 9px; font-size: 11px; line-height: 18px; }
  .figures { display: flex; align-items: baseline; gap: 8px; min-width: 0; height: 30px; }
  .figures :global(.cell) { align-self: center; }
  .note { flex: 1; font-size: 11px; color: var(--muted); }
  .card > p { line-height: 18px; text-wrap: pretty; overflow-wrap: anywhere; }
  /* Beside a taller card, what is drawn stays at the foot. */
  .zone { margin-top: auto; padding-top: 10px; }
  [data-part='processes'] .zone { margin-top: 0; padding-top: 2px; }
  @container (max-width: 130px) { h2 button :global(.icon) { display: none; } }
</style>
