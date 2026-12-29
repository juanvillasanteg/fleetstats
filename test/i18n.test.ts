import { readdirSync, readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { DEFAULT_HEALTH, assessHealth, memorySummary } from '../src/health.ts'
import { WorkerLanguage, osLocales } from '../src/language.ts'
import { mergeMachine } from '../src/merge.ts'
import { readSettings } from '../src/settings.ts'
import { barOf } from '../src/status-bar-shows.ts'
import { statusBarView, type StatusBarItem } from '../src/status-bar.ts'
import type { MachineState } from '../src/model.ts'
import { AUTO, chooseLanguage, language, matchLocale, setLanguage, SOURCE, t } from '../src/i18n.ts'
import { LOCALES } from '../src/locales/index.ts'
import { localSample } from './helpers.ts'

const root = new URL('../', import.meta.url)
const en = LOCALES[SOURCE]!.strings
const languages = Object.values(LOCALES)
const hasKey = (key: string): boolean => Object.hasOwn(en, key)

/** Runs `fn` in `lang`, and puts English back whatever happens. */
function inLanguage<T>(lang: string, fn: () => T): T {
  setLanguage(lang)
  try {
    return fn()
  } finally {
    setLanguage(SOURCE)
  }
}

/** The {placeholders} of a string, or of every plural form of one. */
function placeholders(entry: unknown): string[] {
  const texts = typeof entry === 'string' ? [entry] : entry && typeof entry === 'object' ? Object.values(entry as Record<string, string>) : []
  const names = new Set<string>()
  for (const text of texts) for (const m of text.matchAll(/\{(\w+(?::\w+)?)\}/g)) names.add(m[1]!)
  return [...names].sort()
}

/** Every source file the worker says things from. */
function sources(): { file: string; text: string }[] {
  const names = readdirSync(new URL('src/', root)).filter((name) => name.endsWith('.ts'))
  return names.map((name) => ({ file: `src/${name}`, text: readFileSync(new URL(`src/${name}`, root), 'utf8') }))
}

const KEY_PREFIXES = ['cli', 'punct', 'level', 'pressure', 'state', 'lost', 'unit', 'reason', 'summary', 'status', 'alert']

describe('locale files', () => {
  test('every language has an id, a name of its own and strings', () => {
    assert.ok(languages.length >= 2)
    for (const { id, name } of languages) {
      assert.equal(LOCALES[id]!.id, id)
      assert.ok(name.length > 0)
      assert.equal(typeof LOCALES[id]!.strings, 'object')
    }
    assert.deepEqual(
      languages.map((l) => l.id),
      ['en', 'zh-CN', 'zh-Hant', 'ko', 'ja', 'es', 'fr', 'pt', 'ru', 'tr', 'de']
    )
  })

  test('every key a language has is an English key, with the same placeholders', () => {
    for (const { id } of languages) {
      for (const [key, entry] of Object.entries(LOCALES[id]!.strings)) {
        assert.ok(Object.hasOwn(en, key), `${id} has ${key}, which English does not`)
        assert.deepEqual(placeholders(entry), placeholders(en[key]), `${id} ${key}: placeholders differ from English`)
      }
    }
  })

  test('a plural entry always has an `other` form, and English also has `one`', () => {
    for (const { id } of languages) {
      for (const [key, entry] of Object.entries(LOCALES[id]!.strings)) {
        if (typeof entry === 'string') continue
        assert.equal(typeof entry.other, 'string', `${id} ${key}`)
        if (id === SOURCE) assert.equal(typeof entry.one, 'string', `en ${key}`)
      }
    }
  })

  test('every language translates every key, and none is left blank', () => {
    for (const { id } of languages) {
      const strings = LOCALES[id]!.strings
      assert.deepEqual(Object.keys(en).filter((key) => !Object.hasOwn(strings, key)), [], `${id} leaves keys out`)
      for (const [key, entry] of Object.entries(strings)) {
        // Joiners may be empty (Chinese and Japanese join sentences with nothing).
        if (key.startsWith('punct.')) continue
        const texts = typeof entry === 'string' ? [entry] : Object.values(entry)
        for (const text of texts) assert.ok(typeof text === 'string' && text.trim().length > 0, `${id} ${key} is blank`)
      }
    }
  })

  test('every plural entry has every form its language uses', () => {
    for (const { id } of languages) {
      const forms = new Intl.PluralRules(id).resolvedOptions().pluralCategories
      for (const [key, entry] of Object.entries(LOCALES[id]!.strings)) {
        if (typeof entry === 'string') continue
        for (const form of forms) assert.equal(typeof (entry as Record<string, unknown>)[form], 'string', `${id} ${key} has no ${form}`)
      }
    }
  })

  test('every key the code names is an English key', () => {
    const pattern = new RegExp(`['\`]((?:${KEY_PREFIXES.join('|')})\\.[A-Za-z0-9_.]+)['\`]`, 'g')
    const unknown: string[] = []
    let named = 0
    for (const { file, text } of sources()) {
      for (const m of text.matchAll(pattern)) {
        named += 1
        if (!hasKey(m[1]!)) unknown.push(`${file}: ${m[1]}`)
      }
    }
    assert.deepEqual(unknown, [])
    assert.ok(named > 50, 'the scan finds the keys')
  })

  test('and no English key is left that nothing says', () => {
    const text = sources().map((one) => one.text).join('\n')
    const built = [...text.matchAll(/`([a-z]+\.)\$\{/g)].map((m) => m[1]!)
    assert.deepEqual(Object.keys(en).filter((key) => !text.includes(`'${key}'`) && !built.some((family) => key.startsWith(family))), [])
  })

  test('keys built from a level, a pressure or a state cover every value', () => {
    for (const level of ['ok', 'busy', 'strained', 'critical', 'unknown']) assert.ok(hasKey(`level.${level}`), level)
    for (const pressure of ['normal', 'warning', 'critical']) assert.ok(hasKey(`pressure.${pressure}`), pressure)
    for (const state of ['connecting', 'online', 'offline']) assert.ok(hasKey(`state.${state}`), state)
    // Every key built from a template in the code: each family it names has at least one key, and
    // each English family has the same members in Chinese.
    const built = new Set<string>()
    for (const { text } of sources()) for (const m of text.matchAll(/t\(\s*`([a-zA-Z.]+)\.\$\{/g)) built.add(m[1]!)
    assert.ok(built.size >= 3, [...built].join(', '))
    for (const family of built) {
      const members = Object.keys(en).filter((k) => k.startsWith(`${family}.`))
      assert.ok(members.length > 0, `no keys for ${family}.*`)
    }
  })
})

describe('t()', () => {
  test('fills placeholders and leaves ones without a value as written', () => {
    assert.equal(t('reason.cpu', { pct: 92, at: 85 }), 'CPU 92% ≥ 85%')
    assert.equal(t('status.lineState', { name: 'Box' }), 'Box: {state}')
    assert.equal(t('alert.title', { name: '$1 {headline}', headline: 'x' }), '$1 {headline}: x', 'a value is put in as it is, never read again')
  })

  test('picks the plural form for the count', () => {
    assert.equal(t('status.hosts', { count: 1 }), '1 host')
    assert.equal(t('status.hosts', { count: 3 }), '3 hosts')
    assert.equal(t('status.hosts', { count: 1 }, 'zh-CN'), '1 台机器')
  })

  test('a key a language leaves out is said in English, never as the key or blank', () => {
    const zh = LOCALES['zh-CN']!.strings as Record<string, unknown>
    const saved = zh['status.paused']
    delete zh['status.paused']
    try {
      assert.equal(t('status.paused', {}, 'zh-CN'), en['status.paused'])
    } finally {
      zh['status.paused'] = saved
    }
    assert.equal(t('reason.cpu', { pct: 1, at: 2 }, 'xx'), 'CPU 1% ≥ 2%', 'an unknown language is English')
  })

  test('setLanguage takes only a language there is a file for', () => {
    assert.equal(setLanguage('zh-CN'), 'zh-CN')
    assert.equal(setLanguage('it'), 'en')
    assert.equal(setLanguage(42), 'en')
    assert.equal(language(), 'en')
  })
})

describe('choosing the language', () => {
  test('a tag or a POSIX locale finds its language', () => {
    for (const tag of ['zh', 'zh-CN', 'zh-cn', 'zh_CN.UTF-8', 'zh-Hans', 'zh-Hans-CN', 'zh-SG', 'zh-Hans-HK']) assert.equal(matchLocale(tag), 'zh-CN', tag)
    for (const tag of ['en', 'en-US', 'en_GB.UTF-8', 'en-AU']) assert.equal(matchLocale(tag), 'en', tag)
    // Orca's own tags (src/shared/i18n/ui-locale.ts) each find their file.
    for (const [tag, id] of [['zh', 'zh-CN'], ['zh-Hant', 'zh-Hant'], ['ko', 'ko'], ['ja', 'ja'], ['es', 'es'], ['fr', 'fr'], ['pt', 'pt'], ['pt-BR', 'pt'], ['ru', 'ru'], ['tr', 'tr'], ['de', 'de'], ['de-AT', 'de']]) {
      assert.equal(matchLocale(tag), id, tag)
    }
  })

  test("Traditional Chinese is never Simplified; a language without a file finds none", () => {
    for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'zh_TW.UTF-8']) assert.equal(matchLocale(tag), 'zh-Hant', tag)
    for (const tag of ['it', 'nl-NL', 'C', 'POSIX', '', null, 7]) assert.equal(matchLocale(tag), null, String(tag))
  })

  test('the setting beats Orca, Orca beats the operating system, and English is last', () => {
    assert.equal(chooseLanguage({ setting: 'en', orca: 'zh-CN', os: ['zh-CN'] }), 'en')
    assert.equal(chooseLanguage({ setting: 'zh-CN', orca: 'en-US' }), 'zh-CN')
    assert.equal(chooseLanguage({ setting: AUTO, orca: 'zh-CN', os: ['en'] }), 'zh-CN')
    assert.equal(chooseLanguage({ setting: AUTO, orca: 'it', os: ['zh-CN'] }), 'en', "Orca's own language, even one without a file, beats the OS")
    assert.equal(chooseLanguage({ setting: AUTO, orca: '', os: ['it_IT.UTF-8', 'zh_CN.UTF-8'] }), 'zh-CN', 'no Orca language: the first OS one with a file')
    assert.equal(chooseLanguage({ setting: 'klingon', os: [] }), 'en')
    assert.equal(chooseLanguage(), 'en')
  })

  test('the setting is read as written, and defaults to following Orca', () => {
    assert.equal(readSettings({}).language, 'auto')
    assert.equal(readSettings({ language: ' zh-CN ' }).language, 'zh-CN')
    assert.equal(readSettings({ language: 3 }).language, 'auto')
  })

  test('the manifest offers every language, Follow Orca first', () => {
    const manifest = JSON.parse(readFileSync(new URL('orca-plugin.json', root), 'utf8')) as {
      contributes: { settings: { key: string; enum?: string[]; enumLabels?: string[]; default?: unknown }[] }
    }
    const setting = manifest.contributes.settings.find((s) => s.key === 'language')!
    assert.equal(setting.default, 'auto')
    assert.deepEqual(setting.enum, ['auto', ...languages.map((l) => l.id)])
    assert.equal(setting.enumLabels?.length, setting.enum?.length)
    assert.deepEqual(setting.enumLabels!.slice(1), languages.map((l) => l.name))
  })
})

