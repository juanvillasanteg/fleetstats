<!-- The shape of something that is on its way, as big as what will be there, in the grey of the rest and
     moving quietly. At first only its room is there: what comes at once has nothing before it. Of what
     takes too long only the words are left. -->
<script lang="ts">
  import type { Age } from '../model/coming.ts'

  type Props = {
    /** For screen readers, and for everybody once it takes too long. */
    words?: string
    /** What comes is a card, and not something in one. */
    card?: boolean
    /** In %, and in pixels. */
    width?: number
    height?: number
    age: Age
  }
  let { words, card = false, width, height, age }: Props = $props()
</script>

{#if age !== 'old'}
  <div class={['coming', card && 'card', age === 'new' && 'new']} style:width={width && `${width}%`} style:height={height && `${height}px`} aria-hidden="true"></div>
{/if}
{#if words}<p class={age === 'old' ? 'muted' : 'spoken'} role="status">{age === 'new' ? '' : words}</p>{/if}

<style>
  .coming { animation: coming 1.1s ease-in-out infinite alternate; }
  .coming:not(.card) { border-radius: 10px; background: var(--track); }
  .new { visibility: hidden; animation: none; }
  /* Not behind something else, nor where nobody sees it. */
  :global(:is([inert], .away)) .coming { animation: none; }
  @keyframes coming { from { opacity: .45; } }
</style>
