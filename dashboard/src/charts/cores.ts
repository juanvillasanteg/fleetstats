// The cores as shapes: a bar each for now, and a map of what each has done. No DOM here.
import { heatOf, type Look, type Shape, type Size } from './plan.ts'

export type Group = { start: number; count: number }

/** The space between the two kinds of core of a chip. */
const GROUP_GAP = 10

/** Where each core's bar is: `x` and `width`, in the order they are drawn. */
export function coreSlots(groups: readonly Group[], width: number): { core: number; x: number; width: number }[] {
  const count = groups.reduce((sum, group) => sum + group.count, 0)
  const step = Math.max(0, width - GROUP_GAP * (groups.length - 1)) / Math.max(1, count)
  // With many cores the space between them would take all there is.
  let gap = 3
  if (step < 8) gap = step < 3 ? 0.5 : 1
  const out: { core: number; x: number; width: number }[] = []
  let x = 0
  for (const group of groups) {
    for (let i = 0; i < group.count; i += 1) out.push({ core: group.start + i, x: x + i * step, width: Math.max(0, step - gap) })
    x += group.count * step + GROUP_GAP
  }
  return out
}

/** The numbers under the bars: of every core, or of one in so many when they do not all fit. `x` is the
 *  middle of its bar. */
export function coreLabels(groups: readonly Group[], width: number): { core: number; x: number }[] {
  const slots = coreSlots(groups, width)
  const room = 5 + 7 * String(slots.length).length
  const step = slots.length > 1 ? slots[1]!.x - slots[0]!.x : 0
  // Nor is there any with no room for the bars themselves.
  if (step <= 0) return []
  let every = 1
  while (step * every < room) every *= 2
  return groups.flatMap(({ start, count }) => slots.filter(({ core }) => core >= start && core < start + count).filter((_, i) => i % every === 0).map(({ core, x, width }) => ({ core, x: x + width / 2 })))
}

const round = (value: number): number => Math.round(value * 100) / 100

/** A column for each core as tall as it is loaded, over the whole height it could be. */
export function coreBars(loads: readonly number[], groups: readonly Group[], size: Size, look: Look, lit: number | null): Shape[] {
  if (size.width < 1) return []
  const paths = new Map<string, string>()
  const add = (ink: string, d: string): void => void paths.set(ink, (paths.get(ink) ?? '') + d)
  const { height } = size
  for (const { core, x, width } of coreSlots(groups, size.width)) {
    const load = Math.max(0, Math.min(100, loads[core] ?? 0))
    const tall = Math.max(1, (load / 100) * height)
    add('track', `M${round(x)} 0h${round(width)}v${height}h${round(-width)}Z`)
    add(`mean${heatOf(load, look)}${core === lit ? ' now' : ''}`, `M${round(x)} ${round(height - tall)}h${round(width)}V${height}h${round(-width)}Z`)
  }
  return [...paths].map(([ink, d]) => ({ ink, d }))
}

/** How tall a core's row is in a map that takes the room it needs, with the space under it: enough to point
 *  at it, and no more than what leaves the title in sight, which says what is read. */
export const mapRow = (count: number): number => Math.max(1, Math.min(7, 256 / count))

const SHADES = 8

/** One stretch of time of the map: its cores by how loaded they were, from faint to strong. */
export function mapColumn(loads: readonly number[], width: number, row: number, look: Look): (Shape & { opacity: number })[] {
  const paths = new Map<string, string>()
  const tall = round(row > 3 ? row - 1 : row)
  loads.forEach((load, i) => {
    const shade = Math.round((Math.max(0, Math.min(100, load)) / 100) * SHADES)
    const key = `${shade} mean${heatOf(load, look)}`
    paths.set(key, `${paths.get(key) ?? ''}M0 ${round(i * row)}h${round(width)}v${tall}H0Z`)
  })
  return [...paths].map(([key, d]) => ({ ink: key.slice(2), d, opacity: round(0.1 + (Number(key[0]) / SHADES) * 0.9) }))
}
