// The icon, the cover and the screenshots of the manifest and the README, made with the built panel
// on invented hosts: `npm run media`. Sizes are the ones Orca recommends: 512×512, 1600×1000 and
// 2560×1600.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright-core'
import { launch, show } from './browser.ts'
import type { Scene } from './samples.ts'
import type { Theme } from './themes.ts'

const root = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url))
/** What of the panel is on screen. */
type View = { scene: Scene; host?: string; part?: string }
/** Those of the cover, which stands for FleetStats and has nobody else's logo. */
export const COVER: readonly View[] = [{ scene: 'three' }, { scene: 'three', host: 'linux-amd' }]

const WIDTH = 440
const FONT = 'font-family: Arial, "Liberation Sans", sans-serif'
const PAGES: Record<Theme, { back: string; ink: string; edge: string }> = {
  dark: { back: 'linear-gradient(150deg, #10233b, #0b1120 55%, #0a0f1a)', ink: '#e8edf4', edge: '#ffffff24' },
  light: { back: 'linear-gradient(150deg, #d8ecfb, #eef3f9 55%, #e4eaf2)', ink: '#132033', edge: '#0000001c' }
}

/** The panel as it is in Orca's sidebar; on the cover, without the logos of the systems. */
export async function open(browser: Browser, { scene, host, part }: View, theme: Theme, height: number, isCover = false): Promise<Page> {
  const page = await show(browser, { scene, theme, live: false, calm: true, scale: 2, width: WIDTH, height, prefs: { 'fleetstats:panel': { page: host ?? null, panel: part ? { host, part } : null } } })
  // What the hosts say is all read at once: with the first graph, or program, the rest is there too.
  await page.locator(`[data-layer="${part ? 'part' : host ? 'page' : 'overview'}"]`).locator('.plot path, .program-icon').first().waitFor({ state: 'attached' })
  if (isCover) await page.locator('.system-icon').evaluateAll((all) => all.forEach((logo) => logo.remove()))
  return page
}

/** The same as an image for a page to show. */
async function panel(browser: Browser, view: View, theme: Theme, height: number, isCover?: boolean): Promise<string> {
  const page = await open(browser, view, theme, height, isCover)
  const image = await page.screenshot({ type: 'png' })
  await page.context().close()
  return `<img src="data:image/png;base64,${image.toString('base64')}" style="width:${WIDTH}px;height:${height}px" alt="">`
}

/** A page drawn at `width`×`height`, times `scale`, as a file. */
async function save(browser: Browser, path: string, body: string, theme: Theme, { width, height, scale }: { width: number; height: number; scale: number }): Promise<void> {
  const { back, ink, edge } = PAGES[theme]
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><style>
    * { box-sizing: border-box; margin: 0; }
    body { width: ${width}px; height: ${height}px; overflow: hidden; display: flex; align-items: center; justify-content: center; gap: 40px; background: ${back}; color: ${ink}; ${FONT}; }
    img { flex: none; border-radius: 14px; box-shadow: 0 0 0 1px ${edge}, 0 24px 60px rgb(0 0 0 / .34); }
  </style>${body}`)
  await page.screenshot({ path: root(path) })
  await context.close()
}

const SHOT = { width: 1_600, height: 1_000, scale: 1.6 }
const SHOTS: { name: string; views: View[] }[] = [
  { name: 'fleet', views: [{ scene: 'three' }, { scene: 'three', host: 'linux-amd' }, { scene: 'three', host: 'linux-amd', part: 'cpu' }] },
  { name: 'details', views: [{ scene: 'three', host: 'linux-amd', part: 'memory' }, { scene: 'one', host: 'local', part: 'processes' }, { scene: 'three', host: 'local', part: 'battery' }] }
]

async function cover(browser: Browser, icon: string): Promise<void> {
  const views = await Promise.all(COVER.map((view) => panel(browser, view, 'dark', 860, true)))
  const drawing = /<svg[\s\S]*<\/svg>/.exec(icon)![0].replace('<svg', '<svg width="132" height="132"')
  const words = `<div style="width:440px">${drawing}
    <h1 style="margin:26px 0 14px;font-size:68px;letter-spacing:-.03em">FleetStats</h1>
    <p style="font-size:27px;line-height:38px;opacity:.82">This computer and every host paired with Orca, with the last half hour of each.</p></div>`
  await save(browser, 'media/cover.png', words + views.join(''), 'dark', { width: 1_600, height: 1_000, scale: 1 })
}

async function drawIcon(browser: Browser, icon: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
  await page.setContent(icon)
  writeFileSync(root('media/icon.png'), await page.screenshot({ omitBackground: true }))
  await page.close()
}

// The browser tests look at the cover too, and draw nothing.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = await launch()
  const icon = readFileSync(root('tools/icon.html'), 'utf8')
  await Promise.all([
    drawIcon(browser, icon),
    cover(browser, icon),
    ...SHOTS.flatMap(({ name, views }) =>
      (['dark', 'light'] as const).map(async (theme) => {
        const images = await Promise.all(views.map((view) => panel(browser, view, theme, 900)))
        await save(browser, `media/${name}-${theme}.png`, images.join(''), theme, SHOT)
      })
    )
  ])
  await browser.close()
}
