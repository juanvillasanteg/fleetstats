// What the panel remembers: the settings, the order of the hosts and what was open. Orca closes
// the panel's page whenever another tab is picked, so all of it is saved as it changes.
import type { Style } from '../charts/plan.ts'
import { PARTS, type Part } from '../model/host.ts'
import { SCALES, SORTS, type Scale, type Sort } from '../model/processes.ts'

export const STYLES = ['lines', 'bars', 'pixels'] as const satisfies readonly Style[]
export const COLORS = ['grey', 'cool', 'heat'] as const
export const RATES = [100, 200, 500, 1_000, 2_000, 5_000, 10_000] as const
export const MINUTES = [5, 15, 30] as const
export type Colors = (typeof COLORS)[number]

export type Prefs = {
  style: Style
  colors: Colors
  /** How often what is on screen is read, ms. */
  rate: number
  /** How much time every graph covers. */
  minutes: number
  /** What a process's CPU is a share of. */
  scale: Scale
  /** What the list of processes goes by. */
  sort: Sort
  /** The hosts' ids as the person put them. */
  order: string[]
  /** How many hosts there were the last time, for that many to be on their way: only the number. */
  hosts: number
  /** The host whose page is open. */
  page: string | null
  /** The component whose panel is open, over the overview or over its host's page. */
  panel: Place | null
}
export type Place = { host: string; part: Part }

export const DEFAULTS: Prefs = { style: 'bars', colors: 'cool', rate: 2_000, minutes: 30, scale: 'machine', sort: 'cpu', order: [], hosts: 1, page: null, panel: null }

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
/** More than anybody has would only be a mistake. */
const HOSTS_MAX = 50
const ids = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [])

/** What was saved, with the default for anything missing or not understood. */
export function loadPrefs(store: Store | null): Prefs {
  const saved = read(store)
  const panel = (saved.panel ?? {}) as Partial<Place>
  return {
    style: one(STYLES, saved.style, DEFAULTS.style),
    colors: one(COLORS, saved.colors, DEFAULTS.colors),
    rate: one<number>(RATES, saved.rate, DEFAULTS.rate),
    minutes: one<number>(MINUTES, saved.minutes, DEFAULTS.minutes),
    scale: one(SCALES, saved.scale, DEFAULTS.scale),
    sort: one(SORTS, saved.sort, DEFAULTS.sort),
    order: ids(saved.order),
    hosts: Number.isInteger(saved.hosts) ? Math.max(1, Math.min(HOSTS_MAX, saved.hosts as number)) : DEFAULTS.hosts,
    page: typeof saved.page === 'string' ? saved.page : null,
    panel: typeof panel.host === 'string' && PARTS.includes(panel.part as Part) ? { host: panel.host, part: panel.part as Part } : null
  }
}

export function savePrefs(store: Store | null, prefs: Prefs): void {
  try {
    store?.setItem(KEY, JSON.stringify(prefs))
  } catch {
    // Full or refused: they last as long as the page.
  }
}
