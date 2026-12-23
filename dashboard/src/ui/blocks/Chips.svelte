<!-- A thermometer lying down for each chip, from 30 to 105 °C. Grey: how hot each may get is not known. -->
<script lang="ts">
  import type { Chip } from '../../model/view.ts'
  import Tube from './Tube.svelte'
  let { chips, large }: { chips: readonly Chip[]; large: boolean } = $props()

  const COLDEST = 30
  const HOTTEST = 105
</script>

<ul class={[large && 'large']}>
  {#each chips as { name, celsius, value } (name)}
    <li><span>{name}</span><i></i><Tube full={((celsius - COLDEST) / (HOTTEST - COLDEST)) * 100} tall={large} /><b>{value}</b></li>
  {/each}
</ul>

<style>
  ul { list-style: none; display: grid; align-content: center; gap: 8px; min-height: 44px; }
  li { display: grid; grid-template-columns: 27px 12px minmax(0, 1fr) auto; align-items: center; line-height: 17px; }
  li span:first-child { font-size: 11px; color: var(--muted); }
  i { width: 12px; height: 12px; border-radius: 50%; background: var(--b1); }
  li :global(.tube) { margin-left: -3px; border-radius: 0 3px 3px 0; }
  b { margin-left: 9px; font-weight: 500; }
  .large { gap: 16px; padding: 12px 0 4px; }
  .large li { grid-template-columns: 34px 18px minmax(0, 1fr) auto; }
  .large li span:first-child { font-size: 13px; }
  .large i { width: 18px; height: 18px; }
  .large li :global(.tube) { height: 9px; border-radius: 0 5px 5px 0; }
  .large b { font-size: 17px; }
</style>
