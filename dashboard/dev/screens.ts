// Every screen of the panel, and how to get an image of one that is the same each time it is taken:
// the clock is stopped, nothing moves, and it is taken once nothing changes any more and not after
// some time, which a busy computer needs more of. For compare.ts and shoot.ts.
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Browser, Page } from 'playwright-core'
import { COLORS, DEFAULTS, MINUTES, RATES, STYLES, type Prefs } from '../src/data/prefs.ts'
import type { Part } from '../src/model/host.ts'
import { SCALES, SORTS } from '../src/model/processes.ts'
import { HEIGHTS } from './address.ts'
import { launch, ROOT, show } from './browser.ts'
import type { FakeOptions } from './fake-orca.ts'
import type { Scene } from './samples.ts'
import { dress, THEMES, type Theme } from './themes.ts'

export type Screen = {
  /** scene, scene/host or scene/host/part, and what is particular about it. */
  name: string
  scene: Scene
  prefs?: Partial<Prefs>
  broken?: FakeOptions['broken']
  /** What is pressed to get there: with the mouse, or with a key. */
  press?: { on: string; key?: string }[]
  /** What it cannot do without: a version of the panel where this is missing does not have it. */
  needs?: string
  /** It can be in no version at all, as not every host has every component. Any other cannot: what
   *  leads to it has changed, and it would never be looked at again. */
  maybe?: true
  /** The least height it is given. */
  height?: number
  /** It is a list that goes on and on, all the same: only how it starts. */
  endless?: true
}
export type Shot = { width: number; theme: Theme }
/** How each screen is taken. In this order the size changes only once. */
export const SHOTS: readonly Shot[] = [{ width: 406, theme: 'dark' }, { width: 406, theme: 'light' }, { width: 300, theme: 'light' }, { width: 300, theme: 'dark' }]

/** In the middle of a stretch of every graph, so that its last bar is not one of a kind. */
const NOW = Date.UTC(2026, 0, 15, 10, 23, 41)
/** Chromium draws a page in tiles, and a curve that is on the edge of two comes out a little
 *  different: what is only lower down would look changed. Up to this height there is one tile. */
const TALLEST = 4_096
const ONE_TILE = ['width', 'height'].map((side) => `--max-untiled-layer-${side}=${TALLEST}`)
/** What is seen of a list that goes on and on. */
const START = 1_500

/** The screens a version of the panel has, by name. Its invented hosts, its components and its words
 *  are its own; what else there is to look at is said here for all of them. */
export async function screensOf(root = ROOT): Promise<Map<string, Screen>> {
  const from = <T>(path: string): Promise<T> => import(pathToFileURL(join(root, 'dashboard', path)).href)
  const [{ SCENES }, { PARTS }, { en }] = await Promise.all([from<typeof import('./samples.ts')>('dev/samples.ts'), from<typeof import('../src/model/host.ts')>('src/model/host.ts'), from<typeof import('../src/text/en.ts')>('src/text/en.ts')])
  const page = (scene: Scene, host: string): Screen => ({ name: `${scene}/${host}`, scene, prefs: { page: host }, needs: '[data-layer="page"]' })
  const part = (scene: Scene, host: string, part: Part): Screen => ({ name: `${scene}/${host}/${part}`, scene, prefs: { page: host, panel: { host, part } }, needs: '[data-layer="part"] nav [aria-current]', ...(part === 'processes' ? { endless: true } : {}) })
  const but = (screen: Screen, how: string, change: Partial<Screen>): Screen => ({ ...screen, ...change, name: `${screen.name} ${how}`, prefs: { ...screen.prefs, ...change.prefs } })
  const button = (text: keyof typeof en): { on: string } => ({ on: `button:is([aria-label="${en[text]}"], :has-text("${en[text]}"))` })

  // `full` is for measuring, and the hosts of `ten` are in the others. One host is in several, and
  // is looked at once.
  const scenes = (Object.keys(SCENES) as Scene[]).filter((scene) => scene !== 'full')
  const seen = new Set<string>()
  const hosts = scenes.filter((scene) => scene !== 'ten').flatMap((scene) => SCENES[scene](NOW).map((host) => ({ scene, id: host.id, all: JSON.stringify(host) }))).filter(({ all }) => !seen.has(all) && seen.add(all))
  // What the components of a host that has not been read for long look like, `started` shows.
  const long = hosts.filter(({ scene }) => scene !== 'restarted')

  const [overview, host, cpu, processes] = [{ name: 'three', scene: 'three' as Scene }, page('three', 'linux-amd'), part('three', 'linux-amd', 'cpu'), part('three', 'linux-amd', 'processes')]
  const settings = but(overview, 'settings', { press: [button('menu.options'), button('menu.settings')] })
  /** One of each component. */
  const panels = PARTS.map((one) => part('three', one === 'battery' ? 'local' : 'linux-amd', one))
  // What a person can choose, and where it is seen. The type asks for any setting that is new.
  const choices: { [name in Exclude<keyof Prefs, 'page' | 'panel'>]: [values: readonly Prefs[name][], on: Screen[]] } = {
    style: [STYLES, [overview, host, ...panels, settings]],
    colors: [COLORS, [overview, host, ...panels, settings]],
    rate: [RATES, [settings]],
    minutes: [MINUTES, [overview, host, cpu]],
    scale: [SCALES, [host, processes]],
    sort: [SORTS, [processes]],
    order: [[['linux-amd', 'local', 'wsl']], [but(overview, 'options', { press: [button('menu.options')] })]]
  }
  const chosen = (Object.keys(choices) as (keyof typeof choices)[]).flatMap((name) => {
    const [values, on] = choices[name]
    return values.filter((value) => value !== DEFAULTS[name]).flatMap((value) => on.map((screen) => but(screen, `${name}=${value}`, { prefs: { [name]: value } })))
  })
  const both = STYLES.filter((style) => style !== DEFAULTS.style).flatMap((style) => COLORS.filter((colors) => colors !== DEFAULTS.colors).map((colors) => ({ style, colors })))

  const all: Screen[] = [
    ...scenes.map((scene) => ({ name: scene, scene })),
    ...hosts.map(({ scene, id }) => page(scene, id)),
    ...long.flatMap(({ scene, id }) => PARTS.map((one): Screen => ({ ...part(scene, id, one), maybe: true }))),
    but(overview, 'with height to spare', { height: 1_060 }),
    but(overview, 'without an answer', { broken: 'silent' }),
    but(overview, 'with an error', { broken: 'error' }),
    but(overview, 'options', { press: [button('menu.options')] }),
    settings,
    but(host, 'options', { press: [button('menu.options')] }),
    but(page('three', 'local'), 'hosts', { press: [button('menu.host')] }),
    ...[overview, host].map((screen) => but(screen, 'paused', { press: [button('menu.options'), button('menu.pause')] })),
    but(part('three', 'wsl', 'gpu'), 'gone', { needs: '[data-layer="part"]' }),
    but(cpu, 'over the overview', { prefs: { page: null } }),
    ...[overview, host, cpu].map((screen) => but(screen, 'read at one moment', { press: [{ on: '.plot', key: 'ArrowLeft' }] })),
    but(processes, 'open', { press: [{ on: 'tr[data-pid] .name' }] }),
    ...chosen,
    ...both.flatMap(({ style, colors }) => [overview, host].map((screen) => but(screen, `style=${style} colors=${colors}`, { prefs: { style, colors } })))
  ]
  return new Map(all.map((screen) => [screen.name, screen]))
}

