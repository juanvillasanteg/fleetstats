<!-- What is said above the hosts, or in their place: that they are coming, or that some are missing. -->
<script lang="ts">
  import type { Notice } from '../model/notice.ts'
  let { notice }: { notice: Notice } = $props()
  const { text, more, alone, error } = $derived(notice)
</script>

<div class={['notice', alone && 'alone']} role="status" title={error}><b>{text}</b>{#if more}<span class="muted">{more}</span>{/if}</div>

<style>
  .notice { padding: 2px 6px; font-size: 11px; line-height: 15px; color: var(--muted); overflow-wrap: anywhere; }
  .notice b { font-weight: 400; }
  .notice.alone { margin: auto; padding: 24px; display: grid; gap: 4px; text-align: center; font-size: 13px; line-height: 18px; }
  .notice.alone b { font-weight: 600; color: var(--fg); }
</style>
