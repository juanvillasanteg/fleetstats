// Memory: who has it, how close to its limit it is and, where the system tells, what it is made of.
import type { MacMemory, MachineView, MemoryKind, MemoryKit, WinMemory } from '../../../../src/model.ts'
import { gib, memorySize, memoryTotal, percent } from '../../text/figures.ts'
import { figure, say, type Key } from '../../text/index.ts'
import { parentOf, recentOf } from '../fleet.ts'
import { forecastOf, type Forecast } from '../history.ts'
import { heaviest } from '../processes.ts'
import { isAlarming, limitOf, memoryOf as readable } from '../status.ts'
import { chartOf, graph, noteOf, sentences, some, table, type Block, type Chart, type Host, type Note, type PartView, type Row, type Share, type Slot } from '../view.ts'
import { limitsOf } from './limits.ts'

type Memory = NonNullable<MachineView['memory']>

const HEIGHT = 108

/** When it gets to its next limit, if it is clearly on its way there. */
function forecast({ machine, fleet }: Host): Forecast | null {
  const series = recentOf(machine, 'mem')
  const limit = limitOf(machine, 'memory', fleet.thresholds)
  if (!series || limit === null) return null
  return forecastOf(series, (machine.memory?.percent ?? 0) >= limit ? fleet.thresholds.memory.critical : limit, fleet.now)
}

/** What is in use, and of how much. What Orca reads of a Mac is its pressure, which is not an amount. */
function amountOf(memory: Memory): Note {
  const total = memoryTotal(memory.total)
  return memory.kind === 'pressure' ? noteOf([say('note.pressure'), say('why.pressure')], say('note.total', { total })) : noteOf(say('note.ofTotal', { used: gib(memory.used), total }))
}

function usage(host: Host, memory: Memory): Chart | null {
  const { machine, fleet } = host
  const ahead = forecast(host)
  // Further away than this, what is to come would leave no room for what has been.
  const near = ahead && ahead.at - fleet.now <= fleet.period * 1.5 ? ahead : null
  return chartOf(host, 'mem', {
    title: say(memory.kind === 'pressure' ? 'block.pressure' : 'block.inUse'),
    // A Mac's is judged by its pressure, which has a graph of its own.
    why: memory.kind === 'used' ? say('why.macMemory') : memory.reliable && limitsOf(fleet.thresholds.memory),
    // The name of the graph says what it is of.
    note: memory.kind === 'pressure' ? noteOf([say('note.total', { total: memoryTotal(memory.total) }), say('why.pressure')]) : amountOf(memory),
    now: memory.percent,
    limit: limitOf(machine, 'memory', fleet.thresholds),
    alarm: isAlarming(machine.health.memory),
    fills: true,
    ahead: near
  })
}

/** The memory in use by who has it, and whether somebody is left out. Processes can come to more than is
 *  in use: a Mac counts what is compressed at its full size, Linux what a process and those it started
 *  still have in common (and everything they share, on a host that does not tell it apart), and the list
 *  is a little older than the total. So the heaviest are named while they fit, each with its figure of
 *  the list, and what is left of the memory in use is everything else. */
function sharesOf({ processes }: Host, memory: Memory, count: number): { shares: Share[]; cut: boolean } {
  const top = heaviest(processes, 'memory', count).flatMap(({ name, memory: size }) => (size ? [{ name, size }] : []))
  const free = part(say('share.free'), memory.available, 'free')
  const named: Share[] = []
  let rest = memory.used
  for (const { name, size } of top) {
    // Nor any after it: naming a lighter one would say that it has more than this one.
    if (size > rest) break
    named.push(part(name, size))
    rest -= size
  }
  const cut = named.length < top.length
  if (!named.length) return { shares: [part(say('share.used'), memory.used), free], cut }
  return { shares: [...named, ...(rest > 0 ? [part(say('share.rest'), rest, 'rest')] : []), free], cut }
}

function sharesBlock(host: Host, memory: Memory, count: number, title?: Note): Block {
  const limit = limitOf(host.machine, 'memory', host.fleet.thresholds)
  const { shares, cut } = sharesOf(host, memory, count)
  return { kind: 'shares', ...(title && { title, note: noteOf(cut && [say('note.cut'), say('why.cut')]) }), shares, total: memory.total, limit, full: memory.percent }
}

const part = (name: string, value: number, kind: Share['kind'] = 'part'): Share => ({ name, value, text: memorySize(value), kind })

