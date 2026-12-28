// Whether the GPUs that a paired host tells of are those that it told of before. The worker of a host numbers them as
// it finds them (src/gpus.ts), and begins again when it starts: what is kept of each by its number is then of nobody
// knows which. What identifies a GPU is not in the log, so of the first one there is only what it is called and
// whether there is any other.
import { GPU_FIGURES, type OfGpus } from './history.ts'
import type { BeaconRecord } from './model.ts'

/** What a GPU is called may be known only some readings after it is; but in these, or never. */
const NAME_WAIT_MS = 2 * 60_000

type FirstGpu = { id: number; name: string | undefined; isOnly: boolean; hasNamesake: boolean }

function firstGpu(system: BeaconRecord['system']): FirstGpu | null {
  const { gpu, gpus = [] } = system ?? {}
  return gpu ? { id: gpu.id ?? 0, name: gpu.name, isOnly: gpus.length === 0, hasNamesake: gpus.some(({ name }) => name === gpu.name) } : null
}

/** Whether the first GPU is the one that `was` the first before the worker started again; null while that cannot be
 *  told. The only one there was is the only one there is: its name may come later, and a new driver may change it.
 *  Of several, only their names can tell, and with none it `isLate`. */
function isSameGpu(was: FirstGpu, is: FirstGpu, isLate: boolean): boolean | null {
  const isNamed = was.name !== undefined && is.name !== undefined
  if (isNamed && was.name === is.name && !was.hasNamesake && !is.hasNamesake) return true
  if (was.isOnly && is.isOnly) return isLate || null
  return isNamed || isLate ? false : null
}

export class GpuRuns {
  private run: string | null = null
  private last: FirstGpu | null = null
  /** The worker has started again: which one was the first then, and since when which number is, until it is known
   *  whether they are the same. */
  private before: { gpu: FirstGpu; now: { id: number; since: number } | null } | null = null

  /** What a host says, each time in its turn. Returns what there was before it that is not of the same GPUs as what it
   *  says, or not known to be. */
  see({ run, t, system }: Pick<BeaconRecord, 'run' | 't' | 'system'>): readonly OfGpus[] {
    const lost: OfGpus[] = []
    if (run !== this.run) {
      if (this.run !== null) lost.push('gpus')
      this.run = run
      const gpu = this.before?.gpu ?? this.last
      this.before = gpu && { gpu, now: null }
    }
    const gpu = firstGpu(system)
    if (!gpu) return lost
    this.last = gpu
    if (!this.before) return lost
    const { gpu: was, now } = this.before
    const { id, since } = (this.before.now = now ?? { id: gpu.id, since: t })
    // Another is the first now, read later than the one that seemed to be: what there was has been given to that.
    const isSame = gpu.id === id && isSameGpu(was, gpu, t - since >= NAME_WAIT_MS)
    if (isSame === null) return lost
    this.before = null
    if (!isSame) lost.push(...GPU_FIGURES)
    // An earlier version says the watts of one, and not that there are more: they are not a part of those of all.
    if (was.isOnly && !gpu.isOnly) lost.push('gw')
    return lost
  }
}
