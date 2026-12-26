// Why a host is as it is, in one sentence: what its figures alone do not say.
import type { HealthLevel, MachineView } from '../../../src/model.ts'
import type { Series } from '../charts/slots.ts'
import { clock, inWords, lasting, percent } from '../text/figures.ts'
import { say } from '../text/index.ts'
import { seriesOf, type Fleet } from './fleet.ts'
import { changeOf, lastOf, NOTABLE, overSince, toldOf } from './history.ts'
import { memoryOf, statusOf, type Status } from './status.ts'
import { noteOf, some, type Note } from './view.ts'

const MINUTE = 60_000
/** Pressure a Mac carries over failed reads for longer than this is not judged (src/health.ts). */
const MAC_FIGURES_MAX_AGE_MS = 12_000
/** A GPU this busy is worth telling too, though nothing judges it. */
const GPU_FULL = 90
/** Older than this, and than a few readings at the pace asked for, the newest reading is not "now".
 *  Longer than the minute between readings of the hosts that are not on screen. */
const STALE_MS = 90_000

/** "CPU has been above 85% for 3 minutes." */
function above(metric: string, series: Series | null, limit: number, { now, period }: Fleet): string {
  const since = series && overSince(series, limit)
  const values = { metric, limit: percent(limit) }
  if (!since || now - since.at < MINUTE) return say('story.above.now', values)
  if (!since.whole) return say('story.above', { ...values, time: inWords(now - since.at) })
  // Since before there were readings: how long is not known, so that is said only of enough of them.
  const told = toldOf(series, period, now)
  return told ? say('story.above.atLeast', { ...values, time: inWords(Math.floor(Math.max(told.ms, now - since.at) / MINUTE) * MINUTE) }) : say('story.above.now', values)
}

/** Which of the worker's rules set a host's memory level (src/health.ts), told as one of them. */
function memoryStory(machine: MachineView, level: Exclude<HealthLevel, 'ok'>, fleet: Fleet): string {
  const { thresholds } = fleet
  const memory = memoryOf(machine)
  const limit = thresholds.memory[level]
  // A Mac's `mem` column is its memory pressure; the memory in use is in another one.
  const pressure: Series | null = machine.history.mem ? { t: machine.history.t, v: machine.history.mem } : null
  if (memory?.kind === 'pressure') return above(say('part.pressure'), pressure, limit, fleet)
  if (memory?.kind !== 'used') return above(say('part.memory'), pressure, limit, fleet)
  const fresh = (memory.mac?.pressureAgeMs ?? 0) <= MAC_FIGURES_MAX_AGE_MS
  if (fresh && (memory.pressurePercent ?? 0) >= limit) return above(say('part.pressure'), pressure, limit, fleet)
  if (level !== 'busy') return say('story.pressure')
  const busy = thresholds.ramUsedBusy ?? 90
  return memory.percent >= busy ? above(say('part.memory'), seriesOf(machine, 'mem'), busy, fleet) : say('story.swap')
}

/** "GPU went from 0% to 97% at 13:44.", when it did. */
function changed(metric: string, series: Series | null, { period, now }: Fleet): string | null {
  const change = series && changeOf(series, period, now, NOTABLE)
  if (!change) return null
  const values = { metric, from: percent(change.from), to: percent(change.to) }
  return 'at' in change ? say('story.jump', { ...values, at: clock(change.at) }) : say('story.drift', { ...values, time: inWords(change.over) })
}

/** What it was doing when it was last read, for a host that cannot be read now. */
export function lastWords(machine: MachineView): string | null {
  const cpu = lastOf(seriesOf(machine, 'tot'))
  const memory = lastOf(seriesOf(machine, 'mem'))
  if (cpu !== null && memory !== null) return say('story.last', { cpu: percent(cpu), memory: percent(memory) })
  if (cpu !== null) return say('story.last.cpu', { cpu: percent(cpu) })
  return memory === null ? null : say('story.last.memory', { memory: percent(memory) })
}

/** For how long the newest reading of a host that is read has been the newest, once that is too long
 *  for its figures to be of now. */
function staleFor(machine: MachineView, { now, rate }: Fleet): number | null {
  const age = now - (machine.history.t.at(-1) ?? machine.updatedAt)
  return machine.online && age > Math.max(STALE_MS, 4 * rate) ? age : null
}

