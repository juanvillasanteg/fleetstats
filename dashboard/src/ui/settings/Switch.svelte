<!-- Something that is on or off. While that is not known neither is chosen, and any of the two can be. -->
<script lang="ts">
  import Segments from '../Segments.svelte'

  let { name, value, onpick }: { name: string; value: boolean | null; onpick: (value: boolean) => void } = $props()

  let root = $state<HTMLElement>()
  /** One takes the place of the other, with the focus if that had it. */
  const isKnown = $derived(value !== null)
  let hadFocus = false
  $effect.pre(() => {
    void isKnown
    hadFocus = root?.contains(document.activeElement) ?? false
  })
  $effect(() => {
    void isKnown
    if (hadFocus) root!.querySelector('button')!.focus({ preventScroll: true })
  })
</script>

<div bind:this={root}>
  {#if isKnown}
    <button type="button" class="switch" role="switch" aria-label={name} aria-checked={value} onclick={() => onpick(!value)}><i class="knob"></i></button>
  {:else}
    <Segments {name} {value} {onpick} />
  {/if}
</div>

<style>
  .switch { display: block; width: 38px; height: 22px; padding: 2px; border-radius: 11px; background: color-mix(in srgb, var(--fg) 20%, var(--card)); transition: background-color .15s; }
  .knob { display: block; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgb(0 0 0 / .24); transition: transform .15s; }
  .switch[aria-checked='true'] { background: var(--blue); }
  .switch[aria-checked='true'] .knob { transform: translateX(16px); }
</style>
