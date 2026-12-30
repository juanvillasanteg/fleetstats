<!-- The page of a host that was open the last time and is not there yet: its shape, and the way back. -->
<script lang="ts">
  import { COMING } from '../model/coming.ts'
  import { say } from '../text/index.ts'
  import Back from './Back.svelte'
  import Coming from './Coming.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Periods from './Periods.svelte'

  let { panel }: { panel: Panel } = $props()
  const { age } = $derived(panel.wait)
</script>

<header class="head">
  <Back {panel} name={say('nav.back')} />
  <div class="names"><Coming width={45} height={39} words={panel.awaited} {age} /></div>
  <Periods {panel} />
  <span class="menu-room"></span>
</header>
<main class="scroll">
  {#each COMING as height (height)}<Coming card {height} {age} />{/each}
</main>

<style>
  .names { padding: 0 6px; }
  /* For the button of its options, which comes with it. */
  .menu-room { flex: none; width: 30px; }
</style>
