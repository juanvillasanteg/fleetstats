// What a Linux computer is (src/about.ts), read without privileges, here and over SSH:
//
//   system   PRETTY_NAME in /etc/os-release
//   model    what the firmware says, in the files of /sys/class/dmi/id that anybody can read: the computer's
//            maker, name and version, the board's maker and name, and the kind of case. The serial numbers
//            and the UUID are in files of their own there, for root alone, and are not asked for. An ARM
//            board has none of this, and says its name in /proc/device-tree/model
//   memory   what systemd's udev found in the firmware as the computer started, which is for root to read,
//            and left in its own database (from version 248 on). That file has the serial number of each
//            module beside the rest, so it is never read here: `grep` takes out of it the lines that are
//            wanted, and no other gets to this process, or leaves the host over SSH
//
// Without systemd, or on ARM, there is no memory to tell of.
//
// WSL has only the system: which computer it is on, and what memory that has, is asked of its Windows, of the
// PowerShell that says the processor's temperature (src/linux-system.ts), where it can be run.
//
// Cost: some small files and one `grep`, once. In WSL, 3 ms, and 60 of that PowerShell, which nobody waits for.
import { ABOUT_MAX, aboutRunBounded, isBuiltIn, kitOf, modelOf, saidOf, type Firmware, type Module, type Read } from './about.ts'
import { isWslRelease, PROC_OSRELEASE_PATH, readTextBounded, type AskWindows, type ReadFile } from './linux-system.ts'
import type { ExecFile } from './mac-memory.ts'
import type { About } from './model.ts'
import { parseWindowsAbout } from './win-about.ts'

/** The second is where the first points to, on the systems that have no first. */
export const OS_RELEASE_PATHS = ['/etc/os-release', '/usr/lib/os-release'] as const
export const SYS_DMI_PATH = '/sys/class/dmi/id'
/** What is read of the firmware, and the file each thing is in. */
export const DMI_FILES = { maker: 'sys_vendor', product: 'product_name', version: 'product_version', boardMaker: 'board_vendor', board: 'board_name', enclosure: 'chassis_type' } as const satisfies Record<keyof Firmware, string>
export const DEVICE_TREE_MODEL_PATH = '/proc/device-tree/model'
export const UDEV_DMI_PATH = '/run/udev/data/+dmi:id'
export const GREP_PATHS = ['/usr/bin/grep', '/bin/grep'] as const
/** The lines of UDEV_DMI_PATH that are wanted, and no others: not SERIAL_NUMBER, nor ASSET_TAG. */
export const UDEV_MEMORY_ARGS = ['-hE', '^E:MEMORY_(ARRAY_NUM_DEVICES|DEVICE_[0-9]+_(SIZE|TYPE|FORM_FACTOR|LOCATOR|SPEED_MTS|CONFIGURED_SPEED_MTS|MANUFACTURER|PART_NUMBER))=', UDEV_DMI_PATH] as const
const TIMEOUT_MS = 5_000
const MAX_BYTES = 256 * 1024

