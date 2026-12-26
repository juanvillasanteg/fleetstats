// The battery: what it holds, when it was charging, and what it will hold if the system is right about
// the time that is left.
import type { BatteryReading } from '../../../../src/model.ts'
import { lasting, percentChange } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { seriesOf } from '../fleet.ts'
import { climbsOf, paceOf } from '../history.ts'
import { batteryOf, type Battery } from '../host.ts'
import { chartOf, graph, noteOf, oldOf, smallGraph, table, type Chart, type Host, type PartView } from '../view.ts'
import { spendersOf } from './processes.ts'

const MINUTE = 60_000

/** How long until it is empty, or full, in ms: only as the system says. */
const leftOf = ({ state, minutesRemaining: minutes }: BatteryReading): number | null => (minutes && minutes > 0 && (state === 'charging' || state === 'discharging') ? minutes * MINUTE : null)

function levelOf(host: Host, reading: BatteryReading, { low, words }: Battery): Chart | null {
  const { machine, fleet } = host
  const series = seriesOf(machine, 'bat')
  const charging = reading.state === 'charging'
  const left = leftOf(reading)
  return chartOf(host, 'bat', {
    title: say('block.level'),
    note: noteOf(left ? say(charging ? 'note.toGo' : 'note.left', { time: lasting(left) }) : words, oldOf(reading.ageMs)),
    now: reading.percent,
    alarm: low,
    charging: series ? climbsOf(series, charging) : [],
    next: left ? { level: reading.percent!, to: charging ? 100 : 0, at: fleet.now + left, charging } : null
  })
}

/** How fast it is emptying or filling up, once it has done so for some minutes and still does. */
function paceNow({ machine }: Host, { state }: BatteryReading): string | null {
  const series = seriesOf(machine, 'bat')
  const pace = series && paceOf(series)
  return pace && state === (pace > 0 ? 'charging' : 'discharging') ? say('reading.pace.hour', { pace: percentChange(pace) }) : null
}

export const battery: PartView = {
  tone: 'rest',
  name: () => say('part.battery'),
  has: ({ machine, guest }) => !guest && batteryOf(machine.system?.battery) !== null,

  card(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    const level = reading && battery && levelOf(host, reading, battery)
    return level ? { figure: { value: String(battery.percent), unit: '%', red: battery.low }, note: level.note, battery, blocks: smallGraph(level) } : null
  },

  panel(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    if (!reading || !battery) return null
    return { blocks: [...graph(levelOf(host, reading, battery), 130), spendersOf(host), ...table([[say('reading.pace'), paceNow(host, reading)]])] }
  }
}
