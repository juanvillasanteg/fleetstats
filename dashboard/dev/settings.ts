// A stand-in for the `orca.settings` of a frame: the plugin's settings as Orca keeps them. Panels that share one
// see the changes of each other.
import type { FrameSettings } from '../src/data/setting.ts'

export type FakeSettings = FrameSettings & { values: Record<string, unknown>; /** Nothing can be saved. */ refuses: boolean }

export function fakeSettings(values: Record<string, unknown> = {}, refuses = false): FakeSettings {
  const heard = new Set<(change: { key: string }) => void>()
  const settings: FakeSettings = {
    values,
    refuses,
    get: async (key) => values[key],
    async set(key, value) {
      if (settings.refuses) throw Object.assign(new Error('The settings could not be written'), { code: 'action_failed' })
      values[key] = value
      for (const hear of heard) hear({ key })
    },
    onDidChange(listener) {
      heard.add(listener)
      return { dispose: () => void heard.delete(listener) }
    }
  }
  return settings
}
