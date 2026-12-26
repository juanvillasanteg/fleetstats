<!-- The page to try the panel in a browser: `npm run dev:panel`, then http://127.0.0.1:4196/dev/.
     A bar to choose what is shown, all of it in the address (address.ts), and the panel in a frame
     of the size it has in Orca, so that neither has the other's styles. Only for development:
     nothing of it is in dashboard/dist. -->
<script lang="ts">
  import { COLORS, STYLES, type Prefs } from '../src/data/prefs.ts'
  import type { Part } from '../src/model/host.ts'
  import { say } from '../src/text/index.ts'
  import Segments from '../src/ui/Segments.svelte'
  import { TRIES } from './fake-orca.ts'
  import { HEIGHTS, readAddress, WIDTHS, writeAddress, type Address } from './address.ts'
  import type { Asked, Told } from './frame.svelte.ts'

  const SCENES: Record<Address['scene'], string> = {
    real: 'This computer, for real',
    three: 'Laptop, WSL, workstation',
    one: 'One Mac',
    macs: 'Three Macs',
    laptops: 'Laptops',
    linux: 'Windows and two Linux',
    sparse: 'With little to show',
    ten: 'Ten, of every kind',
    odd: 'With something odd',
    ssh: 'Over SSH, well and badly',
    restarted: 'Just started',
    full: 'Ten, with everything',
    none: 'None'
  }
  /** Among the pages, which go by the id of their host: the quick view, that the status bar item opens. */
  const QUICK = '(quick)'
  const themes = [{ value: 'dark', text: 'Dark' }, { value: 'light', text: 'Light' }] as const
  const widths = WIDTHS.map((value) => ({ value: value as number, text: String(value), label: `${value} px wide` }))
  const heights = [...HEIGHTS.map((value) => ({ value: value as number, text: String(value), label: `${value} px high` })), { value: 0, text: 'Full', label: 'Full height' }]
  const styles = STYLES.map((value) => ({ value, text: say(`settings.style.${value}`) }))

  const shown = $state(readAddress(location.search))
  /** Where the frame starts. Only other hosts or another reader start it again: the rest it is told. */
  let start = $state(writeAddress(readAddress(location.search)))
  /** How many times it has started: it can be from the same address. */
  let starts = $state(0)
  let frame: HTMLIFrameElement | undefined = $state()
  let hosts: Told['hosts'] = $state.raw([])
  /** The host that is open, once it is there: with no readings there is none. */
  const open = $derived(hosts.find(({ id }) => id === (shown.prefs.page ?? shown.prefs.panel?.host)))
  const host = $derived(open?.id ?? '')
  const parts = $derived(open?.parts ?? [])
  const part = $derived((open && shown.prefs.panel?.part) ?? '')

  $effect(() => history.replaceState(null, '', writeAddress(shown)))
  $effect(() => {
    document.documentElement.className = shown.theme
    ask()
  })

  /** What was chosen while the frame starts, which hears nothing until it has loaded. */
  let waiting: Partial<Prefs> | null = {}
  /** The frame says what came of it (`onmessage`), as when it is changed in the panel itself. */
  function ask(prefs: Partial<Prefs> = {}): void {
    if (waiting) {
      Object.assign(waiting, prefs)
      Object.assign(shown.prefs, prefs)
    } else frame?.contentWindow?.postMessage({ theme: shown.theme, prefs } satisfies Asked, location.origin)
  }
  function onload(): void {
    const prefs = waiting ?? {}
    waiting = null
    ask(prefs)
  }
  function onmessage({ origin, source, data }: MessageEvent<Told>): void {
    if (origin !== location.origin || source !== frame?.contentWindow) return
    const { hosts: there, ...chosen } = data
    Object.assign(shown, chosen, { prefs: { ...data.prefs, ...waiting } })
    hosts = there
  }

  function restart(): void {
    hosts = []
    waiting = {}
    start = writeAddress(shown)
    starts += 1
  }
  function gather(scene: Address['scene']): void {
    shown.scene = scene
    if (scene === 'real') shown.broken = shown.wait = undefined
    Object.assign(shown.prefs, { page: null, panel: null, order: [] } satisfies Partial<Prefs>)
    restart()
  }
  function fail(how: string): void {
    shown.broken = how === 'error' || how === 'silent' ? how : undefined
    shown.wait = how === 'always' ? how : Number(how) || undefined
    restart()
  }
  /** What is over the page: the settings, or connecting over SSH, with what comes of it. */
  function lay(what: string): void {
    shown.over = what === 'settings' ? 'settings' : what ? 'ssh' : null
    shown.try = TRIES.find((one) => one === what) ?? null
    // How the host that is open is connected to; this computer has nothing to connect to.
    if (shown.over === 'ssh' && shown.prefs.page === 'local') shown.prefs.page = null
    restart()
  }
  function visit(id: string): void {
    // The quick view starts again, to come in as it does.
    if (id === QUICK || (!id && shown.quick)) {
      shown.quick = id === QUICK
      Object.assign(shown.prefs, { page: null, panel: null } satisfies Partial<Prefs>)
      return restart()
    }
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
    <select value={host || (shown.quick ? QUICK : '')} disabled={!hosts.length} onchange={(event) => visit(event.currentTarget.value)}>
      <option value="">Overview</option>
      <option value={QUICK}>Quick view</option>
      {#each hosts as { id, name } (id)}<option value={id}>{name}</option>{/each}
    </select>
  </label>
  <label>{say('part.choose')}
    <select value={part} disabled={!parts.length} onchange={({ currentTarget: { value } }) => ask({ panel: value ? { host, part: value as Part } : null })}>
      <option value="">None</option>
      {#each parts as { part, name } (part)}<option value={part}>{name}</option>{/each}
    </select>
  </label>
  <label>Over it
    <select value={shown.try ?? shown.over ?? ''} disabled={shown.scene === 'real'} onchange={(event) => lay(event.currentTarget.value)}>
      <option value="">Nothing</option>
      <option value="settings">Settings</option>
      <option value="ssh">SSH: choosing</option>
      {#each TRIES as one (one)}<option value={one}>SSH: {one}</option>{/each}
    </select>
  </label>
  <label>Reader
    <select value={shown.broken ?? String(shown.wait ?? '')} disabled={shown.scene === 'real'} onchange={(event) => fail(event.currentTarget.value)}>
      <option value="">Works</option>
      <option value="error">Fails with an error</option>
      <option value="silent">Never answers</option>
      <option value="3">Starts, in 3 seconds</option>
      <option value="always">Always starting</option>
    </select>
  </label>
  <Segments name="Theme" options={themes} value={shown.theme} onpick={(theme) => (shown.theme = theme)} />
  <div>Width <Segments name="Width" options={widths} value={shown.width} onpick={(width) => (shown.width = width)} /></div>
  <div>Height <Segments name="Height" options={heights} value={shown.height ?? 0} onpick={(height) => (shown.height = height || null)} /></div>
  <Segments name={say('settings.style')} options={styles} value={shown.prefs.style} onpick={(style) => ask({ style })} />
  <label>{say('settings.colors')}
    <select value={shown.prefs.colors} onchange={(event) => ask({ colors: event.currentTarget.value as Prefs['colors'] })}>
      {#each COLORS as value (value)}<option {value}>{say(`settings.colors.${value}`)}</option>{/each}
    </select>
  </label>
</header>
<main>
  {#key starts}
    <iframe bind:this={frame} title="FleetStats" src="./frame.html{start}" style:width="{shown.width}px" style:height={shown.height && `${shown.height}px`} {onload}></iframe>
  {/key}
</main>

<style>
  :global(:root) { color-scheme: dark; --bg: #1b1d21; --page: #26292e; --fg: #d6d9de; --muted: #9aa0a8; --hi: #fff; }
  :global(:root.light) { color-scheme: light; --bg: #fff; --page: #e9ebee; --fg: #22262b; --muted: #646b74; --hi: #000; }
  :global(body) { display: flex; flex-direction: column; height: 100vh; margin: 0; background: var(--page); color: var(--fg); font: 13px/20px system-ui, sans-serif; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 9px 14px; }
  label, header > div { display: flex; align-items: center; gap: 6px; color: var(--muted); }
  select { max-width: 140px; padding: 3px 4px; border: 0; border-radius: 7px; background: color-mix(in srgb, var(--fg) 11%, var(--page)); color: var(--fg); font: inherit; }
  select:disabled { opacity: .5; }
  header :global(button) { border: 0; background: none; font: inherit; cursor: pointer; }
  main { flex: 1; min-height: 0; display: flex; overflow: auto; padding: 1px 14px 14px; }
  iframe { flex: none; height: 100%; margin: 0 auto; border: 0; border-radius: 10px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--fg) 18%, var(--page)); }
</style>
