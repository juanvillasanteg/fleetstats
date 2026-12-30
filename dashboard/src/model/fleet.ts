// What everything the panel says about a host is worked out from.
import type { FleetThresholds, MachineView, MinuteFigure, Minutes } from '../../../src/model.ts'
import { GAP_MS, MINUTE_MS } from '../../../src/history.ts'
import { givenName, label, ownName } from '../../../src/host-label.ts'
import { endsAt, known, newestIn, NOTHING, type Series } from '../charts/slots.ts'
import { cutAt, endOf, type Past } from '../data/past.ts'
import type { Last } from '../data/prefs.ts'
import { say } from '../text/index.ts'

/** A host as the worker tells of it and, while a longer time than its half hour is looked at, what there was
 *  before that. */
export type Machine = MachineView & { past?: Past<Minutes> }

export type Fleet = {
  machines: readonly MachineView[]
  /** The worker's clock, which readings are timed by. */
  now: number
  /** How much time the graphs, the averages and the sentences cover. */
  period: number
  /** How often what is on screen is read. */
  rate: number
  thresholds: FleetThresholds
  fahrenheit: boolean
}

export { label, ownName }

/** What to keep of what is written in the place of a host's name; null when that changes nothing. `called`: the one it
 *  was given, if any. Its own name, or nothing, takes that out, and it goes by its own again. */
export function nameToKeep(written: string, called: string | undefined, own: string): string | null {
  const name = givenName(written)
  const next = name === own ? '' : name
  return next === (called ?? '') ? null : next
}

/** Which one it is in Orca, of a paired host that goes by another name here; null for any other. `known`: Orca has
 *  said which hosts it has. Until then one that was added over SSH, and is a paired one now, goes by its address. */
export const inOrca = (machine: MachineView, known: boolean): string | null =>
  known && machine.kind === 'remote' && !machine.ssh?.only && !machine.wsl?.only && label(machine) !== machine.name ? say('host.inOrca', { name: machine.name }) : null

type Placed = Pick<MachineView, 'id' | 'host' | 'ssh' | 'wsl'>

/** The Windows computer in the fleet that `machine` is the WSL of, or null: the one that is read through it, the one
 *  that this turned out to be, this computer if it is one of its own or, for a Linux machine, one of its name, since WSL takes Windows' name. */
export function parentOf<M extends Placed>(machine: Placed, machines: readonly M[]): M | null {
  const linked = machines.find(({ id, ssh }) => id === machine.ssh?.windows || id === machine.wsl?.windows || (ssh?.wsl !== undefined && ssh.wsl === machine.id))
  if (linked) return linked
  return machine.host.platform === 'linux' ? windowsNamed(machine.host.hostname, machines) : null
}
/** The Windows that calls itself so, or null. */
export const windowsNamed = <M extends Placed>(name: string | null, machines: readonly M[]): M | null =>
  (name && machines.find(({ host }) => host.platform === 'win32' && host.hostname?.toLowerCase() === name.toLowerCase())) || null

/** The WSL that a Windows is read through, or null for any other host. */
export const throughOf = <M extends Placed>(machine: Placed, machines: readonly M[]): M | null => machines.find(({ id }) => id === machine.ssh?.wsl) ?? null

/** Whether it is a WSL of this Windows that is read from here, and not only one that turned out to be another host. */
export const isWslHere = ({ wsl }: Pick<MachineView, 'wsl'>): boolean => wsl?.problem !== undefined

/** Whether it is this computer that reads it, over SSH or as one of its own WSLs, and no plugin of its own. */
export const isReadFromHere = (machine: Pick<MachineView, 'ssh' | 'wsl'>): boolean => machine.ssh !== undefined || isWslHere(machine)

/** Whether it is a Windows that is read through its WSL. */
export const isThrough = ({ ssh }: Pick<MachineView, 'ssh'>): boolean => ssh?.wsl !== undefined

/** Whether the person has added it, and it does not only come with another one: that is a Windows read through its WSL, or
 *  a WSL that is there for having been chosen under this Windows. */
