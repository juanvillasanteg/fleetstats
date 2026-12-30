<!-- A row with something quick to choose, there and then: what goes on and off, two short options side by side, or a menu
     whose button says the one that is chosen; or what is given for that. -->
<script lang="ts" generics="T extends string | number | boolean">
  import type { Snippet } from 'svelte'
  import { say } from '../../text/index.ts'
  import Icon from '../Icon.svelte'
  import type { IconName } from '../icons.ts'
  import Menu from '../Menu.svelte'
  import Segments, { type Option } from '../Segments.svelte'
  import Kept from './Kept.svelte'
  import Row, { type Aside } from './Row.svelte'
  import Switch from './Switch.svelte'

  type Props = {
    /** As in Row.svelte. */
    icon?: IconName
    title: string
    /** What it is called by itself, for a screen reader, where its title goes with that of its group. */
    name?: string
    /** Without them it goes on and off. */
    options?: readonly Option<T>[]
    /** Two that are too long to be side by side. */
    long?: boolean
    /** These two, as in Kept.svelte. */
    value: T | null
    onpick: (value: T) => void | Promise<boolean>
    /** As in Row.svelte. */
    aside?: Aside | null
    /** It stays as it was left, and `aside` says why. */
    disabled?: boolean
    /** What chooses it with `pick`, in the place of all these. */
    children?: Snippet<[pick: (value: T) => void]>
  }
  let { icon, title, name = title, options, long = false, value, onpick, aside = null, disabled = false, children: own }: Props = $props()

  const chosen = $derived(options?.find((option) => option.value === value))
</script>

<div class="choice">
  <Kept {value} {onpick}>
    {#snippet children(pick)}
      <Row {icon} {title} {aside}>
        {#if own}
          {@render own(pick)}
        {:else if !options}
          <Switch {name} value={value as boolean | null} onpick={(on) => pick(on as T)} />
        {:else if options.length === 2 && !long}
          <Segments {name} {options} {value} {disabled} onpick={pick} />
        {:else}
          <Menu
            name={say('settings.now', { title: name, value: chosen?.text ?? '' })}
            title={aside?.why || chosen?.why}
            items={options.map((option) => ({ text: option.text, ...(option.label && { spoken: option.label }), why: option.why, on: option.value === value, act: () => pick(option.value) }))}
            look="pick"
            {disabled}
          >
            <!-- As wide as the longest of them, for nothing to move with another. -->
            <span class="longest">{#each options as option (option.value)}<span class={[option !== chosen && 'other']}>{option.text}</span>{/each}</span><Icon name="down" size={12} />
          </Menu>
        {/if}
      </Row>
    {/snippet}
  </Kept>
</div>

<style>
  .choice :global(.about) { padding: 0 var(--side) 11px; }
  .choice :global(.segments) { background: var(--track); }
  .choice :global(.segments button) { padding: 2px 9px; }
  .choice :global(.pick) { display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 28px; padding: 3px 9px 3px 11px; border-radius: 9px; background: var(--track); }
  .choice :global(.pick:is(:hover, [aria-expanded='true']):not([aria-disabled])) { background: color-mix(in srgb, var(--fg) 20%, var(--card)); }
  .choice :global(.pick[aria-disabled]) { opacity: .55; cursor: default; }
  .choice :global(.menu) { width: max-content; min-width: 124px; max-width: min(226px, 100% - 7px); }
  .longest { display: grid; }
  .longest > * { grid-area: 1 / 1; }
  .other { visibility: hidden; }
</style>
