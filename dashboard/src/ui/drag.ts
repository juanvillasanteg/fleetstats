// Moving the cards of a list: dragged with the pointer, or by one place with a glide. Only the
// DOM: the list tells who asks the new order, and the caller puts the cards in it.

export const EASE = 'cubic-bezier(.22, .8, .3, 1)'
const SETTLE_MS = 200
/** A press becomes a drag when it moves this far. */
export const START_PX = 6
/** Near the edges of the list it scrolls. */
const EDGE_PX = 36
const SCROLL_PX = 7

export const isCalm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches

/** `ids` with the one at `from` moved to `to`. */
function movedTo(ids: readonly string[], from: number, to: number): string[] {
  const out = ids.slice()
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}

/** What can be moved in a list says there what it goes by. */
const cardsOf = (list: HTMLElement): HTMLElement[] => [...list.querySelectorAll<HTMLElement>(':scope > [data-moves]')]

/** Runs `change`, which puts the cards in another order at once, and glides each to its place. */
function glide(list: HTMLElement, change: () => void): void {
  const before = new Map(cardsOf(list).map((card) => [card, card.getBoundingClientRect().top]))
  change()
  if (isCalm()) return
  for (const [card, top] of before) {
    const by = top - card.getBoundingClientRect().top
    if (by) card.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 220, easing: EASE })
  }
}

/** Which way Alt and an arrow move what has the focus: up, down, or null when the key is for something else. */
export const wayOf = ({ altKey, key }: KeyboardEvent): -1 | 1 | null => (!altKey ? null : key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : null)

/** Moves the card `id` by one place, if there is one, as `onmove` puts it. */
export function moveBy(list: HTMLElement, id: string, by: -1 | 1, onmove: DragOptions['onmove']): void {
  const ids = cardsOf(list).map((card) => card.dataset.moves!)
  const from = ids.indexOf(id)
  if (from < 0 || !ids[from + by]) return
  const focused = document.activeElement as HTMLElement
  glide(list, () => onmove(ids, movedTo(ids, from, from + by), id))
  // Moving a card in the page takes the focus from what is in it.
  focused.focus({ preventScroll: true })
  focused.closest('[data-moves]')?.scrollIntoView({ block: 'nearest' })
}

type Drag = {
  card: HTMLElement
  pointer: number
  /** Where it was pressed, and where the pointer is now. */
  x: number
  y: number
  now: number
  lifted: { cards: { el: HTMLElement; top: number; height: number }[]; from: number; to: number; gap: number; scroll: number } | null
}

export type DragOptions = {
  /** A card was picked up (true) or put down (false): nothing else should move meanwhile. */
  onhold(held: boolean): void
  /** The cards that were as in `before` (their ids) are as in `after`, because `id` was moved: put them so at once. There
   *  may be others by now. */
  onmove(before: string[], after: string[], id: string): void
  /** Whether a press there may pick up its card: anywhere when absent, but not with a finger, which scrolls the list. */
  starts?(pressed: Element, byFinger: boolean): boolean
}

