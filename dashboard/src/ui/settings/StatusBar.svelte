<!-- What there is in the status bar, with a sample of what it says. -->
<script lang="ts">
  import { BETWEEN } from '../../../../src/bar-text.ts'
  import { sampleOf } from '../../model/bar.ts'
  import { say } from '../../text/index.ts'
  import Hint from '../Hint.svelte'
  import type { Panel } from '../panel.svelte.ts'
  import BarHosts from './BarHosts.svelte'
  import Choice from './Choice.svelte'

  let { panel }: { panel: Panel } = $props()
  const { bar } = $derived(panel)
  /** What it says, each host apart. */
  const sample = $derived(bar?.on ? sampleOf(bar.hosts, panel.machines) : [])
</script>

<Choice title={say('settings.statusBar')} value={bar && bar.on} onpick={(on) => panel.changeBar({ on })}>
  <div class="bar">
    {#if sample.length}
      <Hint class="sample" icon="gauge" note={{ text: sample.join(BETWEEN), why: say('settings.statusBar.why') }}>
        <span>{#each sample as text, i (i)}<span class="one">{text}{i < sample.length - 1 ? BETWEEN.trimEnd() : ''}</span>{' '}{/each}</span>
      </Hint>
    {:else if bar?.on}<p class="muted">{say(bar.others ? 'settings.statusBar.none' : 'settings.statusBar.nothing')}</p>{/if}
  </div>
  {#if bar?.on}<BarHosts {panel} {bar} />{/if}
</Choice>

<style>
  /* As wide as what it says, and as high with nothing in it. Two hosts that do not fit in a line have one each. */
  .bar { display: flex; align-items: center; min-height: 23px; margin: 9px 0 4px; font-size: 11px; line-height: 15px; }
  .bar :global(.sample) { padding: 4px 9px; border-radius: 6px; background: var(--page); }
  .one { display: inline-block; max-width: 100%; }
</style>
