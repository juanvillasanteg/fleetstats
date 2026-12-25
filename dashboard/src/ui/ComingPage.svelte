<!-- The page of a host that was open the last time and is not there yet: its shape, and the way back. -->
<script lang="ts">
  import { COMING } from '../model/coming.ts'
  import { sentences } from '../model/view.ts'
  import { say } from '../text/index.ts'
  import Coming from './Coming.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Periods from './Periods.svelte'

  let { panel }: { panel: Panel } = $props()
  const { age } = $derived(panel.wait)
</script>

<header class="head">
  <button type="button" class="round" data-first aria-label={say('nav.back')} onclick={() => panel.back()}><Icon name="left" size={17} /></button>
  <div class="names"><Coming width={45} height={39} words={sentences(panel.notice?.text, panel.notice?.more)} {age} /></div>
</header>
<div class="bar"><Periods {panel} /></div>
<main class="scroll">
  <div class="hero"><Coming width={70} height={22} {age} /></div>
  {#each COMING as height (height)}<Coming card {height} {age} />{/each}
</main>

<style>
  .names { padding: 0 6px; }
</style>
