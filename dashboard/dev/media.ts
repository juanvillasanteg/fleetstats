// The icon, the cover and the screenshots of the manifest and the README, made with the built panel
// on invented hosts: `npm run media`. They are the same each time: the hosts, the hour, the time zone
// and the font, which is Orca's own, never change. Another Chromium may draw a line another way.
//
// All but the icon are lossless WebP, at its highest effort: each picture counts for how much
// is published (.github/size.sh). Chromium writes it too, but with half the effort, and twice as large.
//
// Orca takes six screenshots at most, of 1536 KB each, and a cover of 1024 KB. It recommends 2560×1600
// and 1600×1000, and its directory shows them 426 and 870 px wide: three panels are what can be read there.

// The types of the encoder name these, and do not ask for them.
/// <reference path="../../node_modules/@jsquash/webp/emscripten-types.d.ts" />
import encode, { init } from '@jsquash/webp/encode.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Browser, Page } from 'playwright-core'
import { launch, show } from './browser.ts'
import type { Scene } from './samples.ts'
import type { Theme } from './themes.ts'

const root = (path: string): string => fileURLToPath(new URL(`../../${path}`, import.meta.url))
/** What of the panel is on screen, and what a person has chosen in it. */
type View = { scene: Scene; host?: string; part?: string; prefs?: Record<string, unknown> }
/** Those of the cover, which stands for FleetStats and has nobody else's logo. */
export const COVER: readonly View[] = [{ scene: 'desk' }, { scene: 'desk', host: 'linux-amd' }]
const FLEET: View[] = [{ scene: 'desk' }, { scene: 'desk', host: 'linux-amd' }, { scene: 'desk', host: 'linux-amd', part: 'cpu' }]
/** They show the dark theme, and one of them the light one too. */
const SHOTS: { name: string; theme: Theme; views: View[] }[] = [
  { name: 'fleet-dark', theme: 'dark', views: FLEET },
  { name: 'fleet-light', theme: 'light', views: FLEET },
  { name: 'details-dark', theme: 'dark', views: [{ scene: 'desk', host: 'local', part: 'battery' }, { scene: 'desk', host: 'local', part: 'network' }, { scene: 'desk', host: 'linux-amd', part: 'memory' }] },
  { name: 'styles-dark', theme: 'dark', views: [{ scene: 'desk', prefs: { style: 'lines', colors: 'vivid' } }, { scene: 'desk', prefs: { style: 'pixels', colors: 'heatmap' } }, { scene: 'desk', prefs: { minutes: 360, colors: 'cool' } }] }
]

/** A picture is 1280×800, and a panel as high as three hosts need. */
const [PAGE, PANEL] = [{ width: 1_280, height: 800 }, { width: 392, height: 752 }]
/** Orca's own font, which is not in every computer. */
export const FONT = `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(root('node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'), 'base64')})}`
/** From top to bottom, and with no shadows: at an angle, or under a shadow, a gradient takes as much as the panels. */
const PAGES: Record<Theme, { back: string; ink: string; edge: string }> = {
  dark: { back: 'linear-gradient(180deg, #10233b, #0b1120 55%, #0a0f1a)', ink: '#e8edf4', edge: '#ffffff24' },
  light: { back: 'linear-gradient(180deg, #d8ecfb, #eef3f9 55%, #e4eaf2)', ink: '#132033', edge: '#0000001c' }
}

/** The panel as it is in Orca's sidebar, in the afternoon; on the cover, without the logos of the systems. */
export async function open(browser: Browser, { scene, host, part, prefs }: View, theme: Theme, scale: number, isCover = false): Promise<Page> {
  const page = await show(browser, { scene, theme, scale, ...PANEL, live: false, calm: true, clock: 'stopped', zone: 'Etc/GMT-8', css: FONT, prefs: { 'fleetstats:panel': { ...prefs, page: host ?? null, panel: part ? { host, part } : null } } })
  // What the hosts say is all read at once: with the first graph, or program, the rest is there too.
  await page.locator(`[data-layer="${part ? 'part' : host ? 'page' : 'overview'}"]`).locator('.plot path, .program-icon').first().waitFor({ state: 'attached' })
  await page.clock.runFor(2_000)
  await page.evaluate(() => document.fonts.ready)
  if (isCover) await page.locator('.system-icon').evaluateAll((all) => all.forEach((logo) => logo.remove()))
  return page
}

