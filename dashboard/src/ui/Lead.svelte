<!-- What a card is about: an icon in a circle, its title and a few words under it. The icon never says anything
     by itself: what it adds to the title is `spoken`, for whoever cannot see it. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import Icon from './Icon.svelte'
  import type { IconName } from './icons.ts'

  /** `good` is only that a test went well, and `red` a warning. */
  type Props = { icon: IconName; title: string; spoken?: string | undefined; /** After the title, smaller. */ aside?: string | null; tone?: 'good' | 'plain' | 'red'; children?: Snippet }
  let { icon, title, spoken, aside = null, tone = 'plain', children }: Props = $props()
</script>

<span class="lead {tone}">
  <span class="disc"><Icon name={icon} size={17} /></span>
  <span class="words">
    <b role="heading" aria-level={2}>{#if spoken}<span class="spoken">{spoken}</span><span aria-hidden="true">{title}</span>{:else}{title}{/if}{#if aside}{' '}<small>{aside}</small>{/if}</b>
    {@render children?.()}
  </span>
</span>

<style>
  .lead { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .disc { flex: none; width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--track); }
  .good .disc { background: color-mix(in srgb, var(--lime) 24%, var(--card)); color: var(--good); }
  .red .disc { background: color-mix(in srgb, var(--red) 18%, var(--card)); }
  .words { flex: 1; min-width: 0; display: grid; gap: 1px; }
  .words > b { line-height: 18px; overflow-wrap: anywhere; text-wrap: pretty; }
  b > small { margin-left: 2px; font-weight: 400; }
  .words > :global(small) { line-height: 15px; text-wrap: pretty; }
  @media (max-height: 420px) { .disc { width: 28px; height: 28px; } }
</style>