/** What a Mac's memory is made of. What an app says can be thrown away is in its memory, and in `cached`
 *  too, but not in `files`. A host with an earlier version does not give those, and what is free comes out
 *  that much lower. The cut only keeps them from coming to more than there is. */
function macShares({ app, wired, compressed, cached, files = cached, total }: MacMemory): Share[] {
  const left = Math.max(0, total - app - wired - compressed)
  const kept = Math.min(files, left)
  return [part(say('share.app'), app), part(say('share.wired'), wired), part(say('share.compressed'), compressed), part(say('share.cached'), kept, 'rest'), part(say('share.free'), left - kept, 'free')]
}

/** "12 MB of 2.0 GB", or the first alone where the other is not known. */
const usedOf = (used: number, total: number | null | undefined): string => (total ? say('note.ofTotal', { used: memorySize(used), total: memorySize(total) }) : memorySize(used))

/** The rest of what its system tells of it. `free`: how much is, where it is not among its shares. */
function rowsOf({ system }: MachineView, { mac }: Memory, free: number | null): Block[] {
  const win: WinMemory | null | undefined = system?.winMemory
  const swap = system?.swap ?? (mac && mac.swapUsed !== null && mac.swapTotal !== null ? { used: mac.swapUsed, total: mac.swapTotal } : null)
  const size = (value: number | null | undefined): string | null => (typeof value === 'number' ? memorySize(value) : null)
  return table(
    [
      [say('share.free'), size(free)],
      [say('reading.committed'), win?.committed ? usedOf(win.committed, win.commitLimit) : null],
      [say('reading.cached'), size(win?.cached)],
      [say('reading.pagedPool'), size(win?.pagedPool)],
      [say('reading.nonPagedPool'), size(win?.nonPagedPool)],
      [say('reading.swap'), swap?.total ? usedOf(swap.used, swap.total) : null]
    ],
    win ? noteOf(say('block.breakdown')) : undefined
  )
}

/** A Mac's pressure over time: its graph shows what is in use, which says little there. */
function pressureGraph({ machine, fleet }: Host, memory: Memory): Block[] {
  if (memory.kind !== 'used' || typeof memory.pressurePercent !== 'number') return []
  const word = memory.mac?.pressure
  return graph(
    chartOf({ machine, fleet }, 'pressure', {
      title: say('block.pressure'),
      why: sentences(say('why.macMemory'), limitsOf(fleet.thresholds.memory)),
      note: noteOf(word && say(`note.pressure.${word}`)),
      now: memory.pressurePercent,
      limit: fleet.thresholds.memory.strained,
      alarm: isAlarming(machine.health.memory),
      fills: true
    }),
    HEIGHT
  )
}

/** What its memory is, of a host that says it. */
export const kitOf = ({ host }: MachineView): MemoryKit | null => host.about?.memory ?? null

/** What all of its modules have, or null when they do not have the same. */
function common<T>({ kinds }: MemoryKit, of: (kind: MemoryKind) => T): T | null {
  const all = new Set(kinds.map(of))
  return all.size === 1 ? [...all][0]! : null
}
/** Written as they are sold, with nothing between their figures. */
const transfers = (value: number): string => say('unit.transfers', { value: String(value) })
export const typeOf = (kit: MemoryKit): string | null => common(kit, ({ type }) => type) ?? null
export const speedOf = (kit: MemoryKit): string | null => some(common(kit, ({ speed }) => speed), transfers)

/** What a module runs at and the most it can, which is no fault: it is as whoever set up the computer has it. */
function pace({ speed, top }: MemoryKind): string | null {
  if (speed === undefined) return some(top, (most) => say('note.upTo', { value: transfers(most) }))
  return top === undefined ? transfers(speed) : say('modules.speeds', { speed: String(speed), top: transfers(top) })
}
const FACTS: readonly (readonly [name: Key, of: (kind: MemoryKind) => string | null])[] = [
  ['modules.type', ({ type }) => type ?? null],
  ['modules.speed', pace],
  ['modules.maker', ({ maker }) => maker ?? null],
  ['modules.part', ({ part }) => part ?? null]
]
/** With more places than this there is no room to draw them, and with more than the other none for more
 *  than the size of what is in each. */
const MOST_DRAWN = 32
const MOST_TOLD = 8

/** The modules of a host; or, of a WSL, those of the computer its Windows is on, unless that is in the fleet
 *  and says them itself. */
