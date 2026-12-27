<!-- What the grey over the bars is, where that is shown. Whoever has it in something of its own hides that from a screen
     reader, which hears of each bar what it always does. -->
<script lang="ts">
  import { say } from '../../text/index.ts'
</script>

<span aria-hidden="true"><i class="swatch peak"></i>{say('block.peak')}</span>

<style>
  span { white-space: nowrap; }
  i { display: inline-block; margin-right: 6px; }
</style>
