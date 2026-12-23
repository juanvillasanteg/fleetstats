<!-- Readings as a plain list of names and values. -->
<script lang="ts">
  import type { Row } from '../../model/view.ts'
  let { readings }: { readings: readonly Row[] } = $props()
</script>

<dl>
  {#each readings as { name, value }, i (i)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}
</dl>

<style>
  div { display: flex; justify-content: space-between; gap: 14px; padding: 5px 0; line-height: 18px; }
  div + div { border-top: 1px solid var(--hair); }
  dt { flex: 0 1 auto; min-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  dd { flex: 0 1 auto; min-width: 0; max-width: 72%; text-align: right; overflow-wrap: anywhere; }
</style>
