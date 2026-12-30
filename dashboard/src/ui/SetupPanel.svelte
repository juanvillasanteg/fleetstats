<!-- How a host is connected to over SSH. One that is read already says how that goes, and what can be
     done with it. Else, or when the person asks to change it: a new one to write or a name of their
     configuration to choose, a try that only the person starts, what came of it, and only then the button
     that keeps it. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { TEXT_LIMITS } from '../../../src/bounds.ts'
  import { addressOf } from '../../../src/ssh-to.ts'
  import type { Fields } from '../model/connect.ts'
  import { chosenName, likeliest, nowOf, offered, testSaid } from '../model/ssh.ts'
  import { label } from '../model/fleet.ts'
  import { offersWindows } from '../model/windows.ts'
  import { say } from '../text/index.ts'
  import Fit from './Fit.svelte'
  import Hint from './Hint.svelte'
  import Icon from './Icon.svelte'
  import Lead from './Lead.svelte'
  import { onOff } from './options.ts'
  import type { Panel } from './panel.svelte.ts'
  import SaidCard from './SaidCard.svelte'
  import Segments from './Segments.svelte'
  import type { Setup } from './setup.svelte.ts'
  import SystemIcon from './SystemIcon.svelte'

  let { panel, setup }: { panel: Panel; setup: Setup } = $props()

  const machine = $derived(panel.machines.find(({ id }) => id === setup.id) ?? null)
  /** How it is, when there is something to say before asking how to connect to it. */
  const now = $derived(setup.id !== null ? nowOf(machine, { now: panel.now, windows: panel.windows, to: setup.chosen, asking: !setup.known && !setup.lost, listed: panel.listed }) : null)
  const title = $derived(machine ? label(machine) : setup.chosen ? chosenName(setup.chosen) : say(setup.id === null ? 'ssh.title.new' : 'menu.ssh'))
  /** Whether that is asked. */
  const asks = $derived(!now || (setup.changing && now.change))
  /** What is on screen is about this way to connect. */
  const at = $derived(setup.tried ? setup.to : machine && setup.chosen)
  const aliases = $derived(setup.known?.aliases ?? [])
  const first = $derived(likeliest(machine, aliases))
  const picked = $derived(setup.searched.trim())
  const names = $derived(offered(aliases, picked, first))
  const said = $derived(setup.to && setup.tried ? testSaid(setup.tried, { to: setup.to, machine, isNew: setup.id === null, chosen: setup.chosen, windows: panel.windows }) : null)
  const offers = $derived(offersWindows(setup.tried, setup.chosen, panel.machines))
  /** What to say of the names there are, when there is nothing to choose. */
  const without = $derived.by(() => {
    if (setup.lost) return say('ssh.name.failed')
    if (!setup.known) return null
    return aliases.length ? say('ssh.name.noMatch') : say('ssh.name.none')
  })

  /** What came of trying takes the place of what is asked, to be read without going down to it. */
  let came = $state<HTMLElement>()
  let form = $state<HTMLElement>()
  let changer = $state<HTMLElement>()
  /** The button that is pressed goes with the rest, so the focus goes to what comes: a screen reader
   *  says it, and Tab is then at what can be done. When something is wrong, to where that is. */
  function test(): void {
    void setup.test()
    focus(() => (setup.tried ? came : (form?.querySelector<HTMLElement>('[aria-invalid=true]') ?? field())))
  }
  /** Where the first thing is written. */
  const field = (): HTMLElement | undefined => form?.querySelector<HTMLElement>('input[type=text]') ?? undefined
  function change(): void {
    setup.change()
    focus(field)
  }
  /** It came whole, and not a letter at a time. */
  const isPasted = (event: Event): boolean => event instanceof InputEvent && /^insertFrom(?:Paste|Drop)$/.test(event.inputType)
  function write(field: keyof Fields, event: Event & { currentTarget: HTMLInputElement }): void {
    const input = event.currentTarget
    setup.write(field, input.value, isPasted(event))
    // What is pasted can come to what there was before, which Svelte takes for nothing to do.
    input.value = setup.fields[field]
  }
  /** In some languages Enter also accepts a word that is being composed. */
  const enter = (event: KeyboardEvent): unknown => event.key === 'Enter' && !event.isComposing && test()
  function leave(): void {
    setup.leave()
    focus(() => changer)
  }
  function focus(what: () => HTMLElement | undefined): void {
    void tick().then(() => what()?.focus({ preventScroll: true }))
  }
  async function finish(done: Promise<boolean>): Promise<void> {
    const own = setup
    if (await done) panel.finish(own)
  }
