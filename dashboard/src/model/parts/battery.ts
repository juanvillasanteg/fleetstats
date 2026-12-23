// The battery: what it holds, and when it runs out or fills up if it goes on as it is going.
import type { BatteryReading } from '../../../../src/model.ts'
import { clock, lasting, percent, percentChange, watts } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { seriesOf } from '../fleet.ts'
import { paceOf } from '../history.ts'
import { batteryOf } from '../host.ts'
import { chartOf, graph, oldNote, sentences, some, table, type Block, type Host, type PartView } from '../view.ts'
import { energyBlock } from './power.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
/** A battery that has moved less than this since it last turned round is going nowhere clear. */
const CLEAR_POINTS = 1

type Outlook = {
  /** % an hour, negative while it empties. */
  pace: number
  /** Since when it goes this way, and the moment it ends, full or empty. */
  since: number
  from: number
  at: number
}

/** Where the charge is heading: only when it has been moving one way for some minutes and still is. */
function outlookOf({ machine, fleet }: Host, reading: BatteryReading): Outlook | null {
  const series = seriesOf(machine, 'bat')
  const perHour = series && paceOf(series)
  const level = reading.percent
  if (!series || !perHour || level === null) return null
  if ((reading.state === 'discharging' && perHour > 0) || (reading.state === 'charging' && perHour < 0)) return null
  if (reading.state !== 'charging' && reading.state !== 'discharging') return null
  // Back to where it last turned round.
  let i = series.v.length - 1
  while (i > 0 && (typeof series.v[i - 1] !== 'number' || (series.v[i - 1]! - series.v[i]!) * perHour <= 0)) i -= 1
  const from = series.v[i]!
  if (Math.abs(level - from) < CLEAR_POINTS) return null
  const own = ((perHour > 0 ? 100 - level : level) / Math.abs(perHour)) * HOUR
  // The system knows its battery better, when it says.
  const left = reading.minutesRemaining ? reading.minutesRemaining * MINUTE : own
  return left > 0 ? { pace: perHour, since: series.t[i]!, from, at: fleet.now + left } : null
}

function sayBattery(reading: BatteryReading, outlook: Outlook | null, withPace: boolean): string {
  if (outlook) {
    const values = { at: clock(outlook.at), pace: percent(Math.abs(outlook.pace)) }
    if (outlook.pace < 0) return say(withPace ? 'say.battery.emptyPace' : 'say.battery.empty', values)
    return say(withPace ? 'say.battery.fullPace' : 'say.battery.full', values)
  }
  if (reading.state === 'charging') return say('say.battery.charging')
  if (reading.state === 'discharging' || reading.source === 'battery' || reading.source === 'ups') return say('say.battery.using')
  return say((reading.percent ?? 0) >= 99 || reading.state === 'charged' ? 'say.battery.done' : 'say.battery.plugged')
}

/** What it has done and what is to come, as one line to its end. */
function chargeBlock({ now }: { now: number }, level: number, { pace, since, from, at }: Outlook): Block {
  return { kind: 'charge', title: say(pace < 0 ? 'block.untilEmpty' : 'block.untilFull'), note: lasting(at - now), past: (now - since) / MINUTE, next: (at - now) / MINUTE, from, now: level, to: pace < 0 ? 0 : 100, ends: clock(at) }
}

export const battery: PartView = {
  tone: 'rest',
  name: () => say('part.battery'),
  has: ({ machine, guest }) => !guest && batteryOf(machine.system?.battery) !== null,

  card(host) {
    const reading = host.machine.system?.battery
    const battery = batteryOf(reading)
    if (!reading || !battery) return null
    const outlook = outlookOf(host, reading)
    const left = outlook && lasting(outlook.at - host.fleet.now)
    return {
      figure: { value: String(battery.percent), unit: '%', red: battery.low },
      note: '',
      battery,
      say: sentences(sayBattery(reading, outlook, false), oldNote(reading.ageMs)),
      blocks: [{ kind: 'fill', full: battery.percent, left: left ? say(outlook.pace < 0 ? 'note.left' : 'note.toGo', { time: left }) : battery.words, right: outlook ? say('unit.perHour', { value: percentChange(outlook.pace) }) : '', red: battery.low, flip: true }]
    }
  },

  panel(host) {
    const { machine, fleet } = host
    const reading = machine.system?.battery
    const battery = batteryOf(reading)
    if (!reading || !battery) return { say: say('say.notNow'), blocks: [] }
    const outlook = outlookOf(host, reading)
    const system = some(reading.minutesRemaining, (minutes) => (minutes > 0 ? lasting(minutes * MINUTE) : null))
    return {
      say: sentences(sayBattery(reading, outlook, true), oldNote(reading.ageMs)),
      blocks: [
        ...graph(chartOf(host, 'bat', { title: say('block.level'), fills: true, now: reading.percent, alarm: battery.low })),
        ...(outlook ? [chargeBlock(fleet, reading.percent!, outlook)] : []),
        energyBlock(host.processes),
        ...graph(chartOf(host, 'power', { title: say('part.power'), show: watts, least: 10 })),
        table([
          [say('reading.state'), battery.words],
          [say('reading.pace'), outlook && say('reading.pace.hour', { pace: percentChange(outlook.pace) })],
          [say(battery.plugged ? 'reading.toFull' : 'reading.left'), system]
        ])
      ]
    }
  }
}
