<!-- The shape of something that is on its way, as big as what will be there, in the grey of the rest and
     moving quietly. At first only its room is there: what comes at once has nothing before it. -->
<script lang="ts">
  import type { Age } from '../model/coming.ts'

  type Props = {
    /** For screen readers. */
    words?: string
    /** What comes is a card, and not something in one. */
    card?: boolean
    /** In %, and in pixels. */
    width?: number
    height?: number
    /** Which rows of a grid it takes. */
    rows?: string
    age: Age | null
  }
  let { words, card = false, width, height, rows, age }: Props = $props()
</script>

{#if age}
  <div class={['coming', card && 'card', age === 'new' && 'new']} style:width={width && `${width}%`} style:height={height && `${height}px`} style:grid-row={rows} aria-hidden="true"></div>
{/if}
{#if words}<p class="spoken" role="status">{age === 'late' ? words : ''}</p>{/if}

<style>
  .coming { animation: coming 1.1s ease-in-out infinite alternate; }
  .coming:not(.card) { border-radius: 10px; background: var(--track); }
  .new { visibility: hidden; animation: none; }
  /* Not behind something else, nor where nobody sees it. */
  :global(:is([inert], .away)) .coming { animation: none; }
  @keyframes coming { from { opacity: .45; } }
</style>
