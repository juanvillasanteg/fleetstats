// The person's settings: what each can be, what it is until they choose, and what the worker makes of them. The panel is
// where they are changed (dashboard/src/ui/settings), and Orca keeps them with the plugin (`orca.settings`). The manifest
// has none, so nothing has been checked before it is read here: it can be of an earlier version, or written by hand. And
// Orca holds no update for a new one, nor for one that is no more, until somebody approves it on each host.
//
// The panel has this file too, so it brings in no language.
import { oneLine, shorten, unquoted } from './bounds.ts'
import { DEFAULT_HEALTH, DEFAULT_MEMORY_RULES, orderedThresholds, type HealthSettings, type MemoryRules } from './limits.ts'
import { LANGUAGES, type LanguageId } from './locales/names.ts'
import { barOf, type Bar } from './status-bar-shows.ts'

/** What Orca keeps, as it gives it. */
export type Values = Readonly<Record<string, unknown>>

export const COMMAND_MAX = 1_024
/** How much is said of one that is not accepted. */
const SAID_MAX = 200
/** From the root of a disk of this computer. Not `\\server\share\…` nor `//server/share/…`, which are of another one: to
 *  look for a file there is already to connect to it, and to tell it who this person is. Nor a device, a part of a file,
 *  or what is relative to wherever Orca was started, which somebody else can have filled. */
