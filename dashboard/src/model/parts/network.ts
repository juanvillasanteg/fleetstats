// What comes in and what goes out of the default network interface.
import { speed, speedFull, traffic } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { daysOf } from '../days.ts'
import { isReadFromHere, seriesOf } from '../fleet.ts'
import { chartOf, leadOf, noteOf, notNow, oldOf, pairGraph, pairOf, type Host, type Note, type Pair, type PanelBlock, type PartView } from '../view.ts'

/** Traffic under this is background noise, bytes per second. */
const QUIET = 1e5

/** A rate of bytes in little room: "46M/s". */
const rate = (value: number): string => (value ? say('unit.perSecond', { value: speed(value) }) : '0')

/** How a rate of bytes is drawn. */
export const RATE = { show: speedFull, axis: rate, least: QUIET, boundless: true, sum: traffic }

function flow(host: Host): Pair | null {
  const net = host.machine.system?.net
  const down = chartOf(host, 'down', { ...RATE, title: say('block.received'), now: net?.rxBytesPerSec ?? null })
  const up = chartOf(host, 'up', { ...RATE, title: say('block.sent'), now: net?.txBytesPerSec ?? null })
  return pairOf('network', [down, up], [{ tone: 'network', mark: '↓' }, { tone: 'network', mark: '↑' }], {
    title: say('block.traffic'),
    note: noteOf(oldOf(net?.ageMs), net?.iface)
  })
}

const notYet = (): Note => noteOf([say('note.notYet'), say('why.notYet')])

export const network: PartView = {
  name: () => say('part.network'),
  has: ({ machine }) => Boolean(machine.system?.net) || seriesOf(machine, 'down') !== null,

  card(host) {
    const pair = flow(host)
    if (!pair) return { figure: null, note: notYet(), blocks: [] }
    const { figure, note } = leadOf(pair, null)
    const known = pair.halves.some(({ now }) => now !== null)
    return {
      figure: known ? figure : null,
      note: known ? noteOf(note.text, oldOf(host.machine.system?.net?.ageMs)) : notNow(),
      blocks: pairGraph(pair, { leads: true, under: 'moved' })
    }
  },

  panel(host) {
    const pair = flow(host)
    if (!pair) return { blocks: [], none: notYet() }
    const blocks: PanelBlock[] = pairGraph(pair, { height: 150 })
    if (host.traffic) blocks.push({ kind: 'days', days: daysOf(host.traffic, pair, isReadFromHere(host.machine)) })
    return { blocks }
  }
}
