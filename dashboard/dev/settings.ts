// A stand-in for the `orca.settings` of a frame: the plugin's settings as Orca keeps them. Whoever has the
// same `kept` sees the changes of the others, as two panels do.
import type { FrameSettings } from '../src/data/unit.ts'

export type Kept = { values: Record<string, unknown>; heard: Set<(change: { key: string }) => void>; /** Nothing can be saved. */ refuses: boolean }

export const keptSettings = (values: Record<string, unknown> = {}, refuses = false): Kept => ({ values, heard: new Set(), refuses })

export function settingsOf(kept: Kept): FrameSettings {
  return {
    get: async (key) => kept.values[key],
    async set(key, value) {
      if (kept.refuses) throw Object.assign(new Error('The settings could not be written'), { code: 'action_failed' })
      kept.values[key] = value
      for (const hear of kept.heard) hear({ key })
    },
    onDidChange(listener) {
      kept.heard.add(listener)
      return { dispose: () => void kept.heard.delete(listener) }
    }
  }
}
