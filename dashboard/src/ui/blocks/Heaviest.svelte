<!-- Who uses the most: a few names, with the processor and the memory of each at once. -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { heaviest, NAMED, weightOf, type Processes, type Weight } from '../../model/processes.ts'
  import { say } from '../../text/index.ts'
  import Coming from '../Coming.svelte'
  import Hint from '../Hint.svelte'
  import ProgramIcon from '../ProgramIcon.svelte'
  import Tube from './Tube.svelte'

  type Props = { by: Weight; processes: Processes; look: Look }
  let { by, processes, look }: Props = $props()
  const ROW_PX = 26
  const groups = $derived(heaviest(processes, by, NAMED))
  const most = $derived(groups[0]?.[by] || 1)
</script>

{#if processes.coming}
  <Coming height={NAMED * ROW_PX} words={processes.none?.text ?? ''} age={processes.coming} />
{:else if processes.none}
  <p class="none"><Hint note={processes.none} /></p>
{:else}
  <ol class="by-{by}">
    {#each groups as group (group.name)}
      <li>
        <span class="who"><ProgramIcon name={group.name} /><span class="cut">{group.name}{#if group.count > 1}<em>{say('processes.count', { count: group.count })}</em>{/if}</span></span>
        <Tube full={((group[by] ?? 0) / most) * 100} heat={by === 'cpu' ? heatOf(group.cpu ?? 0, look) : ''} />
        <b class="cpu">{weightOf(group, 'cpu')}</b>
        <b class="other">{weightOf(group, by === 'energy' ? by : 'memory')}</b>
      </li>
    {/each}
  </ol>
{/if}

<style>
  .none { padding: 6px 0 2px; color: var(--muted); line-height: 18px; text-wrap: pretty; }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) 22% 42px 58px; align-items: center; gap: 10px; height: 26px; }
  li + li { border-top: 1px solid var(--hair); }
  .who { display: flex; align-items: center; gap: 8px; min-width: 0; }
  em { margin-left: 4px; font-style: normal; color: var(--muted); }
  b { font-weight: 400; text-align: right; white-space: nowrap; color: var(--muted); }
  .by-cpu .cpu, :is(.by-memory, .by-energy) .other { font-weight: 600; color: var(--fg); }
  @media (max-width: 350px) { li { grid-template-columns: minmax(0, 1fr) 12% 40px 54px; gap: 7px; } .who { gap: 6px; } }
  /* With so little room the names say more than the bars. */
  @media (max-width: 280px) { li { grid-template-columns: minmax(0, 1fr) 40px 54px; } li :global(.tube) { display: none; } }
  @container (max-width: 210px) { li { grid-template-columns: minmax(0, 1fr) auto; } li :global(.tube), .by-cpu .other, :is(.by-memory, .by-energy) .cpu { display: none; } }
</style>
