<!-- What happened with a connection over SSH: what it means, what to do, and what to write in a
     terminal when that helps. What can be done here goes under it. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Said } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import { copyText } from './clipboard.ts'
  import Icon from './Icon.svelte'

  let { said, children }: { said: Said; children?: Snippet } = $props()

  const COPIED_MS = 1_200
  let copied = $state<boolean | null>(null)
  async function copy(): Promise<void> {
    copied = await copyText(said.command!)
    setTimeout(() => (copied = null), COPIED_MS)
  }
</script>

<section class="card said">
  <h2 class={[said.tone]}>{#if said.tone !== 'plain'}<Icon name={said.tone === 'red' ? 'warning' : 'check'} size={16} />{/if}{said.title}</h2>
  {#each said.text as text (text)}<p>{text}</p>{/each}
  {#if said.command}
    <div class="command"><code class="cut">{said.command}</code><button type="button" onclick={copy}>{copied === null ? say('ssh.copy') : say(copied ? 'processes.copied' : 'processes.notCopied')}</button></div>
  {/if}
  {#if said.next}<p class="about">{said.next}</p>{/if}
  {@render children?.()}
</section>

<style>
  .said { display: grid; gap: 7px; }
  .said h2 { margin: 0; text-wrap: pretty; }
  .good :global(.icon) { color: var(--green); }
  p:not(.about) { line-height: 18px; color: color-mix(in srgb, var(--muted) 45%, var(--fg)); text-wrap: pretty; overflow-wrap: anywhere; }
  .command { display: flex; align-items: center; gap: 8px; padding: 5px 5px 5px 11px; border-radius: 9px; background: var(--track); }
  code { flex: 1; font: 12px/20px var(--orca-font-mono, ui-monospace, monospace); user-select: text; -webkit-user-select: text; }
  .command button { flex: none; padding: 1px 10px; border-radius: 7px; line-height: 20px; font-size: 11px; background: color-mix(in srgb, var(--fg) 13%, var(--card)); }
  .command button:hover { background: color-mix(in srgb, var(--fg) 22%, var(--card)); }
</style>
