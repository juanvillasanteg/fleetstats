// Every language the worker speaks: each one Orca itself comes in, in Orca's order. To add one:
//   1. Copy en.ts to <id>.ts (a BCP 47 tag, such as ja or pt-BR), set its id and name, and
//      translate its strings. Any key left out shows in English.
//   2. Import it below and add it to LOCALES.
//   3. Add its id to the `language` setting's enum, and its name to enumLabels, in orca-plugin.json.
// `npm test` checks that each file's keys and {placeholders} match English.
import en from './en.ts'
import zhCN from './zh-CN.ts'
import zhHant from './zh-Hant.ts'
import ko from './ko.ts'
import ja from './ja.ts'
import es from './es.ts'
import fr from './fr.ts'
import pt from './pt.ts'
import ru from './ru.ts'
import tr from './tr.ts'
import de from './de.ts'

/** A text, or its plural forms, picked by a count. */
export type Text = string | { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string }
export type Locale = { id: string; name: string; strings: Record<string, Text> }

/** The language every other one falls back on, key by key. */
export const SOURCE = 'en'

export const LOCALES: Readonly<Record<string, Locale>> = Object.freeze({
  [en.id]: en,
  [zhCN.id]: zhCN,
  [zhHant.id]: zhHant,
  [ko.id]: ko,
  [ja.id]: ja,
  [es.id]: es,
  [fr.id]: fr,
  [pt.id]: pt,
  [ru.id]: ru,
  [tr.id]: tr,
  [de.id]: de
})
