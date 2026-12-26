<!-- The settings, over whatever is open: it stays in sight, and changes as they are chosen. Every
     sample is the real drawing, with what is chosen in the other row. -->
<script lang="ts">
  import { COLORS, RATES, STYLES } from '../data/prefs.ts'
  import { SCALES } from '../model/processes.ts'
  import { rowsOf } from '../model/ssh.ts'
  import { figure, say } from '../text/index.ts'
  import { pace } from '../text/figures.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Sample from './Sample.svelte'
  import Segments from './Segments.svelte'

  let { panel }: { panel: Panel } = $props()
  const { style, colors, rate, scale } = $derived(panel.prefs)
  const scales = SCALES.map((value) => ({ value, text: say(`settings.scale.${value}`), label: say(`settings.scale.${value}.label`) }))
  const units = [{ value: false, text: say('unit.celsius.short'), label: say('settings.unit.celsius') }, { value: true, text: say('unit.fahrenheit.short'), label: say('settings.unit.fahrenheit') }]
  const hosts = $derived(rowsOf(panel.machines, panel.listed ? panel.chosen : []))
  const rates = RATES.map((value) => ({ value: value as number, text: figure(value / 1_000, value < 1_000 ? 1 : 0), label: say('settings.rate.every', { time: pace(value) }) }))

  /** The unit that Orca did not keep, until it is the one there is. */
  let refused = $state<boolean | null>(null)
  $effect.pre(() => {
    if (refused === panel.fahrenheit) refused = null
  })
  async function chooseUnit(fahrenheit: boolean): Promise<void> {
    refused = null
    if (!(await panel.unit.choose(fahrenheit))) refused = fahrenheit
  }
  /** The page that could not be opened, for the person to open it. */
  let unopened = $state<string | null>(null)
  async function visit(url: string): Promise<void> {
    unopened = (await panel.visit(url)) ? null : url
  }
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
        <button type="button" aria-pressed={value === style} onclick={() => panel.choose({ style: value })}><Sample tones={['cpu']} style={value} {colors} /><span>{say(`settings.style.${value}`)}</span></button>
      {/each}
    </div>
  </section>
  <section class="card">
    <h2>{say('settings.colors')}</h2>
    <div class="samples" role="group" aria-label={say('settings.colors')}>
      {#each COLORS as value (value)}
        <button type="button" aria-pressed={value === colors} onclick={() => panel.choose({ colors: value })}><Sample tones={['cpu', 'gpu', 'memory']} {style} colors={value} /><span>{say(`settings.colors.${value}`)}<i class="spoken">{`. ${say(`settings.colors.${value}.about`)}`}</i></span></button>
      {/each}
    </div>
  </section>
  <section class="card row">
    <h2>{say('settings.rate')}<small>{say('settings.rate.every', { time: pace(rate) })}</small></h2>
    <Segments name={say('settings.rate.name')} options={rates} value={rate} onpick={(value) => panel.choose({ rate: value })} />
    <p class="about">{say(rate < 1_000 ? 'settings.rate.fast' : 'settings.rate.about')}</p>
  </section>
  <section class="card row">
    <h2>{say('settings.unit')}</h2>
    <Segments name={say('settings.unit')} options={units} value={panel.fahrenheit} onpick={chooseUnit} />
    <div role="status">{#if refused !== null}<p class="about">{say('settings.unit.refused')}</p>{/if}</div>
  </section>
  <section class="card row">
    <h2>{say('settings.scale')}</h2>
    <Segments name={say('settings.scale')} options={scales} value={scale} onpick={(value) => panel.choose({ scale: value })} />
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
  <section class="card">
    <h2>{say('settings.about.name')}<small>{say('settings.version', { version: panel.version })}</small></h2>
    <div class="acts">
      <button type="button" class="act" onclick={() => visit(panel.report)}><Icon name="bug" />{say('settings.report')}</button>
      <button type="button" class="act" onclick={() => visit(panel.repository)}><Icon name="star" />{say('settings.star')}</button>
    </div>
    <div role="status">
      {#if unopened}
        <p class="about">{say('settings.unopened')}</p>
        <div class="copy"><Copyable text={unopened} /></div>
      {/if}
    </div>
  </section>
</main>

<style>
  .samples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
  .samples button { padding: 9px 9px 6px; border-radius: 12px; border: 1.5px solid transparent; background: var(--press); text-align: center; font-size: 11px; line-height: 18px; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); white-space: nowrap; }
  .samples button:hover { color: var(--fg); background: var(--hair); }
  .samples button[aria-pressed='true'] { border-color: var(--fg); color: var(--hi); font-weight: 600; }
  .samples span { display: block; margin-top: 5px; }
  .about { margin-top: 7px; }
  .row :global(.segments) { margin-top: 8px; background: var(--track); }
  .row :global(.segments button) { padding: 3px 2px; }
  .hosts { margin: 4px -7px 0; list-style: none; }
  .hosts :is(button, div) { width: 100%; min-height: 32px; display: flex; align-items: center; gap: 9px; padding: 4px 7px; border-radius: 9px; }
  .hosts div { padding-right: 28px; }
  .hosts button:hover { background: var(--press); }
  .hosts b { flex: 0 1 auto; font-weight: 500; }
  .hosts small { flex: 1; min-width: 40%; text-align: right; }
  .card > .act { width: 100%; margin-top: 6px; }
  .acts { margin-top: 8px; }
  .acts .act { display: flex; align-items: center; justify-content: center; gap: 7px; white-space: nowrap; }
  .copy { margin-top: 7px; }
  @media (max-width: 350px) { .samples { gap: 6px; } .samples button { padding: 8px 6px 5px; } }
</style>
