<!-- What is over what: the overview, a page (it comes in from the side): that of a host, the settings or a section of
     them; and a panel (it comes up from below): that of a component, how to add a computer or to see more of one, or how
     a host is connected to. These two are never open at once, though the last can take the place of the other, and are as
     tall as what they have. Escape closes what is in front. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { cubicOut } from 'svelte/easing'
  import { fade, fly } from 'svelte/transition'
  import { lookOf } from '../data/prefs.ts'
  import { label } from '../model/fleet.ts'
  import { wrongOf } from '../model/story.ts'
  import { say } from '../text/index.ts'
  import AddPanel from './AddPanel.svelte'
  import { isCalm } from './drag.ts'
  import { fitted } from './fit.ts'
  import { focusIn } from './focus.ts'
  import ComingPage from './ComingPage.svelte'
  import HostPage from './HostPage.svelte'
  import Overview from './Overview.svelte'
  import type { Panel } from './panel.svelte.ts'
  import PartPanel from './PartPanel.svelte'
  import Settings from './Settings.svelte'
  import SettingsSection from './SettingsSection.svelte'
  import SetupPanel from './SetupPanel.svelte'

  let { panel }: { panel: Panel } = $props()

  const look = $derived(lookOf(panel.prefs))
  const { page, comingPage, place, settings, section, adding, setup } = $derived(panel)
  /** What is open, from the back to the front: only the last one can be used. As text, so that a
   *  reading, which makes every host anew, does not count as opening something. */
  const open = $derived(['overview', (page || comingPage) && 'page', place && 'part', settings && 'settings', section && 'section', adding && 'add', setup && 'setup'].filter(Boolean).join(' '))
  const front = $derived(open.split(' ').at(-1)!)

  $effect(() => (panel.naming === null ? undefined : panel.nameProcesses(panel.naming)))
  $effect(() => (panel.locating === null ? undefined : panel.locate(panel.locating)))
  $effect(() => (panel.counting === null ? undefined : panel.countDays(panel.counting)))
  $effect(() => {
    void panel.history
    return panel.mapping === null ? undefined : panel.recallCores(panel.mapping)
  })
  $effect(() => {
    void panel.history
    return panel.drawing === null ? undefined : panel.recallGpus(panel.drawing)
  })

  // What was open when the panel was last shown is there as soon as its host is, without coming in.
  const over = (ms: number): number => (panel.used && !isCalm() && stead === undefined ? ms : 0)
  const aside = () => ({ x: '100%', opacity: 1, duration: over(280), easing: cubicOut })
  const below = () => ({ y: '100%', opacity: 1, duration: over(260), easing: cubicOut })
  const shade = () => ({ duration: over(200) })

  // What the person opens takes the focus, and what opened it has it back when it closes.
  let root: HTMLElement
  let visibility = $state<DocumentVisibilityState>('visible')
  let openers: { layer: string; from: Element | null; host: string | null }[] = []
  /** How tall a sheet was, while another takes its place: that one neither comes up nor gets darker behind, but goes
   *  on from there to its own height. */
  let stead: number | undefined
  $effect.pre(() => {
    // Before the page changes: what has the focus now is what was pressed.
    const layer = front
    stead = undefined
    if (layer === 'overview' || openers.some((opener) => opener.layer === layer)) return
    // Only the sheet of SSH takes the place of another. What is in front after closing one was there before, also when
    // it is not among these: the page of a host that has gone and come back behind it.
    const left = layer === 'setup' ? openers.find((opener) => opener.layer === 'add') : undefined
    if (left) stead = root.querySelector('[data-layer="add"]')!.getBoundingClientRect().height
    // What was pressed goes with the sheet it was in: whoever closes the new one goes back to what opened that.
    openers.push({ layer, from: left ? left.from : document.activeElement, host: untrack(() => panel.host ?? panel.adding?.host?.id ?? panel.setup?.id ?? null) })
  })
  $effect(() => {
    // A page that comes in the place of its shape, or the other way round, is another one.
    void comingPage
    const names = open.split(' ')
    // Not all from the first one on: a page that comes back under its panel is noted after it.
    const opener = openers.find(({ layer }) => !names.includes(layer))
    openers = openers.filter(({ layer }) => names.includes(layer))
    // Whoever is writing somewhere else in Orca did not do this: a host has left, or come back.
    if (!panel.used || !document.hasFocus()) return
    const layer = root.querySelector(`[data-layer="${names.at(-1)}"]`)!
    if (layer.contains(document.activeElement)) return
    const from = opener?.from && layer.contains(opener.from) ? opener.from : null
    // What is in no card did not open a host: it only had the focus while the plugin started again, without the
    // cards, and what was open came back by itself.
    focusIn(layer, from?.closest('.host') ? null : layer.querySelector(`.host[data-id="${CSS.escape(opener?.host ?? '')}"] [data-main]`), from)
  })

  /** What the first press of several in a row was on, a button or the layer of anything else, and which hosts were turned
   *  from how they begin: the arrow that opens one is the same button as the one that puts it in a line. */
  let before: { what: Element | null; turned: readonly string[] } | null = null
  /** The others are only for that same one: whatever has come over it since, or is in its place, has not been chosen by who
   *  pressed twice, nor takes the focus. But who goes back twice means both, and those are the first button of each layer. */
  function onpress(event: MouseEvent): void {
    const what = (event.target as Element).closest('button, [data-layer]')
    const { turned } = panel.prefs
    if (event.detail < 2) {
      before = { what, turned }
      return
    }
    const same = what === before?.what || [what, before?.what].every((one) => one?.matches('[data-first]'))
    if (same && turned === before?.turned) return
    event.preventDefault()
    // Nor for who listens to the whole window, as the name that is being written: this one was there before.
    event.stopImmediatePropagation()
  }
  const byMouse = (on: boolean): void => void document.documentElement.classList.toggle('mouse', on)
  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented && !panel.held && panel.back()) event.preventDefault()
  }
