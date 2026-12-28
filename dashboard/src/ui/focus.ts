// Where the focus goes when what had it is not there any more. Only the DOM, as drag.ts.

/** Gives it to the first that can take it: one of these or, else, what a layer begins with. Some may be out of sight, as
 *  while the plugin starts again, or not be there. */
export function focusIn(layer: Element, ...these: (Element | null | undefined)[]): void {
  for (const to of [...these, layer.querySelector('[data-first]'), layer.querySelector('button')]) {
    if (to instanceof HTMLElement) to.focus({ preventScroll: true })
    if (layer.contains(document.activeElement)) return
  }
}
