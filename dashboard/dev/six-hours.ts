// What the invented hosts did before the half hour they come with, kept and told as the worker does
// (src/history.ts, src/core-history.ts): six hours of most, and less of some.
import { LongCoreRing } from '../../src/core-history.ts'
import { HistoryRing } from '../../src/history.ts'
import type { GpuUse, HistoryColumns, HistoryPoint, MachineView } from '../../src/model.ts'
import { dice, gpusOf, seedOf } from './samples.ts'

const MIN = 60_000
const HOUR = 60 * MIN
const EVERY = 15_000

/** From how many hours ago to how many there is something of them; all of the six hours of any other. */
const KEPT: Readonly<Record<string, readonly (readonly [from: number, to: number])[]>> = {
  // A laptop that slept, and what runs in it.
  local: [[6, 3.6], [1.9, 0]],
  wsl: [[6, 3.6], [1.9, 0]],
  laptop: [[5.1, 0]],
  // Paired this morning.
  'mac-intel': [[2.3, 0]],
  gamer: [[0.8, 0]]
}

/** From -1 to 1, slowly up and down, and none at the moment it gets to the half hour: another for each host
 *  and figure. */
const wave = (before: number, seed: number): number => Math.min(1, before / (20 * MIN)) * (0.6 * Math.sin(before / (47 * MIN) + seed) + 0.4 * Math.sin(before / (11 * MIN) + seed * 2.3))
/** What goes up for a moment now and then. */
const SPIKES: ReadonlySet<string> = new Set(['cpu', 'gpu', 'dr', 'dw', 'rx'])
/** How far each figure goes from where it was, in what it is told in; of any other, a part of what it was. */
const SWAYS: Partial<Record<keyof HistoryColumns, number>> = { cpu: 28, mem: 9, ram: 9, gpu: 38, vram: 14, bat: 30, ct: 8, gt: 9 }

/** Each core's share of a load, going up and down: `cpu` is how they are now. */
export const loadsAt = ({ perCore, percent }: MachineView['cpu'], load: number, at: number): number[] =>
  perCore!.map((share, i) => Math.min(100, ((share * load) / percent!) * (0.75 + 0.25 * Math.sin(at / 9e4 + i * 2.4))))

type Kept = { ring: HistoryRing; cores: LongCoreRing | null }

export class SixHours {
  private readonly hosts = new Map<string, Kept>()

  /** What there is of a host up to now. */
  of(machine: MachineView): Kept {
    const { history, cpu, id } = machine
    const kept = this.hosts.get(id) ?? this.before(machine)
    this.hosts.set(id, kept)
    const last = kept.ring.last()?.t ?? 0
    const others = gpusOf(id)
    history.t.forEach((t, i) => {
      if (t <= last) return
      const point = Object.fromEntries(Object.entries(history).map(([figure, values]) => [figure, values[i] ?? null])) as unknown as HistoryPoint
      const gpus = others && new Map(others.gpus.map(({ id, gpu, vram }) => [id, { gpu: gpu[i] ?? 0, vram: vram?.[i] }]))
      this.add(kept, { ...point, cpuEst: history.ce?.[i] === 1, ...(gpus && { gpus }) }, cpu)
    })
    return kept
  }

  private add(kept: Kept, point: HistoryPoint, cpu: MachineView['cpu']): void {
    kept.ring.add(point, point.t)
    kept.cores?.add(loadsAt(cpu, point.cpu ?? 0, point.t), point.t)
  }

  private before(machine: MachineView): Kept {
    const { history, cpu, id } = machine
    const kept: Kept = { ring: new HistoryRing(), cores: cpu.perCore && cpu.percent ? new LongCoreRing(cpu.perCore.length) : null }
    const [start, end] = [history.t[0], history.t.at(-1)]
    // Nor did one that has just been found.
    if (start === undefined || end! - start < 25 * MIN) return kept
    const seed = seedOf(id) % 97
    const first = Object.fromEntries(Object.entries(history).map(([figure, values]) => [figure, (values as (number | null)[]).find((value) => value !== null) ?? null])) as Record<keyof HistoryColumns, number | null>
    const spans = KEPT[id] ?? [[6, 0]]
    const roll = dice(seed)
    for (let at = start - Math.floor((6 * HOUR - (end! - start)) / EVERY) * EVERY; at < start; at += EVERY) {
      if (!spans.some(([from, to]) => end! - at <= from * HOUR && end! - at >= to * HOUR)) continue
      const point = Object.fromEntries(
        Object.entries(first).map(([figure, value], i) => {
          if (value === null) return [figure, null]
          const sway = SWAYS[figure as keyof HistoryColumns]
          const spike = SPIKES.has(figure) && roll() < 0.02 ? roll() * (sway ?? value * 9) : 0
          const moved = value + (sway ?? value * 0.8) * (wave(start - at, seed + (figure === 'ram' ? 1 : i)) + (figure === 'bat' ? 0 : (roll() - 0.5) * 0.2)) + spike
          return [figure, Math.max(sway ? 1 : 0, sway ? Math.min(99, moved) : moved)]
        })
      ) as unknown as HistoryPoint
      point.t = at
      point.cpuEst = Boolean(first.ce)
      if (first.cs !== null && first.cs !== undefined) point.cs = (point.cpu! * first.cs) / Math.max(1, first.cpu!)
      if (typeof point.bat === 'number') point.bat = Math.round(point.bat)
      // What makes the level go as it does.
      if (typeof point.bw === 'number') {
        const i = Object.keys(first).indexOf('bat')
        const points = SWAYS.bat! * (wave(start - at - EVERY, seed + i) - wave(start - at, seed + i))
        point.bw = ((points / 100) * (machine.system?.battery?.wear?.capacity?.unit === 'Wh' ? machine.system.battery.wear.capacity.now : 60) * HOUR) / EVERY
      }
      // One that sleeps now has slept all the time.
      const near = (figure: keyof GpuUse, value: number, i: number): number => Math.max(1, Math.min(99, value + SWAYS[figure]! * (wave(start - at, i) + (roll() - 0.5) * 0.2)))
      const others = gpusOf(id)?.gpus.map(({ id, gpu, vram }, i): [number, GpuUse] => [id, { gpu: gpu.at(-1) ? near('gpu', gpu[0]!, seed + 5 * i) : 0, vram: vram && near('vram', vram[0]!, seed + 5 * i + 2) }])
      if (others) point.gpus = new Map(others)
      this.add(kept, point, cpu)
    }
    return kept
  }
}
