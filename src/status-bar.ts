// The one status bar item. It says how busy the hosts are that the person has chosen, this computer until they do; or
// how many hosts there are, and which one works the most (src/busiest.ts). In its place, the host that is worst, if any is
// over a limit or stopped answering while its memory was elevated (`lost`), as that one may have run out of it; and how many
// more are. With none chosen there is no item but for that.
//
// A host that is off is no warning, as there are many reasons for it: it is only said. And a figure is never said as if it
// were of now when it is not: of a host that does not answer, or is not being read, there is a word in its place.
import { barNameIn, barNameOf, barParts, BETWEEN, cutName, gpuText, joined, withName, type InBar } from './bar-text.ts'
import { shorten, TEXT_LIMITS } from './bounds.ts'
import { Busiest, type Measured } from './busiest.ts'
import { gbText, isMeasuredCpu, lostLevel, pressureWords, rank } from './health.ts'
import { label } from './host-label.ts'
import type { MachineState } from './model.ts'
import { joinReasons, t } from './i18n.ts'
import type { BarHost, StatusBarShows } from './status-bar-shows.ts'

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
/** A figure is of now for this long. A paired host that the item tells of is read every 15 s (ALERT_READ_MS, src/poller.ts),
 *  or every 45 for its memory where only Orca tells it; and the others every minute, unless the person says otherwise. */
const OLD_MS = 75_000

export type StatusBarItem = {
  visible: true
  text: string
  icon: 'gauge'
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}
export type StatusBarView = StatusBarItem | { visible: false }

