<!-- What the grey over the bars is, where that is shown, or the room for it. A screen reader hears of each bar what it
     always does, and nothing of this: nor should it of a list or a paragraph with nothing else in it. -->
<script lang="ts">
  import type { Peaks } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  let { peaks }: { peaks: Peaks } = $props()
</script>

<span aria-hidden="true">{#if peaks === 'named'}<i class="swatch peak"></i>{say('block.peak')}{:else}&nbsp;{/if}</span>

<style>
  span { display: block; font-size: 11px; line-height: 14px; white-space: nowrap; color: var(--muted); }
  i { display: inline-block; margin-right: 6px; }
</style>
