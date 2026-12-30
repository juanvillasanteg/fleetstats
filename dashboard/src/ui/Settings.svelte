<!-- The settings, a page over whatever is open. What is quick to change is changed in its own row, and what has more in it
     is a section with a page of its own (SettingsSection.svelte), whose row says what is chosen now. One more setting is
     one more row here, or one more card there. -->
<script lang="ts">
  import { RATES } from '../data/prefs.ts'
  import { SAVING_MS, SAVINGS } from '../model/energy.ts'
  import { SCALES } from '../model/processes.ts'
  import { chosenIn, everyWith, SECTIONS, type Section } from '../model/settings.ts'
  import { exactly, pace } from '../text/figures.ts'
  import { say } from '../text/index.ts'
  import Back from './Back.svelte'
  import Copyable from './Copyable.svelte'
  import type { IconName } from './icons.ts'
  import type { Panel } from './panel.svelte.ts'
  import Group from './settings/Group.svelte'
  import Row, { type Aside } from './settings/Row.svelte'
  import RowChoice from './settings/RowChoice.svelte'

  let { panel }: { panel: Panel } = $props()
  const { rate, saving, scale } = $derived(panel.prefs)
  const { slowIntervalSeconds: closed, beacon, memoryAlerts, diskAlerts } = $derived(panel.kept)

  const ICONS: Record<Section, IconName> = { hosts: 'host', statusBar: 'gauge', appearance: 'bars', limits: 'warning' }
  const chosen = $derived(chosenIn(panel))

  const isFast = (rate: number): boolean => rate < 1_000
  const rates = RATES.map((value) => ({ value: value as number, text: pace(value), label: say('settings.rate.every', { time: pace(value) }), why: isFast(value) ? say('settings.rate.fast.why') : undefined }))
  const savings = SAVINGS.map((value) => ({ value, text: say(`settings.saving.${value}`), why: value === 'never' ? undefined : say(`settings.saving.${value}.why`, { time: pace(SAVING_MS) }) }))
  const closedRates = $derived(everyWith(closed).map((value) => ({ value, text: exactly(value * 1_000), why: say('settings.closed.why') })))
  const units = [{ value: false, text: say('unit.celsius.short'), label: say('settings.unit.celsius') }, { value: true, text: say('unit.fahrenheit.short'), label: say('settings.unit.fahrenheit') }]
  const scales = SCALES.map((value) => ({ value, text: say(`settings.scale.${value}`) }))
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
  <Group>
    {#each SECTIONS as section (section)}
      <Row icon={ICONS[section]} title={say(`settings.${section}`)} now={chosen[section]} opens onclick={() => panel.openSection(section)} />
    {/each}
  </Group>
  <Group title={say('settings.readings')}>
    <RowChoice icon="uptime" title={say('settings.rate')} options={rates} value={rate} onpick={(rate) => panel.choose({ rate })} aside={ofRate} disabled={panel.saving} />
    <RowChoice icon="gauge" title={say('settings.closed')} name={say('settings.closed.name')} options={closedRates} value={closed ?? null} onpick={(slowIntervalSeconds) => panel.keep({ slowIntervalSeconds })} />
    <RowChoice icon="leaf" title={say('settings.saving')} options={savings} value={saving} onpick={(saving) => panel.choose({ saving })} />
    <RowChoice icon="eye" title={say('settings.share')} value={beacon ?? null} onpick={(beacon) => panel.keep({ beacon })} aside={{ icon: 'host', text: say('settings.share.with'), why: say('settings.share.why') }} />
  </Group>
  <Group title={say('settings.alerts')}>
    <RowChoice icon="memory" title={say('settings.memoryAlerts')} name={say('settings.memoryAlerts.name')} value={memoryAlerts ?? null} onpick={(memoryAlerts) => panel.keep({ memoryAlerts })} />
    <RowChoice icon="disk" title={say('settings.diskAlerts')} name={say('settings.diskAlerts.name')} value={diskAlerts ?? null} onpick={(diskAlerts) => panel.keep({ diskAlerts })} />
  </Group>
  <Group title={say('settings.units')}>
    <RowChoice icon="temperature" title={say('settings.unit')} options={units} value={panel.fahrenheit} onpick={(fahrenheit) => panel.keep({ fahrenheit })} />
    <RowChoice icon="processes" title={say('settings.scale')} options={scales} long value={scale} onpick={(scale) => panel.choose({ scale })} />
  </Group>
  <Group title={say('settings.about')}>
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
  </Group>
</main>

<style>
  .unopened { display: grid; grid-template-columns: minmax(0, 1fr); gap: 7px; padding: 0 var(--side) 11px; }
</style>
