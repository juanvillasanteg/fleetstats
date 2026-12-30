// The icon, the cover and the screenshots of the manifest and the README, made with the built panel
// on invented hosts: `npm run media`. They are the same each time: the hosts, the hour, the time zone
// and the font, which is Orca's own, never change. Another Chromium may draw a line another way.
//
// All that Orca shows but the icon are lossless WebP, at its highest effort: each picture counts for how much
// is published (.github/size.sh). Chromium writes it too, but with half the effort, and twice as large.
//
// Orca takes six screenshots at most, of 1536 KB each, and a cover of 1024 KB. It recommends 2560×1600
// and 1600×1000, and its directory shows them 426 and 870 px wide: three panels are what can be read there, and
// two hosts on the cover, which is seen the smallest.
//
// `.github/social.png` is what GitHub shows with a link to the repository, and is not published with the plugin.
// Only a person can put it there: Settings, Social preview.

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
/** What of the panel is on screen. The page of a host is higher than a picture, so it
 *  is in two parts: the cards that fit in it, as in any other, and the `rest`. Of a component's panel, a stretch may be
 *  chosen: from where to where in its first graph, as parts of its width. `line`: the host that is in one line. */
type View = { scene: Scene; host?: string; part?: string; rest?: true; stretch?: readonly [number, number]; line?: string }
/** That of the cover, which stands for FleetStats and has nobody else's logo, and the hosts of it that are there. */
export const COVER = { view: { scene: 'desk' } satisfies View, hosts: ['Windows', 'render-box'] }
/** Three hosts that are whole do not fit, and one in a line shows that it can be so. */
const FLEET: View[] = [{ scene: 'desk', line: 'top' }, { scene: 'desk', host: 'linux-amd' }, { scene: 'desk', host: 'linux-amd', rest: true }]
/** They show the dark theme, and one of them the light one too. */
const SHOTS: { name: string; theme: Theme; views: View[] }[] = [
  { name: 'fleet-dark', theme: 'dark', views: FLEET },
  { name: 'fleet-light', theme: 'light', views: FLEET },
  { name: 'details-dark', theme: 'dark', views: [{ scene: 'desk', host: 'local', part: 'cpu', stretch: [0.28, 0.54] }, { scene: 'desk', host: 'local', part: 'battery' }, { scene: 'desk', host: 'local', part: 'network' }] }
]

/** A picture is 1280×800, and a panel as high as fits in it with a margin. */
const [PAGE, PANEL] = [{ width: 1_280, height: 800 }, { width: 392, height: 732 }]
/** Between two cards. */
const GAP = 10
/** Orca's own font, which is not in every computer. */
export const FONT = `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(root('node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'), 'base64')})}`
/** The blue of the icon, or a pale one under the light theme: plain, as the icon is. */
const PAGES: Record<Theme, { back: string; edge: string }> = {
  dark: { back: '#0a84ff', edge: '#ffffff30' },
  light: { back: '#e3f1ff', edge: '#0b1b3418' }
}

/** Which of the panel's screens it is. */
const layerOf = ({ host, part }: View): string => (part ? 'part' : host ? 'page' : 'overview')

/** The panel as it is in Orca's sidebar, in the afternoon; on the cover, without the logos of the systems. */
export async function open(browser: Browser, { scene, host, part, line }: View, theme: Theme, scale: number, isCover = false): Promise<Page> {
  const page = await show(browser, { scene, theme, scale, ...PANEL, live: false, calm: true, clock: 'stopped', zone: 'Etc/GMT-8', css: FONT, prefs: { 'fleetstats:panel': { page: host ?? null, panel: part ? { host, part } : null, turned: line ? [line] : [] } } })
  // What the hosts say is all read at once: with the first graph, or program, the rest is there too.
  await page.locator(`[data-layer="${layerOf({ scene, host, part })}"]`).locator('.plot path, .program-icon').first().waitFor({ state: 'attached' })
  await page.clock.runFor(2_000)
  await page.evaluate(() => document.fonts.ready)
  if (isCover) await page.locator('.system-icon').evaluateAll((all) => all.forEach((logo) => logo.remove()))
  return page
}

