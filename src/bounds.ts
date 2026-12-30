// Limits for what other machines send, and the last check on what crosses to the panel.
//
// A paired Orca server, the answers its CLI relays and the lines in its plugin log are not
// trusted: a hostile or broken machine must not be able to grow the panel's snapshot past Orca's
// limits, slip anything but plain data into it, or turn its text into a command-line argument.

/** Longest text kept from another machine, by what it is. */
export const TEXT_LIMITS = {
  /** Machine names, and ids. */
  name: 128,
  /** Short labels: an error code, a plugin status, a memory source. */
  label: 64,
  /** Error and diagnostic messages. */
  message: 500
} as const

/** Most entries kept from one list in a CLI answer. */
export const COUNT_LIMITS = {
  /** `orca environment list`: each entry becomes a polled machine. */
  environments: 64,
  /** `orca plugin list`: plugins on one machine. */
  plugins: 256,
  /** `orca plugin logs`: Orca keeps the last 200 lines of a plugin's log. */
  logLines: 400
} as const

/** The most GPUs that are told of one computer. */
export const GPUS_MAX = 16
/** The numbers there are for the GPUs of a computer (OtherGpu `id`), from 0 up. What is kept of each by its number has
 *  no more than these. They are far more than its GPUs, so that one that goes leaves its own free for hours. */
export const GPU_NUMBERS = 64

/** Unicode's bidirectional controls: embeddings, overrides, isolates and the three marks. */
const BIDI_CONTROLS = /[؜‎‏‪-‮⁦-⁩]/g

/** Text with every bidirectional control replaced by U+FFFD. One in another machine's text could
 *  reorder how the panel or status bar draws it (a name that reads backwards, say). The stand-in
 *  stays visible, and a name holding one is no longer plain enough to go into a command. */
export function neutralizeBidi(text: string): string {
  return text.replace(BIDI_CONTROLS, '�')
}

/** Control characters (C0, DEL, C1) and the Unicode line and paragraph separators. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** Text from another machine, or that a person writes, made fit for one line: controls and line breaks
 *  become spaces, runs of space one, bidirectional controls U+FFFD. */
export function oneLine(text: string): string {
  return neutralizeBidi(text.replace(CONTROLS, ' ')).replace(/\s+/g, ' ').trim()
}

/** `value` when it is a string, with bidirectional controls neutralized, cut to `max` characters
 *  without splitting a surrogate pair. */
export function clipText(value: unknown, max: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback
  const text = neutralizeBidi(value)
  if (text.length <= max) return text
  const code = text.charCodeAt(max - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? max - 1 : max)
}

/** Text cut short, with something that says so. */
export const shorten = (text: string, max: number): string => (text.length > max ? `${clipText(text, max - 1)}…` : text)

/** Text less the spaces around it and one pair of quotes, with those in it. */
export function unquoted(value: string): string {
  const text = value.trim()
  const quoted = /^(["'])(.*)\1$/s.exec(text)
  return quoted ? quoted[2]!.trim() : text
}

/** A finite number within [min, max], or `fallback` for anything else. */
export function boundedNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, value))
}

/** Epoch ms: 2286. */
const MAX_TIME_MS = 1e13

/** Whether `value` can be a time, epoch ms: one outside 1970 to 2286 is no reading. Far enough from
 *  there a number stays the same when a little is added to it, and what counts up to it never ends. */
export function isTime(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && value <= MAX_TIME_MS
}

/** The last `max` entries of a list, or none when it is not one. */
export function lastEntries(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value)) return []
  return value.length > max ? value.slice(value.length - max) : value
}

/** The first `max` entries of a list, or none when it is not one. */
export function firstEntries(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value)) return []
  return value.length > max ? value.slice(0, max) : value
}

/** A plugin key the worker will pass to `orca plugin logs`: `<publisher>.<id>`, with one of
 *  `pluginIds` and a publisher as Orca derives it from a repository owner, or `local`. Nothing that
 *  could read as an option (a leading `-`), contain a space or a quote, or run long. */
export function isPluginKey(key: unknown, pluginIds: readonly string[]): key is string {
  if (typeof key !== 'string' || key.length > TEXT_LIMITS.name) return false
  const id = pluginIds.find((one) => key.endsWith(`.${one}`))
  return id !== undefined && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(key.slice(0, key.length - id.length - 1))
}

/** The longest plugin version that is sent or taken. */
export const PLUGIN_VERSION_MAX = 64
/** Semantic Versioning 2.0.0, as Orca's manifests take it: no leading zeros, prerelease and build
 *  identifiers that are not empty. */
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/

/** A version of the plugin, from this copy's manifest or another machine's beacon, or of Orca: a semantic
 *  version of at most PLUGIN_VERSION_MAX characters. */
export function isPluginVersion(value: unknown): value is string {
  return typeof value === 'string' && value.length <= PLUGIN_VERSION_MAX && SEMVER.test(value)
}

/** An environment id the worker will pass to `--environment`: letters, digits, `.`, `_` and `-`,
 *  not starting with `-`. Orca makes these ids itself (UUIDs) when a server is paired. */
export function isEnvironmentId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id)
}

/** An id of 128 bits as systems write them, in small letters. */
export const isUuid = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)

export type PlainJson = null | boolean | number | string | PlainJson[] | { [key: string]: PlainJson }

const MAX_DEPTH = 32

/**
 * A deep copy holding only what JSON can: null, booleans, finite numbers, strings, arrays and
 * plain objects. Everything else (functions, symbols, class instances, `undefined`, NaN and
 * Infinity) is left out of objects and becomes null in arrays, as JSON.stringify does; so do
 * `__proto__` keys and anything nested deeper than 32 levels. What it returns can always be
 * structured-cloned, which is how Orca hands answers and posts to a panel.
 */
export function plainJson(value: unknown, depth = 0): PlainJson | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value !== 'object' || depth >= MAX_DEPTH) return undefined
  if (Array.isArray(value)) return value.map((item) => plainJson(item, depth + 1) ?? null)
  const proto = Object.getPrototypeOf(value) as unknown
  if (proto !== Object.prototype && proto !== null) return undefined
  const out: { [key: string]: PlainJson } = {}
  for (const key of Object.keys(value)) {
    if (key === '__proto__') continue
    const item = plainJson((value as Record<string, unknown>)[key], depth + 1)
    if (item !== undefined) out[key] = item
  }
  return out
}