</script>

<header class="head">
  <div class="names">
    <!-- A name and an address are in one line each, however long they are. -->
    <h1 class="cut">{title}</h1>
    <Fit>
      <p class="muted over">
        <Icon name="terminal" size={12} />
        {#if at}<span class="spoken">{say('ssh.with', { address: addressOf(at) })}</span><span class="cut" aria-hidden="true">{addressOf(at)}</span>
        {:else}<span>{say(now?.remove ? 'menu.ssh' : 'ssh.about')}</span>{/if}
      </p>
    </Fit>
  </div>
  {#if setup.tried}<button type="button" class="act change" aria-label={say('ssh.name.changeIt')} onclick={change}>{say('ssh.name.change')}</button>
  {:else if now && asks}<button type="button" class="act change" onclick={leave}>{say('ssh.name.leave')}</button>{/if}
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  <Fit class="stack">
    <div class="came" role="status" tabindex="-1" bind:this={came}>
      {#if said}
        <SaidCard {said}>
          {#if offers}
            <div class="too">
              <span aria-hidden="true"><SystemIcon system="windows" size={17} /></span>
              <span class="what"><b>{say('windows.show.too')}</b><small class="muted">{say('windows.cost')}</small></span>
              <Segments small name={say('windows.show.too')} options={onOff()} value={setup.windowsToo} onpick={(on) => (setup.windowsToo = on)} />
            </div>
          {/if}
          {#if said.save}<button type="button" class={['act', !said.anyway && 'main']} aria-disabled={setup.keeping === 'busy'} onclick={() => finish(setup.save(said.anyway))}>{said.save}</button>{/if}
        </SaidCard>
      {/if}
      {#if setup.keeping && setup.keeping !== 'busy'}<p class="about">{say(`ssh.save.${setup.keeping}`)}</p>{/if}
    </div>
    {#if setup.tried}
      {#if setup.tried !== 'trying' && (!said?.save || setup.keeping === 'untested')}<button type="button" class="act again" onclick={test}>{say('ssh.test.again')}</button>{/if}
    {:else if now && !asks}
      <SaidCard said={now}>
        {#if now.again}<button type="button" class={['act', setup.chosen && 'main']} aria-disabled={!setup.chosen} onclick={() => setup.chosen && test()}>{say('ssh.test.again')}</button>{/if}
        {#if now.remove}
          <div class="acts">
            {#if now.change}<button type="button" class="act" bind:this={changer} onclick={change}>{say('ssh.name.changeIt')}</button>{/if}
            <button type="button" class="act" aria-disabled={setup.keeping === 'busy'} onclick={() => finish(setup.remove())}>{now.remove}</button>
          </div>
        {/if}
      </SaidCard>
    {:else if setup.tab}
      <section class="card form" bind:this={form}>
        <Segments name={say('ssh.tabs')} options={[{ value: 'new', text: say('ssh.tab.new') }, { value: 'config', text: say('ssh.tab.config') }]} value={setup.tab} onpick={(tab) => setup.show(tab)} />
        <Fit>
          {#if setup.tab === 'new'}
            {@render written('address')}
            <div class="two">
              {@render written('user')}
              {@render written('port')}
            </div>
            {@render written('key', true)}
            {#if setup.id === null}{@render written('called', true, setup.to ? addressOf(setup.to) : undefined)}{/if}
          {:else}
            <input type="text" aria-label={say('ssh.name.search')} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="128" placeholder={say('ssh.name.search')} value={setup.searched} oninput={(event) => setup.search(event.currentTarget.value)} onkeydown={enter} />
            {#if names.length}
              <!-- Radios of the page itself: the arrows go through them, and Tab goes past. -->
              <div class="names-list" role="radiogroup" aria-label={say('ssh.name.list')}>
                {#each names as one (one)}
                  <label><input type="radio" name="ssh-alias" value={one} checked={one === picked} onchange={() => setup.search(one)} /><span class="cut">{one}</span>{#if one === first && one !== setup.chosen?.alias}<small class="cut">{say('ssh.name.like')}</small>{/if}</label>
                {/each}
              </div>
            {:else if without}
              <p class="about">{without}</p>
            {/if}
          {/if}
        </Fit>
        <button type="button" class={['act', setup.to && 'main']} aria-disabled={!setup.to} onclick={test}>{say('ssh.test')}</button>
        <p class="about keys"><Hint icon="security" note={{ text: say('ssh.keys'), why: '' }} /></p>
      </section>
    {:else if setup.known || setup.lost}
      <section class="card"><Lead icon="warning" title={say('ssh.lost')}><span class="muted">{say('ssh.lost.about')}</span></Lead></section>
    {/if}
  </Fit>
</main>

<!-- When the sheet closes, the field that had the focus is left once there is no `setup`. -->
{#snippet written(field: keyof Fields, optional = false, instead: string = say(`ssh.new.${field}.example`))}
  {const wrong = $derived(setup.left.has(field) ? setup.wrong[field] : undefined)}
  <div class="field">
    <label for="ssh-{field}">{say(`ssh.new.${field}`)}{#if optional}<small>{say('ssh.new.optional')}</small>{/if}</label>
    <input id="ssh-{field}" type="text" inputmode={field === 'port' ? 'numeric' : undefined} autocomplete="off" autocapitalize="off" spellcheck="false" maxlength={field === 'called' ? TEXT_LIMITS.label : undefined} placeholder={instead} aria-invalid={wrong !== undefined} aria-describedby={wrong && `ssh-${field}-wrong`} value={setup.fields[field]} oninput={(event) => write(field, event)} onblur={() => setup?.leaveField(field)} onkeydown={enter} />
    <Fit>{#if wrong}<p class="wrong" id="ssh-{field}-wrong">{wrong}</p>{/if}</Fit>
  </div>
{/snippet}

<style>
  /* What comes after the two tabs. */
  .form > :global(.fit) { margin-top: 12px; }
  .field { min-width: 0; }
  .two, .two ~ .field { margin-top: 10px; }
  .field label { display: flex; align-items: baseline; gap: 5px; margin-bottom: 4px; font-weight: 600; }
  .field small { font-weight: 400; }
  .wrong { margin-top: 4px; font-size: 11px; line-height: 15px; overflow-wrap: anywhere; }
  /* Each says what is wrong with it under itself, and the other stays where it is. */
  .two { display: grid; grid-template-columns: minmax(0, 1fr) 84px; gap: 10px; }
  input + .about { margin-top: 7px; }
  .names-list { max-height: 201px; margin-top: 6px; overflow: hidden auto; scrollbar-width: thin; }
  .names-list label { display: flex; align-items: center; gap: 9px; min-height: 31px; padding: 3px 9px; border-radius: 9px; cursor: pointer; }
  .names-list label:hover { background: var(--press); }
  .names-list label:has(:checked) { background: var(--track); color: var(--hi); font-weight: 600; }
  .names-list label:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: -2px; }
  .names-list input { flex: none; margin: 0; accent-color: var(--fg); outline: none; }
  .names-list small { margin-left: auto; flex: 0 1 auto; }
  .card > .act { width: 100%; margin-top: 11px; }
  .keys { display: flex; justify-content: center; margin-top: 8px; }
  .over { display: flex; gap: 5px; text-wrap: pretty; }
  .over > :global(.icon) { margin-top: 1.5px; }
  .came > .about { margin-top: 3px; padding: 0 6px; }
  .again { background: var(--card); }
  /* Under a rule from side to side of the card: it is another host, that comes with this one. */
  .too { display: flex; align-items: center; gap: 10px; margin: 2px calc(-1 * var(--side)) 0; padding: 11px var(--side) 0; border-top: 1px solid var(--hair); }
  .what { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .what > * { line-height: 16px; text-wrap: pretty; }
  .change { padding: 4px 11px; font-weight: 400; }
  /* All of what came, in the smallest window Orca has. */
  @media (max-height: 420px) { h1 { font-size: 15px; line-height: 19px; } .head { padding-top: 8px; padding-bottom: 6px; } }
</style>
