<!-- The settings, over whatever is open: it stays in sight, and changes as they are chosen. Every
     sample of a graph is the real drawing, with what is chosen in the other row. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { BETWEEN } from '../../../src/bar-text.ts'
  import { STATUS_BAR_SHOWS } from '../../../src/status-bar-shows.ts'
  import { COLORS, RATES, STYLES } from '../data/prefs.ts'
  import { sampleOf, sampleOfAll } from '../model/bar.ts'
  import { SAVING_MS, SAVINGS } from '../model/energy.ts'
  import { ordered } from '../model/fleet.ts'
  import { rowsOf } from '../model/hosts.ts'
  import { SCALES } from '../model/processes.ts'
  import type { Reading } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import { pace } from '../text/figures.ts'
  import BarHosts from './BarHosts.svelte'
  import Copyable from './Copyable.svelte'
  import Choice from './Choice.svelte'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import Menu from './Menu.svelte'
  import NameField from './NameField.svelte'
  import { waysOf } from './options.ts'
  import type { Panel } from './panel.svelte.ts'
  import Sample from './Sample.svelte'

  let { panel }: { panel: Panel } = $props()
  const { style, colors, peaks, rate, saving, scale } = $derived(panel.prefs)
  const scales = SCALES.map((value) => ({ value, text: say(`settings.scale.${value}`), label: say(`settings.scale.${value}.label`) }))
  const units = [{ value: false, text: say('unit.celsius.short'), label: say('settings.unit.celsius') }, { value: true, text: say('unit.fahrenheit.short'), label: say('settings.unit.fahrenheit') }]
  const onOff = [{ value: false, text: say('settings.off') }, { value: true, text: say('settings.on') }]
  const bars = STATUS_BAR_SHOWS.map((value) => ({ value, text: say(`settings.statusBar.${value}`) }))
  const { inBar, machines } = $derived(panel)
  /** What the status bar says, each host apart; null while that is not known, or it says nothing. */
  const sample = $derived(!inBar || !panel.statusBar || panel.statusBar === 'off' ? null : panel.statusBar === 'all' ? sampleOfAll(inBar, machines) : sampleOf(inBar, machines))
  /** Those whose name is being written: one that was not kept stays there while another is. */
  const naming = new SvelteSet<string>()
  let order: string[] = []
  /** Meanwhile each stays in its place: a row that moves loses the focus. */
  const hosts = $derived.by(() => {
    const rows = rowsOf(panel.machines, panel.now, panel.listed ? panel.chosen : [])
    const placed = naming.size ? ordered(rows, order) : rows
    order = placed.map(({ id }) => id)
    return placed
  })
  let list = $state<HTMLElement>()
  function named(id: string, focused: boolean): void {
    naming.delete(id)
    if (focused) void tick().then(() => list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .pen`)?.focus({ preventScroll: true }))
  }
  const isFast = (rate: number): boolean => rate < 1_000
  const rates = RATES.map((value) => ({ value: value as number, text: pace(value), label: say('settings.rate.every', { time: pace(value) }), why: isFast(value) ? say('settings.rate.fast.why') : undefined }))
  const savings = SAVINGS.map((value) => ({ value, text: say(`settings.saving.${value}`), why: value === 'never' ? undefined : say(`settings.saving.${value}.why`, { time: pace(SAVING_MS) }) }))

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
        <button type="button" aria-pressed={value === style} onclick={() => panel.choose({ style: value })}><Sample tones={['cpu']} style={value} {colors} {peaks} /><span>{say(`settings.style.${value}`)}</span></button>
      {/each}
    </div>
  </section>
  <Choice title={say('settings.peaks')} options={onOff} value={peaks} onpick={(value) => panel.choose({ peaks: value })} disabled={style !== 'bars'} />
  <section class="card">
    <h2>{say('settings.colors')}</h2>
    <div class="samples" role="group" aria-label={say('settings.colors')}>
      {#each COLORS as value (value)}
        <button type="button" aria-pressed={value === colors} onclick={() => panel.choose({ colors: value })}><Sample tones={['cpu', 'gpu', 'memory']} {style} colors={value} {peaks} /><span>{say(`settings.colors.${value}`)}<i class="spoken">{`. ${say(`settings.colors.${value}.about`)}`}</i></span></button>
      {/each}
    </div>
  </section>
  <Choice title={say('settings.rate')} options={rates} value={rate} onpick={(value) => panel.choose({ rate: value })} disabled={panel.saving}>
    {#snippet aside()}{#if panel.saving}<small><Hint icon="leaf" note={{ text: say('settings.rate.saving', { time: pace(panel.pace) }), why: say('settings.rate.saving.why') }} /></small>{:else if isFast(rate)}<small><Hint icon="cpu" note={{ text: say('settings.rate.fast'), why: say('settings.rate.fast.why') }} /></small>{/if}{/snippet}
  </Choice>
  <Choice title={say('settings.saving')} options={savings} value={saving} onpick={(value) => panel.choose({ saving: value })} />
  <Choice title={say('settings.unit')} options={units} value={panel.fahrenheit} onpick={panel.unit.choose} />
  <Choice title={say('settings.scale')} options={scales} value={scale} onpick={(value) => panel.choose({ scale: value })} />
  <Choice title={say('settings.statusBar')} options={bars} value={panel.statusBar} onpick={panel.bar.choose}>
    <div class="bar">
      {#if sample?.length}
        <Hint class="sample" icon="gauge" note={{ text: sample.join(BETWEEN), why: say(panel.statusBar === 'all' ? 'settings.statusBar.all.why' : 'settings.statusBar.local.why') }}>
          <span>{#each sample as text, i (i)}<span class="one">{text.replaceAll('GPU ', 'GPU\u00a0')}{i < sample.length - 1 ? BETWEEN.trimEnd() : ''}</span>{' '}{/each}</span>
        </Hint>
      {:else if sample}<p class="muted">{say('settings.statusBar.none')}</p>{/if}
    </div>
    {#if panel.statusBar === 'local' && inBar}<BarHosts {panel} chosen={inBar} />{/if}
  </Choice>
  <Choice title={say('settings.diskAlerts')} options={onOff} value={panel.diskAlerts} onpick={panel.alerts.choose} />
  <section class="card">
    <h2>{say('settings.hosts')}</h2>
    {#if hosts.length}
      <ul class="hosts" bind:this={list}>
        {#each hosts as { id, name, called, own, how, opens } (id)}
          <li data-id={id}>
            {#if naming.has(id)}
              <NameField {called} {own} keep={(next) => panel.rename(id, next)} onclose={(focused) => named(id, focused)} />
            {:else}
              {#if opens.length}
                <Menu items={waysOf(panel, id, opens)} look="one">{@render one(name, how)}<Icon name="right" size={12} /></Menu>
              {:else}
                <div class="one">{@render one(name, how)}</div>
              {/if}
              <button type="button" class="pen" aria-label={say('name.rename', { host: name })} onclick={() => naming.add(id)}><Icon name="pencil" size={13} /></button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
    <Menu items={waysOf(panel)} at="middle" look="act">{say('add.title')}</Menu>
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

{#snippet one(name: string, how: Reading)}<b class="cut" title={name}>{name}</b><small class={[how.red && 'red']}><Hint icon={how.icon} note={how} /></small>{/snippet}

<style>
  .samples { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; margin-top: 8px; }
  .samples button { padding: 9px 9px 6px; border-radius: 12px; border: 1.5px solid transparent; background: var(--press); text-align: center; font-size: 11px; line-height: 18px; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); white-space: nowrap; }
  .samples button:hover { color: var(--fg); background: var(--hair); }
  .samples button[aria-pressed='true'] { border-color: var(--fg); color: var(--hi); font-weight: 600; }
  .samples span { display: block; margin-top: 5px; }
  .about { margin-top: 7px; }
  /* As wide as what it says, and as high with nothing in it. Two hosts that do not fit in a line have one each. */
  .bar { display: flex; align-items: center; min-height: 23px; margin: 9px 0 4px; font-size: 11px; line-height: 15px; }
  .bar :global(.sample) { padding: 4px 9px; border-radius: 6px; background: var(--page); }
  .one { display: inline-block; max-width: 100%; }
  .hosts { margin: 4px -7px 0; list-style: none; }
  .hosts li { --side: 7px; min-height: 32px; display: flex; align-items: center; }
  .hosts :is(div.one, :global(.pop)) { flex: 1; }
  /* The name gives way first, down to its first letters, and then what is said of the host; a warning never does. */
  .hosts :global(.one) { width: 100%; min-width: 0; min-height: 32px; display: grid; grid-auto-flow: column; grid-template-columns: minmax(42px, 1fr) minmax(0, auto); align-items: center; gap: 9px; padding: 4px 7px; border-radius: 9px; }
  .hosts :global(.one:has(> .red)) { grid-template-columns: minmax(0, 1fr) auto; }
  .hosts div.one { padding-right: 28px; }
  .hosts :global(.refused .about) { margin: 3px 0 4px; }
  .hosts .pen { flex: none; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 9px; color: var(--muted); }
  .hosts :is(.pen, :global(button.one)):hover { background: var(--press); }
  .hosts .pen:hover { color: var(--fg); }
  .hosts b { font-weight: 500; }
  .hosts small { min-width: 0; display: flex; }
  .card > :global(.pop > .act) { width: 100%; margin-top: 6px; }
  .acts { margin-top: 8px; }
  .acts .act { display: flex; align-items: center; justify-content: center; gap: 7px; white-space: nowrap; }
  .copy { margin-top: 7px; }
  @media (max-width: 350px) { .samples { gap: 6px; } .samples button { padding: 8px 6px 5px; } }
</style>
