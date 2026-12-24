<!-- The settings, over whatever is open: it stays in sight, and changes as they are chosen. Every
     sample is the real drawing, with what is chosen in the other row. -->
<script lang="ts">
  import type { Look } from '../charts/plan.ts'
  import { COLORS, RATES, STYLES, type Colors } from '../data/prefs.ts'
  import { rowsOf } from '../model/ssh.ts'
  import { figure, say } from '../text/index.ts'
  import { pace } from '../text/figures.ts'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Sample from './Sample.svelte'
  import Segments from './Segments.svelte'

  let { panel }: { panel: Panel } = $props()
  const { style, colors, rate } = $derived(panel.prefs)
  const lookOf = (chosen: Look['style'], palette: Colors): Look => ({ style: chosen, heat: palette === 'heat' })
  // Not while Orca does not say which hosts it has: all of them would be missing.
  const hosts = $derived(rowsOf(panel.machines, panel.notice === null ? panel.chosen : []))
  const rates = RATES.map((value) => ({ value: value as number, text: figure(value / 1_000, value < 1_000 ? 1 : 0), label: say('settings.rate.every', { time: pace(value) }) }))
</script>

<header class="head">
  <div class="names">
    <h1>{say('settings.title')}</h1>
    <p class="muted cut">{say('settings.about')}</p>
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  <section class="card">
    <h2>{say('settings.style')}</h2>
    <div class="samples" role="group" aria-label={say('settings.style')}>
      {#each STYLES as value (value)}
        <button type="button" aria-pressed={value === style} onclick={() => panel.choose({ style: value })}><Sample look={lookOf(value, colors)} {colors} /><span>{say(`settings.style.${value}`)}</span></button>
      {/each}
    </div>
  </section>
  <section class="card">
    <h2>{say('settings.colors')}</h2>
    <div class="samples" role="group" aria-label={say('settings.colors')}>
      {#each COLORS as value (value)}
        <button type="button" aria-pressed={value === colors} onclick={() => panel.choose({ colors: value })}><Sample look={lookOf(style, value)} colors={value} /><span>{say(`settings.colors.${value}`)}</span></button>
      {/each}
    </div>
    <p class="about">{say(`settings.colors.${colors}.about`)}</p>
  </section>
  <section class="card rate">
    <h2>{say('settings.rate')}<small>{say('settings.rate.every', { time: pace(rate) })}</small></h2>
    <Segments name={say('settings.rate.name')} options={rates} value={rate} onpick={(value) => panel.choose({ rate: value })} />
    <p class="about">{say(rate < 1_000 ? 'settings.rate.fast' : 'settings.rate.about')}</p>
  </section>
  <section class="card">
    <h2>{say('settings.hosts')}</h2>
    {#if hosts.length}
      <ul class="hosts">
        {#each hosts as { id, name, how, red, can } (id)}
          <li data-id={id}>
            {#if can}
              <button type="button" onclick={() => panel.connect(id)}><b class="cut">{name}</b><small class={['cut', red && 'red']}>{how}</small><Icon name="right" size={12} /></button>
            {:else}
              <div><b class="cut">{name}</b><small class="cut">{how}</small></div>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <button type="button" class="act" onclick={() => panel.connect(null)}>{say('settings.hosts.add')}</button>
    <p class="about">{say('settings.hosts.about')}</p>
  </section>
</main>

<style>
  .samples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
  .samples button { padding: 9px 9px 6px; border-radius: 12px; border: 1.5px solid transparent; background: var(--press); text-align: center; font-size: 11px; line-height: 18px; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); white-space: nowrap; }
  .samples button:hover { color: var(--fg); background: var(--hair); }
  .samples button[aria-pressed='true'] { border-color: var(--fg); color: var(--hi); font-weight: 600; }
  .samples span { display: block; margin-top: 5px; }
  .about { margin-top: 7px; }
  .rate :global(.segments) { margin-top: 8px; background: var(--track); }
  .rate :global(.segments button) { padding: 3px 2px; }
  .hosts { margin: 4px -7px 0; list-style: none; }
  .hosts :is(button, div) { width: 100%; min-height: 32px; display: flex; align-items: center; gap: 9px; padding: 4px 7px; border-radius: 9px; }
  .hosts div { padding-right: 28px; }
  .hosts button:hover { background: var(--press); }
  .hosts b { flex: 0 1 auto; font-weight: 500; }
  .hosts small { flex: 1; min-width: 40%; text-align: right; }
  .act { width: 100%; margin-top: 6px; }
  @media (max-width: 350px) { .samples { gap: 6px; } .samples button { padding: 8px 6px 5px; } }
</style>
