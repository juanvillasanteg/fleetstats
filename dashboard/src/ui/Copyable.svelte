<!-- What is to be written somewhere else, a command or a few lines, with a button that copies it. -->
<script lang="ts">
  import { say } from '../text/index.ts'
  import { copyText } from './clipboard.ts'

  let { text }: { text: string } = $props()

  const COPIED_MS = 1_200
  let copied = $state<boolean | null>(null)
  async function copy(): Promise<void> {
    copied = await copyText(text)
    setTimeout(() => (copied = null), COPIED_MS)
  }
</script>

<div><code>{text}</code><button type="button" onclick={copy}>{copied === null ? say('ssh.copy') : say(copied ? 'processes.copied' : 'processes.notCopied')}</button></div>

<style>
  div { display: flex; align-items: flex-start; gap: 8px; padding: 5px 5px 5px 11px; border-radius: 9px; background: var(--track); }
  code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: pre; font: 12px/20px var(--orca-font-mono, ui-monospace, monospace); user-select: text; -webkit-user-select: text; }
  button { flex: none; padding: 1px 10px; border-radius: 7px; line-height: 20px; font-size: 11px; background: color-mix(in srgb, var(--fg) 13%, var(--card)); }
  button:hover { background: color-mix(in srgb, var(--fg) 22%, var(--card)); }
</style>
