<!-- How a host is connected to over SSH. One that is read already says how that goes, and what can be
     done with it. Else, or when the person asks to change it: a name to choose or to write, a try that
     only the person starts, what came of it, and only then the button that keeps it. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { likeliest, nowOf, offered, testSaid } from '../model/ssh.ts'
  import { label } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import SaidCard from './SaidCard.svelte'
  import type { Setup } from './setup.svelte.ts'

  let { panel, setup }: { panel: Panel; setup: Setup } = $props()

  const machine = $derived(panel.machines.find(({ id }) => id === setup.id) ?? null)
  const name = $derived(machine && label(machine))
  /** How it is, when there is something to say before asking for a name. */
  const now = $derived(setup.id !== null ? nowOf(machine, { now: panel.now, windows: panel.windows, alias: setup.chosen, listed: panel.listed }) : null)
  const title = $derived.by(() => {
    if (name === null) return setup.chosen ?? say(setup.id === null ? 'ssh.title.new' : 'menu.ssh')
    return now ? name : say('ssh.title', { host: name })
  })
  /** Whether a name is asked for. */
  const asks = $derived(!now || (setup.changing && now.change))
  /** The name that what is on screen is about. */
  const alias = $derived(setup.tried ? setup.alias : machine && setup.chosen)
  const aliases = $derived(setup.known?.aliases ?? [])
  const first = $derived(likeliest(machine, aliases))
  const names = $derived(offered(aliases, setup.alias, first, setup.chosen))
  const trying = $derived(setup.tried === 'trying')
  const was = $derived(machine?.ssh?.was)
  const problem = $derived(machine?.ssh?.problem)
  const said = $derived(setup.tried && typeof setup.tried === 'object' ? testSaid(setup.tried, { alias: setup.alias, host: setup.id === null ? null : (name ?? ''), chosen: setup.chosen, was, problem, windows: panel.windows }) : null)
  /** What to say of the names there are, when there is nothing to choose. */
  const without = $derived.by(() => {
    if (setup.lost) return say('ssh.name.failed')
    if (!setup.known) return null
    return aliases.length ? say('ssh.name.noMatch') : say('ssh.name.none')
  })

  /** What came of trying a name takes the place of the names, to be read without going down to it. */
  let came = $state<HTMLElement>()
  let field = $state<HTMLElement>()
  let changer = $state<HTMLElement>()
  /** The button that is pressed goes with the names, so the focus goes to what comes: a screen reader
   *  says it, and Tab is then at what can be done. */
  function test(): void {
    void setup.test()
    if (setup.tried) focus(() => came)
  }
  function change(): void {
    setup.change()
    focus(() => field)
  }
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
    <h1 class={[now && 'cut']}>{title}</h1>
    <p class="muted cut">{alias !== null ? say('ssh.with', { alias }) : say(now?.remove ? 'menu.ssh' : 'ssh.about')}</p>
  </div>
  {#if setup.tried}<button type="button" class="act change" aria-label={say('ssh.name.changeIt')} onclick={change}>{say('ssh.name.change')}</button>
  {:else if now && asks}<button type="button" class="act change" onclick={leave}>{say('ssh.name.leave')}</button>{/if}
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  <div class="came" role="status" tabindex="-1" bind:this={came}>
    {#if trying}
      <section class="card"><h2>{say('ssh.testing', { alias: setup.alias })}</h2><p class="about">{say('ssh.testing.about')}</p></section>
    {:else if said}
      <SaidCard {said}>
        {#if said.save}<button type="button" class={['act', !said.anyway && 'main']} aria-disabled={setup.keeping === 'busy'} onclick={() => finish(setup.save(said.anyway))}>{said.save}</button>{/if}
      </SaidCard>
    {:else if setup.tried === 'lost'}
      <section class="card"><h2>{say('ssh.test.failed')}</h2></section>
    {/if}
    {#if setup.keeping && setup.keeping !== 'busy'}<p class="about">{say(`ssh.save.${setup.keeping}`)}</p>{/if}
  </div>
  {#if setup.tried}
    {#if !trying && (!said?.save || setup.keeping === 'untested')}<button type="button" class="act again" onclick={test}>{say('ssh.test.again')}</button>{/if}
  {:else if now && !asks}
    <SaidCard said={now}>
      {#if now.again}<button type="button" class="act main" onclick={test}>{say('ssh.test.again')}</button>{/if}
      {#if now.remove}
        <div class="acts">
          {#if now.change}<button type="button" class="act" bind:this={changer} onclick={change}>{say('ssh.name.changeIt')}</button>{/if}
          <button type="button" class="act" aria-disabled={setup.keeping === 'busy'} onclick={() => finish(setup.remove())}>{now.remove}</button>
        </div>
      {/if}
    </SaidCard>
  {:else}
    <section class="card">
      <h2><label for="ssh-name">{say('ssh.name')}</label></h2>
      <p class="about">{say(panel.windows ? 'ssh.name.about.windows' : 'ssh.name.about')}</p>
      <input id="ssh-name" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="128" placeholder={say('ssh.name.field')} bind:this={field} value={setup.written} oninput={(event) => setup.write(event.currentTarget.value)} onkeydown={(event) => event.key === 'Enter' && test()} />
      {#if setup.alias && !setup.valid}
        <p class="about">{say(panel.windows ? 'ssh.name.wrong.windows' : 'ssh.name.wrong')}</p>
        <div class="example"><Copyable text={say('ssh.name.example')} /></div>
      {:else if names.length}
        <!-- Radios of the page itself: the arrows go through them, and Tab goes past. -->
        <div class="names-list" role="radiogroup" aria-label={say('ssh.name.list')}>
          {#each names as one (one)}
            <label><input type="radio" name="ssh-alias" value={one} checked={one === setup.alias} onchange={() => setup.write(one)} /><span class="cut">{one}</span>{#if one === first && one !== setup.chosen}<small class="cut">{say('ssh.name.like')}</small>{/if}</label>
          {/each}
        </div>
      {:else if without}
        <p class="about">{without}</p>
      {/if}
      <button type="button" class="act" aria-disabled={!setup.valid} onclick={test}>{say('ssh.test')}</button>
      <p class="about">{say('ssh.test.about')}</p>
      <p class="about">{say('ssh.test.keys')}</p>
    </section>
  {/if}
</main>

<style>
  .card .about { margin-top: 3px; }
  input[type='text'] { margin-top: 9px; }
  input[type='text'] + .about { margin-top: 7px; }
  .example { margin-top: 7px; }
  .names-list { max-height: 201px; margin-top: 6px; overflow: hidden auto; scrollbar-width: thin; }
  .names-list label { display: flex; align-items: center; gap: 9px; min-height: 31px; padding: 3px 9px; border-radius: 9px; cursor: pointer; }
  .names-list label:hover { background: var(--press); }
  .names-list label:has(:checked) { background: var(--track); color: var(--hi); font-weight: 600; }
  .names-list label:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: -2px; }
  .names-list input { flex: none; margin: 0; accent-color: var(--fg); outline: none; }
  .names-list small { margin-left: auto; flex: 0 1 auto; }
  .card > .act { width: 100%; margin-top: 11px; }
  .card > .act + .about { margin-top: 6px; }
  .came { display: grid; gap: 10px; outline: none; }
  /* It takes no room while there is nothing in it, but it is there: a screen reader only says what
     comes into what it had already. */
  .came:not(:has(*)) { position: absolute; }
  .came > .about { padding: 0 6px; }
  .again { background: var(--card); }
  .change { padding: 4px 11px; font-weight: 400; }
  /* All of what came, in the smallest window Orca has. */
  @media (max-height: 420px) { h1 { font-size: 15px; line-height: 19px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .head { padding-top: 8px; padding-bottom: 6px; } }
</style>
