// The one status bar item. It says how busy the hosts are that the person has chosen, this computer until they do; one of
// them can be the one that works the most of the others (src/busiest.ts). In their place, the host that is worst, if any is
// over a limit or stopped answering while its memory was elevated (`lost`), as that one may have run out of it; and how many
// more are. It can be only of those in the bar, for who wants it so. With nothing to say there is no item. How many hosts
// there are, and which are off, is in the tooltip.
//
// A host that is off is no warning, as there are many reasons for it: it is only said. And a figure is never said as if it
// were of now when it is not, in the tooltip neither: of a host in the bar there is a word in its place.
import { barNameOf, barParts, BETWEEN, cutName, joined, nameInBar, withName, type InBar } from './bar-text.ts'
import { shorten, TEXT_LIMITS } from './bounds.ts'
import { Busiest, OLD_MS, type Pace, type Running } from './busiest.ts'
import { gbText, isMeasuredCpu, lostLevel, pressureWords, rank } from './health.ts'
import { label } from './host-label.ts'
import type { MachineState } from './model.ts'
import { joinReasons, t } from './i18n.ts'
import { BUSIEST, type Bar, type BarHost } from './status-bar-shows.ts'

export const STATUS_BAR_ID = 'fleet'
/** As TEXT_MAX (src/bar-text.ts), of the tooltip. Orca puts it in one line, whatever line breaks it has. */
export const TOOLTIP_MAX = 256
/** One host with a lot to say leaves room for others. */
const LINE_MAX = 120
/** How much is said of the name of a host in trouble where there is little room, and of any in the tooltip. A chosen one,
 *  which may be cut in the bar, has there as much as a person can write. */
const WRONG_NAME_MAX = 24
const NAME_MAX = 40
const CHOSEN_NAME_MAX = TEXT_LIMITS.label

export type StatusBarItem = {
  visible: true
  text: string
  icon: 'gauge'
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}
export type StatusBarView = StatusBarItem | { visible: false }

export type StatusBarOptions = {
  /** What the person calls a host there is for all that the item says of it. */
  bar: Bar
  /** The one that works the most of those that are not chosen, if that is known. */
  busiest?: string | null
  /** The worker's clock, which the hosts were read by. */
  now: number
  /** Whether these are all the hosts there are. Until Orca has said which it has, they are not counted. */
  listed: boolean
  /** Background monitoring is off and no panel is open: paired machines are not being read, so
   *  their last readings would be stale. Only this computer is summed up. */
  remotesPaused?: boolean
}

/** How much a machine needs attention: 0 when it needs none, as when it is only busy. One that is lost goes
 *  before one that is at the level it was at. */
function urgencyOf(machine: MachineState): number {
  if (machine.lost) return rank(lostLevel(machine.lost)) + 0.5
  const level = machine.online ? rank(machine.health.level) : 0
  return level >= rank('strained') ? level : 0
}

/** Measured CPU, or 0 where there is only an estimate, which never ranks a machine. */
const measuredCpu = ({ cpu }: MachineState): number => (isMeasuredCpu(cpu.source) ? (cpu.percent ?? 0) : 0)

/** The ones in trouble, the worst first: of two alike the one lost last, the one with the busiest CPU, this computer,
 *  and at last by name. */
function inTroubleOf(machines: readonly MachineState[]): MachineState[] {
  const worse = (a: MachineState, b: MachineState): number =>
    urgencyOf(b) - urgencyOf(a) ||
    (b.lost?.since ?? 0) - (a.lost?.since ?? 0) ||
    measuredCpu(b) - measuredCpu(a) ||
    Number(b.kind === 'local') - Number(a.kind === 'local') ||
    a.name.localeCompare(b.name)
  return machines.filter(urgencyOf).sort(worse)
}

const pct = (value: number | null | undefined): string => (value === null || value === undefined ? '–' : `${Math.round(value)}%`)

/** When what the plugin of a paired machine wrote was measured, and what Orca tells of it. */
const takenAt = (m: MachineState, by: 'plugin' | 'orca'): number => (by === 'orca' ? (m.lastSeenAt ?? Number.NEGATIVE_INFINITY) : m.updatedAt - (m.beacon.ageMs ?? 0))
/** Whether that is too old to be said as of now. This computer is read here, all the time. */
const isOld = (m: MachineState, now: number, by: 'plugin' | 'orca'): boolean => m.kind === 'remote' && now - takenAt(m, by) > OLD_MS

