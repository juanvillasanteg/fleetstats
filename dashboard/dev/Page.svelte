<!-- The page to try the panel in a browser: `npm run dev:panel`, then http://127.0.0.1:4196/dev/.
     A bar to choose what is shown, all of it in the address (address.ts), and the panel in a frame
     of the size it has in Orca, so that neither has the other's styles. Only for development:
     nothing of it is in dashboard/dist. -->
<script lang="ts">
  import { COLORS, STYLES, type Prefs } from '../src/data/prefs.ts'
  import type { Part } from '../src/model/host.ts'
  import { SECTIONS } from '../src/model/settings.ts'
  import { capital, say } from '../src/text/index.ts'
  import Segments from '../src/ui/Segments.svelte'
  import { AS_THEY_COME, turnedIn, WSL_STATES, type WslIs } from './samples.ts'
  import { TRIES } from './fake-orca.ts'
  import { HEIGHTS, OVER, readAddress, WIDTHS, writeAddress, type Address } from './address.ts'
  import type { StatusBarView } from '../../src/status-bar.ts'
  import Icon from '../src/ui/Icon.svelte'
  import type { Asked, InBar, Told } from './frame.svelte.ts'

  const SCENES: Record<Address['scene'], string> = {
    real: 'This computer, for real',
    three: 'Laptop, WSL, workstation',
    desk: 'Laptop, Mac, workstation',
    one: 'One Mac',
    macs: 'Three Macs',
    laptops: 'Laptops',
    gpus: 'With several GPUs',
    batteries: 'Batteries',
    limit: 'At their limit',
    disks: 'With disks nearly full',
    wsl: 'WSL, with its Windows and without',
    computers: 'Computers with two systems',
    windows: 'The Windows of a WSL over SSH',
    wsls: 'This Windows and its two WSLs',
    lines: 'Ten, each in one line',
    linux: 'Windows and two Linux',
    sparse: 'With little to show',
    ten: 'Ten, of every kind',
    odd: 'With something odd',
    ssh: 'Over SSH, well and badly',
    basic: 'With only what Orca tells',
    restarted: 'Just started',
    full: 'Ten, with everything',
    none: 'None'
  }
  const themes = [{ value: 'dark', text: 'Dark' }, { value: 'light', text: 'Light' }] as const
  const widths = WIDTHS.map((value) => ({ value: value as number, text: String(value), label: `${value} px wide` }))
  const heights = [...HEIGHTS.map((value) => ({ value: value as number, text: String(value), label: `${value} px high` })), { value: 0, text: 'Full', label: 'Full height' }]
  const styles = STYLES.map((value) => ({ value, text: say(`settings.style.${value}`) }))

  const shown = $state(readAddress(location.search))
  /** Where the frame starts. Only other hosts or another reader start it again: the rest it is told. */
  let start = $state(writeAddress(readAddress(location.search)))
  let frame: HTMLIFrameElement | undefined = $state()
  let hosts: Told['hosts'] = $state.raw([])
  let item: StatusBarView = $state.raw({ visible: false })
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
    } else frame?.contentWindow?.postMessage({ theme: shown.theme, background: shown.background, prefs } satisfies Asked, location.origin)
  }
  function onload(): void {
    const prefs = waiting ?? {}
    waiting = null
    ask(prefs)
  }
  function onmessage({ origin, source, data }: MessageEvent<Told | InBar>): void {
    if (origin !== location.origin || source !== frame?.contentWindow) return
    if ('item' in data) return void (item = data.item)
    shown.prefs = { ...data.prefs, ...waiting }
    shown.settings = data.settings
    hosts = data.hosts
  }

  function restart(): void {
    hosts = []
    waiting = {}
    start = writeAddress(shown)
  }
  function gather(scene: Address['scene']): void {
    shown.scene = scene
    shown.wsls = null
    if (scene === 'real') shown.broken = shown.wait = undefined
    Object.assign(shown.prefs, { page: null, panel: null, order: [], turned: turnedIn(scene) } satisfies Partial<Prefs>)
    restart()
  }
  const wsls = $derived(shown.wsls ?? AS_THEY_COME)
  function rest(which: number, is: WslIs): void {
    shown.wsls = wsls.map((one, i) => (i === which ? is : one))
    restart()
  }
  function fail(how: string): void {
    shown.broken = how === 'error' || how === 'silent' ? how : undefined
    shown.wait = how === 'always' ? how : Number(how) || undefined
    restart()
  }
  /** What is over the page: the settings or one of their sections, how to add a computer with Orca or see more of it with the plugin, or
   *  connecting over SSH, with what comes of it. */
  function lay(what: string): void {
    shown.over = OVER.find((one) => one === what) ?? (what ? 'ssh' : null)
    shown.try = TRIES.find((one) => one === what) ?? null
    if (shown.over !== 'ssh') shown.write = null
    // How the host that is open is connected to; this computer has nothing to connect to.
    if (shown.over === 'ssh' && shown.prefs.page === 'local') shown.prefs.page = null
    restart()
  }
  function visit(id: string): void {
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
  {#if shown.scene === 'wsls'}
    {#each ['Ubuntu', 'Debian'] as name, i (name)}
      <label>{name}
        <select value={wsls[i]} onchange={(event) => rest(i, event.currentTarget.value as WslIs)}>
          {#each WSL_STATES as is (is)}<option value={is}>{is}</option>{/each}
        </select>
      </label>
    {/each}
  {/if}
  <label>Page
    <select value={host} disabled={!hosts.length} onchange={(event) => visit(event.currentTarget.value)}>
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
  <label>Over it
    <select value={shown.try ?? shown.over ?? ''} disabled={shown.scene === 'real'} onchange={(event) => lay(event.currentTarget.value)}>
      <option value="">Nothing</option>
      <option value="settings">Settings</option>
      {#each SECTIONS as section (section)}<option value={section}>Settings: {say(`settings.${section}`)}</option>{/each}
      <option value="add">With Orca, or the plugin</option>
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
  <Segments name="Theme" options={themes} value={shown.theme} onpick={(theme) => Object.assign(shown, { theme, background: null })} />
  <div>Width <Segments name="Width" options={widths} value={shown.width} onpick={(width) => (shown.width = width)} /></div>
  <div>Height <Segments name="Height" options={heights} value={shown.height ?? 0} onpick={(height) => (shown.height = height || null)} /></div>
  <Segments name={say('settings.style')} options={styles} value={shown.prefs.style} onpick={(style) => ask({ style })} />
  <label>{say('settings.colors')}
    <select value={shown.prefs.colors} onchange={(event) => ask({ colors: event.currentTarget.value as Prefs['colors'] })}>
      {#each COLORS as value (value)}<option {value}>{capital(say(`settings.colors.${value}`))}</option>{/each}
    </select>
  </label>
</header>
<main>
  {#key start}
    <iframe bind:this={frame} title="FleetStats" src="./frame.html{start}" style:width="{shown.width}px" style:height={shown.height && `${shown.height}px`} {onload}></iframe>
  {/key}
</main>
<!-- As in Orca, which has its own things there too. -->
<footer>{#if item.visible}<span class={item.tone} title={item.tooltip}><Icon name="gauge" />{item.text}</span>{/if}</footer>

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
  footer { flex: none; height: 26px; display: flex; justify-content: flex-end; padding: 0 14px; border-top: 1px solid color-mix(in srgb, var(--fg) 14%, var(--page)); font-size: 12px; line-height: 25px; }
  footer span { display: flex; align-items: center; gap: 6px; }
  .warning { color: #e08c00; }
  .danger { color: #e5484d; }
  iframe { flex: none; height: 100%; margin: 0 auto; border: 0; border-radius: 10px; box-shadow: 0 0 0 1px color-mix(in srgb, var(--fg) 18%, var(--page)); }
</style>
