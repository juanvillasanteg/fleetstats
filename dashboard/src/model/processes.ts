// A host's processes: the worker's answer as rows, what is said when there is none, and the lists
// the panel makes of them.
import type { ProcessList as Answer, ProcessUnavailable, MachineView } from '../../../src/model.ts'
import { impact, lasting, memorySize, percentFine } from '../text/figures.ts'
import { compare, say, type Key } from '../text/index.ts'
import type { Age } from './coming.ts'
import { joined, noteOf, some, type Note } from './view.ts'

export type Process = {
  pid: number
  parent: number | null
  name: string
  user: string | null
  /** Its share of the processor, in the scale the person chose, and of one core. */
  cpu: number | null
  core: number | null
  memory: number | null
  /** What it weighs on the energy, which only a Mac says. */
  energy: number | null
  /** When it started, epoch ms. */
  started: number | null
}

/** A process's CPU as a share of the whole processor, or of one core. */
export const SCALES = ['machine', 'core'] as const
export type Scale = (typeof SCALES)[number]

/** What binding.processes() gives: the worker's answer, or the error in its place. */
export type ProcessAnswer = Answer | { state: 'error'; error: string; machineId: string }

export type Processes = {
  /** In the place of the list: it is on its way, or why it cannot be had. Null when there is one. */
  none: Note | null
  /** For how long it has been on its way, if it is. */
  coming: Age | null
  rows: Process[]
  /** How many run on the host; more than there are rows when only the busiest are given. */
  total: number | null
  complete: boolean
  hasEnergy: boolean
  /** On Linux: the memory of each is only its own, and not also what it shares with others. */
  own: boolean
  takenAt: number | null
  scale: Scale
}

/** In a word or two, and in full. */
const NONE: Record<ProcessUnavailable, readonly [Key, Key?]> = {
  'not-mac': ['processes.no.platform', 'processes.why.platform'],
  basic: ['processes.no.basic', 'processes.why.basic'],
  outdated: ['processes.no.outdated', 'processes.why.outdated'],
  'no-reader': ['processes.no.noReader', 'processes.why.noReader'],
  'publishing-off': ['processes.no.publishingOff', 'processes.why.publishingOff'],
  'not-read-yet': ['processes.loading'],
  offline: ['processes.no.offline', 'story.neverSeen'],
  'unknown-machine': ['note.notNow', 'processes.why.failed'],
  failed: ['note.notNow', 'processes.why.failed']
}
function noneOf(reason: ProcessUnavailable): Note {
  const [text, why] = NONE[reason]
  return noteOf([say(text), why ? say(why) : ''])
}

/** Why a host gives no list, if it does not: what the answer says, or before one comes, the host. */
function reasonOf(machine: MachineView, answer: Answer | null): ProcessUnavailable | null {
  if (answer) return answer.reason
  return machine.processes?.state === 'unavailable' ? machine.processes.reason : null
}

/** The list as the panel uses it. `answer` is null until the first one comes, and `coming` is for how
 *  long it has been waited for. */
export function processesOf(machine: MachineView, answer: ProcessAnswer | null, scale: Scale, coming: Age | null = 'new'): Processes {
  const empty = { coming: null, rows: [], total: null, complete: false, hasEnergy: false, own: false, takenAt: null, scale }
  const waiting = { ...empty, none: noneOf('not-read-yet'), coming }
  if (answer?.state === 'error') return { ...empty, none: noteOf([say('note.notNow'), say('processes.why.error', { error: answer.error })]) }
  const reason = reasonOf(machine, answer)
  if (reason && reason !== 'not-read-yet') return { ...empty, none: noneOf(reason) }
  if (answer?.state !== 'ok') return waiting
  // The worker counts in cores on every system: 100 is one core busy.
  const cores = machine.host.cores ?? machine.cpu.perCore?.length ?? null
  const usable: Scale = cores ? scale : 'core'
  const { columns: c } = answer
  const seen = new Set<number>()
  const rows = c.pid.flatMap((pid, i): Process[] => {
    // One row for each: it is what tells them apart on screen.
    if (seen.has(pid)) return []
    seen.add(pid)
    const core = c.cpu[i] ?? null
    return [{
      pid,
      parent: c.ppid[i] ?? null,
      name: c.name[i] ?? '',
      user: c.user[i] ?? null,
      cpu: core !== null && usable === 'machine' ? core / cores! : core,
      core,
      memory: c.mem[i] ?? null,
      energy: c.energy[i] ?? null,
      started: c.start[i] ? c.start[i]! * 1_000 : null
    }]
  })
  return { none: null, coming: null, rows, total: answer.total, complete: answer.scope === 'full' && !answer.truncated, hasEnergy: rows.some((row) => row.energy !== null), own: answer.own === true, takenAt: answer.takenAt, scale: usable }
}

