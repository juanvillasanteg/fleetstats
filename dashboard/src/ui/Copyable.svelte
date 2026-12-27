<!-- What is to be written somewhere else, a command or a few lines, with a button that copies it. -->
<script lang="ts">
  import { say } from '../text/index.ts'
  import { copyText } from './clipboard.ts'
  import Icon from './Icon.svelte'

  /** `whole`: in as many lines as it takes, for what the person has to see to the end. Else what does not fit in one is
   *  there on pointing at it. */
  let { text, whole = false }: { text: string; whole?: boolean } = $props()

  const COPIED_MS = 1_200
  let copied = $state<boolean | null>(null)
  const said = $derived(copied === null ? '' : say(copied ? 'processes.copied' : 'processes.notCopied'))
  async function copy(): Promise<void> {
    copied = await copyText(text)
    setTimeout(() => (copied = null), COPIED_MS)
  }
</script>

<!-- A line breaks before an option or something between quotes, and not in them. The icon says what came of it, and so
     does the name of the button. For a screen reader that is said too, and only that: what is around it may be announced
     by itself, and would be read all again. -->
<div class={[whole && 'whole']}>
  <code title={whole ? undefined : text}>{#if whole}{#each text.split(/ (?=[-"])/) as piece, i (i)}{i ? ' ' : ''}<span>{piece}</span>{/each}{:else}{text}{/if}</code>
  <button type="button" title={said || say('ssh.copy')} aria-label={said || say('ssh.copy')} onclick={copy}><Icon name={copied === null ? 'copy' : copied ? 'check' : 'warning'} size={14} /></button>
  <span class="spoken" role="status">{said}</span>
</div>

<style>
  div { display: flex; align-items: flex-start; gap: 8px; padding: 5px 5px 5px 11px; border-radius: 9px; background: var(--track); }
  code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; font: 12px/20px var(--orca-font-mono, ui-monospace, monospace); user-select: text; -webkit-user-select: text; }
  /* The button goes under it where the longest word would not fit beside. */
  .whole { flex-wrap: wrap; justify-content: flex-end; }
  .whole code { flex-basis: 26ch; white-space: pre-wrap; overflow-wrap: anywhere; }
  .whole code span { display: inline-block; max-width: 100%; }
  button { flex: none; width: 26px; height: 22px; border-radius: 7px; display: grid; place-items: center; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); }
  button:hover { color: var(--fg); background: color-mix(in srgb, var(--fg) 16%, var(--card)); }
  @media (max-width: 350px) { code { font-size: 11px; } }
</style>
