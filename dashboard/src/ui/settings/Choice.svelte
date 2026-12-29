<!-- A card of the settings with a choice between a few, side by side. -->
<script lang="ts" generics="T extends string | number | boolean">
  import type { Snippet } from 'svelte'
  import { say } from '../../text/index.ts'
  import Segments, { type Option } from '../Segments.svelte'
  import Kept from './Kept.svelte'

  type Props = {
    title: string
    /** Under what there is to choose. */
    children?: Snippet
    /** Without them it goes on and off. */
    options?: readonly Option<T>[]
    /** These two, as in Kept.svelte. */
    value: T | null
    onpick: (value: T) => void | Promise<boolean>
    /** It is for something that is not chosen now: it stays as it was left. */
    disabled?: boolean
  }
  let { title, children: more, options = [{ value: false as T, text: say('settings.off') }, { value: true as T, text: say('settings.on') }], value, onpick, disabled = false }: Props = $props()
</script>

<section class={['card', disabled && 'off']}>
  <h2>{title}</h2>
  <Kept {value} {onpick}>
    {#snippet children(pick)}
      <Segments name={title} {options} {value} {disabled} onpick={pick} />
      {@render more?.()}
    {/snippet}
  </Kept>
</section>

<style>
  .card > :global(.segments) { margin-top: 8px; background: var(--track); }
  .card > :global(.segments button) { padding-top: 3px; padding-bottom: 3px; }
  .card > :global([role='status'] > .about) { margin-top: 7px; }
  .off > :global(.segments), .off > h2 { opacity: .55; }
</style>
