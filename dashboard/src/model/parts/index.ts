// Every component, by name. To add one: its file, its entry here, and its place in CARDS
// (model/layout.ts).
import type { Part } from '../host.ts'
import type { PartView } from '../view.ts'
import { battery } from './battery.ts'
import { cpu } from './cpu.ts'
import { disk } from './disk.ts'
import { gpu } from './gpu.ts'
import { memory } from './memory.ts'
import { network } from './network.ts'
import { power } from './power.ts'
import { processes } from './processes.ts'
import { system } from './system.ts'
import { temperature } from './temperature.ts'

export const VIEWS: Record<Part, PartView> = { cpu, processes, memory, gpu, temperature, power, network, disk, battery, system }