/** How many are named where the ones that use the most are. */
export const NAMED = 5

export type Weight = 'cpu' | 'memory' | 'energy'
const WRITTEN: Record<Weight, (value: number) => string> = { cpu: percentFine, memory: memorySize, energy: impact }
/** What a process, or those of one name, weigh, or a dash where it is not known. */
export const weightOf = (of: Record<Weight, number | null>, by: Weight): string => some(of[by], WRITTEN[by]) ?? '–'

/** The processes of one name, added up. Null is what is known of none of them. */
export type Group = { name: string; count: number } & Record<Weight, number | null>

const plus = (sum: number | null, value: number | null): number | null => (value === null ? sum : (sum ?? 0) + value)

/** The heaviest `count` names, with those of which it is not known at the end. */
export function heaviest({ rows }: Pick<Processes, 'rows'>, by: Weight, count: number): Group[] {
  const groups = new Map<string, Group>()
  for (const row of rows) {
    const group = groups.get(row.name) ?? { name: row.name, count: 0, cpu: null, memory: null, energy: null }
    group.count += 1
    group.cpu = plus(group.cpu, row.cpu)
    group.memory = plus(group.memory, row.memory)
    group.energy = plus(group.energy, row.energy)
    groups.set(row.name, group)
  }
  return [...groups.values()].sort((a, b) => (b[by] ?? -1) - (a[by] ?? -1) || compare(a.name, b.name)).slice(0, count)
}

export const SORTS = ['name', 'pid', 'user', 'cpu', 'memory', 'energy'] as const
export type Sort = (typeof SORTS)[number]
export type Listing = {
  query: string
  sort: Sort
  /** The other way round. */
  flipped: boolean
  limit: number
  /** Keeps this order (PIDs) whatever the figures do meanwhile. */
  order: readonly number[] | null
}
export type Listed = { rows: Process[]; matched: number; order: number[] }

/** Which of two goes first: names from A and PIDs from the lowest, everything else from the highest. */
function byColumn(a: string | number, b: string | number, sort: Sort): number {
  if (typeof a === 'string') return compare(a, String(b))
  return sort === 'pid' ? a - Number(b) : Number(b) - a
}

/** The rows to show: those with `query` in their name or their PID, in order. Figures go from the
 *  highest and names from A, and a process without the figure is the last either way. */
export function listed({ rows }: Pick<Processes, 'rows'>, { query, sort, flipped, limit, order }: Listing): Listed {
  const wanted = query.trim().toLowerCase()
  const found = wanted ? rows.filter(({ name, pid }) => name.toLowerCase().includes(wanted) || String(pid).includes(wanted)) : rows.slice()
  const way = flipped ? -1 : 1
  const place = order && new Map(order.map((pid, i) => [pid, i]))
  found.sort((a, b) => {
    if (place) {
      const by = (place.get(a.pid) ?? Number.MAX_SAFE_INTEGER) - (place.get(b.pid) ?? Number.MAX_SAFE_INTEGER)
      if (by) return by
    }
    const [x, y] = [a[sort], b[sort]]
    if (x === null || y === null) return Number(x === null) - Number(y === null) || compare(a.name, b.name) || a.pid - b.pid
    return way * byColumn(x, y, sort) || compare(a.name, b.name) || a.pid - b.pid
  })
  return { rows: found.slice(0, limit), matched: found.length, order: found.map(({ pid }) => pid) }
}

/** A host that publishes its list does so every half minute: only an older one is worth telling. */
const OLD_LIST_MS = 45_000

/** How complete and how recent the list is, for under it. */
export function aboutList({ rows, total, complete, takenAt, scale }: Processes, now: number): string {
  const count = rows.length
  const age = takenAt === null ? 0 : now - takenAt
  let which = say('processes.all', { count })
  if (!complete) which = total === null ? say('processes.some.unknown', { count }) : say('processes.some', { count, total })
  return joined([which, age > OLD_LIST_MS ? say('processes.old', { ago: lasting(age) }) : null, scale === 'core' ? say('processes.scale.core') : null])
}
