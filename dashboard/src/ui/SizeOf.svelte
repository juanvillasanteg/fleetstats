<!-- What a computer has: its cores and its memory, each with its icon. -->
<script lang="ts">
  import type { Size } from '../model/ssh.ts'
  import Icon from './Icon.svelte'
  let { size }: { size: Size } = $props()
</script>

<span class="size"><span class="spoken">{size.spoken}</span><span aria-hidden="true"><Icon name="cpu" size={13} />{size.cores}</span><span aria-hidden="true"><Icon name="memory" size={13} />{size.memory}</span></span>

<style>
  .size, .size > [aria-hidden] { display: flex; align-items: center; }
  .size { position: relative; flex-wrap: wrap; gap: 0 11px; color: var(--muted); }
  .size > [aria-hidden] { gap: 5px; white-space: nowrap; }
</style>
