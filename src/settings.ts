// The person's settings (contributes.settings), read defensively: Orca checks types against the
// manifest, but values can still be out of range or in the wrong order.
import { DEFAULT_HEALTH, DEFAULT_MEMORY_RULES, orderedThresholds, type HealthSettings, type MemoryRules } from './health.ts'
import { areDiskAlertsOn, DISK_ALERTS } from './disk-alerts-setting.ts'
import { barHosts, STATUS_BAR_HOSTS, statusBarShows, type BarHost, type StatusBarShows } from './status-bar-shows.ts'

export type FleetSettings = {
  /** How often hosts are read while a panel is open that has not said yet how often it wants them. */
  fastIntervalMs: number
  slowIntervalMs: number
  /** CPU thresholds, and the memory ones, which judge memory pressure on every machine. */
  health: HealthSettings
  /** For machines that report RAM in use (Macs that run the plugin): when that counts as busy. */
  memoryRules: MemoryRules
  cliPath: string | null
  beacon: boolean
  statusBar: StatusBarShows
  /** The hosts that it says, when it says those. */
  barHosts: BarHost[]
  /** Read machines on the slow interval while no panel is open (for the status bar, the history and the alerts). Off, they
   *  are read only while a panel is open here; the beacon is not affected. */
  backgroundMonitoring: boolean
  /** A desktop notification when a machine's memory reaches strained or critical. */
  memoryAlerts: boolean
  /** A desktop notification when a disk is nearly full (src/disk-alerts-setting.ts). */
  diskAlerts: boolean
  /** Temperatures in °F in the panel, instead of °C. */
  fahrenheit: boolean
  /** The language of the status bar item and the alerts: 'auto' follows Orca's, else a language's
   *  id (src/locales). */
  language: string
}

export const DEFAULT_SETTINGS: FleetSettings = {
  fastIntervalMs: 5_000,
  slowIntervalMs: 60_000,
  health: DEFAULT_HEALTH,
  memoryRules: DEFAULT_MEMORY_RULES,
  cliPath: null,
  beacon: true,
  statusBar: 'local',
  barHosts: barHosts(undefined),
  backgroundMonitoring: true,
  memoryAlerts: true,
  diskAlerts: true,
  fahrenheit: false,
  language: 'auto'
}

const SLOW_SECONDS = { default: 60, min: 15, max: 3_600 }

function numberSetting(raw: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = raw[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

export function readSettings(raw: Record<string, unknown> | null | undefined): FleetSettings {
  const r = raw ?? {}
  const slowSeconds = numberSetting(r, 'slowIntervalSeconds', SLOW_SECONDS.default, SLOW_SECONDS.min, SLOW_SECONDS.max)
  const percent = (key: string, fallback: number): number => numberSetting(r, key, fallback, 1, 100)
  const cliPath = typeof r.cliPath === 'string' && r.cliPath.trim() ? r.cliPath.trim() : null
  return {
    fastIntervalMs: DEFAULT_SETTINGS.fastIntervalMs,
    slowIntervalMs: Math.round(slowSeconds * 1000),
    health: {
      cpu: orderedThresholds({
        busy: percent('cpuBusyPercent', DEFAULT_HEALTH.cpu.busy),
        strained: percent('cpuStrainedPercent', DEFAULT_HEALTH.cpu.strained),
        critical: percent('cpuCriticalPercent', DEFAULT_HEALTH.cpu.critical)
      }),
      memory: orderedThresholds({
        busy: percent('memoryBusyPercent', DEFAULT_HEALTH.memory.busy),
        strained: percent('memoryStrainedPercent', DEFAULT_HEALTH.memory.strained),
        critical: percent('memoryCriticalPercent', DEFAULT_HEALTH.memory.critical)
      })
    },
    memoryRules: { ramUsedBusyPercent: percent('ramUsedBusyPercent', DEFAULT_MEMORY_RULES.ramUsedBusyPercent) },
    cliPath,
    beacon: r.beacon !== false,
    statusBar: statusBarShows(r.statusBar),
    barHosts: barHosts(r[STATUS_BAR_HOSTS]),
    backgroundMonitoring: r.backgroundMonitoring !== false,
    memoryAlerts: r.memoryAlerts !== false,
    diskAlerts: areDiskAlertsOn(r[DISK_ALERTS]),
    fahrenheit: r.fahrenheit === true,
    language: typeof r.language === 'string' && r.language.trim() ? r.language.trim() : 'auto'
  }
}
