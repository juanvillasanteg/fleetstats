// The battery: what it holds, when it was charging, and what it will hold if it goes on as the system
// says or, where it says nothing, as it has been going.
import type { BatteryReading } from '../../../../src/model.ts'
import { lasting, percentChange } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { recentOf, seriesOf } from '../fleet.ts'
import { climbsOf, paceOf } from '../history.ts'
import { batteryOf, type Battery } from '../host.ts'
import { chartOf, graph, noteOf, oldOf, smallGraph, some, table, type Chart, type Host, type PartView } from '../view.ts'
import { spendersOf } from './processes.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** How fast it is emptying or filling up, in % an hour, if that is clear and is what the system says. */
function paceNow({ machine }: Host, { state }: BatteryReading): number | null {
  const series = recentOf(machine, 'bat')
  const pace = series && paceOf(series)
  return pace && state === (pace > 0 ? 'charging' : 'discharging') ? pace : null
}

/** How long until it is empty, or full, in ms. The system knows its battery better, when it says: one with
 *  an earlier version of the plugin does not while it charges with Windows. `own`: by how fast it goes. */
function leftOf(reading: BatteryReading, pace: number | null): { ms: number; own: boolean } | null {
  const { state, percent, minutesRemaining: minutes } = reading
  if (state !== 'charging' && state !== 'discharging') return null
  if (minutes && minutes > 0) return { ms: minutes * MINUTE, own: false }
  const points = state === 'charging' ? 100 - percent! : percent!
  return pace && points > 0 ? { ms: (points / Math.abs(pace)) * HOUR, own: true } : null
}

/** "41 min left", or "about 41 min left" and why it is only about. */
function sayLeft({ ms, own }: { ms: number; own: boolean }, charging: boolean): string | readonly [string, string] {
  const time = lasting(ms)
  if (own) return [say(charging ? 'note.toGo.about' : 'note.left.about', { time }), say('why.left')]
  return say(charging ? 'note.toGo' : 'note.left', { time })
}

function levelOf(host: Host, reading: BatteryReading, { low, words }: Battery): Chart | null {
  const { machine, fleet } = host
  const series = seriesOf(machine, 'bat')
  const charging = reading.state === 'charging'
  const left = leftOf(reading, paceNow(host, reading))
  return chartOf(host, 'bat', {
    title: say('block.level'),
    note: noteOf(left ? sayLeft(left, charging) : words, oldOf(reading.ageMs)),
    now: reading.percent,
    alarm: low,
    charging: series ? climbsOf(series, charging) : [],
    next: left ? { level: reading.percent!, to: charging ? 100 : 0, at: fleet.now + left.ms, charging } : null
  })
}

export const battery: PartView = {
  name: () => say('part.battery'),
  has: ({ machine, guest }) => !guest && batteryOf(machine.system?.battery) !== null,

  card(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    const level = reading && battery && levelOf(host, reading, battery)
    return level ? { figure: level.figure, note: level.note, battery, blocks: smallGraph(level) } : null
  },

  panel(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    if (!reading || !battery) return null
    return { blocks: [...graph(levelOf(host, reading, battery), 130), spendersOf(host), ...table([[say('reading.pace'), some(paceNow(host, reading), (pace) => say('reading.pace.hour', { pace: percentChange(pace) }))]])] }
  }
}
