<!-- How to add another computer with Orca, or how to see more of a host with the plugin when it has only what Orca tells
     of it. It says the steps, or what is missing there, and nothing is done from here. -->
<script lang="ts">
  import { installCommand, readNow, stepsToAdd, toDoOn, type More } from '../model/add.ts'
  import { inOrca, label, type Machine } from '../model/fleet.ts'
  import { isReadOver } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Fit from './Fit.svelte'
  import Icon from './Icon.svelte'
  import Lead from './Lead.svelte'
  import Lines from './Lines.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel, host, more }: { panel: Panel; host: Machine | null; more: More | null } = $props()

  const id = $props.id()
  /** Its name in Orca, when it goes by another here. */
  const known = $derived(host && inOrca(host, panel.known))
  /** What was to be done has been, while this was open. */
  const isDone = $derived(host !== null && isReadOver(host))
  const steps = $derived(more ? toDoOn(more.plugin) : stepsToAdd())
  let came = $state<HTMLElement>()
  $effect(() => {
    // The button that had the focus has gone with the rest.
    if (isDone && document.hasFocus() && document.activeElement === document.body) came!.focus({ preventScroll: true })
  })
</script>

<header class="head">
  <div class="names">
    <h1 class="cut">{host ? say('more.title', { host: label(host) }) : say('add.orca')}</h1>
    <Fit><p class="muted">{host ? readNow(host) : say('add.orca.about')}</p></Fit>
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  <Fit class="stack">
    {#if host}
      <div class="came" role="status" tabindex="-1" bind:this={came}>
        {#if isDone}<section class="card"><Lead icon="check" title={say('more.done')} /></section>{/if}
      </div>
    {/if}
    {#if !isDone}
      <section class="card">
        {#if more}
          <!-- The command has its name in Orca, and not the one it goes by here. -->
          <Lead icon="plug" title={say('more.plugin')}>{#if known}<small class="cut">{known}</small>{/if}<small>{say(`more.plugin.${more.plugin}`)}</small></Lead>
        {/if}
        {#if steps.length}<Lines lines={steps} />{/if}
        {#if !more || more.plugin === 'absent'}
          <Copyable text={installCommand(panel.machines, host)} whole />
          <p class="about">{say('add.approve')}</p>
        {/if}
      </section>
      {#if !host}
        <p class="about server"><span {id}>{say('add.server')}</span> <button type="button" aria-describedby={id} onclick={() => panel.connect(null)}>{say('add.server.do')}</button></p>
      {/if}
    {/if}
  </Fit>
</main>

<style>
  .card { display: grid; gap: 9px; }
  .server { padding: 0 14px; }
  @media (max-width: 350px) { .server { padding: 0 11px; } }
  .server button { white-space: nowrap; color: var(--fg); text-decoration: underline; text-underline-offset: 2px; }
</style>
