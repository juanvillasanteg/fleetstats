// One of the plugin's settings in Orca, seen here too: the panel keeps no copy of it, and what it shows is
// always what Orca says that there is. Orca tells every open panel, and the worker, when anybody changes it.

/** The part of the frame's `orca.settings` that is used. */
export type FrameSettings = {
  get(key: string): Promise<unknown>
  set(key: string, value: string | boolean): Promise<void>
  onDidChange(listener: (change: { key: string }) => void): { dispose(): void }
}

export type SettingLine<T> = {
  /** Changes it; false when Orca did not keep it, unless another has been pressed since. */
  choose(value: T): Promise<boolean>
  /** Asks Orca again, when something else says that it has changed, or may have. */
  check(): void
}

/** Tells what the setting `key` is, now and after every change, as `known` understands it; null when Orca does
 *  not say. */
export function orcaSetting<T extends string | boolean>(settings: FrameSettings, key: string, known: (value: unknown) => T, tell: (value: T | null) => void): SettingLine<T> {
  let reads = 0
  let presses = 0

  /** Only the last one that was asked for counts, whichever comes first. */
  async function read(otherwise: T | null = null): Promise<void> {
    const own = (reads += 1)
    const value = await settings.get(key).then(known, () => otherwise)
    if (own === reads) tell(value)
  }

  settings.onDidChange((change) => {
    if (change.key === key) void read()
  })
  void read()

  return {
    async choose(value) {
      const own = (presses += 1)
      const kept = await settings.set(key, value).then(() => true, () => false)
      if (kept) await read(value)
      return kept || own !== presses
    },
    check: () => void read()
  }
}