/** The same as an image for a page to show, with as many pixels as there will be in the picture. */
async function panel(browser: Browser, view: View, theme: Theme, scale: number, isCover?: boolean): Promise<string> {
  const page = await open(browser, view, theme, scale, isCover)
  const image = await page.screenshot({ type: 'png' })
  await page.context().close()
  return `<img src="data:image/png;base64,${image.toString('base64')}" alt="">`
}

/** A PNG as lossless WebP. The browser reads its pixels, which have nothing see-through, and none changes. */
async function webp(page: Page, png: Buffer): Promise<Buffer> {
  const { width, height, pixels } = await page.evaluate(async (source) => {
    const image = await createImageBitmap(await (await fetch(source)).blob())
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    canvas.drawImage(image, 0, 0)
    const { width, height, data } = canvas.getImageData(0, 0, image.width, image.height)
    const text = new FileReader()
    text.readAsDataURL(new Blob([data]))
    await new Promise((done) => (text.onload = done))
    return { width, height, pixels: String(text.result).split(',')[1]! }
  }, `data:image/png;base64,${png.toString('base64')}`)
  const data = new Uint8ClampedArray(Buffer.from(pixels, 'base64'))
  return Buffer.from(await encode({ width, height, data, colorSpace: 'srgb' } as ImageData, { lossless: 1, quality: 100, method: 6 }))
}

/** A page as a file of so many pixels for each of its own, and no larger than Orca takes. */
async function save(browser: Browser, path: string, body: string, theme: Theme, scale: number, most: number): Promise<void> {
  const { back, ink, edge } = PAGES[theme]
  const context = await browser.newContext({ viewport: PAGE, deviceScaleFactor: scale })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><style>
    ${FONT}
    * { box-sizing: border-box; margin: 0; }
    body { height: 100vh; overflow: hidden; display: flex; align-items: center; justify-content: center; gap: 28px; background: ${back}; color: ${ink}; font-family: Geist; }
    img { flex: none; width: ${PANEL.width}px; height: ${PANEL.height}px; border-radius: 14px; box-shadow: 0 0 0 1px ${edge}; }
  </style>${body}`)
  await page.evaluate(() => document.fonts.ready)
  const picture = await webp(page, await page.screenshot())
  await context.close()
  const size = picture.length / 1024
  if (size > most) throw new Error(`${path} has ${Math.round(size)} KB, and Orca takes ${most}`)
  writeFileSync(root(path), picture)
}

async function cover(browser: Browser, icon: string): Promise<void> {
  const scale = 1_600 / PAGE.width
  const views = await Promise.all(COVER.map((view) => panel(browser, view, 'dark', scale, true)))
  const drawing = /<svg[\s\S]*<\/svg>/.exec(icon)![0].replace('<svg', '<svg width="112" height="112"')
  const words = `<div style="width:${PANEL.width}px;padding:0 24px 0 28px">${drawing}
    <h1 style="margin:24px 0 14px;font-size:60px;letter-spacing:-.035em">FleetStats</h1>
    <p style="font-size:26px;line-height:35px;opacity:.9;text-wrap:balance">How this computer and every host in your Orca are doing.</p>
    <p style="margin-top:18px;font-size:17px;line-height:26px;opacity:.6">CPU, memory, GPU, temperatures, power, network, disks, battery and processes.</p></div>`
  await save(browser, 'media/cover.webp', words + views.join(''), 'dark', scale, 1_024)
}

async function drawIcon(browser: Browser, icon: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } })
  await page.setContent(icon)
  writeFileSync(root('media/icon.png'), await page.screenshot({ omitBackground: true }))
  await page.close()
}

// The browser tests look at the cover too, and draw nothing.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // By itself it would ask for this over the network, as in a page.
  await init({ wasmBinary: readFileSync(root('node_modules/@jsquash/webp/codec/enc/webp_enc_simd.wasm')) } as object)
  const browser = await launch()
  const icon = readFileSync(root('tools/icon.html'), 'utf8')
  await Promise.all([
    drawIcon(browser, icon),
    cover(browser, icon),
    ...SHOTS.map(async ({ name, theme, views }) => {
      const images = await Promise.all(views.map((view) => panel(browser, view, theme, 2)))
      await save(browser, `media/${name}.webp`, images.join(''), theme, 2, 1_536)
    })
  ])
  await browser.close()
}
