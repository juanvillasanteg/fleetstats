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

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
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

export const launch = (): Promise<Browser> => chromium.launch({ executablePath: chromiumPath(), args: ['--headless=new'] })

/** What Orca's own themes set on a frame. */
const THEMES = {
  dark: { background: '#0d0d0d', foreground: '#d3d7cf', 'muted-foreground': '#989a95', border: '#262626', popover: '#171717', destructive: '#ff6568', ring: '#8c8c8c' },
  light: { background: '#ffffff', foreground: '#1c1c1c', 'muted-foreground': '#6b6b6b', border: '#e5e5e5', popover: '#ffffff', destructive: '#dc2626', ring: '#8c8c8c' }
}
export type Theme = keyof typeof THEMES

let fake: Promise<string> | undefined
/** fake-orca.ts as a script for the page: it leaves `fakeOrca` in `window`. */
const fakeScript = (): Promise<string> =>
  (fake ??= build({ stdin: { contents: `import { fakeOrca } from './fake-orca.ts'\nwindow.fakeOrca = fakeOrca`, resolveDir: here('.') }, bundle: true, format: 'iife', write: false }).then(({ outputFiles }) => outputFiles[0]!.text))

export type Shown = FakeOptions & { theme?: Theme; width?: number; height?: number; /** Pixels of the screen for each of the page's. */ scale?: number; calm?: boolean; prefs?: Record<string, unknown> }

/** Serves the panel as an Orca frame would in `context`: its page, with the theme and `window.orca`. */
export async function serve(context: BrowserContext, { theme = 'dark', prefs, width: _w, height: _h, scale: _s, calm: _c, ...options }: Shown): Promise<void> {
  const tokens = Object.entries(THEMES[theme]).map(([name, value]) => `--orca-${name}:${value}`).join(';')
  const script = `${await fakeScript()};window.fake=fakeOrca(${JSON.stringify(options)});window.orca=window.fake.orca;${prefs ? `if(!localStorage.length)for(const [k,v] of Object.entries(${JSON.stringify(prefs)}))localStorage.setItem(k,JSON.stringify(v))` : ''}`
  const shell = `<style>:root{${tokens}}</style><script>document.documentElement.classList.add('${theme}');${script}</script>`
  const panel = readFileSync(here('../dist/index.html'), 'utf8').replace('<head>', (head) => head + shell)
  await context.route(`${ORIGIN}/**`, (route) => (new URL(route.request().url()).pathname === '/' ? route.fulfill({ contentType: 'text/html', body: panel }) : route.fulfill({ status: 404 })))
}

/** Opens the panel in a page of its own, once it has drawn. */
export async function show(browser: Browser, shown: Shown = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: shown.width ?? 406, height: shown.height ?? 1060 }, deviceScaleFactor: shown.scale ?? 1, reducedMotion: shown.calm ? 'reduce' : 'no-preference' })
  await serve(context, shown)
  const page = await context.newPage()
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (error) => console.error('page error:', error))
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && console.error('console:', message.text()))
  await page.goto(ORIGIN)
  return page
}