describe('the worker in Chinese', () => {
  function machine(id: string, cpu: number, name = id): MachineState {
    return mergeMachine({
      id,
      name,
      kind: 'remote',
      now: 0,
      status: 'online',
      lastSeenAt: 0,
      latencyMs: 300,
      error: null,
      local: null,
      beacon: {
        latest: { ...localSample(), run: 'r', seq: 1, intervalMs: 5_000, cpu, perCore: null, coreGroups: null, memTotal: 10, memFree: 5, loggedAt: 0 },
        fresh: true,
        ageMs: 0,
        pluginKey: 'local.fleetstats',
        remotePlugin: 'running'
      },
      health: DEFAULT_HEALTH
    })
  }

  test('the status bar says it in Chinese, and in English again after', () => {
    const view = (...machines: MachineState[]) => statusBarView(machines, { bar: barOf({ statusBar: 'all' }), busiest: 'a', listed: true, now: 0 }) as StatusBarItem
    const zh = inLanguage('zh-CN', () => view(machine('a', 10), machine('b', 99, 'Build Box')))
    assert.equal(zh.text, 'Build Box CPU 99%')
    assert.ok(zh.tooltip.includes('Build Box：严重（CPU 99% ≥ 95%）'), zh.tooltip)
    const ok = inLanguage('zh-CN', () => view(machine('a', 10), machine('b', 10)))
    const said = ({ tooltip }: StatusBarItem): string => tooltip.split(' | ')[0]!
    assert.equal(said(ok), 'FleetStats · 2 台机器')
    assert.equal(said(view(machine('a', 10), machine('b', 10))), 'FleetStats · 2 hosts')
  })

  test('health reasons and memory summaries are said in the language in use', () => {
    const h = inLanguage('zh-CN', () => assessHealth({ online: true, cpu: { percent: 90, source: 'beacon' }, memory: { percent: 90, reliable: true } }, DEFAULT_HEALTH))
    assert.deepEqual(h.reasons, ['CPU 90% ≥ 85%', '内存 90% ≥ 88%'])
    const summary = inLanguage('zh-CN', () => memorySummary({ percent: 90, reliable: true, kind: 'pressure', total: 32 * 2 ** 30 }))
    assert.equal(summary, '内存压力 90%，共 32 GB')
    assert.equal(memorySummary({ percent: 90, reliable: true, kind: 'pressure', total: 32 * 2 ** 30 }), 'memory pressure 90% of 32 GB')
  })

  test("follows the setting, else the panel's Orca language, else the OS", () => {
    const os = { tags: ['en_US.UTF-8'] as string[] }
    const lang = new WorkerLanguage(() => os.tags)
    try {
      assert.equal(lang.apply('auto'), false, 'English from the OS: no change')
      os.tags = ['zh_CN.UTF-8']
      assert.equal(lang.apply('auto'), true)
      assert.equal(language(), 'zh-CN')
      assert.equal(lang.noteOrca('en-US'), true, "Orca's language beats the OS")
      assert.equal(language(), 'en')
      assert.equal(lang.noteOrca('en-US'), false, 'the same again changes nothing')
      assert.equal(lang.noteOrca('not a tag!'), false)
      assert.equal(lang.apply('zh-CN'), true, 'the setting beats Orca')
      assert.equal(lang.noteOrca('en-GB'), false, 'still the setting')
      assert.equal(language(), 'zh-CN')
    } finally {
      setLanguage(SOURCE)
    }
  })

  test('the OS locales come from the POSIX variables, then Intl', () => {
    const tags = osLocales({ LANG: 'zh_CN.UTF-8', LC_ALL: '' })
    assert.equal(tags[0], 'zh_CN.UTF-8')
    assert.equal(tags.length, 2)
  })
})
