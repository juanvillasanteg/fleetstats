// What a Mac is (src/about.ts), from tools macOS ships, read without privileges, here and over SSH:
//
//   system   `sysctl kern.osproductversion`: "27.2"
//   model    `sysctl hw.model` is its identifier ("Mac14,6", "MacBookPro16,1"). The name it is sold by is
//            in the firmware of the ones with an Apple chip, and `osascript` asks the I/O Kit for that one
//            property. `system_profiler` has it too, but beside the serial number and the UUID, and
//            `ioreg` gives all that is beside it. An Intel Mac does not have it, and is called by its
//            identifier, with its spaces
//   memory   `sysctl hw.memsize`, and its type and its maker from `system_profiler SPMemoryDataType`, only of
//            the ones with an Apple chip, whose memory is one and is in it. Of an Intel Mac it would say each
//            module, with its serial number, and there is no way to ask it for the rest alone: so not asked.
//            As JSON, because what it writes for people is in the language of the Mac
//
// Written from what others say these print, and tried with invented answers: no Mac has been at hand.
//
// Cost: three programs, once. `osascript` takes about 90 ms on an M1 Max (src/mac-system.ts).
import { ABOUT_MAX, aboutRunBounded, kitOf, memoryTypeOf, saidOf, type Read } from './about.ts'
import { SYSCTL_PATH, type ExecFile } from './mac-memory.ts'
import { OSASCRIPT_PATH } from './mac-system.ts'
import type { About } from './model.ts'
import { record } from './parse.ts'

const SYSCTL_ABOUT_ARGS = ['-n', 'kern.osproductversion', 'hw.model', 'hw.memsize'] as const
const SYSTEM_PROFILER_PATH = '/usr/sbin/system_profiler'
const PROFILER_MEMORY_ARGS = ['SPMemoryDataType', '-json'] as const
const TIMEOUT_MS = 15_000
const MAX_BYTES = 64 * 1024

/** Whether a processor is Apple's own, by its name, which is another for what runs as if on Intel's. */
export const isAppleChip = (model: string | undefined): boolean => /^(?:Virtual)?Apple\b/.test(model ?? '')

/** JavaScript for Automation that says the name in the firmware, and nothing where there is none. It asks
 *  for that property by its name and looks at no other. */
export const MAC_NAME_SCRIPT = `function run() {
ObjC.import('Foundation'); ObjC.import('IOKit');
ObjC.bindFunction('IORegistryEntryFromPath', ['unsigned int', ['unsigned int', 'char *']]);
ObjC.bindFunction('IORegistryEntryCreateCFProperty', ['id', ['unsigned int', 'id', 'void *', 'unsigned int']]);
ObjC.bindFunction('IOObjectRelease', ['int', ['unsigned int']]);
var at = $.IORegistryEntryFromPath(0, 'IODeviceTree:/product');
if (!at) return '';
var name = $.IORegistryEntryCreateCFProperty(at, $('product-name'), null, 0);
$.IOObjectRelease(at);
return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(name, 4)) || '';
}`
const MAC_NAME_ARGS = ['-l', 'JavaScript', '-e', MAC_NAME_SCRIPT] as const

/** `sysctl`'s answers. A name it does not know has none, and the others move up: they are told by what they
 *  look like. */
export function parseMacIs(text: unknown): { version: string | null; id: string | null; bytes: number | null } {
  const lines = typeof text === 'string' && text.length <= 1_024 ? text.split('\n').map((line) => line.trim()) : []
  const like = (form: RegExp): string | null => lines.find((line) => form.test(line)) ?? null
  return { version: like(/^\d{1,3}(?:\.\d{1,3}){0,2}$/), id: like(/^[A-Za-z]{3,24}\d{1,3},\d{1,3}$/), bytes: Number(like(/^\d{9,15}$/)) || null }
}

/** "MacBook Pro 16,1" of "MacBookPro16,1". One of the newer ones ("Mac14,6") does not say what it is. */
export const modelOfId = (id: string): string =>
  id.replace(/^(MacBook|iMac|Mac)(Pro|Air|mini)?(\d.*)$/, (all, family: string, kind: string | undefined, number: string) => (family === 'Mac' && !kind ? all : [family, kind, number].filter(Boolean).join(' ')))

/** The memory of a Mac with an Apple chip, which is one and cannot be changed: `bytes` of it. One with modules
 *  has them in a list of their own (`_items`), and is not such a Mac. */
export function parseMacMemory(text: unknown, bytes: number | null): About['memory'] | null {
  let all: unknown
  try {
    all = typeof text === 'string' && text.length <= MAX_BYTES ? record(JSON.parse(text)).SPMemoryDataType : null
  } catch {
    return null
  }
  if (bytes === null || !Array.isArray(all) || all.length !== 1) return null
  const { _items, dimm_type: type, dimm_manufacturer: maker } = record(all[0])
  return _items === undefined ? kitOf(null, [{ place: null, bytes, type: memoryTypeOf(type), rated: null, running: null, maker, part: null, fixed: true }]) : null
}

type Options = {
  exec?: ExecFile
  /** Whether its chip is Apple's. */
  apple: boolean
  /** What MAC_NAME_SCRIPT says, from somewhere else. */
  name?: () => Promise<string | null>
}

export async function readMacAbout({ exec = aboutRunBounded, apple, name }: Options): Promise<Read> {
  const run = async (file: string, args: readonly string[]): Promise<string | null> => {
    const { error, stdout } = await exec(file, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BYTES })
    // `sysctl` ends with an error for one name it does not know, and has said the others.
    return error && stdout === '' ? null : stdout
  }
  // One after another: nobody is waiting, and over SSH what is asked meanwhile goes in between.
  const is = await run(SYSCTL_PATH, SYSCTL_ABOUT_ARGS)
  const { version, id, bytes } = parseMacIs(is)
  const sold = apple ? await (name ?? (() => run(OSASCRIPT_PATH, MAC_NAME_ARGS)))() : null
  const memory = apple ? await run(SYSTEM_PROFILER_PATH, PROFILER_MEMORY_ARGS) : null
  const model = saidOf(sold, ABOUT_MAX.model) ?? (id && modelOfId(id))
  const kit = parseMacMemory(memory, bytes)
  return { about: { ...(version && { system: `macOS ${version}` }), ...(model && { model }), ...(kit && { memory: kit }) }, whole: is !== null && (!apple || (sold !== null && memory !== null)) }
}
