// The processes: the heaviest few on the page and in the panels of what they use, and all of them in
// their own.
import { say } from '../../text/index.ts'
import { aboutList, type Weight } from '../processes.ts'
import { noteOf, type Block, type Host, type Note, type PartView } from '../view.ts'

/** Those that use the most of something, in the panel of that. */
export const heaviestOf = ({ processes }: Host, by: Weight, note?: Note): Block => ({ kind: 'heaviest', title: noteOf(say('part.processes')), ...(note && { note }), by, processes })

/** Those that weigh the most on the energy. Only a Mac measures it: elsewhere it is each one's share of
 *  the processor, which is most of what makes a computer draw. */
export const spendersOf = (host: Host): Block => (host.processes.hasEnergy ? heaviestOf(host, 'energy', noteOf(say('note.byEnergy'))) : heaviestOf(host, 'cpu', noteOf([say('note.byCpu'), say('why.byCpu')])))

export const processes: PartView = {
  tone: 'cpu',
  name: () => say('part.processes'),
  // What cannot be listed is said in its card: every system has processes.
  has: () => true,
  card: ({ processes, by }) => ({ figure: null, note: noteOf(), blocks: [{ kind: 'heaviest', by, processes }] }),
  panel: ({ processes, fleet }) => ({ blocks: processes.none ? [{ kind: 'processes' }] : [{ kind: 'processes' }, { kind: 'note', text: aboutList(processes, fleet.now) }] })
}
