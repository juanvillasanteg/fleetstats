<!-- A figure under the graphs: its name and its value, with a ring where it is something that fills. -->
<script lang="ts">
  import { heatOf, type Look } from '../charts/plan.ts'
  import type { Fact, Part } from '../model/host.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'

  type Props = { fact: Fact; host: string; look: Look; onopen: (part: Part) => void }
  let { fact, host, look, onopen }: Props = $props()
  const open = (event: MouseEvent): void => {
    event.stopPropagation()
    onopen(fact.part)
  }
</script>

<button type="button" class={['tap fact tone', `tone-${fact.part}`, fact.red && 'over']} data-part={fact.id} onclick={open} title={fact.red ? `${fact.name}: ${fact.value}` : undefined} aria-label={say('part.open.value', { part: fact.name, host, value: fact.value })}>
  {#if fact.full !== null}
    <svg class={heatOf(fact.full, look)} viewBox="0 0 22 22" aria-hidden="true">
      <circle cx="11" cy="11" r="8.5" /><circle class="full" cx="11" cy="11" r="8.5" pathLength="100" stroke-dasharray="{fact.full.toFixed(1)} 100" />
    </svg>
  {/if}
  <span class="cut"><span class="name">{fact.name}<Icon name="right" size={11} /></span><b class={['cut', fact.red && 'red']}>{fact.value}</b></span>
</button>

<style>
  .fact { display: flex; align-items: center; gap: 7px; min-width: 0; font-size: 11px; line-height: 15px; }
  .name { color: var(--muted); }
  b { display: block; font-weight: 500; }
  svg { width: 24px; height: 24px; flex: none; fill: none; stroke: var(--track); stroke-width: 3.5; transform: rotate(-90deg); }
  .full { stroke: var(--b1); }
  .over .full { stroke: var(--red); }
  @media (max-width: 350px) { svg { display: none; } }
</style>
