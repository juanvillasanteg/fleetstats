<!-- The modules of the memory as they are in the computer: one in each place, with what it holds, the places
     with none, and what is built in, which has no pins. -->
<script lang="ts">
  import type { Row, Slot } from '../../model/view.ts'
  import { say } from '../../text/index.ts'
  import Readings from './Readings.svelte'
  let { slots, dense, rows }: { slots: readonly Slot[]; dense: boolean; rows: readonly Row[] } = $props()
</script>

{#if slots.length}
  <ol class={[dense && 'dense']} style:--count={Math.min(4, slots.length)}>
    {#each slots as { size, type, fixed, mark }, i (i)}
      <li class={[size === null ? 'free' : fixed ? 'fixed' : 'in']}>
        {#if mark}<small>{mark}</small>{/if}
        <b>{size ?? say('modules.free')}</b>
        {#if type && !dense}<span class="cut">{type}</span>{/if}
      </li>
    {/each}
  </ol>
{/if}
{#if rows.length}<Readings readings={rows} />{/if}

<style>
  ol { list-style: none; margin: 0 0 6px; padding: 0; display: grid; grid-template-columns: repeat(var(--count), minmax(0, 1fr)); gap: 6px; }
  .dense { grid-template-columns: repeat(8, minmax(0, 1fr)); gap: 5px; }
  li { position: relative; display: grid; align-content: center; justify-items: center; min-width: 0; min-height: 50px; padding: 6px 3px 12px; border-radius: 6px 6px 2px 2px; text-align: center; background: color-mix(in srgb, var(--tone) 26%, var(--card)); }
  b { font-size: 11px; line-height: 15px; white-space: nowrap; }
  span { max-width: 100%; font-size: 11px; line-height: 14px; color: color-mix(in srgb, var(--fg) 72%, var(--card)); }
  small { position: absolute; top: 2px; left: 5px; line-height: 12px; }
  /* The pins it goes in with. */
  .in::after { content: ''; position: absolute; inset: auto 4px 3px; height: 4px; background: repeating-linear-gradient(90deg, var(--b1) 0 3px, transparent 3px 5px); }
  .fixed { padding-bottom: 6px; border-radius: 6px; }
  .free { padding-bottom: 6px; background: none; box-shadow: inset 0 0 0 1px var(--hair); }
  .free b { font-weight: 400; color: var(--muted); }
  .dense li { min-height: 34px; padding-inline: 1px; }
  .dense b { font-size: 10px; letter-spacing: -.02em; }
  @media (max-width: 350px) { ol { gap: 5px; } .dense { grid-template-columns: repeat(6, minmax(0, 1fr)); } }
</style>