export type StatusBarOptions = {
  shows: StatusBarShows
  /** For `local`, in their order. What the person calls one of them there is for all that the item says of it. */
  chosen: readonly BarHost[]
  /** For `all`: the one that works the most, if that is known. */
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

function cpuText(m: MachineState): string {
  if (isMeasuredCpu(m.cpu.source)) return t('status.cpu', { pct: pct(m.cpu.percent) })
  if (m.cpu.source === 'load') return m.cpu.percent === null ? t('status.cpu', { pct: '–' }) : t('status.cpuEstimate', { pct: pct(m.cpu.percent) })
  return t('status.cpu', { pct: '–' })
}

/** Memory that can be told. */
const memoryOf = (m: MachineState): MachineState['memory'] => (m.memory?.reliable && m.memory.kind !== 'unavailable' ? m.memory : null)

/** Memory as the panel names it: RAM in use for a Mac's own reading, memory pressure for Orca's
 *  reading of a Mac (never "used"), and Orca's figure as before elsewhere. */
function memoryText(m: MachineState): string {
  if (m.memory?.kind === 'unavailable') return t('status.memUnavailable')
  const memory = memoryOf(m)
  if (!memory) return t('status.mem', { pct: '–' })
  if (memory.kind === 'used') {
    const mac = memory.mac ?? null
    let text = t('status.ramUsed', { pct: pct(memory.percent), used: gbText(memory.used), total: gbText(memory.total) })
    if (mac?.swapUsed) text += t('status.swap', { gb: gbText(mac.swapUsed) })
    if (mac?.pressure === 'warning' || mac?.pressure === 'critical') text += t('status.pressureLevel', { level: t(`pressure.${mac.pressure}`) })
    return text
  }
  if (memory.kind === 'pressure') return t('status.pressure', { pct: pct(memory.percent) })
  return t('status.mem', { pct: pct(memory.percent) })
}

/** "stopped answering" or "readings stopped", for a lost machine. */
const lostWords = (lost: NonNullable<MachineState['lost']>): string => (lost.how === 'stale' ? t('lost.stale') : t('lost.gone'))

/** What is wrong with a machine in trouble, with the figure that is over its limit: "memory 91%". */
function whatIsWrong(m: MachineState): string {
  if (m.lost) return lostWords(m.lost)
  const { level, cpu } = m.health
  const memory = memoryOf(m)
  return cpu === level || !memory ? t('status.cpu', { pct: pct(m.cpu.percent) }) : (pressureWords(memory, level) ?? t('summary.memory', { pct: Math.round(memory.percent) }))
}

const inTrouble = (m: MachineState, name: string): string => t('status.named', { name, what: whatIsWrong(m) })

/** Whether what the plugin of a paired machine wrote, or what Orca tells of it, is too old to be said as of now. */
const isOld = (m: MachineState, now: number, by: 'plugin' | 'orca'): boolean =>
  m.kind === 'remote' && (by === 'plugin' ? (m.beacon.ageMs ?? 0) + now - m.updatedAt : now - (m.lastSeenAt ?? Number.NEGATIVE_INFINITY)) > OLD_MS

/** The hosts whose CPU is measured now. */
const measuredNow = (machines: readonly MachineState[], now: number): Measured[] =>
  machines.flatMap((m) => (m.online && isMeasuredCpu(m.cpu.source) && m.cpu.percent !== null && !isOld(m, now, 'plugin') ? [{ id: m.id, cpu: m.cpu.percent }] : []))

/** How busy a machine is: "12% · 45%", its CPU and its memory in use, and its first GPU for who wants it. With only one of
 *  the first two it says which. Null when nothing of it is known now. */
function busyText(m: MachineState, now: number, withGpu: boolean): string | null {
  if (!m.online) return null
  const estimated = m.cpu.source === 'load'
  const cpu = m.cpu.percent !== null && !isOld(m, now, estimated ? 'orca' : 'plugin') ? `${estimated ? '~' : ''}${pct(m.cpu.percent)}` : null
  const memory = memoryOf(m)
  // The pressure of a Mac, which is all there is before its own reading, is not that.
  const used = memory && memory.kind !== 'pressure' && !isOld(m, now, memory.source === 'orca' ? 'orca' : 'plugin') ? pct(memory.percent) : null
  const both = cpu && used ? joined([cpu, used]) : cpu ? t('status.cpu', { pct: cpu }) : used && t('status.mem', { pct: used })
  const gpu = withGpu && !isOld(m, now, 'plugin') ? m.system?.gpu : null
  return joined([both, gpu && gpuText(pct(gpu.percent))]) || null
}

/** A chosen host. `word`: what there is in the place of its figures, of a paired one. `bar`: what the item says of it; null
 *  for this computer while nothing is known of it. */
type Chosen = { machine: MachineState; word: string | null; bar: InBar | null }

function chosenAs(machine: MachineState, { gpu: withGpu, name }: BarHost, now: number, isPaused: boolean): Chosen {
  const gpu = withGpu === true
  const figures = isPaused ? null : busyText(machine, now, gpu)
  // One that Orca reaches and tells nothing of now is on its way.
  const state = isPaused ? 'paused' : machine.online ? 'connecting' : machine.status
  const word = figures === null && machine.kind === 'remote' ? t(`state.${state}`) : null
  const says = figures ?? word
  return { machine, word, bar: says === null ? null : { name: barNameOf(machine, name), says, gpu } }
}

/** The level and, when it is not ok, why. */
function levelText(m: MachineState): string {
  const why = m.health.level !== 'ok' && m.health.level !== 'unknown' ? m.health.reasons.filter(Boolean) : []
  const level = t(`level.${m.health.level}`)
  return why.length > 0 ? t('status.levelWhy', { level, why: joinReasons(why) }) : level
}

function lineOf(m: MachineState, name: string): string {
  if (m.lost) {
    const now = m.online ? t('status.lineNow', { cpu: cpuText(m), mem: memoryText(m) }) : ''
    return t('status.lineLost', { name, what: lostWords(m.lost), summary: m.lost.summary, now })
  }
  if (!m.online) return t('status.lineState', { name, state: t(`state.${m.status}`) })
  return t('status.line', { name, level: levelText(m), cpu: cpuText(m), mem: memoryText(m) })
}

/** What the tooltip says of a host, and what is left of that where all of it does not fit in `max`. One with nothing
 *  left is not said then. */
type Line = { full: string; less?: (max: number) => string }

const plainLine = (m: MachineState): Line => ({ full: lineOf(m, shorten(label(m), NAME_MAX)) })
const wrongLine = (m: MachineState): Line => ({ ...plainLine(m), less: () => inTrouble(m, shorten(label(m), WRONG_NAME_MAX)) })
/** `word`: what there is in the place of its figures, if they are not of now. */
function chosenLine(m: MachineState, word: string | null): Line {
  const name = cutName(label(m), CHOSEN_NAME_MAX)
  const full = word === null ? lineOf(m, name) : t('status.lineState', { name, state: word })
  return { full, less: (max) => shorten(full, Math.max(name.length + 1, max)) }
}

/** What there is to say of the hosts, in as much as Orca takes. `lines`: those in trouble, `wrong` of them, before anybody
 *  else, then the chosen ones and then the others; and how many are left. `end` is never cut, but the whole names of
 *  the chosen ones go before it. */
function tooltipOf(lines: readonly Line[], wrong: number, end: readonly string[]): string {
  const said = lines.map(({ full }) => shorten(full, LINE_MAX))
  const saying = (): string => {
    const [left, worse] = [lines.length - said.length, wrong - said.length]
    const more = left > 0 ? [t('status.more', { count: left }) + (worse > 0 ? t('status.moreInTrouble', { count: worse }) : '')] : []
    return ['FleetStats', ...said, ...more, ...end].join(BETWEEN)
  }
  const over = (): number => saying().length - TOOLTIP_MAX
  while (over() > 0 && said.length > 1 && !lines[said.length - 1]!.less) said.pop()
  for (let i = said.length - 1; over() > 0 && i >= 0; i -= 1) said[i] = lines[i]!.less?.(said[i]!.length - over()) ?? said[i]!
  if (over() > 0 && !wrong) end = []
  while (over() > 0 && said.length > 1) said.pop()
  if (over() > 0) said[0] = shorten(said[0]!, said[0]!.length - over())
  return saying()
}

/** How many hosts there are and, when that is known, which one works the most: "3 hosts · studio CPU 39%". Those that are
 *  off are left out of the first of two numbers. */
function fleetText(all: readonly MachineState[], busiest: MachineState | undefined, chosen: readonly BarHost[]): string {
  const off = all.filter(isOff).length
  const hosts = t(off ? 'status.hostsOf' : 'status.hosts', { count: all.length, on: all.length - off })
  return busiest ? withName(barNameIn(busiest, chosen), (name) => joined([hosts, t('status.named', { name, what: cpuText(busiest) })])) : hosts
}
const isOff = (m: MachineState): boolean => m.status === 'offline'

export function statusBarView(all: readonly MachineState[], { shows, chosen, busiest = null, listed, now, remotesPaused = false }: StatusBarOptions): StatusBarView {
  if (shows === 'off') return { visible: false }
  const read = remotesPaused ? all.filter((m) => m.kind === 'local') : all
  const wrong = inTroubleOf(read)
  const [worst] = wrong
  // One that is not in the fleet now is left out, and goes on being chosen.
  const those = shows === 'local' ? chosen.flatMap((one) => all.filter(({ id }) => id === one.id).map((machine) => chosenAs(machine, one, now, !read.includes(machine)))) : []
  let text: string
  if (worst) {
    // With no name, what the item says is of this computer.
    const isAll = chosen.length === 1 && those[0]?.machine === worst && worst.kind === 'local' && !chosen[0]!.name
    const more = wrong.length > 1 ? t('status.moreWrong', { count: wrong.length - 1 }) : ''
    text = isAll ? whatIsWrong(worst) + more : withName(barNameIn(worst, chosen), (name) => inTrouble(worst, name) + more)
  } else if (shows === 'local') {
    if (!chosen.length) return { visible: false }
    text = barParts(those.flatMap(({ bar }) => bar ?? [])).join(BETWEEN) || 'FleetStats'
  } else if (!listed) text = 'FleetStats'
  // Of hosts that are not being read nobody knows which are off, nor which one works the most.
  else text = read.length < all.length ? t('status.hosts', { count: all.length }) : fleetText(all, all.find(({ id }) => id === busiest), chosen)
  const calm = those.filter(({ machine }) => !wrong.includes(machine))
  // Of all of them, the item says that some are off, and not which.
  const rest = read.filter((m) => !wrong.includes(m) && !calm.some(({ machine }) => machine === m))
  const others = shows === 'all' ? [...rest.filter(isOff), ...rest.filter((m) => !isOff(m))] : rest
  // While one is in trouble, that is what matters.
  const ofChosen = calm.map(({ machine, word }) => (worst ? { full: chosenLine(machine, word).full } : chosenLine(machine, word)))
  const lines = [...wrong.map(wrongLine), ...ofChosen, ...others.map(plainLine)]
  const tone = !worst ? 'neutral' : worst.lost || worst.health.level === 'critical' ? 'danger' : 'warning'
  return { visible: true, text, icon: 'gauge', tone, tooltip: tooltipOf(lines, wrong.length, all.length > read.length ? [t('status.paused')] : []) }
}

/** The item from one reading to the next. */
export class StatusBar {
  private readonly busiest = new Busiest()
  private told: ReadonlySet<string> = new Set()

  see(machines: readonly MachineState[], options: Omit<StatusBarOptions, 'busiest'>): StatusBarView {
    const { shows, chosen, now } = options
    const busiest = this.busiest.see(shows === 'all' ? measuredNow(machines, now) : [], now)
    const worst = shows === 'off' ? undefined : inTroubleOf(machines)[0]
    this.told = new Set([...(worst ? [worst.id] : []), ...(shows === 'local' ? chosen.map(({ id }) => id) : [])])
    return statusBarView(machines, { ...options, busiest })
  }

  /** Whether it tells of host `id`, or may soon: that one has to be read often, for what it says to be of now. */
  follows(id: string): boolean {
    return this.told.has(id) || this.busiest.follows(id)
  }
}