/** The CPU of a machine, if it is known now. */
const cpuOf = (m: MachineState, now: number): number | null => (isOld(m, now, isMeasuredCpu(m.cpu.source) ? 'plugin' : 'orca') ? null : m.cpu.percent)
const cpuText = (m: MachineState, percent: number): string => t(isMeasuredCpu(m.cpu.source) ? 'status.cpu' : 'status.cpuEstimate', { pct: pct(percent) })

/** Memory that can be told; and if it is known now. */
const memoryIn = ({ memory }: MachineState): MachineState['memory'] => (memory?.reliable && memory.kind !== 'unavailable' ? memory : null)
const memoryOf = (m: MachineState, now: number): MachineState['memory'] => (isOld(m, now, m.memory?.source === 'orca' ? 'orca' : 'plugin') ? null : memoryIn(m))

/** Memory as the panel names it: RAM in use for a Mac's own reading, memory pressure for Orca's
 *  reading of a Mac (never "used"), and Orca's figure as before elsewhere. */
function memoryText(memory: NonNullable<MachineState['memory']>): string {
  if (memory.kind === 'used') {
    const mac = memory.mac ?? null
    let text = t('status.ramUsed', { pct: pct(memory.percent), used: gbText(memory.used), total: gbText(memory.total) })
    if (mac?.swapUsed) text += t('status.swap', { gb: gbText(mac.swapUsed) })
    if (mac?.pressure === 'warning' || mac?.pressure === 'critical') text += t('status.pressureLevel', { level: t(`pressure.${mac.pressure}`) })
    return text
  }
  return t(memory.kind === 'pressure' ? 'status.pressure' : 'status.mem', { pct: pct(memory.percent) })
}

const isAllOfNow = (m: MachineState, now: number): boolean => cpuOf(m, now) === m.cpu.percent && memoryOf(m, now) === memoryIn(m)

/** What is known now of a machine: its CPU, its memory and, for who wants it, how busy its first GPU is. */
const figuresOf = (m: MachineState, now: number, withGpu: boolean) => [cpuOf(m, now), memoryOf(m, now), withGpu && !isOld(m, now, 'plugin') ? (m.system?.gpu?.percent ?? null) : null] as const

/** "stopped answering" or "readings stopped", for a lost machine. */
const lostWords = (lost: NonNullable<MachineState['lost']>): string => (lost.how === 'stale' ? t('lost.stale') : t('lost.gone'))

/** What is wrong with a machine in trouble, with the figure that is over its limit: "memory 91%". */
function whatIsWrong(m: MachineState): string {
  if (m.lost) return lostWords(m.lost)
  const { level, cpu } = m.health
  const memory = memoryIn(m)
  return cpu === level || !memory ? t('status.cpu', { pct: pct(m.cpu.percent) }) : (pressureWords(memory, level) ?? t('summary.memory', { pct: Math.round(memory.percent) }))
}

const inTrouble = (m: MachineState, name: string): string => t('status.named', { name, what: whatIsWrong(m) })

/** How busy a machine is: "12% · 45%", its CPU and its memory in use, and then its first GPU for who wants it. With only one
 *  of the first two it says which, and nothing of the third. Null when nothing of it is known now. */
function busyText(m: MachineState, now: number, withGpu: boolean): string | null {
  if (!m.online) return null
  const [percent, memory, gpu] = figuresOf(m, now, withGpu)
  const cpu = percent === null ? null : `${isMeasuredCpu(m.cpu.source) ? '' : '~'}${pct(percent)}`
  // The pressure of a Mac, which is all there is before its own reading, is not that.
  const used = memory && memory.kind !== 'pressure' ? pct(memory.percent) : null
  if (cpu && used) return joined([cpu, used, gpu !== null && pct(gpu)])
  return cpu ? t('status.cpu', { pct: cpu }) : used && t('status.mem', { pct: used })
}

/** A host in the bar. `word`: what there is in the place of its figures, of a paired one. `says`: what the item says of it;
 *  null for this computer while nothing is known of it. */
type There = { machine: MachineState; gpu: boolean; word: string | null; says: InBar | null }

