<!-- What chooses something that Orca may be the one to keep. It can say no: then what there was is still what is chosen,
     and that is said under it until another is. -->
<script lang="ts" generics="T extends string | number | boolean">
  import type { Snippet } from 'svelte'
  import { say } from '../../text/index.ts'

  type Props = {
    /** Null while it is not known. */
    value: T | null
    /** False when it was not kept. */
    onpick: (value: T) => void | Promise<boolean>
    /** What is chosen with `pick`. */
    children: Snippet<[pick: (value: T) => void]>
  }
  let { value, onpick, children }: Props = $props()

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

{@render children(pick)}
<div role="status">{#if refused !== null}<p class="about">{say('settings.refused')}</p>{/if}</div>