function modulesOf({ machine, fleet }: Host): Block[] {
  const own = kitOf(machine)
  if (own) return slotsBlock(own, [say('modules.title'), ''])
  const windows = machine.host.about?.windows?.memory
  if (!windows || parentOf(machine, fleet.machines)?.host.about?.memory) return []
  return slotsBlock(windows, [say('modules.windows'), say('why.windowsMemory')])
}

/** Modules drawn in their places with the ones that are free, and what they are. The ones that are not the
 *  same are told apart by the number of their place. */
function slotsBlock(kit: MemoryKit, title: readonly [text: string, why: string]): Block[] {
  const { slots, kinds } = kit
  const loose = kinds.filter(({ fixed }) => !fixed)
  const count = loose.reduce((sum, { at }) => sum + at.length, 0)
  const places = slots ?? count
  const mixed = kinds.length > 1
  const drawn: Slot[] = Array.from({ length: places <= MOST_DRAWN ? places : 0 }, (_, i) => {
    const kind = loose.find(({ at }) => at.includes(i))
    return { size: some(kind, ({ bytes }) => memoryTotal(bytes)), type: kind?.type ?? null, fixed: false, mark: mixed && kind ? figure(i + 1) : '' }
  })
  // However many chips it is in, what is built in is one.
  const builtIn = kinds.filter(({ fixed }) => fixed).map(({ bytes, at, type }): Slot => ({ size: memoryTotal(bytes * at.length), type: type ?? null, fixed: true, mark: '' }))
  const all = [...builtIn, ...drawn]
  const rows = [
    ...FACTS.flatMap(([name, of]): Row[] => some(common(kit, of), (value) => [{ name: say(name), value }]) ?? []),
    ...kinds.flatMap((kind): Row[] => {
      const own = FACTS.flatMap(([, of]) => (common(kit, of) === null ? (of(kind) ?? []) : []))
      return own.length ? [{ name: kind.fixed ? say('modules.builtIn') : say('modules.slot', { count: kind.at.length, slots: kind.at.map((at) => figure(at + 1)).join(', ') }), value: own.join(', ') }] : []
    })
  ]
  const note = count === 0 ? say('modules.builtIn') : slots === null ? say('modules.count', { count }) : say('modules.slots', { count: slots, used: count })
  return [{ kind: 'slots', title: noteOf(title, ['', mixed && count ? say('why.slots') : '']), note: noteOf(note), slots: all, dense: all.length > MOST_TOLD, rows }]
}

export const memory: PartView = {
  name: () => say('part.memory'),
  has: ({ machine }) => readable(machine) !== null,

  card(host) {
    const { machine } = host
    const memory = readable(machine)
    if (!memory) return null
    const chart = usage(host, memory)
    const { text, why } = amountOf(memory)
    // What a Mac is judged by, which its figure is not.
    const pressure = memory.kind === 'used' && typeof memory.pressurePercent === 'number' ? ([say('note.pressureAt', { value: percent(memory.pressurePercent) }), say('why.macMemory')] as const) : null
    const kit = kitOf(machine)
    return {
      figure: chart?.figure ?? null,
      note: noteOf([text, why], pressure),
      ...(kit && { more: [typeOf(kit), speedOf(kit)].filter((word) => word !== null) }),
      // Pressure cannot be shared out: it is not an amount.
      blocks: memory.kind === 'pressure' ? graph(chart, 90) : [sharesBlock(host, memory, 4)]
    }
  },

  panel(host) {
    const { machine, processes } = host
    const memory = readable(machine)
    if (!memory) return null
    // On Linux, what is counted of each one depends on the version there.
    const counted = machine.host.platform === 'linux' && processes.rows.length > 0 && say(processes.own ? 'why.own' : 'why.rss')
    // Without its processes there is nobody to share it out among.
    const nobody = processes.none !== null && !processes.coming
    return {
      blocks: [
        ...graph(usage(host, memory), HEIGHT),
        ...pressureGraph(host, memory),
        ...(memory.kind === 'pressure' || nobody ? [] : [sharesBlock(host, memory, 6, noteOf([say('block.byProcess'), counted || '']))]),
        ...(memory.mac ? [{ kind: 'shares', title: noteOf(say('block.breakdown')), shares: macShares(memory.mac), total: memory.total, limit: null, full: memory.percent } as const] : []),
        ...rowsOf(machine, memory, nobody && memory.kind !== 'pressure' && !memory.mac ? memory.available : null),
        ...modulesOf(host)
      ]
    }
  }
}
