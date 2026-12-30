// What a Mac is (src/about.ts), from tools macOS ships, read without privileges, here and over SSH:
//
//   system   `sysctl kern.osproductversion`: "27.2"
//   model    `sysctl hw.model` is its identifier ("Mac14,6", "MacBookPro16,1"). The name it is sold by is
//            in the firmware of the ones with an Apple chip, and `osascript` asks the I/O Kit for that one
//            property. `system_profiler` has it too, but beside the serial number and the UUID, and
//            `ioreg` gives all that is beside it. An Intel Mac does not have it, and is called by its
//            identifier, with its spaces
//   memory   `sysctl hw.memsize`, and what it is. Of one with an Apple chip, whose memory is one and is in it,
//            its type and its maker from `system_profiler SPMemoryDataType`, as JSON, because what it writes
//            for people is in the language of the Mac. Of an Intel Mac that would say each module with its
//            serial number, and there is no way to ask it for the rest alone. There, `osascript` asks the
//            I/O registry for some properties of `IODeviceTree:/memory`, each by its name (MAC_MODULES_SCRIPT)
//
// What an Intel Mac says of its memory has been read on one, where it is soldered. How it says that a slot is
// empty is what Apple's own source does (AppleSMBIOS.cpp, processSMBIOSStructureType17). The rest is written from what
// others say these print, and tried with invented answers: no Mac with an Apple chip has been at hand.
//
// Cost: three programs, once, or two with Intel. `osascript` takes about 90 ms, on an M1 Max and on a Mac with
// Intel.
import { ABOUT_MAX, aboutRunBounded, isBuiltIn, kitOf, memoryTypeOf, saidOf, type Read } from './about.ts'
import { SYSCTL_PATH, type ExecFile } from './mac-memory.ts'
import { answerIn, OSASCRIPT_PATH } from './mac-system.ts'
import type { About } from './model.ts'
import { record } from './parse.ts'

const SYSCTL_ABOUT_ARGS = ['-n', 'kern.osproductversion', 'hw.model', 'hw.memsize'] as const
const SYSTEM_PROFILER_PATH = '/usr/sbin/system_profiler'
const PROFILER_MEMORY_ARGS = ['SPMemoryDataType', '-json'] as const
const TIMEOUT_MS = 15_000
const MAX_BYTES = 64 * 1024

/** Whether a processor is Apple's own, by its name, which is another for what runs as if on Intel's. */
export const isAppleChip = (model: string | undefined): boolean => /^(?:Virtual)?Apple\b/.test(model ?? '')

const DEVICE_TREE = `ObjC.import('Foundation'); ObjC.import('IOKit');
ObjC.bindFunction('IORegistryEntryFromPath', ['unsigned int', ['unsigned int', 'char *']]);
ObjC.bindFunction('IORegistryEntryCreateCFProperty', ['id', ['unsigned int', 'id', 'void *', 'unsigned int']]);
ObjC.bindFunction('IOObjectRelease', ['int', ['unsigned int']]);`

/** JavaScript for Automation: a function `name` that says the name in the firmware, and nothing where there is none.
 *  It asks for that property by its name and looks at no other. */
export const macNameFunction = (name: string): string => `function ${name}() {
${DEVICE_TREE}
var at = $.IORegistryEntryFromPath(0, 'IODeviceTree:/product');
if (!at) return '';
var name = $.IORegistryEntryCreateCFProperty(at, $('product-name'), null, 0);
$.IOObjectRelease(at);
return ObjC.unwrap($.NSString.alloc.initWithDataEncoding(name, 4)) || '';
}`

/** What is asked of the memory of an Intel Mac, and nothing else there: the serial number of each module is
 *  beside these. Nor for `slot-names`, which says nothing more: soldered memory has names of slots too, and it
 *  begins with one that is of none. */
export const MAC_MODULE_KEYS = ['reg', 'dimm-types', 'dimm-speeds', 'dimm-manufacturer', 'dimm-part-number'] as const

/** The same for those that are there, `{ <key>: <its bytes in base64> }`: they are lists, with a zero after each
 *  text, and may have nothing between two. */
export const macModulesFunction = (name: string): string => `function ${name}() {
${DEVICE_TREE}
var at = $.IORegistryEntryFromPath(0, 'IODeviceTree:/memory');
if (!at) return '{}';
var keys = ${JSON.stringify(MAC_MODULE_KEYS).replaceAll('"', "'")}, out = {};
for (var i = 0; i < keys.length; i++) {
  try { out[keys[i]] = ObjC.unwrap($.IORegistryEntryCreateCFProperty(at, $(keys[i]), null, 0).base64EncodedStringWithOptions(0)); } catch (e) {}
}
$.IOObjectRelease(at);
return JSON.stringify(out);
}`
/** The scripts by themselves, for `osascript`. */
export const MAC_NAME_SCRIPT = macNameFunction('run')
export const MAC_MODULES_SCRIPT = macModulesFunction('run')
const SCRIPTS = { name: MAC_NAME_SCRIPT, modules: MAC_MODULES_SCRIPT } as const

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
  const all = answerIn(text)?.SPMemoryDataType
  if (bytes === null || !Array.isArray(all) || all.length !== 1) return null
  const { _items, dimm_type: type, dimm_manufacturer: maker } = record(all[0])
  return _items === undefined ? kitOf(null, [{ place: null, bytes, type: memoryTypeOf(type), rated: null, running: null, maker, part: null, fixed: true }]) : null
}

