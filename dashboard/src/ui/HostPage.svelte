<!-- The page of a host: how it is now, a card for each of its components. -->
<script lang="ts">
  import { setContext, untrack } from 'svelte'
  import { fly } from 'svelte/transition'
  import type { MachineView } from '../../../src/model.ts'
  import type { Look } from '../charts/plan.ts'
  import type { Done } from '../data/ssh.ts'
  import { moreOf } from '../model/add.ts'
  import { COMING } from '../model/coming.ts'
  import { inOrca, label, ownName, systemOf, tagOf } from '../model/fleet.ts'
  import { cardsOf, type PageCard } from '../model/page.ts'
  import { canSsh, doubtOf, onWindows, troubleOnPage } from '../model/ssh.ts'
  import { isRead, statusOf } from '../model/status.ts'
  import { asideOf, howOf, lastWords } from '../model/story.ts'
  import { joined, type Host } from '../model/view.ts'
  import { besideOf, connectionOf, windowsChoice } from '../model/windows.ts'
  import { say } from '../text/index.ts'
  import { isCalm } from './drag.ts'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import Menu, { type Item } from './Menu.svelte'
  import NameField from './NameField.svelte'
  import { pauseItem, settingsItem, waysOf } from './options.ts'
  import type { Panel } from './panel.svelte.ts'
  import PartCard from './PartCard.svelte'
  import Periods from './Periods.svelte'
  import SaidCard from './SaidCard.svelte'
  import SystemIcon from './SystemIcon.svelte'

  let { panel, machine, look }: { panel: Panel; machine: MachineView; look: Look } = $props()

  /** What its processes go by: what was chosen for this host, or else what it is short of. */
  let chosen = $state<{ host: string; by: 'cpu' | 'memory' } | null>(null)
  /** By a component's panel. */
  const covered = $derived(panel.place !== null)
  setContext('covered', () => covered)
  let drawn: Host | null = null
  /** What is shown of it. While it is covered it is left as it was, with the time its graphs end at. */
  const host = $derived.by(() => {
    if (!covered || drawn?.machine.id !== machine.id) drawn = panel.hostOf(machine, chosen?.host === machine.id ? chosen.by : (statusOf(machine).metric ?? 'cpu'))
    return drawn
  })
  const { machine: seen, fleet, by, coming } = $derived(host)
  const { period, now } = $derived(fleet)
  const how = $derived(howOf(seen, fleet))
  const aside = $derived(asideOf(seen, fleet))
  const tag = $derived(joined([tagOf(seen, fleet.machines), inOrca(seen, panel.known)]))
  const cards = $derived(cardsOf(host))
  const first = $derived(cards.filter(({ last }) => !last))
  const last = $derived(cards.filter(({ last }) => last))
  const live = $derived(isRead(seen))
  const beside = $derived(besideOf(seen, fleet.machines, live))
  const connection = $derived(connectionOf(seen, fleet.machines))
  let retrying = $state(false)
  const trouble = $derived(troubleOnPage(seen, { now, windows: onWindows(fleet.machines) }))
  const doubt = $derived(trouble ? null : doubtOf(seen, fleet.machines))
  const ways = $derived(moreOf(seen, now)?.ways)

  const hosts: (Item | 'line')[] = $derived([
    { text: say('menu.allHosts'), icon: 'host', act: () => void panel.back() },
    'line',
    ...panel.machines.map((other): Item => {
      const { level, alarm } = statusOf(other)
      return { text: label(other), system: systemOf(other), detail: tagOf(other, panel.machines), note: say(`state.${level}`), red: alarm, on: other.id === machine.id, act: () => panel.open({ page: other.id }) }
    })
  ])
  /** The host whose name is being written, in the place of its title. */
  let naming = $state<string | null>(null)
  let more = $state<HTMLElement>()
  function named(focused: boolean): void {
    naming = null
    if (focused) more?.focus({ preventScroll: true })
  }
  const windows = $derived(windowsChoice(machine, panel.machines))
  /** What was asked the last time of the Windows of a host, and why it was not done, until its options are opened again. */
  let asked = $state.raw<{ host: string; on: boolean; why?: Exclude<Done, 'done'> } | null>(null)
  let choosing = $state(false)
  $effect(() => {
    // What is still on its way may fail while they are open.
    if (choosing && untrack(() => asked?.why)) asked = null
  })
  async function showWindows(on: boolean): Promise<void> {
    const own = { host: machine.id, on }
    asked = own
    const done = await panel.showWindows(own.host, on)
    if (asked === own) asked = done === 'done' ? null : { ...own, why: done }
  }
  /** Nothing of what is so by now, however long that took to be said. */
  const refused = $derived(asked?.host === machine.id && asked.on !== (windows?.on ?? false) ? asked.why : undefined)
  const options: Item[] = $derived([
    { text: say('menu.rename'), icon: 'pencil', act: () => void (naming = machine.id) },
    pauseItem(panel),
    ...(canSsh(machine) ? [{ text: say('menu.ssh'), icon: 'terminal' as const, act: () => panel.connect(machine.id) }] : []),
    ...(windows ? [{ text: say('windows.show'), detail: windows.note, logo: 'windows' as const, on: windows.on, act: () => void showWindows(!windows.on) }] : []),
    settingsItem(panel)
  ])
  async function retry(): Promise<void> {
    retrying = true
    await panel.retry(machine.id)
    retrying = false
  }
  /** Another host in the same page comes in with a short step, from its top. */
  const step = () => ({ y: 8, opacity: 0.2, duration: isCalm() ? 0 : 180 })
