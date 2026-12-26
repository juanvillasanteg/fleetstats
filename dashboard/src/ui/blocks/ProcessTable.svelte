<!-- Every process of a host, to find one and to see what weighs most. While the pointer is on the
     list, or one of them is open, it keeps its order: nothing moves from under the hand. -->
<script lang="ts">
  import { listed, weightOf, type Process, type Sort, type Weight } from '../../model/processes.ts'
  import { lasting, percentFine } from '../../text/figures.ts'
  import { say } from '../../text/index.ts'
  import { copyText } from '../clipboard.ts'
  import Coming from '../Coming.svelte'
  import Hint from '../Hint.svelte'
  import ProgramIcon from '../ProgramIcon.svelte'
  import type { Panel } from '../panel.svelte.ts'

  let { panel }: { panel: Panel } = $props()

  const STEP = 100
  const COPIED_MS = 1_200

  let query = $state('')
  let flipped = $state(false)
  let limit = $state(STEP)
  let over = $state(false)
  let open = $state<number | null>(null)
  let copied = $state<{ what: string; done: boolean } | null>(null)
  let table = $state<HTMLElement>()

  const host = $derived(panel.hostOf(panel.place!.machine))
  const processes = $derived(host.processes)
  const sort = $derived(panel.prefs.sort === 'energy' && !processes.hasEnergy ? 'cpu' : panel.prefs.sort)
  let kept: number[] | null = null
  const list = $derived.by(() => {
    const order = over || open !== null ? kept : null
    const next = listed(processes, { query, sort, flipped, limit, order })
    kept = next.order
    return next
  })
  const more = $derived(list.matched - list.rows.length)
  const columns = $derived<{ sort: Weight; name: string }[]>([
    { sort: 'cpu', name: say('part.cpu') },
    { sort: 'memory', name: say('part.memory') },
    ...(processes.hasEnergy ? [{ sort: 'energy' as const, name: say('processes.energy') }] : [])
  ])
  // Windows does not say who runs them.
  const named = $derived(processes.rows.some(({ user }) => user))
  const names = $derived<{ sort: Sort; name: string }[]>([
    { sort: 'name', name: say('processes.name') },
    { sort: 'pid', name: say('processes.pid') },
    ...(named ? [{ sort: 'user' as const, name: say('processes.user') }] : [])
  ])

  function sortBy(next: Sort): void {
    kept = null
    flipped = next === sort && !flipped
    panel.choose({ sort: next })
  }
  /** Figures start from the highest and names from the first. */
  const direction = (column: Sort): 'ascending' | 'descending' | undefined => {
    if (column !== sort) return undefined
    const rising = column === 'name' || column === 'user' || column === 'pid'
    return rising !== flipped ? 'ascending' : 'descending'
  }
  function detailsOf(process: Process): [string, string | null][] {
    return [
      [say('part.cpu'), process.core === null ? null : say('processes.of.core', { value: percentFine(process.core) })],
      [say('reading.started'), process.started === null ? null : lasting(panel.now - process.started)],
      [say('reading.parent'), process.parent === null ? null : parentName(process.parent)]
    ]
  }
  function parentName(pid: number): string {
    const name = processes.rows.find((process) => process.pid === pid)?.name
    return name ? `${name}, ${pid}` : String(pid)
  }

  async function copy(text: string, what: string): Promise<void> {
    copied = { what, done: await copyText(text) }
    setTimeout(() => (copied = null), COPIED_MS)
  }
  /** What a button that copies says, and for a moment whether it did. */
  function labelOf(what: 'pid' | 'name'): string {
    if (copied?.what !== what) return say(`processes.copy.${what}`)
    return say(copied.done ? 'processes.copied' : 'processes.notCopied')
  }
  function onkeydown(event: KeyboardEvent): void {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key]
    const row = (event.target as Element).closest('[data-pid]')
    if (event.key === 'Escape' && open !== null) open = null
    else if (by && row) {
      const buttons = [...table!.querySelectorAll<HTMLElement>('[data-pid] .name')]
      buttons[buttons.findIndex((button) => row.contains(button)) + by]?.focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  }
  function find(event: Event & { currentTarget: HTMLInputElement }): void {
    query = event.currentTarget.value
    limit = STEP
    kept = null
    open = null
  }
  /** The next ones come as the end of the list gets near. */
  function nearEnd(node: HTMLElement): () => void {
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && (limit += STEP), { root: node.closest('.scroll'), rootMargin: '400px' })
    observer.observe(node)
    return () => observer.disconnect()
  }
</script>

