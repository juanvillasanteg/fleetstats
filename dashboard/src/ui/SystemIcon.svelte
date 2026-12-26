<!-- The logo of a host's system, before its name. Nothing, and no room for it, when that is not known. -->
<script lang="ts">
  import type { System } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import { LOGOS } from './icons.ts'
  let { system, size }: { system: System | null; size: number } = $props()
</script>

{#if system}
  {const { box, path } = $derived(LOGOS[system])}
  {const name = $derived(say(`system.${system}`))}
  <svg class="system-icon" viewBox={box} width={size} height={size} role="img" aria-label={name}><title>{name}</title><path d={path} /></svg>
{/if}

<style>
  svg { flex: none; display: block; fill: currentColor; }
</style>
