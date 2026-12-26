<!-- How much time every graph covers: a button that says it, and the others there are to choose from. -->
<script lang="ts">
  import { MINUTES } from '../data/prefs.ts'
  import { span } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel }: { panel: Panel } = $props()
  const now = $derived(span(panel.prefs.minutes))
  const items = $derived(MINUTES.map((minutes) => ({ text: span(minutes), on: minutes === panel.prefs.minutes, act: () => panel.choose({ minutes }) })))
</script>

<div class="periods"><Menu name={say('period.name', { time: now })} {items} look="round period">{now}<Icon name="down" size={12} /></Menu></div>

<style>
  .periods { flex: none; }
  .periods :global(.period) { display: flex; align-items: center; gap: 4px; width: auto; padding: 0 9px 0 11px; border-radius: 15px; font-weight: 600; white-space: nowrap; }
  .periods :global(.menu) { width: 124px; }
  @media (max-width: 350px) { .periods :global(.period) { padding: 0 6px 0 9px; font-size: 12px; } }
</style>
