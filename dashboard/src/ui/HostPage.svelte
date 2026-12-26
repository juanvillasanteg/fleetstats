<!-- The page of a host: how it is now, a card for each of its components. -->
<script lang="ts">
  import { setContext } from 'svelte'
  import { fly } from 'svelte/transition'
  import type { MachineView } from '../../../src/model.ts'
  import type { Look } from '../charts/plan.ts'
  import { COMING } from '../model/coming.ts'
  import { label, parentOf, systemOf, tagOf } from '../model/fleet.ts'
  import { aboutHost, cardsOf, kindOf } from '../model/page.ts'
  import { SCALES } from '../model/processes.ts'
  import { canSsh, doubtOf, offersSsh, onWindows, troubleOf } from '../model/ssh.ts'
  import { isRead, statusOf } from '../model/status.ts'
  import { asideOf, howOf, lastWords } from '../model/story.ts'
  import type { Host } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import { isCalm } from './drag.ts'
  import Coming from './Coming.svelte'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import Menu, { type Heading, type Item } from './Menu.svelte'
  import type { Panel } from './panel.svelte.ts'
  import PartCard from './PartCard.svelte'
  import Periods from './Periods.svelte'
  import SaidCard from './SaidCard.svelte'
  import SystemIcon from './SystemIcon.svelte'

  let { panel, machine, look }: { panel: Panel; machine: MachineView; look: Look } = $props()

  const name = $derived(label(machine))
  const status = $derived(statusOf(machine))
  const aside = $derived(asideOf(machine, panel.fleet))
  const kind = $derived(kindOf(machine, panel.machines))
  /** What its processes go by: what was chosen for this host, or else what it is short of. */
  let chosen = $state<{ host: string; by: 'cpu' | 'memory' } | null>(null)
  /** By a component's panel. */
  const covered = $derived(panel.place !== null)
  setContext('covered', () => covered)
  let drawn: Host | null = null
  /** What is shown of it under the header. While that is covered it is left as it was, with the time its
   *  graphs end at. The header can still be seen, and goes on. */
  const host = $derived.by(() => {
    if (!covered || drawn?.machine.id !== machine.id) drawn = panel.hostOf(machine, chosen?.host === machine.id ? chosen.by : (status.metric ?? 'cpu'))
    return drawn
  })
  const { machine: seen, fleet, by, coming } = $derived(host)
  const { period, now } = $derived(fleet)
  /** The word can still be seen while it is covered. Why it is so cannot be reached, and is left. */
  const why = $derived(howOf(seen, fleet).why)
  const how = $derived({ text: say(`state.${status.level}`), why })
  const cards = $derived(cardsOf(host))
  const live = $derived(isRead(seen))
  const parent = $derived(live ? parentOf(seen, fleet.machines) : null)
  let retrying = $state(false)
  const trouble = $derived(troubleOf(seen, { now, windows: onWindows(fleet.machines) }))
  const doubt = $derived(trouble ? null : doubtOf(seen, fleet.machines))

  const hosts: (Item | 'line')[] = $derived([
    { text: say('menu.allHosts'), icon: 'host', act: () => void panel.back() },
    'line',
    ...panel.machines.map((other): Item => {
      const { level, alarm } = statusOf(other)
      return { text: label(other), system: systemOf(other), detail: tagOf(other, panel.machines), note: say(`state.${level}`), red: alarm, on: other.id === machine.id, act: () => panel.open({ page: other.id }) }
    })
  ])
  const options: (Item | Heading | 'line')[] = $derived([
    { text: say('menu.pause'), on: panel.paused, act: () => panel.pause() },
    ...(canSsh(machine) ? [{ text: say('menu.ssh'), act: () => panel.connect(machine.id) }] : []),
    { text: say('menu.settings'), icon: 'settings', act: () => panel.openSettings() },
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
    <div class="title">
      <SystemIcon system={systemOf(machine)} size={16} />
      <Menu name={say('menu.host')} items={hosts} start look="pick"><h1 class="cut">{name}</h1><Icon name="down" /></Menu>
    </div>
    <p class="muted cut">{#if panel.paused}{say('fleet.paused')} · {/if}<Hint note={how} class={[status.alarm && 'red']} />{#if aside}{` · ${aside}`}{/if}{#if kind.text}{' · '}<Hint note={kind} />{/if}</p>
  </div>
  {#if live || coming}<Periods {panel} />{/if}
  <Menu name={say('menu.options')} items={options}><Icon name="more" /></Menu>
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
          <button type="button" class="act" onclick={() => panel.connect(machine.id)}>{say('ssh.check')}</button>
        </div>
      </SaidCard>
    {/if}
    {#if doubt}
      <SaidCard said={doubt}>
        <button type="button" class="act" onclick={() => (doubt.act === 'join' ? panel.join(machine.id) : panel.connect(machine.id))}>{say(doubt.act === 'join' ? 'ssh.like.act' : 'ssh.check')}</button>
      </SaidCard>
    {/if}
    {#if cards.length}
      <div class="cards">
        {#each cards as card (card.part)}
          <PartCard {card} host={label(seen)} {look} {period} {now} {by} onby={(next) => (chosen = { host: machine.id, by: next })} onopen={() => panel.open({ panel: { host: machine.id, part: card.part } })} />
        {/each}
      </div>
    {:else if coming}
      {#each COMING as height (height)}<Coming card {height} age={coming} />{/each}
    {/if}
    {#if offersSsh(seen)}
      <button type="button" class="card link" onclick={() => panel.connect(machine.id)}><span>{say('ssh.offer')}</span><Icon name="right" size={12} /></button>
    {/if}
    {#if parent}
      <button type="button" class="card link" onclick={() => panel.open({ page: parent.id })}><span>{say('page.parent', { host: label(parent) })}</span><Icon name="right" size={12} /></button>
    {/if}
    {#if seen.error}<section class="card"><h2>{say('page.error')}</h2><p class="mono">{seen.error}</p></section>{/if}
    <p class="foot">{#each aboutHost(seen) as line, i (i)}{#if i}<br />{/if}{line}{/each}</p>
  </main>
{/key}

<style>
  /* The menu opens from the logo, not from the name: there is no room to spare. */
  .title { position: relative; display: flex; align-items: center; }
  .title > :global(.pop) { position: static; flex: 0 1 auto; width: max-content; }
  .title > :global(.pop:only-child) { margin-left: -6px; }
  .names :global(.pick) { display: flex; align-items: center; gap: 4px; max-width: 100%; padding: 0 6px; border-radius: 7px; }
  .names :global(.pick:is(:hover, [aria-expanded='true'])) { background: var(--card); }
  .plain { padding: 0 6px; }
  .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .mono { font: 11px/16px var(--orca-font-mono, ui-monospace, monospace); overflow-wrap: anywhere; user-select: text; -webkit-user-select: text; }
  .retry { text-align: center; font-weight: 600; }
  .link { display: flex; align-items: center; gap: 8px; }
  .link span { flex: 1; }
  button.card:hover { background: var(--press); }
  @media (max-width: 350px) { .cards { gap: 8px; } h1 { font-size: 17px; } }
  @media (max-width: 270px) { .cards { grid-template-columns: minmax(0, 1fr); } }
</style>
