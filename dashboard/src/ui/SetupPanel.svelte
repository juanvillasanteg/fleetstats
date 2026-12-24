<!-- How a host is connected to over SSH: a name to choose or to write, a try that only the person
     starts, what came of it, and only then the button that keeps it. -->
<script lang="ts">
  import { likeliest, offered, nextTry, problemSaid, testSaid } from '../model/ssh.ts'
  import { label } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  import SaidCard from './SaidCard.svelte'
  import type { Setup } from './setup.svelte.ts'

  let { panel, setup }: { panel: Panel; setup: Setup } = $props()

  const machine = $derived(panel.machines.find(({ id }) => id === setup.id) ?? null)
  const name = $derived(machine && label(machine))
  const aliases = $derived(setup.known?.aliases ?? [])
  const first = $derived(likeliest(machine, aliases))
  const names = $derived(offered(aliases, setup.alias.trim(), first))
  const trying = $derived(setup.tried === 'trying')
  const said = $derived(setup.tried && typeof setup.tried === 'object' ? testSaid(setup.tried, setup.alias.trim(), setup.id === null ? null : (name ?? '')) : null)
  const trouble = $derived(setup.chosen !== null && machine?.ssh?.problem ? problemSaid(machine.ssh.problem, setup.chosen) : null)
  /** What to say of the names there are, when there is nothing to choose. */
  const without = $derived.by(() => {
    if (setup.lost) return say('ssh.name.failed')
    if (!setup.known) return null
    return aliases.length ? say('ssh.name.noMatch') : say('ssh.name.none')
  })

  async function save(anyway: boolean): Promise<void> {
    if (await setup.save(anyway)) panel.back()
  }
  async function remove(): Promise<void> {
    if (await setup.remove()) panel.back()
  }
  /** What came is where the eye is, however short the panel. */
  const inSight = (node: HTMLElement): void => node.scrollIntoView({ block: 'nearest' })
</script>

<header class="head">
  <div class="names">
    <h1>{name === null ? say('ssh.title.new') : say('ssh.title', { host: name })}</h1>
    <p class="muted cut">{say('ssh.about')}</p>
  </div>
  <button type="button" class="round" data-first aria-label={say('nav.close')} onclick={() => panel.back()}><Icon name="close" /></button>
</header>
<main class="scroll">
  {#if setup.chosen !== null}
    {#if trouble}
      <SaidCard said={trouble}>
        {#if nextTry(machine!, panel.now)}<p class="about">{nextTry(machine!, panel.now)}</p>{/if}
      </SaidCard>
    {/if}
    <section class="card">
      <h2 class="wide">{say('ssh.now', { alias: setup.chosen })}</h2>
      {#if !machine}<p class="about">{say('ssh.now.gone')}</p>{/if}
      <button type="button" class="act" aria-disabled={setup.keeping === 'busy'} onclick={remove}>{say(!machine || machine.ssh?.only ? 'ssh.remove.only' : 'ssh.remove')}</button>
    </section>
  {/if}
  <section class="card">
    <h2 class="wide"><label for="ssh-name">{say(setup.chosen === null ? 'ssh.name' : 'ssh.name.other')}</label></h2>
    <p class="about">{say('ssh.name.about')}</p>
    <input id="ssh-name" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="128" placeholder={say('ssh.name.field')} value={setup.alias} oninput={(event) => setup.write(event.currentTarget.value)} onkeydown={(event) => event.key === 'Enter' && void setup.test()} />
    {#if setup.alias.trim() && !setup.valid}
      <p class="about">{say('ssh.name.wrong')}</p>
    {:else if names.length}
      <!-- Radios of the page itself: the arrows go through them, and Tab goes past. -->
      <div class="names-list" role="radiogroup" aria-label={say('ssh.name.list')}>
        {#each names as alias (alias)}
          <label><input type="radio" name="ssh-alias" value={alias} checked={alias === setup.alias} onchange={() => setup.write(alias)} /><span class="cut">{alias}</span>{#if alias === first && name}<small class="cut">{say('ssh.name.like', { host: name })}</small>{/if}</label>
        {/each}
      </div>
    {:else if without}
      <p class="about">{without}</p>
    {/if}
    <button type="button" class="act" aria-disabled={!setup.valid || trying} onclick={() => setup.test()}>{trying ? say('ssh.testing', { alias: setup.alias.trim() }) : say(setup.tried ? 'ssh.test.again' : 'ssh.test')}</button>
    <p class="about">{say('ssh.test.about')}</p>
  </section>
  <div class="came" role="status">
    {#if said}
      {#key setup.tried}
        <div {@attach inSight}>
          <SaidCard {said}>
            {#if said.save}<button type="button" class={['act', !said.anyway && 'main']} aria-disabled={setup.keeping === 'busy'} onclick={() => save(said.anyway)}>{said.save}</button>{/if}
          </SaidCard>
        </div>
      {/key}
    {:else if setup.tried === 'lost'}
      <p class="about" {@attach inSight}>{say('ssh.test.failed')}</p>
    {/if}
    {#if setup.keeping === 'failed'}<p class="about" {@attach inSight}>{say('ssh.save.failed')}</p>{/if}
  </div>
</main>

<style>
  .wide { min-height: 0; }
  .card .about { margin-top: 3px; }
  input[type='text'] { margin-top: 9px; }
  .names-list { max-height: 201px; margin-top: 6px; overflow: hidden auto; scrollbar-width: thin; }
  .names-list label { display: flex; align-items: center; gap: 9px; min-height: 31px; padding: 3px 9px; border-radius: 9px; cursor: pointer; }
  .names-list label:hover { background: var(--press); }
  .names-list label:has(:checked) { background: var(--track); color: var(--hi); font-weight: 600; }
  .names-list label:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: -2px; }
  .names-list input { flex: none; margin: 0; accent-color: var(--fg); outline: none; }
  .names-list small { margin-left: auto; flex: 0 1 auto; }
  .act { display: block; width: 100%; margin-top: 11px; }
  .card .act + .about { margin-top: 6px; }
  .came { display: grid; gap: 10px; }
  .came:empty { display: none; }
  .came .act { margin-top: 4px; }
  .came > .about { padding: 0 6px; }
</style>
