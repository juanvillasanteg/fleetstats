// say('key', { … }): the panel's words in the language in use. English only for now; another
// language is one more file like en.ts, picked here.
import { en } from './en.ts'

export type Key = keyof typeof en
type Plural = { readonly one?: string; readonly other: string } & { readonly [form in Intl.LDMLPluralRule]?: string }
export type Language = { readonly [key in Key]: string | Plural }

export const LOCALE = 'en'
const words: Language = en
const plurals = new Intl.PluralRules(LOCALE)

export type Values = Record<string, string | number>

export function say(key: Key, values: Values = {}): string {
  const entry = words[key]
  const text = typeof entry === 'string' ? entry : (entry[plurals.select(Number(values.count))] ?? entry.other)
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = values[name]
    if (value === undefined) return whole
    return typeof value === 'number' ? figure(value) : value
  })
}

/** What is written as it goes in the middle of a sentence, by itself or at its beginning. */
export const capital = (text: string): string => text.replace(/^./u, (first) => first.toLocaleUpperCase(LOCALE))

const formats = new Map<number, Intl.NumberFormat>()

/** A number as the language writes it, with `digits` decimals. */
export function figure(value: number, digits = 0): string {
  let format = formats.get(digits)
  if (!format) {
    format = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits })
    formats.set(digits, format)
  }
  return format.format(value)
}

/** Text in the order the language gives it. */
export const compare = new Intl.Collator(LOCALE, { sensitivity: 'base', numeric: true }).compare
