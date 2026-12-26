// What the processor is called, where Node does not know it.
//
// On Linux an ARM processor gives two numbers instead of a name. Node has a list of them which lacks
// many, a Snapdragon X and the servers of several clouds among them, and says `unknown` for those.
// `lscpu` has a longer one, which grows with the system. Where that does not know it either there is no
// name: what they write in its place is never shown as one.
//
// Cost: `lscpu` once per start of the worker, a few ms, and only where Node does not know the name.
import { createRunBounded } from './mac-memory.ts'

export const LSCPU_PATH = '/usr/bin/lscpu'
const run = createRunBounded()

/** A processor's name, or '' for what is written where there is none: `unknown` by Node, and `-` or
 *  `(null)` by `lscpu`. */
export function cpuNameOf(text: unknown): string {
  const name = typeof text === 'string' ? text.trim() : ''
  return /^(?:unknown|-|\(null\))$/i.test(name) ? '' : name
}

/** The name in what `lscpu` prints, which some versions indent; '' for none. Of several kinds of core,
 *  the first. */
export function lscpuName(text: string): string {
  return cpuNameOf(/^[ \t]*Model name:(.*)$/m.exec(text)?.[1])
}

/** The name Node `knows`, or on Linux the one `lscpu` does; '' for none. Never throws. */
export async function readCpuName(platform: string, knows: string | undefined): Promise<string> {
  const name = cpuNameOf(knows)
  if (name || platform !== 'linux') return name
  // With nothing of the environment, so in English whatever the language of the computer.
  // Nothing waits for it, and it is not asked again: a busy computer may take long.
  const { error, stdout } = await run(LSCPU_PATH, [], { timeout: 30_000, maxBuffer: 64 * 1024 })
  return error ? '' : lscpuName(stdout)
}
