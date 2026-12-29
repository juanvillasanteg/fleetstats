<!-- What is around a graph: its scale on the right and its times below or, where they have no other place, the figures of
     the stretch of it that is chosen. It goes after it, in a grid of two columns. -->
<script lang="ts">
  import type { Chart, Row } from '../../model/view.ts'

  type Props = { marks: Chart['marks']; /** Where each time begins, in % of the part they are of. */ times: readonly { at: number; text: string }[]; /** How much that is of the graph, in %, and what is said at the end of the rest. */ width?: number; end?: string; figures?: readonly Row[] | null }
  let { marks, times, width = 100, end = '', figures = null }: Props = $props()

  const longest = $derived(marks.reduce((most, { text }) => (text.length > most.length ? text : most), ''))
</script>

<div class="scale" aria-hidden="true"><b>{longest}</b>{#each marks as { at, text, strong } (at)}<span class={[strong && 'strong', at === 100 && 'top', at === 0 && 'bottom']} style:bottom="{at}%">{text}</span>{/each}</div>
{#if figures}
  <dl>{#each figures as { name, value }, i (i)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}</dl>
{:else}
  <div class="hours" aria-hidden="true">
    <div style:width="{width}%">{#each times as { at, text } (text)}<span style:left="{at.toFixed(2)}%">{text}</span>{/each}</div>
    {#if end}<em>{end}</em>{/if}
  </div>
{/if}

<style>
  .scale { position: relative; min-width: 30px; font-size: 11px; line-height: 11px; color: var(--muted); }
  /* As wide as the longest thing it says. */
  .scale b { display: block; height: 0; overflow: hidden; font-weight: 400; white-space: nowrap; visibility: hidden; }
  .scale span { position: absolute; right: 0; transform: translateY(50%); white-space: nowrap; }
  .scale .top { transform: translateY(80%); }
  .scale .bottom { transform: none; }
  .scale .strong { color: var(--fg); }
  .hours { grid-column: 1; position: relative; height: 17px; overflow: clip; font-size: 11px; line-height: 13px; color: var(--muted); }
  .hours div { position: relative; height: 100%; }
  .hours span { position: absolute; top: 4px; padding-left: 4px; border-left: 1px solid var(--hair); white-space: nowrap; }
  /* As tall as the hours, whose place it takes. With no room for all of them the last goes, to a line that is not seen. */
  dl { grid-column: 1 / -1; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 8px; height: 17px; padding-top: 4px; overflow: hidden; font-size: 11px; line-height: 13px; white-space: nowrap; }
  dl div { display: flex; gap: 4px; }
  dt { color: var(--muted); }
  dd { font-weight: 600; }
  .hours em { position: absolute; right: 0; top: 4px; font-style: normal; background: var(--card); padding-left: 4px; }
</style>
