// How long something has been at each level of its limits.
import type { HealthThresholds } from '../../../../src/model.ts'
import { lasting, percent } from '../../text/figures.ts'
import { say } from '../../text/index.ts'
import type { Series } from '../../charts/slots.ts'
import type { Fleet } from '../fleet.ts'
import { timeAt, toldOf } from '../history.ts'
import type { Block } from '../view.ts'

const LEVELS = ['ok', 'busy', 'strained', 'critical'] as const

export function levelsOf(series: Series | null, { busy, strained, critical }: HealthThresholds, fleet: Fleet): Block[] {
  const told = toldOf(series, fleet.period, fleet.now)
  if (!series || !told) return []
  const times = timeAt(series, [busy, strained, critical], told.ms, fleet.now)
  const total = times.reduce((a, b) => a + b, 0) || 1
  const ranges = [
    say('level.under', { to: percent(busy) }),
    say('level.between', { from: busy, to: percent(strained) }),
    say('level.between', { from: strained, to: percent(critical) }),
    say('level.over', { from: percent(critical) })
  ]
  const rows = LEVELS.map((level, i) => ({ word: say(`state.${level}`), range: ranges[i]!, share: (times[i]! / total) * 100, time: times[i]! ? lasting(times[i]!) : '–', red: i > 1 }))
  return [{ kind: 'levels', rows }]
}

export const limitsNote = ({ busy, strained, critical }: HealthThresholds): string => say('about.levels', { busy: percent(busy), strained: percent(strained), critical: percent(critical) })