export const isAdded = (machine: Pick<MachineView, 'ssh' | 'wsl'>): boolean => !isThrough(machine) && !machine.wsl?.only

/** A host as it begins on the overview: open, or in one line if it only comes with another (`hangs`). */
export type Begins = { id: string; hangs?: boolean }
export const beginsOf = (machine: Pick<MachineView, 'id' | 'ssh' | 'wsl'>): Begins => ({ id: machine.id, hangs: !isAdded(machine) })
/** Whether it is in one line there: as it begins, until the person turns it (`turned`: the ids of those). */
export const isInLine = ({ id, hangs = false }: Begins, turned: readonly string[]): boolean => turned.includes(id) !== hangs

/** Of how many hosts something is kept: Orca has up to 64, as many can be read over SSH and each may bring its Windows. */
export const HOSTS_MAX = 200
/** `turned` once this host is opened or put in one line. Those that left for good are among them, up to so many. */
export const turnedOne = (turned: readonly string[], id: string): string[] => (turned.includes(id) ? turned.filter((one) => one !== id) : [...turned, id]).slice(-HOSTS_MAX)

/** What one button does to all of them: it puts them in one line or, once there is none open, opens those that the person
 *  has added. Null when there are not several of these. */
export function foldsOf(hosts: readonly Begins[], turned: readonly string[]): 'close' | 'open' | null {
  if (hosts.filter(({ hangs }) => !hangs).length < 2) return null
  return hosts.every((host) => isInLine(host, turned)) ? 'open' : 'close'
}
/** `turned` once it has done that. What only comes with another is in one line after both, as it begins. */
export function turnedAll(hosts: readonly Begins[], turned: readonly string[]): string[] {
  const gone = turned.filter((id) => !hosts.some((host) => host.id === id))
  const added = hosts.filter(({ hangs }) => !hangs).map(({ id }) => id)
  return (foldsOf(hosts, turned) === 'open' ? gone : [...gone, ...added]).slice(-HOSTS_MAX)
}

/** Whether it is a WSL whose Windows the person has added too: what it reads of the hardware is that computer's, which
 *  shows it already. */
export function isGuest(machine: Placed, machines: readonly Placed[]): boolean {
  const parent = parentOf(machine, machines)
  return parent !== null && isAdded(parent)
}

/** Which one of them the computer of each machine goes by: its Windows, or itself. One that has not said yet what it calls
 *  itself is with those that it was with the last time: until then nobody knows which its Windows is. So is a WSL whose
 *  own Windows, read through it, was not there then: it had turned out to be another host, and until it says so again it is
 *  left out. */
function computerOfEach<M extends Placed>(machines: readonly M[], last: Last): Map<M, M> {
  const computers = new Map(machines.map((machine) => [machine, parentOf(machine, machines) ?? machine]))
  const isNameless = ({ host }: M): boolean => host.hostname === null
  if (!machines.some(isNameless)) return computers
  const byId = new Map(machines.map((machine) => [machine.id, machine]))
  const were = new Set(last.flat().map(({ id }) => id))
  for (const known of last) {
    const [first, ...others] = known.flatMap(({ id }) => byId.get(id) ?? [])
    if (!first) continue
    for (const other of others) {
      const own = computers.get(other)!
      if (!(own === other ? isNameless(first) || isNameless(other) : isNameless(own) && !were.has(own.id))) continue
      if (own !== other) computers.delete(own)
      for (const [machine, computer] of computers) if (computer === own) computers.set(machine, computers.get(first)!)
    }
  }
  return computers
}

/** The machines by the computer that they are of, a Windows with its WSLs. In each one, first those that the person has
 *  added, the Windows before the others, and then what comes with them. The computers go in the person's `order` (ids) by
 *  the first of theirs, and what that does not name goes after what it follows by default. `last`: how they were the last
 *  time. A Windows that then was another of these is left out until it is told which. */
