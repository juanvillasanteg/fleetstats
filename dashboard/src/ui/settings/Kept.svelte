<!-- What chooses something that Orca may be the one to keep. It can say no: then what there was is still what is chosen,
     and that is said under it until another is. -->
<script lang="ts" generics="T extends string | number | boolean">
  import type { Snippet } from 'svelte'
  import { say } from '../../text/index.ts'

  type Props = {
    /** Null while it is not known. */
    value: T | null
    /** False when it was not kept, or what to say of it if nobody knows. */
    onpick: (value: T) => void | Promise<boolean | string>
    /** What is chosen with `pick`. */
    children: Snippet<[pick: (value: T) => void]>
  }
  let { value, onpick, children }: Props = $props()

  /** The one that was not kept and what is said of that, until it is the one there is. */
  let refused = $state.raw<{ value: T; said: string } | null>(null)
  $effect.pre(() => {
    if (refused?.value === value) refused = null
  })
  async function pick(value: T): Promise<void> {
    refused = null
    const kept = await onpick(value)
    if (kept === false || typeof kept === 'string') refused = { value, said: kept || say('settings.refused') }
  }
</script>

{@render children(pick)}
<div role="status">{#if refused}<p class="about">{refused.said}</p>{/if}</div>