/** What goes in sight beside the word for how a host is: since when there is nothing new of it. */
export function asideOf(machine: MachineView, fleet: Fleet): string {
  const { lost, lastSeenAt: seen, online, status } = machine
  const stale = staleFor(machine, fleet)
  if (stale) return say('aside.stale', { ago: lasting(stale) })
  if (online || status === 'connecting') return ''
  if (lost) return say('aside.lost', { ago: lasting(fleet.now - lost.since) })
  return seen === null ? say('aside.neverSeen') : say('note.ago', { ago: lasting(fleet.now - seen) })
}

/** How a host is, in a word, and why. */
export function howOf(machine: MachineView, fleet: Fleet): Note {
  const status = statusOf(machine)
  return noteOf([say(`state.${status.level}`), storyOf(machine, status, fleet)])
}

/** The same where there is only room for what is wrong: a warning, which is red, or that it does not
 *  answer. Null for any other. */
export function wrongOf(machine: MachineView, fleet: Fleet): (Note & { red: boolean }) | null {
  const { alarm, level } = statusOf(machine)
  return alarm || level === 'offline' ? { ...howOf(machine, fleet), red: alarm } : null
}

function storyOf(machine: MachineView, status: Status, fleet: Fleet): string {
  const { now } = fleet
  if (status.level === 'connecting') return say('story.connecting')
  if (status.level === 'waiting') return say('story.waiting')
  if (status.level === 'offline') {
    if (machine.lost) return say('story.lost', { ago: lasting(now - machine.lost.since) })
    const seen = machine.lastSeenAt
    return seen === null ? say('story.neverSeen') : say('story.seen', { ago: lasting(now - seen), at: clock(seen) })
  }
  const stale = staleFor(machine, fleet)
  if (stale) return say('story.stale', { ago: lasting(stale) })

  const cpu = seriesOf(machine, 'tot')
  if (status.metric === 'memory') return memoryStory(machine, machine.health.memory as Exclude<HealthLevel, 'ok'>, fleet)
  if (status.metric === 'cpu') return above(say('part.cpu'), cpu, fleet.thresholds.cpu[machine.health.cpu as Exclude<HealthLevel, 'ok'>], fleet)

  const gpu = seriesOf(machine, 'gpu')
  if ((machine.system?.gpu?.percent ?? 0) >= GPU_FULL) return above(say('part.gpu'), gpu, GPU_FULL, fleet)
  const memory = memoryOf(machine) && seriesOf(machine, 'mem')
  const estimated = machine.cpu.source === 'load'
  const news = changed(say('part.gpu'), gpu, fleet) ?? (estimated ? null : changed(say('part.cpu'), cpu, fleet)) ?? changed(say('part.memory'), memory, fleet)
  if (news) return news

  return usual(machine, cpu, memory, fleet)
}

/** Nothing to tell: the averages, or how it is now while there is too little to average. */
function usual(machine: MachineView, cpu: Series | null, memory: Series | null, { period, now }: Fleet): string {
  const current = { cpu: machine.cpu.percent, memory: memoryOf(machine)?.percent ?? null }
  const told = { cpu: toldOf(cpu, period, now), memory: toldOf(memory, period, now) }
  // Both of the same kind: an average beside a figure of now would pass for one.
  const averages = (current.cpu === null || told.cpu !== null) && (current.memory === null || told.memory !== null)
  const [cpuSaid, memorySaid] = averages ? [told.cpu?.mean ?? null, told.memory?.mean ?? null] : [current.cpu, current.memory]
  if (cpuSaid !== null && memorySaid !== null) {
    const values = { cpu: percent(cpuSaid), memory: percent(memorySaid) }
    if (machine.cpu.source === 'load') return say('story.estimated', values)
    return say(averages ? 'story.averages' : 'story.now', values)
  }
  if (cpuSaid !== null) return say(averages ? 'story.averages.cpu' : 'story.now.cpu', { cpu: percent(cpuSaid) })
  return say(averages ? 'story.averages.memory' : 'story.now.memory', { memory: some(memorySaid, percent) ?? '–' })
}
