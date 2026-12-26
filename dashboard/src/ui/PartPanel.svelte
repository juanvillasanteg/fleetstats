<!-- The panel of a component, over the overview or over its host's page: all there is to know of it. -->
<script lang="ts">
  import { fly } from 'svelte/transition'
  import type { MachineView } from '../../../src/model.ts'
  import type { Look } from '../charts/plan.ts'
  import { label } from '../model/fleet.ts'
  import type { Part } from '../model/host.ts'
  import { panelOf, partsOf } from '../model/page.ts'
  import { joined } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import Block from './blocks/Block.svelte'
  import Cores from './blocks/Cores.svelte'
  import GraphCard from './blocks/GraphCard.svelte'
  import PairCard from './blocks/PairCard.svelte'
  import ProcessTable from './blocks/ProcessTable.svelte'
  import Title from './blocks/Title.svelte'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import { isCalm } from './drag.ts'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Periods from './Periods.svelte'

  let { panel, machine, part, look }: { panel: Panel; machine: MachineView; part: Part; look: Look } = $props()

  const host = $derived(panel.hostOf(machine))
  const { period, now } = $derived(panel.fleet)
  const parts = $derived(partsOf(host))
  const current = $derived(parts.find((other) => other.part === part))
  const view = $derived(panelOf(part, host))
  const name = $derived(label(machine))
  /** Whether there is a graph of a time that can be chosen. */
  const timed = $derived(view.blocks.some(({ kind }) => kind === 'graph' || kind === 'pair' || kind === 'cores'))
  const step = () => ({ y: 8, opacity: 0.2, duration: isCalm() ? 0 : 180 })
</script>

<header class="head tone tone-{current?.tone ?? 'rest'}">
  <div class="names">
    <h1><Icon name={part} size={17} /><span class="cut">{current?.name ?? say(`part.${part}`)}</span></h1>
    <p class="muted cut">{#if panel.paused}{say('fleet.paused')} · {/if}{joined([name, view.about])}</p>
  </div>
  {#if timed}<Periods {panel} />{/if}
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<nav class={[parts.length < 7 && 'few']} aria-label={say('part.choose')}>
  {#each parts as other (other.part)}
    <button type="button" class="tone tone-{other.tone}" title={other.name} aria-label={other.name} aria-current={other.part === part ? 'page' : undefined} onclick={() => panel.open({ panel: { host: machine.id, part: other.part } })}><Icon name={other.part} size={16} /></button>
  {/each}
</nav>
{#key `${machine.id} ${part}`}
  <main class="scroll tone tone-{current?.tone ?? 'rest'}" in:fly={step()}>
    {#if view.none}<p class="none"><Hint note={view.none} /></p>{/if}
    {#if host.coming}<Coming card height={300} age={host.coming} />{/if}
    {#each view.blocks as block, i (`${i} ${block.kind}`)}
      {#if block.kind === 'graph'}
        <GraphCard chart={block.chart} height={block.height} host={name} {look} {period} {now} />
      {:else if block.kind === 'pair'}
        <PairCard pair={block.pair} height={block.height} host={name} {look} {period} {now} />
      {:else if block.kind === 'cores'}
        <Cores {block} {panel} {look} {period} {now} />
      {:else if block.kind === 'processes'}
        <section class="card"><ProcessTable {panel} /></section>
      {:else if 'title' in block && block.title}
        <section class="card">
          <Title title={block.title} note={block.note} />
          <Block {block} host={name} {look} {period} {now} />
        </section>
      {:else}
        <div class={block.kind}><Block {block} host={name} {look} {period} {now} /></div>
      {/if}
    {/each}
  </main>
{/key}

<style>
  h1 { display: flex; align-items: center; gap: 7px; }
  h1 :global(.icon) { color: var(--tone); }
  nav { flex: none; display: flex; justify-content: space-between; min-height: 44px; padding: 0 10px 10px; }
  .few { justify-content: flex-start; gap: 10px; }
  nav button { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; color: var(--muted); }
  nav button:hover { background: var(--press); color: var(--fg); }
  nav button[aria-current] { background: color-mix(in srgb, var(--fg) 20%, var(--page)); color: var(--tone); }
  :global(.light) nav button[aria-current] { background: var(--bg); }
  .table { padding: 0 6px; }
  .none { padding: 2px 6px; }
  @media (max-width: 350px) {
    nav { min-height: 38px; padding: 0 7px 8px; }
    nav button { width: 28px; height: 30px; }
    h1 :global(.icon) { display: none; }
  }
</style>
