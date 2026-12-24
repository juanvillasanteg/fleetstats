// What the overview says above its hosts, or instead of them: that it is starting, that Orca is
// not answering, or that some hosts are missing.
import type { FleetReadyView, FleetView } from '../data/binding.ts'
import { say } from '../text/index.ts'

export type Notice = { text: string; more: string | null; /** There is nothing else to show. */ alone: boolean }

export function noticeOf(view: FleetView | null): Notice | null {
  if (view && !view.ready && view.error) return { text: say('fleet.failed'), more: say('fleet.failed.more', { error: view.error }), alone: true }
  if (!view?.ready || !view.machines.length) return { text: say('fleet.connecting'), more: say('fleet.connecting.more'), alone: true }
  const text = missingFrom(view)
  return text === null ? null : { text, more: null, alone: false }
}

/** Whether this computer is the only one there is, and nothing is missing. */
export const isAlone = (view: FleetView | null): boolean => noticeOf(view) === null && view!.machines.length === 1 && view!.machines[0]!.kind === 'local'

/** What is wrong with a view that has hosts to show, the most serious first. */
function missingFrom(view: FleetReadyView): string | null {
  const cli = view.cli?.error ?? view.cli?.runError
  if (view.error) return say('fleet.error', { error: view.error })
  if (cli) return say('fleet.cli', { error: cli })
  return view.omitted ? say('fleet.omitted', { count: view.omitted }) : null
}
