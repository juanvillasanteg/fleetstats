// Readings as text: percentages, sizes, speeds, watts, temperatures and lengths of time.
import { diskAmount } from '../../../src/disk-room.ts'
import { figure, LOCALE, say } from './index.ts'

const GIB = 2 ** 30
const MIB = 2 ** 20
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** One decimal below ten, none from there up: a figure of two or three digits. */
const brief = (value: number): string => figure(value, Math.abs(value) < 9.95 ? 1 : 0)

export const percent = (value: number): string => say('unit.percent', { value: figure(Math.round(value)) })

/** A share that can be small: "31%", "7.4%", "<0.1%". */
export function percentFine(value: number): string {
  if (value > 0 && value < 0.1) return say('unit.percent.tiny')
  return say('unit.percent', { value: value > 0 && value < 9.95 ? figure(value, 1) : figure(value) })
}
const signed = (value: number, show: (value: number) => string): string => `${value > 0 ? '+' : '−'}${show(Math.abs(value))}`
/** With its sign: "+16%", "−34%". */
export const percentChange = (value: number): string => (value === 0 ? percent(0) : signed(value, percent))
/** The same of what may be less than one: "0%", and never "−0%". */
export const pointsChange = (value: number): string => percentChange(Math.round(value))

/** Memory is counted in units of 1024, as every system's own tools do. */
export const gib = (bytes: number): string => figure(bytes / GIB, 1)
/** A machine's memory: "32", or "7.8" where a decimal tells something. */
export const gibTotal = (bytes: number): string => (bytes / GIB < 9.95 && Math.abs(bytes / GIB - Math.round(bytes / GIB)) > 0.05 ? gib(bytes) : figure(bytes / GIB))
/** "22.7 GB", "812 MB", and "<1 MB" for a little that would come to none. */
export function memorySize(bytes: number): string {
  if (bytes > 0 && bytes < MIB / 2) return say('unit.mb.tiny')
  return bytes >= GIB ? say('unit.gb', { value: gib(bytes) }) : say('unit.mb', { value: figure(bytes / MIB) })
}
/** "24 GB", for how much a computer has. */
export const memoryTotal = (bytes: number): string => say('unit.gb', { value: gibTotal(bytes) })
/** Whether it would come to no GB, and has to be said as what it is: "3 MB". */
const isLittle = (bytes: number): boolean => gib(bytes) === gib(0)
/** "6.8 GB", or "3 MB". */
export const memoryUsed = (bytes: number): string => (isLittle(bytes) ? memorySize(bytes) : say('unit.gb', { value: gib(bytes) }))
/** How much more there is, or less: "+1.9 GB", "−38 MB". */
export const memoryChange = (bytes: number): string => (Math.abs(bytes) < MIB / 2 ? memorySize(0) : signed(bytes, memoryUsed))
/** "6.8 of 16 GB", or "3 MB of 2.0 GB". */
export const inUse = ({ used, total }: { used: number; total: number }): string => say('note.ofTotal', { used: isLittle(used) ? memorySize(used) : gib(used), total: memoryTotal(total) })
export const memoryOf = (used: number, total: number): string => say('note.of', { used: gib(used), total: gibTotal(total) })

const DISK_UNITS = { TB: 'unit.tb', GB: 'unit.gb', MB: 'unit.mb' } as const
/** "18 GB", "1.0 TB", as an alert says it too. */
export function diskSize(bytes: number): string {
  const { value, digits, unit } = diskAmount(bytes)
  return say(DISK_UNITS[unit], { value: figure(value, digits) })
}

const SPEEDS = [[1e9, 'G'], [1e6, 'M'], [1e3, 'K']] as const
/** Bytes a second, for where there is hardly room: "46M", "1.1M", "29K". */
export function speed(bytes: number): string {
  const [size, letter] = SPEEDS.find(([size]) => bytes >= size) ?? SPEEDS.at(-1)!
  return (size === 1e3 ? figure(bytes / size) : brief(bytes / size)) + letter
}
/** The same with its unit: "46 MB/s". */
export const speedFull = (bytes: number): string => say('unit.perSecond', { value: say('unit.bytes', { value: speed(bytes).slice(0, -1), scale: speed(bytes).slice(-1) }) })
/** What was moved in all: "82 MB", "1.4 TB", "920 KB". */
export const traffic = (bytes: number): string => (bytes >= 1e6 ? diskSize(bytes) : say('unit.bytes', { value: speed(bytes).slice(0, -1), scale: 'K' }))

const AMOUNTS = [[1e12, 'T'], ...SPEEDS] as const
/** The same with a decimal where it tells something, for amounts to be compared: "3.2 GB", "82 MB". */
export function amount(bytes: number): string {
  // One that would be written as a thousand of a unit is one of the next.
  const found = AMOUNTS.find(([size]) => bytes >= size * 0.9995)
  if (!found) return bytes > 0 ? say('unit.kb.tiny') : say('unit.bytes', { value: '0', scale: 'K' })
  return say('unit.bytes', { value: brief(bytes / found[0]), scale: found[1] })
}

/** A figure and its unit apart, to write them in two sizes: "46 MB/s" is "46" and "MB/s". */
export function split(text: string): { value: string; unit: string } {
  const [, value, unit] = /^([+−↓↑<\d.,]+)\s*(.*)$/.exec(text) ?? [null, text, '']
  return { value: value!, unit: unit! }
}