/** Lets the cards of `list` (its children with a `data-moves`) be dragged. Returns what undoes it. */
export function draggable(list: HTMLElement, { onhold, onmove, starts = (_, byFinger) => !byFinger }: DragOptions): () => void {
  let drag: Drag | null = null
  let settling = false
  /** The click that ends a drag opens nothing. */
  let muted = false

  function lift(d: Drag): void {
    const cards = cardsOf(list).map((el) => ({ el, top: el.offsetTop, height: el.offsetHeight }))
    const from = cards.findIndex(({ el }) => el === d.card)
    if (cards.length < 2 || from < 0) return
    d.lifted = { cards, from, to: from, gap: cards[1]!.top - cards[0]!.top - cards[0]!.height, scroll: list.scrollTop }
    list.classList.add('dragging')
    d.card.classList.add('lifted')
    d.card.setPointerCapture(d.pointer)
    muted = true
    onhold(true)
    if (list.scrollHeight > list.clientHeight) requestAnimationFrame(() => scroll(d))
  }

  function scroll(d: Drag): void {
    if (drag !== d) return
    const box = list.getBoundingClientRect()
    const before = list.scrollTop
    let by = 0
    if (d.now < box.top + EDGE_PX) by = -SCROLL_PX
    else if (d.now > box.bottom - EDGE_PX) by = SCROLL_PX
    list.scrollTop += by
    if (list.scrollTop !== before) carry(d)
    requestAnimationFrame(() => scroll(d))
  }

  /** The card follows the pointer, and the ones it passes make room. */
  function carry(d: Drag): void {
    const { cards, from, gap, scroll: start } = d.lifted!
    const me = cards[from]!
    const last = cards.at(-1)!
    const by = Math.max(cards[0]!.top - me.top - 10, Math.min(last.top + last.height - me.top - me.height + 10, d.now - d.y + list.scrollTop - start))
    const top = me.top + by
    let to = from
    cards.forEach(({ top: t, height }, i) => {
      const middle = t + height / 2
      if (i < from && top < middle) to = Math.min(to, i)
      if (i > from && top + me.height > middle) to = Math.max(to, i)
    })
    d.lifted!.to = to
    me.el.style.transform = `translateY(${by}px) scale(1.015)`
    cards.forEach(({ el }, i) => {
      if (i === from) return
      let room = 0
      if (i >= to && i < from) room = me.height + gap
      else if (i <= to && i > from) room = -me.height - gap
      el.style.transform = room ? `translateY(${room}px)` : ''
    })
  }

  /** Puts it down: it settles where it goes, and only then is the list in its new order. */
  function drop(cancelled: boolean): void {
    const d = drag
    drag = null
    if (!d?.lifted) return
    const { cards, from, gap } = d.lifted
    const to = cancelled ? from : d.lifted.to
    if (cancelled) for (const { el } of cards) if (el !== d.card) el.style.transform = ''
    const passed = cards.slice(Math.min(from, to), Math.max(from, to) + 1).filter(({ el }) => el !== d.card)
    const by = passed.reduce((sum, { height }) => sum + height + gap, 0) * Math.sign(to - from)
    settling = true
    d.card.classList.add('settling')
    d.card.style.transform = `translateY(${by}px)`
    setTimeout(
      () => {
        list.classList.remove('dragging')
        d.card.classList.remove('lifted', 'settling')
        for (const { el } of cards) el.style.transform = ''
        settling = false
        onhold(false)
        const ids = cards.map(({ el }) => el.dataset.moves!)
        if (to !== from) onmove(ids, movedTo(ids, from, to), ids[from]!)
      },
      isCalm() ? 0 : SETTLE_MS
    )
  }

  const onDown = (event: PointerEvent): void => {
    const pressed = event.target as Element
    const card = pressed.closest<HTMLElement>('[data-moves]')
    if (!card || card.parentElement !== list || event.button !== 0 || !starts(pressed, event.pointerType === 'touch') || drag || settling) return
    drag = { card, pointer: event.pointerId, x: event.clientX, y: event.clientY, now: event.clientY, lifted: null }
  }
  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || event.pointerId !== drag.pointer) return
    drag.now = event.clientY
    if (!drag.lifted && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > START_PX) lift(drag)
    if (drag.lifted) carry(drag)
  }
  const onUp = (): void => {
    drop(false)
    // Its click comes right after this.
    setTimeout(() => (muted = false), 0)
  }
  const onClick = (event: MouseEvent): void => {
    if (muted) event.stopPropagation()
  }
  const onCancel = (): void => {
    drop(true)
    muted = false
  }
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !drag?.lifted) return
    event.stopPropagation()
    drop(true)
  }

  list.addEventListener('pointerdown', onDown)
  list.addEventListener('click', onClick, { capture: true })
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('blur', onCancel)
  window.addEventListener('keydown', onKey, { capture: true })
  return () => {
    list.removeEventListener('pointerdown', onDown)
    list.removeEventListener('click', onClick, { capture: true })
    window.removeEventListener('pointermove', onPointerMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('blur', onCancel)
    window.removeEventListener('keydown', onKey, { capture: true })
  }
}
