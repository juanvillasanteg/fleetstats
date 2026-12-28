<!-- What lies over the drawing of a graph and is read there, one of its stretches of time after another: with the pointer
     over it or with the arrow keys. In a panel some of them can be chosen too, to be told of together: dragging over them,
     with a finger that stays before it moves, or with Shift and the arrows. -->
<script lang="ts" module>
  import type { Span } from '../charts/slots.ts'
  import type { Chooser } from './stretches.svelte.ts'

  /** `over`: the time that is looked at, up to now. */
  export type Choice = { chooser: Chooser; over: Span }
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
  const stretch = $derived(choice?.chooser.stretch ?? null)
  const places = $derived(stretch && placesOf(stretch, frame, choice!.over.to))
  /** The end of it that moves, and the one that stays. */
  const [head, tail] = $derived(!places ? [last, last] : stretch!.back ? places : [places[1], places[0]])
  // Once all of it is from before the graph where it was chosen, it is not there any more. One with wider bars may have
  // none of it before.
  $effect(() => {
    if (stretch && !places && choice!.chooser.isHere) choice!.chooser.choose(null)
  })

  type Press = { id: number; x: number; y: number; /** The moment it was over, which goes on being that as the graph moves on. */ at: number; /** Puts back what was chosen before. */ leave: () => void; hold: ReturnType<typeof setTimeout> | undefined; moved: boolean; chooses: boolean }
  let press: Press | null = null
  /** Where the last drag ended: nothing is read until the pointer goes on from there. */
  let put: number | null = null

  const placeAt = (x: number): number => {
    const { left, width } = root.getBoundingClientRect()
    return slotAt(x - left, width, frame.n)
  }
  /** Chooses from one place to another, whichever comes first. */
  function choose(from: number, to: number): void {
    const next = { ...spanOfPlaces(frame, Math.min(from, to), Math.max(from, to), choice!.over), back: to < from }
    // With the keys the end that stays does so at its moment, wherever the bars of this graph begin.
    if (!press && places && stretch!.back === next.back) next[next.back ? 'to' : 'from'] = stretch![next.back ? 'to' : 'from']
    lit = null
    if (stretch?.from !== next.from || stretch.to !== next.to || stretch.back !== next.back) choice!.chooser.choose(next)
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
    if (was?.chooses) was.leave()
  }
  $effect(() => () => void end())

  function onpointerdown(event: PointerEvent): void {
    const { pointerId: id, clientX: x, clientY: y } = event
    if (event.button !== 0 || (press && press.id !== id)) return
    end()
    press = { id, x, y, at: frame.start + (placeAt(x) + 0.5) * frame.step, leave: choice!.chooser.hold(), hold: event.pointerType === 'touch' ? setTimeout(() => dragTo(x), HOLD_MS) : undefined, moved: false, chooses: false }
    root.setPointerCapture(id)
  }
  function onpointermove(event: PointerEvent): void {
    const { pointerId, clientX: x, clientY: y } = event
    // Nobody said that it was let go, as where a menu of the system comes up with the press.
    if (press?.id === pointerId && !(event.buttons & 1)) end()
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
    else if (!moved && stretch && !(places && place >= places[0] && place <= places[1])) choice!.chooser.choose(null)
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
    else if (stretch) choice!.chooser.choose(null)
    else return false
    lit = null
    return true
  }
  /** With Shift the place that moves is an end of what is chosen, and the other one stays. */
  function extend(key: string): boolean {
    const next = stepTo(key, places ? head : at, frame.n)
    if (next === null || next === undefined) return false
    choose(places ? tail : (at ?? last), next)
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
