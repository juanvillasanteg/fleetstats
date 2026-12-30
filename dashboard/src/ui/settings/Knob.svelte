<!-- What a switch looks like, on or off: of a button that is only that (Switch.svelte), or of a line (Companion.svelte). -->
<script lang="ts">
  let { on }: { on: boolean } = $props()
</script>

<span class={['switch', on && 'on']}><i class="knob"></i></span>

<style>
  .switch { flex: none; display: block; width: 38px; height: 22px; padding: 2px; border-radius: 11px; background: color-mix(in srgb, var(--fg) 20%, var(--card)); transition: background-color .15s; }
  .knob { display: block; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .24); transition: transform .15s; }
  .on { background: var(--blue); }
  .on > .knob { transform: translateX(16px); }
</style>
