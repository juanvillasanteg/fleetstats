<!-- What is over what: the overview, the page of a host (it comes in from the side) and a panel (it
     comes up from below): that of a component, the settings, or how a host is connected to. Escape
     closes what is in front. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { cubicOut } from 'svelte/easing'
  import { fade, fly } from 'svelte/transition'
  import type { Look } from '../charts/plan.ts'
  import { label } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import { isCalm } from './drag.ts'
  import ComingPage from './ComingPage.svelte'
  import HostPage from './HostPage.svelte'
  import Overview from './Overview.svelte'
  import type { Panel } from './panel.svelte.ts'
  import PartPanel from './PartPanel.svelte'
  import Settings from './Settings.svelte'
  import SetupPanel from './SetupPanel.svelte'

  let { panel }: { panel: Panel } = $props()

  const look: Look = $derived({ style: panel.prefs.style, heat: panel.prefs.colors === 'heat' })
  const { page, comingPage, place, settings, setup } = $derived(panel)
  /** What is open, from the back to the front: only the last one can be used. As text, so that a
   *  reading, which makes every host anew, does not count as opening something. */
  const open = $derived(['overview', (page || comingPage) && 'page', place && 'part', settings && 'settings', setup && 'setup'].filter(Boolean).join(' '))
  const front = $derived(open.split(' ').at(-1)!)

  $effect(() => (panel.naming === null ? undefined : panel.nameProcesses(panel.naming)))
  $effect(() => {
    void panel.history
    return panel.mapping === null ? undefined : panel.recallCores(panel.mapping)
  })

  // What was open when the panel was last shown is there at once, without coming in.
  let started = false
  const over = (ms: number): number => (started && !isCalm() ? ms : 0)
  const aside = () => ({ x: '100%', opacity: 1, duration: over(280), easing: cubicOut })
  const below = () => ({ y: '100%', opacity: 1, duration: over(260), easing: cubicOut })
  const shade = () => ({ duration: over(200) })

  // What opens takes the focus, and what opened it has it back when it closes. What was open from
  // before does not: the person may be typing somewhere else in Orca.
  let root: HTMLElement
  let visibility = $state<DocumentVisibilityState>('visible')
  const openers: { layer: string; from: Element | null; host: string | null }[] = []
  $effect.pre(() => {
    // Before the page changes: what has the focus now is what was pressed.
    const layer = front
    if (layer === 'overview' || openers.some((opener) => opener.layer === layer)) return
    openers.push({ layer, from: document.activeElement, host: untrack(() => place?.machine.id ?? page?.id ?? null) })
  })
  $effect(() => {
    const names = open.split(' ')
    const gone = openers.findIndex(({ layer }) => !names.includes(layer))
    const layer = root.querySelector(`[data-layer="${names.at(-1)}"]`)
    if (gone >= 0) {
      const [{ from, host }] = openers.splice(gone) as [(typeof openers)[number]]
      const known = from instanceof HTMLElement && from !== document.body && layer?.contains(from) ? from : null
      const back = known ?? layer?.querySelector<HTMLElement>(host === null ? 'button' : `[data-id="${CSS.escape(host)}"] button, [data-first]`)
      back?.focus({ preventScroll: true })
    } else if (names.length > 1 && started) layer?.querySelector<HTMLElement>('[data-first]')?.focus({ preventScroll: true })
  })

  // After the one above, which has to know whether this is the first time. What was open may come later
  // than the first host.
  $effect(() => {
    if (panel.machines.length && !panel.opening) started = true
  })

  const byMouse = (on: boolean): void => void document.documentElement.classList.toggle('mouse', on)
  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !event.defaultPrevented && !panel.held && panel.back()) event.preventDefault()
  }
</script>

<svelte:window {onkeydown} />
<svelte:document bind:visibilityState={visibility} onpointerdowncapture={() => byMouse(true)} onkeydowncapture={() => byMouse(false)} />

<div class={['panel', (visibility === 'hidden' || panel.paused) && 'away']} bind:this={root} data-colors={panel.prefs.colors}>
  <div class={['layer', open.includes('page') && 'aside']} data-layer="overview" inert={front !== 'overview'}><Overview {panel} {look} /></div>
  {#if page || comingPage}
    <div class="layer inside page" data-layer="page" role="region" aria-label={page ? label(page) : say('menu.host')} inert={front !== 'page'} transition:fly={aside()}>
      {#if page}<HostPage {panel} machine={page} {look} />{:else}<ComingPage {panel} />{/if}
    </div>
  {/if}
  {#if place}
    <!-- The keyboard closes it with Escape, and with its button. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class="layer inside sheet" data-layer="part" role="dialog" aria-modal="true" aria-label="{say(`part.${place.part}`)}, {label(place.machine)}" inert={front !== 'part'} transition:fly={below()}><PartPanel {panel} machine={place.machine} part={place.part} {look} /></div>
  {/if}
  {#if settings}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade light-shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class="layer inside sheet low" data-layer="settings" role="dialog" aria-modal="true" aria-label={say('settings.title')} inert={front !== 'settings'} transition:fly={below()}><Settings {panel} /></div>
  {/if}
  {#if setup}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="shade" onclick={() => panel.back()} transition:fade={shade()}></div>
    <div class="layer inside sheet low" data-layer="setup" role="dialog" aria-modal="true" aria-label={say('menu.ssh')} inert={front !== 'setup'} transition:fly={below()}><SetupPanel {panel} {setup} /></div>
  {/if}
</div>

<style>
  .panel { height: 100%; }
  /* The overview steps aside for a page, and once it is covered it is not painted at all. */
  .layer { transition: transform .28s cubic-bezier(.22, .8, .3, 1), opacity .28s, visibility 0s; }
  .aside { transform: translateX(-24%); opacity: .4; visibility: hidden; transition-delay: 0s, 0s, .28s; }
  .page { box-shadow: -14px 0 34px rgb(0 0 0 / .34); }
  .sheet { top: 58px; border-radius: 20px 20px 0 0; }
  .low { top: auto; max-height: calc(100% - 58px); }
  @media (max-height: 420px) { .low { max-height: calc(100% - 10px); } }
  .shade { position: absolute; inset: 0; background: rgb(0 0 0 / .55); }
  .light-shade { background: rgb(0 0 0 / .28); }
  :global(.light) .shade { background: rgb(0 0 0 / .3); }
  :global(.light) .light-shade { background: rgb(0 0 0 / .14); }
</style>
