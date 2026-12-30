<!-- What a page begins with: it closes it, and the focus goes there as it opens. -->
<script lang="ts">
  import Icon from './Icon.svelte'
  import type { Panel } from './panel.svelte.ts'
  /** `name`: where it goes, which is only heard. */
  let { panel, name }: { panel: Panel; name: string } = $props()
</script>

<button type="button" class="round" data-first aria-label={name} onclick={() => panel.back()}><Icon name="left" size={17} /></button>