/** As long as a figure of those that are written with three digits at most can be. */
export const LONGEST = '888'
/** The same words with every figure that changes as long as it can be. Of a size, only what is in use changes. */
export const longest = (text: string): string =>
  text
    .replace(/[\d.]+(?= of (\d+))/g, '$1.8')
    .replace(/[\d.]+(?=\s(?:W|°))/g, LONGEST)
    .replace(/\d+(?=%)/g, '100')
    .replace(/\d+\s(?:min|s)\b|\d+[dh]\s\d+[hm]\b/g, '88h\u00a088m')

export const watts = (value: number): string => say('unit.watts', { value: brief(value) })
/** With its sign, for what goes in and out: "+42 W", "−8.1 W", "0 W". */
export const wattsChange = (value: number): string => (Math.abs(value) < 0.05 ? say('unit.watts', { value: 0 }) : signed(value, watts))
/** How fast a processor goes, from MHz: "4.21 GHz". */
export const ghz = (mhz: number): string => say('unit.ghz', { value: figure(mhz / 1_000, 2) })
export const wattHours = (value: number): string => say('unit.wattHours', { value: brief(value) })
/** What a battery holds when it is full: "46.2 Wh", or "4,100 mAh" where only that is known. */
export const batterySize = (value: number, unit: 'Wh' | 'mAh'): string => (unit === 'Wh' ? say('unit.wattHours', { value: figure(value, 1) }) : say('unit.milliampHours', { value }))
/** A temperature where the scale goes without saying: "76°". */
export const degreesShort = (celsius: number, fahrenheit: boolean): string => say('unit.degrees', { value: figure(fahrenheit ? (celsius * 9) / 5 + 32 : celsius) })
/** What a process weighs on a Mac's energy: a figure of its own, with no unit. */
export const impact = (value: number): string => figure(value, value < 99.95 ? 1 : 0)
export const degrees = (celsius: number, fahrenheit: boolean): string =>
  fahrenheit ? say('unit.fahrenheit', { value: figure((celsius * 9) / 5 + 32) }) : say('unit.celsius', { value: figure(celsius) })

const clocks = [undefined, '2-digit'].map(
  (second) => new Intl.DateTimeFormat(LOCALE, { hour: '2-digit', minute: '2-digit', second: second as '2-digit' | undefined, hourCycle: 'h23' })
)
/** The time of day, always in 24 hours: it is short and cannot be misread. */
export const clock = (at: number, seconds = false): string => clocks[seconds ? 1 : 0]!.format(at)

const dates = [undefined, 'short'].map((weekday) => new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', weekday: weekday as 'short' | undefined, timeZone: 'UTC' }))
/** A day of a calendar by its number since 1970: "Dec 23", or "Tue, Dec 23" with the one of the week. */
export const date = (day: number, week = false): string => dates[week ? 1 : 0]!.format(day * DAY)

/** A length of time in little room: "40 s", "12 min", "2h 14m", "4d 7h". */
export function lasting(ms: number): string {
  if (ms < MINUTE) return say('time.seconds', { count: Math.max(0, Math.round(ms / SECOND)) })
  if (ms < HOUR) return say('time.minutes', { count: Math.floor(ms / MINUTE) })
  if (ms < DAY) return say('time.hours', { hours: Math.floor(ms / HOUR), minutes: Math.floor((ms % HOUR) / MINUTE) })
  return say('time.days', { days: Math.floor(ms / DAY), hours: Math.floor((ms % DAY) / HOUR) })
}

/** The same to the second: "2m 50s", and "3 min" where that is all. */
export function exactly(ms: number): string {
  const seconds = Math.round(ms / SECOND)
  if (seconds < 60 || seconds % 60 === 0) return covered(seconds * SECOND)
  return say('time.exact', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
}

/** How much of a time, both as text: "8 of 12 min". What both are counted in is said once. */
export function partOf(part: string, all: string): string {
  const [one, other] = [split(part), split(all)]
  return say('note.ofTotal', { used: one.unit === other.unit && !/\d/.test(one.unit) ? one.value : part, total: all })
}

/** The same inside a sentence: "a minute", "3 minutes". Never less than a minute. */
export function inWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / MINUTE))
  return minutes < 60 ? say('time.inWords.minutes', { count: minutes }) : say('time.inWords.hours', { count: Math.round(minutes / 60) })
}

/** How long a host takes to answer. */
export const latency = (ms: number): string => say('unit.ms', { value: figure(ms) })

/** How much time the graphs cover: "30 min", and whole hours from one up. */
export const span = (minutes: number): string => (minutes < 60 ? say('time.minutes', { count: minutes }) : say('time.hours.whole', { count: minutes / 60 }))

/** The same of a time that is over, where a graph says what it is of: "last 30 minutes", "last hour". */
export function inLast(ms: number): string {
  const minutes = Math.round(ms / MINUTE)
  return minutes < 60 ? say('graph.last.minutes', { count: minutes }) : say('graph.last.hours', { count: minutes / 60 })
}

/** How much of it there is something of: "6 hours" when it is all, "4h 12m". */
export const covered = (ms: number): string => (ms >= HOUR && ms % HOUR === 0 ? span(ms / MINUTE) : lasting(ms))

/** The same on the button that says it, beside a name that needs the room: "30m". */
export const spanShort = (minutes: number): string => (minutes < 60 ? say('time.minutes.short', { count: minutes }) : say('time.hours.short', { count: minutes / 60 }))

/** How often, for the settings: "0.5 s", "2 s". */
export const pace = (ms: number): string => say('unit.seconds', { value: figure(ms / SECOND, ms < SECOND ? 1 : 0) })
