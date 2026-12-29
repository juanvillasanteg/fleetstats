// One of the plugin's settings in Orca, seen here too: the panel keeps no copy of it, and what it shows is
// always what Orca says that there is. Orca tells every open panel, and the worker, when anybody changes it.
import type { JsonValue } from 'orca'

/** The part of the frame's `orca.settings` that is used. */
export type FrameSettings = {
  get(key: string): Promise<unknown>
  set(key: string, value: JsonValue): Promise<void>
  onDidChange(listener: (change: { key: string }) => void): { dispose(): void }
}

export type SettingLine<T> = {
  /** Changes it; false when Orca did not keep it, unless another has been pressed since. */
  choose(value: T): Promise<boolean>
  /** Asks Orca again, when something else says that it has changed, or may have. */
  check(): void
}

type Values = Readonly<Record<string, unknown>>
type Of<T> = {
  keys: readonly string[]
  /** What they say, all together. */
  known(values: Values): T
  /** What to write for them to say `next`, one after another. */
  writes(values: Values, next: T): (readonly [key: string, value: JsonValue])[]
}

/** `atOnce`: see orcaSettings. */
type How = { atOnce?: boolean }

/** Tells what some settings say as one, now and after every change; null when Orca does not say. `atOnce`: what is chosen is
 *  told before Orca has kept it, and nothing else until it has answered to all of it, for what is moved on screen to stay
 *  where it is put, and a switch that is pressed twice to be as it was; and it is written once Orca has answered to what was chosen before. Refused, it is as it was. */
export function orcaSettings<T>(settings: FrameSettings, { keys, known, writes }: Of<T>, tell: (value: T | null) => void, { atOnce = false }: How = {}): SettingLine<T> {
  let reads = 0
  let presses = 0
  /** How many of them Orca has not answered. */
  let waiting = 0
  let values: Values = {}
  let last: Promise<unknown> = Promise.resolve()

  /** Only the last one that was asked for counts, whichever comes first. */
  async function read(otherwise: T | null = null): Promise<void> {
    const own = (reads += 1)
    const said = await Promise.all(keys.map(async (key) => [key, await settings.get(key)] as const)).catch(() => null)
    if (own !== reads || (atOnce && waiting)) return
    if (said) values = Object.fromEntries(said)
    tell(said ? known(values) : otherwise)
  }

  async function write(next: T): Promise<boolean> {
    for (const [key, value] of writes(values, next)) {
      if (!(await settings.set(key, value).then(() => true, () => false))) return false
      values = { ...values, [key]: value }
    }
    return true
  }

  settings.onDidChange(({ key }) => {
    if (keys.includes(key)) void read()
  })
  void read()

  return {
    async choose(value) {
      const own = (presses += 1)
      if (atOnce) tell(value)
      waiting += 1
      const written = atOnce ? last.then(() => write(value)) : write(value)
      last = written
      const kept = await written
      waiting -= 1
      if (kept) await read(value)
      else if (atOnce) await read()
      return kept || own !== presses
    },
    check: () => void read()
  }
}

/** The same of the setting `key`, as `known` understands it. */
export const orcaSetting = <T extends JsonValue>(settings: FrameSettings, key: string, known: (value: unknown) => T, tell: (value: T | null) => void, how?: How): SettingLine<T> =>
  orcaSettings(settings, { keys: [key], known: (values) => known(values[key]), writes: (_, next) => [[key, next]] }, tell, how)