export function computersOf<M extends Placed>(machines: readonly M[], order: readonly string[] = [], last: Last = []): M[][] {
  const computerOf = computerOfEach(machines, last)
  const isFirst = (machine: M): boolean => computerOf.get(machine) === machine
  const natural = machines.filter(isFirst).flatMap((machine) => [machine, ...machines.filter((guest) => guest !== machine && computerOf.get(guest) === machine)])
  const listed = ordered(natural, order)
  const computers = new Map<M, M[]>()
  for (const machine of listed) {
    const computer = computerOf.get(machine)!
    computers.set(computer, [...(computers.get(computer) ?? []), machine])
  }
  const rank = (machine: M): number => (!isAdded(machine) ? 2 : isFirst(machine) ? 0 : 1)
  return [...computers.values()].map((own) => own.sort((a, b) => rank(a) - rank(b))).sort(([a], [b]) => listed.indexOf(a!) - listed.indexOf(b!))
}

/** `all` as in `order` (ids), and one that it does not name after the one it follows there. */
export function ordered<T extends { id: string }>(all: readonly T[], order: readonly string[]): T[] {
  const byId = new Map(all.map((one) => [one.id, one]))
  return withThose(order.filter((id) => byId.has(id)), all.map(({ id }) => id)).map((id) => byId.get(id)!)
}

/** `ids`, each once, and those of `others` that are not among them, each after the one it follows there. */
function withThose(ids: readonly string[], others: readonly string[]): string[] {
  const out = [...new Set(ids)]
  others.forEach((id, i) => {
    if (!out.includes(id)) out.splice(i ? out.indexOf(others[i - 1]!) + 1 : 0, 0, id)
  })
  return out
}

/** How many hosts that are not there keep their place in the order: those that left for good are among them. */
const MISSING_MAX = 20

/** The person's `order` once the hosts there are go from `before` to `after`. The others that it names keep
 *  their place, for when they come: one that is missing from a list may be in the next one. */
export function reordered(order: readonly string[], before: readonly string[], after: readonly string[]): string[] {
  const next = [...after]
  const missing = order.filter((id) => !before.includes(id)).slice(0, MISSING_MAX)
  return withThose(before, order.filter((id) => before.includes(id) || missing.includes(id))).map((id) => (before.includes(id) ? next.shift()! : id))
}

/** A processor's or a GPU's name without what says nothing about it: "Intel Core i7-1260P" of
 *  "12th Gen Intel(R) Core(TM) i7-1260P @ 2.10GHz"; null for none. */
