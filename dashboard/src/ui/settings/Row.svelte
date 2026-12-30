<!-- A row of the settings: what it is of and, at its end, what is chosen now or what chooses it. Where there is no room
     for both, that goes under its name, and nothing is cut. With `onclick` all of it is a button. -->
<script lang="ts" module>
  import type { Note } from '../../model/view.ts'
  import type { IconName } from '../icons.ts'
  /** What there is to know of a setting: what it costs, or why it cannot be changed now. */
  export type Aside = Note & { icon: IconName }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import { say } from '../../text/index.ts'
  import Hint from '../Hint.svelte'
  import Icon from '../Icon.svelte'

  type Props = {
    /** In a list of the same thing there is none. */
    icon?: IconName
    /** Without it there is only what chooses it, as while something is written there. */
    title?: string
    /** Beside its name, in small, or under it where it does not fit. */
    aside?: Aside | null
    /** What is chosen now, a few words for each thing. */
    now?: readonly string[]
    /** What chooses it. */
    children?: Snippet
    onclick?: () => void
    /** It opens a page of its own. */
    opens?: boolean
  }
  let { icon, title, aside, now = [], children, onclick, opens = false }: Props = $props()
  const said = $derived(now.map((text, i) => (i < now.length - 1 ? `${text}${say('settings.now.next')}` : text)))
</script>

{#snippet chosen()}<span class="now" title={said.join(' ')}>{#each said as text, i (i)}{' '}<span class="cut">{text}</span>{/each}</span>{/snippet}
{#snippet row()}
  {#if icon}<Icon name={icon} size={16} />{/if}
  <span class="both">
    {#if title}<span class="what"><b>{title}</b>{#if aside}<small><Hint icon={aside.icon} note={aside} /></small>{/if}</span>{/if}
    <!-- The name of a host is cut only where it does not fit in a line of its own. -->
    {#if now.length && children}<span class="end">{@render chosen()}{@render children()}</span>{:else if now.length}{@render chosen()}{:else}{@render children?.()}{/if}
  </span>
  {#if opens}<Icon name="right" size={12} />{/if}
{/snippet}

{#if onclick}<button type="button" class="row link" {onclick}>{@render row()}</button>{:else}<div class="row">{@render row()}</div>{/if}

<style>
  .row { width: 100%; min-height: 43px; padding: 4px var(--side); display: flex; align-items: center; gap: 12px; }
  .row > :global(.icon) { color: var(--muted); }
  button.row:focus-visible { outline-offset: -3px; border-radius: 15px; }
  /* What is said under a field leaves the icon beside it. */
  .row:has(:global(.refused)) { align-items: flex-start; padding-block: 7px; }
  .row:has(:global(.refused)) > :global(.icon) { margin-top: 6px; }
  .row :global(.refused .about) { margin-top: 5px; }
  .both { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 1px 12px; }
  /* Its words go to more lines before what is at the end goes under it. */
  .what { flex: 1 1 74px; max-width: 100%; display: flex; flex-wrap: wrap; align-items: center; column-gap: 9px; }
  .what b { font-size: 14px; line-height: 18px; font-weight: 500; text-wrap: balance; }
  /* What is beside its name keeps to one line while it can, and what is at the end goes under it before that. */
  .what small { display: flex; width: max-content; max-width: 100%; }
  .what small :global(.cut) { white-space: normal; }
  .now { max-width: 100%; display: flex; flex-wrap: wrap; column-gap: 4px; color: var(--muted); }
  .now > .cut { max-width: 100%; }
  /* What changes it is beside it, wherever that goes. */
  .end { max-width: 100%; display: flex; align-items: center; gap: 4px; }
  .end > .now { min-width: 0; }
  /* Nothing is under it, so it is whole in more lines. */
  .end .cut { white-space: normal; overflow-wrap: anywhere; }
  .both > :global(:not(.what, .now, .end)) { margin: 2px 0 2px auto; }
  @media (max-width: 350px) { .row { gap: 10px; } .both { column-gap: 10px; } }
</style>
