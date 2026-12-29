// The height of a sheet that is as tall as what it has. It rests on the bottom of the panel, so when something in it
// comes or goes only what is over that has to move, with the edge of the sheet, and it does so little by little. Each
// thing that can come or go by itself is in a part of its own (Fit.svelte). Only the DOM, as drag.ts.
import { EASE, isCalm } from './drag.ts'

const FIT_MS = 240
/** Less than this is not seen, and is what there may be between two ways of measuring the same. */
const LEAST_PX = 1

/** Has the parts of a sheet go to their new height when what is in them changes, but not when it is the panel that is
 *  given another size. `stead`: how tall the sheet was that this one takes the place of, for it to go on from there.
 *  Returns what undoes it. */
export function fitted(sheet: HTMLElement, stead?: number): () => void {
  /** How tall each part was the last time it was drawn, on its way or not. */
  const drawn = new WeakMap<Element, number>()
  /** Those on their way, and to what height. */
  const moves = new Map<Element, { move: Animation; to: number }>()
  /** A button of the sheet is being pressed: it stays under the pointer until it is let go. */
  let isPressed = false

  const sizes = new ResizeObserver((parts) => {
    for (const { target, contentRect } of parts) drawn.set(target, contentRect.height)
  })

  function look(): void {
    // The innermost first, which is then as tall as it was: what is around it has nothing to do.
    for (const part of [...sheet.querySelectorAll<HTMLElement>('.fit')].reverse()) {
      const from = drawn.get(part)
      sizes.observe(part)
      // This also settles how far down the sheet is gone, if there is less in it: what has come is in sight from the
      // start.
      const to = part.firstElementChild!.getBoundingClientRect().height
      const last = moves.get(part)
      if (from === undefined || Math.abs(to - (last?.to ?? from)) < LEAST_PX) continue
      last?.move.cancel()
      moves.delete(part)
      if (isCalm() && !isPressed) continue
      const move = part.animate([{ height: `${from}px`, overflow: 'visible clip' }, { height: `${to}px`, overflow: 'visible clip' }], { duration: FIT_MS, easing: EASE })
      if (isPressed) move.pause()
      moves.set(part, { move, to })
      move.onfinish = () => {
        moves.delete(part)
        // Whatever of its way has been drawn: where a frame takes longer than all of it, that is only how it began.
        drawn.set(part, to)
        // One of the parts in it may have grown meanwhile.
        look()
      }
    }
  }
  if (stead !== undefined) {
    // All of the difference is of what is under its header, also of what there is no room for and has to be scrolled.
    const list = sheet.querySelector('.scroll')!
    const all = list.querySelector('.fit')!
    const whole = sheet.clientHeight + list.scrollHeight - list.clientHeight
    drawn.set(all, all.clientHeight - (whole - stead))
  }
  const changes = new MutationObserver(look)
  changes.observe(sheet, { subtree: true, childList: true, characterData: true, attributeFilter: ['hidden'] })
  look()

  const press = (): void => {
    isPressed = true
    for (const { move } of moves.values()) move.pause()
  }
  const release = (): void => {
    isPressed = false
    for (const { move } of moves.values()) isCalm() ? move.finish() : move.play()
  }
  const ends = ['pointerup', 'pointercancel', 'blur'] as const
  sheet.addEventListener('pointerdown', press)
  for (const end of ends) window.addEventListener(end, release)
  return () => {
    sizes.disconnect()
    changes.disconnect()
    for (const end of ends) window.removeEventListener(end, release)
  }
}
