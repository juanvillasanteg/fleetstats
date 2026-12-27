<!-- A word or two, with their icon if they have one, and all that they stand for, for whoever points at them and for
     a screen reader. With an icon they are in one line, which can be cut: then what they say is there too. -->
<script lang="ts">
  import type { ClassValue } from 'svelte/elements'
  import type { Note } from '../model/view.ts'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons.ts'
  let { note, icon, class: name }: { note: Note; icon?: IconName; class?: ClassValue } = $props()
</script>

{#if note.text}<span class={[icon && 'iconed', name]} title={note.why || (icon && note.text)}>{#if icon}<Icon name={icon} size={13} /><span class="cut">{note.text}</span>{:else}{note.text}{/if}{#if note.why}<span class="spoken">. {note.why}</span>{/if}</span>{/if}

<style>
  .iconed { position: relative; min-width: 0; display: flex; align-items: center; gap: 6px; }
</style>
