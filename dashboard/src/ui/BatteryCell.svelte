<!-- A battery with what it holds: green while it is plugged in, red when it is low. -->
<script lang="ts">
  import type { Battery } from '../model/host.ts'
  let { percent, plugged, low }: Pick<Battery, 'percent' | 'plugged' | 'low'> = $props()
</script>

<span class={['cell', plugged && 'plugged', low && 'low']} aria-hidden="true"><i style:width="{percent}%"></i></span>

<style>
  .cell { position: relative; flex: none; width: 21px; height: 11px; border: 1px solid var(--muted); border-radius: 3.5px; padding: 1px; margin-right: 2px; }
  .cell::after { content: ''; position: absolute; right: -3px; top: 3px; width: 1.5px; height: 3px; border-radius: 0 1px 1px 0; background: var(--muted); }
  i { display: block; height: 100%; border-radius: 1.5px; background: var(--fg); }
  .plugged i { background: var(--charging); }
  .low i { background: var(--red); }
</style>
