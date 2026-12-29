<!-- How much time every graph covers: a button that says it, and the others there are to choose from. -->
<script lang="ts">
  import { MINUTES } from '../data/prefs.ts'
  import { pace, span, spanShort } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import type { Panel } from './panel.svelte.ts'

  let { panel, leaf = false }: { panel: Panel; /** A leaf goes with the time while it saves energy. */ leaf?: boolean } = $props()
  const { minutes } = $derived(panel.prefs)
  const saving = $derived(leaf && panel.saving ? say('period.saving', { time: pace(panel.pace) }) : undefined)
  const name = $derived(say('period.name', { time: span(minutes) }))
  const items = $derived(MINUTES.map((one) => ({ text: span(one), on: one === minutes, act: () => panel.choose({ minutes: one }) })))
</script>

<div class="periods"><Menu name={saving ? `${name}. ${saving}` : name} title={saving} {items} look="round period">{#if saving}<Icon name="leaf" size={13} />{/if}{spanShort(minutes)}</Menu></div>

<style>
  .periods { flex: none; }
  .periods :global(.period) { width: auto; min-width: 30px; grid-auto-flow: column; justify-content: center; gap: 5px; padding: 0 9px; border-radius: 15px; font-weight: 600; white-space: nowrap; }
  .periods :global(.menu) { width: 124px; }
  @media (max-width: 350px) { .periods :global(.period) { padding: 0 7px; font-size: 12px; } }
</style>
