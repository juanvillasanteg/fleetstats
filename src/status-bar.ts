// The one status bar item. It says how busy this computer is, or how many hosts there are, as the person
// chose; and in its place the host that is worst, if any is over a limit or stopped answering while its
// memory was elevated (`lost`): that one may have run out of it.
import { shorten } from './bounds.ts'
import { gbText, isMeasuredCpu, pressureWords, rank } from './health.ts'
import { label } from './host-label.ts'
import { lostLevel } from './merge.ts'
import type { MachineState } from './model.ts'
import { joinReasons, t } from './i18n.ts'
import type { StatusBarShows } from './status-bar-shows.ts'

export const STATUS_BAR_ID = 'fleet'
/** What Orca takes. When either is longer it refuses the whole update, and the item goes on saying what
 *  it said before. It counts UTF-16 units, as `length` does. */
export const TEXT_MAX = 64
export const TOOLTIP_MAX = 256
/** One host with a lot to say leaves room for others. */
const LINE_MAX = 120
/** Between hosts: Orca puts the tooltip in one line, whatever line breaks it has. */
const BETWEEN = ' | '

export type StatusBarItem = {
  visible: true
  text: string
  icon: 'gauge'
  tone: 'neutral' | 'warning' | 'danger'
  tooltip: string
}
export type StatusBarView = StatusBarItem | { visible: false }

export type StatusBarOptions = {
  shows: Exclude<StatusBarShows, 'off'>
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

/** The ones in trouble first, the worst before: of two alike the one lost last, the one with the busiest CPU,
 *  this computer, and at last by name. The others stay as they were. */
function byTrouble(machines: readonly MachineState[]): MachineState[] {
  const worse = (a: MachineState, b: MachineState): number =>
    urgencyOf(b) - urgencyOf(a) ||
    (b.lost?.since ?? 0) - (a.lost?.since ?? 0) ||
    measuredCpu(b) - measuredCpu(a) ||
    Number(b.kind === 'local') - Number(a.kind === 'local') ||
    a.name.localeCompare(b.name)
  return [...machines.filter(urgencyOf).sort(worse), ...machines.filter((machine) => !urgencyOf(machine))]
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

const inTrouble = (m: MachineState): string => t('status.named', { name: shorten(label(m), 24), what: whatIsWrong(m) })

/** How busy a machine is: "12% · 45%", its CPU and its memory in use. With only one of them it says which. */
function busyText(m: MachineState | undefined): string | null {
  const memory = m ? memoryOf(m) : null
  const cpu = m && m.cpu.percent !== null ? `${m.cpu.source === 'load' ? '~' : ''}${pct(m.cpu.percent)}` : null
  // The pressure of a Mac, which is all there is before its own reading, is not that.
  const used = memory && memory.kind !== 'pressure' ? pct(memory.percent) : null
  if (cpu && used) return `${cpu} · ${used}`
  return cpu ? t('status.cpu', { pct: cpu }) : used && t('status.mem', { pct: used })
}

/** The level and, when it is not ok, why. */
function levelText(m: MachineState): string {
  const why = m.health.level !== 'ok' && m.health.level !== 'unknown' ? m.health.reasons.filter(Boolean) : []
  const level = t(`level.${m.health.level}`)
  return why.length > 0 ? t('status.levelWhy', { level, why: joinReasons(why) }) : level
}

function lineOf(m: MachineState): string {
  const name = shorten(label(m), 40)
  if (m.lost) {
    const now = m.online ? t('status.lineNow', { cpu: cpuText(m), mem: memoryText(m) }) : ''
    return t('status.lineLost', { name, what: lostWords(m.lost), summary: m.lost.summary, now })
  }
  if (!m.online) return t('status.lineState', { name, state: t(`state.${m.status}`) })
  return t('status.line', { name, level: levelText(m), cpu: cpuText(m), mem: memoryText(m) })
}

/** What there is to say of `machines`, which come as `byTrouble` has them, in as much as Orca takes: those in
 *  trouble before anybody else, with only the reason where all of it does not fit, and how many are left. `end`
 *  is never cut. */
function tooltipOf(machines: readonly MachineState[], end: readonly string[]): string {
  const wrong = machines.filter(urgencyOf).length
  const lines = machines.map((m) => shorten(lineOf(m), LINE_MAX))
  const saying = (): string => {
    const [left, worse] = [machines.length - lines.length, wrong - lines.length]
    const more = left > 0 ? [t('status.more', { count: left }) + (worse > 0 ? t('status.moreInTrouble', { count: worse }) : '')] : []
    return ['FleetStats', ...lines, ...more, ...end].join(BETWEEN)
  }
  const over = (): number => saying().length - TOOLTIP_MAX
  while (over() > 0 && lines.length > Math.max(wrong, 1)) lines.pop()
  for (let i = wrong - 1; over() > 0 && i >= 0; i -= 1) lines[i] = inTrouble(machines[i]!)
  while (over() > 0 && lines.length > 1) lines.pop()
  if (over() > 0) lines[0] = shorten(lines[0]!, lines[0]!.length - over())
  return saying()
}

export function statusBarView(all: readonly MachineState[], { shows, listed, remotesPaused = false }: StatusBarOptions): StatusBarItem {
  const machines = byTrouble(remotesPaused ? all.filter((m) => m.kind === 'local') : all)
  const worst = machines[0] && urgencyOf(machines[0]) > 0 ? machines[0] : null
  let text: string
  let tone: StatusBarItem['tone'] = 'neutral'
  if (worst) {
    // With no name, all there is in the item is of this computer.
    text = shows === 'local' && worst.kind === 'local' ? whatIsWrong(worst) : inTrouble(worst)
    tone = worst.lost || worst.health.level === 'critical' ? 'danger' : 'warning'
  } else if (shows === 'local') text = busyText(machines.find((m) => m.kind === 'local')) ?? 'FleetStats'
  else text = listed ? t('status.hosts', { count: all.length }) : 'FleetStats'
  if (shows === 'all') {
    const offline = machines.filter((m) => m !== worst && m.kind === 'remote' && m.status === 'offline').length
    const more = offline > 0 ? t(worst ? 'status.moreOffline' : 'status.offline', { count: offline }) : ''
    if (text.length + more.length <= TEXT_MAX) text += more
    if (offline > 0 && tone === 'neutral') tone = 'warning'
  }
  return { visible: true, text, icon: 'gauge', tone, tooltip: tooltipOf(machines, all.length > machines.length ? [t('status.paused')] : []) }
}
