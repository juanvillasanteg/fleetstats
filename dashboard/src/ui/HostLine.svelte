<!-- What a host in one line has after its logo: its name, what is wrong that is no bar, and a bar, a figure or both for
     each of its components, in columns that are the same in every card. Who points at one is told what it is at; a screen
     reader has all of it from the arrow before them (HostCard.svelte). -->
<script lang="ts">
  import { heatOf, type Look } from '../charts/plan.ts'
  import type { Prefs } from '../data/prefs.ts'
  import { COLUMNS, type Line } from '../model/line.ts'
  import BatteryCell from './BatteryCell.svelte'
  import Tube from './blocks/Tube.svelte'
  import Icon from './Icon.svelte'
  import Ring from './Ring.svelte'

  type Props = { name: string; line: Line; look: Look; has: Prefs['line']; signs: Prefs['signs'] }
  let { name, line, look, has, signs }: Props = $props()
  const { cells, said, disk, battery } = $derived(line)

  /** What it does not have before the first is room for its name. After that, each has its own column. */
  const first = $derived(cells.length ? COLUMNS.indexOf(cells[0]!.part) : COLUMNS.length)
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
    <span class="cells {has} {signs}" style:--columns={COLUMNS.length - first}>
      {#each cells as { part, short, value, full, red, estimated, words } (part)}
        <span class={['cell tone', `tone-${part}`, estimated && 'estimated']} data-part={part} title={words} style:grid-column={COLUMNS.indexOf(part) - first + 1}>
          <span class="sign cut">{#if signs === 'icons'}<Icon name={part} size={12} />{:else}{short}{/if}</span>
          {#if has !== 'bars'}<b class={[red && 'red']}>{value}<small>%</small></b>{/if}
          {#if has !== 'figures'}<span class="bar"><Tube {full} heat={heatOf(full, look)} {red} {estimated} least={2} /></span>{/if}
        </span>
      {/each}
    </span>
  {/if}
</span>

<style>
  .told { flex: 1; min-width: 0; display: flex; align-items: center; gap: 7px; }
  /* The name gives way first, down to its first letters, and then what is said of the host; a warning never does. */
  .told > b { flex: 0 100000 auto; min-width: 0; font-size: 14px; line-height: 20px; }
  .told:has(> .said) > b { min-width: 42px; }
  .told:has(> .said:not(.warns)) > b { color: var(--muted); }

  :is(.said, .cells) { margin-left: auto; }
  .aside { flex: none; display: flex; align-items: center; gap: 4px; font-size: 11px; font-weight: 600; }
  /* In the middle of what is beside it, by how tall its figures are. */
  .amount { padding-top: 1.5px; }

  .said { flex: 0 1 auto; min-width: 0; display: grid; justify-items: end; }
  .said > span { max-width: 100%; }
  .said.warns { flex: none; }
  .several { font-size: 11px; line-height: 14px; }

  .cells { --width: 58px; flex: none; display: grid; grid-template-columns: repeat(var(--columns), var(--width)); column-gap: 12px; }
  .cell { display: flex; align-items: center; gap: 6px; }
  .sign { flex: none; font-size: 11px; line-height: 15px; color: var(--muted); }
  .cell > b { line-height: 15px; white-space: nowrap; }
  .cell small { margin-left: 1px; font-weight: 500; }
  .bar { flex: 1; }
  .both .bar > :global(.tube) { height: 4px; border-radius: 2px; }

  /* A bar goes beside what says which one it is or, with its figure there, under both. */
  @media (min-width: 351px) {
    .both > .cell { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 3px 4px; }
    .both b { justify-self: end; }
    /* With its mark, three digits and a word it is just as wide as there is room for. */
    .words > .estimated { column-gap: 1px; letter-spacing: -.03em; }
    .both .bar { grid-column: 1 / -1; }
    .words:not(.bars) { --width: 66px; }
    /* A line is not as tall as three of these: after the first, two go together. */
    .several { grid-template-columns: 1fr auto; column-gap: 8px; }
    .several > :is(:first-child, :nth-child(2):last-child) { grid-column: 1 / -1; }
  }
  /* Of the figures there goes what they can do without, for there to be something of the name: sooner with two warnings
     beside it. */
  .aside + .aside { margin-left: -3px; }
  @media (max-width: 460px) { :is(.aside:has(+ .aside), .aside + .aside) .amount { display: none; } }
  @media (max-width: 395px) { .amount, .cell small { display: none; } }
  @media (min-width: 351px) and (max-width: 395px) {
    .cells { --width: 48px; }
    .words:not(.bars) { --width: 54px; }
  }
  /* In a narrow sidebar what each one is goes over it. */
  @media (max-width: 350px) {
    .told { gap: 6px; }
    .told > b { font-size: 13px; }
    .cells { --width: 25px; column-gap: 6px; }
    .words { --width: 28px; column-gap: 5px; }
    .cell { flex-direction: column; gap: 2px; }
    .sign { max-width: 100%; line-height: 12px; }
    .cell > b { font-size: 11px; line-height: 13px; }
    .bar { flex: none; width: 100%; }
  }
</style>