const WHOLE = /^(?:[A-Za-z]:[\\/]|\/)(?![\\/])[^\u0000-\u001f\u007f<>:"|?*]*$/
/** As Orca calls its command: in its app, on Linux, and in one that is built from its source. */
const COMMAND = /[\\/]orca(?:-ide|-dev)?(?:\.exe|\.cmd)?$/i

/** The path of Orca's command as a person writes it, empty for the worker to find it by itself, or null when it cannot be
 *  one. It is run, and whoever can write in the settings writes it, so it leads to nothing but a command with that name on
 *  this computer. */
export function commandPath(written: unknown): string | null {
  if (typeof written !== 'string' || written.length > COMMAND_MAX) return null
  const path = unquoted(written)
  return path === '' || (WHOLE.test(path) && COMMAND.test(path)) ? path : null
}

/** The path that is kept and is not accepted, for the panel to say so: up to 0.3.0 any could be. Null when there is none. */
export function leftOut({ cliPath }: Values): string | null {
  return typeof cliPath === 'string' && commandPath(cliPath) === null ? shorten(oneLine(cliPath), SAID_MAX) : null
}

const on = (value: unknown): boolean => value !== false
const off = (value: unknown): boolean => value === true
const whole = (first: number, min: number, max: number) => (value: unknown): number => (Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? (value as number) : first)
export const PERCENT = { min: 1, max: 100 } as const
const percent = (first: number) => whole(first, PERCENT.min, PERCENT.max)

/** Each setting, by the name that Orca keeps it with: what it is, whatever there is there. One that is not there has its
 *  usual value, and so has one that cannot be, but for `beacon`; and none changes another. What there is in the status bar,
 *  which is several of them, is apart (src/status-bar-shows.ts). */
const SETTINGS = {
  /** That of the status bar item and the alerts: 'auto' follows Orca's. The panel does not offer it while it has only one
   *  itself, and who chose another before keeps it. */
  language: (value: unknown): LanguageId | 'auto' => (typeof value === 'string' && Object.hasOwn(LANGUAGES, value) ? (value as LanguageId) : 'auto'),
  /** How often the hosts that are not on screen are read. */
  slowIntervalSeconds: whole(60, 15, 3_600),
  cpuBusyPercent: percent(DEFAULT_HEALTH.cpu.busy),
  cpuStrainedPercent: percent(DEFAULT_HEALTH.cpu.strained),
  cpuCriticalPercent: percent(DEFAULT_HEALTH.cpu.critical),
  memoryBusyPercent: percent(DEFAULT_HEALTH.memory.busy),
  memoryStrainedPercent: percent(DEFAULT_HEALTH.memory.strained),
  memoryCriticalPercent: percent(DEFAULT_HEALTH.memory.critical),
  ramUsedBusyPercent: percent(DEFAULT_MEMORY_RULES.ramUsedBusyPercent),
  /** Temperatures in °F in the panel, instead of °C. */
  fahrenheit: off,
  /** Where Orca's command is; empty while the worker finds it by itself. */
  cliPath: (value: unknown): string => commandPath(value) ?? '',
  /** Whether this computer writes its readings in the log, for the ones that are paired with it. Whoever has touched it
   *  may have wanted them off, so what makes no sense is that. */
  beacon: (value: unknown): boolean => value === undefined || value === true,
  /** Read machines on the slow interval while no panel is open (for the status bar, the history and the alerts). Off, they
   *  are read only while a panel is open here; the beacon is not affected. */
  backgroundMonitoring: on,
  /** A desktop notification when a machine's memory reaches strained or critical, or when a disk is nearly full. */
  memoryAlerts: on,
  diskAlerts: on
}
export type Setting = keyof typeof SETTINGS
export type Settings = { [Key in Setting]: ReturnType<(typeof SETTINGS)[Key]> }
const KEYS = Object.keys(SETTINGS) as Setting[]

/** What they are. Without `all`, Orca has not said them, and only those that there are in `values` are known. */
export function settingsIn(values: Values, all?: true): Settings
export function settingsIn(values: Values, all: boolean): Partial<Settings>
export function settingsIn(values: Values, all = true): Partial<Settings> {
  return Object.fromEntries(KEYS.filter((key) => all || Object.hasOwn(values, key)).map((key) => [key, SETTINGS[key](values[key])]))
}

/** What each is until somebody chooses. */
export const usual: Settings = settingsIn({})

/** What to write for `next` to be what there is: only what is another. What makes no sense is, whatever it is taken for. `all`: as
 *  in settingsIn. */
export const changesIn = (values: Values, next: Partial<Settings>, all = true): [key: Setting, value: Settings[Setting]][] =>
  (Object.entries(next) as [Setting, Settings[Setting]][]).filter(([key, value]) => (Object.hasOwn(values, key) ? values[key] !== value : !all || usual[key] !== value))

/** The same as the worker goes by them. */
export type FleetSettings = Pick<Settings, 'language' | 'fahrenheit' | 'beacon' | 'backgroundMonitoring' | 'memoryAlerts' | 'diskAlerts'> & {
  /** How often hosts are read while a panel is open that has not said yet how often it wants them. */
  fastIntervalMs: number
  slowIntervalMs: number
  /** CPU thresholds, and the memory ones, which judge memory pressure on every machine. */
  health: HealthSettings
  /** For machines that report RAM in use (Macs that run the plugin): when that counts as busy. */
  memoryRules: MemoryRules
  cliPath: string | null
  /** What the status bar has, of the three settings that say so. */
  bar: Bar
}

export function readSettings(raw: Values | null | undefined): FleetSettings {
  const values = raw ?? {}
  const { slowIntervalSeconds, cpuBusyPercent, cpuStrainedPercent, cpuCriticalPercent, memoryBusyPercent, memoryStrainedPercent, memoryCriticalPercent, ramUsedBusyPercent, cliPath, ...asTheyAre } = settingsIn(values)
  return {
    ...asTheyAre,
    fastIntervalMs: 5_000,
    slowIntervalMs: slowIntervalSeconds * 1_000,
    health: {
      cpu: orderedThresholds({ busy: cpuBusyPercent, strained: cpuStrainedPercent, critical: cpuCriticalPercent }),
      memory: orderedThresholds({ busy: memoryBusyPercent, strained: memoryStrainedPercent, critical: memoryCriticalPercent })
    },
    memoryRules: { ramUsedBusyPercent },
    cliPath: cliPath || null,
    bar: barOf(values)
  }
}
