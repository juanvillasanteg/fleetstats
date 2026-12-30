<!-- What the components of a host in one line are at: a bar, a figure or both for each, with an icon or a word for which one
     it is, in columns that are the same in every card. The settings have some of them as a sample. -->
<script lang="ts">
  import { heatOf, type Look } from '../charts/plan.ts'
  import type { Prefs } from '../data/prefs.ts'
  import { COLUMNS, type Cell } from '../model/line.ts'
  import Tube from './blocks/Tube.svelte'
  import Icon from './Icon.svelte'

  type Props = { cells: readonly Cell[]; look: Pick<Look, 'heat'>; has: Prefs['line']; signs: Prefs['signs'] }
  let { cells, look, has, signs }: Props = $props()

  /** What it does not have before the first is room for its name. After that, each has its own column. */
  const first = $derived(cells.length ? COLUMNS.indexOf(cells[0]!.part) : COLUMNS.length)
</script>

<span class="cells {has} {signs}" style:--columns={COLUMNS.length - first}>
  {#each cells as { part, short, value, full, red, estimated, words } (part)}
    <span class={['cell tone', `tone-${part}`, estimated && 'estimated']} data-part={part} title={words} style:grid-column={COLUMNS.indexOf(part) - first + 1}>
      <span class="sign cut">{#if signs === 'icons'}<Icon name={part} size={12} />{:else}{short}{/if}</span>
      {#if has !== 'bars'}<b class={[red && 'red']}>{value}<small>%</small></b>{/if}
      {#if has !== 'figures'}<span class="bar"><Tube {full} heat={heatOf(full, look)} {red} {estimated} least={2} /></span>{/if}
    </span>
  {/each}
</span>

<style>
  .cells { --width: 58px; display: grid; grid-template-columns: repeat(var(--columns), var(--width)); column-gap: 12px; }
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
  }
  /* The figures lose what they can do without, for there to be something of the name. */
  @media (max-width: 395px) { .cell small { display: none; } }
  @media (min-width: 351px) and (max-width: 395px) {
    .cells { --width: 48px; }
    .words:not(.bars) { --width: 54px; }
  }
  /* In a narrow sidebar what each one is goes over it. */
  @media (max-width: 350px) {
    .cells { --width: 25px; column-gap: 6px; }
    .words { --width: 28px; column-gap: 5px; }
    .cell { flex-direction: column; gap: 2px; }
    .sign { max-width: 100%; line-height: 12px; }
    .cell > b { font-size: 11px; line-height: 13px; }
    .bar { flex: none; width: 100%; }
  }
</style>
