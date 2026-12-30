<!-- How the graphs look, and the hosts in one line. Every sample is the real drawing, with what is chosen in the others. -->
<script lang="ts">
  import { COLORS, LINES, lookOf, SIGNS, STYLES, type Prefs } from '../../data/prefs.ts'
  import { demoCells, type Cell } from '../../model/line.ts'
  import { capital, say } from '../../text/index.ts'
  import LineCells from '../LineCells.svelte'
  import type { Panel } from '../panel.svelte.ts'
  import Choice from './Choice.svelte'
  import Sample from './Sample.svelte'

  let { panel }: { panel: Panel } = $props()
  const { style, colors, peaks, line, signs } = $derived(panel.prefs)
  const look = $derived(lookOf(panel.prefs))
  const cells = demoCells()
</script>

<section class="card">
  <h2>{say('settings.style')}</h2>
  <div class="samples" role="group" aria-label={say('settings.style')}>
    {#each STYLES as value (value)}
      <button type="button" aria-pressed={value === style} onclick={() => panel.choose({ style: value })}><Sample tones={['cpu']} style={value} {colors} {peaks} /><span>{say(`settings.style.${value}`)}</span></button>
    {/each}
  </div>
</section>
<section class="card">
  <h2>{say('settings.colors')}</h2>
  <div class="samples" role="group" aria-label={say('settings.colors')}>
    {#each COLORS as value (value)}
      <button type="button" aria-pressed={value === colors} onclick={() => panel.choose({ colors: value })}><Sample tones={['cpu', 'gpu', 'memory']} {style} colors={value} {peaks} /><span>{capital(say(`settings.colors.${value}`))}<i class="spoken">{`. ${say(`settings.colors.${value}.about`)}`}</i></span></button>
    {/each}
  </div>
</section>
<Choice title={say('settings.peaks')} value={peaks} onpick={(value) => panel.choose({ peaks: value })} disabled={style !== 'bars'} />
<section class="card">
  <h2>{say('settings.line')}</h2>
  <div class="samples" role="group" aria-label={say('settings.line')}>
    {#each LINES as value (value)}{@render lineSample({ line: value }, value === line, say(`settings.line.${value}`), cells.slice(-1))}{/each}
  </div>
  <div class="samples two" role="group" aria-label={say('settings.signs')}>
    {#each SIGNS as value (value)}{@render lineSample({ signs: value }, value === signs, say(`settings.signs.${value}`), cells)}{/each}
  </div>
</section>

{#snippet lineSample(change: Partial<Pick<Prefs, 'line' | 'signs'>>, on: boolean, text: string, some: readonly Cell[])}
  <button type="button" aria-pressed={on} onclick={() => panel.choose(change)}><div class="cells" aria-hidden="true"><LineCells cells={some} {look} has={change.line ?? line} signs={change.signs ?? signs} /></div><span>{text}</span></button>
{/snippet}

<style>
  .samples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
  .samples.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  /* As tall as the tallest of them, for what is chosen in one row to move nothing in the other. */
  .samples .cells { height: 32px; display: grid; place-content: center; font-size: 13px; font-weight: 400; color: var(--fg); }
  .samples button { padding: 9px 9px 6px; border-radius: 12px; border: 1.5px solid transparent; background: var(--press); text-align: center; font-size: 11px; line-height: 18px; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); }
  .samples button:hover { color: var(--fg); background: var(--hair); }
  .samples button[aria-pressed='true'] { border-color: var(--fg); color: var(--hi); font-weight: 600; }
  /* A long name has the sides of its button too, and then more lines. */
  .samples span { display: block; margin: 5px -6px 0; overflow-wrap: anywhere; }
  @media (max-width: 350px) { .samples { gap: 6px; } .samples button { padding: 8px 6px 5px; } .samples span { margin-inline: -4px; } }
</style>
