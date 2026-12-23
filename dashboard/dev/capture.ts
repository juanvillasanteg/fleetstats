// How to get an image of a screen that is the same each time it is taken: the clock is stopped, nothing
// moves, and it is taken once nothing changes any more and not after some time, which a busy computer
// needs more of. For compare.ts and shoot.ts.
import { availableParallelism } from 'node:os'
import type { Browser, Page } from 'playwright-core'
import { HEIGHTS } from './address.ts'
import { launch, ORIGIN, ROOT, serve } from './browser.ts'
import { nameOf, NOW, type Screen, type Step } from './screens.ts'
import { dress, THEMES } from './themes.ts'
import { watch, type Watched } from './unseen.ts'

/** Chromium draws a page in tiles, and a curve on the edge of two comes out a little different: what
 *  is only lower down would look changed. Up to this height there is one tile. */
const TALLEST = 4_096
/** And when something changes it draws again only that part of the tile, with the same at its edges:
 *  how much it is depends on how busy the computer is. */
const STEADY = [`--max-untiled-layer-width=${TALLEST}`, `--max-untiled-layer-height=${TALLEST}`, '--disable-partial-raster']
/** What is in front, and the only thing that can be used. */
const FRONT = '[data-layer]:not([inert])'

/** Does `work` with each of `all`, several at once, and gives what comes of each in the same order. A
 *  browser draws its pages one after another, so more of them are faster than more pages. */
export async function inBrowsers<T, R>(all: readonly T[], work: (one: T, browser: Browser) => Promise<R>): Promise<R[]> {
  const enough = Math.min(Math.floor(availableParallelism() / 4), Math.ceil(all.length / 3))
  const browsers = await Promise.all(Array.from({ length: Math.max(1, enough) }, () => launch(...STEADY)))
  try {
    const out: R[] = []
    let next = 0
    await Promise.all([...browsers, ...browsers, ...browsers].map(async (browser) => {
      for (let i = next++; i < all.length; i = next++) out[i] = await work(all[i]!, browser)
    }))
    return out
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()))
  }
}

/** Waits until nothing changes. What is drawn knows its size only after a frame, and a list grows
 *  with the next one, so it is a few of them in a row with nothing new. */
const still = (page: Page): Promise<void> =>
  page.evaluate(() =>
    new Promise<void>((resolve, reject) => {
      let [frames, quiet] = [0, 0]
      const watcher = new MutationObserver(() => (quiet = 0))
      watcher.observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
      requestAnimationFrame(function next() {
        frames += 1
        quiet += 1
        if (quiet <= 3 && frames <= 600) return void requestAnimationFrame(next)
        watcher.disconnect()
        if (quiet > 3) resolve()
        else reject(new Error('it never stops changing, even with the clock stopped'))
      })
    })
  )

/** What came of looking at a screen. */
export type Taken = {
  /** One for each of its shots; null when it was not reached. */
  images: Buffer[] | null
  /** What was not there on the way to it. */
  missing: string | null
  /** Why it cannot be trusted: an exception, nothing to see in it, or that it never ends. */
  wrong: string | null
}

/** Whether every pixel of an image is the same. Only a small file can be, so few are looked into. */
const isBlank = async (page: Page, image: Buffer): Promise<boolean> =>
  image.length < 6_000 && page.evaluate(async (file) => {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(file), (letter) => letter.charCodeAt(0))]))
    const context = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height }).getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const pixels = new Uint32Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer)
    return pixels.every((pixel) => pixel === pixels[0])
  }, image.toString('base64'))

/** Goes where a step says; what is not there, or null. */
async function take(page: Page, { on, key, write, point, scroll, drag }: Step): Promise<string | null> {
  const what = page.locator(`${FRONT} ${on}`).first()
  // Playwright would wait for it, and there is nothing to wait for.
  if (!(await what.isVisible())) return on
  if (write !== undefined) await what.fill(write)
  else if (key) await what.press(key)
  else if (scroll !== undefined) {
    // The rest of a list comes as its end gets near.
    for (let before = -1, top = 0; top !== before; ) {
      before = top
      top = await what.evaluate((list, to) => ((list.scrollTop = to), list.scrollTop), scroll)
      await still(page)
    }
  } else if (point || drag) {
    await what.hover()
    if (drag) {
      const { x, y } = (await what.boundingBox())!
      await page.mouse.down()
      await page.mouse.move(x + 40, y + 20 + drag, { steps: 4 })
    }
  } else {
    await what.click()
    await page.mouse.move(0, 0)
  }
  return null
}

/** Looks at a screen in a version of the panel, with its own hosts or with those of another. */
export async function capture(browser: Browser, screen: Screen, { panel = ROOT, hosts = panel, watched }: { panel?: string; hosts?: string; watched?: Watched } = {}): Promise<Taken> {
  const { scene, prefs = {}, broken, said, steps = [], needs, shots, height = HEIGHTS[0], cut } = screen
  const context = await browser.newContext({ viewport: { width: shots[0]!.width, height }, reducedMotion: 'reduce', timezoneId: 'UTC' })
  const wrong: string[] = []
  const missing = (what: string): Taken => ({ images: null, missing: `there is no ${what}`, wrong: wrong[0] ?? null })
  try {
    await serve(context, { theme: shots[0]!.theme, panel, hosts, scene, broken, said, at: NOW, prefs: { 'fleetstats:panel': prefs } })
    const page = await context.newPage()
    page.setDefaultTimeout(60_000)
    page.on('pageerror', (error) => wrong.push(String(error)))
    page.on('console', (message) => message.type() === 'error' && wrong.push(message.text().split('\n')[0]!))
    const note = watched && (await watch(page, watched))
    await page.goto(ORIGIN)
    await still(page)

    /** Makes it as high as it takes to see it whole. */
    const whole = async (): Promise<void> => {
      const list = page.locator(`${FRONT} .scroll`)
      if (cut || !(await list.count())) return
      const { width, height } = page.viewportSize()!
      const tall = height + (await list.evaluate((list) => list.scrollHeight - list.clientHeight))
      if (tall > TALLEST) throw new Error(`it is ${tall} px high, and only ${TALLEST} can be captured`)
      if (tall === height) return
      await page.setViewportSize({ width, height: tall })
      await still(page)
    }
    if (steps.length) await whole()
    for (const step of steps) {
      const lost = await take(page, step)
      if (lost) return missing(lost)
      await still(page)
    }
    if (!(await page.locator(needs).first().isVisible())) return missing(needs)

    const images: Buffer[] = []
    for (const [i, { width, theme }] of shots.entries()) {
      // It starts as the first one.
      if (i > 0) {
        await page.evaluate(dress, [theme, THEMES[theme]] as const)
        if (width !== page.viewportSize()!.width) await page.setViewportSize({ width, height })
        await still(page)
      }
      await whole()
      images.push(await page.screenshot({ animations: 'disabled' }))
    }
    await note?.()
    for (const [i, image] of images.entries()) if (await isBlank(page, image)) wrong.push(`it is empty at ${nameOf(shots[i]!)}`)
    return { images, missing: null, wrong: wrong[0] ?? null }
  } catch (error) {
    return { images: null, missing: null, wrong: wrong[0] ?? String(error).split('\n')[0]!.replace(/^(page\.evaluate: )?(Error: )+/, '') }
  } finally {
    await context.close()
  }
}
