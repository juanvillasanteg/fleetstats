<!-- Some rows of the settings that go together, in a card, with what they are of over it. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  let { title, children }: { title?: string; children: Snippet } = $props()
  const id = $props.id()
</script>

<div role={title && 'group'} aria-labelledby={title && id}>
  {#if title}<h2 {id}>{title}</h2>{/if}
  <div class="card">{@render children()}</div>
</div>

<style>
  h2 { margin: 1px 0 5px; padding: 0 14px; font-size: 11px; line-height: 15px; color: var(--muted); }
  .card { padding: 0; overflow: hidden; }
  .card > :global(* + :is(.row, .choice)) { border-top: 1px solid var(--hair); }
  /* What is said of a row is with it, also what comes there later. */
  .card > :global(.about), .card > :global([role='status'] > .about) { padding: 0 var(--side) 11px; }
  @media (max-width: 350px) { h2 { padding: 0 11px; } }
</style>
