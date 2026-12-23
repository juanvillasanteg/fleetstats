// The built panel (dist/index.html, the file Orca loads) in a real Chromium, with a stand-in for
// Orca (fake-orca.ts) where its frame would put `window.orca`. For the browser tests and the
// captures. Chromium is Playwright's, or the one in the CHROMIUM variable.
import { build } from 'esbuild'
import { readdirSync, readFileSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import type { FakeOptions } from './fake-orca.ts'
import { THEMES, type Theme } from './themes.ts'

/** The repository this file is in. */
export const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const ORIGIN = 'http://panel.test'

function chromiumPath(): string {
  if (process.env.CHROMIUM) return process.env.CHROMIUM
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache/ms-playwright')
  const newest = readdirSync(cache)
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))[0]
  if (!newest) throw new Error(`No Chromium in ${cache}: set CHROMIUM to one`)
  return join(cache, newest, 'chrome-linux64/chrome')
}

/** How many pages to have open at once: each keeps a processor busy while it opens. */
export const AT_ONCE = Math.min(6, availableParallelism())

export const launch = (...options: string[]): Promise<Browser> => chromium.launch({ executablePath: chromiumPath(), args: ['--headless=new', ...options] })

const fakes: Record<string, Promise<string>> = {}
/** fake-orca.ts as a script for the page: it leaves `fakeOrca` in `window`. */
const fakeScript = (root: string): Promise<string> =>
  (fakes[root] ??= build({ stdin: { contents: `import { fakeOrca } from './fake-orca.ts'\nwindow.fakeOrca = fakeOrca`, resolveDir: join(root, 'dashboard/dev') }, bundle: true, format: 'iife', write: false }).then(({ outputFiles }) => outputFiles[0]!.text))

/** A script that stops the clock at `at`: it is always that time, and a timer that waits never ends. */
const stopped = (at: number): string => `{
  const { Date: Clock, setTimeout: soon } = window
  window.Date = class extends Clock { constructor(...of) { of.length ? super(...of) : super(${at}) } static now() { return ${at} } }
  window.setInterval = () => 0
  window.setTimeout = (act, ms, ...given) => (ms > 0 ? 0 : soon(act, 0, ...given))
};`

export type Shown = FakeOptions & { theme?: Theme; width?: number; height?: number; /** Pixels of the screen for each of the page's. */ scale?: number; calm?: boolean; prefs?: Record<string, unknown>
  /** The time it is, ms, with the clock stopped. */
  at?: number
  /** The repository whose panel and invented hosts are shown, when it is not this one. */
  root?: string }

/** Serves the panel as an Orca frame would in `context`: its page, with the theme and `window.orca`. */
export async function serve(context: BrowserContext, { theme = 'dark', prefs, width: _w, height: _h, scale: _s, calm: _c, at, root = ROOT, ...options }: Shown): Promise<void> {
  const tokens = Object.entries(THEMES[theme]).map(([name, value]) => `--orca-${name}:${value}`).join(';')
  const script = `${at === undefined ? '' : stopped(at)}${await fakeScript(root)};window.fake=fakeOrca(${JSON.stringify(options)});window.orca=window.fake.orca;${prefs ? `if(!localStorage.length)for(const [k,v] of Object.entries(${JSON.stringify(prefs)}))localStorage.setItem(k,JSON.stringify(v))` : ''}`
  const shell = `<style>:root{${tokens}}</style><script>document.documentElement.classList.add('${theme}');${script}</script>`
  const panel = readFileSync(join(root, 'dashboard/dist/index.html'), 'utf8').replace('<head>', (head) => head + shell)
  await context.route(`${ORIGIN}/**`, (route) => (new URL(route.request().url()).pathname === '/' ? route.fulfill({ contentType: 'text/html', body: panel }) : route.fulfill({ status: 404 })))
}

/** Opens the panel in a page of its own, once it has drawn. */
export async function show(browser: Browser, shown: Shown = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: shown.width ?? 406, height: shown.height ?? 1060 }, deviceScaleFactor: shown.scale ?? 1, reducedMotion: shown.calm ? 'reduce' : 'no-preference', ...(shown.at === undefined ? {} : { timezoneId: 'UTC' }) })
  await serve(context, shown)
  const page = await context.newPage()
  // With the clock stopped nothing is measured, so a busy computer can take as long as it needs.
  page.setDefaultTimeout(shown.at === undefined ? 10_000 : 90_000)
  page.on('pageerror', (error) => console.error('page error:', error))
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && console.error('console:', message.text()))
  await page.goto(ORIGIN)
  return page
}
