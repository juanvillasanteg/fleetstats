<!-- From where the CPU and the memory of a host are busy, in red and critical. -->
<script lang="ts">
  import { areUsual, limitRows, LIMITS, usualLimits, withLimit, type Limited } from '../../model/limits.ts'
  import { say } from '../../text/index.ts'
  import type { Panel } from '../panel.svelte.ts'
  import Group from './Group.svelte'
  import Kept from './Kept.svelte'
  import RowChoice from './RowChoice.svelte'
  import Stepper from './Stepper.svelte'

  let { panel }: { panel: Panel } = $props()
  const SAID: Record<Limited, { title: string; why: string }> = {
    cpu: { title: say('part.cpu'), why: say('settings.limits.cpu.why') },
    memory: { title: say('part.memory'), why: say('settings.limits.memory.why', { alert: say('settings.memoryAlerts') }) },
    mac: { title: say('settings.limits.mac'), why: say('settings.limits.mac.why') }
  }
  const groups = $derived((Object.keys(LIMITS) as Limited[]).map((what) => ({ what, ...SAID[what], limits: limitRows(panel.kept, what) })))
  const isUsual = $derived(areUsual(panel.kept))
</script>

{#each groups as { what, title, why, limits } (what)}
  <Group {title}>
    {#each limits as { key, level, value, min, max } (key)}
      <RowChoice title={say(`settings.limits.${level}`)} {value} onpick={(value) => panel.keep(withLimit(limits, key, value))}>
        {#snippet children(pick)}
          <Stepper name={say('settings.limits.name', { what: title, limit: say(`settings.limits.${level}`) })} {value} {min} {max} onpick={pick} />
        {/snippet}
      </RowChoice>
    {/each}
    <p class="about">{why}</p>
  </Group>
{/each}
<Kept value={isUsual} onpick={() => panel.keep(usualLimits)}>
  {#snippet children(pick)}
    <button type="button" class="act" aria-disabled={isUsual} onclick={() => isUsual || pick(true)}>{say('settings.limits.usual')}</button>
  {/snippet}
</Kept>