</script>

<svelte:window {onkeydown} onmousedowncapture={onpress} onclickcapture={onpress} />
<svelte:document bind:visibilityState={visibility} onpointerdowncapture={() => byMouse(true)} onkeydowncapture={() => byMouse(false)} />

<div class={['panel', (visibility === 'hidden' || panel.paused) && 'away']} bind:this={root} data-colors={panel.prefs.colors} data-peaks={look.peaks || undefined}>
  <div class={['layer', (open.includes(' page') || settings) && 'aside']} data-layer="overview" inert={front !== 'overview'}><Overview {panel} {look} /></div>
  {#if page || comingPage}
    <div class={['layer page', settings && 'aside']} data-layer="page" role="region" aria-label={page ? label(page) : say('menu.host')} inert={front !== 'page'} transition:fly={aside()}>
      {#if page}<HostPage {panel} machine={page} {look} />{:else}<ComingPage {panel} />{/if}
    </div>
  {/if}
  {#if place}
    <!-- The keyboard closes it with Escape, and with its button. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class={['layer sheet', settings && 'aside']} data-layer="part" role="dialog" aria-modal="true" aria-label={[say(`part.${place.part}`), label(place.machine), wrongOf(place.machine, panel.fleet)?.text].filter(Boolean).join(', ')} inert={front !== 'part'} transition:fly={below()}><PartPanel {panel} machine={place.machine} part={place.part} {look} /></div>
  {/if}
  {#if settings}
    <div class={['layer page', section && 'aside']} data-layer="settings" role="region" aria-label={say('settings.title')} inert={front !== 'settings'} transition:fly={aside()}><Settings {panel} /></div>
  {/if}
  {#if section}
    <div class="layer page" data-layer="section" role="region" aria-label={say(`settings.${section}`)} inert={front !== 'section'} transition:fly={aside()}><SettingsSection {panel} {section} /></div>
  {/if}
  {#if adding}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class="layer sheet fitted" data-layer="add" role="dialog" aria-modal="true" aria-label={adding.host ? say('more.title', { host: label(adding.host) }) : `${say('add.title')}, ${say('add.orca')}`} inert={front !== 'add'} transition:fly={below()} {@attach fitted}><AddPanel {panel} {...adding} /></div>
  {/if}
  {#if setup}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class="layer sheet fitted" data-layer="setup" role="dialog" aria-modal="true" aria-label={say('menu.ssh')} inert={front !== 'setup'} transition:fly={below()} {@attach (sheet) => fitted(sheet, stead)}><SetupPanel {panel} {setup} /></div>
  {/if}
</div>

<style>
  .panel { height: 100%; }
  /* What a page covers steps aside for it, and once it is covered it is not painted at all. */
  .layer { transition: transform .28s cubic-bezier(.22, .8, .3, 1), opacity .28s, visibility 0s; }
  .aside { transform: translateX(-24%); opacity: .4; visibility: hidden; transition-delay: 0s, 0s, .28s; }
  .page { box-shadow: -14px 0 34px rgb(0 0 0 / .34); }
  /* A component covers the header behind it, which says the same as its own, all but an edge. The others leave
     it in sight, however much they have. */
  .sheet { --top: 9px; top: var(--top); border-radius: 20px 20px 0 0; }
  .fitted { --top: 58px; top: auto; max-height: calc(100% - var(--top)); }
  @media (max-height: 420px) { .fitted { --top: 10px; } }
  /* One that another has taken the place of while it was still coming up goes on to its end, but is not seen. */
  .sheet[data-layer="add"][inert]:has(~ [data-layer="setup"]), .shade:has(+ [data-layer="add"][inert] ~ [data-layer="setup"]) { visibility: hidden; }
  .shade { position: absolute; inset: 0; background: rgb(0 0 0 / .55); }
  :global(.light) .shade { background: rgb(0 0 0 / .3); }
</style>
