// What the panel remembers: the settings, the order of the hosts and what was open. Orca closes
// the panel's page whenever another tab is picked, so all of it is saved as it changes.
import type { Look, Style } from '../charts/plan.ts'
import { SAVINGS, type Saving } from '../model/energy.ts'
import { HOSTS_MAX } from '../model/fleet.ts'
import { PARTS, SHAPES, type Part, type Shape } from '../model/host.ts'
import { SCALES, SORTS, type Scale, type Sort } from '../model/processes.ts'

export const STYLES = ['lines', 'bars', 'pixels'] as const satisfies readonly Style[]
export const COLORS = ['blue', 'vivid', 'cool', 'grey', 'traffic', 'heatmap'] as const
/** The palettes in which the colour says how high something is, and not what it is. */
export const BY_HEIGHT: ReadonlySet<Colors> = new Set(['traffic', 'heatmap'])
export const RATES = [100, 200, 500, 1_000, 2_000, 5_000, 10_000] as const
export const MINUTES = [5, 15, 30, 60, 360] as const
/** What a host in one line has of each component: a bar, its figure or both; and what says which one it is. */
export const LINES = ['bars', 'figures', 'both'] as const
export const SIGNS = ['icons', 'words'] as const
/** How the cores are seen in the panel of the processor: a small graph for each, or a map of them all. */
const CORES = ['graphs', 'map'] as const
export type CoresView = (typeof CORES)[number]
type Colors = (typeof COLORS)[number]

export type Prefs = {
  style: Style
  /** Over each bar, how high it got. */
  peaks: boolean
  colors: Colors
  /** How often what is on screen is read, ms, while it does not save energy. */
  rate: number
  saving: Saving
  /** How much time every graph covers. */
  minutes: number
  cores: CoresView
  /** What a process's CPU is a share of. */
  scale: Scale
  /** What the list of processes goes by. */
  sort: Sort
  /** The hosts' ids as the person put them. */
  order: string[]
  /** Those that the person has turned from how they begin: in one line, one that they added, and open, one that only
   *  comes with another. */
  turned: string[]
  line: (typeof LINES)[number]
  signs: (typeof SIGNS)[number]
  /** The hosts of the last time, for those to be on their way. */
  last: Last
  /** The host whose page is open. */
  page: string | null
  /** The component whose panel is open, over the overview or over its host's page. */
  panel: Place | null
}
export type Place = { host: string; part: Part }
/** The hosts by the computer that they are of, as they went on the overview, which only came with another and what there was of
 *  each one, but for those that had all of it. */
export type Last = { id: string; hangs?: true; shape?: Shape }[][]

export const lookOf = ({ style, colors, peaks }: Pick<Prefs, 'style' | 'colors' | 'peaks'>): Look => ({ style, heat: BY_HEIGHT.has(colors), peaks: peaks && style === 'bars' })

/** Of this computer there is always something. */
const HERE: Last = [[{ id: 'local' }]]
export const DEFAULTS: Prefs = { style: 'bars', peaks: false, colors: 'blue', rate: 2_000, saving: 'never', minutes: 30, cores: 'graphs', scale: 'machine', sort: 'cpu', order: [], turned: [], line: 'bars', signs: 'icons', last: HERE, page: null, panel: null }

const KEY = 'fleetstats:panel'

type Store = Pick<Storage, 'getItem' | 'setItem'>

/** The frame's storage, or null where a frame has none (Orca in a browser). */
export function storeOf(frame: { readonly localStorage: Store }): Store | null {
  try {
    return frame.localStorage
  } catch {
    return null
  }
}

function read(store: Store | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEY) ?? '{}')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

const one = <T>(choices: readonly T[], value: unknown, fallback: T): T => (choices.includes(value as T) ? (value as T) : fallback)
const isHost = (value: unknown): value is { id: string; hangs?: unknown; shape?: unknown } => typeof (value as { id?: unknown } | null)?.id === 'string'
const isShape = (value: unknown): value is Shape => SHAPES.includes(value as Shape)
function lastOf(value: unknown): Last {
  const computers = (Array.isArray(value) ? value : []).slice(0, HOSTS_MAX).map((hosts) => (Array.isArray(hosts) ? hosts.filter(isHost).map(({ id, hangs, shape }) => ({ id, ...(hangs === true && { hangs: true as const }), ...(isShape(shape) && { shape }) })) : []))
  const known = computers.filter((hosts) => hosts.length)
  return known.length ? known : HERE
}
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [])

/** Panels that are now in another one: a GPU's memory had its own. */
const MOVED: ReadonlyMap<unknown, Part> = new Map([['vram', 'gpu']])
/** Palettes that had another name: the only one by height went from green to amber. */
const RENAMED: ReadonlyMap<unknown, Colors> = new Map([['heat', 'traffic']])

/** What was saved, with the default for anything missing or not understood. */
export function loadPrefs(store: Store | null): Prefs {
  const saved = read(store)
  const panel = (saved.panel ?? {}) as { host?: unknown; part?: unknown }
  const part = MOVED.get(panel.part) ?? panel.part
  return {
    style: one(STYLES, saved.style, DEFAULTS.style),
    peaks: saved.peaks === true,
    colors: one(COLORS, RENAMED.get(saved.colors) ?? saved.colors, DEFAULTS.colors),
    rate: one<number>(RATES, saved.rate, DEFAULTS.rate),
    saving: one(SAVINGS, saved.saving, DEFAULTS.saving),
    minutes: one<number>(MINUTES, saved.minutes, DEFAULTS.minutes),
    cores: one(CORES, saved.cores, DEFAULTS.cores),
    scale: one(SCALES, saved.scale, DEFAULTS.scale),
    sort: one(SORTS, saved.sort, DEFAULTS.sort),
    order: ids(saved.order),
    turned: ids(saved.turned),
    line: one(LINES, saved.line, DEFAULTS.line),
    signs: one(SIGNS, saved.signs, DEFAULTS.signs),
    last: lastOf(saved.last),
    page: typeof saved.page === 'string' ? saved.page : null,
    panel: typeof panel.host === 'string' && PARTS.includes(part as Part) ? { host: panel.host, part: part as Part } : null
  }
}

export function savePrefs(store: Store | null, prefs: Prefs): void {
  try {
    store?.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Full or refused: they last as long as the page.
  }
}
