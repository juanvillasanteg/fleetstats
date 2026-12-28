// The stretch that somebody has chosen in a panel, to be told what there was in it: of one of its graphs at a time.
import type { Span } from '../charts/slots.ts'

export class Stretches {
  #chosen: { graph: string; stretch: Span } | null = $state.raw(null)

  of(graph: string): Span | null {
    return this.#chosen?.graph === graph ? this.#chosen.stretch : null
  }
  /** With null, all of that graph again. */
  choose(graph: string, stretch: Span | null): void {
    if (stretch) this.#chosen = { graph, stretch }
    else if (this.of(graph)) this.#chosen = null
  }
  /** All of every graph again; false when it was so. */
  clear(): boolean {
    const was = this.#chosen
    this.#chosen = null
    return was !== null
  }
}
