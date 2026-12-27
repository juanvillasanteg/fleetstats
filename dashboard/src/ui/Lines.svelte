<!-- What to look at, or to do one after another: a line for each, with its icon or with its number. -->
<script lang="ts">
  import type { Line } from '../model/view.ts'
  import Icon from './Icon.svelte'
  let { lines }: { lines: readonly Line[] } = $props()
</script>

<!-- Safari takes a list with no marks for no list. -->
<svelte:element this={lines.every(({ icon }) => icon) ? 'ul' : 'ol'} class="look" role="list">
  {#each lines as { icon, text, answer }, i (i)}
    <li>{#if icon}<Icon name={icon} size={15} />{:else}<span class="number">{i + 1}</span>{/if}<span>{#if answer}<b>{text}</b> <span class="answer">{answer}</span>{:else}{text}{/if}</span></li>
  {/each}
</svelte:element>

<style>
  .look { display: grid; gap: 7px; margin: 0; padding: 0; list-style: none; }
  li { display: flex; gap: 9px; line-height: 18px; text-wrap: pretty; }
  li > :last-child { min-width: 0; }
  /* The question is what the person looks for, and what it means goes under it. */
  b { display: block; }
  .answer { color: color-mix(in srgb, var(--muted) 45%, var(--fg)); }
  li > :global(.icon) { margin: 1.5px 1.5px 0; color: var(--muted); }
  .number { flex: none; width: 18px; height: 18px; border-radius: 50%; text-align: center; font-size: 11px; background: var(--track); }
  /* In the lowest window there is, what it means goes on in the same line. */
  @media (max-height: 420px) { .look { gap: 3px; } li { line-height: 17px; } b { display: inline; } }
</style>
