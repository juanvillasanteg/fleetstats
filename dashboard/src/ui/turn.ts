// Opening a host that is in one line of the overview, or putting it back in one. Only the DOM, as drag.ts.
import { EASE, isCalm } from './drag.ts'

const TURN_MS = 240

/** The one on its way: only the overview has something to open. */
let move: Animation | undefined

/** Runs `change`, which gives the rows of a grid other heights at once, and takes each of them there little by little: so
 *  all that is in the list gives way, or makes the most of the room there is, as in any moment between the two. */
export function turnRows(list: HTMLElement, change: () => void): void {
  const heights = (): string => getComputedStyle(list).gridTemplateRows
  const from = heights()
  move?.cancel()
  change()
  const to = heights()
  // Those of two lists of another length have nothing in between.
  const isMoving = !isCalm() && from !== to && from.split(' ').length === to.split(' ').length
  list.classList.toggle('turning', isMoving)
  if (!isMoving) return
  move = list.animate([{ gridTemplateRows: from }, { gridTemplateRows: to }], { duration: TURN_MS, easing: EASE })
  move.onfinish = () => list.classList.remove('turning')
}
