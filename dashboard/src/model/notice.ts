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

/** Whether Orca has said which hosts it has, which takes longer than reading this computer, and still answers. */
export const isKnown = (view: FleetView | null): view is FleetReadyView => view?.ready === true && view.machines.length > 0 && view.cli?.listed === true && troubleIn(view) === null

/** Whether these are all the hosts there are. */
export const isListed = (view: FleetView | null): view is FleetReadyView => isKnown(view) && !view.omitted

/** Whether Orca may still say which hosts it has. */
export const isWaiting = (view: FleetView | null): boolean => (view?.ready ? !view.cli?.listed && missingFrom(view) === null : !view?.error)

/** What is said of the hosts that are on their way to who cannot see their empty cards. */
export function awaitedOf(view: FleetView | null): string {
  const notice = noticeOf(view)
  return notice ? sentences(notice.text, notice.more) : say('fleet.coming')
}

/** What is wrong with a view that has hosts to show, the most serious first. */
const missingFrom = (view: FleetReadyView): string | null => troubleIn(view) ?? (view.omitted ? say('fleet.omitted', { count: view.omitted }) : null)

/** Why there is no news of the hosts, or of the others. */
function troubleIn(view: FleetReadyView): string | null {
  const cli = view.cli?.error ?? view.cli?.runError
  if (view.error) return say('fleet.error', { error: view.error })
  return cli ? say('fleet.cli', { error: cli }) : null
}
