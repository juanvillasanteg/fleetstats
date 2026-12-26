<!-- What the status bar item opens: every host as it is now, the one in trouble first. No history and no detail:
     pressing one opens its page, and the overview is one button away. -->
<script lang="ts">
  import { flip } from 'svelte/animate'
  import { cubicOut } from 'svelte/easing'
  import { fly } from 'svelte/transition'
  import { heatOf, type Look } from '../charts/plan.ts'
  import type { Room } from '../model/coming.ts'
  import type { Glance } from '../model/quick.ts'
  import { say } from '../text/index.ts'
  import Coming from './Coming.svelte'
  import { isCalm } from './drag.ts'
  import Notice from './Notice.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Pulse from './Pulse.svelte'

  let { panel, look, front }: { panel: Panel; look: Look; /** Nothing covers it. */ front: boolean } = $props()

  let list = $state<HTMLElement>()
  /** The hosts as they are placed, and the press that was for. */
  let placed: string[] = []
  let press = 0
  const places: (Glance | Room)[] = $derived.by(() => {
    if (press !== panel.presses) placed = []
    press = panel.presses
    const places = panel.glances(placed, Boolean(list?.querySelector(':hover, :focus-visible')))
    placed = places.filter((place) => !('room' in place)).map(({ id }) => id)
    return places
  })

  /** How high the card of a host is, in pixels, and in it what goes under its name before it has any reading. */
  const HEIGHT = { card: 117, readings: 53 }
  /** Until the first host is in. Those that are there by then come in one after another; the rest, and all of
   *  them if there were empty cards in their place, are just there. */
  let opening = $state(true)
  const come = (nth: number) => (opening && panel.wait.age !== 'late' && !isCalm() ? { y: 10, duration: 400, delay: Math.min(nth, 6) * 50, easing: cubicOut } : { duration: 0 })
  const move = () => ({ duration: front && !isCalm() ? 220 : 0, easing: cubicOut })
</script>

<header class="head">
  <h1 class="cut">{say('quick.title')}</h1>
  {#if panel.paused}<span class="muted cut">{say('fleet.paused')}</span>{/if}
  <span class="push"></span>
  <button type="button" class="round whole" onclick={() => panel.back()}>{say('quick.full')}</button>
</header>
<main class="scroll">
  {#if panel.notice && !panel.coming}<Notice notice={panel.notice} />{/if}
  <ul class={[opening && 'opening']} bind:this={list}>
    {#each places as place, nth (place.id)}
      <li class="place" data-id={place.id} animate:flip={move()} in:fly|global={come(nth)} onintroend={() => (opening = false)}>
        {#if 'room' in place}
          <Coming card height={HEIGHT.card} age={place.coming} />
        {:else}
          {const { id, name, how, alarm, coming, bars, load } = $derived(place)}
          <button type="button" class={['card', bars.length > 0 && 'read']} onclick={() => panel.open({ page: id })}>
            <span class="who"><b class="cut">{name}</b><span class={['how', alarm ? 'red' : 'muted']}>{how}</span></span>
            {#if bars.length}
              <span class="bars">
                {#each bars as { part, name, value, figure, red } (part)}
                  <span class="bar tone tone-{part}{heatOf(value, look)}"><span>{name}</span><i class={['tank', red && 'over']}><i class="full" style:--full="{value}%"></i></i><b class={[red && 'red']}>{figure}</b></span>
                {/each}
              </span>
            {/if}
            {#if load !== null}<span class={['beats tone tone-cpu', heatOf(load, look), alarm && 'over']}><Pulse {load} {nth} /></span>{/if}
            {#if coming}<Coming age={coming} height={HEIGHT.readings} />{/if}
          </button>
        {/if}
      </li>
    {/each}
  </ul>
</main>
<p class="spoken" role="status">{panel.said}</p>

<style>
  .whole { width: auto; padding: 0 11px; border-radius: 15px; font-weight: 600; white-space: nowrap; }
  ul { display: flex; flex-direction: column; gap: 10px; list-style: none; }
  button.card { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px 14px; line-height: 15px; }
  button.card:hover { background: var(--press); }
  button.read { grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto 1fr; }
  .who > * { display: block; }
  .who b { font-size: 14px; line-height: 18px; }
  .how { font-size: 11px; overflow-wrap: anywhere; text-wrap: pretty; }
  .beats { align-self: end; color: var(--line); }
  .beats.over { color: var(--r0); }

  /* What it is goes under the bar, and how much over it; but it is said first. */
  .bars { grid-area: 1 / 1 / 3; display: flex; gap: 7px; }
  .bar { min-width: 29px; display: grid; justify-items: center; align-content: start; gap: 3px; font-size: 11px; line-height: 14px; color: var(--muted); }
  .bar > span { order: 1; }
  .bar b { order: -1; font-weight: 500; }
  .bar b:not(.red) { color: var(--fg); }
  .tank { position: relative; width: 15px; height: 58px; border-radius: 5px; overflow: hidden; background: var(--track); }
  /* It is slid up, and not made taller, for the browser to move it without drawing it again at each step. An
     animation that filled it as it opens would keep it from that, even once it has ended. */
  .full { position: absolute; inset: 0; border-radius: 5px; background: var(--b1); transform: translateY(calc(100% - var(--full))); transition: transform .9s cubic-bezier(.2, .8, .2, 1); }
  .opening .full { transition-delay: .18s; }
  @starting-style { .opening .full { transform: translateY(100%); } }
  .over .full { background: var(--r1); }
  /* Behind something it goes straight to each value, and so it does not move as it is back in sight. */
  :global([inert]) .full { transition: none; }

  @media (max-width: 350px) {
    ul { gap: 8px; }
    button.card { column-gap: 11px; }
    .bars { gap: 4px; }
  }
</style>