/** The ones in the bar, in their order. One that is not in the fleet now is left out, and goes on being chosen. */
const thereIn = (hosts: readonly BarHost[], all: readonly MachineState[], busiest: string | null, now: number, isPaused: (m: MachineState) => boolean): There[] =>
  hosts.flatMap((one) => {
    const machine = all.find(({ id }) => id === (one.id === BUSIEST ? busiest : one.id))
    if (!machine) return []
    const { gpu = false } = one
    const figures = isPaused(machine) ? null : busyText(machine, now, gpu)
    // One that Orca reaches and tells nothing of now is on its way.
    const state = isPaused(machine) ? 'paused' : machine.online ? 'connecting' : machine.status
    const word = figures === null && machine.kind === 'remote' ? t(`state.${state}`) : null
    const text = figures ?? word
    return [{ machine, gpu, word, says: text === null ? null : { name: nameInBar(machine, one), says: text, gpu } }]
  })

/** The level and, when it is not ok, why. */
function levelText(m: MachineState): string {
  const why = m.health.level !== 'ok' && m.health.level !== 'unknown' ? m.health.reasons.filter(Boolean) : []
  const level = t(`level.${m.health.level}`)
  return why.length > 0 ? t('status.levelWhy', { level, why: joinReasons(why) }) : level
}

/** What the tooltip says of a machine, with its GPU for who has that in the bar. Its level is of the figures that it has, so
 *  with one of them from before there is none. */
function lineOf(m: MachineState, name: string, now: number, withGpu = false): string {
  const [percent, memory, gpu] = figuresOf(m, now, withGpu)
  const figures = [percent !== null && cpuText(m, percent), memory ? memoryText(memory) : m.memory?.kind === 'unavailable' && t('status.memUnavailable'), gpu !== null && t('status.gpu', { pct: pct(gpu) })]
  if (m.lost) return t('status.lineLost', { name, what: lostWords(m.lost), summary: m.lost.summary, now: m.online && figures.some(Boolean) ? t('status.lineNow', { figures: joined(figures) }) : '' })
  const state = (state: string): string => t('status.lineState', { name, state })
  if (!m.online) return state(t(`state.${m.status}`))
  return isAllOfNow(m, now) ? joined([state(levelText(m)), ...figures]) : state(joined(figures) || t('state.online'))
}

/** What the tooltip says of a host, and what is left of that where all of it does not fit in `max`. One with nothing
 *  left is not said then. */
type Line = { full: string; less?: (max: number) => string }

const plainLine = (m: MachineState, now: number): Line => ({ full: lineOf(m, shorten(label(m), NAME_MAX), now) })
function wrongLine(m: MachineState, now: number): Line {
  const name = shorten(label(m), WRONG_NAME_MAX)
  return { ...plainLine(m, now), less: () => (m.lost || isAllOfNow(m, now) ? inTrouble(m, name) : lineOf(m, name, now)) }
}
function thereLine({ machine, gpu, word }: There, now: number): Line {
  const name = cutName(label(machine), CHOSEN_NAME_MAX)
  const full = word === null ? lineOf(machine, name, now, gpu) : t('status.lineState', { name, state: word })
  return { full, less: (max) => shorten(full, Math.max(name.length + 1, max)) }
}

/** What there is to say of the hosts, in as much as Orca takes. `lines`: those in trouble, `wrong` of them, before anybody
 *  else, then the ones in the bar and then the others; and how many are left. `start` and `end` are never cut, but the
 *  whole names of the ones in the bar go before the end. */
function tooltipOf(start: string, lines: readonly Line[], wrong: number, end: readonly string[]): string {
  const said = lines.map(({ full }) => shorten(full, LINE_MAX))
  const saying = (): string => {
    const [left, worse] = [lines.length - said.length, wrong - said.length]
    const more = left > 0 ? [t('status.more', { count: left }) + (worse > 0 ? t('status.moreInTrouble', { count: worse }) : '')] : []
    return [start, ...said, ...more, ...end].join(BETWEEN)
  }
  const over = (): number => saying().length - TOOLTIP_MAX
  while (over() > 0 && said.length > 1 && !lines[said.length - 1]!.less) said.pop()
  for (let i = said.length - 1; over() > 0 && i >= 0; i -= 1) said[i] = lines[i]!.less?.(said[i]!.length - over()) ?? said[i]!
  if (over() > 0 && !wrong) end = []
  while (over() > 0 && said.length > 1) said.pop()
  if (over() > 0) said[0] = shorten(said[0]!, said[0]!.length - over())
  return saying()
}

const isOff = (m: MachineState): boolean => m.status === 'offline'
/** How many hosts there are, and first how many of them are on when some are not. */
function countOf(all: readonly MachineState[]): string {
  const off = all.filter(isOff).length
  return t(off ? 'status.hostsOf' : 'status.hosts', { count: all.length, on: all.length - off })
}

