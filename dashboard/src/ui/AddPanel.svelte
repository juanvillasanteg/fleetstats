<!-- The two ways to add another computer, or to see more of a host that has only what Orca tells of it. It says
     how: nothing is connected to from here. -->
<script lang="ts">
  import { installCommand, type Ways } from '../model/add.ts'
  import { label, type Machine } from '../model/fleet.ts'
  import { readingOf } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel, host, ways }: { panel: Panel; host: Machine | null; ways: Ways } = $props()
</script>

{#snippet command()}
  <Copyable text={installCommand(panel.machines, host)} whole />
  <p class="about">{say('add.approve')}</p>
{/snippet}

<header class="head">
  <div class="names">
    <h1 class="cut">{host ? say('more.title', { host: label(host) }) : say('add.title')}</h1>
    <p class="muted cut">{host ? readingOf(host) : say('add.about')}</p>
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  {#if host}
    <section class="card">
      {#if ways.install}
        <h2>{say('more.install')}</h2>
        <p class="prose">{say('more.install.how')}</p>
        {@render command()}
      {:else}
        <p class="prose">{say('processes.why.publishingOff')}</p>
      {/if}
    </section>
    {#if ways.ssh}
      <button type="button" class="card link" onclick={() => panel.connect(host.id)}><span>{say('more.ssh')}</span><Icon name="right" size={12} /></button>
    {/if}
  {:else}
    <section class="card">
      <h2>{say('add.orca')}<small>{say('add.orca.systems')}</small></h2>
      <ol class="prose">
        <li>{say('add.pair')}</li>
        <li>{say('add.install')}</li>
      </ol>
      {@render command()}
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
