<!-- The two ways to add another computer, or to see more of a host that has only what Orca tells of it. It says
     how: nothing is connected to from here. -->
<script lang="ts">
  import { installCommand, readNow, type More } from '../model/add.ts'
  import { inOrca, label, type Machine } from '../model/fleet.ts'
  import { isReadOver } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel, host, more }: { panel: Panel; host: Machine | null; more: More | null } = $props()

  /** Its name in Orca, when it goes by another here. */
  const known = $derived(host && inOrca(host, panel.known))
  /** What was to be done has been, while this was open. */
  const isDone = $derived(host !== null && isReadOver(host))
  let came = $state<HTMLElement>()
  $effect(() => {
    // The button that had the focus has gone with the rest.
    if (isDone && document.hasFocus() && document.activeElement === document.body) came!.focus({ preventScroll: true })
  })
</script>

<header class="head">
  <div class="names">
    <h1 class="cut">{host ? say('more.title', { host: label(host) }) : say('add.title')}</h1>
    <p class="muted">{host ? readNow(host) : say('add.about')}</p>
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
{#snippet install()}
  <Copyable text={installCommand(panel.machines, host)} whole alone />
  <p class="about">{say('add.approve')}</p>
{/snippet}

<main class="scroll">
  {#if host}
    <div class="came" role="status" tabindex="-1" bind:this={came}>
      {#if isDone}<section class="card"><h2><Icon name="check" size={16} />{say('more.done')}</h2></section>{/if}
    </div>
  {/if}
  {#if host && more}
    {#if !isDone}
      <section class="card">
        <!-- The command has that name, and not the one it goes by here. -->
        <h2>{say('more.plugin')}{#if known}<small class="cut">{known}</small>{/if}</h2>
        <p class="prose">{say(`more.plugin.${more.plugin}`)}</p>
        {#if more.plugin === 'absent'}{@render install()}{/if}
      </section>
      {#if more.ssh}
        <section class="card">
          <h2>{say('add.ssh')}</h2>
          <p class="prose">{say('more.ssh.about')}</p>
          <button type="button" class="act" onclick={() => panel.connect(host.id)}>{say('more.ssh.act')}</button>
        </section>
      {/if}
    {/if}
  {:else}
    <section class="card">
      <h2>{say('add.orca')}<small>{say('add.orca.systems')}</small></h2>
      <ol class="prose">
        <li>{say('add.pair')}</li>
        <li>{say('add.install')}</li>
      </ol>
      {@render install()}
      <p class="about">{say('add.without')}</p>
    </section>
    <section class="card">
      <h2>{say('add.ssh')}<small>{say('add.ssh.systems')}</small></h2>
      <p class="prose">{say('add.ssh.about')}</p>
      <button type="button" class="act" onclick={() => panel.connect(null)}>{say('add.ssh.act')}</button>
    </section>
  {/if}
</main>

<style>
  ol { margin: 0; padding: 0 0 0 19px; }
  li + li { margin-top: 5px; }
  li::marker { color: var(--muted); }
  .prose + :global(.whole) { margin-top: 8px; }
  .card .about { margin-top: 7px; }
  .card > .act { width: 100%; margin-top: 9px; }
</style>
