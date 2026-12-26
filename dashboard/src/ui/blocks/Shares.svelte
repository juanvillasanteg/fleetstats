<!-- An amount by who has it: one bar in parts, and what each one is. -->
<script lang="ts">
  import { heatOf, type Look } from '../../charts/plan.ts'
  import { noteOf, type Share, type Out } from '../../model/view.ts'
  import { percent, split } from '../../text/figures.ts'

  type Props = { shares: readonly Share[]; total: number; limit: number | null; full: number; look: Look; onout?: (out: Out | null) => void }
  let { shares, total, limit, full, look, onout }: Props = $props()

  let lit = $state<number | null>(null)
  const over = $derived(limit !== null && full >= limit)
  $effect(() => {
    const share = lit === null ? null : shares[lit]
    // The list can get shorter, and what goes from under the pointer never says that it has left.
    if (!share) lit = null
    onout?.(share ? { figure: split(percent((share.value / total) * 100)), note: noteOf(share.name) } : null)
  })
  /** The strongest is who has the most. After it a strong ink and a weak one take turns, or each has a
   *  colour of its own (panel.css). */
  const inkOf = ({ kind }: Share, i: number): string => (kind === 'part' ? `part p${Math.min(i, 5)}` : kind)
</script>

<div class={['shares', heatOf(full, look), lit !== null && 'reading']}>
  <!-- The list below says the same: the bar is for the eye. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" aria-hidden="true" onpointerleave={() => (lit = null)}>
    <div class="parts">{#each shares as share, i (i)}<i class={[inkOf(share, i), i === lit && 'now', share.value > 0 && 'some']} style:flex-grow={Math.round((share.value / total) * 1000)} onpointerenter={() => (lit = i)}></i>{/each}</div>
    {#if limit !== null}<s class={[over && 'over']} style:left="{limit}%"></s>{/if}
  </div>
  <ul>
    {#each shares as share, i (i)}
      <li class={[i === lit && 'now']} onpointerenter={() => (lit = i)} onpointerleave={() => (lit = null)}><i class={['swatch', inkOf(share, i)]}></i><span class="cut">{share.name}</span><b>{share.text}</b></li>
    {/each}
  </ul>
</div>

<style>
  .bar { position: relative; margin-bottom: 9px; }
  /* The parts touch: only their tone tells one from the next. Each goes on for a pixel under the one
     after it, because on a scaled screen the edge between two falls inside a pixel, and what is behind
     would show through. Round at the ends of the bar, and not of the first and the last part, which
     can be narrower than the corner. */
  .parts { display: flex; height: 14px; border-radius: 5px; overflow: hidden; }
  .parts i { flex-basis: 1px; margin-right: -1px; background: var(--ink); }
  /* However little it is, it can be seen and pointed at. */
  .parts .some { min-width: 2px; }
  .bar s { position: absolute; top: -3px; bottom: -3px; border-left: 1px dashed var(--muted); pointer-events: none; }
  .bar s.over { border-left: 2px solid var(--red); }
  /* Any two that can be neighbours are at least 6 apart in lightness (L*), in every palette and theme,
     for whoever does not see the colours: interactions.ts measures it. Six steps from strong to weak
     do not fit so far apart, so the strong and the weak ones alternate. */
  .part { --own: color-mix(in srgb, var(--b1) var(--of, 100%), var(--shade, var(--card))); }
  .p0 { --ink: var(--p0, var(--own)); }
  .p1 { --of: 70%; --ink: var(--p1, var(--own)); }
  .p2 { --of: 92%; --ink: var(--p2, var(--own)); }
  .p3 { --of: 65%; --ink: var(--p3, var(--own)); }
  .p4 { --of: 85%; --ink: var(--p4, var(--own)); }
  .p5 { --of: 60%; --ink: var(--p5, var(--own)); }
  .rest { --ink: color-mix(in srgb, var(--fg) 20%, var(--card)); }
  .free { --ink: var(--track); }
  ul { list-style: none; display: grid; grid-template-columns: 1fr 1fr; gap: 3px 20px; }
  li { display: flex; align-items: center; gap: 7px; min-width: 0; line-height: 17px; }
  li i { background: var(--ink); }
  li span { flex: 1; }
  li b { font-weight: 400; color: var(--muted); white-space: nowrap; }
  .reading li:not(.now) { opacity: .45; }
  /* As if with that opacity, which would show where one goes under the next. */
  .reading .parts i:not(.now) { background: color-mix(in srgb, var(--ink) 45%, var(--card)); }
  @media (max-width: 350px) { ul { grid-template-columns: 1fr; } }
  @container (max-width: 210px) { ul { grid-template-columns: 1fr; } }
</style>