/** Chooses a stretch as a person does, and takes the mouse away. */
async function choose(page: Page, [from, to]: readonly [number, number]): Promise<void> {
  const { x, y, width, height } = (await page.locator('[data-layer="part"] .plot').first().boundingBox())!
  await page.mouse.move(x + from * width, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + to * width, y + height / 2, { steps: 8 })
  await page.mouse.up()
  await page.mouse.move(0, 0)
  await page.clock.runFor(1_000)
}

const imageOf = (png: Buffer): string => `data:image/png;base64,${png.toString('base64')}`

/** The same as an image for a page to show, with as many pixels as there will be in the picture. */
async function panel(browser: Browser, view: View, theme: Theme, scale: number): Promise<string> {
  const page = await open(browser, view, theme, scale)
  if (view.stretch) await choose(page, view.stretch)
  if (view.rest) await page.setViewportSize({ width: PANEL.width, height: 3 * PANEL.height })
  // A card that does not fit whole is left out, for nothing to be cut.
  const { over, end } = await page.locator(`[data-layer="${layerOf(view)}"] .card`).evaluateAll((all, [height, rest]) => {
    const boxes = all.map((card) => ({ card, ...card.getBoundingClientRect().toJSON() as DOMRect }))
    const out = boxes.filter(({ bottom }) => bottom > height)
    if (!rest) for (const { card } of out) card.style.visibility = 'hidden'
    return { over: Math.min(...out.map(({ top }) => top)), end: Math.max(...boxes.map(({ bottom }) => bottom)) }
  }, [PANEL.height, view.rest] as const)
  const clip = { x: 0, y: view.rest ? over - GAP : 0, ...PANEL }
  if (view.rest && !(end <= clip.y + PANEL.height)) throw new Error(`the page of ${view.host} is not in two parts`)
  const image = await page.screenshot({ type: 'png', clip })
  await page.context().close()
  return `<img class="panel" src="${imageOf(image)}" alt="">`
}

/** What a PNG has in each pixel, as the browser reads it. */
export async function pixelsOf(page: Page, png: Buffer): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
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
  return { width, height, data: new Uint8ClampedArray(Buffer.from(pixels, 'base64')) }
}

/** A PNG as lossless WebP. Its pixels have nothing see-through, and none changes. */
async function webp(page: Page, png: Buffer): Promise<Buffer> {
  return Buffer.from(await encode({ ...(await pixelsOf(page, png)), colorSpace: 'srgb' } as ImageData, { lossless: 1, quality: 100, method: 6 }))
}

