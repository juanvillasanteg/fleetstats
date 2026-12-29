// What a Windows computer is (src/about.ts), read without elevation by a PowerShell of its own, which ends
// when it has said it. Not by the one that is kept running (src/win-host.ts): that answers one thing at a
// time, and a WMI that takes long or hangs would have every reading wait behind it.
//
//   system   Win32_OperatingSystem's Caption, and its version (`24H2`) from the registry
//   model    what the firmware says, from the registry, where Windows copies it as it starts
//            (HARDWARE\DESCRIPTION\System\BIOS): the computer's maker, name and version, the board's maker
//            and name, and the kind of case. That key has no serial number and no UUID, and each value is
//            asked for by its name
//   memory   Win32_PhysicalMemory: of each module, its place, size, type, speeds, maker and part; and
//            Win32_PhysicalMemoryArray, how many places there are. Only these properties are asked of WMI,
//            which has a serial number beside them
//
// Cost, on a Windows 11 desktop with a Ryzen 7: from 0.3 to 0.6 s once, most of it PowerShell starting. The
// memory takes it 0.17 s, and the rest 0.1.
import { ABOUT_MAX, aboutRunBounded, isBuiltIn, kitOf, modelOf, saidOf, type Module, type Read } from './about.ts'
import type { ExecFile } from './mac-memory.ts'
import type { About } from './model.ts'
import { record } from './parse.ts'
import { OWN_MODULES, powershellEnv, powershellPath } from './win-host.ts'

/** Puts in `$r` which computer it is (`f`, the firmware) and what memory it has (`m` and `n`, modules and
 *  places), with `x`, how many of the two could not be read. A WSL asks its Windows for this too, in a script
 *  that is all in one line (src/linux-system.ts): each statement ends in a semicolon. That one is kept
 *  running, for over SSH there is no other to have, so a WMI that hangs is not waited for long. */
export const READ_PC = String.raw`
$r = @{ x = 0 };
try {
  $k = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('HARDWARE\DESCRIPTION\System\BIOS');
  $r.f = @{ maker = $k.GetValue('SystemManufacturer'); product = $k.GetValue('SystemProductName'); version = $k.GetValue('SystemVersion'); boardMaker = $k.GetValue('BaseBoardManufacturer'); board = $k.GetValue('BaseBoardProduct'); enclosure = $k.GetValue('EnclosureType') };
} catch { $r.x++ };
try {
  $m = @();
  foreach ($d in (Get-CimInstance -ClassName Win32_PhysicalMemory -Property Tag, DeviceLocator, Capacity, SMBIOSMemoryType, Speed, ConfiguredClockSpeed, Manufacturer, PartNumber -OperationTimeoutSec 5 -ErrorAction Stop)) {
    $m += @{ t = $d.Tag; l = $d.DeviceLocator; b = $d.Capacity; k = $d.SMBIOSMemoryType; s = $d.Speed; r = $d.ConfiguredClockSpeed; m = $d.Manufacturer; p = $d.PartNumber };
  };
  $n = 0;
  foreach ($d in (Get-CimInstance -ClassName Win32_PhysicalMemoryArray -Property MemoryDevices, Use -OperationTimeoutSec 5 -ErrorAction Stop)) { if ($d.Use -eq 3) { $n += $d.MemoryDevices } };
  $r.m = $m;
  $r.n = $n;
} catch { $r.x++ };
`.trim()

/** Adds which Windows it is (`s`) and its version (`v`). */
export const READ_SYSTEM = String.raw`
try {
  $r.s = (Get-CimInstance -ClassName Win32_OperatingSystem -Property Caption -OperationTimeoutSec 10).Caption
  $k = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SOFTWARE\Microsoft\Windows NT\CurrentVersion')
  $r.v = $k.GetValue('DisplayVersion')
} catch { $r.x++ }
`.trim()

/** Its answer is one line of JSON: what READ_PC has, and `s` and `v` (system). As in src/win-host.ts, it
 *  holds no double quote. */
export const WIN_ABOUT_SCRIPT = String.raw`
${OWN_MODULES}
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
${READ_PC}
${READ_SYSTEM}
ConvertTo-Json -InputObject $r -Compress -Depth 4
`.trim()

/** Before it. Without the `-NoLogo` of src/win-host.ts, which does nothing with a `-Command`: it is how the
 *  list in src/programs.ts tells one script from the other. */
export const WIN_ABOUT_FLAGS = ['-NoProfile', '-NonInteractive', '-Command'] as const
const TIMEOUT_MS = 45_000
const MAX_BYTES = 256 * 1024

/** SMBIOS's numbers for what is sold as memory, as Win32_PhysicalMemory's SMBIOSMemoryType has them, and for
 *  the two that virtual machines give. */
const TYPES: Readonly<Record<number, string>> = { 3: 'DRAM', 7: 'RAM', 18: 'DDR', 19: 'DDR2', 20: 'DDR2', 24: 'DDR3', 26: 'DDR4', 27: 'LPDDR', 28: 'LPDDR2', 29: 'LPDDR3', 30: 'LPDDR4', 32: 'HBM', 33: 'HBM2', 34: 'DDR5', 35: 'LPDDR5', 36: 'HBM3' }

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function moduleOf(row: unknown): Module {
  const { t, l, b, k, s, r, m, p } = record(row)
  // "Physical Memory 3": the ones with nothing in them have a number too, but are not told of.
  const place = typeof t === 'string' ? /^Physical Memory (\d{1,4})$/.exec(t) : null
  const type = TYPES[Number(k)] ?? null
  return { place: place && Number(place[1]), bytes: numberOf(b) ?? 0, type, rated: numberOf(s), running: numberOf(r), maker: m, part: p, fixed: isBuiltIn(type, l) }
}

/** The script's answer; null when it is none. */
export function parseWindowsAbout(text: unknown): Read | null {
  try {
    return typeof text === 'string' && text.length <= MAX_BYTES ? windowsAboutIn(JSON.parse(text)) : null
  } catch {
    return null
  }
}

/** The same once it has been taken apart. */
export function windowsAboutIn(raw: unknown): Read | null {
  const { s, v, f, m, n, x } = record(raw)
  if (x === undefined) return null
  // Without its maker, whose name goes in the letters of each language.
  const name = saidOf(s, ABOUT_MAX.system)?.replace(/^\S{1,32} (?=Windows\b)/, '')
  const version = typeof v === 'string' && /^(?:\d{2}H\d|\d{4})$/.test(v) ? v : ''
  const memory = Array.isArray(m) ? kitOf(numberOf(n) || null, m.slice(0, 256).map(moduleOf)) : null
  const about: About = { ...(name && { system: `${name} ${version}`.trim() }), ...modelOf(record(f)), ...(memory && { memory }) }
  return { about, whole: x === 0 }
}

export async function readWindowsAbout(env: NodeJS.ProcessEnv = process.env, exec: ExecFile = aboutRunBounded): Promise<Read | null> {
  const { stdout } = await exec(powershellPath(env), [...WIN_ABOUT_FLAGS, WIN_ABOUT_SCRIPT], { timeout: TIMEOUT_MS, maxBuffer: MAX_BYTES, env: powershellEnv(env) as Record<string, string> })
  return parseWindowsAbout(stdout)
}
