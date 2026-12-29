<!-- A word or two, with their icon if they have one, and all that they stand for, for whoever points at them and for
     a screen reader. With an icon they are in one line, which can be cut: then what they say is there too. Those that are
     drawn in another way are not cut. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { ClassValue } from 'svelte/elements'
  import type { Note } from '../model/view.ts'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons.ts'
  let { note, icon, class: name, children }: { note: Note; icon?: IconName; class?: ClassValue; /** Its words, where they are not drawn as they are. */ children?: Snippet } = $props()
</script>

{#if note.text}<span class={[icon && 'iconed', name]} title={note.why || (icon && note.text)}>{#if icon}<Icon name={icon} size={13} />{#if children}{@render children()}{:else}<span class="cut">{note.text}</span>{/if}{:else if children}{@render children()}{:else}{note.text}{/if}{#if note.why}<span class="spoken">. {note.why}</span>{/if}</span>{/if}

<style>
  .iconed { position: relative; min-width: 0; display: flex; align-items: center; gap: 6px; }
</style>
