// What each of the other GPUs of a host has done (GpuUse), while its GPU is on screen. As with its cores (cores.ts), the
// worker keeps it, and is asked for the last half hour then; from there on it is added to with the readings of
// every post. The first GPU is not here: what it does is in the history that every host comes with.
import { HISTORY_WINDOW_MS, only, toColumns, useOf } from '../../../src/history.ts'
import type { GpusUse, HistoryColumns, MachineView, Minutes } from '../../../src/model.ts'
import { emptyColumns, mergeColumns } from './binding.ts'
import type { Past } from './past.ts'

/** What there is of one of them, as a host has it of its first. */
export type GpuPast = { history: HistoryColumns; past?: Past<Minutes> }

export type GpuHistory = {
  /** What has been read of the host with this id, the one on screen; null while there is none. */
  record(machines: readonly MachineView[], id: string | null): void
  /** What the worker answered about it, which takes the place of what there was: it may have counted them anew. */
  recall(id: string, use: GpusUse | null): void
  /** Of each GPU of a host, by its number. `past`: the minutes there were before, while a longer time is looked at. */
  of(id: string, past?: Past<ReadonlyMap<number, Minutes>>): ReadonlyMap<number, GpuPast>
}

export function gpuHistory(): GpuHistory {
  let host: { id: string; last: number; gpus: Map<number, HistoryColumns> } | null = null
  const joined = (before: HistoryColumns | undefined, after: HistoryColumns): HistoryColumns => mergeColumns(before ?? null, after, HISTORY_WINDOW_MS)
  return {
    record(machines, id) {
      const machine = machines.find((one) => one.id === id)
      if (host?.id !== machine?.id) host = null
      const at = machine?.history.t.at(-1)
      if (!machine?.online || at === undefined || at <= (host?.last ?? 0)) return
      // A reading that does not have them is one too, once there are some.
      const others = machine.system?.gpus ?? (host && [])
      if (!others) return
      const { gpus } = (host ??= { id: machine.id, last: at, gpus: new Map() })
      host.last = at
      const read = new Map(others.map((gpu) => [gpu.id, useOf(gpu)]))
      for (const gpu of new Set([...gpus.keys(), ...read.keys()])) gpus.set(gpu, joined(gpus.get(gpu), toColumns([{ t: at, cpu: null, mem: null, ...read.get(gpu) }])))
    },
    recall(id, use) {
      const told = use?.t.at(-1) ?? 0
      const gpus = new Map<number, HistoryColumns>((use?.gpus ?? []).map(({ id: gpu, ...columns }) => [gpu, { ...emptyColumns(), t: use!.t, ...columns }]))
      const now = host?.id === id ? host : null
      for (const [gpu, columns] of now?.gpus ?? []) {
        const later = only(columns, (i) => columns.t[i]! > told)
        if (later.t.length) gpus.set(gpu, joined(gpus.get(gpu), later))
      }
      host = { id, last: Math.max(told, now?.last ?? 0), gpus }
    },
    of(id, past) {
      const gpus = host?.id === id ? host.gpus : new Map<number, HistoryColumns>()
      const ids = new Set([...gpus.keys(), ...(past?.kept?.keys() ?? [])])
      return new Map([...ids].map((gpu) => [gpu, { history: gpus.get(gpu) ?? emptyColumns(), ...(past && { past: { kept: past.kept?.get(gpu) ?? null, awaited: past.awaited } }) }]))
    }
  }
}
