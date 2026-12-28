<!-- What lies over the drawing of a graph and is read there, one of its stretches of time after another: with the pointer
     over it or with the arrow keys. In a panel some of them can be chosen too, to be told of together: dragging over them,
     with a finger that stays before it moves, or with Shift and the arrows. -->
<script lang="ts" module>
  import type { Span } from '../charts/slots.ts'

  export type Choice = {
    /** What is chosen, if anything is. */
    stretch: Span | null
    /** The time that is looked at, up to now. */
    over: Span
    onchoose: (stretch: Span | null) => void
  }
  /** What says how that is done to who does not see it: once in a panel, by this id. */
  export const HOW = 'how-to-choose'
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Attachment } from 'svelte/attachments'
  import { placeIn, placesOf, slotAt, spanOfPlaces, type Frame } from '../charts/slots.ts'
  import { START_PX } from './drag.ts'
  import { stepTo } from './keys.ts'

  type Props = {
    frame: Frame
    /** What is being read, by its place. */
    lit: number | null
    box?: DOMRectReadOnly | undefined
    label: string
    /** What it says now, in words. */
    value: string
    choice?: Choice | null
    onopen?: (() => void) | undefined
    /** It is one of several that the arrow keys go through, and the Tab key is for another. */
    skipped?: boolean
    children: Snippet
  }
  let { frame, lit = $bindable(), box = $bindable(), label, value, choice = null, onopen, skipped = false, children }: Props = $props()

  /** A finger that stays for this long chooses. One that moves before reads, or scrolls the panel. */
  const HOLD_MS = 350

  let root: HTMLElement
  const last = $derived(frame.n - 1)
  const at = $derived(lit === null ? null : Math.min(lit, last))
  const places = $derived(choice?.stretch ? placesOf(choice.stretch, frame, choice.over.to) : null)
  /** Whether what was chosen last goes back from where it began: its first place is the one that moves. */
  let isBackwards = $state(false)
  const head = $derived(places ? places[isBackwards ? 0 : 1] : last)
  // Once all of it is from before the graph, it is not there any more.
  $effect(() => {
    if (choice?.stretch && !places) choice.onchoose(null)
  })

  type Press = { id: number; x: number; y: number; /** The moment it was over, which goes on being that as the graph moves on. */ at: number; /** What was chosen before. */ before: Span | null; hold: ReturnType<typeof setTimeout> | undefined; moved: boolean; chooses: boolean }
  let press: Press | null = null
  /** Where the last drag ended: nothing is read until the pointer goes on from there. */
  let put: number | null = null

  const placeAt = (x: number): number => {
    const { left, width } = root.getBoundingClientRect()
    return slotAt(x - left, width, frame.n)
  }
  /** Chooses from one place to another, whichever comes first. */
  function choose(from: number, to: number): void {
    const next = spanOfPlaces(frame, Math.min(from, to), Math.max(from, to), choice!.over)
    isBackwards = to < from
    lit = null
    if (choice!.stretch?.from !== next.from || choice!.stretch.to !== next.to) choice!.onchoose(next)
  }
  function dragTo(x: number): void {
    press!.chooses = true
    choose(Math.max(0, placeIn(frame, press!.at)), placeAt(x))
  }
  /** Ends the press, if there is one, and gives it. */
  function end(): Press | null {
    const was = press
    clearTimeout(was?.hold)
    press = null
    return was
  }
  function cancel(): void {
    const was = end()
    if (was?.chooses) choice?.onchoose(was.before)
  }
  $effect(() => () => void end())

  function onpointerdown(event: PointerEvent): void {
    if (event.button !== 0 || press) return
    const { pointerId: id, clientX: x, clientY: y } = event
    press = { id, x, y, at: frame.start + (placeAt(x) + 0.5) * frame.step, before: choice!.stretch, hold: event.pointerType === 'touch' ? setTimeout(() => dragTo(x), HOLD_MS) : undefined, moved: false, chooses: false }
    root.setPointerCapture(id)
  }
  function onpointermove(event: PointerEvent): void {
    const { pointerId, clientX: x, clientY: y } = event
    if (press?.id === pointerId) {
      if (!press.chooses && Math.hypot(x - press.x, y - press.y) > START_PX) {
        press.moved = true
        clearTimeout(press.hold)
        // Only along the graph, and a finger not even so: it did not stay.
        press.chooses = press.hold === undefined && Math.abs(x - press.x) > START_PX
      }
      if (press.chooses) return dragTo(x)
    }
    if (put !== null && Math.abs(x - put) <= START_PX) return
    put = null
    lit = placeAt(x)
  }
  function onpointerup(event: PointerEvent): void {
    if (press?.id !== event.pointerId) return
    const { chooses, moved } = end()!
    const place = placeAt(event.clientX)
    if (chooses) put = event.clientX
    // A press out of what is chosen goes back to all of it.
    else if (!moved && places && (place < places[0] || place > places[1])) choice!.onchoose(null)
  }
  function onpointerleave(): void {
    lit = null
    put = null
  }
  /** While a finger chooses, the panel does not scroll nor open a menu. It is not passive: the browser would not listen to
   *  it then. */
  const holding: Attachment = (node) => {
    const still = (event: Event): void => {
      if (press?.chooses) event.preventDefault()
    }
    node.addEventListener('touchmove', still, { passive: false })
    node.addEventListener('contextmenu', still)
    return () => {
      node.removeEventListener('touchmove', still)
      node.removeEventListener('contextmenu', still)
    }
  }

  function goBack(): boolean {
    if (press?.chooses) cancel()
    else if (choice?.stretch) choice.onchoose(null)
    else return false
    lit = null
    return true
  }
  /** With Shift the place that moves is an end of what is chosen, and the other one stays. */
  function extend(key: string): boolean {
    const next = stepTo(key, places ? head : at, frame.n)
    if (next === null || next === undefined) return false
    choose(places ? places[isBackwards ? 1 : 0] : (at ?? last), next)
    return true
  }
  function read(key: string): boolean {
    const next = stepTo(key, at, frame.n, head)
    if (next !== undefined) lit = next
    else if (key === 'Enter' && onopen) onopen()
    else return false
    return true
  }
  function onkeydown(event: KeyboardEvent): void {
    const { key, shiftKey } = event
    if (!((key === 'Escape' && goBack()) || (shiftKey && choice && extend(key)) || read(key))) return
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<div
  bind:this={root}
  bind:contentRect={box}
  class={['plot', choice && 'chooses']}
  role="slider"
  tabindex={skipped ? -1 : 0}
  aria-label={label}
  aria-valuemin={1}
  aria-valuemax={frame.n}
  aria-valuenow={(at ?? head) + 1}
  aria-valuetext={value}
  aria-keyshortcuts={choice ? 'Shift+ArrowLeft Shift+ArrowRight' : undefined}
  aria-describedby={choice ? HOW : undefined}
  onpointerdown={choice ? onpointerdown : undefined}
  onpointerup={choice ? onpointerup : undefined}
  onpointercancel={choice ? cancel : undefined}
  {onpointermove}
  {onpointerleave}
  onblur={() => (lit = null)}
  {onkeydown}
  {@attach choice && holding}
>
  {@render children()}
</div>

<style>
  .plot { position: relative; height: 100%; touch-action: pan-y; overflow: clip; overflow-clip-margin: 6px; }
  .plot:focus-visible { outline-offset: 3px; border-radius: 3px; }
  .chooses { cursor: crosshair; }
</style>
