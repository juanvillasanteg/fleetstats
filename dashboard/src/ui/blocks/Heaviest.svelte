<!-- Who uses the most: a few names, with the processor and the memory of each at once. -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { heaviest, type Processes, type Weight } from '../../model/processes.ts'
  import { impact, memorySize, percentFine } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Coming from '../Coming.svelte'
  import Tube from './Tube.svelte'

  type Props = { by: Weight; count: number; processes: Processes; look: Look }
  let { by, count, processes, look }: Props = $props()
  const ROW_PX = 26
  const groups = $derived(heaviest(processes, by, count))
  const most = $derived(groups[0]?.[by] || 1)
</script>

{#if processes.loading}
  <Coming height={count * ROW_PX} words={processes.why ?? ''} />
{:else if processes.why}
  <p class="why">{processes.why}</p>
{:else}
  <ol class="by-{by}">
    {#each groups as group (group.name)}
      <li>
        <span class="cut">{group.name}{#if group.count > 1}<em>{say('processes.count', { count: group.count })}</em>{/if}</span>
        <Tube full={(group[by] / most) * 100} heat={by === 'cpu' ? heatOf(group.cpu, look) : ''} />
        <b class="cpu">{percentFine(group.cpu)}</b>
        <b class="other">{by === 'energy' ? impact(group.energy) : memorySize(group.memory)}</b>
      </li>
    {/each}
  </ol>
{/if}

<style>
  .why { padding: 6px 0 2px; color: var(--muted); line-height: 18px; text-wrap: pretty; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 26% 42px 58px; align-items: center; gap: 10px; height: 26px; }
  li + li { border-top: 1px solid var(--hair); }
  em { margin-left: 4px; font-style: normal; color: var(--muted); }
  b { font-weight: 400; text-align: right; white-space: nowrap; color: var(--muted); }
  .by-cpu .cpu, :is(.by-memory, .by-energy) .other { font-weight: 600; color: var(--fg); }
  @media (max-width: 350px) { li { grid-template-columns: minmax(0, 1fr) 16% 40px 54px; gap: 7px; } }
  @container (max-width: 210px) { li { grid-template-columns: minmax(0, 1fr) auto; } li :global(.tube), .by-cpu .other, :is(.by-memory, .by-energy) .cpu { display: none; } }
</style>
