// The processes: the heaviest few on the page, all of them in their panel.
import { say } from '../../text/index.ts'
import { aboutList, heaviest } from '../processes.ts'
import { note, type PartView } from '../view.ts'

export const processes: PartView = {
  tone: 'cpu',
  name: () => say('part.processes'),
  // What cannot be listed is said in its card: every system has processes.
  has: () => true,
  card: ({ processes, by }) => ({ figure: null, note: '', say: '', blocks: [{ kind: 'heaviest', title: null, note: '', by, groups: heaviest(processes, by, 5), processes, about: null }] }),
  panel: ({ processes, fleet }) => ({ say: '', blocks: processes.why ? [{ kind: 'processes' }] : [{ kind: 'processes' }, note(aboutList(processes, fleet.now))] })
}
