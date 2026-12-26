<!-- One block of a card or a panel, whatever its kind (model/view.ts). -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { readOff, type Block, type Out } from '../../model/view.ts'
  import Beside from './Beside.svelte'
  import ChartArea from './ChartArea.svelte'
  import Charge from './Charge.svelte'
  import Chips from './Chips.svelte'
  import CoresNow from './CoresNow.svelte'
  import Heaviest from './Heaviest.svelte'
  import PairGraph from './PairGraph.svelte'
  import Readings from './Readings.svelte'
  import Shares from './Shares.svelte'
  import Tube from './Tube.svelte'

  type Props = { block: Block; host: string; look: Look; period: number; now: number; /** What is being read off it, for whoever shows its figure. */ onout?: (out: Out | null) => void }
  let { block, host, look, period, now, onout = () => {} }: Props = $props()
</script>

{#if block.kind === 'graph'}
  {const { chart } = $derived(block)}
  <ChartArea drawn={chart} axes={block.axes} height={block.height} {host} {look} {period} {now} onread={(reads) => onout(reads && readOff(chart, reads[0]!))} />
{:else if block.kind === 'pair'}
  <PairGraph {...block} {host} {look} {period} {now} {onout} />
{:else if block.kind === 'beside'}
  <Beside charts={block.charts} {host} {look} {period} {now} />
{:else if block.kind === 'coresNow'}
  <CoresNow loads={block.loads} groups={block.groups} {look} {onout} />
{:else if block.kind === 'shares'}
  <Shares shares={block.shares} total={block.total} limit={block.limit} full={block.full} {look} {onout} />
{:else if block.kind === 'heaviest'}
  <Heaviest by={block.by} processes={block.processes} {look} />
{:else if block.kind === 'chips'}
  <Chips chips={block.chips} large={block.large} />
{:else if block.kind === 'tubes'}
  <ul>
    {#each block.tubes as { name, full, value }, i (i)}<li><span class="cut">{name}</span><b>{value}</b><Tube {full} heat={heatOf(full, look)} tall /></li>{/each}
  </ul>
{:else if block.kind === 'fill'}
  <div>
    <Tube full={block.full} red={block.red} heat={heatOf(block.flip ? 100 - block.full : block.full, look)} tall />
    <div class="ends"><span>{block.left}</span><span>{block.right}</span></div>
  </div>
{:else if block.kind === 'charge'}
  <Charge past={block.past} next={block.next} from={block.from} now={block.now} to={block.to} ends={block.ends} />
{:else if block.kind === 'table'}
  <Readings readings={block.rows} two={block.title !== undefined} />
{:else if block.kind === 'note'}
  <p class="foot">{block.text}</p>
{/if}

<style>
  ul { list-style: none; display: grid; gap: 11px; }
  li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 5px 10px; line-height: 17px; }
  li b { font-weight: 400; color: var(--muted); white-space: nowrap; }
  li > :global(.tube) { grid-column: 1 / -1; height: 10px; }
</style>
