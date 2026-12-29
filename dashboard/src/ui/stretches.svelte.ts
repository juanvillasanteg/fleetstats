// The stretch that somebody has chosen in a panel, to be told what there was in it: of every graph with hours at once, or of
// the days, which are apart.
import type { Span } from '../charts/slots.ts'
import { BY_DAY } from '../model/view.ts'

/** `back`: it goes back from where it began, so its beginning is the end that moves. */
export type Stretch = Span & { back: boolean }
/** What a graph has to do with it. */
export type Chooser = {
  /** What is chosen of that graph, wherever that was done. */
  readonly stretch: Stretch | null
  /** Whether it was in this one. */
  readonly isHere: boolean
  /** With null, all of it again. */
  choose(stretch: Stretch | null): void
  /** Gives what puts back what is chosen now, wherever that was done: for a drag that is left. */
  hold(): () => void
}

const isByDay = (graph: string): boolean => graph === BY_DAY

export class Stretches {
  #chosen: { graph: string; stretch: Stretch } | null = $state.raw(null)

  /** For the graph that goes by this. */
  of(graph: string): Chooser {
    const own = (): Stretch | null => (this.#chosen && isByDay(this.#chosen.graph) === isByDay(graph) ? this.#chosen.stretch : null)
    const isHere = (): boolean => this.#chosen?.graph === graph
    return {
      get stretch() {
        return own()
      },
      get isHere() {
        return isHere()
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
  /** When the graph where it was chosen is not one of these any more, it goes on in the first that has it too, if any. */
  keep(graphs: () => readonly string[]): void {
    const was = this.#chosen
    if (!was || graphs().includes(was.graph)) return
    const graph = graphs().find((one) => isByDay(one) === isByDay(was.graph))
    this.#chosen = graph === undefined ? null : { ...was, graph }
  }
  /** All of every graph again; false when it was so. */
  clear(): boolean {
    const was = this.#chosen
    this.#chosen = null
    return was !== null
  }
}
