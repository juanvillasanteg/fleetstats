<!-- An amount by who has it: one bar in parts, and what each one is. -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import type { Share, Out } from '../../model/view.ts'
  import { percent, split } from '../../text/figures.ts'

  type Props = { shares: readonly Share[]; total: number; limit: number | null; full: number; look: Look; onout?: (out: Out | null) => void }
  let { shares, total, limit, full, look, onout }: Props = $props()

  let lit = $state<number | null>(null)
  const over = $derived(limit !== null && full >= limit)
  $effect(() => {
    const share = lit === null ? null : shares[lit]
    onout?.(share ? { figure: split(percent((share.value / total) * 100)), note: share.name } : null)
  })
  /** The strongest is who has the most. */
  const inkOf = ({ kind }: Share, i: number): string => (kind === 'part' ? `part p${Math.min(i, 5)}` : kind)
</script>

<div class={['shares', heatOf(full, look), lit !== null && 'reading']}>
  <!-- The list below says the same: the bar is for the eye. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" aria-hidden="true" onpointerleave={() => (lit = null)}>
    {#each shares as share, i (i)}<i class={[inkOf(share, i), i === lit && 'now']} style:flex-grow={Math.round((share.value / total) * 1000)} onpointerenter={() => (lit = i)}></i>{/each}
    {#if limit !== null}<s class={[over && 'over']} style:left="{limit}%"></s>{/if}
  </div>
  <ul>
    {#each shares as share, i (i)}
      <li class={[i === lit && 'now']} onpointerenter={() => (lit = i)} onpointerleave={() => (lit = null)}><i class={inkOf(share, i)}></i><span class="cut">{share.name}</span><b>{share.text}</b></li>
    {/each}
  </ul>
</div>

<style>
  .bar { position: relative; display: flex; gap: 2px; height: 14px; margin-bottom: 9px; }
  .bar i { flex-basis: 0; min-width: 0; }
  .bar i:first-child { border-radius: 5px 0 0 5px; }
  .bar i:last-of-type { border-radius: 0 5px 5px 0; }
  .bar s { position: absolute; top: -3px; bottom: -3px; border-left: 1px dashed var(--muted); pointer-events: none; }
  .bar s.over { border-left: 2px solid var(--red); }
  .part { background: color-mix(in srgb, var(--b1) var(--of, 100%), var(--card)); }
  .p1 { --of: 74%; } .p2 { --of: 56%; } .p3 { --of: 43%; } .p4 { --of: 34%; } .p5 { --of: 28%; }
  .rest { background: color-mix(in srgb, var(--fg) 27%, var(--card)); }
  .free { background: var(--track); }
  ul { list-style: none; display: grid; grid-template-columns: 1fr 1fr; gap: 3px 20px; }
  li { display: flex; align-items: center; gap: 7px; min-width: 0; line-height: 17px; }
  li i { flex: none; width: 8px; height: 8px; border-radius: 2.5px; }
  li span { flex: 1; }
  li b { font-weight: 400; color: var(--muted); white-space: nowrap; }
  .reading :is(.bar i, li):not(.now) { opacity: .45; }
  @media (max-width: 350px) { ul { grid-template-columns: 1fr; } }
  @container (max-width: 210px) { ul { grid-template-columns: 1fr; } }
</style>
