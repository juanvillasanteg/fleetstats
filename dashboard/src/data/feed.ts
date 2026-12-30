// The panel's line to the worker: binding.ts keeps the readings, this says when they
// are worth drawing. Nothing arrives while the panel is hidden or paused, and nothing runs then.
import type { Adapter, DayTotals, GpusUse, PackedCores, Showing, WslSetup } from '../../../src/model.ts'
import type { ProcessAnswer } from '../model/processes.ts'
import { createFleetBinding, type FleetBinding, type FleetOrca, type FleetView } from './binding.ts'
import type { FrameShell } from './links.ts'
import type { FrameSettings } from './kept.ts'

/** With no reading for this long the hosts are drawn again anyway: "last seen 5 min ago" goes on. */
const IDLE_MS = 15_000
/** How often what was moved each day is asked for while it is on screen. */
const TRAFFIC_MS = 10_000
/** How often the addresses of a host are asked for while they are on screen. */
const ADDRESSES_MS = 10_000

/** The part of the frame's `window.orca` the panel uses. */
export type FrameOrca = FleetOrca & { readonly locale?: string; readonly settings: FrameSettings; readonly shell?: FrameShell }

/** What is asked for once and goes straight to the worker: the reads a host is due, what it is called, what it did
 *  before, and which Orca this is. */
export type Feed = Pick<FleetBinding, 'retry' | 'rename' | 'amend' | 'minutes' | 'coreMinutes' | 'gpuMinutes' | 'orcaVersion'> & {
  /** Tells the worker that something else is on screen, or that it is wanted at another pace. */
  watch(showing: Showing): void
  pause(paused: boolean): void
  /** Asks for a host's processes now and again while they are on screen; returns what stops it.
   *  Listing them costs the host more than all the rest of a reading. */
  watchProcesses(id: string, intervalMs: number, onAnswer: (answer: ProcessAnswer) => void): () => void
  /** Asks for what each core of a host has done while it is on screen: now, and when the panel is
   *  shown again after being hidden, as nothing arrived meanwhile. Returns what stops it. */
  watchCores(id: string, onAnswer: (cores: PackedCores | null) => void): () => void
  /** The same with each of its GPUs but the first. */
  watchGpus(id: string, onAnswer: (gpus: GpusUse | null) => void): () => void
  /** Asks for how much a host has received and sent each day, now and again while that is on screen. Returns
   *  what stops it. */
  watchTraffic(id: string, onAnswer: (traffic: DayTotals | null) => void): () => void
  /** Asks for the local addresses of a host now and again while they are on screen, because another cable
   *  or Wi-Fi changes them. Returns what stops it. */
  watchAdapters(id: string, onAnswer: (adapters: Adapter[]) => void): () => void
  /** Does `ask`, which says the WSLs of this Windows, now and again while they are chosen, also with the readings paused:
   *  this is none, and there would be nothing to choose. Returns what stops it. */
  watchWsls(ask: () => Promise<WslSetup | null>, intervalMs: number, onAnswer: (told: WslSetup | null) => void): () => void
}

/** `onView` gets every change with the worker's time, which its readings are dated by, and whether it is the
 *  first one after being hidden or paused. */
export function openFeed(orca: FrameOrca, showing: Showing, onView: (view: FleetView, now: number, back: boolean) => void): Feed {
  let wanted = showing
  let paused = false
  let idle: ReturnType<typeof setTimeout> | undefined
  const awake = new Set<() => void>()
  const isShown = (): boolean => document.visibilityState !== 'hidden'
  const isVisible = (): boolean => !paused && isShown()

  const binding = createFleetBinding(orca, {
    locale: () => orca.locale,
    view: () => wanted,
    isVisible,
    onVisibilityChange(handler) {
      awake.add(handler)
      return () => awake.delete(handler)
    }
  })

  function show(back = false): void {
    clearTimeout(idle)
    if (!isVisible()) return
    const view = binding.current()
    onView(view, Date.now() + (view.ready ? view.clockOffsetMs : 0), back)
    idle = setTimeout(show, IDLE_MS)
  }
  function onVisibility(): void {
    for (const handler of awake) handler()
    show(true)
  }

  /** Asks now, and each time the panel is shown again. */
  const whileShown = <T>(ask: (id: string) => Promise<T>) => (id: string, onAnswer: (answer: T) => void): (() => void) => {
    const again = (): void => {
      if (isVisible()) void ask(id).then((answer) => awake.has(again) && onAnswer(answer))
    }
    awake.add(again)
    again()
    return () => awake.delete(again)
  }

  document.addEventListener('visibilitychange', onVisibility)
  binding.subscribe(() => show())
  return {
    watch(next) {
      if (next.id === wanted.id && next.intervalMs === wanted.intervalMs && next.power === wanted.power) return
      wanted = next
      binding.heartbeat()
    },
    pause(next) {
      paused = next
      onVisibility()
    },
    watchProcesses: binding.watchProcesses,
    watchCores: whileShown(binding.cores),
    watchGpus: whileShown(binding.gpus),
    watchTraffic: (id, onAnswer) => binding.watchTraffic(id, TRAFFIC_MS, onAnswer),
    watchAdapters: (id, onAnswer) => binding.watchAdapters(id, ADDRESSES_MS, onAnswer),
    watchWsls: (ask, intervalMs, onAnswer) => binding.watch(ask, intervalMs, onAnswer, isShown),
    retry: binding.retry,
    rename: binding.rename,
    amend: binding.amend,
    orcaVersion: binding.orcaVersion,
    minutes: binding.minutes,
    coreMinutes: binding.coreMinutes,
    gpuMinutes: binding.gpuMinutes
  }
}
