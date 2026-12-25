<!-- The shape of something that is on its way, as big as what will be there, in the grey of the rest and
     moving quietly. At first only its room is there: what comes at once has nothing before it. Of what
     takes too long only the words are left. -->
<script lang="ts">
  import { Wait } from './wait.svelte.ts'

  type Props = {
    /** For screen readers, and for everybody once it takes too long. */
    words?: string
    /** What comes is a card, and not something in one. */
    card?: boolean
    /** In %, and in pixels. */
    width?: number
    height?: number
    /** Since when it is waited for; since it is on screen, when not given. */
    wait?: Wait
  }
  let { words, card = false, width, height, wait }: Props = $props()

  const own = new Wait()
  const { age } = $derived(wait ?? own)
  $effect(() => {
    if (wait) return
    own.begin()
    return () => own.end()
  })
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