export function modelName(name: string | null | undefined): string | null {
  const short = name
    ?.replace(/\((?:R|TM|C)\)|[®™©]/gi, ' ')
    .replace(/\s@.*$/, '')
    .replace(/^\d+th Gen\s/i, '')
    .replace(/\s(?:CPU|\d+-Core Processor)(?=\s|$)/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return short || null
}

/** The speed a processor is sold with, in MHz: what its host reads of it or, where that says nothing, what is in its name,
 *  as in those of Intel for years: "Intel(R) Core(TM) i7-10700K CPU @ 3.80GHz". */
export function baseSpeedOf({ system, host }: Pick<MachineView, 'system' | 'host'>): number | null {
  const named = /@ (\d{1,2}(?:\.\d{1,2})?) ?GHz$/i.exec(host.cpuModel?.trim() ?? '')
  return system?.speed?.baseMhz ?? (named && Math.round(Number(named[1]) * 1_000))
}

/** What each history of a host is called here, and the worker's column for it. */
const FIGURES = { tot: 'cpu', sys: 'cs', user: 'user', mem: 'mem', pressure: 'mem', gpu: 'gpu', vram: 'vram', bat: 'bat', flow: 'bw', down: 'rx', up: 'tx', dr: 'dr', dw: 'dw', cpuw: 'cw', gpuw: 'gw', power: 'watts', cput: 'ct', gput: 'gt' } as const satisfies Record<string, MinuteFigure>
export type SeriesName = keyof typeof FIGURES
type Column = (number | null)[] | undefined
type Columns = { [K in MinuteFigure]?: Column }

/** The figure of a host that goes by this name, of those that any of these columns has. */
function figureOf({ memory }: MachineView, name: SeriesName, all: readonly Columns[]): MinuteFigure {
  const has = (figure: MinuteFigure): boolean => all.some((columns) => columns[figure])
  // Memory is RAM in use where the machine says it (a Mac), as its figure is.
  if (name === 'mem' && memory?.kind === 'used' && has('ram')) return 'ram'
  // The watts of both chips added up; where only one is kept, that one.
  if (name === 'power' && !(has('cw') && has('gw'))) return has('cw') ? 'cw' : 'gw'
  return FIGURES[name]
}

/** Two columns as one. A reading missing from either is missing from it, which would else jump for as long
 *  as it is. */
const both = (one: Column, other: Column, make: (one: number, other: number) => number): Column =>
  one && other && one.map((value, i) => (known(value) && known(other[i]) ? make(value, other[i]) : null))

/** A figure in some columns. What both chips draw, and what the programs take of the processor, which is
 *  what the system leaves, are worked out where they are not told. */
function columnOf(columns: Columns, figure: MinuteFigure): Column {
  const { cpu, cs, cw, gw } = columns
  if (figure === 'watts') return columns.watts ?? both(cw, gw, (one, other) => one + other)
  if (figure === 'user') return both(cpu, cs, (all, system) => all - system)
  return columns[figure]
}

/** What the processor did, without what was only estimated of it for a moment beside what was measured, as the
 *  first reading of a host is: it would pass for one more. For a longer time it is how a host is told of while
 *  its plugin does not run, and it stays, as it does while nobody measures it now. `estimated`: which it is. */
function measured({ cpu }: MachineView, series: Series, estimated: Series['v']): Series {
  const { t, v, high, low } = series
  const isMeasured = cpu.source !== null && cpu.source !== 'load'
  const until = isMeasured ? v.length : newestIn(v.map((value, i) => (estimated[i] ? null : value)))
  const brief = new Set<number>()
  let run: number[] = []
  const endRun = (): void => {
    if (run.length && t[run.at(-1)!]! - t[run[0]!]! < MINUTE_MS) run.forEach((i) => brief.add(i))
    run = []
  }
  for (let i = 0; i < until; i += 1) {
    if (!known(v[i])) continue
    if (!estimated[i] || (run.length && t[i]! - t[run.at(-1)!]! > GAP_MS)) endRun()
    if (estimated[i]) run.push(i)
  }
  endRun()
  const without = (values: Series['v']): Series['v'] => values.map((value, i) => (brief.has(i) ? null : value))
  return { ...series, v: without(v), ...(high && { high: without(high) }), ...(low && { low: without(low) }), estimated }
}

/** What there is to tell of a series, or null for nothing. */
function told(machine: MachineView, name: SeriesName, all: Series, estimated: Series['v'] | undefined): Series | null {
  const series = name === 'tot' && estimated?.some(Boolean) ? measured(machine, all, estimated) : all
  return series.v.some(known) ? series : null
}

/** A host's readings of one thing in the last half hour, or null where there is none: how fast a battery goes is
 *  told by these, whatever the time that is looked at. */
export function recentOf(machine: MachineView, name: SeriesName): Series | null {
  const { history } = machine
  const v = columnOf(history, figureOf(machine, name, [history]))
  return v ? told(machine, name, { t: history.t, v }, history.ce) : null
}

/** The same for all the time that is looked at. The minutes there are go before the readings since then. */
export function seriesOf(machine: Machine, name: SeriesName): Series | null {
  const { history, past } = machine
  if (!past) return recentOf(machine, name)
  const { kept, awaited } = past
  const first = Math.min(history.t[0] ?? Number.POSITIVE_INFINITY, kept ? kept.t[0]! - MINUTE_MS / 2 : Number.POSITIVE_INFINITY)
  const whole = awaited ? { awaited } : { since: first }
  if (!kept) {
    const series = recentOf(machine, name)
    return series && { ...series, ...whole }
  }
  const figure = figureOf(machine, name, [history, kept.mean])
  const end = endOf(kept)
  let from = history.t.length
  while (from > 0 && history.t[from - 1]! > end) from -= 1
  const t = history.t.slice(from)
  /** With nulls for those of which there is nothing. */
  const joined = <T>(before: readonly T[] | undefined, since: readonly T[] | undefined): (T | null)[] => [...(before ?? kept.t.map(() => null)), ...(since?.slice(from) ?? t.map(() => null))]
  const series: Series = { t: [...kept.t, ...t], v: joined(columnOf(kept.mean, figure), columnOf(history, figure)), minutes: kept.t.length, high: kept.high[figure], low: kept.low[figure], read: kept.read?.[figure], ...whole }
  return told(machine, name, series, (kept.ce || history.ce) && joined(kept.ce, history.ce))
}

/** The same with every reading there is, for what is told to the second: the minutes are only for before the
 *  half hour. */
export function closelyOf(machine: Machine, name: SeriesName): Series | null {
  const { history, past } = machine
  if (!past?.kept) return seriesOf(machine, name)
  const kept = cutAt(past.kept, history.t[0] ?? Number.POSITIVE_INFINITY)
  return seriesOf({ ...machine, past: { ...past, kept } }, name)
}

/** What there is of something, and what it is at. */
type Told = { series: Series; now: number | null }
/** What the programs take of the processor and what the system does, which come to the whole as they are shown. Null
 *  for a host that does not tell them apart: its load is estimated, or it has an earlier version. */
export function userAndSystemOf(machine: Machine, { period, now }: Pick<Fleet, 'period' | 'now'>): readonly [user: Told, system: Told] | null {
  const { percent, system = null } = machine.cpu
  const series = seriesOf(machine, 'sys')
  // Not in this reading, but in others that are looked at.
  const isTold = system !== null || (series !== null && endsAt(series, newestIn(series.v)) > now - period)
  if (!isTold) return null
  const left = percent !== null && system !== null ? Math.round(percent) - Math.round(system) : null
  return [{ series: seriesOf(machine, 'user') ?? NOTHING, now: left }, { series: series ?? NOTHING, now: system }]
}

export type System = 'mac' | 'windows' | 'linux'
const SYSTEMS: ReadonlyMap<unknown, System> = new Map([['darwin', 'mac'], ['win32', 'windows'], ['linux', 'linux']])
/** The system of a host, which goes before its name as an icon; null where it is not known. What is read through a WSL is
 *  its Windows, and a WSL of this one has Linux, before anything of them has been read too. */
export const systemOf = ({ host, ssh, wsl }: Pick<MachineView, 'host' | 'ssh' | 'wsl'>): System | null => (isThrough({ ssh }) ? 'windows' : (SYSTEMS.get(host.platform) ?? (wsl ? 'linux' : null)))

/** That of this computer. */
export function localSystem(machines: readonly Pick<MachineView, 'kind' | 'host'>[]): System | null {
  const local = machines.find(({ kind }) => kind === 'local')
  return local ? systemOf(local) : null
}

/** What kind of host it is, for beside its name. Of one with nothing else to say, its icon is enough. */
export function tagOf(machine: MachineView, machines: readonly MachineView[]): string {
  const parent = parentOf(machine, machines)
  if (isThrough(machine)) {
    // Orca may not have said yet that it has that one.
    const through = throughOf(machine, machines)
    return through ? say('host.tag.through', { host: label(through) }) : say('host.tag.throughWsl')
  }
  // One that is only read through it is called by nothing that says which it is.
  const wsl = parent && isAdded(parent) ? say('host.tag.wsl', { host: label(parent) }) : (parent || machine.host.wsl) && say('host.tag.wsl.alone')
  if (machine.kind === 'local') return [say('host.tag.local'), wsl].filter(Boolean).join(', ')
  return wsl || (systemOf(machine) ? '' : say('host.tag.remote'))
}
