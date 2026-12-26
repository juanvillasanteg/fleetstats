// The unit of the temperatures. It is one of the plugin's settings in Orca, seen here too: the panel keeps no
// copy of it, and what it shows is always what Orca says that there is. Orca tells every open panel, and
// the worker, when anybody changes it.
const KEY = 'fahrenheit'

/** The part of the frame's `orca.settings` that is used. */
export type FrameSettings = {
  get(key: string): Promise<unknown>
  set(key: string, value: boolean): Promise<void>
  onDidChange(listener: (change: { key: string }) => void): { dispose(): void }
}

export type Unit = {
  /** Null while Orca has not said it: then it is as the worker says with each reading. */
  fahrenheit: boolean | null
  /** Orca did not keep the last one that was pressed. */
  refused: boolean
}

/** Tells the unit there is, now and after every change; returns what changes it. */
export function unitSetting(settings: FrameSettings, tell: (unit: Unit) => void): (fahrenheit: boolean) => Promise<void> {
  let known: boolean | null = null
  let reads = 0
  let presses = 0

  /** Only the last one that was asked for counts, whichever comes first. */
  async function read(otherwise: boolean | null = null): Promise<void> {
    const own = (reads += 1)
    const value = await settings.get(KEY).then((value) => value === true, () => otherwise)
    if (own !== reads) return
    known = value
    tell({ fahrenheit: known, refused: false })
  }

  settings.onDidChange(({ key }) => {
    if (key === KEY) void read()
  })
  void read()

  return async (fahrenheit) => {
    const own = (presses += 1)
    const kept = await settings.set(KEY, fahrenheit).then(() => true, () => false)
    if (kept) await read(fahrenheit)
    // It may have been kept, and only its answer lost.
    else if (own === presses) tell({ fahrenheit: known, refused: known !== fahrenheit })
  }
}