/** What a system calls itself. */
export function parseOsRelease(text: unknown): string | null {
  const found = typeof text === 'string' ? /^PRETTY_NAME=(.{1,256})$/m.exec(text.slice(0, MAX_BYTES)) : null
  return found && saidOf(found[1]!.replace(/^(["'])(.*)\1$/, '$2').replace(/\\(["'$`\\])/g, '$1'), ABOUT_MAX.system)
}

/** The memory, from the lines UDEV_MEMORY_ARGS takes. How many places there are comes after everything
 *  else, and older versions of systemd cut a long list short: without it there is no telling what is missing. */
export function parseUdevMemory(text: unknown): About['memory'] | null {
  const modules = new Map<number, Record<string, string>>()
  let places: number | null = null
  for (const line of typeof text === 'string' && text.length <= MAX_BYTES ? text.split('\n') : []) {
    const found = /^E:MEMORY_(?:ARRAY_(NUM_DEVICES)|DEVICE_(\d{1,4})_([A-Z_]{1,40}))=(.{1,512})$/.exec(line)
    if (!found) continue
    const [, count, place, key, value] = found
    if (count) places = /^\d{1,4}$/.test(value!) ? Number(value) : null
    else modules.set(Number(place), { ...modules.get(Number(place)), [key!]: value! })
  }
  if (places === null) return null
  const count = (value: string | undefined): number | null => (value !== undefined && /^\d{1,15}$/.test(value) ? Number(value) : null)
  return kitOf(places, [...modules].map(([place, { SIZE, TYPE = null, FORM_FACTOR = '', LOCATOR, SPEED_MTS, CONFIGURED_SPEED_MTS, MANUFACTURER, PART_NUMBER }]): Module => ({
    place, bytes: count(SIZE) ?? 0, type: TYPE, rated: count(SPEED_MTS), running: count(CONFIGURED_SPEED_MTS), maker: MANUFACTURER, part: PART_NUMBER,
    fixed: /^(?:Row Of Chips|Chip|Die)$/i.test(FORM_FACTOR) || isBuiltIn(TYPE, LOCATOR)
  })))
}

/** The lines of UDEV_DMI_PATH that are wanted, from the first `grep` there is; null without them. */
async function grepMemory(exec: ExecFile): Promise<string | null> {
  for (const file of GREP_PATHS) {
    const { error, stdout } = await exec(file, UDEV_MEMORY_ARGS, { timeout: TIMEOUT_MS, maxBuffer: MAX_BYTES })
    if (error?.code !== 'ENOENT') return error ? null : stdout
  }
  return null
}

/** What the Windows of a WSL says of the computer it is on: the same as by itself, in pieces, each
 *  `about <how many> <base64>`. Null when it does not answer. */
export async function windowsOfWsl(ask: AskWindows): Promise<Read | null> {
  let text = ''
  for (let i = 0, count = 1; i < count; i += 1) {
    const found = /^about (\d{1,2}) ([\w+/=]{1,512})\r?$/.exec((await ask(`about ${i}`)) ?? '')
    if (!found || (i > 0 && Number(found[1]) !== count)) return null
    count = Number(found[1])
    text += found[2]
  }
  return parseWindowsAbout(Buffer.from(text, 'base64').toString('utf8'))
}

type Options = {
  readFile?: ReadFile
  exec?: ExecFile
  /** The lines UDEV_MEMORY_ARGS takes, from somewhere else. */
  memory?: () => Promise<string | null>
  /** Asks the Windows of a WSL. */
  askWindows?: AskWindows
  tell?: (about: About) => void
}

export async function readLinuxAbout({ readFile = (path) => readTextBounded(path), exec = aboutRunBounded, memory = () => grepMemory(exec), askWindows = async () => null, tell }: Options = {}): Promise<Read> {
  const [release, etc, lib] = await Promise.all([PROC_OSRELEASE_PATH, ...OS_RELEASE_PATHS].map((path) => readFile(path)))
  const system = parseOsRelease(etc) ?? parseOsRelease(lib)
  const about: About = system === null ? {} : { system }
  // Over SSH it is nothing at all when the connection is lost.
  const whole = system !== null
  if (isWslRelease(release ?? '')) {
    // PowerShell may take seconds to start.
    tell?.(about)
    const windows = await windowsOfWsl(askWindows)
    return { about: { ...about, ...(windows && Object.keys(windows.about).length > 0 && { windows: windows.about }) }, whole: whole && windows?.whole === true }
  }
  const [udev, board, ...said] = await Promise.all([memory(), readFile(DEVICE_TREE_MODEL_PATH), ...Object.values(DMI_FILES).map((file) => readFile(`${SYS_DMI_PATH}/${file}`))])
  const firmware: Firmware = Object.fromEntries(Object.keys(DMI_FILES).map((key, i) => [key, said[i]]))
  const arm = saidOf(board, ABOUT_MAX.model)
  const kit = parseUdevMemory(udev)
  return { about: { ...about, ...(arm && { model: arm }), ...modelOf(firmware), ...(kit && { memory: kit }) }, whole }
}
