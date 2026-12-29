<!-- Something that is on or off. While that is not known it is not there. -->
<script lang="ts">
  let { name, value, onpick }: { name: string; value: boolean | null; onpick: (value: boolean) => void } = $props()
</script>

{#if value !== null}<button type="button" class="switch" role="switch" aria-label={name} aria-checked={value} onclick={() => onpick(!value)}><i class="knob"></i></button>{/if}

<style>
  .switch { flex: none; width: 38px; height: 22px; padding: 2px; border-radius: 11px; background: color-mix(in srgb, var(--fg) 20%, var(--card)); transition: background-color .15s; }
  .knob { display: block; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .24); transition: transform .15s; }
  .switch[aria-checked='true'] { background: var(--blue); }
  .switch[aria-checked='true'] .knob { transform: translateX(16px); }
</style>
