// Memory: who has it, how close to its limit it is and, where the system tells, what it is made of.
import type { MacMemory, MachineView, WinMemory } from '../../../../src/model.ts'
import type { Series } from '../../charts/slots.ts'
import { clock, gib, inWords, memorySize, memoryTotal, percent } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import { seriesOf } from '../fleet.ts'
import { forecastOf, toldOf, type Forecast } from '../history.ts'
import { heaviest } from '../processes.ts'
import { limitOf, memoryOf as readable } from '../status.ts'
import { chart, chartOf, graph, joined, note, sentences, table, type Block, type Chart, type Host, type PartView, type Share } from '../view.ts'
import { levelsOf, limitsNote } from './levels.ts'

type Memory = NonNullable<MachineView['memory']>

const alarmed = (machine: MachineView): boolean => machine.health.memory === 'strained' || machine.health.memory === 'critical'

/** When it gets to its next limit, if it is clearly on its way there. */
function forecast({ machine, fleet }: Host): Forecast | null {
  const series = seriesOf(machine, 'mem')
  const limit = limitOf(machine, 'memory', fleet.thresholds)
  if (!series || limit === null) return null
  return forecastOf(series, (machine.memory?.percent ?? 0) >= limit ? fleet.thresholds.memory.critical : limit, fleet.now)
}

function usage(host: Host, title: string): Chart | null {
  const { machine, fleet } = host
  const ahead = forecast(host)
  // Further away than this, what is to come would leave no room for what has been.
  const near = ahead && ahead.at - fleet.now <= fleet.period * 1.5 ? ahead : null
  return chartOf(host, 'mem', { title, now: machine.memory?.percent, limit: limitOf(machine, 'memory', fleet.thresholds), alarm: alarmed(machine), fills: true, ahead: near })
}

function sayMemory(host: Host, memory: Memory): string {
  const { machine, fleet } = host
  const { period, now, thresholds } = fleet
  if (memory.kind === 'pressure') return ''
  const rising = forecast(host)
  if (rising) return say('say.rising', { size: memorySize(((rising.perMinute * 5) / 100) * memory.total), limit: percent(rising.limit), at: clock(rising.at) })
  const told = toldOf(seriesOf(machine, 'mem'), period, now)
  const limit = limitOf(machine, 'memory', thresholds)
  if (limit !== null && memory.percent >= thresholds.memory.busy && memory.percent < limit) return say('say.below', { count: Math.ceil(limit - memory.percent), limit: percent(limit) })
  // A Mac fills its memory whatever it does: what is free says nothing there, and its pressure is told.
  if (!told) return memory.kind === 'used' ? '' : say('say.free', { size: memorySize(memory.available) })
  const time = inWords(told.ms)
  if (told.high - told.low < 3) return say('say.steady', { time, value: percent(told.mean) })
  return say('say.between', { low: percent(told.low), high: percent(told.high), time })
}

/** "Its pressure is at 44%, normal": what a Mac is judged by. */
function sayPressure({ pressurePercent, mac }: Memory): string | null {
  if (typeof pressurePercent !== 'number') return null
  return say('say.pressure', { value: percent(pressurePercent), level: say(`say.pressure.${mac?.pressure ?? 'normal'}`) })
}

/** The memory in use by who has it. With no processes to name, what is used and what is not. */
function sharesOf({ processes }: Host, memory: Memory, count: number): Share[] {
  const top = heaviest(processes, 'memory', count).filter(({ memory: size }) => size > 0)
  const named = top.reduce((sum, { memory: size }) => sum + size, 0)
  const free: Share = { name: say('share.free'), value: memory.available, text: memorySize(memory.available), kind: 'free' }
  if (!top.length) return [{ name: say('share.used'), value: memory.used, text: memorySize(memory.used), kind: 'part' }, free]
  // Shared memory is counted in every process that has it, so together they can pass what is used:
  // then they take what is used between them.
  const fits = Math.min(1, memory.used / named)
  const rest = Math.max(0, memory.used - named)
  return [
    ...top.map(({ name, memory: size }): Share => ({ name, value: size * fits, text: memorySize(size), kind: 'part' })),
    ...(rest > 0 ? [{ name: say('share.rest'), value: rest, text: memorySize(rest), kind: 'rest' } as const] : []),
    free
  ]
}

function sharesBlock(host: Host, memory: Memory, count: number, title: string | null): Block {
  const limit = limitOf(host.machine, 'memory', host.fleet.thresholds)
  return { kind: 'shares', title, note: title ? say('block.now') : '', shares: sharesOf(host, memory, count), total: memory.total, limit, full: memory.percent, about: title && host.processes.why }
}

const part = (name: string, value: number, kind: Share['kind'] = 'part'): Share => ({ name, value, text: memorySize(value), kind })

