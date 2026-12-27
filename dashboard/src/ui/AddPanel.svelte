<!-- The two ways to add another computer, or to see more of a host that has only what Orca tells of it. Over SSH it
     goes on to how that host is connected to; the other says its steps under it, and nothing is done from here. -->
<script lang="ts">
  import { installCommand, readNow, stepsToAdd, toDoOn, type More } from '../model/add.ts'
  import { inOrca, label, type Machine } from '../model/fleet.ts'
  import { isReadOver } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'
  import Lead from './Lead.svelte'
  import Lines from './Lines.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel, host, more }: { panel: Panel; host: Machine | null; more: More | null } = $props()

  /** Its name in Orca, when it goes by another here. */
  const known = $derived(host && inOrca(host, panel.known))
  /** What was to be done has been, while this was open. */
  const isDone = $derived(host !== null && isReadOver(host))
  const toDo = $derived(more ? toDoOn(more.plugin) : [])
  let came = $state<HTMLElement>()
  $effect(() => {
    // The button that had the focus has gone with the rest.
    if (isDone && document.hasFocus() && document.activeElement === document.body) came!.focus({ preventScroll: true })
  })

  /** The steps with Orca are in sight. */
  let open = $state(false)
  const id = $props.id()
</script>

<header class="head">
  <div class="names">
    <h1 class="cut">{host ? say('more.title', { host: label(host) }) : say('add.title')}</h1>
    {#if host}<p class="muted">{readNow(host)}</p>{/if}
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
{#snippet overSsh(about: string)}
  <button type="button" class="card link" onclick={() => panel.connect(host?.id ?? null)}><Lead icon="terminal" title={say('add.ssh')} heading={false}><small>{about}</small></Lead><Icon name="right" size={14} /></button>
{/snippet}
{#snippet install()}
  <Copyable text={installCommand(panel.machines, host)} whole alone />
  <p class="about">{say('add.approve')}</p>
{/snippet}

<main class="scroll">
  {#if host}
    <div class="came" role="status" tabindex="-1" bind:this={came}>
      {#if isDone}<section class="card"><Lead icon="check" title={say('more.done')} /></section>{/if}
    </div>
  {/if}
  {#if host && more}
    {#if !isDone}
      {#if more.ssh}{@render overSsh(say('more.ssh.about'))}{/if}
      <section class="card steps">
        <!-- The command has its name in Orca, and not the one it goes by here. -->
        <Lead icon="plug" title={say('more.plugin')}>{#if known}<small class="cut">{known}</small>{/if}<small>{say(`more.plugin.${more.plugin}`)}</small></Lead>
        {#if more.plugin === 'absent'}{@render install()}{/if}
        {#if toDo.length}<Lines lines={toDo} />{/if}
      </section>
    {/if}
  {:else}
    {@render overSsh(say('ssh.about'))}
    <section class="card way">
      <button type="button" class="card link opens" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}><Lead icon="plug" title={say('add.orca')} heading={false}><small>{say('add.orca.about')}</small></Lead><Icon name="down" size={14} /></button>
      <div class="card steps" {id} hidden={!open}>
        <Lines lines={stepsToAdd()} />
        {@render install()}
      </div>
    </section>
  {/if}
</main>

<style>
  /* Its button takes all of it, to the edge, and what opens goes on under that. */
  .way { padding: 0; }
  .way > .steps { padding-top: 5px; }
  .steps { display: grid; gap: 9px; }
</style>