{#if processes.coming}
  <Coming height={620} words={processes.none?.text ?? ''} age={processes.coming} />
{:else if processes.none}
  <p class="none"><Hint note={processes.none} /></p>
{:else}
  <input type="search" placeholder={say('processes.find')} aria-label={say('processes.find')} value={query} oninput={find} />
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div onpointerenter={() => (over = true)} onpointerleave={() => (over = false)} {onkeydown}>
    <table bind:this={table}>
      <thead>
        <tr>
          <th aria-sort={direction(sort === 'pid' || sort === 'user' ? sort : 'name')}>
            {#each names as column (column.sort)}<button type="button" class={[column.sort === sort && 'on']} onclick={() => sortBy(column.sort)}>{column.name}</button>{/each}
          </th>
          {#each columns as column (column.sort)}
            <th class={column.sort} aria-sort={direction(column.sort)}><button type="button" class={[column.sort === sort && 'on']} onclick={() => sortBy(column.sort)}>{column.name}</button></th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each list.rows as process (process.pid)}
          <!-- The button with the name is the same for the keyboard. -->
          <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
          <tr data-pid={process.pid} class={[process.pid === open && 'open']} onclick={() => (open = open === process.pid ? null : process.pid)}>
            <td class="who"><ProgramIcon name={process.name} /><button type="button" class="name cut" aria-expanded={process.pid === open} aria-label={say('processes.details', { name: process.name, pid: String(process.pid) })}>{process.name}</button><small class="cut">{process.pid}{process.user ? `, ${process.user}` : ''}</small></td>
            {#each columns as column (column.sort)}<td class={[column.sort === sort && 'on']}>{weightOf(process, column.sort)}</td>{/each}
          </tr>
          {#if process.pid === open}
            <tr class="details">
              <td colspan={columns.length + 1}>
                <dl>{#each detailsOf(process) as [name, value] (name)}{#if value}<div><dt>{name}</dt><dd>{value}</dd></div>{/if}{/each}</dl>
                <p>
                  <button type="button" onclick={() => copy(String(process.pid), 'pid')}>{labelOf('pid')}</button>
                  <button type="button" onclick={() => copy(process.name, 'name')}>{labelOf('name')}</button>
                </p>
              </td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
    {#if !list.matched}
      <p class="none">{processes.complete ? say('processes.none') : say('processes.none.some', { count: processes.rows.length })}</p>
    {:else if more > 0}
      <button type="button" class="more" onclick={() => (limit += STEP)} {@attach nearEnd}>{say('processes.more', { count: Math.min(STEP, more) })}</button>
    {/if}
  </div>
{/if}

<style>
  .none { padding: 8px 0 4px; color: var(--muted); line-height: 18px; text-wrap: pretty; }
  input { margin-bottom: 10px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { padding: 5px 0; text-align: right; font-weight: 400; line-height: 17px; }
  th { padding-top: 0; color: var(--muted); }
  :is(th, td):first-child { text-align: left; }
  th.cpu { width: 56px; } th.memory { width: 72px; } th.energy { width: 56px; }
  th button:hover, th .on { color: var(--fg); }
  th .on { font-weight: 600; }
  th button + button { margin-left: 10px; }
  tbody tr:not(.details) { cursor: pointer; }
  tbody tr:not(.details):hover { background: color-mix(in srgb, var(--fg) 4%, transparent); }
  td { border-top: 1px solid var(--hair); color: var(--muted); }
  td.on { color: var(--fg); font-weight: 600; }
  .who { position: relative; padding-left: 22px; }
  .who > :global(.program-icon) { position: absolute; left: 0; top: 7px; }
  td .name { display: block; max-width: 100%; color: var(--fg); }
  td small { display: block; line-height: 14px; }
  .details td { border-top: 0; padding: 0 0 9px; text-align: left; }
  .details dl { padding: 2px 10px; border-radius: 9px; background: var(--press); }
  .details dl div { display: flex; justify-content: space-between; gap: 14px; padding: 3px 0; }
  .details dd { min-width: 0; overflow-wrap: anywhere; text-align: right; color: var(--fg); user-select: text; -webkit-user-select: text; }
  .details p { display: flex; gap: 8px; margin-top: 7px; }
  .details button { flex: 1; padding: 4px; border-radius: 8px; text-align: center; background: var(--track); color: var(--fg); }
  .details button:hover, .more:hover { background: color-mix(in srgb, var(--fg) 20%, var(--card)); }
  .more { width: 100%; margin-top: 8px; padding: 6px; border-radius: 9px; text-align: center; background: var(--track); }
  @media (max-width: 350px) {
    th button + button { margin-left: 7px; }
    th.cpu { width: 44px; }
    th.energy { width: 50px; }
    th.memory { width: 60px; }
  }
  /* With so little, what the figures and the heads can spare is for the names. */
  @media (max-width: 280px) {
    table { font-size: 12px; }
    th { font-size: 11px; }
    th button + button { margin-left: 6px; }
    th.cpu { width: 42px; }
    th.energy { width: 40px; }
    th.memory { width: 55px; }
    .who { padding-left: 19px; }
  }
</style>
