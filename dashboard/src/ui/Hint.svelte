<!-- A word or two, and all that they stand for, for whoever points at them and for a screen reader. -->
<script lang="ts">
  import type { ClassValue } from 'svelte/elements'
  import type { Note } from '../model/view.ts'
  let { note, class: name }: { note: Note; class?: ClassValue } = $props()
</script>

{#if note.text}<span class={name} title={note.why || undefined}>{note.text}{#if note.why}<span class="spoken">. {note.why}</span>{/if}</span>{/if}
