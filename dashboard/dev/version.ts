// What a version of the panel has to look at, as it says itself: its invented hosts with the components
// of each, what a person can choose in it, and its words. The comparison of screens asks each version
// through this file and no other, so that the rest can be moved. A later version will ask this one: add
// to what it gives, and do not take from it.
import type { MachineView } from '../../src/model.ts'
import { DEFAULTS } from '../src/data/prefs.ts'
import type { Part } from '../src/model/host.ts'
import { hostOf, partsOf } from '../src/model/page.ts'
import { processesOf } from '../src/model/processes.ts'
import { SCENES, THRESHOLDS, type Scene } from './samples.ts'

export { COLORS, DEFAULTS, MINUTES, RATES, STYLES } from '../src/data/prefs.ts'
export { PARTS } from '../src/model/host.ts'
export { SCALES, SORTS } from '../src/model/processes.ts'
export { en } from '../src/text/en.ts'
export { processesFor, SCENES } from './samples.ts'

/** The hosts of a scene, each with the components it has a panel for. */
export function fleetOf(scene: Scene, now: number): { machine: MachineView; parts: Part[] }[] {
  const machines = SCENES[scene](now)
  const fleet = { machines, now, period: DEFAULTS.minutes * 60_000, rate: DEFAULTS.rate, thresholds: THRESHOLDS, fahrenheit: false }
  return machines.map((machine) => ({ machine, parts: partsOf(hostOf(machine, fleet, null, processesOf(machine, null, DEFAULTS.scale))).map(({ part }) => part) }))
}
