<!-- What a program is for, or a plain box when that is not known. -->
<script lang="ts">
  import { kindOf } from '../model/kinds.ts'
  import Icon from './Icon.svelte'
  let { name }: { name: string } = $props()
  const kind = $derived(kindOf(name))
</script>

<span class={['program-icon', kind === 'program' && 'any']}><Icon name={kind} size={14} /></span>

<style>
  span { flex: none; color: var(--muted); }
  .any { opacity: .45; }
</style>
