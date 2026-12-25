// What the overview says above its hosts, or instead of them: that it is starting, that Orca is
// not answering, or that some hosts are missing.
import type { FleetReadyView, FleetView } from '../data/binding.ts'
import { say } from '../text/index.ts'
import { sentences } from './view.ts'

export type Notice = { text: string; more: string | null; /** There is nothing else to show. */ alone: boolean; /** The error as it came, for whoever points at it. */ error?: string }

export function noticeOf(view: FleetView | null): Notice | null {
  if (view && !view.ready && view.error) return { text: say('fleet.failed'), more: say('fleet.failed.more'), alone: true, error: view.error }
  if (!view?.ready || !view.machines.length) return { text: say('fleet.connecting'), more: say('fleet.connecting.more'), alone: true }
  const text = missingFrom(view)
  return text === null ? null : { text, more: null, alone: false }
}

/** Whether these are all the hosts there are. Not until Orca has said which it has, which takes longer
 *  than reading this computer. */
export const isListed = (view: FleetView | null): view is FleetReadyView => view?.ready === true && noticeOf(view) === null && view.cli?.listed === true

/** Whether Orca may still say which hosts it has. */
export const isWaiting = (view: FleetView | null): boolean => (view?.ready ? !view.cli?.listed && missingFrom(view) === null : !view?.error)

/** What is said of the hosts that are on their way to who cannot see their empty cards. */
export function awaitedOf(view: FleetView | null): string {
  const notice = noticeOf(view)
  return notice ? sentences(notice.text, notice.more) : say('fleet.coming')
}

/** Whether this computer is the only one there is. */
export const isAlone = (view: FleetView | null): boolean => isListed(view) && view.machines.length === 1 && view.machines[0]!.kind === 'local'

/** What is wrong with a view that has hosts to show, the most serious first. */
function missingFrom(view: FleetReadyView): string | null {
  const cli = view.cli?.error ?? view.cli?.runError
  if (view.error) return say('fleet.error', { error: view.error })
  if (cli) return say('fleet.cli', { error: cli })
  return view.omitted ? say('fleet.omitted', { count: view.omitted }) : null
}
