// What the keys do to something that is read a step at a time, as a graph or a row of bars.

/** Where a key goes from `at` in one of `count` steps: to another, null when it stops reading, and undefined
 *  when it is for something else. With nothing read, an arrow goes from `rest`. */
export function stepTo(key: string, at: number | null, count: number, rest = count - 1): number | null | undefined {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[key]
  if (by) return Math.max(0, Math.min(count - 1, (at ?? rest) + by))
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return key === 'Escape' && at !== null ? null : undefined
}
