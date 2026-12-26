// The battery: what it holds, when it was charging, and what it will hold if it goes on as the system
// says or, where it says nothing, as it has been going. What goes in and out of it, and how worn it is.
import type { BatteryReading } from '../../../../src/model.ts'
import { batterySize, lasting, percent, percentChange, split, watts, wattsChange } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { recentOf, seriesOf } from '../fleet.ts'
import { chargesOf, paceOf } from '../history.ts'
import { batteryOf, type Battery } from '../host.ts'
import { chartOf, graph, noteOf, oldOf, smallGraph, some, table, type Block, type Chart, type Host, type PartView } from '../view.ts'
import { WATTS } from './power.ts'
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

/** It is in use beside a charger that is too small. */
const isShort = ({ state, source }: BatteryReading): boolean => state === 'discharging' && source === 'ac'

function levelOf(host: Host, reading: BatteryReading, { low, words }: Battery): Chart | null {
  const { machine, fleet } = host
  const series = seriesOf(machine, 'bat')
  const charging = reading.state === 'charging'
  const left = leftOf(reading, paceNow(host, reading))
  const short = isShort(reading) && ([say('note.plugged'), say('why.short')] as const)
  return chartOf(host, 'bat', {
    title: say('block.level'),
    // The time first: what comes after it is cut where there is no room.
    note: noteOf(left && sayLeft(left, charging), short || (!left && words), oldOf(reading.ageMs)),
    now: reading.percent,
    alarm: low,
    charging: series ? chargesOf(series, seriesOf(machine, 'flow'), charging) : [],
    next: left ? { level: reading.percent!, to: charging ? 100 : 0, at: fleet.now + left.ms, charging } : null
  })
}

/** The watts of now as text, and what they are. Only on battery are they those of the whole laptop, and then
 *  they have no sign: with one, they are what the battery takes or gives. */
function flowNow(reading: BatteryReading): { text: string; of: readonly [text: string, why: string] } | null {
  const { watts: now, state, source } = reading
  if (now === undefined) return null
  if (now === 0) return { text: wattsChange(0), of: [say('note.neither'), ''] }
  if (state === 'discharging' && source === 'battery') return { text: watts(-now), of: [say('note.whole'), say('why.whole')] }
  if (now > 0) return { text: wattsChange(now), of: [say('note.into'), say('why.into')] }
  return { text: wattsChange(now), of: [say('note.outOf'), isShort(reading) ? say('why.short') : ''] }
}

/** What has gone in and out of it, up and down from the middle. None of one that has always been full and
 *  plugged in, of which there is nothing to see. */
function flowOf(host: Host, reading: BatteryReading): Chart | null {
  const now = flowNow(reading)
  if (!reading.watts && !seriesOf(host.machine, 'flow')?.v.some(Boolean)) return null
  const chart = chartOf(host, 'flow', { title: say('part.power'), note: noteOf(now?.of, oldOf(reading.ageMs)), now: reading.watts ?? null, ...WATTS, show: wattsChange, axis: watts, bothWays: true })
  return chart && { ...chart, figure: now && split(now.text) }
}

/** How many times each battery has been charged. */
const countsOf = (cycles: readonly number[]): string => cycles.map((count) => figure(count)).join(' + ')

/** What is left of it, over what it was. One that is new can hold more than what is written on it, and is
 *  whole and no more. */
function healthOf({ wear }: BatteryReading): Block[] {
  if (!wear?.capacity) return []
  const { capacity: { now, new: first, unit }, cycles } = wear
  const full = Math.min(100, (now / first) * 100)
  const counted = cycles && (cycles.length > 1 ? say('note.cycles.each', { list: countsOf(cycles) }) : say('note.cycles', { count: cycles[0]! }))
  return [{
    kind: 'fill', even: true, full, title: noteOf([say('block.health'), say('why.health')]), ...(counted && { note: noteOf(counted) }), figure: split(percent(full)),
    left: say('note.holdsNow', { size: batterySize(now, unit) }), right: say('note.heldNew', { size: batterySize(first, unit) })
  }]
}

export const battery: PartView = {
  name: () => say('part.battery'),
  has: ({ machine, guest }) => !guest && batteryOf(machine.system?.battery) !== null,

  card(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    const level = reading && battery && levelOf(host, reading, battery)
    const flow = reading?.watts ? flowNow(reading) : null
    return level ? { figure: level.figure, note: level.note, ...(flow && { more: [flow.text], under: true }), battery, blocks: smallGraph(level) } : null
  },

  panel(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    if (!reading || !battery) return null
    const { wear } = reading
    return {
      blocks: [
        ...graph(levelOf(host, reading, battery), 130),
        ...graph(flowOf(host, reading), 104),
        ...healthOf(reading),
        spendersOf(host),
        ...table([
          [say('reading.cycles'), wear?.capacity ? null : some(wear?.cycles, countsOf)],
          [say('reading.pace'), some(paceNow(host, reading), (pace) => say('reading.pace.hour', { pace: percentChange(pace) }))]
        ])
      ]
    }
  }
}
