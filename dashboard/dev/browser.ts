// The built panel (dist/index.html, the file Orca loads) in a real Chromium, with a stand-in for
// Orca (fake-orca.ts) where its frame would put `window.orca`. For the browser tests and the
// captures. Chromium is Playwright's, or the one in the CHROMIUM variable.
import { build } from 'esbuild'
import { readdirSync, readFileSync } from 'node:fs'
import { availableParallelism, homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from 'playwright-core'
import type { FakeOptions } from './fake-orca.ts'
import { turnedIn } from './samples.ts'
import { THEMES, type Theme } from './themes.ts'

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url))
export const ORIGIN = 'http://panel.test'
/** What the panel keeps its choices as. */
export const PREFS = 'fleetstats:panel'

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

let fake: Promise<string> | undefined
/** fake-orca.ts as a script for the page: it leaves `fakeOrca` in `window`. */
const fakeScript = (): Promise<string> =>
  (fake ??= build({ stdin: { contents: `import { fakeOrca } from './fake-orca.ts'\nwindow.fakeOrca = fakeOrca`, resolveDir: here('.') }, bundle: true, format: 'iife', write: false }).then(({ outputFiles }) => outputFiles[0]!.text))

export type Shown = FakeOptions & { theme?: Theme; width?: number; height?: number; /** Pixels of the screen for each of the page's. */ scale?: number; calm?: boolean; /** The page's clock can be moved on: `page.clock`. Stopped, it only goes on so, from before the page opens. */ clock?: boolean | 'stopped'; /** The time zone it is in, when it is not that of this computer. */ zone?: string; /** Styles that it has from the start. */ css?: string; prefs?: Record<string, unknown> }

/** Serves the panel as an Orca frame would in `context`: its page, with the theme and `window.orca`. With another
 *  `origin`, for there to be several in a page, each with its own hosts and settings. */
export async function serve(context: BrowserContext, { theme = 'dark', prefs, width: _w, height: _h, scale: _s, calm: _c, clock: _k, zone: _z, css = '', ...options }: Shown, origin = ORIGIN): Promise<void> {
  const tokens = Object.entries(THEMES[theme]).map(([name, value]) => `--orca-${name}:${value}`).join(';')
  const turned = turnedIn(options.scene ?? 'three')
  const kept = turned.length ? { ...prefs, [PREFS]: { turned, ...(prefs?.[PREFS] as object | undefined) } } : prefs
  const script = `${await fakeScript()};window.fake=fakeOrca(${JSON.stringify(options)});window.orca=window.fake.orca;${kept ? `if(!localStorage.length)for(const [k,v] of Object.entries(${JSON.stringify(kept)}))localStorage.setItem(k,JSON.stringify(v))` : ''}`
  const shell = `<style>${css}:root{${tokens}}</style><script>document.documentElement.classList.add('${theme}');${script}</script>`
  const panel = readFileSync(here('../dist/index.html'), 'utf8').replace('<head>', (head) => head + shell)
  await context.route(`${origin}/**`, (route) => (new URL(route.request().url()).pathname === '/' ? route.fulfill({ contentType: 'text/html', body: panel }) : route.fulfill({ status: 404 })))
}

/** When a page whose clock can be moved on starts, whatever the time is: just after the start of an even
 *  minute, so that the graphs do not move on by a bar until a minute later, or two the narrow ones. */
const START = Date.UTC(2027, 0, 15, 8, 0, 1)

/** Opens the panel in a page of its own, once it has drawn. */
export async function show(browser: Browser, shown: Shown = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: shown.width ?? 406, height: shown.height ?? 1060 }, deviceScaleFactor: shown.scale ?? 1, reducedMotion: shown.calm ? 'reduce' : 'no-preference', ...(shown.zone && { timezoneId: shown.zone }) })
  await serve(context, shown)
  const page = await context.newPage()
  // Only what is broken takes this long, or a very busy computer to open a page.
  page.setDefaultTimeout(30_000)
  page.on('pageerror', (error) => console.error('page error:', error))
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && console.error('console:', message.text()))
  if (shown.clock) await page.clock.install({ time: START })
  // Further on than it can have gone by itself since then.
  if (shown.clock === 'stopped') await page.clock.pauseAt(START + 10_000)
  await page.goto(ORIGIN)
  return page
}

/** Until all that goes by the size of something has heard of it, as a graph, which is drawn then: a moment after what is
 *  written around it. One that begins to look is told at once, with the others and after them. */
export const measured = (page: Page | Frame): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => new ResizeObserver((_, own) => (own.disconnect(), resolve())).observe(document.body)))

/** Gives the page another size, and waits for that. It is a frame later: what is under the pointer can still move away
 *  from it. */
export async function resize(page: Page, width: number, height = 900): Promise<void> {
  await page.setViewportSize({ width, height })
  await measured(page)
}
