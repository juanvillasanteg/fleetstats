// The limits something is judged by, in words.
import type { HealthThresholds } from '../../../../src/model.ts'
import { percent } from '../../text/figures.ts'
import { say } from '../../text/index.ts'

export const limitsOf = ({ busy, strained, critical }: HealthThresholds): string => say('why.limits', { busy: percent(busy), strained: percent(strained), critical: percent(critical) })