/** A page as a picture of so many pixels for each of its own. */
async function draw(browser: Browser, body: string, style: string, scale: number, viewport = PAGE, as = (_page: Page, png: Buffer): Buffer | Promise<Buffer> => png): Promise<Buffer> {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><style>
    ${FONT}
    * { box-sizing: border-box; margin: 0; }
    body { position: relative; height: 100vh; overflow: hidden; font-family: Geist; }
    img, svg { display: block; }
    h1 { line-height: 1; letter-spacing: -.05em; }
    p { font-weight: 500; line-height: 1.17; letter-spacing: -.02em; }
    ${style}
  </style>${body}`)
  await page.evaluate(() => document.fonts.ready)
  const picture = await as(page, await page.screenshot())
  await context.close()
  return picture
}

/** One of those that Orca takes, if it is no larger than it does. */
async function save(browser: Browser, path: string, body: string, theme: Theme, scale: number, most: number): Promise<void> {
  const { back, edge } = PAGES[theme]
  const picture = await draw(browser, body, `
    body { display: flex; align-items: center; justify-content: center; gap: 24px; background: ${back}; }
    .panel { flex: none; width: ${PANEL.width}px; height: ${PANEL.height}px; border-radius: 14px; box-shadow: 0 0 0 1px ${edge}; }`, scale, PAGE, webp)
  const size = picture.length / 1024
  if (size > most) throw new Error(`${path} has ${Math.round(size)} KB, and Orca takes ${most}`)
  writeFileSync(root(path), picture)
}

/** What the icon draws, in the order it does: the fin, the water and the pulse. */
const partsOf = (icon: string): string[] => [...icon.matchAll(/<path[^>]*>/g)].map(([path]) => path)

async function cover(browser: Browser, icon: string): Promise<void> {
  const [scale, width] = [1_600 / PAGE.width, 500]
  // As many pixels as there will be in the picture, here too: a card is as wide as the panel but for its sides.
  const card = PANEL.width - 2 * GAP
  const page = await open(browser, COVER.view, 'dark', (scale * width) / card, true)
  // With room for all of them, for each card to be there whole.
  await page.setViewportSize({ width: PANEL.width, height: 3 * PANEL.height })
  await page.clock.runFor(1_000)
  const cards = await Promise.all(COVER.hosts.map((name) => page.locator('[data-layer="overview"] .card', { hasText: name }).screenshot({ type: 'png' })))
  await page.context().close()
  const [fin, , pulse] = partsOf(icon)
  const words = `<div style="flex:1;padding-left:61px;color:#fff"><svg width="176" height="157" viewBox="60 60 392 350">${fin}${pulse}</svg>
    <h1 style="margin:21px 0;font-size:126px">FleetStats</h1>
    <p style="font-size:46px">Every computer<br>in your Orca,<br>in one panel.</p></div>`
  // The corners of a card have what is behind it in the panel: they are cut a little more.
  const images = cards.map((png) => `<img src="${imageOf(png)}" alt="" style="width:${width}px;border-radius:23px">`)
  await save(browser, 'media/cover.webp', `${words}<div style="display:grid;gap:20px;padding-right:58px">${images.join('')}</div>`, 'dark', scale, 1_024)
}

/** The bars of a graph as the sea, and the fin of the icon out of it. */
async function social(browser: Browser, icon: string): Promise<void> {
  const { width, height } = { width: 1_280, height: 640 }
  const [deep, each, bar] = ['#071024', 40, 32]
  const from = { x: 690, y: -8, scale: 1.5 }
  const middle = from.x + 236 * from.scale
  const tops = Array.from({ length: width / each + 1 }, (_, i) => height - 0.64 * (262 + 62 * Math.sin(i / 3.1) + 46 * Math.sin(i / 1.35 + 1) + 125 * Math.exp(-((i - middle / each) ** 2) / 60)))
  const box = (x: number, y: number, wide: number, more: string): string => `<rect x="${x}" y="${y.toFixed(1)}" width="${wide}" height="${height}" ${more}/>`
  // Between two bars nothing of the fin is seen under the top of the lower one.
  const water = tops.slice(1).map((top, i) => box((i + 1) * each - 6, Math.max(top, tops[i]!) + 5, 12, `fill="${deep}"`))
  const bars = tops.map((top, i) => box(i * each + 4, top, bar, 'rx="8" fill="url(#sea)"') + box(i * each + 4, height - (height - top) * 0.42, bar, 'fill="#0b2f9e" fill-opacity=".45"'))
  const body = `<svg width="${width}" height="${height}" style="position:absolute;inset:0">
      <defs><linearGradient id="sea" gradientUnits="userSpaceOnUse" x1="0" y1="${height * 0.56}" x2="0" y2="${height}"><stop offset="0" stop-color="#35e0f2"/><stop offset=".55" stop-color="#1b86f5"/><stop offset="1" stop-color="#1b43c9"/></linearGradient></defs>
      <g transform="translate(${from.x} ${from.y}) scale(${from.scale})">${partsOf(icon)[0]!.replace(/fill="[^"]*"/, 'fill="#eef9ff"')}</g>${water.join('')}${bars.join('')}
    </svg>
    <div style="position:absolute;left:72px;top:64px"><h1 style="font-size:128px">FleetStats</h1><p style="margin-top:20px;font-size:40px;color:#bfe6ff">Every computer in your Orca,<br>in one panel.</p></div>`
  writeFileSync(root('.github/social.png'), await draw(browser, body, `body { background: linear-gradient(180deg, #0a1730, ${deep} 60%); color: #fff; }`, 1, { width, height }))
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
    social(browser, icon),
    ...SHOTS.map(async ({ name, theme, views }) => {
      const images = await Promise.all(views.map((view) => panel(browser, view, theme, 2)))
      await save(browser, `media/${name}.webp`, images.join(''), theme, 2, 1_536)
    })
  ])
  await browser.close()
}
