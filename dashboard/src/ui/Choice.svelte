<!-- A card of the settings with a choice between a few. Where it is Orca that keeps it, it can say no: then what
     there was is still what is chosen, and that is said until another is. -->
<script lang="ts" generics="T extends string | number | boolean">
  import { say } from '../text/index.ts'
  import Segments from './Segments.svelte'

  type Props = {
    title: string
    /** Beside it. */
    aside?: string
    /** What the choice is called, where that is not the title. */
    name?: string
    options: readonly { value: T; text: string; label?: string }[]
    /** Null while it is not known. */
    value: T | null
    /** False when it was not kept. */
    onpick: (value: T) => void | Promise<boolean>
    about?: string
    /** It is for something that is not chosen now: it stays as it was left. */
    disabled?: boolean
  }
  let { title, aside, name = title, options, value, onpick, about, disabled = false }: Props = $props()

  /** The one that was not kept, until it is the one there is. */
  let refused = $state.raw<T | null>(null)
  $effect.pre(() => {
    if (refused === value) refused = null
  })
  async function pick(value: T): Promise<void> {
    refused = null
    if ((await onpick(value)) === false) refused = value
  }
</script>

<section class={['card', disabled && 'off']}>
  <h2>{title}{#if aside}<small>{aside}</small>{/if}</h2>
  <Segments {name} {options} {value} {disabled} onpick={pick} />
  {#if about}<p class="about">{about}</p>{/if}
  <div role="status">{#if refused !== null}<p class="about">{say('settings.refused')}</p>{/if}</div>
</section>

<style>
  .card > :global(.segments) { margin-top: 8px; background: var(--track); }
  .card > :global(.segments button) { padding: 3px 6px; }
  .about { margin-top: 7px; }
  .off > :global(*) { opacity: .55; }
</style>
