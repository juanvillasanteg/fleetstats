<!-- What can come, go or change by itself in a sheet that is as tall as what it has: fit.ts takes it to its new height.
     Anywhere else it does nothing. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { ClassValue } from 'svelte/elements'
  let { class: name, children }: { class?: ClassValue; children: Snippet } = $props()
</script>

<div class="fit"><div class={name}>{@render children()}</div></div>
