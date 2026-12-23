<!-- The page to try the panel in a browser: `npm run dev:panel`, then http://127.0.0.1:4196/dev/.
     A bar to choose what is shown, all of it in the address (address.ts), and the panel in a frame
     of the size it has in Orca, so that neither has the other's styles. Only for development:
     nothing of it is in dashboard/dist. -->
<script lang="ts">
  import { COLORS, STYLES, type Prefs } from '../src/data/prefs.ts'
  import type { Part } from '../src/model/host.ts'
  import { say } from '../src/text/index.ts'
  import Segments from '../src/ui/Segments.svelte'
  import { readAddress, WIDTHS, writeAddress, type Address } from './address.ts'
  import type { Asked, Told } from './frame.svelte.ts'

  const SCENES: Record<Address['scene'], string> = {
    real: 'This computer, for real',
    three: 'Laptop, WSL, workstation',
    one: 'One Mac',
    macs: 'Three Macs',
    linux: 'Windows and two Linux',
    sparse: 'With little to show',
    ten: 'Ten, of every kind',
    odd: 'With something odd',
    restarted: 'Just started',
    full: 'Ten, with everything',
    none: 'None'
  }
  const themes = [{ value: 'dark', text: 'Dark' }, { value: 'light', text: 'Light' }] as const
  const widths = WIDTHS.map((value) => ({ value: value as number, text: String(value), label: `${value} px` }))
  const styles = STYLES.map((value) => ({ value, text: say(`settings.style.${value}`) }))
  const colors = COLORS.map((value) => ({ value, text: say(`settings.colors.${value}`) }))

  const shown = $state(readAddress(location.search))
  /** Where the frame starts. Only other hosts start it again: the rest it is told. */
  let start = $state(writeAddress(readAddress(location.search)))
  let frame: HTMLIFrameElement | undefined = $state()
  let hosts: Told['hosts'] = $state.raw([])
  const host = $derived(shown.prefs.page ?? shown.prefs.panel?.host ?? '')
  const part = $derived(shown.prefs.panel?.part ?? '')
  const parts = $derived(hosts.find(({ id }) => id === host)?.parts ?? [])

  $effect(() => history.replaceState(null, '', writeAddress(shown)))
  $effect(() => {
    document.documentElement.className = shown.theme
    ask()
  })

  /** The frame says what came of it (`onmessage`), as when it is changed in the panel itself. */
  function ask(prefs?: Partial<Prefs>): void {
    frame?.contentWindow?.postMessage({ theme: shown.theme, prefs } satisfies Asked, location.origin)
  }
  function onmessage({ origin, source, data }: MessageEvent<Told>): void {
    if (origin !== location.origin || source !== frame?.contentWindow) return
    shown.prefs = data.prefs
    hosts = data.hosts
  }

  function gather(scene: Address['scene']): void {
    shown.scene = scene
    Object.assign(shown.prefs, { page: null, panel: null, order: [] } satisfies Partial<Prefs>)
    hosts = []
    start = writeAddress(shown)
  }
  function open(id: string): void {
    const same = hosts.find((one) => one.id === id)?.parts.find((one) => one.part === part)
    ask({ page: id || null, panel: same ? { host: id, part: same.part } : null })
  }
</script>

<svelte:window {onmessage} />

<header>
  <label>Hosts
    <select value={shown.scene} onchange={(event) => gather(event.currentTarget.value as Address['scene'])}>
      {#each Object.entries(SCENES) as [scene, name] (scene)}<option value={scene}>{name}</option>{/each}
    </select>
  </label>
  <label>Page
    <select value={host} onchange={(event) => open(event.currentTarget.value)}>
      <option value="">Overview</option>
      {#each hosts as { id, name } (id)}<option value={id}>{name}</option>{/each}
    </select>
  </label>
  <label>{say('part.choose')}
    <select value={part} disabled={!parts.length} onchange={({ currentTarget: { value } }) => ask({ panel: value ? { host, part: value as Part } : null })}>
      <option value="">None</option>
      {#each parts as { part, name } (part)}<option value={part}>{name}</option>{/each}
    </select>
  </label>
  <Segments name="Theme" options={themes} value={shown.theme} onpick={(theme) => (shown.theme = theme)} />
  <Segments name="Width" options={widths} value={shown.width} onpick={(width) => (shown.width = width)} />
  <Segments name={say('settings.style')} options={styles} value={shown.prefs.style} onpick={(style) => ask({ style })} />
  <Segments name={say('settings.colors')} options={colors} value={shown.prefs.colors} onpick={(colors) => ask({ colors })} />
</header>
<main>
  {#key start}
    <iframe bind:this={frame} title="FleetStats" src="./frame.html{start}" style:width="{shown.width}px" onload={() => ask()}></iframe>
  {/key}
</main>

<style>
  :global(:root) { color-scheme: dark; --bg: #1b1d21; --page: #26292e; --fg: #d6d9de; --muted: #9aa0a8; --hi: #fff; }
  :global(:root.light) { color-scheme: light; --bg: #fff; --page: #e9ebee; --fg: #22262b; --muted: #646b74; --hi: #000; }
  :global(body) { display: flex; flex-direction: column; height: 100vh; margin: 0; background: var(--page); color: var(--fg); font: 13px/20px system-ui, sans-serif; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 9px 14px; }
  label { display: flex; align-items: center; gap: 6px; color: var(--muted); }
  select { max-width: 210px; padding: 3px 4px; border: 0; border-radius: 7px; background: color-mix(in srgb, var(--fg) 11%, var(--page)); color: var(--fg); font: inherit; }
  select:disabled { opacity: .5; }
  header :global(button) { border: 0; background: none; font: inherit; cursor: pointer; }
  main { flex: 1; min-height: 0; display: flex; overflow: auto hidden; padding: 0 14px 14px; }
  iframe { flex: none; height: 100%; margin: 0 auto; border: 0; border-radius: 10px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--fg) 18%, var(--page)); }
</style>
