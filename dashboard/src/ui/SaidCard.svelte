<!-- What happened with a connection over SSH: what it is, what to write in a terminal when that helps and what
     to look at first, each in a line. What explains it opens under that, and what can be done here goes last. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Said } from '../model/ssh.ts'
  import { say } from '../text/index.ts'
  import Copyable from './Copyable.svelte'
  import Fit from './Fit.svelte'
  import Icon from './Icon.svelte'
  import Lead from './Lead.svelte'
  import Lines from './Lines.svelte'
  import SizeOf from './SizeOf.svelte'

  let { said, children }: { said: Said; children?: Snippet } = $props()

  /** That of what is said now: another thing begins closed. */
  let opened = $state<string | null>(null)
  const open = $derived(opened === said.title)
  const id = $props.id()

  /** One with options is seen whole: the person is going to run it. But one that comes once what is under it is being
   *  read, and not while the sheet comes up, takes the room that there was for it and no more. */
  const COMES_UP_MS = 300
  let late = $state(false)
  const missing = $derived(said.missing !== null)
  $effect(() => {
    if (!missing) return
    const timer = setTimeout(() => (late = true), COMES_UP_MS)
    return () => clearTimeout(timer)
  })
</script>

<section class="card said">
  <Lead icon={said.icon} title={said.title} spoken={said.spoken} aside={said.aside} tone={said.tone}>
    {#if said.size}<SizeOf size={said.size} />{/if}
    {#if said.note}<span class="muted">{said.note}</span>{:else if missing}<span aria-hidden="true">&nbsp;</span>{/if}
  </Lead>
  {#if said.both.length}
    <dl>
      {#each said.both as { name, size }, i (i)}
        <div><dt>{name}</dt><dd>{#if size}<SizeOf {size} />{:else}<span class="muted">{say('ssh.other.unknown')}</span>{/if}</dd></div>
      {/each}
    </dl>
  {/if}
  {#each said.text as text (text)}<p class="prose">{text}</p>{/each}
  {#if said.command}<Copyable text={said.command} whole={!late && said.command.includes(' -')} />{:else if missing}<p class="room">{said.missing}</p>{/if}
  {#if said.look.length}<Lines lines={said.look} />{/if}
  {#if said.more.length}
    <div>
      <button type="button" class="opens" aria-expanded={open} aria-controls={id} onclick={() => (opened = open ? null : said.title)}>{say('ssh.more')}<Icon name="down" size={13} /></button>
      <Fit><div class="more" {id} hidden={!open}>{#each said.more as text (text)}<p class="prose">{text}</p>{/each}</div></Fit>
    </div>
  {/if}
  {#if said.next}<p class="about">{said.next}</p>{/if}
  {@render children?.()}
</section>

<style>
  .said { --gap: 9px; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--gap); }
  .said > :global(:is(.act, .acts)) { margin-top: 2px; }
  .prose { line-height: 18px; color: color-mix(in srgb, var(--muted) 45%, var(--fg)); text-wrap: pretty; overflow-wrap: anywhere; }
  /* As high as a command in one line. */
  .room { height: 32px; padding: 0 11px; border-radius: 9px; font-size: 11px; line-height: 32px; color: var(--muted); background: var(--track); }
  /* Side by side where both fit: they are there to be compared. */
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 8px; margin: 0; }
  dl > div { min-width: 0; padding: 7px 11px 8px; border-radius: 9px; background: var(--track); }
  dt { font-weight: 600; overflow-wrap: anywhere; }
  dd { margin: 1px 0 0; }
  .opens { display: flex; align-items: center; gap: 4px; margin: -2px -4px; padding: 2px 4px; border-radius: 7px; color: var(--muted); }
  .opens:hover { color: var(--fg); }
  .more { display: grid; gap: 5px; padding-top: var(--gap); }
  @media (max-height: 420px) { .said { --gap: 6px; padding-top: 9px; padding-bottom: 9px; } }
</style>
