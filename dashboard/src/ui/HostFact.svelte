<!-- A figure under the graphs: its name and its value, with a ring where it is something that fills. -->
<script lang="ts">
  import { heatOf, type Look } from '../charts/plan.ts'
  import type { Fact, Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'
  import Ring from './Ring.svelte'

  type Props = { fact: Fact; host: string; look: Look; onopen: (part: Part) => void }
  let { fact, host, look, onopen }: Props = $props()
  const open = (event: MouseEvent): void => {
    event.stopPropagation()
    onopen(fact.part)
  }
</script>

<button type="button" class={['tap fact tone', `tone-${fact.part}`]} data-part={fact.id} onclick={open} title={fact.red ? `${fact.name}: ${fact.value}` : undefined} aria-label={say('part.open.value', { part: fact.name, host, value: fact.value })}>
  {#if fact.full !== null}
    <Ring full={fact.full} size={24} heat={heatOf(fact.full, look)} red={fact.red === true} />
  {/if}
  <span class="cut"><span class="name">{fact.name}<Icon name="right" size={11} /></span><b class={['cut', fact.red && 'red']}>{fact.value}</b></span>
</button>

<style>
  .fact { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 11px; line-height: 15px; }
  .name { color: var(--muted); }
  b { display: block; font-weight: 500; }
  @media (max-width: 350px) { .fact > :global(.ring) { display: none; } }
</style>