</script>

{#snippet cardsIn(some: PageCard[])}
  <div class="cards">
    {#each some as card (card.part)}
      <PartCard {card} host={label(seen)} {look} {period} {now} {by} onby={(next) => (chosen = { host: machine.id, by: next })} onopen={() => panel.open({ panel: { host: machine.id, part: card.part } })} />
    {/each}
  </div>
{/snippet}

<header class="head">
  <button type="button" class="round" data-first aria-label={say('nav.back')} onclick={() => panel.back()}><Icon name="left" size={17} /></button>
  <div class="names">
    <div class="title">
      <SystemIcon system={systemOf(seen)} size={16} />
      {#if naming === machine.id}
        <NameField called={machine.called} own={ownName(machine)} keep={(name) => panel.rename(machine.id, name)} onclose={named} />
      {:else}
        <Menu name={say('menu.host')} items={hosts} at="start" look="pick"><h1 class="cut">{label(seen)}</h1><Icon name="down" /></Menu>
      {/if}
    </div>
    {#if refused}<p class="muted cut" role="alert">{say(refused === 'lost' ? 'ssh.test.failed' : 'name.refused')}</p>
    {:else}<p class="muted cut">{#if panel.paused}{`${say('fleet.paused')} · `}{/if}<Hint note={how} class={[statusOf(seen).alarm && 'red']} />{#if aside}{` · ${aside}`}{/if}{#if tag}{` · ${tag}`}{/if}</p>{/if}
  </div>
  <!-- Its place is for the name while that is written. -->
  {#if (live || coming) && naming !== machine.id}<Periods {panel} />{/if}
  <Menu name={say('menu.options')} items={options} bind:button={more} bind:open={choosing}><Icon name="more" /></Menu>
</header>
{#key machine.id}
  <main class="scroll" in:fly={step()}>
    {#if !live}
      {#if lastWords(seen)}<p class="muted plain">{lastWords(seen)}</p>{/if}
      {#if !seen.online && !trouble && !coming}<button type="button" class="card retry" disabled={retrying} onclick={retry}>{say(retrying ? 'page.retrying' : 'page.retry')}</button>{/if}
    {/if}
    {#if trouble}
      <SaidCard said={trouble}>
        <div class="acts">
          <button type="button" class="act" disabled={retrying} onclick={retry}>{say(retrying ? 'page.retrying' : 'page.retry')}</button>
          {#if connection !== null}<button type="button" class="act" onclick={() => panel.connect(connection)}>{say('menu.ssh')}</button>{/if}
        </div>
      </SaidCard>
    {/if}
    {#if doubt}
      <SaidCard said={doubt}>
        <button type="button" class="act" onclick={() => (doubt.act === 'join' ? panel.join(machine.id) : panel.connect(machine.id))}>{say(doubt.act === 'join' ? 'ssh.like.act' : 'menu.ssh')}</button>
      </SaidCard>
    {/if}
    {#if first.length}
      {@render cardsIn(first)}
    {:else if coming}
      {#each COMING as height (height)}<Coming card {height} age={coming} />{/each}
    {/if}
    {#if ways}
      <Menu name={say('more.title', { host: label(seen) })} items={waysOf(panel, machine.id, ways)} at="start" look="card link"><span>{say('more.open')}</span><Icon name="right" size={12} /></Menu>
    {/if}
    {#if beside}
      {const { id, system, text, why } = $derived(beside)}
      <button type="button" class="card link" title={why ?? text} aria-label={why} onclick={() => panel.open({ page: id })}><span class="there">{#if system}<span aria-hidden="true"><SystemIcon {system} size={15} /></span>{:else}<Icon name="temperature" size={15} /><Icon name="power" size={15} /><Icon name="battery" size={15} />{/if}<span class="cut">{text}</span></span><Icon name="right" size={12} /></button>
    {/if}
    {#if seen.error}<section class="card"><h2>{say('page.error')}</h2><p class="mono">{seen.error}</p></section>{/if}
    {#if last.length}{@render cardsIn(last)}{/if}
  </main>
{/key}

<style>
  /* The menu opens from the logo, not from the name: there is no room to spare. */
  .title { display: flex; align-items: center; anchor-name: --title; }
  .title :global(.menu) { position-anchor: --title; width: min(250px, 100vw - 55px); }
  .title > :global(.pop) { flex: 0 1 auto; width: max-content; }
  .title > :global(:is(.pop, .naming):only-child) { margin-left: -6px; }
  .title > :global(.naming) { font-size: 20px; letter-spacing: -.01em; }
  /* What went wrong takes the place of how the host is. */
  .title:has(> :global(.refused)) + p { display: none; }
  .title:has(> :global(.refused)) > :global(.system-icon) { align-self: flex-start; margin-top: 4px; }
  .names :global(.pick) { display: flex; align-items: center; gap: 4px; max-width: 100%; padding: 0 6px; border-radius: 7px; }
  .names :global(.pick:is(:hover, [aria-expanded='true'])) { background: var(--card); }
  .plain { padding: 0 6px; }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .mono { font: 11px/16px var(--orca-font-mono, ui-monospace, monospace); overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .retry { text-align: center; font-weight: 600; }
  .there { display: flex; align-items: center; gap: 9px; }
  @media (max-width: 350px) { .cards { gap: 8px; } h1, .title > :global(.naming) { font-size: 17px; } }
  @media (max-width: 270px) { .cards { grid-template-columns: minmax(0, 1fr); } }
</style>
