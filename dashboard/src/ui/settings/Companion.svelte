<!-- Another system of the same computer that can be shown with a host, or not, in a line under it. All of the line is its
     switch. -->
<script lang="ts">
  import type { System } from '../../model/fleet.ts'
  import type { Reading } from '../../model/ssh.ts'
  import Hint from '../Hint.svelte'
  import SystemIcon from '../SystemIcon.svelte'
  import Kept from './Kept.svelte'
  import Knob from './Knob.svelte'

  type Props = {
    system: System
    text: string
    /** What it is by itself, for a screen reader. */
    name: string
    on: boolean
    /** What there is to know of it, in sight, and for whoever points at it; and what is wrong with it. */
    note?: string | undefined
    why?: string | undefined
    wrong?: Reading | undefined
    /** As in Kept.svelte. */
    onpick: (on: boolean) => Promise<boolean | string>
  }
  let { system, text, name, on, note, why, wrong, onpick }: Props = $props()
</script>

<div class="companion">
  <Kept value={on} {onpick}>
    {#snippet children(pick)}
      <button type="button" role="switch" aria-label={name} aria-checked={on} title={why} onclick={() => pick(!on)}>
        <SystemIcon {system} size={12} />
        <span class={['text', !on && 'muted']}>{text}</span>
        {#if wrong}<small class={[wrong.red && 'red']}><Hint icon={wrong.icon} note={wrong} /></small>{:else if note}<small class="cut" title={note}>{note}</small>{/if}
        <Knob {on} />
      </button>
    {/snippet}
  </Kept>
</div>

<style>
  /* A little further in than the name of its host. */
  button { width: 100%; min-height: 32px; padding: 4px 7px 4px 19px; display: flex; align-items: center; gap: 8px; border-radius: 9px; }
  button:hover { background: var(--press); }
  .text { flex: 1 0 auto; }
  /* This is what gives way. */
  small { min-width: 0; color: var(--muted); }
  .companion :global(.about) { padding: 0 7px 4px 19px; }
</style>
