<!-- Readings as a plain list of names and values, in two columns where there is room for them. -->
<script lang="ts">
  import type { Row } from '../../model/view.ts'
  let { readings, two = false }: { readings: readonly Row[]; two?: boolean } = $props()
</script>

<dl class={[two && 'two']}>
  {#each readings as { name, value }, i (i)}<div><dt>{name}</dt><dd>{value}</dd></div>{/each}
</dl>

<style>
  div { display: flex; justify-content: space-between; gap: 14px; padding: 5px 0; line-height: 18px; }
  div + div { border-top: 1px solid var(--hair); }
  .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); column-gap: 20px; }
  .two div { padding: 2px 0; border: 0; }
  dt { flex: 0 1 auto; min-width: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
  dd { flex: 0 1 auto; min-width: 0; max-width: 72%; text-align: right; overflow-wrap: anywhere; }
</style>
