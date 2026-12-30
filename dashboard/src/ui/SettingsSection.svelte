<!-- One of the sections of the settings, in a page of its own over them. -->
<script lang="ts">
  import type { Section } from '../model/settings.ts'
  import { say } from '../text/index.ts'
  import Back from './Back.svelte'
  import type { Panel } from './panel.svelte.ts'
  import Advanced from './settings/Advanced.svelte'
  import Appearance from './settings/Appearance.svelte'
  import Hosts from './settings/Hosts.svelte'
  import Limits from './settings/Limits.svelte'
  import StatusBar from './settings/StatusBar.svelte'

  let { panel, section }: { panel: Panel; section: Section } = $props()
  const Cards = $derived({ hosts: Hosts, statusBar: StatusBar, appearance: Appearance, limits: Limits, advanced: Advanced }[section])
</script>

<header class="head">
  <Back {panel} name={say('settings.back')} />
  <h1>{say(`settings.${section}`)}</h1>
</header>
<main class="scroll"><Cards {panel} /></main>
