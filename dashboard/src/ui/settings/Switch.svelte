<!-- Something that is on or off. While that is not known neither is chosen, and any of the two can be. -->
<script lang="ts">
  import Segments from '../Segments.svelte'
  import Knob from './Knob.svelte'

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
    <button type="button" role="switch" aria-label={name} aria-checked={value} onclick={() => onpick(!value)}><Knob on={value === true} /></button>
  {:else}
    <Segments {name} {value} {onpick} />
  {/if}
</div>

<style>
  button { display: block; border-radius: 11px; }
</style>