export const statusBarView = (all: readonly MachineState[], options: StatusBarOptions): StatusBarView => sayOf(all, options).view

/** What the item says, and how soon it needs each host read: those in the bar and the one that takes their place, and those
 *  that are only counted there. */
function sayOf(all: readonly MachineState[], { bar: { on, hosts, others }, busiest = null, listed, now, remotesPaused = false }: StatusBarOptions): { view: StatusBarView; paces: ReadonlyMap<string, Pace> } {
  if (!on) return { view: { visible: false }, paces: new Map() }
  const read = remotesPaused ? all.filter((m) => m.kind === 'local') : all
  const there = thereIn(hosts, all, busiest, now, (machine) => !read.includes(machine))
  const isThere = (m: MachineState): boolean => there.some(({ machine }) => machine === m)
  const wrong = inTroubleOf(read)
  const first = wrong.filter((m) => others || isThere(m))
  const [worst, ...counted] = first
  const paces = new Map<string, Pace>(counted.map(({ id }) => [id, 'compared']))
  for (const { id } of [...there.map(({ machine }) => machine), ...(worst ? [worst] : [])]) paces.set(id, 'said')
  if (!worst && !hosts.length) return { view: { visible: false }, paces }
  let text = barParts(there.flatMap(({ says }) => says ?? [])).join(BETWEEN) || 'FleetStats'
  if (worst) {
    // With no name, what the item says is of this computer.
    const isAll = hosts.length === 1 && hosts[0]!.id === worst.id && !nameInBar(worst, hosts[0]!)
    const more = counted.length ? t('status.moreWrong', { count: counted.length }) : ''
    text = isAll ? whatIsWrong(worst) + more : withName(barNameOf(worst, hosts.find(({ id }) => id === worst.id)?.name).short, (name) => inTrouble(worst, name) + more)
  }
  const calm = there.filter(({ machine }) => !wrong.includes(machine))
  // While one is in trouble, that is what matters.
  const ofCalm = calm.map((one) => (worst ? { full: thereLine(one, now).full } : thereLine(one, now)))
  // Those that are off are only said here.
  const rest = read.filter((m) => !wrong.includes(m) && !isThere(m))
  const lines = [...wrong.map((m) => wrongLine(m, now)), ...ofCalm, ...[...rest.filter(isOff), ...rest.filter((m) => !isOff(m))].map((m) => plainLine(m, now))]
  // Of hosts that are not being read nobody knows which are off.
  const isAllRead = read.length === all.length
  const count = listed && all.length > 1 && (isAllRead ? countOf(all) : t('status.hosts', { count: all.length }))
  const tone = !worst ? 'neutral' : worst.lost || worst.health.level === 'critical' ? 'danger' : 'warning'
  return { view: { visible: true, text, icon: 'gauge', tone, tooltip: tooltipOf(joined(['FleetStats', count]), lines, wrong.length, isAllRead ? [] : [t('status.paused')]) }, paces }
}

/** The item from one reading to the next. */
export class StatusBar {
  private readonly busiest = new Busiest()
  private paces: ReadonlyMap<string, Pace> = new Map()

  see(machines: readonly MachineState[], options: Omit<StatusBarOptions, 'busiest'>): StatusBarView {
    const { bar: { on, hosts }, now, remotesPaused } = options
    // Of hosts that are not being read nobody knows which one works the most.
    const isAsked = on && hosts.some(({ id }) => id === BUSIEST) && !(remotesPaused && machines.length > 1)
    const running = isAsked ? machines.filter((m) => m.online && !hosts.some(({ id }) => id === m.id)) : []
    const { view, paces } = sayOf(machines, { ...options, busiest: this.busiest.see(running.map((m) => runningOf(m, now)), now) })
    this.paces = paces
    return view
  }

  /** How soon host `id` has to be read, for what the item says to be of now; null when it does not matter to it. */
  follows(id: string): Pace | null {
    const [own, compared] = [this.paces.get(id), this.busiest.follows(id)]
    return own === 'said' ? own : (compared ?? own ?? null)
  }
}

/** Only what was measured counts. This computer is read here, all the time. */
const runningOf = (m: MachineState, now: number): Running => ({ id: m.id, cpu: isMeasuredCpu(m.cpu.source) ? m.cpu.percent : null, at: m.kind === 'local' ? now : takenAt(m, 'plugin') })
