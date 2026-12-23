<!-- The charge of a battery to its end: what it has done, and dotted what it will do. -->
<script lang="ts">
  import { say } from '../../text/index.ts'
  type Props = { past: number; next: number; from: number; now: number; to: number; ends: string }
  let { past, next, from, now, to, ends }: Props = $props()
  // What has been takes some of the width even when it is little beside what is to come.
  const x = $derived(Math.max(12, Math.min(88, (past / (past + next)) * 100)))
  const y = (level: number): number => 3 + (100 - level) * 0.97
</script>

<div class="charge">
  <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <path class="under" d="M0 {y(from)}L{x} {y(now)}V100H0Z" /><path class="line" d="M0 {y(from)}L{x} {y(now)}" /><path class="next" d="M{x} {y(now)}L100 {y(to)}" />
  </svg>
  <b style:left="{x}%" style:top="{y(now)}%"></b>
</div>
<div class="ends"><span style:padding-left="calc({x}% - 11px)">{say('block.nowTitle')}</span><span>{ends}</span></div>

<style>
  .charge { position: relative; height: 84px; margin-top: 8px; border-bottom: 1px solid var(--hair); }
  svg { width: 100%; height: 100%; display: block; overflow: visible; }
  path { fill: none; stroke: var(--b1); stroke-width: 2; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  .under { fill: var(--b2); stroke: none; opacity: .7; }
  .next { stroke: var(--b0); stroke-dasharray: .1 5; }
  b { position: absolute; width: 9px; height: 9px; margin: -4.5px; border-radius: 50%; background: var(--b0); box-shadow: 0 0 0 2px var(--card); }
</style>
