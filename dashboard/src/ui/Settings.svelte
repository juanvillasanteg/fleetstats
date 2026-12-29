<!-- The settings, a page over whatever is open. What is quick to change is changed in its own row, and what has more in it
     is a section with a page of its own (SettingsSection.svelte), whose row says what is chosen now. One more setting is
     one more row here, or one more card there. -->
<script lang="ts">
  import { RATES } from '../data/prefs.ts'
  import { SAVING_MS, SAVINGS } from '../model/energy.ts'
  import { SCALES } from '../model/processes.ts'
  import { chosenIn, SECTIONS, type Section } from '../model/settings.ts'
  import { pace } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Back from './Back.svelte'
  import Copyable from './Copyable.svelte'
  import type { IconName } from './icons.ts'
  import type { Panel } from './panel.svelte.ts'
  import Row, { type Aside } from './settings/Row.svelte'
  import RowChoice from './settings/RowChoice.svelte'

  let { panel }: { panel: Panel } = $props()
  const { rate, saving, scale } = $derived(panel.prefs)

  const ICONS: Record<Section, IconName> = { hosts: 'host', statusBar: 'gauge', appearance: 'bars' }
  const chosen = $derived(chosenIn(panel))

  const isFast = (rate: number): boolean => rate < 1_000
  const rates = RATES.map((value) => ({ value: value as number, text: pace(value), label: say('settings.rate.every', { time: pace(value) }), why: isFast(value) ? say('settings.rate.fast.why') : undefined }))
  const savings = SAVINGS.map((value) => ({ value, text: say(`settings.saving.${value}`), why: value === 'never' ? undefined : say(`settings.saving.${value}.why`, { time: pace(SAVING_MS) }) }))
  const units = [{ value: false, text: say('unit.celsius.short'), label: say('settings.unit.celsius') }, { value: true, text: say('unit.fahrenheit.short'), label: say('settings.unit.fahrenheit') }]
  const scales = SCALES.map((value) => ({ value, text: say(`settings.scale.${value}`), label: say(`settings.scale.${value}.label`) }))
  /** What there is to know of the rate: that it is not the one there is now, or what it costs. */
  const ofRate = $derived.by((): Aside | null => {
    if (panel.saving) return { icon: 'leaf', text: say('settings.rate.saving', { time: pace(panel.pace) }), why: say('settings.rate.saving.why') }
    return isFast(rate) ? { icon: 'cpu', text: say('settings.rate.fast'), why: say('settings.rate.fast.why') } : null
  })

  /** The page that could not be opened, for the person to open it. */
  let unopened = $state<string | null>(null)
  async function visit(url: string): Promise<void> {
    unopened = (await panel.visit(url)) ? null : url
  }
</script>

<header class="head">
  <Back {panel} name={say('nav.return')} />
  <h1>{say('settings.title')}</h1>
</header>
<main class="scroll">
  <section class="card rows">
    {#each SECTIONS as section (section)}
      <Row icon={ICONS[section]} title={say(`settings.${section}`)} now={chosen[section]} opens onclick={() => panel.openSection(section)} />
    {/each}
  </section>
  <section class="card rows">
    <RowChoice title={say('settings.rate')} options={rates} value={rate} onpick={(rate) => panel.choose({ rate })} aside={ofRate} disabled={panel.saving} />
    <RowChoice title={say('settings.saving')} options={savings} value={saving} onpick={(saving) => panel.choose({ saving })} />
    <RowChoice title={say('settings.diskAlerts')} value={panel.diskAlerts} onpick={panel.alerts.choose} />
    <p class="about">{say('settings.inOrca')}</p>
  </section>
  <section class="card rows">
    <RowChoice title={say('settings.unit')} options={units} value={panel.fahrenheit} onpick={panel.unit.choose} />
    <RowChoice title={say('settings.scale')} options={scales} long value={scale} onpick={(scale) => panel.choose({ scale })} />
  </section>
  <section class="card rows">
    <Row icon="bug" title={say('settings.report')} onclick={() => visit(panel.report)} />
    <Row icon="star" title={say('settings.star')} now={[say('settings.version', { version: panel.version })]} onclick={() => visit(panel.repository)} />
    <div role="status">
      {#if unopened}
        <div class="unopened">
          <p class="about">{say('settings.unopened')}</p>
          <Copyable text={unopened} />
        </div>
      {/if}
    </div>
  </section>
</main>

<style>
  .rows { padding: 0; overflow: hidden; }
  .rows > :global(* + :is(.row, .choice)) { border-top: 1px solid var(--hair); }
  /* With the row before each of these, as what is said under one. */
  .rows > .about, .unopened { padding: 0 var(--side) 11px; }
  .unopened { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; }
</style>
