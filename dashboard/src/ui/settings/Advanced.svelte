<!-- What hardly anybody changes: what goes on with the panel closed, whether this one shares its readings, and where
     the command of Orca is. -->
<script lang="ts">
  import { tick } from 'svelte'
  import { COMMAND_MAX, commandPath } from '../../../../src/settings.ts'
  import { everyWith } from '../../model/settings.ts'
  import { exactly } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import Field from '../Field.svelte'
  import Hint from '../Hint.svelte'
  import Icon from '../Icon.svelte'
  import type { Panel } from '../panel.svelte.ts'
  import Group from './Group.svelte'
  import Row from './Row.svelte'
  import RowChoice from './RowChoice.svelte'

  let { panel }: { panel: Panel } = $props()
  const { backgroundMonitoring: reads, slowIntervalSeconds: seconds, beacon, cliPath: path } = $derived(panel.kept)
  const every = $derived(everyWith(seconds).map((value) => ({ value, text: exactly(value * 1_000), why: reads === false ? undefined : say('settings.background.every.why') })))
  /** What is wrong with the command that there is. */
  const problem = $derived(panel.view?.ready ? panel.view.cli?.error : null)

  let writing = $state(false)
  let pen = $state<HTMLElement>()
  async function keep(text: string): Promise<string | null> {
    const cliPath = commandPath(text)
    if (cliPath === null) return say('settings.command.refused')
    return (await panel.keep({ cliPath })) ? null : say('settings.refused')
  }
  function written(focused: boolean): void {
    writing = false
    if (focused) void tick().then(() => pen?.focus({ preventScroll: true }))
  }
</script>

<Group title={say('settings.background')}>
  <RowChoice icon="latency" title={say('settings.background.read')} value={reads ?? null} onpick={(backgroundMonitoring) => panel.keep({ backgroundMonitoring })} />
  <RowChoice icon="uptime" title={say('settings.background.every')} name={say('settings.background.every.name')} options={every} value={seconds ?? null} onpick={(slowIntervalSeconds) => panel.keep({ slowIntervalSeconds })} />
  <p class="about">{reads === false ? say('settings.background.off', { every: say('settings.background.every') }) : say('settings.background.on')}</p>
</Group>
<Group title={say('settings.others')}>
  <RowChoice icon="eye" title={say('settings.others.share')} value={beacon ?? null} onpick={(beacon) => panel.keep({ beacon })} />
  <p class="about"><Hint note={{ text: say('settings.others.who'), why: say('settings.others.who.why') }} /></p>
  <p class="about">{say('settings.others.without')}</p>
</Group>
<Group title={say('settings.orca')}>
  {#if writing}
    <Row icon="terminal"><Field value={path || (panel.leftOut ?? '')} placeholder={say('settings.command.auto')} label={say('settings.command.field')} max={COMMAND_MAX} {keep} onclose={written} /></Row>
  {:else}
    <Row icon="terminal" title={say('settings.command')} now={path === undefined ? [] : [path || say('settings.command.auto')]}>
      <button type="button" class="pen" bind:this={pen} aria-label={say('settings.command.change')} onclick={() => (writing = true)}><Icon name="pencil" size={13} /></button>
    </Row>
  {/if}
  <div role="status">
    {#if !writing}
      {#if panel.leftOut}<p class="about path">{say('settings.command.leftOut', { path: panel.leftOut })} {say('settings.command.refused')}</p>{/if}
      {#if problem}<p class="about path">{problem}</p>{/if}
    {/if}
  </div>
  <p class="about">{say('settings.command.why')}</p>
</Group>

<style>
  .path { overflow-wrap: anywhere; }
</style>
