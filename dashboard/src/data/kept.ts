// The settings that Orca keeps with the plugin (src/settings.ts), seen here: the panel has no copy of them, and what it
// shows is always what Orca says that there is, or what has just been chosen. Orca tells every open panel, and the worker,
// when anybody changes one.
import type { JsonValue } from 'orca'
import type { Values } from '../../../src/settings.ts'

/** The part of the frame's `orca.settings` that is used. */
export type FrameSettings = {
  get(): Promise<Record<string, unknown>>
  set(key: string, value: JsonValue): Promise<void>
  onDidChange(listener: (change: { key: string }) => void): { dispose(): void }
}

/** What there is, as Orca keeps it. Until it has said it, not `all` of it is known: only what has been chosen here. */
export type Kept = { values: Values; all: boolean }
/** What to write, one after another. */
export type Writes = readonly (readonly [key: string, value: JsonValue])[]

export type KeptLine = {
  /** Writes what has to be written over what there is for it to be as somebody wants it. What is chosen is told before
   *  Orca has kept it, for what is moved on screen to stay where it is put, and a switch that is pressed twice to be as it
   *  was; and it is written once Orca has answered to what was chosen before of the same. False when it was not kept, and
   *  then it is as it was, unless something else has been chosen in its place since. */
  change(writes: (kept: Kept) => Writes): Promise<boolean>
  /** Asks Orca again, when something else says that they have changed, or may have. */
  check(): void
}

/** Tells what there is, now and after every change. */
export function keptLine(settings: FrameSettings, tell: (kept: Kept) => void): KeptLine {
  let kept: Kept = { values: {}, all: false }
  /** What has been chosen and Orca has not answered to, in order. */
  let chosen: { own: Values; done: Promise<boolean> }[] = []
  let reads = 0

  const withChosen = (): Kept => ({ ...kept, values: Object.assign({}, kept.values, ...chosen.map(({ own }) => own)) })

  /** Only the last one that was asked for counts, whichever comes first. */
  async function read(): Promise<void> {
    const own = (reads += 1)
    const values = await settings.get().catch(() => null)
    if (own !== reads || !values) return
    kept = { values, all: true }
    tell(withChosen())
  }

  async function write(writes: Writes): Promise<boolean> {
    for (const [key, value] of writes) {
      if (!(await settings.set(key, value).then(() => true, () => false))) return false
      kept = { ...kept, values: { ...kept.values, [key]: value } }
      // What was asked for before may not have it.
      reads += 1
    }
    return true
  }

  settings.onDidChange(({ key }) => {
    // What is written from here is read once, when all of it is.
    if (!chosen.some(({ own }) => Object.hasOwn(own, key))) void read()
  })
  void read()

  return {
    async change(writes) {
      const own: Values = Object.fromEntries(writes(withChosen()))
      const ofTheSame = (): typeof chosen => chosen.filter((one) => Object.keys(one.own).some((key) => Object.hasOwn(own, key)))
      // Worked out again over what has been kept meanwhile: what was chosen before may not have been.
      const done = Promise.all(ofTheSame().map(({ done }) => done)).then(() => write(writes(kept)))
      chosen.push({ own, done })
      tell(withChosen())
      const isKept = await done
      const isReplaced = (ofTheSame().at(-1)?.own ?? own) !== own
      // One whose answer was lost can have been kept all the same.
      if (!isKept) await read()
      chosen = chosen.filter((one) => one.own !== own)
      tell(withChosen())
      if (isKept) void read()
      return isKept || isReplaced
    },
    check: () => void read()
  }
}
