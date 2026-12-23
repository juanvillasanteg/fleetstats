<!-- How much time every graph covers. -->
<script lang="ts">
  import { MINUTES } from '../data/prefs.ts'
  import { say } from '../text/index.ts'
  import type { Panel } from './panel.svelte.ts'
  import Segments from './Segments.svelte'

  let { panel }: { panel: Panel } = $props()
  const options = MINUTES.map((value) => ({ value: value as number, text: say('period.minutes', { count: value }) }))
</script>

<Segments name={say('period.name')} {options} value={panel.prefs.minutes} onpick={(minutes) => panel.choose({ minutes })} />
