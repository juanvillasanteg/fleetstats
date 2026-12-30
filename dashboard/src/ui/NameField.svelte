<!-- The name of a host, written where it is. -->
<script lang="ts">
  import { TEXT_LIMITS } from '../../../src/bounds.ts'
  import { nameToKeep } from '../model/fleet.ts'
  import { say } from '../text/index.ts'
  import Field from './Field.svelte'

  type Props = {
    /** The name that the host was given, if any, and what it goes by without that. */
    called: string | undefined
    own: string
    /** What there is while nothing is written, where that is not `own`; and how long it can be. */
    placeholder?: string
    max?: number
    /** Keeps another, or an empty one for its own; false when it was not kept. */
    keep: (name: string) => Promise<boolean>
    /** As in Field.svelte. */
    onclose: (focused: boolean) => void
  }
  let { called, own, placeholder = own, max = TEXT_LIMITS.label, keep, onclose }: Props = $props()

  async function save(text: string): Promise<string | null> {
    const name = nameToKeep(text, called, own)
    return name === null || (await keep(name)) ? null : say('name.refused')
  }
</script>

<Field value={called ?? own} {placeholder} label={say('name.field')} {max} keep={save} {onclose} />
