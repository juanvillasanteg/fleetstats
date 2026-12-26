<!-- What a program is for, or that it is one more when that is not known. -->
<script lang="ts">
  import { kindOf } from '../model/kinds.ts'
  import Icon from './Icon.svelte'
  let { name }: { name: string } = $props()
</script>

<span class="program-icon"><Icon name={kindOf(name)} size={14} /></span>

<style>
  span { flex: none; color: var(--muted); }
</style>
