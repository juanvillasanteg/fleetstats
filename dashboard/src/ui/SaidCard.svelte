<!-- What happened with a connection over SSH: what it means, what to do, and what to write in a
     terminal when that helps. What can be done here goes under it. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Said } from '../model/ssh.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'

  let { said, children }: { said: Said; children?: Snippet } = $props()
</script>

<section class="card said">
  <h2 class={[said.tone]}>{#if said.tone !== 'plain'}<Icon name={said.tone === 'red' ? 'warning' : 'check'} size={16} />{/if}{said.title}</h2>
  {#each said.text as text (text)}<p>{text}</p>{/each}
  {#if said.command}<Copyable text={said.command} />{/if}
  {#if said.next}<p class="about">{said.next}</p>{/if}
  {@render children?.()}
</section>

<style>
  .said { display: grid; gap: 7px; }
  .said h2 { margin: 0; text-wrap: pretty; }
  .said > :global(:is(.act, .acts)) { margin-top: 2px; }
  .good :global(.icon) { color: var(--green); }
  p:not(.about) { line-height: 18px; color: color-mix(in srgb, var(--muted) 45%, var(--fg)); text-wrap: pretty; overflow-wrap: anywhere; }
</style>
