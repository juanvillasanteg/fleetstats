// The battery: what it holds, when it was charging, and what it will hold if it goes on as the system
// says or, where it says nothing, as it has been going. What goes in and out of it, and how worn it is.
import type { BatteryReading } from '../../../../src/model.ts'
import { batterySize, lasting, longestTime, longestTo, percent, percentChange, pointsChange, split, watts, wattsChange } from '../../text/figures.ts'
import { figure, say } from '../../text/index.ts'
import { recentOf, seriesOf, type Machine } from '../fleet.ts'
import { chargesOf, paceOf } from '../history.ts'
import { batteryOf, type Battery } from '../host.ts'
import { chartOf, graph, joined, noteOf, oldOf, smallGraph, some, table, type Block, type Chart, type Host, type PartView, type Word } from '../view.ts'
import { WATTS } from './power.ts'
import { spendersOf } from './processes.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/** How fast it is emptying or filling up, in % an hour, if that is clear and is what the system says. A full one
 *  goes nowhere, though some systems say for a while that it charges. */
function paceNow({ machine }: Host, { state, percent }: BatteryReading): number | null {
  if (state === 'charging' && percent! >= 100) return null
  const series = recentOf(machine, 'bat')
  const pace = series && paceOf(series)
  return pace && state === (pace > 0 ? 'charging' : 'discharging') ? pace : null
}

/** From here up, %, a battery charges more and more slowly. */
const SLOWS_FROM = 80

/** `about`: why it is only an estimate, if it is no more than that. */
type Left = { ms: number; about: string | null }

/** How long until it is empty, or full, in ms. The system knows its battery better, when it says: one with
 *  an earlier version of the plugin does not while it charges with Windows, and then it is by how fast it goes.
 *  Only a Mac counts on what slows down near the end. */
function leftOf({ host }: Machine, { state, percent, minutesRemaining: minutes }: BatteryReading, pace: number | null): Left | null {
  if (state !== 'charging' && state !== 'discharging') return null
  if (minutes && minutes > 0) return { ms: minutes * MINUTE, about: state === 'charging' && percent! >= SLOWS_FROM && host.platform !== 'darwin' ? say('why.slows') : null }
  const points = state === 'charging' ? 100 - percent! : percent!
  return pace && points > 0 ? { ms: (points / Math.abs(pace)) * HOUR, about: say('why.left') } : null
}

/** "41 min left", or "about 41 min left" and why it is only about. */
function sayLeft({ ms, about }: Left, charging: boolean): Word {
  const told = (time: string): string => say(about ? (charging ? 'note.toGo.about' : 'note.left.about') : charging ? 'note.toGo' : 'note.left', { time })
  return [told(lasting(ms)), about ?? '', told(longestTime())]
}

/** It is in use though it is plugged in: its charger gives too little, or it is let down to a limit. */
const isPluggedInUse = ({ state, source }: BatteryReading): boolean => state === 'discharging' && source === 'ac'

function levelOf(host: Host, reading: BatteryReading, { low, words }: Battery): Chart | null {
  const { machine, fleet } = host
  const series = seriesOf(machine, 'bat')
  const charging = reading.state === 'charging'
  const left = leftOf(machine, reading, paceNow(host, reading))
  const plugged = isPluggedInUse(reading) && ([say('note.plugged'), say('why.pluggedInUse')] as const)
  return chartOf(host, 'bat', {
    title: say('block.level'),
    // The time first: what comes after it is cut where there is no room.
    note: noteOf(left && sayLeft(left, charging), plugged || (!left && words), oldOf(reading.ageMs)),
    now: reading.percent,
    alarm: low,
    charging: series ? chargesOf(series, seriesOf(machine, 'flow'), charging) : [],
    next: left ? { level: reading.percent!, to: charging ? 100 : 0, at: fleet.now + left.ms, charging } : null,
    change: pointsChange
  })
}

/** The watts of now as text, and what they are. Only on battery are they those of the whole laptop, and then
 *  they have no sign: with one, they are what the battery takes or gives. `most`: the longest that they can be. */
function flowNow(reading: BatteryReading): { text: string; most: string; of: readonly [text: string, why: string] } | null {
  const { watts: now, state, source } = reading
  if (now === undefined) return null
  const isWhole = state === 'discharging' && source === 'battery'
  const told = isWhole ? (value: number): string => watts(-value) : wattsChange
  const both = { text: told(now), most: told(Math.sign(now) * longestTo()) }
  if (now === 0) return { ...both, of: [say('note.neither'), ''] }
  if (isWhole) return { ...both, of: [say('note.whole'), say('why.whole')] }
  if (now > 0) return { ...both, of: [say('note.into'), say('why.into')] }
  return { ...both, of: [say('note.outOf'), isPluggedInUse(reading) ? say('why.pluggedInUse') : ''] }
}

/** What has gone in and out of it, up and down from the middle: also of one that has always been
 *  full and plugged in, for zero is a reading like any other. */
function flowOf(host: Host, reading: BatteryReading): Chart | null {
  const now = flowNow(reading)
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
    if (!level) return null
    const { figure, note } = level
    // The watts go under the figure with the time, so they count for how long that can be.
    return { figure, note: flow ? { ...note, most: joined([note.most ?? note.text, flow.most]) } : note, ...(flow && { more: [flow.text], under: true }), battery, blocks: smallGraph(level) }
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
