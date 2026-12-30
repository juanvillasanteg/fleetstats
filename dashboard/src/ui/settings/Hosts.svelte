<!-- Every host: how each one is read, its name and what opens from there; and how to add another. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { ordered } from '../../model/fleet.ts'
  import type { Reading } from '../../model/ssh.ts'
  import { say } from '../../text/index.ts'
  import Hint from '../Hint.svelte'
  import Icon from '../Icon.svelte'
  import Menu from '../Menu.svelte'
  import NameField from '../NameField.svelte'
  import { waysOf } from '../options.ts'
  import type { Panel } from '../panel.svelte.ts'
  import Companion from './Companion.svelte'

  let { panel }: { panel: Panel } = $props()
  /** Those whose name is being written: one that was not kept stays there while another is. */
  const naming = new SvelteSet<string>()
  let order: string[] = []
  /** Meanwhile each stays in its place: a row that moves loses the focus. */
  const hosts = $derived.by(() => {
    const placed = naming.size ? ordered(panel.hosts, order) : panel.hosts
    order = placed.map(({ id }) => id)
    return placed
  })
  let list = $state<HTMLElement>()
  function named(id: string, focused: boolean): void {
    naming.delete(id)
    if (focused) void tick().then(() => focusOn(id))
  }
  const focusOn = (id: string): void => list?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] .pen`)?.focus({ preventScroll: true })
  async function showWindows(id: string, on: boolean): Promise<boolean | string> {
    const pressed = document.activeElement
    const done = await panel.showWindows(id, on)
    await tick()
    // Where that Windows is there by itself too, there is nothing to choose any more, and the line goes.
    if (pressed && !pressed.isConnected && document.activeElement === document.body) focusOn(id)
    return done === 'lost' ? say('ssh.test.failed') : done === 'done'
  }
</script>

<section class="card">
  <h2>{say('settings.hosts')}</h2>
  {#if hosts.length}
    <ul class="hosts" bind:this={list}>
      {#each hosts as { id, name, called, own, how, opens, windows } (id)}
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
          {#if windows}
            <Companion {...windows} system="windows" text={say('page.windows')} name={say('windows.of', { host: name })} onpick={(on) => showWindows(id, on)} />
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  <Menu items={waysOf(panel)} at="middle" look="act">{say('add.title')}</Menu>
</section>

{#snippet one(name: string, how: Reading)}<b class="cut" title={name}>{name}</b><small class={[how.red && 'red']}><Hint icon={how.icon} note={how} /></small>{/snippet}

<style>
  .hosts { margin: 4px -7px 0; list-style: none; }
  .hosts li { --side: 7px; min-height: 32px; display: flex; flex-wrap: wrap; align-items: center; }
  .hosts :global(.companion) { flex: 0 0 100%; min-width: 0; }
  .hosts :is(div.one, :global(.pop)) { flex: 1; }
  /* The name gives way first, down to its first letters, and then what is said of the host; a warning never does. */
  .hosts :global(.one) { width: 100%; min-width: 0; min-height: 32px; display: grid; grid-auto-flow: column; grid-template-columns: minmax(42px, 1fr) minmax(0, auto); align-items: center; gap: 9px; padding: 4px 7px; border-radius: 9px; }
  .hosts :global(.one:has(> .red)) { grid-template-columns: minmax(0, 1fr) auto; }
  .hosts div.one { padding-right: 28px; }
  .hosts :global(.refused .about) { margin: 3px 0 4px; }
  .hosts :global(button.one):hover { background: var(--press); }
  .hosts b { font-weight: 500; }
  .hosts small { min-width: 0; display: flex; }
  .card > :global(.pop > .act) { width: 100%; margin-top: 6px; }
</style>
