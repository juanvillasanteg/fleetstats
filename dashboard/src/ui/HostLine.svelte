<!-- What a host in one line has after its logo: its name, what is wrong that is no bar, and what its components are at
     (LineCells.svelte). Who points at something is told all of it; a screen reader has that from the arrow
     before them (HostCard.svelte). -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import type { Prefs } from '../data/prefs.ts'
  import type { Line } from '../model/line.ts'
  import BatteryCell from './BatteryCell.svelte'
  import LineCells from './LineCells.svelte'
  import Ring from './Ring.svelte'

  type Props = { name: string; line: Line; look: Look; has: Prefs['line']; signs: Prefs['signs'] }
  let { name, line, look, has, signs }: Props = $props()
  const { cells, said, disk, battery } = $derived(line)
</script>

<span class="told" aria-hidden="true">
  <b class="cut" title={name}>{name}</b>
  {#if disk}
    <span class="aside red" data-part="disk" title={disk.words}>
      <Ring full={disk.full} size={15} red /><span class="amount">{disk.size}</span>
    </span>
  {/if}
  {#if battery}
    <span class="aside red" data-part="battery" title={battery.words}><BatteryCell {...battery} /><span class="amount">{battery.percent}%</span></span>
  {/if}
  {#if said.length}
    <span class={['said', said.length > 1 && 'several', said.some(({ red }) => red) && 'warns']}>
      {#each said as { text, words, red }, i (i)}<span class={['cut', red ? 'red' : 'muted']} title={words}>{text}</span>{/each}
    </span>
  {:else}
    <LineCells {cells} {look} {has} {signs} />
  {/if}
</span>

<style>
  .told { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; }
  /* The name gives way first, down to its first letters, and then what is said of the host; a warning never does. */
  .told > b { flex: 0 100000 auto; min-width: 0; font-size: 14px; line-height: 20px; }
  .told:has(> .said) > b { min-width: 42px; }
  .told:has(> .said:not(.warns)) > b { color: var(--muted); }

  .said, .told > :global(.cells) { margin-left: auto; }
  .told > :global(.cells) { flex: none; }
  .aside { flex: none; display: flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; }
  /* In the middle of what is beside it, by how tall its figures are. */
  .amount { padding-top: 1.5px; }

  .said { flex: 0 1 auto; min-width: 0; display: grid; justify-items: end; }
  .said > span { max-width: 100%; }
  .said.warns { flex: none; }
  .several { font-size: 11px; line-height: 14px; }

  /* A line is not as tall as three of these: after the first, two go together. */
  @media (min-width: 351px) {
    .several { grid-template-columns: 1fr auto; column-gap: 8px; }
    .several > :is(:first-child, :nth-child(2):last-child) { grid-column: 1 / -1; }
  }
  /* The figures go for there to be something of the name: sooner with two warnings beside it. */
  .aside + .aside { margin-left: -3px; }
  @media (max-width: 460px) { :is(.aside:has(+ .aside), .aside + .aside) .amount { display: none; } }
  @media (max-width: 395px) { .amount { display: none; } }
  @media (max-width: 350px) {
    .told { gap: 6px; }
    .told > b { font-size: 13px; }
  }
</style>
