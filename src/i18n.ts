// The worker's words (the status bar item, the alerts, why a host is as it is, the CLI's problems),
// in the person's language. Everything is said through t(): each language is one file in ./locales
// (see ./locales/index.ts), keyed the same way, and English is the source every other language falls
// back on key by key, so a missing translation shows English rather than a key or nothing. The
// panel has its own words (dashboard/src/text), in English only.
//
// A string may hold {name} placeholders, filled from t()'s params; one with no param stays as
// written. A string that depends on a count is an object of plural forms ({ one, other } in English,
// just { other } in Chinese), picked with Intl.PluralRules on params.count.
import { LOCALES, SOURCE } from './locales/index.ts'

export const AUTO = 'auto'
export { SOURCE }

let current = SOURCE
const pluralRules = new Map<string, Intl.PluralRules>()

/** The language in use. */
export function language(): string {
  return current
}

/** Switches the language (a locale's id); anything else is English. Returns the one now in use. */
export function setLanguage(id: unknown): string {
  current = typeof id === 'string' && Object.hasOwn(LOCALES, id) ? id : SOURCE
  return current
}

/**
 * The language offered for a BCP 47 tag or a POSIX locale ("zh-CN", "zh_CN.UTF-8", "en-GB"), or
 * null when none is. Simplified Chinese answers zh, zh-CN, zh-SG and zh-Hans-*; Traditional Chinese
 * answers zh-Hant-*, zh-TW, zh-HK and zh-MO (as Orca matches them), and never falls back on Simplified.
 */
export function matchLocale(tag: unknown): string | null {
  if (typeof tag !== 'string') return null
  const clean = tag.trim().split(/[.@]/)[0]!.replace(/_/g, '-')
  if (!clean || clean === 'C' || clean === 'POSIX') return null
  const lower = clean.toLowerCase()
  const ids = Object.keys(LOCALES)
  const exact = ids.find((id) => id.toLowerCase() === lower)
  if (exact) return exact
  const parts = lower.split('-')
  if (parts[0] === 'zh') {
    const traditional = parts.includes('hant') || (!parts.includes('hans') && parts.some((p) => p === 'tw' || p === 'hk' || p === 'mo'))
    return traditional ? 'zh-Hant' : 'zh-CN'
  }
  return ids.find((id) => id.toLowerCase().split('-')[0] === parts[0]) ?? null
}

/**
 * The language to use: the person's setting when it names one; else Orca's own language when Orca
 * gives one (English when there is no file for it); else the operating system's.
 */
export function chooseLanguage({ setting, orca, os = [] }: { setting?: unknown; orca?: unknown; os?: readonly unknown[] } = {}): string {
  if (typeof setting === 'string' && setting !== AUTO && Object.hasOwn(LOCALES, setting)) return setting
  if (typeof orca === 'string' && orca.trim()) return matchLocale(orca) ?? SOURCE
  for (const tag of os) {
    const match = matchLocale(tag)
    if (match) return match
  }
  return SOURCE
}

function pluralOf(lang: string, count: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(lang)
  if (!rules) {
    rules = new Intl.PluralRules(lang)
    pluralRules.set(lang, rules)
  }
  return rules.select(count)
}

type Params = Record<string, string | number | null | undefined>

/** A language's text for `key`, or null when it has none (plural forms picked by `count`). */
function lookup(lang: string, key: string, count: unknown): string | null {
  const entry = LOCALES[lang]?.strings[key]
  if (entry === undefined || typeof entry === 'string') return entry ?? null
  return (typeof count === 'number' && Number.isFinite(count) ? entry[pluralOf(lang, count)] : undefined) ?? entry.other
}

/** `key` in the language in use (or `lang`), with its {placeholders} filled from `params`. */
export function t(key: string, params: Params = {}, lang = current): string {
  const text = lookup(lang, key, params.count) ?? lookup(SOURCE, key, params.count) ?? key
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(params, name) ? String(params[name] ?? whole) : whole))
}

/** A list joined as the language joins one: "a; b" in English, "a；b" in Chinese. */
export function joinReasons(list: readonly string[]): string {
  return list.join(t('punct.semicolon'))
}
