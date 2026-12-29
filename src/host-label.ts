// What a host is called, wherever a person reads it: in the panel and in the status bar. It is the name that they
// give it here or, with none, its own.
//
// That name is only of FleetStats on this computer. It is kept by the host's id (src/ssh-hosts.ts), it goes with the
// state of the host (`called`) to those two alone, and nothing else goes by it.
//
// Nor is `name` for all that leaves this computer. Of a paired host it is the one in Orca, but of one that Orca does
// not have it is how it is connected to over SSH, which never goes in the log, a beacon or an alert. There each says
// its own hostname or goes by its id (`alertName` in src/poller.ts). Orca shows an alert here and hands the same text
// on to the phones that are paired with it, so it cannot have one name for each.
import { clipText, oneLine, TEXT_LIMITS } from './bounds.ts'
import type { MachineState } from './model.ts'

export type Named = Pick<MachineState, 'kind' | 'host' | 'name' | 'called'>

/** What it goes by when the person gives it no name. This computer's own says less than that it is this one's
 *  Windows. */
export const ownName = ({ kind, host, name }: Named): string => (kind === 'local' && host.platform === 'win32' ? 'Windows' : name)
export const label = (machine: Named): string => machine.called ?? ownName(machine)

/** What takes no room of its own: marks that turn the text around, that part or join its letters or that stand for
 *  one that is missing; and half a letter. The three that some scripts and emoji are written with stay. */
const UNSEEN = /(?![\u200c\u200d\ufe0f])[\p{Default_Ignorable_Code_Point}\p{Cs}]/gu
/** Something to see, which those three, an accent on nothing and an empty Braille cell are not. */
const SEEN = /[^\s\u200c\u200d\u2800\p{M}]/u

/** The name that a person gives to a host, as it is kept: one line of up to TEXT_LIMITS.label, without what cannot
 *  be seen. Empty when there is nothing else, which is to give it none. */
export function givenName(written: unknown): string {
  const name = typeof written === 'string' ? clipText(oneLine(written.replace(UNSEEN, '')), TEXT_LIMITS.label).trim() : ''
  return SEEN.test(name) ? name : ''
}
