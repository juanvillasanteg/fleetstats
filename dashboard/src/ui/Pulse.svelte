<!-- A pulse that goes faster the more a processor works. It only dresses that figure, which is beside it. The
     trace is one drawing that slides to the left under a dot that goes up and down with it: both are moved by the
     compositor of the browser, and nothing is drawn again while they go. -->
<script lang="ts">
  type Props = { /** In %. */ load: number; /** Which of several it is, for them not to go together. */ nth: number }
  let { load, nth }: Props = $props()

  /** Beats a second. A processor is never still, and in steps the trace is not redrawn with every reading. */
  const pace = $derived(0.35 + Math.round(load / 5) / 11)
  /** What the trace goes in a second, in pixels: a faster pulse has its beats closer. */
  const GOES = 136

  let pulse: HTMLElement
  // Not with how long each beat takes, which would make it jump to another point of the beat.
  const keep = (): void => pulse.getAnimations({ subtree: true }).forEach((beat) => beat.updatePlaybackRate(pace))
  $effect(keep)
</script>

<!-- They begin again, at the pace of the styles, whenever its card is moved to another place of the list. -->
<span class="pulse" bind:this={pulse} onanimationstart={keep} style:--beat="{Math.round(GOES / pace)}px" style:--from="{nth * -0.37}s" aria-hidden="true">
  <span class="seen"><i class="trace"></i></span><i class="dot"></i>
</span>

<style>
  .pulse { position: relative; display: block; height: 40px; }
  .seen { position: absolute; inset: 0 6px 0 0; overflow: hidden; -webkit-mask-image: linear-gradient(90deg, transparent, #000 35%); mask-image: linear-gradient(90deg, transparent, #000 35%); }
  /* One beat after another, with one more than there is room for. The points of a beat are those of the dot. */
  .trace { position: absolute; inset: 0 calc(-1 * var(--beat)) 0 0; background: currentColor; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 40' preserveAspectRatio='none'%3E%3Cpath d='M-1 25.6H20q5-5.6 10 0h6l3 3.6l4-23.2l5 25.6l3-6h11q8-8 16 0H101' fill='none' stroke='%23000' stroke-width='2' stroke-linejoin='round' vector-effect='non-scaling-stroke'/%3E%3C/svg%3E") right / var(--beat) 100% repeat-x; }
  .dot { position: absolute; inset: 0 3px 0 auto; width: 6px; }
  .dot::after { content: ''; position: absolute; top: calc(64% - 3px); width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .trace, .dot { animation: 1s linear var(--from) infinite trace; }
  .dot { animation-name: dot; }
  /* Not behind something else, nor where nobody sees it. */
  :global(:is([inert], .away)) :is(.trace, .dot) { animation-play-state: paused; }
  @keyframes trace { to { transform: translateX(calc(-1 * var(--beat))); } }
  @keyframes dot {
    0%, 20%, 30%, 36%, 51%, 62%, 78%, 100% { transform: none; }
    22.5%, 27.5% { transform: translateY(-5.2%); }
    25% { transform: translateY(-7%); }
    39% { transform: translateY(9%); }
    43% { transform: translateY(-49%); }
    48% { transform: translateY(15%); }
    66%, 74% { transform: translateY(-7.5%); }
    70% { transform: translateY(-10%); }
  }
</style>