/** The names with one of `parts` in them, or all when there are none to look for. */
export function named(names: Iterable<string>, parts: readonly string[]): string[] {
  const found = [...names].filter((name) => !parts.length || parts.some((part) => name.includes(part)))
  if (!found.length) throw new Error(`No screen has ${parts.join(' or ')} in its name`)
  return found
}

/** What an image of a screen is called as a file, or the screen in an address. */
export const fileOf = (screen: string, shot?: Shot): string => screen.replace(/[^\w-]+/g, '.') + (shot ? `-${shot.width}-${shot.theme}.png` : '')

/** Does `work` with each of `all`, several at once, and gives what comes of each in the same order. A
 *  browser draws its pages one after another, so more of them are faster than more pages. */
export async function inBrowsers<T, R>(all: readonly T[], work: (one: T, browser: Browser) => Promise<R>): Promise<R[]> {
  const enough = Math.min(Math.floor(availableParallelism() / 4), Math.ceil(all.length / 3))
  const browsers = await Promise.all(Array.from({ length: Math.max(1, enough) }, () => launch(...ONE_TILE)))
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
const still = (page: Page, name: string): Promise<void> =>
  page.evaluate(
    (name) =>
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
          else reject(new Error(`${name} never stops changing, even with the clock stopped`))
        })
      }),
    name
  )

/** The images of a screen, one for each of SHOTS, or null when this version does not have it. */
export async function capture(browser: Browser, { name, scene, prefs = {}, broken, press = [], needs, height = HEIGHTS[0], endless }: Screen, root = ROOT): Promise<Buffer[] | null> {
  const page = await show(browser, { root, scene, broken, at: NOW, calm: true, width: SHOTS[0]!.width, height, prefs: { 'fleetstats:panel': prefs } })
  try {
    await still(page, name)
    for (const { on, key } of press) {
      const what = page.locator(`[data-layer]:not([inert]) ${on}`).first()
      if (!(await what.count())) return null
      await (key ? what.press(key) : what.click())
      await page.mouse.move(0, 0)
      await still(page, name)
    }
    if (needs && !(await page.locator(needs).count())) return null
    const images: Buffer[] = []
    let before = 0
    for (const { width, theme } of SHOTS) {
      await page.evaluate(dress, [theme, THEMES[theme]] as const)
      if (width !== before) {
        if (before) {
          await page.setViewportSize({ width, height })
          await still(page, name)
        }
        before = width
        // As high as it takes to see it whole.
        const whole = height + (await page.locator('[data-layer]:not([inert]) .scroll').evaluate((list) => list.scrollHeight - list.clientHeight))
        if (whole > TALLEST && !endless) throw new Error(`${name} is ${whole} px high, and only ${TALLEST} can be captured`)
        await page.setViewportSize({ width, height: endless ? Math.min(START, whole) : whole })
      }
      await still(page, name)
      images.push(await page.screenshot({ animations: 'disabled' }))
    }
    return images
  } finally {
    await page.context().close()
  }
}
