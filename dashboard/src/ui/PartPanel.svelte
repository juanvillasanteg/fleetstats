<!-- The panel of a component, over the overview or over its host's page: all there is to know of it. -->
<script lang="ts">
  import { fly } from 'svelte/transition'
  import type { MachineView } from '../../../src/model.ts'
  import type { Look } from '../charts/plan.ts'
  import { label } from '../model/fleet.ts'
  import type { Part } from '../model/host.ts'
  import { panelOf, partsOf } from '../model/page.ts'
  import { wrongOf } from '../model/story.ts'
  import { graphsIn, highestIn } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import Block from './blocks/Block.svelte'
  import Cores from './blocks/Cores.svelte'
  import DaysCard from './blocks/DaysCard.svelte'
  import GraphCard from './blocks/GraphCard.svelte'
  import LoadCard from './blocks/LoadCard.svelte'
  import PairCard from './blocks/PairCard.svelte'
  import ProcessTable from './blocks/ProcessTable.svelte'
  import Title from './blocks/Title.svelte'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import { isCalm } from './drag.ts'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Periods from './Periods.svelte'
  import { Stretches } from './stretches.svelte.ts'
  import { HOW } from './Track.svelte'

  let { panel, machine, part, look }: { panel: Panel; machine: MachineView; part: Part; look: Look } = $props()

  const host = $derived(panel.hostOf(machine))
  const { period, now } = $derived(panel.fleet)
  const parts = $derived(partsOf(host))
  const current = $derived(parts.find((other) => other.part === part))
  const view = $derived(panelOf(part, host))
  const name = $derived(label(machine))
  /** The header behind, which says it, cannot be seen. */
  const wrong = $derived(wrongOf(machine, panel.fleet))
  const title = $derived(current?.name ?? say(`part.${part}`))
  const whose = $derived({ part: title, host: name })
  /** Whether there is a graph of a time that can be chosen. */
  const timed = $derived(view.blocks.some(({ kind }) => kind === 'graph' || kind === 'pair' || kind === 'load'))
  const highest = $derived(highestIn(look, view.blocks))
  const key = $derived(`${machine.id} ${part}`)
  /** What is chosen in its graphs goes with them. */
  const stretches = $derived.by(() => {
    void key
    return new Stretches()
  })
  // One of them may go, as the watts of a GPU that falls asleep.
  $effect(() => stretches.keep(() => graphsIn(view.blocks)))
  /** With a stretch that is chosen, Escape goes back to all of the graph, and does not close the panel. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented && stretches.clear()) event.preventDefault()
  }
  const step = () => ({ y: 8, opacity: 0.2, duration: isCalm() ? 0 : 180 })
</script>

<!-- The one that closes the panel listens to the window, and so hears it later. -->
<svelte:document {onkeydown} />
<span id={HOW} hidden>{say('stretch.how')}</span>

<header class="head">
  <div class="names">
    <h1><Icon name={part} size={17} /><span class="cut">{title}</span></h1>
    <p class="muted">
      <!-- Only the word is said again when it changes: why it is so does every minute. -->
      <span class="who">{#if panel.paused}<span>{`${say('fleet.paused')} · `}</span>{/if}<span class={[wrong?.red && 'red']} title={wrong?.why}><span role="status">{wrong?.text}</span>{#if wrong}<span class="spoken">. {wrong.why}</span>{/if}</span>{#if wrong}<span>{' · '}</span>{/if}<span class="cut">{name}</span></span><span class="chip">{#if view.about}<span class="model cut">{` · ${view.about}`}</span>{/if}{#if view.base}<span class="base">{' · '}<Hint note={view.base} /></span>{/if}</span>
    </p>
  </div>
  {#if timed}<Periods {panel} />{/if}
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<nav class={[parts.length < 7 && 'few']} aria-label={say('part.choose')}>
  {#each parts as other (other.part)}
    <button type="button" title={other.name} aria-label={other.name} aria-current={other.part === part ? 'page' : undefined} onclick={() => panel.open({ panel: { host: machine.id, part: other.part } })}><Icon name={other.part} size={16} /></button>
  {/each}
</nav>
{#key key}
  <main class="scroll tone tone-{part}" in:fly={step()}>
    {#if view.none}<p class="none"><Hint note={view.none} /></p>{/if}
    {#if host.coming}<Coming card height={300} age={host.coming} />{/if}
    {#each view.blocks as block, i (`${i} ${block.kind}`)}
      {#if block.kind === 'graph'}
        <GraphCard {block} {stretches} {highest} {whose} {look} {period} {now} />
      {:else if block.kind === 'pair'}
        <PairCard pair={block.pair} height={block.height} {stretches} highest={block.pair.id === highest} {whose} {look} {period} {now} />
      {:else if block.kind === 'load'}
        <LoadCard {block} {stretches} highest={block.chart.id === highest} {whose} {look} {period} {now} />
      {:else if block.kind === 'cores'}
        <Cores {block} {panel} {look} {period} {now} />
      {:else if block.kind === 'days'}
        <DaysCard days={block.days} {stretches} {whose} {look} />
      {:else if block.kind === 'processes'}
        <section class="card"><ProcessTable {panel} /></section>
      {:else if block.kind === 'stats'}
        <section class="card"><Block {block} {whose} {look} {period} {now} /></section>
      {:else if 'title' in block && block.title}
        <section class="card">
          <Title title={block.title} note={block.note} figure={block.figure} />
          <Block {block} {whose} {look} {period} {now} />
        </section>
      {:else}
        <div class={block.kind}><Block {block} {whose} {look} {period} {now} /></div>
      {/if}
    {/each}
  </main>
{/key}

<style>
  h1 { display: flex; align-items: center; gap: 7px; }
  /* With little room the model gets shorter, and goes, to a line that is not seen; then so does its base speed; then
     the name is cut, and never how the host is. */
  p, .chip { display: flex; flex-wrap: wrap; height: 15px; overflow: hidden; }
  p span { white-space: pre; }
  .who { display: flex; max-width: 100%; }
  .who > :not(.cut) { flex: none; }
  /* It is as wide as the speed, and takes what is left. The speed is placed before the model, from the right, for
     that to be the one that does not fit; before both, something that always does. */
  .chip { flex: 1 0 auto; flex-direction: row-reverse; justify-content: flex-end; }
  .chip::before { content: ''; height: 100%; }
  .model { order: 1; width: 0; flex: 1 1 60px; }
  /* For the speed to come right after it. The pixel is for the edge of its last letter, which goes out of its width. */
  .model:not(:last-child) { max-width: max-content; padding-right: 1px; margin-right: -1px; }
  nav { flex: none; display: flex; justify-content: space-between; min-height: 44px; padding: 0 10px 10px; }
  .few { justify-content: flex-start; gap: 10px; }
  nav button { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); }
  nav button:hover { background: var(--press); color: var(--fg); }
  nav button[aria-current] { background: color-mix(in srgb, var(--fg) 20%, var(--page)); color: var(--fg); }
  :global(.light) nav button[aria-current] { background: var(--bg); }
  .table { padding: 0 6px; }
  .none { padding: 2px 6px; }
  @media (max-width: 350px) {
    nav { min-height: 38px; padding: 0 7px 8px; }
    nav button { width: 28px; height: 30px; }
    h1 :global(.icon) { display: none; }
  }
</style>