/** What a Mac's memory is made of, as Activity Monitor counts it. */
function macShares(mac: MacMemory): Share[] {
  const { app, wired, compressed, cached, total } = mac
  return [part(say('share.app'), app), part(say('share.wired'), wired), part(say('share.compressed'), compressed), part(say('share.cached'), cached, 'rest'), part(say('share.free'), Math.max(0, total - app - wired - compressed - cached), 'free')]
}

/** "28.5 GB of 44.4 GB", or the first alone where the other is not known. */
const usedOf = (used: number, total: number | null | undefined): string => (total ? say('reading.usedOf', { used: memorySize(used), total: memorySize(total) }) : memorySize(used))

const pressureWord = (mac: MacMemory | null | undefined): string => (mac?.pressure ? `, ${say(`say.pressure.${mac.pressure}`)}` : '')

function rowsOf(machine: MachineView, memory: Memory): Block {
  const mac = memory.mac
  const win: WinMemory | null | undefined = machine.system?.winMemory
  const swap = machine.system?.swap ?? (mac && mac.swapUsed !== null && mac.swapTotal !== null ? { used: mac.swapUsed, total: mac.swapTotal } : null)
  const size = (value: number | null | undefined): string | null => (typeof value === 'number' ? memorySize(value) : null)
  const known = memory.kind !== 'pressure'
  return table([
    [say('reading.total'), memoryTotal(memory.total)],
    [say('reading.use'), known ? memorySize(memory.used) : null],
    [say(win ? 'reading.available' : 'reading.free'), known ? size(win?.available ?? memory.available) : null],
    [say('reading.pressure'), typeof memory.pressurePercent === 'number' ? percent(memory.pressurePercent) + pressureWord(mac) : null],
    [say('reading.committed'), win?.committed ? usedOf(win.committed, win.commitLimit) : null],
    [say('reading.cached'), size(win?.cached)],
    [say('reading.pagedPool'), size(win?.pagedPool)],
    [say('reading.nonPagedPool'), size(win?.nonPagedPool)],
    [say('reading.swap'), swap?.total ? usedOf(swap.used, swap.total) : null]
  ])
}

/** What a host's memory is judged by, over time: a Mac's pressure, and what is in use elsewhere. */
const judged = ({ history }: MachineView): Series => ({ t: history.t, v: history.mem })

/** A Mac's pressure over time: its graph shows what is in use, which says little there. */
function pressureGraph({ machine, fleet }: Host, memory: Memory): Block[] {
  if (memory.kind !== 'used' || typeof memory.pressurePercent !== 'number') return []
  return graph(chart('pressure', judged(machine), fleet, { title: say('block.pressure'), now: memory.pressurePercent, limit: fleet.thresholds.memory.strained, alarm: alarmed(machine), fills: true }))
}

export const memory: PartView = {
  tone: 'memory',
  name: () => say('part.memory'),
  has: ({ machine }) => readable(machine) !== null,

  card(host) {
    const { machine } = host
    const memory = readable(machine)
    if (!memory) return null
    const pressure = memory.kind === 'pressure'
    const chart = usage(host, '')
    return {
      figure: chart?.figure ?? null,
      note: pressure ? joined([say('note.pressure'), say('note.total', { total: memoryTotal(memory.total) })]) : say('note.ofTotal', { used: gib(memory.used), total: memoryTotal(memory.total) }),
      say: sentences(sayMemory(host, memory), memory.kind === 'used' && sayPressure(memory), pressure && say('about.pressure')),
      // Pressure cannot be shared out: it is not an amount.
      blocks: pressure ? graph(chart, 90) : [sharesBlock(host, memory, 4, null)]
    }
  },

  panel(host) {
    const { machine, fleet } = host
    const memory = readable(machine)
    if (!memory) return { say: say('say.notNow'), blocks: [] }
    const limits = fleet.thresholds.memory
    const pressure = memory.kind === 'pressure'
    const blocks: Block[] = [...graph(usage(host, say(pressure ? 'block.pressure' : 'block.inUse')), 180), ...pressureGraph(host, memory)]
    if (!pressure) blocks.push(sharesBlock(host, memory, 6, say('block.has')))
    if (memory.mac) blocks.push({ kind: 'shares', title: say('block.made'), note: say('block.now'), shares: macShares(memory.mac), total: memory.total, limit: null, full: memory.percent, about: null })
    if (memory.reliable) blocks.push(...levelsOf(judged(machine), limits, fleet))
    blocks.push(rowsOf(machine, memory))
    if (pressure) blocks.push(note(say('about.pressure')))
    else if (memory.kind === 'used') blocks.push(note(sentences(say('about.macMemory'), limitsNote(limits))))
    else blocks.push(note(sentences(limitsNote(limits), machine.host.platform === 'linux' && host.processes.rows.length > 0 && say('about.rss'))))
    return { say: sentences(sayMemory(host, memory), memory.kind === 'used' && sayPressure(memory)) || say('about.pressure'), blocks }
  }
}
