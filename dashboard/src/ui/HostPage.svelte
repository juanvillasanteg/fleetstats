<!-- The page of a host: how it is now, a card for each of its components. -->
<script lang="ts">
  import { fly } from 'svelte/transition'
  import type { MachineView } from '../../../src/model.ts'
  import type { Look } from '../charts/plan.ts'
  import { label, parentOf, tagOf } from '../model/fleet.ts'
  import { aboutHost, cardsOf, factsOf, type PageCard } from '../model/page.ts'
  import { SCALES } from '../model/processes.ts'
  import { canSsh, nextTry, problemSaid } from '../model/ssh.ts'
  import { isRead, statusOf } from '../model/status.ts'
  import { lastWords, storyOf } from '../model/story.ts'
  import { say } from '../text/index.ts'
  import { isCalm } from './drag.ts'
  import Icon from './Icon.svelte'
  import Menu, { type Heading, type Item } from './Menu.svelte'
  import type { Panel } from './panel.svelte.ts'
  import PartCard from './PartCard.svelte'
  import Periods from './Periods.svelte'
  import SaidCard from './SaidCard.svelte'

  let { panel, machine, look }: { panel: Panel; machine: MachineView; look: Look } = $props()

  const name = $derived(label(machine))
  const status = $derived(statusOf(machine))
  const live = $derived(isRead(machine))
  const parent = $derived(live ? parentOf(machine, panel.machines) : null)
  /** What its processes go by: what was chosen for this host, or else what it is short of. */
  let chosen = $state<{ host: string; by: 'cpu' | 'memory' } | null>(null)
  const by = $derived(chosen?.host === machine.id ? chosen.by : (status.metric ?? 'cpu'))
  let drawn: { of: string; cards: PageCard[] } | null = null
  /** While a panel covers them they are left as they were. */
  const cards = $derived.by(() => {
    if (!panel.place || drawn?.of !== machine.id) drawn = { of: machine.id, cards: cardsOf(panel.hostOf(machine, by)) }
    return drawn.cards
  })
  let retrying = $state(false)
  const problem = $derived(machine.ssh?.problem ?? null)

  const hosts: (Item | 'line')[] = $derived([
    { text: say('menu.allHosts'), icon: 'hosts', act: () => void panel.back() },
    'line',
    ...panel.machines.map((other): Item => {
      const { level, alarm } = statusOf(other)
      return { text: label(other), detail: tagOf(other, panel.machines), note: say(`state.${level}`), red: alarm, on: other.id === machine.id, act: () => panel.open({ page: other.id }) }
    })
  ])
  const options: (Item | Heading | 'line')[] = $derived([
    { text: say('menu.pause'), on: panel.paused, act: () => panel.pause() },
    ...(canSsh(machine) ? [{ text: say('menu.ssh'), act: () => panel.connect(machine.id) }] : []),
    { text: say('menu.settings'), icon: 'settings', act: () => void (panel.settings = true) },
    'line',
    { heading: say('menu.scale') },
    ...SCALES.map((scale): Item => ({ text: say(`menu.scale.${scale}`), on: panel.prefs.scale === scale, act: () => panel.choose({ scale }) }))
  ])
  async function retry(): Promise<void> {
    retrying = true
    await panel.retry(machine.id)
    retrying = false
  }
  /** Another host in the same page comes in with a short step, from its top. */
  const step = () => ({ y: 8, opacity: 0.2, duration: isCalm() ? 0 : 180 })
</script>

<header class="head">
  <button type="button" class="round" data-first aria-label={say('nav.back')} onclick={() => panel.back()}><Icon name="left" size={17} /></button>
  <div class="names">
    <Menu name={say('menu.host')} items={hosts} start look="pick"><h1 class="cut">{name}</h1><Icon name="down" /></Menu>
    <p class="muted cut">{#if panel.paused}{say('fleet.paused')} · {/if}<span class={[status.alarm && 'red']}>{say(`state.${status.level}`)}</span> · {factsOf(machine, tagOf(machine, panel.machines))}</p>
  </div>
  <Menu name={say('menu.options')} items={options}><Icon name="more" /></Menu>
</header>
{#if live}<div class="bar"><Periods {panel} /></div>{/if}
{#key machine.id}
  <main class="scroll" in:fly={step()}>
    <!-- What is wrong with its connection has a card of its own. -->
    <p class="hero">{storyOf(problem ? { ...machine, ssh: undefined } : machine, status, panel.fleet)}</p>
    {#if !live}
      {#if lastWords(machine)}<p class="muted plain">{lastWords(machine)}</p>{/if}
      {#if !machine.online && !problem}<button type="button" class="card retry" disabled={retrying} onclick={retry}>{say(retrying ? 'page.retrying' : 'page.retry')}</button>{/if}
    {/if}
    {#if problem}
      <SaidCard said={problemSaid(problem, null)}>
        {#if nextTry(machine, panel.now)}<p class="about">{nextTry(machine, panel.now)}</p>{/if}
        <div class="acts">
          <button type="button" class="act" disabled={retrying} onclick={retry}>{say(retrying ? 'page.retrying' : 'page.retry')}</button>
          <button type="button" class="act" onclick={() => panel.connect(machine.id)}>{say('ssh.check')}</button>
        </div>
      </SaidCard>
    {/if}
    {#if cards.length}
      <div class="cards">
        {#each cards as card (card.part)}
          <PartCard {card} {panel} host={name} {look} {by} onby={(next) => (chosen = { host: machine.id, by: next })} onopen={() => panel.open({ panel: { host: machine.id, part: card.part } })} />
        {/each}
      </div>
    {/if}
    {#if machine.online && machine.tier === 'basic' && !machine.ssh && canSsh(machine)}
      <button type="button" class="card link" onclick={() => panel.connect(machine.id)}><span>{say('ssh.offer')}</span><Icon name="right" size={12} /></button>
    {/if}
    {#if parent}
      <button type="button" class="card link" onclick={() => panel.open({ page: parent.id })}><span>{say('page.parent', { host: label(parent) })}</span><Icon name="right" size={12} /></button>
    {/if}
    {#if machine.error}<section class="card"><h2>{say('page.error')}</h2><p class="mono">{machine.error}</p></section>{/if}
    <p class="aside">{#each aboutHost(machine) as line, i (i)}{#if i}<br />{/if}{line}{/each}</p>
  </main>
{/key}

<style>
  .head { padding-left: 10px; }
  .names :global(.pop) { width: max-content; margin-left: -6px; }
  .names :global(.pick) { display: flex; align-items: center; gap: 4px; max-width: 100%; padding: 0 6px; border-radius: 7px; }
  .names :global(.pick:is(:hover, [aria-expanded='true'])) { background: var(--card); }
  .bar { flex: none; padding: 0 10px 10px; }
  .plain { padding: 0 6px; }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .mono { font: 11px/16px var(--orca-font-mono, ui-monospace, monospace); overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .retry { text-align: center; font-weight: 600; }
  .link { display: flex; align-items: center; gap: 8px; }
  .link span { flex: 1; }
  button.card:hover { background: var(--press); }
  .acts { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 2px; }
  .acts button { flex: 1 1 130px; }
  .aside { padding: 2px 20px 4px; font-size: 11px; line-height: 16px; text-align: center; color: var(--muted); text-wrap: pretty; }
  @media (max-width: 350px) { .bar { padding: 0 7px 8px; } .cards { gap: 8px; } }
  @media (max-width: 270px) { .cards { grid-template-columns: minmax(0, 1fr); } }
</style>
