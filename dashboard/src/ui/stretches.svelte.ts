// The stretch that somebody has chosen in a panel, to be told what there was in it: of one of its graphs at a time.
import type { Span } from '../charts/slots.ts'

/** `back`: it goes back from where it began, so its beginning is the end that moves. */
export type Stretch = Span & { back: boolean }
/** What a graph has to do with it. */
export type Chooser = {
  /** What is chosen of that graph. */
  readonly stretch: Stretch | null
  /** With null, all of it again. */
  choose(stretch: Stretch | null): void
  /** Gives what puts back all that is chosen now, in whichever graph: for a drag that is left. */
  hold(): () => void
}

export class Stretches {
  #chosen: { graph: string; stretch: Stretch } | null = $state.raw(null)

  /** For the graph that goes by this. */
  of(graph: string): Chooser {
    const own = (): Stretch | null => (this.#chosen?.graph === graph ? this.#chosen.stretch : null)
    return {
      get stretch() {
        return own()
      },
      choose: (stretch) => {
        if (stretch) this.#chosen = { graph, stretch }
        else if (own()) this.#chosen = null
      },
      hold: () => {
        const was = this.#chosen
        return () => void (this.#chosen = was)
      }
    }
  }
  /** Forgets what is chosen of a graph that is not one of these any more. */
  keep(graphs: () => readonly string[]): void {
    if (this.#chosen && !graphs().includes(this.#chosen.graph)) this.#chosen = null
  }
  /** All of every graph again; false when it was so. */
  clear(): boolean {
    const was = this.#chosen
    this.#chosen = null
    return was !== null
  }
}
