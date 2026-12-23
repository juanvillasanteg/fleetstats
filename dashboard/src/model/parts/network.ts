// What comes in and what goes out of the default network interface.
import { clock, inWords, lasting, speed, speedFull, split, traffic } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { seriesOf } from '../fleet.ts'
import { summaryOf, toldOf, totalOf } from '../history.ts'
import { chartOf, graph, oldNote, sentences, some, table, type Chart, type Host, type PartView } from '../view.ts'

/** Traffic under this is background noise, bytes per second. */
const QUIET = 1e5

function chartFor(host: Host, name: 'down' | 'up', title: string): Chart | null {
  const net = host.machine.system?.net
  return chartOf(host, name, { title, show: speedFull, axis: (value) => (value ? say('unit.perSecond', { value: speed(value) }) : '0'), least: QUIET, now: name === 'down' ? net?.rxBytesPerSec : net?.txBytesPerSec })
}

function sayNetwork({ machine, fleet }: Host): string {
  const net = machine.system?.net
  if (!net) return say('say.notNow')
  const down = net.rxBytesPerSec
  if (down === null) return say('say.net.none')
  if (down >= QUIET) return sentences(say('say.net.fast', { time: lasting(1e12 / down) }), oldNote(net.ageMs))
  const series = seriesOf(machine, 'down')
  const summary = series && summaryOf(series, fleet.period, fleet.now)
  if (summary && summary.high >= QUIET) return say('say.net.reached', { speed: speedFull(summary.high), at: clock(summary.highAt) })
  const told = toldOf(series, fleet.period, fleet.now)
  return told ? say('say.net.silent', { time: inWords(told.ms) }) : say('say.net.quiet')
}

export const network: PartView = {
  tone: 'rest',
  name: () => say('part.network'),
  has: ({ machine }) => Boolean(machine.system?.net) || seriesOf(machine, 'down') !== null,

  card(host) {
    const net = host.machine.system?.net
    const down = chartFor(host, 'down', say('block.received'))
    const up = chartFor(host, 'up', say('block.sent'))
    const figure = split(some(net?.rxBytesPerSec, speedFull) ?? '–')
    return {
      figure: { ...figure, value: `↓${figure.value}` },
      note: `↑${some(net?.txBytesPerSec, (value) => say('unit.perSecond', { value: speed(value) })) ?? '–'}`,
      say: sayNetwork(host),
      blocks: down && up ? [{ kind: 'flow', down, up }] : []
    }
  },

  panel(host) {
    const { machine, fleet } = host
    const told = toldOf(seriesOf(machine, 'down'), fleet.period, fleet.now)
    const time = told ? inWords(told.ms) : ''
    const moved = (name: 'down' | 'up'): string | null => told && some(seriesOf(machine, name), (series) => traffic(totalOf(series, told.ms, fleet.now)))
    return {
      say: sayNetwork(host),
      blocks: [
        ...graph(chartFor(host, 'down', say('block.received'))),
        ...graph(chartFor(host, 'up', say('block.sent'))),
        table([
          [say('reading.receivedIn', { time }), moved('down')],
          [say('reading.sentIn', { time }), moved('up')],
          [say('reading.interface'), machine.system?.net?.iface]
        ])
      ]
    }
  }
}
