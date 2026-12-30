// Every language the worker speaks, by its id and what it calls itself, in Orca's order. It is all that the settings of the
// panel need to know of them: the texts of each are in its file, which ./index.ts brings in.
export const LANGUAGES = {
  en: 'English',
  'zh-CN': '简体中文',
  'zh-Hant': '繁體中文',
  ko: '한국어',
  ja: '日本語',
  es: 'Español',
  fr: 'Français',
  pt: 'Português',
  ru: 'Русский',
  tr: 'Türkçe',
  de: 'Deutsch'
} as const
export type LanguageId = keyof typeof LANGUAGES
