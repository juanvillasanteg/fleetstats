<!-- One block of a card or a panel, whatever its kind (model/view.ts). -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import type { Block, Out } from '../../model/view.ts'
  import type { Panel } from '../panel.svelte.ts'
  import ChartArea from './ChartArea.svelte'
  import Charge from './Charge.svelte'
  import Chips from './Chips.svelte'
  import CoresMap from './CoresMap.svelte'
  import CoresNow from './CoresNow.svelte'
  import Flow from './Flow.svelte'
  import Heaviest from './Heaviest.svelte'
  import ProcessTable from './ProcessTable.svelte'
  import Readings from './Readings.svelte'
  import Shares from './Shares.svelte'
  import Tube from './Tube.svelte'

  type Props = { block: Block; panel: Panel; host: string; look: Look; /** What is being read off it, for whoever shows its figure. */ onout?: (out: Out | null) => void }
  let { block, panel, host, look, onout = () => {} }: Props = $props()
  const { period, now } = $derived(panel.fleet)

  /** In the heat palette the healthy level is cold and busy is warm; the ones over the limit are red. */
  function levelHeat(i: number, red: boolean): string {
    if (!look.heat || red) return ''
    return i ? 'h4' : 'h0'
  }
</script>

{#if block.kind === 'graph'}
  <ChartArea chart={block.chart} axes={block.axes} height={block.height} {host} {look} {period} {now} {onout} />
{:else if block.kind === 'flow'}
  <Flow down={block.down} up={block.up} {host} {look} {period} {now} {onout} />
{:else if block.kind === 'coresNow'}
  <CoresNow loads={block.loads} groups={block.groups} {look} {onout} />
{:else if block.kind === 'cores'}
  <CoresMap {...block} {look} {period} {now} />
{:else if block.kind === 'shares'}
  <Shares shares={block.shares} total={block.total} limit={block.limit} full={block.full} {look} {onout} />
{:else if block.kind === 'heaviest'}
  <Heaviest by={block.by} groups={block.groups} processes={block.processes} {look} />
{:else if block.kind === 'processes'}
  <ProcessTable {panel} />
{:else if block.kind === 'levels'}
  <ul class="levels">
    {#each block.rows as { word, range, share, time, red }, i (word)}
      <li><span>{word}</span><small>{range}</small><Tube full={share} {red} heat={levelHeat(i, red)} /><b>{time}</b></li>
    {/each}
  </ul>
{:else if block.kind === 'cells'}
  <div class={['cells', heatOf(block.full, look)]} aria-hidden="true">
    {#each { length: block.count } as _, i (i)}<i><b style:width="{Math.max(0, Math.min(1, block.used - i)) * 100}%"></b></i>{/each}
  </div>
{:else if block.kind === 'chips'}
  <Chips chips={block.chips} large={block.large} />
{:else if block.kind === 'tubes'}
  <ul class="tubes">
    {#each block.tubes as { name, full, value, red }, i (i)}<li><span class="cut">{name}</span><Tube {full} {red} /><b>{value}</b></li>{/each}
  </ul>
{:else if block.kind === 'fill'}
  <Tube full={block.full} red={block.red} heat={heatOf(block.flip ? 100 - block.full : block.full, look)} tall />
  <div class="ends"><span>{block.left}</span><span>{block.right}</span></div>
{:else if block.kind === 'charge'}
  <Charge past={block.past} next={block.next} from={block.from} now={block.now} to={block.to} ends={block.ends} />
{:else if block.kind === 'table'}
  <Readings readings={block.rows} />
{:else if block.kind === 'note'}
  <p class="aside">{block.text}</p>
{/if}

<style>
  ul { list-style: none; }
  .levels li { display: grid; grid-template-columns: 56px 74px minmax(0, 1fr) 46px; align-items: center; gap: 8px; height: 27px; }
  .levels li + li { border-top: 1px solid var(--hair); }
  .levels small { white-space: nowrap; }
  li b { font-weight: 500; text-align: right; white-space: nowrap; }
  .tubes { display: grid; grid-template-columns: fit-content(40%) minmax(0, 1fr) auto; gap: 8px; align-content: center; min-height: 44px; }
  .tubes li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; align-items: center; line-height: 17px; }
  .tubes span:first-child { font-size: 11px; color: var(--muted); }
  .cells { display: grid; grid-template-columns: repeat(8, 1fr); gap: 3px; }
  .cells i { height: 12px; border-radius: 3px; background: var(--track); overflow: hidden; }
  .cells b { display: block; height: 100%; background: var(--b1); }
  .aside { padding: 2px 20px 4px; font-size: 11px; line-height: 16px; text-align: center; color: var(--muted); text-wrap: pretty; }
  @media (max-width: 350px) { .levels li { grid-template-columns: 52px 72px minmax(0, 1fr) 42px; gap: 6px; } }
</style>
