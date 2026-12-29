<!-- A choice between a few short options, all in sight. -->
<script lang="ts" module>
  export type Option<T> = { value: T; text: string; /** The same for a screen reader, where the text says too little by itself. */ label?: string; /** For whoever points at it, and for a screen reader. */ why?: string | undefined }
</script>

<script lang="ts" generics="T extends string | number | boolean">
  import { say } from '../text/index.ts'
  type Props = { name: string; /** Without them it goes on and off. */ options?: readonly Option<T>[] | undefined; /** Null while it is not known. */ value: T | null; onpick: (value: T) => void; /** In the title of a card. */ small?: boolean; disabled?: boolean }
  let { name, options = [{ value: false as T, text: say('settings.off') }, { value: true as T, text: say('settings.on') }], value, onpick, small = false, disabled = false }: Props = $props()
</script>

<div class={['segments', small && 'small']} role="group" aria-label={name}>
  {#each options as option (option.value)}
    <button type="button" {disabled} aria-pressed={option.value === value} aria-label={option.label} title={option.why} data-text={option.text} onclick={() => onpick(option.value)}>{option.text}</button>
  {/each}
</div>

<style>
  .segments { flex: none; display: flex; padding: 2px; border-radius: 9px; background: color-mix(in srgb, var(--fg) 11%, var(--page)); }
  button { flex: 1; padding: 2px 6px; border-radius: 7px; text-align: center; line-height: 20px; white-space: nowrap; color: color-mix(in srgb, var(--muted) 55%, var(--fg)); }
  button:hover:enabled { color: var(--fg); }
  button:disabled { cursor: default; }
  button[aria-pressed='true'] { background: color-mix(in srgb, var(--fg) 26%, var(--bg)); color: var(--hi); font-weight: 600; }
  :global(.light) button[aria-pressed='true'] { background: var(--bg); box-shadow: 0 1px 2px rgb(0 0 0 / .16); }
  /* Each is as wide as when it is chosen, in bold, so that choosing moves none of them. */
  .segments:not(.small) button::after { content: attr(data-text); display: block; height: 0; overflow: hidden; visibility: hidden; font-weight: 600; }
  /* In a row with no room for all of it, the space at the sides of each word gives way. */
  .small { --side: 9px; flex: 0 1000 auto; margin: -3px 0; background: var(--track); }
  .small button { flex: 0 1 auto; display: grid; grid-template-columns: minmax(1px, var(--side)) auto minmax(1px, var(--side)); padding: 1px 0; font-size: 11px; line-height: 18px; }
  .small button::before, .small button::after { content: ''; }
  @media (max-width: 350px) { button { font-size: 11px; } }
  /* What is left goes to all alike, and not to the shortest first. */
  @media (max-width: 270px) { button { flex: 1 1 auto; padding: 2px 3px; } .small { --side: 6px; } }
</style>