/** What the firmware says of a module of 32 GB or more, whose size does not fit in the 15 bits there were for it,
 *  in MB. */
const TOO_BIG = 0x7fff * 2 ** 20

/** A part's number, which older Macs give in hexadecimal: "0x4142…" is "AB…". */
function partOf(text: string | undefined): string | undefined {
  const hex = /^0x((?:[\da-f]{2})+)$/i.exec(text ?? '')?.[1]
  if (hex === undefined) return text
  const said = Buffer.from(hex, 'hex').toString('latin1')
  return /^[ -~]+$/.test(said) ? said : undefined
}

/**
 * The modules of an Intel Mac, from what MAC_MODULES_SCRIPT gives. It has as many of each thing as there are
 * places, the empty ones too, whose size is 0: so there are slots when one of them is, and they are all of these.
 * With none empty nobody knows: memory that is soldered says the same as slots that are full, their names too.
 * A list that is not of one for each place is left out, because whose each is cannot be known.
 */
export function parseMacModules(text: unknown, bytes: number | null): About['memory'] | null {
  const said = answerIn(text) ?? {}
  const bytesOf = (key: (typeof MAC_MODULE_KEYS)[number]): Buffer => Buffer.from(typeof said[key] === 'string' ? said[key] : '', 'base64')
  const reg = bytesOf('reg')
  if (reg.length === 0 || reg.length % 8 !== 0) return null
  // The high half comes first.
  const told = Array.from({ length: reg.length / 8 }, (_, i) => reg.readUInt32LE(i * 8) * 2 ** 32 + reg.readUInt32LE(i * 8 + 4))
  const sizes = told.map((size) => (size === TOO_BIG ? 32 * 2 ** 30 : size))
  // They are of 32 GB, and not of more, if that is what makes all the memory there is.
  if (told.includes(TOO_BIG) && sizes.reduce((sum, size) => sum + size, 0) !== bytes) return null
  const listOf = (key: (typeof MAC_MODULE_KEYS)[number]): string[] => {
    const list = bytesOf(key).toString('latin1').replace(/\0$/, '').split('\0')
    return list.length === sizes.length ? list : []
  }
  const [types, speeds, makers, parts] = [listOf('dimm-types'), listOf('dimm-speeds'), listOf('dimm-manufacturer'), listOf('dimm-part-number')]
  const modules = sizes.map((size, place) => {
    const type = types[place] ?? null
    // What it runs at: on the one Mac where this has been seen, its modules can do more.
    const running = Number(/^(\d{3,5}) MHz$/.exec(speeds[place] ?? '')?.[1]) || null
    return { place, bytes: size, type, rated: null, running, maker: makers[place], part: partOf(parts[place]), fixed: isBuiltIn(type, null) }
  })
  return kitOf(sizes.includes(0) ? sizes.length : null, modules)
}

type Options = {
  exec?: ExecFile
  /** Whether its chip is Apple's. */
  apple: boolean
  /** What one of these scripts says, run somewhere else. */
  script?: (which: keyof typeof SCRIPTS) => Promise<string | null>
}

export async function readMacAbout({ exec = aboutRunBounded, apple, script }: Options): Promise<Read> {
  const run = async (file: string, args: readonly string[]): Promise<string | null> => {
    const { error, stdout } = await exec(file, args, { timeout: TIMEOUT_MS, maxBuffer: MAX_BYTES })
    // `sysctl` ends with an error for one name it does not know, and has said the others.
    return error && stdout === '' ? null : stdout
  }
  const say = script ?? ((which) => run(OSASCRIPT_PATH, ['-l', 'JavaScript', '-e', SCRIPTS[which]]))
  // One after another: nobody is waiting, and over SSH what is asked meanwhile goes in between.
  const is = await run(SYSCTL_PATH, SYSCTL_ABOUT_ARGS)
  const { version, id, bytes } = parseMacIs(is)
  const sold = apple ? await say('name') : null
  const memory = apple ? await run(SYSTEM_PROFILER_PATH, PROFILER_MEMORY_ARGS) : await say('modules')
  const model = saidOf(sold, ABOUT_MAX.model) ?? (id && modelOfId(id))
  const kit = apple ? parseMacMemory(memory, bytes) : parseMacModules(memory, bytes)
  return { about: { ...(version && { system: `macOS ${version}` }), ...(model && { model }), ...(kit && { memory: kit }) }, whole: is !== null && memory !== null && (!apple || sold !== null) }
}
