<!-- One block of a card or a panel, whatever its kind (model/view.ts). -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { readOff, type Block, type Out, type Whose } from '../../model/view.ts'
  import Beside from './Beside.svelte'
  import ChartArea from './ChartArea.svelte'
  import CoresNow from './CoresNow.svelte'
  import Heaviest from './Heaviest.svelte'
  import Others from './Others.svelte'
  import PairGraph from './PairGraph.svelte'
  import Readings from './Readings.svelte'
  import Rows from './Rows.svelte'
  import Shares from './Shares.svelte'
  import Slots from './Slots.svelte'
  import Stats from './Stats.svelte'
  import Tube from './Tube.svelte'

  type Props = { block: Block; whose: Whose; look: Look; period: number; now: number; /** What is being read off it, for whoever shows its figure. */ onout?: (out: Out | null) => void }
  let { block, whose, look, period, now, onout = () => {} }: Props = $props()
</script>

{#if block.kind === 'graph'}
  {const { chart } = $derived(block)}
  <ChartArea drawn={chart} axes={block.axes} height={block.height} highest={block.highest} {whose} {look} {period} {now} onread={(reads) => onout(reads && readOff(chart, reads[0]!))} />
{:else if block.kind === 'pair'}
  <PairGraph {...block} {whose} {look} {period} {now} {onout} />
{:else if block.kind === 'beside'}
  <Beside charts={block.charts} {whose} {look} {period} {now} />
{:else if block.kind === 'coresNow'}
  <CoresNow loads={block.loads} groups={block.groups} {look} {onout} />
{:else if block.kind === 'others'}
  <Others first={block.first} rows={block.rows} />
{:else if block.kind === 'shares'}
  <Shares shares={block.shares} total={block.total} limit={block.limit} full={block.full} {look} {onout} />
{:else if block.kind === 'heaviest'}
  <Heaviest by={block.by} processes={block.processes} {look} />
{:else if block.kind === 'rows'}
  <Rows charts={block.charts} {whose} {look} {period} {now} />
{:else if block.kind === 'tubes'}
  <ul>
    {#each block.tubes as { name, full, value, red }, i (i)}<li><span class="cut">{name}</span><b class={[red && 'red']}>{value}</b><Tube {full} heat={heatOf(full, look)} tall {red} /></li>{/each}
  </ul>
{:else if block.kind === 'fill'}
  <div>
    <Tube full={block.full} heat={block.even ? '' : heatOf(block.full, look)} tall red={block.red} />
    <div class="ends"><span>{block.left}</span><span>{block.right}</span></div>
    {#if block.also}<div class="ends"><span class="cut">{block.also.name}</span><span class={[block.also.red && 'red']}>{block.also.value}</span></div>{/if}
  </div>
{:else if block.kind === 'table'}
  <Readings readings={block.rows} two={block.title !== undefined && !block.long} long={block.long} />
{:else if block.kind === 'stats'}
  <Stats stats={block.stats} />
{:else if block.kind === 'slots'}
  <Slots slots={block.slots} dense={block.dense} rows={block.rows} />
{:else if block.kind === 'note'}
  <p class="foot">{block.text}</p>
{/if}

<style>
  ul { list-style: none; display: grid; gap: 11px; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 10px; line-height: 17px; }
  li b { font-weight: 400; white-space: nowrap; }
  li b:not(.red) { color: var(--muted); }
  li > :global(.tube) { grid-column: 1 / -1; height: 10px; }
</style>
