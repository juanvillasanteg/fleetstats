// The built panel used as a person uses it, in a real browser: `npm run test:panel`. Not a
// *.test.ts file, so that `orca plugin test`, which has no browser, leaves it alone.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { Browser, Frame, Locator, Page } from 'playwright-core'
import type { BatteryReading, MachineView } from '../../src/model.ts'
import { AT_ONCE, launch, measured, ORIGIN, PREFS, resize, serve, show, type Shown } from './browser.ts'
import { BY_HEIGHT, COLORS, DEFAULTS, STYLES, type Prefs } from '../src/data/prefs.ts'
import { PARTS } from '../src/model/host.ts'
import type { Section as SectionOf } from '../src/model/settings.ts'
import { clock } from '../src/text/figures.ts'
import { TRIES, type FakeOrca, type Power } from './fake-orca.ts'
import { COVER, FONT, open as openMedia, pixelsOf } from './media.ts'
import { after, before, describe, test } from './parts.ts'
import { ALIASES, DISTROS, PROBLEMS, SCENES, type Scene } from './samples.ts'
import { BACKGROUNDS } from './themes.ts'

declare global {
  interface Window {
    fake: FakeOrca
    changes: number
    answer: () => void
    /** What Orca was told to keep, in order. */
    written: unknown[]
    moves: { what: string; how: 'moving' | 'ended' | 'cut short' }[]
  }
}

let browser: Browser
before(async () => void (browser = await launch()))
after(() => browser.close())

/** Every palette, and in bars that of the greys with the peaks over them too, which has other tones then. */
const tonesOf = (style: string): { colors: (typeof COLORS)[number]; peaks: boolean }[] => [...COLORS.map((colors) => ({ colors, peaks: false })), ...(style === 'bars' ? [{ colors: 'grey' as const, peaks: true }] : [])]
/** Runs `use` on a panel of its own, with no animations unless `calm` is false. */
async function on(shown: Shown, use: (page: Page) => Promise<void>, from = browser): Promise<void> {
  const page = await show(from, { calm: true, ...shown })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(String(error)))
  try {
    await opened(page, shown)
    await use(page)
    assert.deepEqual(errors, [], 'nothing fails in the page')
  } finally {
    await page.context().close()
  }
}
/** Until there is a host on screen, if one is expected, with its graphs. */
const opened = async (page: Page, { broken, wait, scene }: Shown = {}): Promise<void> => {
  if (broken || wait !== undefined || scene === 'none') return
  await page.locator('.host, [data-layer="page"], [data-layer="part"]').first().waitFor()
  await measured(page)
}
const order = (page: Page, which = '.host'): Promise<string[]> => page.locator(which).evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.id!))
const saved = (page: Page): Promise<Record<string, unknown>> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), PREFS)
/** Opens the panel again with something else chosen in the settings. */
async function choose(page: Page, prefs: object): Promise<void> {
  await page.evaluate(([key, prefs]) => localStorage.setItem(key, prefs), [PREFS, JSON.stringify({ ...(await saved(page)), ...prefs })] as const)
  await page.reload()
  await opened(page)
}
const ink = (what: Locator): Promise<string> => what.first().evaluate((node) => getComputedStyle(node).color)
const focused = (page: Page | Frame): Promise<string> => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? '')
const hasFocus = (one: Locator): Promise<boolean> => one.evaluate((one) => one === document.activeElement)
/** The first button of the overview, which has the focus when there is no card to give it to; and with several hosts. */
const FIRST = 'Period of every graph: 30\u00a0min'
const OF_SEVERAL = 'Fold all'
/** What the panel last told the worker it is showing. */
const watched = (page: Page): Promise<unknown> => page.evaluate(() => (window.fake.requests.findLast(({ name }) => name === 'fleet.snapshot' || name === 'fleet.heartbeat')?.input as { view?: unknown }).view)
const layers = (page: Page | Frame): Promise<string[]> => page.locator('[data-layer]:not([inert])').evaluateAll((all) => all.map((layer) => (layer as HTMLElement).dataset.layer!))
const graph = (page: Page, host: string, part: string) => page.locator(`[data-id="${host}"] .tap[data-part="${part}"]`)
/** Opens the panel with a host's page, or one of its panels, in front. */
const at = (page: string | null, part?: string): Shown => ({ live: false, prefs: { [PREFS]: { page, ...(part ? { panel: { host: page, part } } : {}) } } })
/** The same with something else chosen in the settings. */
const having = (shown: Shown, prefs: object): Shown => ({ ...shown, prefs: { [PREFS]: { ...(shown.prefs?.[PREFS] as object | undefined), ...prefs } } })
const card = (page: Page, part: string) => page.locator(`[data-layer="page"] [data-part="${part}"]`)
const sheet = (page: Page) => page.locator('[data-layer="part"]')
const rows = (page: Page): Promise<string[]> => page.locator('tr[data-pid]').evaluateAll((all) => all.map((row) => (row as HTMLElement).dataset.pid!))
const setup = (page: Page) => page.locator('[data-layer="setup"]')
/** How to add a computer with Orca or to see more of one with the plugin, and what opens the ways to add it, after the
 *  hosts and in the settings. */
const adding = (page: Page) => page.locator('[data-layer="add"]')
const adder = (page: Page, layer: 'overview' | 'section' = 'overview') => page.locator(`[data-layer="${layer}"]`).getByRole('button', { name: 'Add a computer', exact: true })
/** The texts of these that are not whole. */
const cut = (page: Page, what: string): Promise<string[]> => page.locator(what).evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent!))
/** The sheets that are of words, and what may end in dots there: only a name or an address, as long as it may be, and the
 *  short word of a component, as pointing at it says the long one. A page and its panels have names everywhere, of programs,
 *  disks and chips. */
const NAMES: Record<string, string> = { settings: '', section: '.cell[title] > .sign', setup: 'h1, .over .cut, .names-list .cut', add: 'h1' }
/** What sticks out of a layer, or is cut short without saying so or with what is lost nowhere else. */
const spilt = (page: Page, layer: string): Promise<string[]> =>
  page.locator(`[data-layer="${layer}"]`).evaluate((layer, names) => {
    const { left, right } = layer.getBoundingClientRect()
    const past = [...layer.querySelectorAll<HTMLElement>('*')].filter((el) => {
      const box = el.getBoundingClientRect()
      // Of what is in a text that is cut, the rest is not seen.
      return box.width && !el.closest('svg, .hours, .tube') && !el.parentElement!.closest('.cut') && (box.right > right + 1 || box.left < left - 1)
    })
    // What is at the end of a row of the settings goes under its name before it goes past its margin.
    const wide = [...layer.querySelectorAll<HTMLElement>('.row > .both > *')].filter((el) => el.getBoundingClientRect().right > el.parentElement!.getBoundingClientRect().right + 0.5 || el.scrollWidth > el.clientWidth + 1)
    // Text cut short without saying so: its box is smaller than it and has no ellipsis.
    const cut = [...layer.querySelectorAll<HTMLElement>('b, dd, p, h1, h2, td, th, small, .samples button, .segments button, .pick, [data-part="gpu"] li > span')].filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== 'inline' && getComputedStyle(el).textOverflow !== 'ellipsis' && !el.querySelector('.cut, button'))
    // What ends in dots has to be whole for whoever points at it.
    const dotted = names === undefined ? [] : [...layer.querySelectorAll<HTMLElement>('*')].filter((el) => !(names && el.matches(names)) && getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth && !el.closest<HTMLElement>('[title]')?.title.includes(el.textContent!))
    return [...past, ...wide, ...cut, ...dotted].map((el) => `${el.tagName}.${el.className}: ${el.textContent!.slice(0, 40)}`)
  }, NAMES[layer])
/** The widths a sidebar may have, with those where the styles change on both sides. */
const WIDTHS = [240, 256, 264, 270, 271, 300, 350, 351, 406, 480, 560]
/** Checks that a layer has nothing cut or sticking out at any of them. */
async function fits(page: Page, layer: string, what = ''): Promise<void> {
  for (const width of WIDTHS) {
    await resize(page, width)
    assert.deepEqual(await spilt(page, layer), [], `${what} at ${width}`)
  }
}
/** The space between a figure and its unit does not break. Here it is written as any other. */
const plain = (text: string): string => text.replaceAll('\u00a0', ' ')
/** The words in sight, with a space between them: not what is only for a screen reader. */
const seen = async (where: Locator): Promise<string> => plain(await where.evaluate((node) => {
  const copy = node.cloneNode(true) as Element
  copy.querySelectorAll('.spoken').forEach((spoken) => spoken.remove())
  const texts = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
  const all: string[] = []
  while (texts.nextNode()) all.push(texts.currentNode.textContent!)
  return all.join(' ').replace(/\s+/g, ' ').trim()
}))
/** Where each of these is, to the tenth of a pixel. */
const placesOf = (page: Page, what: string): Promise<number[][]> =>
  page.locator(what).evaluateAll((all) => all.map((node) => node.getBoundingClientRect()).map(({ x, y, width, height }) => [x, y, width, height].map((side) => Math.round(side * 10) / 10)))
/** How far from the top each of these is. */
const tops = (page: Page, what: string): Promise<number[]> => page.locator(what).evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top))
/** What a screen reader says that a graph, a map or a row of bars is at. */
const said = async (what: Locator): Promise<string> => plain((await what.getAttribute('aria-valuetext'))!)
/** Stops the readings, or has them go on, from the options of what is in front. */
async function pause(page: Page): Promise<void> {
  await page.locator('[data-layer]:not([inert])').getByRole('button', { name: 'Options' }).click()
  await page.getByRole('menuitem', { name: / the readings/ }).click()
}
/** The button that says how much time every graph covers, in what is in front, and what it says. */
const periods = (page: Page) => page.locator('[data-layer]:not([inert]) .periods > .pop > button')
const covered = async (page: Page): Promise<string> => plain(await periods(page).innerText())
async function cover(page: Page, time: string): Promise<void> {
  await periods(page).click()
  await page.getByRole('menuitemcheckbox', { name: time, exact: true }).click()
}
/** Has the worker answer the request `name` with this from now on; `late`, as always but only once
 *  `window.answer` is called; or `never`, as one that does not know it. */
const answers = (page: Page, name: string, how: 'late' | 'never' | object): Promise<void> =>
  page.evaluate(([name, how]) => {
    const { plugin } = window.fake.orca
    const usual = plugin.request
    const wait = new Promise<void>((resolve) => (window.answer = resolve))
    plugin.request = (asked, ...rest) => {
      if (asked !== name) return usual(asked, ...rest)
      if (how === 'late') return wait.then(() => usual(asked, ...rest))
      return how === 'never' ? Promise.reject(Object.assign(new Error(`no handler for ${name}`), { code: 'unknown_method' })) : Promise.resolve(how)
    }
  }, [name, how] as const)
/** What the panel has asked the worker to do about SSH, in order. */
const sshAsked = (page: Page): Promise<{ name: string; input: unknown }[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => /ssh/i.test(name)))
/** Picks a name and tries it, as the person does. */
async function tryName(page: Page, name = 'render'): Promise<void> {
  await setup(page).getByRole('radio', { name }).click()
  await pressSetup(page, 'Test the connection')
}
/** Opens how a host is connected to, from its page. */
async function openSetup(page: Page): Promise<void> {
  await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
  await page.getByRole('menuitem', { name: 'SSH connection' }).click()
}
/** The same for one that is not read over SSH yet, once it has the names to choose from. */
async function connect(page: Page): Promise<void> {
  await openSetup(page)
  await setup(page).getByRole('radio').first().waitFor()
}
/** A field of a new host, by what it is called. */
const fieldOf = (page: Page, name: string): Locator => setup(page).getByRole('textbox', { name: new RegExp(`^${name}`) })
/** Presses the button that tries it, which says so itself when there is nothing to try. */
const tryNew = (page: Page): Promise<void> => setup(page).getByRole('button', { name: 'Test the connection' }).press('Enter')
/** What is in the fields of a new host, in their order. */
const written = (page: Page): Promise<string[]> => setup(page).locator('.field input').evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value))
/** Puts a text where there was another, whole, as the browser does with one that is pasted. */
const paste = (field: Locator, text: string): Promise<void> =>
  field.evaluate((input: HTMLInputElement, text) => {
    input.focus()
    input.value = text
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertFromPaste', data: text }))
  }, text)
/** Goes to a new host or to the names of the configuration. */
const showTab = (page: Page, name: 'New host' | 'From SSH config'): Promise<void> => pressSetup(page, name)
const tab = (page: Page): Promise<string> => setup(page).getByRole('group', { name: 'How to connect to it' }).locator('[aria-pressed=true]').innerText()
/** What there is to choose from and to write in: how many of them are on screen. */
const asksName = (page: Page): Promise<number> => setup(page).locator('input').count()
/** Whether the focus is where the first thing is written, and what is there. */
const nameField = (page: Page): Promise<[boolean, string]> => setup(page).getByRole('textbox').first().evaluate((field) => [field === document.activeElement, (field as HTMLInputElement).value])
/** From the middle of a row, or of something in it, down past the other one, or up. */
async function dragRow(page: Page, what: Locator, by: number): Promise<void> {
  await what.scrollIntoViewIfNeeded()
  const box = (await what.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + by, { steps: 8 })
}
const press = (page: Page | Frame, name: string): Promise<void> => page.getByRole('button', { name, exact: true }).press('Enter')
/** What has a page of its own in the settings, by its name there, and the row that opens each. */
const SECTIONS = Object.values({ hosts: 'Hosts', statusBar: 'Status bar', appearance: 'Appearance', limits: 'Limits' } as const satisfies Record<SectionOf, string>)
type Section = (typeof SECTIONS)[number]
const sectionRow = (page: Page | Frame, name: Section): Locator => page.locator('[data-layer="settings"]').getByRole('button', { name: new RegExp(`^${name}`) })
const openSection = async (page: Page | Frame, name: Section): Promise<void> => {
  await sectionRow(page, name).press('Enter')
  await page.locator('[data-layer="section"]').waitFor()
  await measured(page)
}
/** Opens the settings with the keyboard, and one of their sections. */
const pressSettings = async (page: Page | Frame, section?: Section): Promise<void> => {
  await press(page, 'Options')
  await page.getByRole('menuitem', { name: 'Settings' }).press('Enter')
  if (section) await openSection(page, section)
}
/** What Orca has kept of one of the settings. */
const keptOf = (page: Page, key: string): Promise<unknown> => page.evaluate((key) => window.fake.settings.values[key], key)
const isKept = async (page: Page, key: string, value: unknown): Promise<void> => void (await page.waitForFunction(([key, value]) => window.fake.settings.values[key] === value, [key, value] as const))
/** One of the ways to add a computer or to see more of one, in the menu that is open. */
const way = (page: Page, name: 'Over SSH' | 'With Orca' | 'With FleetStats'): Locator => page.getByRole('menuitem', { name: new RegExp(`^${name}`) })
/** Goes to add one by one of them, with the keyboard. */
async function add(page: Page, name: 'Over SSH' | 'With Orca' = 'Over SSH', from?: 'section'): Promise<void> {
  await adder(page, from).press('Enter')
  await way(page, name).press('Enter')
}
const pressSetup = (page: Page, name: string): Promise<void> => setup(page).getByRole('button', { name, exact: true }).click()
/** How light each of these is drawn, as L* of CIELAB: the same for whoever does not tell colours apart. */
const lightness = async (all: Locator, what: Drawn): Promise<number[]> => (await colours(all, what)).map(lightOf)
const lightOf = (colour: number[]): number => {
  const y = shine(colour)
  // Near black it goes straight down to none.
  return y > 216 / 24_389 ? 116 * Math.cbrt(y) - 16 : (y * 24_389) / 27
}
/** How much light it gives, from 0 to 1. */
const shine = ([r, g, b]: number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
/** One of the three parts of a colour, of 255, from 0 to 1 and linear. */
const linear = (value: number): number => (value <= 10 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)
type Drawn = 'backgroundColor' | 'borderTopColor' | 'color' | 'fill' | 'stroke' | 'stopColor'
/** What each of these is seen as, on its card: red, green and blue, from 0 to 1 and linear. */
const colours = async (all: Locator, what: Drawn): Promise<number[][]> =>
  (await all.evaluateAll((all, what) => {
    const paper = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
    return all.map((one) => {
      let through = 1
      for (let node: Element | null = one; node; node = node.parentElement) through *= Number(getComputedStyle(node).opacity)
      paper.globalAlpha = 1
      paper.fillStyle = getComputedStyle(one.closest('.card')!).backgroundColor
      paper.fillRect(0, 0, 1, 1)
      paper.globalAlpha = through
      paper.fillStyle = getComputedStyle(one)[what]
      paper.fillRect(0, 0, 1, 1)
      return [...paper.getImageData(0, 0, 1, 1).data].slice(0, 3)
    })
  }, what)).map((colour) => colour.map(linear))
/** What a line and a column of pixels take their colour from, by height from the bottom, in one of the
 *  drawings of a graph. A bar is of one colour, or of the five there are. */
const inkOf = (style: string): { what: string; as: Drawn } => (style === 'bars' ? { what: '.mean:not(.now)', as: 'fill' } : { what: '.graph defs linearGradient:first-of-type stop', as: 'stopColor' })
/** How far apart these two are in light at the height where they are the closest. */
async function apart(one: Locator, other: Locator, style: string): Promise<number> {
  const { what, as } = inkOf(style)
  const [a, b] = [await lightness(one.locator(what), as), await lightness(other.locator(what), as)]
  assert.ok(a.length && (style === 'bars' || a.length === b.length), `${style}: ${a.length} and ${b.length}`)
  return Math.min(...(style === 'bars' ? [Math.abs(a[0]! - b[0]!)] : a.map((light, i) => Math.abs(light - b[i]!))))
}
/** The layers of a graph of two parts: the whole, and the first part over it. */
const layersOf = (where: Locator): Locator => where.locator('.over:has(> svg)')
/** How high the last bar of each of them is, in % of the graph. */
const tallOf = (where: Locator): Promise<number[]> =>
  layersOf(where).evaluateAll((all) => all.map((layer) => (layer.querySelector<SVGPathElement>('.mean.now')!.getBBox().height / layer.clientHeight) * 100))
/** Checks that both can be told apart by how light they are, over a limit too, and gives the inks that the bars have. */
async function partsApart(where: Locator, style: string, name: string): Promise<string[]> {
  const [whole, part] = [0, 1].map((i) => layersOf(where).nth(i)) as [Locator, Locator]
  if (style !== 'bars') {
    // The last colours of each are of what is over its limit.
    const far = await apart(whole, part, style)
    assert.ok(far >= 15, `${name}: ${Math.round(far)}`)
    return []
  }
  const inks = await part.locator('.mean').evaluateAll((all) => all.map((bars) => bars.getAttribute('class')!))
  for (const ink of inks) {
    const [behind, front] = await Promise.all([whole, part].map(async (layer) => (await lightness(layer.locator(`[class="${ink}"]`), 'fill'))[0]!))
    assert.ok(Math.abs(behind! - front!) >= 15, `${name}, ${ink}: ${[behind, front].map((light) => Math.round(light!))}`)
  }
  return inks
}
/** The hue of a colour in OKLCH, in degrees, and how much of it there is. */
function hueOf([r, g, b]: number[]): { hue: number; chroma: number } {
  const [l, m, s] = [0.4122 * r! + 0.5363 * g! + 0.0514 * b!, 0.2119 * r! + 0.6807 * g! + 0.1074 * b!, 0.0883 * r! + 0.2817 * g! + 0.63 * b!].map(Math.cbrt) as [number, number, number]
  const [x, y] = [1.978 * l - 2.4286 * m + 0.4506 * s, 0.0259 * l + 0.7828 * m - 0.8087 * s]
  return { hue: (Math.atan2(y, x) * 180) / Math.PI, chroma: Math.hypot(x, y) }
}
/** How many times the processes of a host were asked for. */
const asked = (page: Page): Promise<number> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.processes').length)
const settled = (page: Page): Promise<void> => page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running')).then(() => undefined)
/** What there is to choose in one of the settings, and whether it is what is chosen. */
const choices = (page: Page, setting: string): Promise<string[]> => page.locator('[data-layer]:not([inert])').getByRole('group', { name: setting }).getByRole('button').evaluateAll((all) => all.map((one) => `${one.textContent} ${one.getAttribute('aria-pressed')}`))
/** Until all that has been done so far is on screen: the frame after the next one. For what should not
 *  happen it is too soon: `later` gives that a second. */
const drawn = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
/** Moves the page's clock on by a second, with all that was left for then: it needs `clock: true`. */
async function later(page: Page): Promise<void> {
  assert.ok(await page.evaluate(() => !String(setTimeout).includes('[native code]')), 'clock: true')
  await page.clock.runFor(1_000)
}
/** Stops the page's clock, for no list of processes to come between two looks: it needs `clock: true`. */
const stop = async (page: Page): Promise<void> => page.clock.pauseAt(await page.evaluate(() => Date.now() + 10_000))
/** Has the page hidden, or shown again. */
const become = (page: Page, state: 'hidden' | 'visible'): Promise<void> =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
/** Opens the panel again as it is in Orca: in a frame, with somewhere else to write out of it. */
async function framed(page: Page): Promise<Frame> {
  await page.setContent(`<textarea></textarea><iframe src="${ORIGIN}/" style="width:406px;height:900px"></iframe>`)
  return (await (await page.waitForSelector('iframe')).contentFrame())!
}
/** The plugin starts again: for so long of the page's clock there are only the hosts it has by itself. */
const restart = (on: Page | Frame, ms = 1_000): Promise<void> =>
  on.evaluate((ms) => {
    window.fake.startOver()
    setTimeout(() => window.fake.list(), ms)
  }, ms)
/** The shapes of what is on its way: how many are seen, and how many move. */
const coming = (page: Page): Promise<[seen: number, moving: number]> =>
  page.evaluate(() => {
    const seen = [...document.querySelectorAll('.coming')].filter((shape) => getComputedStyle(shape).visibility === 'visible')
    return [seen.length, seen.flatMap((shape) => shape.getAnimations()).length]
  })
/** The hosts of the last time, whole, each computer with its own. */
const were = (...computers: string[]): { id: string }[][] => computers.map((ids) => ids.split(' ').map((id) => ({ id })))
/** How high a graph of the overview is, px, and how high those that are there are. */
const GRAPH = 90
const graphsOf = (page: Page): Promise<number[]> => page.locator('.host .area').evaluateAll((all) => all.map((area) => area.getBoundingClientRect().height))
/** The panel with a worker that starts at `wait` seconds of a clock that is stopped, for as many hosts
 *  as there were the last time, with something open since then. */
const starting = (wait: number | 'always', open: object = {}): Shown => ({ live: false, clock: 'stopped', wait, prefs: { [PREFS]: { last: were('local wsl', 'linux-amd'), ...open } } })
/** New readings of every host, one after another, and all that the panel does with them. */
async function read(page: Page, times = 1): Promise<void> {
  await page.evaluate((times) => { for (let i = 0; i < times; i += 1) window.fake.read() }, times)
  await later(page)
}
/** Which graphs say what the peaks over the bars are, or have the room for it, by what each is of. */
const highestAt = (where: Locator): Promise<string[]> =>
  where.locator('.peaks').evaluateAll((all) => all.map((one) => {
    const { graph, part } = one.closest<HTMLElement>('[data-graph], [data-part]')!.dataset
    return `${graph ?? part}${one.textContent!.trim() === 'Highest' ? '' : ', awaited'}`
  }))
/** Makes one of the two chips one that was never read, as a GPU that is asleep since before there is anything of it. */
async function neverRead(page: Page, never: 'cput' | 'gput'): Promise<void> {
  await page.evaluate((never) => window.fake.change((machines) => machines.map((machine) => {
    const { history, system } = machine
    const [column, chip] = never === 'gput' ? (['gt', 'gpuC'] as const) : (['ct', 'cpuC'] as const)
    return { ...machine, system: system && { ...system, temp: system.temp && { ...system.temp, [chip]: null, gpuOff: true } }, history: { ...history, ...(history[column] && { [column]: history[column].map(() => null) }) } }
  })), never)
  await become(page, 'hidden')
  await become(page, 'visible')
  await sheet(page).locator(`[data-graph="${never}"] .plot path`).first().waitFor({ state: 'detached' })
  await later(page)
}
/** What the graph in `where` says to a screen reader, and the texts of each of these there. They are read at once:
 *  with no reading for a while the panel draws itself again, and the graph can move on between two looks. */
type Told = { heard: string; written: string[][] }
async function told(where: Locator, ...what: string[]): Promise<Told> {
  const { heard, written } = await where.evaluate((where, what) => ({
    heard: where.querySelector('.plot')!.getAttribute('aria-valuetext')!,
    written: what.map((one) => [...where.querySelectorAll<HTMLElement>(one)].map((text) => text.innerText))
  }), what)
  return { heard: plain(heard), written: written.map((texts) => texts.map(plain)) }
}
/** The same of every stretch of the graph, going over it with the arrow keys from the first one. */
async function along(page: Page, where: Locator, ...what: string[]): Promise<Told[]> {
  const plot = where.locator('.plot')
  // How many there are goes by its width.
  await measured(page)
  await plot.focus()
  await page.keyboard.press('Home')
  const all: Told[] = []
  for (let left = Number(await plot.getAttribute('aria-valuemax')); left > 0; left -= 1) {
    all.push(await told(where, ...what))
    await page.keyboard.press('ArrowRight')
  }
  return all
}
/** One more, in which their processors are at `load`. */
async function readAt(page: Page, load: number): Promise<void> {
  await page.evaluate((load) => window.fake.read(load), load)
  await later(page)
}
/** Counts what changes from now on, in the page or in what is told. */
const count = (page: Page, where = 'body'): Promise<void> =>
  page.evaluate((where) => {
    window.changes = 0
    new MutationObserver((records) => void (window.changes += records.length)).observe(document.querySelector(where)!, { subtree: true, childList: true, characterData: true, attributes: true })
  }, where)
const changes = (page: Page): Promise<number> => page.evaluate(() => window.changes)
/** The next even minute, when even the narrow graphs move on by one bar, with time to get there. */
const evenMinute = (page: Page): Promise<number> => page.evaluate(() => Math.ceil((Date.now() + 10_000) / 120_000) * 120_000)
/** What has just been covered is left as it was by the readings after all the graphs move on, and it is
 *  up to date as soon as it is back. */
async function leftAlone(page: Page, covered: string): Promise<void> {
  await settled(page)
  await count(page, covered)
  await page.clock.pauseAt((await evenMinute(page)) + 1_000)
  await read(page, 5)
  assert.equal(await changes(page), 0)
  await page.keyboard.press('Escape')
  assert.ok((await changes(page)) > 5)
}

describe('the panel', { concurrency: AT_ONCE }, () => {
  test('a host opens from the side and Escape goes back, with the focus where it was', () =>
    on({ live: false, calm: false }, async (page) => {
      await page.locator('[data-id="wsl"] .who').focus()
      await page.keyboard.press('Enter')
      await page.locator('[data-layer="page"] h1', { hasText: 'desk-wsl' }).waitFor()
      assert.deepEqual(await layers(page), ['page'], 'what is behind cannot be used')
      assert.equal(await focused(page), 'Back to all hosts')
      assert.deepEqual(await watched(page), { id: 'wsl', intervalMs: 2_000 }, 'only what is on screen is read at the pace asked for')
      await settled(page)
      assert.equal(await page.locator('[data-layer="overview"]').evaluate((layer) => getComputedStyle(layer).visibility), 'hidden')
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.equal(await focused(page), 'Open desk-wsl')
      assert.deepEqual(await watched(page), { id: null, intervalMs: 2_000 })
      await page.keyboard.press('Escape')
      assert.deepEqual(await layers(page), ['overview'], 'there is nothing further back')
    }))

  test('pressing a card opens its host, and a component its panel', () =>
    on({ live: false }, async (page) => {
      await page.locator('[data-id="linux-amd"] .how').click()
      await page.locator('[data-layer="page"] h1', { hasText: 'render-box' }).waitFor()
      await page.getByRole('button', { name: 'Back to all hosts' }).click()
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      for (const [part, title] of [['gpu', 'GPU'], ['vram', 'GPU'], ['disk', 'Disk'], ['power', 'Power']] as const) {
        await graph(page, 'linux-amd', part).click()
        await page.locator('[data-layer="part"] h1', { hasText: title }).waitFor()
        await page.locator('[data-layer="part"]').getByRole('button', { name: 'Close' }).click()
        await page.locator('[data-layer="part"]').waitFor({ state: 'detached' })
      }
      assert.deepEqual(await layers(page), ['overview'])
    }))

  test('a panel over a page closes on its own, and then the page', () =>
    on({ live: false, calm: false }, async (page) => {
      await page.locator('[data-id="local"] .who').click()
      await card(page, 'battery').locator('h2 button').click()
      await page.locator('[data-layer="part"] h1', { hasText: 'Battery' }).waitFor()
      await page.locator('[data-layer="part"] nav button[aria-label="Memory"]').click()
      await page.locator('[data-layer="part"] h1', { hasText: 'Memory' }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="part"]').waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['page'])
      assert.equal(await focused(page), 'Battery of Windows, details')
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['overview'])
    }))

  test('another host from the menu of a page, with the keyboard alone', () =>
    on({ live: false }, async (page) => {
      await page.locator('[data-id="local"] .who').click()
      await page.getByRole('button', { name: 'Host', exact: true }).focus()
      await page.keyboard.press('Enter')
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await page.locator('[data-layer="page"] h1', { hasText: 'render-box' }).waitFor()
      await page.keyboard.press('Enter')
      await page.getByRole('menu').waitFor()
      await page.keyboard.press('Escape')
      assert.equal(await page.getByRole('menu').count(), 0)
      assert.deepEqual(await layers(page), ['page'], 'Escape closes the menu first')
    }))

  test('the system of each host is an icon before its name, with its own name for who cannot see it', () =>
    on({ live: false }, async (page) => {
      const icons = (where: string): Promise<(string | null)[]> => page.locator(`${where} .system-icon`).evaluateAll((all) => all.map((icon) => `${icon.getAttribute('role')} ${icon.getAttribute('aria-label')} ${icon.querySelector('title')!.textContent}`))
      const three = ['img Windows Windows', 'img Linux Linux', 'img Linux Linux']
      assert.deepEqual(await icons('.host'), three)
      assert.equal(await ink(page.locator('.host .system-icon')), await ink(page.locator('.host .who b')), 'in the colour of the text')
      await page.locator('[data-id="wsl"] .who').click()
      assert.deepEqual(await icons('[data-layer="page"] .names'), ['img Linux Linux'])
      assert.match((await page.locator('[data-layer="page"] .names p').textContent())!, /^Idle.* · WSL on Windows$/)
      await page.getByRole('button', { name: 'Host', exact: true }).click()
      assert.deepEqual(await icons('[role^=menuitem]'), three)
    }))

  for (const width of [264, 300, 406]) {
    test(`at ${width} px the time of the graphs is a short button beside the name, the same one everywhere`, () =>
      on({ live: false, width }, async (page) => {
        const said = async (where: string): Promise<number[]> => {
          const button = periods(page)
          assert.deepEqual([await button.innerText(), await button.locator('svg').count(), await button.getAttribute('aria-label')], ['30m', 0, FIRST], where)
          const [time, name] = [(await button.boundingBox())!, (await page.locator(`[data-layer="${where}"] h1`).boundingBox())!]
          assert.ok(Math.abs(time.y + time.height / 2 - (name.y + name.height / 2)) <= 10 && name.x + name.width <= time.x, `${where}: ${JSON.stringify([name, time])}`)
          return [time.width, time.height]
        }
        const size = await said('overview')
        assert.ok(size[0]! <= 46, String(size))
        await page.locator('[data-id="linux-amd"] .who').click()
        assert.deepEqual(await said('page'), size)
        await card(page, 'cpu').locator('h2 button').first().click()
        assert.deepEqual(await said('part'), size)
      }))

    test(`at ${width} px a name has all the room that is left, and the menu of hosts fits`, () =>
      on({ live: false, width }, async (page) => {
        assert.deepEqual(await cut(page, '.host .who b'), [])
        await page.locator('[data-id="linux-amd"] .who').click()
        assert.deepEqual(await cut(page, '[data-layer="page"] h1'), width < 300 ? ['render-box'] : [], 'of ten letters')
        await page.getByRole('button', { name: 'Host', exact: true }).click()
        const { x, width: wide } = (await page.getByRole('menu').boundingBox())!
        assert.ok(x >= 0 && x + wide <= width, `from ${x} to ${x + wide}`)
      }))
  }

  test('no two graphs of a page or of a panel have the same name for a screen reader', async () => {
    for (const [scene, id] of [['three', 'linux-amd'], ['three', 'local'], ['macs', 'local'], ['laptops', 'dozing'], ['gpus', 'four'], ['gpus', 'gamer']] as const) {
      await on({ ...at(id), scene }, async (page) => {
        const names = (): Promise<string[]> => page.locator('[data-layer]:not([inert]) [role="slider"]').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')!))
        const parts = await page.locator('[data-layer="page"] [data-part]').evaluateAll((all) => all.map((card) => (card as HTMLElement).dataset.part!))
        const unlike = async (where: string): Promise<string[]> => {
          await drawn(page)
          const all = await names()
          assert.equal(new Set(all).size, all.length, `${id}, ${where}: ${all}`)
          return all
        }
        const name = await page.locator('[data-layer="page"] h1').innerText()
        const all = await unlike('page')
        // Of several GPUs, with the name of the one it is of in between.
        for (const part of ['CPU', 'GPU']) assert.ok(all.some((label) => label.startsWith(`${part} of ${name}, `) && label.endsWith('Usage, last 30 minutes')), String(all))
        for (const part of parts) {
          await card(page, part).locator('h2 button').first().click()
          await sheet(page).locator(`main.tone-${part}`).waitFor()
          await unlike(part)
          await page.keyboard.press('Escape')
          await sheet(page).waitFor({ state: 'detached' })
        }
      })
    }
  })

  test('the logo of a system is as large in the menu of hosts as on their cards', () =>
    on({ live: false }, async (page) => {
      const sizes = (where: string): Promise<number[]> => page.locator(`${where} .system-icon`).evaluateAll((all) => all.map((logo) => logo.getBoundingClientRect().width))
      const cards = await sizes('.host')
      await page.locator('[data-id="wsl"] .who').click()
      await page.getByRole('button', { name: 'Host', exact: true }).click()
      assert.deepEqual(await sizes('[role^=menuitem]'), cards)
      assert.ok(Math.min(...cards) >= 14, String(cards))
    }))

  test('the cover has the logo of no system, and the hosts that it names, once each', async () => {
    const page = await openMedia(browser, COVER.view, 'dark', 1, true)
    assert.deepEqual([await page.locator('.system-icon').count(), (await page.locator('.icon').count()) > 0], [0, true])
    for (const name of COVER.hosts) assert.equal(await page.locator('[data-layer="overview"] .card', { hasText: name }).count(), 1, name)
    await page.context().close()
  })

  test('at 300 px a note with no room beside its figure goes under it, whole, and nothing moves when the graph is read', () =>
    on({ ...at('local'), scene: 'odd', width: 300 }, async (page) => {
      for (const part of ['power', 'gpu']) {
        const shown = card(page, part)
        const places = (): Promise<number[]> => shown.locator('.plot').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top - one.closest('.card')!.getBoundingClientRect().top)))
        const rest = await places()
        assert.equal(new Set(rest).size, 1, 'two side by side are level')
        const last = shown.locator('.figures').last()
        assert.deepEqual(await last.evaluate((all) => [all.clientHeight > 30, ...[...all.querySelectorAll('.cut')].map((note) => note.scrollWidth - note.clientWidth)]), [true, 0], part)
        await shown.locator('.plot').last().hover()
        assert.match((await last.locator('.note').textContent())!, /\d\d:\d\d/)
        assert.deepEqual(await places(), rest, part)
      }
    }))

  test('the addresses of a host are asked for only while they are on screen, and are those it has now', async () => {
    const asked = (page: Page): Promise<unknown[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.addresses').map(({ input }) => input))
    await on({ ...at('local'), clock: 'stopped' }, async (page) => {
      await page.clock.runFor(30_000)
      assert.deepEqual(await asked(page), [], 'nobody is looking at them')
      await card(page, 'system').locator('h2 button').first().click()
      const network = sheet(page).locator('.card').filter({ hasText: 'Network' })
      assert.match(plain(await network.innerText()), /Wi-Fi\s+192\.0\.2\.24\s+WSL\s+192\.0\.2\.193/)
      assert.deepEqual(await asked(page), [{ id: 'local' }])
      await become(page, 'hidden')
      await page.clock.runFor(30_000)
      assert.equal((await asked(page)).length, 1, 'nor when the panel is behind')
      await become(page, 'visible')
      // Another cable, and then none.
      await answers(page, 'fleet.addresses', { machineId: 'local', adapters: [{ name: 'Ethernet', addresses: ['192.0.2.200', '192.0.2.201'] }] })
      await page.clock.runFor(10_000)
      assert.match(plain(await network.innerText()), /Ethernet\s+192\.0\.2\.200, 192\.0\.2\.201$/)
      await answers(page, 'fleet.addresses', 'never')
      await page.clock.runFor(10_000)
      assert.equal(await network.count(), 0, 'what is not known now is not left there')
    })
    await on({ ...at('linux-amd', 'system'), scene: 'ssh', clock: 'stopped' }, async (page) => {
      await sheet(page).getByText('192.0.2.7', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
      const before = (await asked(page)).length
      await page.clock.runFor(30_000)
      assert.equal((await asked(page)).length, before)
    })
  })

  test('an address is whole on its line in a narrow sidebar: it is the name of its adapter that is cut', () =>
    on({ ...at('local'), width: 264 }, async (page) => {
      // As wide as one can be.
      const address = '000.000.000.000'
      await answers(page, 'fleet.addresses', { machineId: 'local', adapters: [{ name: 'Local Area Connection', addresses: [address, address, address] }, { name: 'M'.repeat(48), addresses: [address] }] })
      await card(page, 'system').locator('h2 button').first().click()
      const values = sheet(page).locator('dd').filter({ hasText: address })
      await values.first().waitFor()
      for (const width of [264, 240]) {
        await resize(page, width)
        const lines = await values.evaluateAll((all, address) => all.flatMap(({ firstChild: text }) => [...text!.textContent!.matchAll(new RegExp(address, 'g'))].map(({ index }) => {
          const range = document.createRange()
          range.setStart(text!, index)
          range.setEnd(text!, index + address.length)
          return range.getClientRects().length
        })), address)
        assert.deepEqual(lines, [1, 1, 1, 1], `at ${width}`)
      }
    }))

  test('of a host that is only paired there are no addresses, nor a word of them', () =>
    on({ ...at('linux-amd', 'system'), clock: true }, async (page) => {
      await sheet(page).getByText('Computer', { exact: true }).waitFor()
      await page.clock.runFor(30_000)
      assert.ok(!(await page.evaluate(() => window.fake.requests.some(({ name }) => name === 'fleet.addresses'))))
      assert.ok(!/network|address/i.test(await sheet(page).locator('main').innerText()))
    }))

  test('what a host is comes last on its page, after what is said of others, and is there when it does not answer', async () => {
    const last = (page: Page): Promise<string> => page.locator('[data-layer="page"] main').evaluate((main) => (main.lastElementChild as HTMLElement).innerText)
    await on(at('wsl'), async (page) => {
      assert.ok((await page.locator('[data-layer="page"] .link').count()) > 0)
      assert.match(await last(page), /^System\n[^]*Ubuntu 24\.04\.3 LTS$/)
    })
    await on({ ...at('lab'), scene: 'sparse', clock: true }, async (page) => {
      assert.match(await last(page), /^System\nProcessor/)
      await card(page, 'system').locator('h2 button').first().click()
      await sheet(page).getByText('Computer', { exact: true }).waitFor()
      await later(page)
      assert.ok(!/running|to answer/.test(await sheet(page).locator('main').innerText()))
    })
  })

  test('beside how much memory there is goes its type, and its speed if there is room: the figure is always whole', async () => {
    /** What is seen of it: what does not fit is on a line below, which is hidden. */
    const seen = (page: Page): Promise<string[]> => card(page, 'memory').locator('.tail').evaluate((tail) => [...tail.children].filter((one) => one.getBoundingClientRect().bottom <= tail.getBoundingClientRect().bottom + 1).map((one) => one.textContent!))
    await on(at('local'), async (page) => {
      const all = (await card(page, 'memory').locator('.tail > *').allTextContents()).map(plain)
      assert.deepEqual(all.slice(1), [' · DDR4', ' · 3200 MT/s'])
      const fits: number[] = []
      for (const width of [406, 300, 264, 240, 200]) {
        await resize(page, width)
        const now = (await seen(page)).map(plain)
        assert.deepEqual(now, all.slice(0, now.length), `at ${width}`)
        assert.equal(await card(page, 'memory').locator('.tail > .cut').evaluate((figure) => figure.scrollWidth - figure.clientWidth), 0, `the figure at ${width}`)
        fits.push(now.length)
      }
      assert.equal(fits[0], 3)
      assert.deepEqual(fits, fits.toSorted((a, b) => b - a))
      assert.ok(fits.at(-1)! < 3, 'and something had to go')
    })
  })

  test('the modules of the memory are drawn in their slots, and the free ones are told apart', () =>
    on(at('linux-amd', 'memory'), async (page) => {
      const slots = sheet(page).locator('ol > li')
      assert.deepEqual((await slots.allInnerTexts()).map((text) => plain(text).replace(/\s+/g, ' ')), ['Free', '32 GB DDR5', 'Free', '32 GB DDR5'])
      const tops = await slots.evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)))
      assert.equal(new Set(tops).size, 1, 'side by side')
      const [free, full] = await lightness(slots, 'backgroundColor')
      assert.ok(Math.abs(free! - full!) > 5, `${free} and ${full}`)
    }))

  test('an icon has the colour of the text or its grey in every palette', async () => {
    for (const theme of ['dark', 'light'] as const) {
      await on({ ...at('local', 'power'), scene: 'linux', theme }, async (page) => {
        for (const colors of COLORS) {
          await choose(page, { colors })
          await sheet(page).locator('td').first().waitFor()
          const others = await page.locator('.icon').evaluateAll((icons) => {
            const probe = icons[0]!.parentElement!.appendChild(document.createElement('i'))
            const plain = ['var(--fg)', 'var(--muted)'].map((color) => ((probe.style.color = color), getComputedStyle(probe).color))
            probe.remove()
            return icons.filter((icon) => !plain.includes(getComputedStyle(icon).color)).map((icon) => icon.getAttribute('class'))
          })
          assert.deepEqual(others, [], `${theme}, ${colors}`)
        }
      })
    }
  })

  test('a program that is not known has an icon as clear as the others, and not an empty box', () =>
    on(at('linux-amd', 'processes'), async (page) => {
      const seen = async (name: RegExp): Promise<[string, number, string]> => {
        const icon = sheet(page).locator('tr[data-pid]', { hasText: name }).first().locator('.program-icon')
        return icon.evaluate((one) => [one.querySelector('.icon')!.getAttribute('class')!.split(' ')[1]!, one.querySelectorAll('path, rect, circle').length, `${getComputedStyle(one).color} ${getComputedStyle(one).opacity}`])
      }
      const [kind, shapes, ink] = await seen(/worker-/)
      assert.deepEqual([kind, shapes, ink], ['program', 3, (await seen(/nginx/))[2]])
    }))

  test('a host whose system is not known has no icon, nor a gap where it would be', async () => {
    for (const width of [406, 300]) {
      await on({ live: false, width }, async (page) => {
        const lefts = (): Promise<number[]> => page.locator('.host .who b').evaluateAll((all) => all.map((name) => Math.round(name.getBoundingClientRect().left)))
        const known = await lefts()
        await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, name: 'a-name-that-is-longer-than-there-is-room-for', host: { ...machine.host, platform: null } }))))
        await page.locator('.host .system-icon').first().waitFor({ state: 'detached' })
        const text = await page.locator('.host .how').first().evaluate((node) => Math.round(node.getBoundingClientRect().left))
        assert.deepEqual([new Set(known), new Set(await lefts())], [new Set([text + 21]), new Set([text])])
        assert.equal(await page.locator('.host header').evaluateAll((all) => all.flatMap((one) => [...one.children].filter((child) => child.getBoundingClientRect().right > one.closest('.host')!.getBoundingClientRect().right)).length), 0)
        await page.locator('[data-id="wsl"] .who').click()
        assert.equal(await page.locator('[data-layer="page"] .names .system-icon').count(), 0)
      })
    }
  })

  test('a new reading leaves the focus and an open menu alone', () =>
    on({ live: false, clock: true }, async (page) => {
      await page.locator('[data-id="local"] .who').click()
      await page.getByRole('button', { name: 'Host', exact: true }).focus()
      await page.keyboard.press('Enter')
      await page.keyboard.press('ArrowDown')
      const at = await focused(page)
      await read(page)
      assert.equal(await focused(page), at)
      assert.equal(await page.getByRole('menu').count(), 1)
      await page.keyboard.press('Escape')
      await read(page)
      assert.equal(await focused(page), 'Host')
    }))

  /** What is in front, how far down it is and what has the focus there. */
  const whereabouts = (page: Page): Promise<unknown[]> => Promise.all([layers(page), page.locator('[data-layer]:not([inert]) .scroll').evaluate((list) => list.scrollTop), focused(page)])

  for (const [from, shown] of [['the overview', at(null)], ['a page', at('linux-amd')]] as const) for (const by of ['the arrow', 'Enter', 'Escape']) {
    test(`the settings are a page over ${from}, and ${by} goes back to it, as far down and with the focus there; and from each section to them`, () =>
      on({ ...shown, clock: true, height: 420 }, async (page) => {
        if (from === 'a page') await card(page, 'processes').locator('li').first().waitFor()
        // As far down as it goes: with anything shorter there it would go up.
        const down = await page.locator('[data-layer]:not([inert]) .scroll').evaluate((list) => ((list.scrollTop = list.scrollHeight), list.scrollTop))
        assert.ok(down > 100, String(down))
        await press(page, 'Options')
        await page.keyboard.press('Escape')
        const before = await whereabouts(page)
        assert.deepEqual(before.slice(1), [down, 'Options'])
        const back = async (): Promise<void> => (by === 'the arrow' ? page.locator('[data-layer]:not([inert]) .head .round').click() : page.keyboard.press(by))
        await pressSettings(page)
        assert.deepEqual([await whereabouts(page), await page.locator('.shade').count(), await placesOf(page, '[data-layer="settings"]')], [[['settings'], 0, 'Back'], 0, [[0, 0, 406, 420]]], 'they cover it all, and begin with the way back')
        for (const name of SECTIONS) {
          await openSection(page, name)
          assert.deepEqual([await layers(page), await focused(page), await page.locator('[data-layer="section"] h1').innerText()], [['section'], 'Back to the settings', name])
          await back()
          await page.locator('[data-layer="section"]').waitFor({ state: 'detached' })
          assert.deepEqual([await layers(page), await hasFocus(sectionRow(page, name))], [['settings'], true], name)
        }
        await page.locator('[data-layer="settings"] .head .round').focus()
        // For longer than a list of processes is good for.
        await page.clock.runFor(20_000)
        await back()
        await page.locator('[data-layer="settings"]').waitFor({ state: 'detached' })
        assert.deepEqual(await whereabouts(page), before)
        await read(page)
        assert.deepEqual(await whereabouts(page), before, 'and stays there')
      }))
  }

  test('each section says at its end what is chosen now, which a screen reader hears after its name', () =>
    on({ live: false, settings: { statusBarHosts: [{ id: 'local' }, { id: 'busiest' }] } }, async (page) => {
      await pressSettings(page)
      const says = (): Promise<string[]> => Promise.all(SECTIONS.map(async (name) => (await sectionRow(page, name).ariaSnapshot()).replace(/^- button "(.*)".*$/s, '$1')))
      assert.deepEqual(await says(), ['Hosts 3', 'Status bar This computer, the busiest', 'Appearance Bars, blue', 'Limits'])
      await page.evaluate(() => window.fake.change((all) => all.slice(0, 2)))
      await openSection(page, 'Appearance')
      for (const name of ['Pixels', 'Traffic light']) await page.getByRole('button', { name }).click()
      await page.keyboard.press('Escape')
      const bar = (key: string, value: unknown): Promise<void> => page.evaluate(([key, value]) => window.fake.orca.settings.set(key as string, value as string), [key, value] as const)
      await bar('statusBarHosts', [{ id: 'busiest' }, { id: 'wsl', name: 'Penguin' }])
      await sectionRow(page, 'Status bar').getByText('Penguin').waitFor()
      await bar('memoryStrainedPercent', 80)
      await sectionRow(page, 'Limits').getByText('Changed').waitFor()
      assert.deepEqual(await says(), ['Hosts 2', 'Status bar The busiest, Penguin', 'Appearance Pixels, traffic light', 'Limits Changed'])
      for (const [key, value, said] of [['statusBarHosts', [], 'Only warnings'], ['statusBarOthers', false, 'Nothing'], ['statusBar', 'off', 'Off']] as const) {
        await bar(key, value)
        await sectionRow(page, 'Status bar').getByText(said, { exact: true }).waitFor()
      }
    }))

  test('each group of the settings but the first has a title over it, which a screen reader hears too, and each row an icon in grey', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      const groups = page.locator('[data-layer="settings"] .card')
      const titled = await groups.evaluateAll((all) => all.map((card) => {
        const [group, title] = [card.closest('[role=group][aria-labelledby]'), card.previousElementSibling]
        const says = group && document.getElementById(group.getAttribute('aria-labelledby')!)!
        return [says && says === title ? says.textContent : null, ...[...card.querySelectorAll('.row')].map((row) => `${row.querySelector('.what b')!.textContent}: ${row.firstElementChild!.classList[1]}`)]
      }))
      assert.deepEqual(titled, [
        [null, 'Hosts: host', 'Status bar: gauge', 'Appearance: bars', 'Limits: warning'],
        ['Readings', 'Refresh every: uptime', 'With the panel closed: gauge', 'Save energy: leaf', 'Share this computer\'s readings: eye'],
        ['Alerts', 'Memory running low: memory', 'Disk nearly full: disk'],
        ['Units', 'Temperatures: temperature', 'CPU of each process: processes'],
        ['About', 'Report a problem: bug', 'Star on GitHub: star']
      ])
      for (const name of ['Readings', 'Alerts', 'Units', 'About']) assert.equal(await page.getByRole('group', { name, exact: true }).getByRole('heading', { name, exact: true }).count(), 1, name)
      const greys = await page.locator('[data-layer="settings"] :is(.row > .icon:first-child, [role=group] > h2)').evaluateAll((all) => [...new Set(all.map((one) => getComputedStyle(one).color))])
      assert.deepEqual(greys, [await ink(page.locator('[data-layer="settings"] .now').first())])
      // In sight it goes by the title over it, and by itself it says what it is.
      assert.deepEqual(await page.getByRole('switch').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))), ['Share this computer\'s readings', 'Alert: memory running low', 'Alert: disk nearly full'])
    }))

  test('how many hosts there are is not said until Orca has said which it has, nor while the plugin starts again', () =>
    on(starting(1), async (page) => {
      await pressSettings(page)
      const says = async (): Promise<string> => seen(sectionRow(page, 'Hosts'))
      const hosts = (): Promise<number> => page.evaluate(() => document.querySelectorAll('[data-layer="overview"] .host').length)
      assert.equal(await says(), 'Hosts')
      // This computer is there before the others.
      await page.clock.runFor(1_500)
      assert.equal(await says(), 'Hosts')
      await page.clock.runFor(3_000)
      assert.equal(await says(), 'Hosts 3')
      await restart(page)
      await page.clock.runFor(500)
      assert.equal(await says(), 'Hosts')
      await page.clock.runFor(3_000)
      assert.equal(await says(), 'Hosts 3')
      // Known, although it cannot be asked again just now.
      await page.evaluate(() => window.fake.failList('it timed out'))
      await later(page)
      assert.deepEqual([await says(), await hosts()], ['Hosts 3', 0])
    }))

  test('what is quick to change is changed in its own row, which says its name and what there is now', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      const settings = page.locator('[data-layer="settings"]')
      const { rate, saving, scale } = DEFAULTS
      assert.deepEqual([rate, saving, scale], [2_000, 'never', 'machine'])
      for (const [title, now, next, pref, value] of [['Refresh every', '2\u00a0s', '5\u00a0s', 'rate', 5_000], ['Save energy', 'Never', 'On battery', 'saving', 'battery'], ['CPU of each process', '% of the whole CPU', '% of one core', 'scale', 'core']] as const) {
        const button = settings.getByRole('button', { name: `${title}: ${now}`, exact: true })
        assert.equal(await button.innerText(), now)
        await button.press('Enter')
        assert.deepEqual([await page.getByRole('menuitemcheckbox', { checked: true }).innerText(), await page.getByRole('combobox').count()], [now, 0], `${title}: a menu as the others`)
        await page.getByRole('menuitemcheckbox').filter({ hasText: next }).last().press('Enter')
        const after = settings.getByRole('button', { name: `${title}: ${next}`, exact: true })
        assert.deepEqual([await hasFocus(after), (await saved(page))[pref], await layers(page)], [true, value, ['settings']], title)
      }
      for (const [name, key] of [['Alert: disk nearly full', 'diskAlerts'], ['Alert: memory running low', 'memoryAlerts']] as const) {
        await settings.getByRole('switch', { name, checked: true }).press('Space')
        await settings.getByRole('switch', { name, checked: false }).waitFor()
        await isKept(page, key, false)
      }
      await settings.getByRole('group', { name: 'Temperatures' }).getByRole('button', { name: 'Fahrenheit' }).press('Enter')
      await settings.locator('[aria-pressed="true"]', { hasText: '°F' }).waitFor()
    }))

  test('the language of the status bar and the alerts is not chosen here while the panel has only one, and what was chosen is kept', () =>
    on({ live: false, settings: { language: 'es' } }, async (page) => {
      await pressSettings(page)
      assert.equal(await page.locator('[data-layer="settings"]').getByText(/language|Español/i).count(), 0)
      await page.locator('[data-layer="settings"]').getByRole('group', { name: 'Temperatures' }).getByRole('button', { name: 'Fahrenheit' }).click()
      await isKept(page, 'fahrenheit', true)
      await isKept(page, 'language', 'es')
    }))

  /** One of the limits: its row, what it says and what Orca has kept of all of them. */
  const limit = (page: Page, name: string): Locator => page.locator('[data-layer="section"]').getByRole('group', { name, exact: true })
  const limitsSay = (page: Page): Promise<string[]> => page.locator('[data-layer="section"] output').allInnerTexts()
  const limitsKept = (page: Page): Promise<Record<string, unknown>> => page.evaluate(() => Object.fromEntries(Object.entries(window.fake.settings.values).filter(([key]) => key.endsWith('Percent'))))

  test('each limit goes up and down by one, none past the next, and all are reset to the defaults', () =>
    on({ live: false, settings: { cpuStrainedPercent: 72 } }, async (page) => {
      await pressSettings(page)
      assert.equal(await seen(sectionRow(page, 'Limits')), 'Limits Changed')
      await openSection(page, 'Limits')
      assert.deepEqual(await limitsSay(page), ['70%', '72%', '95%', '75%', '88%', '95%', '90%'])
      assert.deepEqual(await page.locator('[data-layer="section"] .stepper').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))), [
        'CPU: Busy from', 'CPU: Red from', 'CPU: Critical from', 'Memory: Busy from', 'Memory: Red from', 'Memory: Critical from', 'Memory of a Mac: Busy from'
      ])
      const [more, less] = ['More', 'Less'].map((name) => limit(page, 'CPU: Busy from').getByRole('button', { name })) as [Locator, Locator]
      for (const press of [() => more.click(), () => more.press('Enter')]) await press()
      assert.deepEqual([(await limitsSay(page))[0], await more.getAttribute('aria-disabled'), await less.getAttribute('aria-disabled')], ['72%', 'true', 'false'], 'as far as the next one')
      for (const press of [() => more.click({ force: true }), () => more.press('Enter')]) await press()
      assert.deepEqual([(await limitsSay(page)).slice(0, 3), await hasFocus(more)], [['72%', '72%', '95%'], true])
      await isKept(page, 'cpuBusyPercent', 72)
      assert.deepEqual(await limitsKept(page), { cpuStrainedPercent: 72, cpuBusyPercent: 72 }, 'only what is another')
      const most = limit(page, 'Memory: Critical from').getByRole('button', { name: 'More' })
      for (let i = 0; i < 6; i += 1) await most.press('Enter')
      assert.deepEqual([(await limitsSay(page))[5], await most.getAttribute('aria-disabled')], ['100%', 'true'])
      const usual = page.getByRole('button', { name: 'Reset to defaults' })
      assert.equal(await usual.getAttribute('aria-disabled'), 'false')
      await usual.press('Enter')
      await isKept(page, 'memoryCriticalPercent', 95)
      assert.deepEqual([await limitsSay(page), await usual.getAttribute('aria-disabled'), await hasFocus(usual)], [['70%', '85%', '95%', '75%', '88%', '95%', '90%'], 'true', true])
      await isKept(page, 'cpuStrainedPercent', 85)
      await page.keyboard.press('Escape')
      assert.equal(await seen(sectionRow(page, 'Limits')), 'Limits')
    }))

  test('the limits say what comes of being busy or in red, the alert of the memory by its name, and what a Mac goes by', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      const alert = await page.locator('[data-layer="settings"]').getByText('Memory running low', { exact: true }).innerText()
      await openSection(page, 'Limits')
      const note = (name: string): Promise<string> => page.getByRole('group', { name, exact: true }).locator('p.about').innerText()
      assert.equal(await note('CPU'), "Busy is only a word beside the host's name. From red on it is a warning, which the status bar can show too.")
      assert.equal(await note('Memory'), `When it is red you also get an alert, if "${alert}" is on.`)
      assert.equal(await note('Memory of a Mac'), 'macOS keeps its memory full on purpose, so a Mac turns red by its memory pressure, and not by how much is in use. This only marks it as busy.')
    }))

  test('a limit goes on while its button is held, wherever the pointer is, and is kept once it has stopped', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      await pressSettings(page, 'Limits')
      await page.evaluate(() => {
        const { settings } = window.fake
        const set = settings.set
        window.written = []
        settings.set = window.fake.orca.settings.set = (key, value) => (window.written.push([key, value]), set(key, value))
      })
      const box = (await limit(page, 'Memory: Red from').getByRole('button', { name: 'Less' }).boundingBox())!
      await page.mouse.move(box.x + 5, box.y + 5)
      await page.mouse.down()
      const says = async (): Promise<string> => (await limitsSay(page))[4]!
      assert.equal(await says(), '87%', 'at once')
      await page.clock.runFor(300)
      assert.equal(await says(), '87%')
      await page.clock.runFor(400)
      const far = Number.parseInt(await says())
      assert.ok(far <= 84 && far > 75, String(far))
      await page.mouse.move(5, 300)
      await page.clock.runFor(5_000)
      assert.deepEqual([await says(), await page.evaluate(() => window.written)], ['75%', []], 'as far as the one before')
      await page.mouse.up()
      await page.clock.runFor(1_000)
      assert.deepEqual([await says(), await page.evaluate(() => window.written)], ['75%', [['memoryStrainedPercent', 75]]])
      // So are several presses in a row, and at once when somebody goes to something else.
      const more = limit(page, 'Memory: Red from').getByRole('button', { name: 'More' })
      for (let i = 0; i < 3; i += 1) await more.click()
      for (let i = 0; i < 2; i += 1) await more.press('Enter')
      assert.deepEqual([await says(), await page.evaluate(() => window.written.length)], ['80%', 1])
      await page.keyboard.press('Tab')
      assert.deepEqual(await page.evaluate(() => window.written.slice(1)), [['memoryStrainedPercent', 80]])
    }))

  test('a limit that Orca does not keep is as it was, and that is said under it', () =>
    on({ live: false, refuses: true }, async (page) => {
      await pressSettings(page, 'Limits')
      await limit(page, 'CPU: Red from').getByRole('button', { name: 'More' }).click()
      const said = page.getByRole('status').getByText('Orca did not save it')
      await said.waitFor()
      assert.deepEqual([(await limitsSay(page))[1], await page.locator('.choice', { has: said }).locator('.what b').innerText()], ['85%', 'Red from'])
      await fits(page, 'section')
    }))

  test('while Orca does not say the settings there is no limit to change, and nothing is said to be chosen', () =>
    on({ live: false, silent: true }, async (page) => {
      await pressSettings(page)
      assert.deepEqual([await seen(sectionRow(page, 'Limits')), await seen(sectionRow(page, 'Status bar'))], ['Limits', 'Status bar'])
      await openSection(page, 'Limits')
      const buttons = page.locator('[data-layer="section"] :is(.stepper button, .act)')
      assert.deepEqual([new Set(await limitsSay(page)), await buttons.evaluateAll((all) => all.every((one) => one.getAttribute('aria-disabled') === 'true'))], [new Set(['–']), true])
      for (const one of [buttons.first(), buttons.last()]) await one.press('Enter')
      assert.deepEqual(await limitsKept(page), {})
    }))

  /** What goes on and off in what is open, by its name. */
  const turn = (page: Page, name: string): Locator => page.locator('[data-layer]:not([inert])').getByRole('switch', { name, exact: true })

  test('with the panel closed the hosts are read as often as is chosen, which can be what it was before', () =>
    on({ live: false, settings: { slowIntervalSeconds: 45 } }, async (page) => {
      await pressSettings(page)
      const name = 'With the panel closed, read every'
      assert.match((await picker(page, name).getAttribute('title'))!, /^How often the hosts are read for the status bar, the alerts and the graphs\. With the panel open, those that are not on screen/)
      assert.deepEqual(await offered(page, name), ['15 s', '30 s', '45 s, chosen', '1 min', '5 min', '10 min', '1 hour'])
      await pick(page, name, '5\u00a0min')
      await isKept(page, 'slowIntervalSeconds', 300)
      assert.equal(plain((await picker(page, name).getAttribute('aria-label'))!), `${name}: 5 min`)
    }))

  test('this computer shares its readings or not, beside who with, and all that it is on pointing at that', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      const share = turn(page, 'Share this computer\'s readings')
      const row = page.locator('[data-layer="settings"] .choice', { has: page.getByRole('switch', { name: 'Share this computer\'s readings' }) })
      assert.equal(await row.locator('.what > small .cut').innerText(), 'With paired computers')
      const all = await row.locator('.what > small > [title]').getAttribute('title')
      for (const part of [/names, owners and use of the busiest processes/, /Any computer paired with this one can read them, and so can anyone who can run the orca command here/, /With this off, paired computers still see its memory and, except on Windows, an estimate of its CPU/]) assert.match(all!, part)
      for (const on of [false, true]) {
        await share.click()
        await isKept(page, 'beacon', on)
        assert.equal(await share.getAttribute('aria-checked'), String(on))
      }
    }))

  test('while Orca does not say the settings it is not said whether they are shared, and it is by itself as soon as it does', () =>
    on({ live: false, clock: true, silent: true, settings: { beacon: false } }, async (page) => {
      await pressSettings(page)
      const share = turn(page, 'Share this computer\'s readings')
      assert.equal(await share.count(), 0)
      await page.evaluate(() => void (window.fake.settings.silent = false))
      await page.clock.runFor(6_000)
      await share.waitFor()
      assert.equal(await share.getAttribute('aria-checked'), 'false')
    }))

  /** Has every word of what is in front, and what is said on pointing at it, some 40 % longer, as in another language:
   *  longer words are worse than more of them. */
  const lengthen = (page: Page): Promise<void> =>
    page.locator('[data-layer]:not([inert])').evaluate((layer) => {
      const longer = (text: string): string => text.replace(/\p{L}{3,}/gu, (word) => word + word.slice(-Math.round(word.length * 0.4)))
      const texts = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
      while (texts.nextNode()) (texts.currentNode as Text).data = longer((texts.currentNode as Text).data)
      for (const name of ['title', 'data-text']) for (const one of layer.querySelectorAll(`[${name}]`)) one.setAttribute(name, longer(one.getAttribute(name)!))
    })

  /** All that a press can change: what is open, what is kept here and in Orca, what is being chosen or written, and what has
   *  the focus. */
  type Left = { front: string; kept: string; menus: number; focus: string }
  const left = (page: Page): Promise<Left> =>
    page.evaluate((key) => ({
      front: document.querySelector<HTMLElement>('[data-layer]:not([inert])')!.dataset.layer!,
      kept: localStorage.getItem(key) + JSON.stringify(window.fake.settings.values),
      menus: document.querySelectorAll('[role=menu], input').length,
      focus: document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.outerHTML
    }), PREFS)

  for (const name of SECTIONS) {
    test(`a double click on ${name} opens it and changes nothing in it, wherever it is pressed and at any width`, () =>
      on({ live: false, settings: { statusBarHosts: [{ id: 'local' }, { id: 'wsl' }] } }, async (page) => {
        await pressSettings(page)
        await openSection(page, name)
        const once = await left(page)
        assert.equal(once.front, 'section')
        await page.keyboard.press('Escape')
        for (const width of WIDTHS) {
          await resize(page, width)
          const { x, y, width: wide, height } = (await sectionRow(page, name).boundingBox())!
          for (const [i, part] of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95].entries()) {
            await page.mouse.dblclick(x + wide * part, y + height * (i % 2 ? 0.2 : 0.8))
            await drawn(page)
            assert.deepEqual(await left(page), once, `${width} px, ${part}`)
            await page.keyboard.press('Escape')
          }
        }
      }))
  }

  test('nor does the second press of a double click do anything in whatever else comes over what was pressed, but going back twice does', async () => {
    const covers: [what: string, shown: Shown, first: ((page: Page) => Promise<unknown>) | null, opener: (page: Page) => Locator, over: string][] = [
      ['a host', {}, null, (page) => page.locator('[data-id="linux-amd"] .who'), 'page'],
      ['a component, from the overview', {}, null, (page) => graph(page, 'wsl', 'cpu'), 'part'],
      ['a component, from the page of its host', at('linux-amd'), null, (page) => card(page, 'cpu'), 'part'],
      ['the settings', {}, (page) => press(page, 'Options'), (page) => page.getByRole('menuitem', { name: 'Settings' }), 'settings'],
      ['the limits, whose buttons act as they are pressed', {}, (page) => pressSettings(page), (page) => sectionRow(page, 'Limits'), 'section'],
      ['how a host is connected to, straight from its row', { scene: 'ssh' }, (page) => pressSettings(page, 'Hosts'), (page) => page.locator('[data-layer="section"]').getByRole('button', { name: /^render-box/ }), 'setup'],
      ['a new host over SSH', {}, (page) => adder(page).click(), (page) => way(page, 'Over SSH'), 'setup'],
      ['how to add one with Orca', {}, (page) => adder(page).click(), (page) => way(page, 'With Orca'), 'add']
    ]
    // With what moves too: by the second press it is all there. And with the clock stopped: a host that is waited for is kept
    // in another way once that takes too long.
    await Promise.all(covers.flatMap((cover) => [true, false].map((calm) => [cover, calm] as const)).map(([[what, shown, first, opener, over], calm]) => on({ live: false, clock: 'stopped', height: 700, ...shown, calm }, async (page) => {
      for (const part of [0.1, 0.5, 0.9]) {
        await first?.(page)
        await opener(page).scrollIntoViewIfNeeded()
        await settled(page)
        const { x, y, width, height } = (await opener(page).boundingBox())!
        const after: Left[] = []
        for (const clickCount of [1, 2]) {
          await page.mouse.move(x + width * part, y + height / 2)
          await page.mouse.down({ clickCount })
          await page.mouse.up({ clickCount })
          await page.locator(`[data-layer="${over}"]`).waitFor()
          await settled(page)
          await later(page)
          after.push(await left(page))
        }
        assert.deepEqual([after[0]!.front, after[1]], [over, after[0]], `${what}, ${part}`)
        const start = shown.prefs ? 'page' : 'overview'
        while ((await layers(page))[0] !== start) await page.keyboard.press('Escape')
        await page.locator(`[data-layer="${over}"]`).waitFor({ state: 'detached' })
      }
    })))
    await on({ live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      await page.locator('[data-layer="section"] .head .round').dblclick()
      assert.deepEqual(await layers(page), ['overview'])
    })
  })

  test('nor in what was under what the first one closed, nor in what is in its place on another page', async () => {
    const ends: [what: string, shown: Shown, first: (page: Page) => Promise<unknown>, pressed: (page: Page) => Locator, at: { x: number; y: number } | undefined, after: string][] = [
      ['around how to add one', {}, (page) => adder(page).click().then(() => way(page, 'With Orca').click()), (page) => page.locator('.shade'), { x: 200, y: 120 }, 'overview'],
      ['around a new host over SSH', {}, (page) => adder(page).click().then(() => way(page, 'Over SSH').click()), (page) => page.locator('.shade'), { x: 200, y: 30 }, 'overview'],
      ['the cross of a component', at('linux-amd'), (page) => card(page, 'cpu').click(), (page) => sheet(page).getByRole('button', { name: 'Close' }), undefined, 'page'],
      ['the other host of its computer', { ...at('its-windows'), scene: 'windows' }, async () => undefined, (page) => page.locator('[data-layer="page"] .link', { hasText: 'Its WSL' }), undefined, 'page']
    ]
    await Promise.all(ends.map(([what, shown, first, pressed, position, over]) => on({ live: false, height: 700, ...shown }, async (page) => {
      await first(page)
      const button = pressed(page)
      await button.scrollIntoViewIfNeeded()
      const { x, y, width, height } = (await button.boundingBox())!
      await page.mouse.move(x + (position?.x ?? width / 2), y + (position?.y ?? height / 2))
      const after: string[] = []
      for (const clickCount of [1, 2]) {
        await page.mouse.down({ clickCount })
        await page.mouse.up({ clickCount })
        await drawn(page)
        after.push(JSON.stringify([await left(page), await page.locator('[data-layer="page"] h1').allInnerTexts()]))
      }
      assert.deepEqual([(await left(page)).front, after[1]], [over, after[0]], what)
    })))
  })

  /** The menus where something is chosen, and how each is opened from wherever its last choice has left the panel. */
  const inFront = (page: Page): Promise<string> => layers(page).then(([front]) => front!)
  const fromSettings = (open: (page: Page) => Promise<unknown>, section?: Section) => async (page: Page): Promise<void> => {
    if ((await inFront(page)) === 'overview') await pressSettings(page, section)
    await open(page)
  }
  const onHost = (name: string) => async (page: Page): Promise<void> => {
    if ((await inFront(page)) === 'overview') await page.locator('[data-id="linux-amd"] .who').click()
    await page.locator('[data-layer="page"]').getByRole('button', { name, exact: true }).click()
  }
  const MENUS: Record<string, { open: (page: Page) => Promise<void>; /** What it is opened from. */ from: string; count: number }> = {
    'the rate': { open: fromSettings((page) => picker(page, 'Refresh every').click()), from: 'settings', count: 7 },
    'saving energy': { open: fromSettings((page) => picker(page, 'Save energy').click()), from: 'settings', count: 3 },
    'the CPU of each process': { open: fromSettings((page) => picker(page, 'CPU of each process').click()), from: 'settings', count: 2 },
    'how often they are read with the panel closed': { open: fromSettings((page) => picker(page, 'With the panel closed, read every').click()), from: 'settings', count: 6 },
    'the ways to add a computer': { open: fromSettings((page) => adder(page, 'section').click(), 'Hosts'), from: 'section', count: 2 },
    'the title of a host': { open: onHost('Host'), from: 'page', count: 4 },
    'the options of a host': { open: onHost('Options'), from: 'page', count: 4 }
  }
  for (const [what, { open, from, count }] of Object.entries(MENUS)) {
    test(`the second press of a double click in the menu of ${what} is for nothing that is under it, whichever is chosen and at any width`, () =>
      on({ live: false, height: 700 }, async (page) => {
        for (const width of [420, 320, 240]) for (let i = 0; i < count; i += 1) for (const part of [0.2, 0.8]) {
          await resize(page, width, 700)
          await open(page)
          const items = page.getByRole('menu').locator('button')
          assert.equal(await items.count(), count)
          const box = (await items.nth(i).boundingBox())!
          const after: Left[] = []
          for (const clickCount of [1, 2]) {
            await page.mouse.move(box.x + box.width * part, box.y + box.height / 2)
            await page.mouse.down({ clickCount })
            await page.mouse.up({ clickCount })
            await drawn(page)
            after.push(await left(page))
          }
          assert.deepEqual(after[1], after[0], `the ${i + 1}th at ${width} px`)
          while (!['overview', from].includes(await inFront(page))) await page.keyboard.press('Escape')
        }
      }))
  }

  test('a second press of what opens a menu chooses nothing in it, where there is no room for it but over its button', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      await resize(page, 420, 300)
      const button = picker(page, 'Refresh every')
      await button.evaluate((button) => button.scrollIntoView({ block: 'center' }))
      const box = (await button.boundingBox())!
      for (const clickCount of [1, 2]) {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await page.mouse.down({ clickCount })
        await page.mouse.up({ clickCount })
        await drawn(page)
      }
      const menu = (await page.getByRole('menu').boundingBox())!
      assert.ok(menu.y < box.y && menu.y + menu.height > box.y + box.height, 'it is over the button')
      await page.keyboard.press('Escape')
      assert.equal(await button.getAttribute('aria-label'), 'Refresh every: 2\u00a0s')
    }))

  /** What makes the settings longer or shorter, and which of the sections it changes. */
  const STATES: Record<string, [shown: Shown, changes: readonly Section[]]> = {
    'as they come': [{}, SECTIONS],
    'with two hosts in the bar, and a rate that uses more': [having({ settings: { statusBarHosts: [{ id: 'linux-amd' }, { id: 'busiest' }] } }, { rate: 100, colors: 'traffic', scale: 'core' }), ['Status bar', 'Appearance']],
    'saving energy': [having({}, { saving: 'always' }), []],
    'with the Windows of some WSLs': [{ scene: 'windows' }, ['Hosts']],
    'with the WSLs of this Windows': [{ scene: 'wsls', wsls: ['unused', 'no-interop'] }, ['Hosts']],
    'with none in the bar': [{ settings: { statusBarHosts: [] } }, ['Status bar']],
    'with a limit changed, and its readings not shared': [{ settings: { beacon: false, cpuCriticalPercent: 100 } }, ['Limits']]
  }
  for (const [what, [shown, changes]] of Object.entries(STATES)) for (const isLong of [false, true]) {
    test(`the settings ${what}${isLong ? ', in longer words,' : ' have only what is about FleetStats to scroll to in a panel of 420 by 700, and'} have nothing cut at any width`, () =>
      // In the font that Orca has.
      on({ ...shown, live: false, css: FONT }, async (page) => {
        await pressSettings(page)
        if (isLong) await lengthen(page)
        await fits(page, 'settings')
        await resize(page, 420, 700)
        // Longer words take more lines.
        const [ends, height] = await page.locator('[data-layer="settings"]').evaluate((layer) => [[...layer.querySelectorAll('.card')].map((card) => card.getBoundingClientRect().bottom), layer.clientHeight] as const)
        if (!isLong) assert.ok(ends.at(-2)! <= height, `${ends} of ${height}`)
        for (const name of changes) {
          await page.locator('[data-layer="settings"] .card button').nth(SECTIONS.indexOf(name)).press('Enter')
          await page.locator('[data-layer="section"]').waitFor()
          if (isLong) await lengthen(page)
          await fits(page, 'section', name)
          await page.keyboard.press('Escape')
          await page.locator('[data-layer="section"]').waitFor({ state: 'detached' })
        }
      }))
  }

  test('the settings change every graph at once and are kept', () =>
    on({ live: false, calm: false }, async (page) => {
      await page.getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'Settings' }).click()
      const settings = page.locator('[data-layer="settings"]')
      await sectionRow(page, 'Appearance').click()
      const appearance = page.locator('[data-layer="section"]')
      const behind = page.locator('[data-layer="overview"] .plot').first()
      assert.equal(await behind.locator('.mean').count() > 0, true, 'bars to begin with')
      await appearance.getByRole('button', { name: 'Lines' }).click()
      assert.equal(await behind.locator('path.line').count(), 2, 'of the processor, one on the other')
      await appearance.getByRole('button', { name: 'Heatmap' }).click()
      assert.equal(await behind.locator('stop.h4').count() > 0, true)
      await appearance.getByRole('button', { name: 'Pixels' }).click()
      assert.equal(await behind.locator('path.pixels').count(), 2)
      await appearance.getByRole('button', { name: 'Back to the settings' }).click()
      await appearance.waitFor({ state: 'detached' })
      await settings.getByRole('button', { name: /^Refresh every/ }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Every 0.5 s' }).click()
      assert.deepEqual(await watched(page), { id: null, intervalMs: 500 })
      assert.match(await settings.innerText(), /uses more CPU/)
      await page.keyboard.press('Escape')
      await settings.waitFor({ state: 'detached' })
      await cover(page, '5 min')
      await page.reload()
      await page.locator('path.pixels').first().waitFor()
      const { style, colors, rate, minutes } = await saved(page)
      assert.deepEqual({ style, colors, rate, minutes }, { style: 'pixels', colors: 'heatmap', rate: 500, minutes: 5 })
      assert.equal(await covered(page), '5m')
    }))

  const says = (page: Page): Promise<string[]> => choices(page, 'Status bar')
  const choice = (page: Page, setting: string): Locator => page.locator('[data-layer]:not([inert])').getByRole('group', { name: setting })
  /** Until that is what is chosen, and not only pressed. */
  const isChosen = (page: Page, setting: string, name: string): Promise<void> => choice(page, setting).locator('[aria-pressed="true"]', { hasText: name }).waitFor()
  const barIs = (page: Page, name: 'Off' | 'On'): Promise<void> => isChosen(page, 'Status bar', name)
  const turnBar = (page: Page, name: 'Off' | 'On'): Promise<void> => choice(page, 'Status bar').getByRole('button', { name, exact: true }).click()
  /** What Orca has of the status bar. */
  const barKept = (page: Page): Promise<Record<string, unknown>> => page.evaluate(() => Object.fromEntries(Object.entries(window.fake.settings.values).filter(([key]) => key.startsWith('statusBar'))))

  test('the status bar goes off and on in the settings too, which are those of Orca and no copy of them', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page, 'Status bar')
      assert.deepEqual([await says(page), await barKept(page)], [['Off false', 'On true'], {}])
      for (const [name, value] of [['Off', 'off'], ['On', 'local']] as const) {
        await turnBar(page, name)
        await barIs(page, name)
        await isKept(page, 'statusBar', value)
        assert.deepEqual([await barKept(page), await barCard(page).locator('.rows').count()], [{ statusBar: value }, name === 'On' ? 1 : 0])
      }
      assert.ok(!Object.keys(await saved(page)).some((key) => key.startsWith('statusBar')))
      await page.evaluate(() => window.fake.orca.settings.set('statusBar', 'off'))
      await barIs(page, 'Off')
    }))

  test('who had all the hosts has the busiest, which comes back after being off, or is what they change', () =>
    on({ live: false, settings: { statusBar: 'all', statusBarHosts: [{ id: 'wsl' }] } }, async (page) => {
      await pressSettings(page, 'Status bar')
      assert.deepEqual([await says(page), await barRows(page), await sample(page)], [['Off false', 'On true'], ['busiest'], 'desk-wsl 34% · 61%'])
      assert.deepEqual(await barKept(page), { statusBar: 'all', statusBarHosts: [{ id: 'wsl' }] }, 'and nothing is written for looking at it')
      await turnBar(page, 'Off')
      await barIs(page, 'Off')
      await isKept(page, 'statusBar', 'off')
      await turnBar(page, 'On')
      await barRow(page, 'busiest').waitFor()
      await isKept(page, 'statusBar', 'all')
      assert.deepEqual([await barRows(page), await barKept(page)], [['busiest'], { statusBar: 'all', statusBarHosts: [{ id: 'busiest' }] }], 'which an earlier version understands')
      await addHost(page).click()
      await page.getByRole('menuitem', { name: 'This computer' }).click()
      await isKept(page, 'statusBar', 'local')
      assert.deepEqual([await barRows(page), await barKept(page)], [['busiest', 'local'], { statusBar: 'local', statusBarHosts: [{ id: 'busiest' }, { id: 'local' }] }])
    }))

  test('this computer is said to be it before the first reading too', () =>
    on({ wait: 'always', prefs: { [PREFS]: { last: were('local wsl', 'linux-amd') } } }, async (page) => {
      await pressSettings(page, 'Status bar')
      assert.equal(await seen(barRow(page, 'local').locator('.who')), 'This computer')
    }))

  test('and what Orca does not keep is not chosen, which is said there and not beside another', () =>
    on({ live: false, refuses: true, settings: { statusBar: 'all' } }, async (page) => {
      await pressSettings(page, 'Status bar')
      await turnBar(page, 'Off')
      const said = page.getByText('Orca did not save it')
      await said.waitFor()
      assert.deepEqual([await says(page), await barRows(page)], [['Off false', 'On true'], ['busiest']])
      assert.deepEqual([await said.count(), await page.locator('section', { has: said }).locator('h2').innerText()], [1, 'Status bar'])
    }))

  /** The hosts of the status bar in the settings: their rows, what the sample says and what Orca has kept of them. */
  const barCard = (page: Page): Locator => page.locator('[data-layer="section"] .card', { has: page.getByRole('group', { name: 'Status bar' }) })
  const barRow = (page: Page, id: string): Locator => barCard(page).locator(`li[data-id="${id}"]`)
  const barRows = (page: Page): Promise<string[]> => barCard(page).locator('li').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.id!))
  const sample = async (page: Page): Promise<string> => seen(barCard(page).locator('.bar'))
  const inBar = async (page: Page): Promise<unknown> => (await barKept(page)).statusBarHosts
  const addHost = (page: Page): Locator => barCard(page).getByRole('button', { name: 'Add a host', exact: true })
  const BAR = '[{"id":"local"},{"id":"wsl"}]'
  /** With this computer and another in it. */
  const two = (shown: Shown = {}): Shown => ({ live: false, settings: { statusBarHosts: JSON.parse(BAR) }, ...shown })

  test('a host is added to the status bar from a menu with the busiest and all of them, each with its logo, and is seen in the sample at once', () =>
    on({ live: false, scene: 'ten' }, async (page) => {
      await pressSettings(page, 'Status bar')
      assert.deepEqual([await barRows(page), await sample(page), await inBar(page) ?? null], [['local'], '34% · 61%', null], 'this computer, for who has chosen nothing')
      await addHost(page).click()
      const items = page.getByRole('menu').getByRole('menuitem')
      const names = (await items.allInnerTexts()).map((name) => name.trim())
      assert.deepEqual([names.length, names[0], await items.first().locator('.icon.gauge').count(), await items.locator('.system-icon').count(), names.some((name) => name.includes('This computer'))], [10, 'The busiest', 1, 8, false], 'but for one of which nothing has been read')
      assert.match(names[1]!, /^\S+\s+WSL$/)
      // What is before each name begins as near the edge as the end of a line is to the other, with no room for a tick.
      const [menu, first] = (await placesOf(page, '.menu, .menu button:first-child .name > :first-child')) as [number[], number[]]
      assert.ok(first[0]! - menu[0]! <= 16, `${first[0]! - menu[0]!} px`)
      await items.nth(2).click()
      await barCard(page).locator('li').nth(1).waitFor()
      assert.match(await sample(page), /^34% · 61% \| \S+ 64% · 48%$/)
      const [, id] = await barRows(page)
      assert.deepEqual(await inBar(page), [{ id: 'local' }, { id, was: names[2]! }])
      assert.equal(await addHost(page).count(), 0, 'two are the most there can be')
      assert.ok(await hasFocus(barRow(page, id!).locator('.pen')), 'and the focus is in what has come')
      assert.equal('statusBarHosts' in (await saved(page)), false, 'Orca keeps it, and the panel no copy of it')
    }))

  test('a menu with a tick or an icon in it goes on with room for them before the rest', () =>
    on({ live: false }, async (page) => {
      await page.getByRole('button', { name: 'Options' }).click()
      const [marks, items] = [page.getByRole('menu').locator('.mark'), page.getByRole('menu').locator('[role^=menuitem]')]
      assert.ok((await items.count()) > 1)
      assert.equal(await marks.count(), await items.count())
    }))

  test('the busiest is a row as the others, with nothing to write nor a GPU, and says which ones it is of', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page, 'Status bar')
      await addHost(page).click()
      await page.getByRole('menuitem', { name: 'The busiest' }).click()
      const row = barRow(page, 'busiest')
      await row.waitFor()
      assert.deepEqual([await seen(row), await row.locator('button').count(), await sample(page)], ['The busiest of the others', 2, '34% · 61% | desk-wsl 64% · 48%'])
      assert.ok(await hasFocus(row.locator('.out')))
      await row.locator('button.grip').press('Alt+ArrowUp')
      assert.deepEqual([await barRows(page), await sample(page)], [['busiest', 'local'], 'desk-wsl 34% · 61% | 64% · 48%'])
      await barRow(page, 'local').locator('.out').click()
      assert.deepEqual([await seen(row), await inBar(page)], ['The busiest', [{ id: 'busiest' }]])
      await row.locator('.out').click()
      assert.deepEqual([await barRows(page), await inBar(page)], [[], []])
    }))

  test('with only one host more there is a menu, for the busiest too, and with only this computer neither', async () => {
    await on({ live: false, scene: 'three' }, async (page) => {
      await page.evaluate(() => window.fake.change((all) => all.slice(0, 2)))
      await pressSettings(page, 'Status bar')
      await addHost(page).click()
      assert.deepEqual((await page.getByRole('menuitem').allInnerTexts()).map((text) => text.trim().split(/\s{2,}|\n/)[0]), ['The busiest', 'desk-wsl'])
    })
    await on({ live: false, scene: 'one' }, async (page) => {
      await pressSettings(page, 'Status bar')
      assert.deepEqual([await barRows(page), await addHost(page).count()], [['local'], 0])
      await barRow(page, 'local').getByRole('button', { name: /^Take/ }).click()
      await addHost(page).click()
      assert.deepEqual([await barRows(page), await page.getByRole('menu').count()], [['local'], 0])
    })
  })

  test('a double click on a cross takes out only that one: what comes to its place does not hear the second press', async () => {
    for (const calm of [true, false]) {
      await on(two({ calm, clock: true }), async (page) => {
        await pressSettings(page, 'Status bar')
        await settled(page)
        await barRow(page, 'local').locator('.out').dblclick()
        await read(page)
        assert.deepEqual([await barRows(page), await inBar(page)], [['wsl'], [{ id: 'wsl' }]])
        // The last one: what adds another is in its place.
        await barRow(page, 'wsl').locator('.out').dblclick()
        await read(page)
        assert.deepEqual([await barRows(page), await page.getByRole('menu').count()], [[], 0])
        await addHost(page).click()
        await page.getByRole('menu').waitFor()
      })
    }
    await on({ live: false, scene: 'one', clock: true }, async (page) => {
      await pressSettings(page, 'Status bar')
      await barRow(page, 'local').locator('.out').dblclick()
      await read(page)
      assert.deepEqual(await inBar(page), [])
      // Nor what is in the row that comes, wherever it is pressed.
      const { width } = (await addHost(page).boundingBox())!
      for (let x = 8; x < width; x += 24) {
        await addHost(page).dblclick({ position: { x, y: 19 } })
        await read(page)
        assert.deepEqual([await inBar(page), await barCard(page).getByRole('textbox').count()], [[{ id: 'local' }], 0], `${x} px`)
        await barRow(page, 'local').locator('.out').click()
      }
    })
  })

  test('any can be taken out, also the last one, which is kept as a choice; the keyboard is then on what adds one', () =>
    on(two(), async (page) => {
      await pressSettings(page, 'Status bar')
      for (const [name, left, says] of [['This computer', ['wsl'], 'desk-wsl 34% · 61%'], ['desk-wsl', [], 'Only when a host is over a limit']] as const) {
        await barCard(page).getByRole('button', { name: `Take ${name} out of the status bar` }).press('Enter')
        await drawn(page)
        assert.deepEqual([await barRows(page), await sample(page), await focused(page) === 'BUTTON' && await hasFocus(addHost(page))], [left, says, true], name)
      }
      assert.deepEqual(await inBar(page), [])
      await page.keyboard.press('Enter')
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await barRow(page, 'wsl').waitFor()
      assert.deepEqual(await barRows(page), ['wsl'], 'in the order that they are added')
      assert.ok(await hasFocus(addHost(page)), 'one more can be')
    }))

  test('whether the others come when they are over a limit is the last row, and it says what there is with none', () =>
    on({ live: false, settings: { statusBarHosts: [] } }, async (page) => {
      await pressSettings(page, 'Status bar')
      const others = barCard(page).getByRole('button', { name: 'Show any host over a limit' })
      const row = barCard(page).locator('.rows > :last-child')
      const state = async (): Promise<unknown[]> => [await others.getAttribute('aria-pressed'), await others.innerText(), await sample(page), (await barKept(page)).statusBarOthers ?? null]
      assert.deepEqual(await state(), ['true', 'On', 'Only when a host is over a limit', null])
      assert.equal(await row.getByTitle('A host over a limit is shown here instead of these.').count(), 1)
      await others.click()
      assert.deepEqual(await state(), ['false', 'Off', 'Nothing', false])
      assert.equal(await row.getByTitle('Hosts that are not in the bar are not shown there when they are over a limit. Their alerts still come.').locator('.spoken').count(), 1, 'and what that does, to a screen reader too')
      await others.press('Space')
      assert.deepEqual(await state(), ['true', 'On', 'Only when a host is over a limit', true])
      assert.equal(await row.locator('button').count(), 1, 'it is always there, and always the last')
    }))

  test('the GPU goes on and off where the host tells how busy it is, and is not there where it does not', () =>
    on({ live: false, settings: { statusBarHosts: [{ id: 'wsl' }, { id: 'linux-amd' }] } }, async (page) => {
      await pressSettings(page, 'Status bar')
      const gpu = (id: string): Locator => barRow(page, id).getByRole('button', { name: /^GPU of/ })
      assert.deepEqual([await gpu('wsl').count(), await gpu('linux-amd').getAttribute('aria-pressed'), await gpu('linux-amd').getAttribute('aria-label')], [0, 'false', 'GPU of render-box'])
      await gpu('linux-amd').click()
      assert.deepEqual([await gpu('linux-amd').getAttribute('aria-pressed'), await sample(page), await inBar(page)], ['true', 'desk-wsl 34% · 61% | render-box 64% · 48% · 97%', [{ id: 'wsl' }, { id: 'linux-amd', gpu: true }]])
      await gpu('linux-amd').press('Space')
      assert.deepEqual([await sample(page), await inBar(page)], ['desk-wsl 34% · 61% | render-box 64% · 48%', [{ id: 'wsl' }, { id: 'linux-amd' }]])
    }))

  test('each can have a name only for the bar, this computer too, which has none until it is written', () =>
    on(two(), async (page) => {
      await pressSettings(page, 'Status bar')
      const pen = (name: string): Locator => barCard(page).getByRole('button', { name: `Name of ${name} in the status bar` })
      const field = barCard(page).getByRole('textbox', { name: 'Name', exact: true })
      await pen('This computer').press('Enter')
      assert.deepEqual(await field.evaluate((input: HTMLInputElement) => [input.value, input.placeholder, input === document.activeElement]), ['', 'No name', true])
      await page.keyboard.type('me')
      await page.keyboard.press('Enter')
      await field.waitFor({ state: 'detached' })
      await drawn(page)
      assert.ok(await hasFocus(pen('me')))
      assert.deepEqual([await sample(page), await seen(barRow(page, 'local').locator('.who'))], ['me 34% · 61% | desk-wsl 64% · 48%', 'me This computer'], 'the new one first, and beside it the one of always')
      await pen('desk-wsl').click()
      assert.deepEqual(await field.evaluate((input: HTMLInputElement) => [input.value, input.placeholder]), ['desk-wsl', 'desk-wsl'])
      await field.fill('x'.repeat(60))
      await page.keyboard.press('Enter')
      await field.waitFor({ state: 'detached' })
      assert.match(await sample(page), /^me 34% · 61% \| x{22} 64% · 48%$/, 'no longer than it can be there')
      assert.equal(await seen(barRow(page, 'wsl').locator('.who')), `${'x'.repeat(22)} desk-wsl`)
      await pen('x'.repeat(22)).click()
      await field.fill('Pen')
      await page.keyboard.press('Escape')
      assert.deepEqual([await layers(page), await inBar(page)], [['section'], [{ id: 'local', name: 'me' }, { id: 'wsl', name: 'x'.repeat(22) }]])
      for (const name of ['me', 'x'.repeat(22)]) {
        await pen(name).click()
        await field.fill('')
        await page.keyboard.press('Enter')
        await field.waitFor({ state: 'detached' })
      }
      assert.deepEqual([await sample(page), await inBar(page)], ['34% · 61% | desk-wsl 64% · 48%', JSON.parse(BAR)])
      assert.equal(await page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.rename').length), 0, 'in the panel each is called as it was')
    }))

  test('a row is dragged to the place of the other, and Escape puts it back; what is pressed in it does not move it', () =>
    on(two({ calm: false }), async (page) => {
      await pressSettings(page, 'Status bar')
      await settled(page)
      assert.equal(await barCard(page).locator('button.grip').count(), 2)
      for (const [from, by, order] of [[barRow(page, 'local').locator('b'), 34, ['wsl', 'local']], [barRow(page, 'local').locator('button.grip'), -34, ['local', 'wsl']]] as const) {
        await dragRow(page, from, by)
        assert.match((await barRow(page, 'wsl').getAttribute('style'))!, /translateY\(-?\d/)
        await page.mouse.up()
        await page.waitForFunction(() => !document.querySelector('.lifted'))
        assert.deepEqual([await barRows(page), ((await inBar(page)) as { id: string }[]).map(({ id }) => id)], [order, order])
      }
      await dragRow(page, barRow(page, 'local').locator('b'), 34)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      await page.mouse.up()
      assert.deepEqual([await barRows(page), await layers(page)], [['local', 'wsl'], ['section']], 'and the settings are still open')
      for (const what of ['.tick', '.pen', '.out']) {
        await dragRow(page, barRow(page, 'local').locator(what), 34)
        assert.equal(await page.locator('.lifted').count(), 0, what)
        await page.mouse.up()
      }
      await barRow(page, 'local').locator('.pen').click()
      await dragRow(page, barRow(page, 'local').locator('input'), 34)
      assert.equal(await page.locator('.lifted').count(), 0, 'nor writing its name')
      await page.mouse.up()
      assert.deepEqual(await barRows(page), ['local', 'wsl'])
      await page.keyboard.press('Escape')
      await barRow(page, 'wsl').locator('.out').click()
      assert.equal(await barCard(page).locator('button.grip').count(), 0, 'one alone has nowhere to go')
    }))

  test('a finger moves a row by its grip, and anywhere else it scrolls', () =>
    on(two({ height: 500 }), async (page) => {
      await pressSettings(page, 'Status bar')
      await barCard(page).scrollIntoViewIfNeeded()
      const touch = await page.context().newCDPSession(page)
      const swipe = async (what: Locator, by: number): Promise<void> => {
        const box = (await what.boundingBox())!
        const at = (y: number) => [{ x: box.x + box.width / 2, y: box.y + box.height / 2 + y }]
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
        for (let step = 1; step <= 8; step += 1) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at((by * step) / 8) })
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForFunction(() => !document.querySelector('.lifted'))
      }
      const scrolled = (): Promise<number> => page.locator('[data-layer="section"] .scroll').evaluate((one) => one.scrollTop)
      const before = await scrolled()
      await swipe(barRow(page, 'local').locator('button.grip'), 34)
      assert.deepEqual([await barRows(page), await scrolled()], [['wsl', 'local'], before])
      await swipe(barRow(page, 'wsl').locator('b'), 34)
      assert.deepEqual(await barRows(page), ['wsl', 'local'])
    }))

  test('Alt and the arrows move a row from any of its buttons, and so does pressing its grip; it is said where it is', () =>
    on(two({ calm: false }), async (page) => {
      await pressSettings(page, 'Status bar')
      const where = (host: string, position: number): Promise<void> => barCard(page).getByRole('status').getByText(`${host}, position ${position} of 2`, { exact: true }).waitFor({ state: 'attached' })
      const pen = barRow(page, 'local').locator('.pen')
      await pen.press('Alt+ArrowDown')
      await where('This computer', 2)
      assert.deepEqual([await barRows(page), await hasFocus(pen)], [['wsl', 'local'], true])
      await pen.press('Alt+ArrowDown')
      assert.deepEqual(await barRows(page), ['wsl', 'local'], 'the last one stays the last')
      const grip = barCard(page).getByRole('button', { name: 'Move desk-wsl' })
      assert.deepEqual([await grip.getAttribute('aria-keyshortcuts'), await grip.getAttribute('title')], ['Alt+ArrowUp Alt+ArrowDown', 'Alt and the up or down arrow move it'])
      await grip.press('Enter')
      await where('desk-wsl', 2)
      assert.deepEqual([await barRows(page), await hasFocus(grip), await sample(page)], [['local', 'wsl'], true, '34% · 61% | desk-wsl 64% · 48%'])
      await settled(page)
      await grip.click()
      assert.deepEqual(await barRows(page), ['local', 'wsl'], 'a mouse that only presses it moves nothing')
      // In the field of its name they are of who writes.
      await pen.click()
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await barRows(page), ['local', 'wsl'])
    }))

  test('what Orca does not keep is as it was, and that is said; what changes in Orca or in another panel is seen', () =>
    on(two({ refuses: true }), async (page) => {
      await pressSettings(page, 'Status bar')
      const before = [await barRows(page), await sample(page)]
      const refused = barCard(page).getByRole('status').getByText('Orca did not save it. Try again in a moment.')
      for (const act of [() => barRow(page, 'wsl').locator('.out').click(), () => barRow(page, 'local').locator('.tick').click(), () => barRow(page, 'wsl').locator('.pen').press('Alt+ArrowUp')]) {
        await act()
        await refused.waitFor()
        assert.deepEqual([await barRows(page), await sample(page)], before)
      }
      await barRow(page, 'wsl').locator('.pen').click()
      await page.keyboard.type('Pen')
      await page.keyboard.press('Enter')
      await barRow(page, 'wsl').getByText('Orca did not save it', { exact: true }).waitFor()
      assert.equal(await barCard(page).getByRole('textbox').inputValue(), 'Pen')
      await page.keyboard.press('Escape')
      await page.evaluate(() => void (window.fake.settings.refuses = false))
      await barRow(page, 'local').locator('.tick').click()
      await refused.waitFor({ state: 'detached' })
      await page.evaluate(() => window.fake.orca.settings.set('statusBarHosts', [{ id: 'linux-amd' }]))
      await barRow(page, 'linux-amd').waitFor()
      assert.deepEqual([await barRows(page), await sample(page)], [['linux-amd'], 'render-box 34% · 61%'])
    }))

  test('one that Orca does not have now keeps its row, which says so, and is as it was when it comes back', () =>
    on({ live: false, settings: { statusBarHosts: [{ id: 'local' }, { id: 'linux-amd', gpu: true, was: 'render-box' }] } }, async (page) => {
      await pressSettings(page, 'Status bar')
      const leave = (gone: boolean): Promise<void> => page.evaluate((gone) => {
        const all = (window as unknown as { all?: MachineView[] })
        window.fake.change((machines) => (gone ? (all.all = machines).filter(({ id }) => id !== 'linux-amd') : all.all!))
      }, gone)
      const row = async (): Promise<string> => seen(barRow(page, 'linux-amd'))
      assert.deepEqual([await row(), await sample(page)], ['Linux render-box GPU', '34% · 61% | render-box 64% · 48% · 97%'])
      await leave(true)
      await barRow(page, 'linux-amd').getByText('Not in Orca').waitFor()
      assert.deepEqual([await row(), await sample(page), await barRow(page, 'linux-amd').locator('.system-icon').count()], ['render-box Not in Orca', '34% · 61%', 0])
      await leave(false)
      await barRow(page, 'linux-amd').getByText('Not in Orca').waitFor({ state: 'detached' })
      assert.equal(await sample(page), '34% · 61% | render-box 64% · 48% · 97%')
    }))

  test('and nothing of it is cut or sticks out at any width, in either theme, with the longest names', async () => {
    const LONG = 'render-farm-second-floor-02'
    const states: [string, Shown, ((page: Page) => Promise<unknown>)?][] = [
      ['two with their GPU', { settings: { statusBarHosts: [{ id: 'local', gpu: true, name: LONG }, { id: 'linux-amd', gpu: true, name: LONG.replace('02', '03') }] } }],
      ['one that is missing', { settings: { statusBarHosts: [{ id: 'gone', gpu: true, was: LONG }, { id: 'wsl' }] } }],
      ['one with a name that is missing', { settings: { statusBarHosts: [{ id: 'gone', name: 'x'.repeat(22), was: LONG }, { id: 'busiest' }] } }],
      ['none', { settings: { statusBarHosts: [] } }],
      ['nothing', { settings: { statusBarHosts: [], statusBarOthers: false } }],
      ['all of them', { settings: { statusBar: 'all' } }],
      ['a name that is refused', two({ refuses: true }), async (page) => {
        await barRow(page, 'wsl').locator('.pen').click()
        await page.keyboard.type('x')
        await page.keyboard.press('Enter')
        await barRow(page, 'wsl').getByText('Orca did not save it').waitFor()
      }]
    ]
    for (const theme of ['dark', 'light'] as const) {
      for (const [what, shown, act] of states) {
        await on({ live: false, theme, ...shown }, async (page) => {
          await page.evaluate((name) => window.fake.change((all) => all.map((one) => (one.id === 'linux-amd' ? { ...one, name } : one))), LONG)
          await pressSettings(page, 'Status bar')
          await act?.(page)
          await fits(page, 'section', `${what}, ${theme}`)
          for (const width of [240, 264, 406]) {
            await resize(page, width)
            // Every button is as big as a finger or a tired hand needs, but for the GPU, which is wide.
            const sizes = await barCard(page).locator('.rows button').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ width, height }) => [width, height]))
            assert.ok(sizes.every(([w, h]) => w! >= 16 && h! >= 20), `${what} at ${width}: ${sizes.join(' / ')}`)
            const names = await barCard(page).locator('li b').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().width))
            assert.ok(names.every((w) => w >= 40), `${what} at ${width}: ${names.join(' ')}`)
          }
        })
      }
    }
  })

  test('the alert of a disk is on until it is turned off there, which Orca keeps and the panel does not', () =>
    on({ live: false }, async (page) => {
      const kept = (): Promise<unknown> => keptOf(page, 'diskAlerts')
      const alert = page.getByRole('switch', { name: 'Alert: disk nearly full', exact: true })
      const is = (on: boolean): Promise<void> => page.getByRole('switch', { name: 'Alert: disk nearly full', exact: true, checked: on }).waitFor()
      await pressSettings(page)
      await is(true)
      assert.equal(await kept() ?? null, null)
      await alert.click()
      await is(false)
      assert.deepEqual([await kept(), 'diskAlerts' in (await saved(page))], [false, false])
      await alert.click()
      await is(true)
      assert.equal(await kept(), true)
      await page.evaluate(() => void (window.fake.settings.refuses = true))
      await alert.click()
      const said = page.getByRole('status').getByText('Orca did not save it')
      await said.waitFor()
      assert.deepEqual([await kept(), await alert.getAttribute('aria-checked')], [true, 'true'], 'it is still on')
      assert.equal(await page.locator('.choice', { has: said }).locator('.what b').innerText(), 'Disk nearly full', 'and that is said under it')
      await page.evaluate(() => window.fake.orca.settings.set('diskAlerts', false).catch(() => {}))
      await page.evaluate(() => void (window.fake.settings.refuses = false))
      await alert.click()
      await is(false)
      assert.equal(await said.count(), 0)
    }))

  const alertRow = (page: Page): Locator => page.locator('[data-layer="settings"] .choice', { hasText: 'Disk nearly full' })

  test('a switch goes at once where it is pressed, so twice leaves it as it was however long Orca takes, and back if Orca does not keep it, which is said', async () => {
    for (const refuses of [false, true]) for (const presses of [1, 2]) {
      await on({ live: false, refuses }, async (page) => {
        await page.evaluate(() => {
          const { settings } = window.fake.orca
          const set = settings.set
          const wait = new Promise<void>((resolve) => (window.answer = resolve))
          settings.set = (key, value) => wait.then(() => set(key, value))
        })
        await pressSettings(page)
        const alert = alertRow(page).getByRole('switch')
        const seen: (string | null)[] = []
        for (let i = 0; i < presses; i += 1) {
          await alert.click()
          await drawn(page)
          seen.push(await alert.getAttribute('aria-checked'))
        }
        const what = `${presses}, ${refuses ? 'refused' : 'kept'}`
        assert.deepEqual([seen, await page.getByText('Orca did not save it').count()], [['false', 'true'].slice(0, presses), 0], `${what}: before Orca answers`)
        await page.evaluate(() => window.answer())
        const isBack = refuses || presses === 2
        await alertRow(page).locator(`[role="switch"][aria-checked="${isBack}"]`).waitFor()
        if (refuses && presses === 1) await alertRow(page).getByRole('status').getByText('Orca did not save it').waitFor()
        await isKept(page, 'diskAlerts', refuses ? undefined : isBack)
        await drawn(page)
        assert.deepEqual([await alert.getAttribute('aria-checked'), await alertRow(page).getByRole('status').innerText()], [String(isBack), refuses && presses === 1 ? 'Orca did not save it. Try again in a moment.' : ''], what)
      })
    }
  })

  test('while Orca does not say whether there is that alert neither is chosen, and any of them can be, with the focus where it was', async () => {
    for (const refuses of [false, true]) {
      await on({ live: false, refuses, silent: true }, async (page) => {
        await pressSettings(page)
        const row = alertRow(page)
        const both = row.getByRole('group', { name: 'Alert: disk nearly full' }).getByRole('button')
        await both.first().waitFor()
        const none = ['Off false', 'On false']
        assert.deepEqual([await choices(page, 'Alert: disk nearly full'), await row.getByRole('switch').count()], [none, 0])
        await fits(page, 'settings')
        await both.first().press('Enter')
        if (refuses) {
          await row.getByRole('status').getByText('Orca did not save it').waitFor()
          assert.deepEqual([await choices(page, 'Alert: disk nearly full'), await hasFocus(both.first())], [none, true])
          return
        }
        await row.locator('[role="switch"][aria-checked="false"]').waitFor()
        await isKept(page, 'diskAlerts', false)
        assert.equal(await hasFocus(row.getByRole('switch')), true)
        // And what Orca says as soon as it does.
        await page.evaluate(() => {
          window.fake.settings.silent = false
          return window.fake.orca.settings.set('diskAlerts', true)
        })
        await row.getByRole('switch', { checked: true }).waitFor()
      })
    }
  })

  test('choosing in the settings changes no button of width, and leaves room beside the longest', () =>
    on({ live: false }, async (page) => {
      for (const [setting, section] of [['Temperatures', null], ['Status bar', 'Status bar'], ['Show highest', 'Appearance']] as const) {
        await pressSettings(page, section ?? undefined)
        for (const width of [264, 240]) {
          await resize(page, width)
          const group = choice(page, setting)
          const seen: string[] = []
          for (const button of await group.getByRole('button').all()) {
            await button.click()
            await group.locator('[aria-pressed="true"]', { hasText: (await button.textContent())! }).waitFor()
            const all = await group.getByRole('button').evaluateAll((buttons) =>
              buttons.map((button) => {
                const text = document.createRange()
                text.selectNodeContents(button)
                const [box, words] = [button.getBoundingClientRect(), text.getBoundingClientRect()]
                return { width: box.width, room: (box.width - words.width) / 2 }
              })
            )
            assert.ok(all.every(({ room }) => room > 5), `${setting} at ${width}: ${all.map(({ room }) => room).join(' ')}`)
            seen.push(all.map((one) => one.width.toFixed(2)).join(' '))
          }
          assert.equal(new Set(seen).size, 1, `${setting} at ${width}: ${seen.join(' / ')}`)
        }
        for (let i = section ? 2 : 1; i; i -= 1) await page.keyboard.press('Escape')
      }
    }))

  /** The button of a row that has a menu, and what there is to choose from in it, with a tick in the one that is. */
  const picker = (page: Page, title: string): Locator => page.locator('[data-layer]:not([inert])').getByRole('button', { name: new RegExp(`^${title}: `) })
  const pick = async (page: Page, title: string, name: string): Promise<void> => {
    await picker(page, title).click()
    await page.getByRole('menuitemcheckbox', { name, exact: true }).click()
  }
  const offered = async (page: Page, title: string): Promise<string[]> => {
    await picker(page, title).click()
    const all = await page.getByRole('menuitemcheckbox').evaluateAll((all) => all.map((one) => `${(one as HTMLElement).innerText.trim()}${one.getAttribute('aria-checked') === 'true' ? ', chosen' : ''}`))
    await page.keyboard.press('Escape')
    return all.map(plain)
  }

  test('a menu in a row says what is chosen, is as wide whatever that is, and nothing moves with another', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page)
      for (const width of [420, 240]) {
        await resize(page, width)
        // Where there is little room, what is said of the rate goes under its name, which moves up in its row.
        const all = (): Promise<number[][]> => placesOf(page, `[data-layer="settings"] :is(.card, .row, .pick, .switch, .segments${width === 420 ? ', .row b' : ''})`)
        const before = await all()
        assert.ok(before.length > 15)
        // Each ends as it was: with energy always saved there would be no rate to choose.
        for (const [title, options, last] of [['Refresh every', ['0.1 s', '0.2 s', '0.5 s', '1 s', '2 s', '5 s', '10 s'], 4], ['CPU of each process', ['% of the whole CPU', '% of one core'], 0], ['Save energy', ['Never', 'On battery', 'Always'], 0]] as const) {
          for (const i of [...options.keys(), last]) {
            await picker(page, title).click()
            await page.getByRole('menuitemcheckbox').nth(i).click()
            const [name, text] = [await picker(page, title).getAttribute('aria-label'), await picker(page, title).innerText()].map((said) => plain(said!))
            assert.deepEqual([name, text], [`${title}: ${options[i]}`, options[i]])
            assert.deepEqual(await all(), before, `${title}: ${options[i]} at ${width}`)
          }
        }
      }
    }))

  const rateRow = (page: Page): Locator => page.locator('[data-layer="settings"] .choice', { has: page.getByRole('button', { name: /^Refresh every: / }) })
  /** What the row of the rate says under its name. */
  const ofRate = (page: Page): Promise<string> => seen(rateRow(page).locator('.what'))

  test('each rate has its unit, and one under a second a mark that it uses more CPU, which moves nothing', () =>
    on({ live: false, width: 264 }, async (page) => {
      await pressSettings(page)
      assert.deepEqual(await offered(page, 'Refresh every'), ['0.1 s', '0.2 s', '0.5 s', '1 s', '2 s, chosen', '5 s', '10 s'])
      assert.deepEqual([await ofRate(page), await picker(page, 'Refresh every').getAttribute('title')], ['Refresh every', null])
      const why = 'Under a second it uses more CPU, here and on the hosts over SSH. A paired host with FleetStats has something new every 5 s, whatever you choose.'
      const before = await placesOf(page, '[data-layer="settings"] .card')
      for (const [rate, mark] of [['0.5 s', 'Refresh every More CPU'], ['0.1 s', 'Refresh every More CPU'], ['1 s', 'Refresh every']] as const) {
        const isFast = mark !== 'Refresh every'
        await picker(page, 'Refresh every').click()
        const item = page.getByRole('menuitemcheckbox', { name: `Every ${rate}`, exact: true })
        assert.equal(await item.getAttribute('title'), isFast ? why : null, 'what it means is there to be pointed at before it is chosen')
        await item.click()
        assert.equal(await ofRate(page), mark)
        assert.deepEqual([await picker(page, 'Refresh every').getAttribute('title'), await rateRow(page).locator('.what').getByTitle(why).count()], [isFast ? why : null, isFast ? 1 : 0], 'and after')
        assert.deepEqual(await placesOf(page, '[data-layer="settings"] .card'), before, rate)
      }
    }))

  /** This computer is unplugged or plugged in, with time for what should not happen. */
  const power = async (page: Page, by: Power): Promise<void> => {
    await page.evaluate((by) => window.fake.power(by), by)
    await later(page)
  }
  /** One that saves energy on its battery, and is on it. */
  const onBattery = (shown: Shown = {}): Shown => having({ live: false, clock: true, power: 'battery', ...shown }, { saving: 'battery' })
  const pace = async (page: Page): Promise<number> => ((await watched(page)) as { intervalMs: number }).intervalMs
  const SAVES = 'Saving energy: every 10\u00a0s'

  test('on its battery all goes every 10 s, with a leaf beside the time of the graphs, and plugged in again as was chosen', () =>
    on(having(onBattery(), { rate: 500 }), async (page) => {
      for (let i = 0; i < 2; i += 1) {
        assert.equal(await pace(page), 10_000)
        assert.equal(await periods(page).locator('.icon.leaf').count(), 1)
        assert.deepEqual([await periods(page).getAttribute('aria-label'), await periods(page).getAttribute('title')], [`${FIRST}. ${SAVES}`, SAVES], 'to who cannot see it, and on pointing')
        assert.equal(await covered(page), '30m')
        await power(page, 'ac')
        assert.equal(await pace(page), 500)
        assert.equal(await page.locator('.icon.leaf').count(), 0)
        assert.deepEqual([await periods(page).getAttribute('aria-label'), await periods(page).getAttribute('title')], [FIRST, null])
        await power(page, 'battery')
      }
      assert.equal((await saved(page)).rate, 500)
      // Another host on its battery is not this one.
      await power(page, 'ac')
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine, i) => (i === 2 ? { ...machine, system: { ...machine.system!, battery: { present: true, percent: 40, state: 'discharging', source: 'battery', minutesRemaining: null } } } : machine))))
      await later(page)
      assert.equal(await pace(page), 500)
    }))

  test('a page and a panel go as slowly, with no leaf of their own, and ask for the processes as seldom', async () => {
    await on(onBattery({ clock: 'stopped' }), async (page) => {
      await page.locator('.host[data-id="local"] .who').click()
      await page.locator('[data-layer="page"]').waitFor()
      assert.deepEqual(await watched(page), { id: 'local', intervalMs: 10_000, power: true })
      assert.equal(await page.locator('[data-layer="page"] .icon.leaf').count(), 0)
      const before = await asked(page)
      await page.clock.runFor(30_000)
      assert.equal((await asked(page)) - before, 3)
      await card(page, 'cpu').first().click()
      await sheet(page).waitFor()
      assert.equal(await sheet(page).locator('.icon.leaf').count(), 0)
      // What the cores did between two readings is not in them.
      await later(page)
      const cores = (await askedCores(page)).length
      await read(page)
      await read(page)
      assert.equal((await askedCores(page)).length - cores, 2)
    })
    await on(having(onBattery({ power: 'ac', clock: 'stopped' }), { page: 'local', panel: { host: 'local', part: 'cpu' } }), async (page) => {
      await later(page)
      const before = (await askedCores(page)).length
      await read(page)
      await read(page)
      assert.equal((await askedCores(page)).length, before, 'once, at a rate at which each reading has them')
    })
  })

  test('the rate is off while it saves energy, as it was left, and says the one there is; nothing moves as that begins or ends', () =>
    on(onBattery({ width: 264 }), async (page) => {
      await pressSettings(page)
      const cards = (): Promise<number[][]> => placesOf(page, '[data-layer="settings"] :is(.card, .row, .pick)')
      const before = await cards()
      const rate = picker(page, 'Refresh every')
      const why = 'It is slower to save energy. The averages in the graphs do not change.'
      for (let i = 0; i < 2; i += 1) {
        assert.equal(await ofRate(page), 'Refresh every Now every 10 s')
        assert.equal(await rateRow(page).locator('.what .icon.leaf').count(), 1)
        // To who points at any of the two, and to a screen reader with each.
        assert.deepEqual([await rate.getAttribute('title'), await rateRow(page).locator('.what').getByTitle(why).locator('.spoken').innerText()], [why, `. ${why}`])
        assert.deepEqual([plain((await rate.getAttribute('aria-label'))!), await rate.getAttribute('aria-disabled'), Number(await rate.evaluate((button) => getComputedStyle(button).opacity)) < 0.7], ['Refresh every: 2 s', 'true', true])
        // After each: the second one would close what the first had opened.
        for (const pressed of [() => rate.click({ force: true }), () => rate.press('Enter')]) {
          await pressed()
          await drawn(page)
          assert.deepEqual([await page.getByRole('menu').count(), await rate.getAttribute('aria-expanded')], [0, 'false'], 'there is nothing to choose')
        }
        assert.deepEqual(await offered(page, 'Save energy'), ['Never', 'On battery, chosen', 'Always'])
        await power(page, 'ac')
        assert.deepEqual([await ofRate(page), await rate.getAttribute('aria-disabled')], ['Refresh every', null])
        assert.deepEqual(await cards(), before)
        await power(page, 'battery')
        assert.deepEqual(await cards(), before)
      }
      assert.deepEqual(await spilt(page, 'settings'), [])
    }))

  test('when to save energy is chosen with the keyboard too, at once, and is kept', () =>
    on(onBattery({ power: 'ac' }), async (page) => {
      await pressSettings(page)
      for (const [name, value, ms] of [['Always', 'always', 10_000], ['Never', 'never', 2_000], ['On battery', 'battery', 2_000]] as const) {
        await picker(page, 'Save energy').press('Space')
        await page.getByRole('menuitemcheckbox', { name, exact: true }).focus()
        await page.keyboard.press('Space')
        assert.deepEqual([await picker(page, 'Save energy').getAttribute('aria-label'), await hasFocus(picker(page, 'Save energy'))], [`Save energy: ${name}`, true])
        assert.deepEqual([await watched(page), (await saved(page)).saving], [{ id: null, intervalMs: ms, ...(value === 'battery' && { power: true }) }, value])
      }
      assert.equal(plain((await picker(page, 'Save energy').getAttribute('title'))!), 'Every 10 s while this computer is not plugged in')
      await picker(page, 'Save energy').click()
      assert.deepEqual(await page.getByRole('menuitemcheckbox').evaluateAll((all) => all.map((one) => one.getAttribute('title')?.replaceAll('\u00a0', ' ') ?? null)), [null, 'Every 10 s while this computer is not plugged in', 'Every 10 s'])
      await page.keyboard.press('Escape')
      // Whoever was choosing the rate as it goes off goes on from there.
      const rate = picker(page, 'Refresh every')
      await rate.press('Enter')
      await power(page, 'battery')
      assert.deepEqual([await page.getByRole('menu').count(), await hasFocus(rate)], [0, true])
      await page.keyboard.press('Tab')
      assert.equal(await hasFocus(picker(page, 'With the panel closed, read every')), true)
      await pick(page, 'Save energy', 'Always')
      await page.keyboard.press('Escape')
      await page.reload()
      await power(page, 'ac')
      await page.locator('.icon.leaf').waitFor()
      assert.equal(await pace(page), 10_000)
    }))

  test('the leaf takes no room from the time, from the title or from what is said beside it, at any width', () =>
    on(onBattery(), async (page) => {
      await pause(page)
      await page.getByText('Paused', { exact: true }).waitFor()
      const head = '[data-layer="overview"] .head'
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.deepEqual(await spilt(page, 'overview'), [], `${width}`)
        assert.deepEqual(await cut(page, `${head} :is(h1, .muted, button)`), [], `${width}`)
        const row = await placesOf(page, `${head} > :is(h1, .muted, .periods, .pop)`)
        for (const [i, [x]] of row.entries()) if (i) assert.ok(x! >= row[i - 1]![0]! + row[i - 1]![2]!, `${width}`)
        const [[, top, , tall], [, leafTop, leafWide, leafTall]] = (await placesOf(page, `${head} .periods button, ${head} .leaf`)) as [number[], number[]]
        assert.deepEqual([leafWide, leafTall, Math.abs(top! + tall! / 2 - leafTop! - leafTall! / 2) < 1], [13, 13, true], 'whole, and in the middle')
      }
    }))

  test('the leaf is as the text beside it in every palette and theme', async () => {
    for (const theme of ['dark', 'light'] as const) for (const colors of COLORS) {
      await on(having(onBattery({ theme }), { colors }), async (page) => {
        await pressSettings(page)
        for (const where of ['.periods', '[data-layer="settings"] .what']) {
          const leaf = page.locator(`${where} .icon.leaf`)
          assert.equal(await ink(leaf), await ink(leaf.locator('..')), `${where}, ${colors}, ${theme}`)
        }
      })
    }
  })

  test('the settings have a sample of what the status bar says, in a label of its size, and nothing before it moves with another or with none', () =>
    on({ scene: 'three', live: false, width: 264 }, async (page) => {
      await pressSettings(page, 'Status bar')
      const card = '[data-layer="section"] .card:has([aria-label="Status bar"])'
      const sample = page.locator(`${card} .sample`)
      const above = (): Promise<number[][]> => placesOf(page, '[data-layer="section"] :is(.head, h1, h2, [role="group"] button)')
      const before = await above()
      assert.equal(before.length, 5)
      for (const [shows, text] of [['local', '34% · 61%'], ['all', 'desk-wsl 34% · 61%']] as const) {
        await page.evaluate((shows) => window.fake.orca.settings.set('statusBar', shows), shows)
        await sample.getByText(text, { exact: true }).waitFor()
        assert.deepEqual(await above(), before, `${text}: nothing moves`)
        // The figures are of nobody: it says so to whoever points at it, and to a screen reader.
        assert.equal(await page.locator(card).getByTitle(/^A sample: how busy/).locator('.spoken', { hasText: 'A sample: how busy' }).count(), 1, text)
        const [buttons, label] = (await placesOf(page, `${card} :is(.segments, .sample)`)) as [number[], number[]]
        assert.deepEqual([label[0], label[1]! > buttons[1]! + buttons[3]!, label[2]! < buttons[2]! * 0.8], [buttons[0], true, true], `${text}: at the left, under the buttons`)
        // It is no field to write in: no edge, and the ground of the page behind.
        const [ground, page_, edge] = await sample.evaluate((one) => [getComputedStyle(one).backgroundColor, getComputedStyle(one.closest('[data-layer]')!).backgroundColor, getComputedStyle(one).borderTopWidth])
        assert.deepEqual([ground, edge], [page_, '0px'])
      }
      await turnBar(page, 'Off')
      await barIs(page, 'Off')
      assert.deepEqual([await sample.count(), await above()], [0, before], 'nor with none')
    }))

  /** Every temperature in what is open, but for the settings, which leave it as it was while they cover it: each figure with
   *  its unit, if it has one. */
  const temperatures = (page: Page): Promise<string[]> =>
    page.locator('[data-layer]:not([data-layer="settings"])').evaluateAll((layers) => layers.flatMap((layer) => (layer as HTMLElement).textContent!.match(/\d+\s*°[CF]?/g) ?? []).map((text) => text.replace(/\s/g, '')))
  const chooseUnit = (page: Page, name: string): Promise<void> => page.locator('[data-layer="settings"]').getByRole('button', { name }).click()
  const units = (page: Page): Promise<string[]> => choices(page, 'Temperatures')
  const inFahrenheit = (all: string[]): string[] => all.map((text) => text.replace(/\d+/, (value) => String(Math.round((Number(value) * 9) / 5 + 32))).replace('C', 'F'))
  /** The unit as somebody else changes it: as another panel. */
  const changeInOrca = (page: Page, fahrenheit: boolean): Promise<void> => page.evaluate((fahrenheit) => window.fake.orca.settings.set('fahrenheit', fahrenheit), fahrenheit)

  test('every temperature on screen changes with its unit at once, and no reading that comes late brings the other back', async () => {
    for (const [shown, paused] of [[at(null), false], [at('linux-amd'), true]] as const) {
      await on({ ...shown, clock: true, behind: true }, async (page) => {
        if (paused) {
          await pause(page)
        }
        const before = await temperatures(page)
        assert.ok(before.length > 1 && before.some((text) => text.endsWith('C')), String(before))
        await pressSettings(page)
        assert.deepEqual(await units(page), ['°C true', '°F false'])
        await chooseUnit(page, 'Fahrenheit')
        await page.locator('[aria-pressed="true"]', { hasText: '°F' }).waitFor()
        assert.deepEqual(await units(page), ['°C false', '°F true'])
        await page.keyboard.press('Escape')
        await drawn(page)
        assert.deepEqual(await temperatures(page), inFahrenheit(before))
        assert.equal(await keptOf(page, 'fahrenheit'), true, 'it is Orca who keeps it')
        assert.equal('fahrenheit' in (await saved(page)), false, 'and the panel keeps none')
        await read(page, 2)
        assert.ok((await temperatures(page)).every((text) => !text.endsWith('C')))
      })
    }
  })

  test('the unit is the one that there was in Orca, and follows it when it is changed there, under a panel too', () =>
    on({ ...at('linux-amd', 'temperature'), clock: true, fahrenheit: true }, async (page) => {
      const all = async (unit: string): Promise<boolean> => {
        const found = (await temperatures(page)).filter((text) => /[CF]$/.test(text))
        return found.length > 0 && found.every((text) => text.endsWith(unit))
      }
      await drawn(page)
      assert.ok(await all('F'))
      await changeInOrca(page, false)
      await drawn(page)
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
      assert.ok(await all('C'))
      await pressSettings(page)
      assert.deepEqual(await units(page), ['°C true', '°F false'])
      await changeInOrca(page, true)
      await drawn(page)
      assert.deepEqual(await units(page), ['°C false', '°F true'])
      await page.keyboard.press('Escape')
      await drawn(page)
      assert.ok(await all('F'))
    }))

  test('a unit that Orca does not keep is not chosen, and that is said until it is', () =>
    on({ live: false, refuses: true }, async (page) => {
      const before = await temperatures(page)
      const said = page.locator('[data-layer="settings"]').getByRole('status').getByText('Orca did not save it')
      await pressSettings(page)
      await chooseUnit(page, 'Fahrenheit')
      await said.waitFor()
      assert.deepEqual([await units(page), await temperatures(page)], [['°C true', '°F false'], before])
      await page.keyboard.press('Escape')
      await pressSettings(page)
      assert.equal(await said.count(), 0, 'nor is it said again another time')
      await chooseUnit(page, 'Fahrenheit')
      await said.waitFor()
      await page.evaluate(() => void (window.fake.settings.refuses = false))
      await chooseUnit(page, 'Fahrenheit')
      await said.waitFor({ state: 'detached' })
      assert.deepEqual(await units(page), ['°C false', '°F true'])
      await page.keyboard.press('Escape')
      await drawn(page)
      assert.deepEqual(await temperatures(page), inFahrenheit(before))
    }))

  test('a unit that was kept although its answer was lost is not said to have been refused', () =>
    on({ live: false, clock: true }, async (page) => {
      await page.evaluate(() => {
        const { settings } = window.fake
        const set = settings.set
        settings.set = async (key, value) => {
          await set(key, value)
          throw Object.assign(new Error('host did not answer'), { code: 'timeout' })
        }
      })
      await pressSettings(page)
      await chooseUnit(page, 'Fahrenheit')
      await page.locator('[aria-pressed="true"]', { hasText: '°F' }).waitFor()
      await later(page)
      assert.equal(await page.getByText('Orca did not save it').count(), 0)
    }))

  test('that a unit was refused is not said again when it comes and goes from somewhere else', () =>
    on({ live: false, clock: true, refuses: true }, async (page) => {
      const said = page.getByText('Orca did not save it')
      await pressSettings(page)
      await chooseUnit(page, 'Fahrenheit')
      await said.waitFor()
      await page.evaluate(() => void (window.fake.settings.refuses = false))
      await changeInOrca(page, true)
      await said.waitFor({ state: 'detached' })
      await changeInOrca(page, false)
      await page.locator('[aria-pressed="true"]', { hasText: '°C' }).waitFor()
      await later(page)
      assert.equal(await said.count(), 0)
    }))

  test('a unit that is changed in Orca comes with the readings too, if Orca does not tell the panel', () =>
    on({ live: false, clock: true }, async (page) => {
      await pressSettings(page)
      assert.deepEqual(await units(page), ['°C true', '°F false'])
      // Written where Orca keeps it, with nobody told.
      await page.evaluate(() => void (window.fake.settings.values.fahrenheit = true))
      await read(page)
      assert.deepEqual(await units(page), ['°C false', '°F true'])
      await page.keyboard.press('Escape')
      await drawn(page)
      assert.ok((await temperatures(page)).every((text) => !text.endsWith('C')))
    }))

  /** Opens the settings, and gives what is at the end of them. */
  const openAbout = async (page: Page): Promise<Locator> => {
    await pressSettings(page)
    return page.locator('[data-layer="settings"] .card').last()
  }
  const openedPages = (page: Page): Promise<string[]> => page.evaluate(() => window.fake.opened)
  const { version, repository: REPOSITORY } = JSON.parse(readFileSync(new URL('../../orca-plugin.json', import.meta.url), 'utf8')) as { version: string; repository: string }

  test('the version is that of the manifest, and only what is pressed opens a page, with nothing of any host in it', async () => {
    for (const [scene, system] of [['full', 'Windows, x64'], ['ssh', 'Windows, x64'], ['one', 'macOS, arm64'], ['sparse', 'Linux, x64']] as const) {
      await on({ scene, live: false, clock: true }, async (page) => {
        const outside: string[] = []
        page.on('request', (request) => outside.push(request.url()))
        const about = await openAbout(page)
        assert.equal(await seen(about), `Report a problem Star on GitHub Version ${version}`)
        await later(page)
        assert.deepEqual(await openedPages(page), [], 'nothing until it is pressed')
        await about.getByRole('button', { name: 'Report a problem' }).click()
        await about.getByRole('button', { name: 'Star on GitHub' }).click()
        const [report, star, ...more] = await openedPages(page)
        assert.deepEqual([star, more], [REPOSITORY, []])
        const { origin, pathname, searchParams } = new URL(report!)
        assert.equal(origin + pathname, `${REPOSITORY}/issues/new`)
        assert.deepEqual(Object.fromEntries(searchParams), { template: 'problem.yml', version: `FleetStats ${version}, Orca 1.4.321`, system })
        assert.deepEqual([outside, await about.getByRole('status').innerText()], [[], ''], 'and the panel asks the network for nothing')
      })
    }
  })

  test('a report has what is known: not the version of Orca with an earlier worker, nor the system before any reading', async () => {
    const reported = async (page: Page): Promise<Record<string, string>> => {
      await (await openAbout(page)).getByRole('button', { name: 'Report a problem' }).click()
      return Object.fromEntries(new URL((await openedPages(page))[0]!).searchParams)
    }
    await on({ old: true, live: false }, async (page) => assert.deepEqual(await reported(page), { template: 'problem.yml', version: `FleetStats ${version}`, system: 'Windows, x64' }))
    await on({ broken: 'error' }, async (page) => {
      await page.getByText('Orca is not answering').first().waitFor()
      assert.deepEqual(await reported(page), { template: 'problem.yml', version: `FleetStats ${version}` })
    })
  })

  test('saying no to Orca is no error, and a page that cannot be opened leaves its address to be copied', async () => {
    await on({ live: false, clock: true, opens: 'cancelled' }, async (page) => {
      const about = await openAbout(page)
      const before = await about.innerText()
      await about.getByRole('button', { name: 'Star on GitHub' }).click()
      await later(page)
      assert.deepEqual([await openedPages(page), await about.innerText()], [[REPOSITORY], before])
    })
    for (const opens of ['consent-unavailable', 'rate_limited', 'nowhere'] as const) {
      await on({ live: false, opens }, async (page) => {
        const about = await openAbout(page)
        const address = about.locator('code')
        await about.getByRole('button', { name: 'Star on GitHub' }).click()
        await address.getByText(REPOSITORY, { exact: true }).waitFor()
        await about.getByRole('button', { name: 'Report a problem' }).click()
        await address.getByText('template=problem.yml').waitFor()
        assert.match(await about.getByRole('status').first().innerText(), /^Orca could not open it/)
        await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void Object.assign(window, { copied: text }) } }))
        await about.getByRole('button', { name: 'Copy' }).click()
        assert.equal(await page.evaluate(() => (window as { copied?: string }).copied), await address.textContent())
      })
    }
  })

  test('one button says how much time the graphs cover and changes it, in the overview, on a page and in a panel', () =>
    on(at('linux-amd', 'gpu'), async (page) => {
      const bars = (): Promise<string | null> => page.locator('[data-layer]:not([inert]) .plot').first().getAttribute('aria-label')
      const choose = async (time: string, keys: string[]): Promise<void> => {
        await periods(page).focus()
        for (const key of keys) await page.keyboard.press(key)
        assert.deepEqual([plain(await focused(page)), await covered(page), await page.getByRole('menu').count()], [`Period of every graph: ${time}`, time.replace(/ (min|hour)s?$/, (unit) => unit[1]!), 0])
      }
      assert.match((await bars())!, /last 30 minutes$/)
      // The five there are, with the one in use ticked.
      await periods(page).click()
      assert.deepEqual(await page.getByRole('menuitemcheckbox').evaluateAll((all) => all.map((item) => `${item.textContent!.trim()} ${item.getAttribute('aria-checked')}`)).then((all) => all.map(plain)), ['5 min false', '15 min false', '30 min true', '1 hour false', '6 hours false'])
      await page.keyboard.press('Escape')
      await choose('6 hours', ['Enter', 'ArrowUp', 'Enter'])
      assert.match((await bars())!, /last 6 hours$/)
      await choose('1 hour', ['Enter', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter'])
      assert.match((await bars())!, /last hour$/)
      await choose('5 min', ['Enter', 'Enter'])
      assert.match((await bars())!, /last 5 minutes$/)
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="part"]').waitFor({ state: 'detached' })
      assert.equal(await covered(page), '5m')
      await choose('15 min', ['Enter', 'ArrowDown', 'Enter'])
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.equal(await covered(page), '15m')
      assert.equal((await saved(page)).minutes, 15)
    }))

  test('a host is chosen, tried and kept over SSH, and nothing is connected to before the button for it', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await connect(page)
      const names = await setup(page).getByRole('radio').evaluateAll((all) => all.map((one) => (one as HTMLInputElement).value))
      assert.equal(names[0], 'render', 'the one like render-box is the first')
      assert.equal(await setup(page).getByText('Similar name').count(), 1)
      assert.equal(await setup(page).getByRole('radio', { checked: true }).count(), 0, 'and is not chosen for the person')
      await setup(page).getByRole('button', { name: 'Test the connection' }).press('Enter')
      await setup(page).getByRole('radio', { name: 'render' }).click()
      assert.equal(await setup(page).getByRole('textbox').inputValue(), 'render')
      await later(page)
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'], 'looking and choosing only ask for the names')
      await pressSetup(page, 'Test the connection')
      await setup(page).getByRole('heading', { name: 'It works: linux-amd' }).waitFor()
      assert.equal(await setup(page).getByRole('radio').count(), 0, 'the names make room for it')
      assert.deepEqual((await sshAsked(page)).slice(1), [{ name: 'fleet.testSsh', input: { id: 'linux-amd', alias: 'render' } }])
      // Pressed twice, as a double click does.
      await setup(page).getByRole('button', { name: 'Save' }).evaluate((button: HTMLElement) => [1, 2].forEach(() => button.click()))
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).slice(2), [{ name: 'fleet.saveSsh', input: { id: 'linux-amd', alias: 'render', anyway: false } }])
      assert.deepEqual(await layers(page), ['page'], 'and only that closes')
      // Open again, it says how it is read now, and can be undone.
      await openSetup(page)
      await setup(page).getByRole('heading', { name: 'Connected over SSH' }).waitFor()
      await pressSetup(page, 'Stop reading it over SSH')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.removeSsh', input: { id: 'linux-amd' } })
    }))

  test('a host that is read well says so, and asks for a name only to change the one it has', () =>
    on({ ...at('linux-amd'), scene: 'ssh', clock: true }, async (page) => {
      await openSetup(page)
      await setup(page).getByRole('heading', { name: 'Connected over SSH' }).waitFor()
      await setup(page).getByText('Over SSH: render').waitFor()
      await later(page)
      assert.equal(await ink(setup(page).locator('.lead .icon')), await ink(setup(page).locator('.lead b')), 'its icon is no greener than its title: that is only of a test')
      assert.deepEqual([await asksName(page), await setup(page).getByRole('button', { name: /^Test/ }).count()], [0, 0])
      await pressSetup(page, 'Change how it connects')
      assert.deepEqual(await nameField(page), [true, 'render'], 'it begins from the one there is')
      await setup(page).getByRole('textbox').fill('gitea')
      await pressSetup(page, 'Cancel')
      assert.deepEqual([await asksName(page), await setup(page).getByRole('button', { name: 'Change how it connects' }).evaluate((button) => button === document.activeElement)], [0, true])
      await setup(page).getByText('Over SSH: render').waitFor()
      await pressSetup(page, 'Change how it connects')
      assert.deepEqual(await nameField(page), [true, 'render'], 'and forgets what was not tested')
      assert.equal(await setup(page).getByText('Similar name').count(), 0, 'nor is the one it has suggested')
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'])
      await tryName(page, 'gitea')
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).slice(1).map(({ input }) => input), [{ id: 'linux-amd', alias: 'gitea' }, { id: 'linux-amd', alias: 'gitea', anyway: false }])
    }))

  test('what goes first is a name when there is one for that host, and else a new one', async () => {
    const cases: [Shown, string, string[]][] = [
      // One that is paired, with a name like its own; and one that is read with a name.
      [{ ...at('linux-amd'), scene: 'three' }, 'From SSH config', ['', '', '', '']],
      [{ ...at('linux-amd'), scene: 'ssh' }, 'From SSH config', ['render', '', '', '']],
      // One like none of them, and one with nothing to choose from.
      [{ ...at('linux-amd'), scene: 'three', aliases: ['bastion', 'nas'] }, 'New host', ['', '', '', '']],
      [{ ...at('linux-amd'), scene: 'three', aliases: [] }, 'New host', ['', '', '', '']],
      // Two that are read by something that was written: one that is paired, and one that Orca does not have.
      [{ ...at('laptop'), scene: 'ssh' }, 'New host', ['web', '', '', '']],
      [{ ...at('ssh-1'), scene: 'ssh' }, 'New host', ['192.0.2.30', 'git', '2222', '~/.ssh/deploy key']]
    ]
    for (const [shown, first, fields] of cases) {
      await on(shown, async (page) => {
        await openSetup(page)
        const change = setup(page).getByRole('button', { name: 'Change how it connects' })
        await setup(page).locator('.segments').or(change).waitFor()
        if (await change.count()) await change.click()
        assert.equal(await tab(page), first, JSON.stringify(shown))
        await showTab(page, 'New host')
        assert.deepEqual(await written(page), fields, 'what it has is there already')
        await showTab(page, 'From SSH config')
        if (shown.aliases?.length === 0) await setup(page).getByText('Your SSH config has no names. Use New host.').waitFor()
        else assert.equal(await setup(page).getByRole('radio').count(), (shown.aliases ?? ALIASES).length, 'and every name is there')
      })
    }
    // To add one it is always a new one.
    await on({ live: false }, async (page) => {
      await add(page)
      assert.deepEqual([await tab(page), await written(page)], ['New host', ['', '', '', '', '']])
    })
  })

  test('a new host is written, tried and kept with its port, its key and its name', () =>
    on({ scene: 'three', clock: true }, async (page) => {
      await add(page)
      await fieldOf(page, 'Address').fill('server.example.com')
      assert.equal(await fieldOf(page, 'Name').getAttribute('placeholder'), 'server.example.com', 'what it is called with none')
      await fieldOf(page, 'Username').fill('deploy')
      await fieldOf(page, 'Port').fill('2222')
      await fieldOf(page, 'Key file').fill('~/.ssh/deploy key')
      await fieldOf(page, 'Name').fill('render-box')
      await later(page)
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'], 'writing connects to nothing')
      await pressSetup(page, 'Test the connection')
      await setup(page).getByRole('heading', { name: 'It works: box' }).waitFor()
      await setup(page).getByText('Over SSH: deploy@server.example.com:2222').waitFor()
      const to = { alias: 'deploy@server.example.com', port: 2222, key: '~/.ssh/deploy key' }
      assert.deepEqual((await sshAsked(page)).slice(1), [{ name: 'fleet.testSsh', input: { id: null, ...to } }])
      await pressSetup(page, 'Add this host')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.saveSsh', input: { id: null, ...to, anyway: false, called: 'render-box' } })
      // There is one that is called so already, and it is no problem.
      await page.getByRole('button', { name: 'Open render-box', exact: true }).nth(1).waitFor()
    }))

  test('what is empty is left for ssh to know, and nothing is said of the name of one that is there', () =>
    on({ ...at('ssh-1'), scene: 'ssh', clock: true }, async (page) => {
      await openSetup(page)
      await setup(page).getByText('Over SSH: git@192.0.2.30:2222').waitFor()
      await pressSetup(page, 'Change how it connects')
      for (const name of ['Username', 'Port', 'Key file']) await fieldOf(page, name).fill('')
      await fieldOf(page, 'Key file').press('Enter')
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).slice(1).map(({ input }) => input), [{ id: 'ssh-1', alias: '192.0.2.30' }, { id: 'ssh-1', alias: '192.0.2.30', anyway: false }])
      assert.equal(await page.locator('[data-layer="page"] h1').innerText(), 'gitea')
    }))

  test('the name is asked only of a host that is new: that of one there is already is changed where it is', () =>
    on({ ...at('linux-amd'), scene: 'three', aliases: [] }, async (page) => {
      await openSetup(page)
      await paste(fieldOf(page, 'Address'), 'me@server')
      assert.equal(await fieldOf(page, 'Name').count(), 0)
      await pressSetup(page, 'Test the connection')
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).at(-1)!.input, { id: 'linux-amd', alias: 'me@server', anyway: false })
    }))

  test('what is pasted in the address goes where it goes, and what is written there does once the person leaves it', () =>
    on({ scene: 'three', clock: true }, async (page) => {
      await add(page)
      const address = fieldOf(page, 'Address')
      await paste(address, 'ssh -p 2222 -i "~/.ssh/my key" deploy@server')
      assert.deepEqual(await written(page), ['server', 'deploy', '2222', '~/.ssh/my key', ''])
      // What it does not say stays, and it is the last word on the rest.
      await paste(address, 'root@[2001:db8::5]')
      assert.deepEqual(await written(page), ['2001:db8::5', 'root', '2222', '~/.ssh/my key', ''])
      await address.fill('')
      await address.pressSequentially('me@nas:22')
      assert.deepEqual(await written(page), ['me@nas:22', 'root', '2222', '~/.ssh/my key', ''], 'nothing moves as it is written')
      assert.equal(await setup(page).getByRole('button', { name: 'Test the connection' }).getAttribute('aria-disabled'), 'false')
      await page.keyboard.press('Tab')
      assert.deepEqual(await written(page), ['nas', 'me', '22', '~/.ssh/my key', ''])
      // What is not understood stays as it was, and that is said there: no option is left out in silence.
      await paste(address, 'ssh -J bastion me@server')
      assert.deepEqual(await written(page), ['ssh -J bastion me@server', 'me', '22', '~/.ssh/my key', ''])
      await setup(page).getByText('Only -p, -l and -i are understood here.').waitFor()
      await address.press('Enter')
      await later(page)
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'])
      // Written and sent with Enter, without leaving it.
      await address.fill('me@server:2222')
      await address.press('Enter')
      await setup(page).getByRole('heading', { name: 'It works' }).waitFor()
      assert.deepEqual((await sshAsked(page)).at(-1)!.input, { id: null, alias: 'me@server', port: 2222, key: '~/.ssh/my key' })
    }))

  test('what is wrong is said beside its own field, once the person leaves it or tries, and the focus goes there', () =>
    on({ scene: 'three', clock: true }, async (page) => {
      await add(page)
      const said = (name: string): Promise<string | null> => fieldOf(page, name).evaluate((field) => (field.getAttribute('aria-invalid') === 'true' ? document.getElementById(field.getAttribute('aria-describedby')!)!.innerText : null))
      await fieldOf(page, 'Address').fill('server')
      await fieldOf(page, 'Key file').pressSequentially('key')
      assert.equal(await said('Key file'), null, 'not while it is being written')
      await fieldOf(page, 'Port').fill('70000')
      assert.deepEqual([await said('Key file'), await said('Port')], ['The whole path, from C:\\ or ~/', null])
      await fieldOf(page, 'Username').fill('two words')
      await tryNew(page)
      assert.deepEqual([await said('Username'), await said('Port'), await said('Address')], ['Only letters, digits and . _ - @', 'From 1 to 65535', null])
      assert.equal(await fieldOf(page, 'Username').evaluate((field) => field === document.activeElement), true, 'the first that is wrong')
      // With the keyboard, also on the way to a button.
      await fieldOf(page, 'Key file').fill('~/a?')
      await setup(page).getByRole('button', { name: 'Close' }).focus()
      assert.equal(await said('Key file'), 'It cannot have ?')
      // It goes as soon as it is right.
      await fieldOf(page, 'Username').fill('me')
      assert.equal(await said('Username'), null)
      await fieldOf(page, 'Port').fill('')
      await fieldOf(page, 'Key file').fill('"C:\\Users\\me\\my key"')
      assert.deepEqual([await said('Port'), await said('Key file')], [null, null])
      // With no address there is nothing to say, only where to write it.
      await fieldOf(page, 'Address').fill('')
      await tryNew(page)
      assert.equal(await fieldOf(page, 'Address').evaluate((field) => field === document.activeElement), true)
      await later(page)
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'])
      await fieldOf(page, 'Address').fill('server')
      await pressSetup(page, 'Test the connection')
      await setup(page).getByRole('heading', { name: 'It works' }).waitFor()
      assert.deepEqual((await sshAsked(page)).at(-1)!.input, { id: null, alias: 'me@server', key: 'C:\\Users\\me\\my key' })
    }))

  test('what the fields show is what is connected to, whatever is pasted over what there was', async () => {
    // A browser of its own, with a clipboard of its own: the others copy too.
    const own = await launch()
    try {
      for (const how of ['the keyboard', 'the menu']) await on({ scene: 'three' }, async (page) => {
        await add(page)
        const keys = await page.context().newCDPSession(page)
        /** Leaves `text` where there was another, as a person does. */
        const over = async (name: string, text: string): Promise<void> => {
          await page.evaluate((text) => {
            const area = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: text }))
            area.select()
          }, text)
          await page.keyboard.press('ControlOrMeta+C')
          await page.evaluate(() => document.querySelector('textarea')!.remove())
          await fieldOf(page, name).focus()
          await page.keyboard.press('ControlOrMeta+A')
          if (how === 'the keyboard') await page.keyboard.press('ControlOrMeta+V')
          else await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', commands: ['paste'] })
        }
        for (const [name, text] of [['Address', 'server'], ['Username', 'me'], ['Port', '22'], ['Key file', '~/.ssh/key'], ['Name', 'attic']] as const) await fieldOf(page, name).fill(text)
        // All that is there comes to what there was, or has it.
        const pasted: [string, string, string[]][] = [
          ['Address', 'deploy@server:2222', ['server', 'deploy', '2222', '~/.ssh/key', 'attic']],
          ['Address', 'ssh -p 2200 server', ['server', 'deploy', '2200', '~/.ssh/key', 'attic']],
          ['Username', ' deploy ', ['server', 'deploy', '2200', '~/.ssh/key', 'attic']],
          ['Port', ' 02200', ['server', 'deploy', '2200', '~/.ssh/key', 'attic']],
          ['Key file', '"~/.ssh/key"', ['server', 'deploy', '2200', '~/.ssh/key', 'attic']],
          ['Name', '  attic ', ['server', 'deploy', '2200', '~/.ssh/key', 'attic']]
        ]
        for (const [name, text, shows] of pasted) {
          await over(name, text)
          assert.deepEqual(await written(page), shows, `${text}, with ${how}`)
        }
        await fieldOf(page, 'Username').fill('root')
        await fieldOf(page, 'Username').press('Enter')
        await setup(page).getByRole('heading', { name: 'It works' }).waitFor()
        assert.deepEqual((await sshAsked(page)).at(-1)!.input, { id: null, alias: 'root@server', port: 2200, key: '~/.ssh/key' })
      }, own)
    } finally {
      await own.close()
    }
  })

  test('what is written in a field is there as it is used once the person leaves it', () =>
    on({ scene: 'three' }, async (page) => {
      await add(page)
      for (const [name, text, shows] of [['Address', ' server ', 'server'], ['Username', ' me', 'me'], ['Port', '0022', '22'], ['Key file', '"C:\\Users\\me\\my key"', 'C:\\Users\\me\\my key'], ['Name', ' the  attic ', 'the attic']] as const) {
        await fieldOf(page, name).fill(text)
        await page.keyboard.press('Tab')
        assert.equal(await fieldOf(page, name).inputValue(), shows)
      }
    }))

  test('a word that is accepted with Enter, as in Japanese or Chinese, does not start the test', () =>
    on({ scene: 'three', clock: true }, async (page) => {
      await add(page)
      await fieldOf(page, 'Address').fill('server')
      const enter = (isComposing: boolean): Promise<unknown> => fieldOf(page, 'Name').evaluate((field, isComposing) => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true })), isComposing)
      await enter(true)
      await later(page)
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'])
      await enter(false)
      await setup(page).getByRole('heading', { name: 'It works' }).waitFor()
    }))

  test('nothing is said of what is being written after going from one tab to the other', () =>
    on({ ...at('linux-amd'), scene: 'three' }, async (page) => {
      await connect(page)
      await showTab(page, 'New host')
      // Past one that is left empty too.
      await fieldOf(page, 'Key file').focus()
      await fieldOf(page, 'Address').focus()
      const wrong = (): Promise<number> => setup(page).locator('[aria-invalid=true]').count()
      for (const letter of 'ssh -p 22 me@server') {
        await page.keyboard.type(letter)
        assert.equal(await wrong(), 0, await fieldOf(page, 'Address').inputValue())
      }
      await fieldOf(page, 'Key file').pressSequentially('key')
      assert.equal(await wrong(), 0)
      await showTab(page, 'From SSH config')
      await showTab(page, 'New host')
      assert.equal(await wrong(), 1, 'what was written there is')
      // One that is begun again from nothing is being written.
      await fieldOf(page, 'Key file').fill('')
      await fieldOf(page, 'Key file').pressSequentially('k')
      assert.equal(await wrong(), 0)
    }))

  test('what was written is still there after closing, until it is saved or the person takes it out', async () => {
    await on({ scene: 'three', clock: true }, async (page) => {
      const open = (): Promise<void> => add(page)
      await open()
      const names = ['Address', 'Username', 'Port', 'Key file', 'Name']
      const texts = ['server', 'me', '2222', 'key', 'attic']
      for (const [i, name] of names.entries()) await fieldOf(page, name).fill(texts[i]!)
      // With the focus in each of them, and nothing fails in the page (`on`).
      for (const name of names) {
        await fieldOf(page, name).focus()
        await page.keyboard.press('Escape')
        await setup(page).waitFor({ state: 'detached' })
        await open()
        assert.deepEqual(await written(page), texts, name)
      }
      await pressSetup(page, 'Close')
      await open()
      assert.deepEqual([await written(page), await setup(page).getByText('The whole path').count()], [texts, 1], 'with what is wrong')
      await fieldOf(page, 'Key file').fill('')
      await fieldOf(page, 'Key file').press('Enter')
      await setup(page).getByRole('heading', { name: 'It works' }).waitFor()
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      await open()
      assert.deepEqual(await written(page), ['server', 'me', '2222', '', 'attic'], 'also when it was tried, and it is tried again')
      await tryNew(page)
      await pressSetup(page, 'Add this host')
      await setup(page).waitFor({ state: 'detached' })
      await open()
      assert.deepEqual(await written(page), ['', '', '', '', ''])
      // It is nowhere but in memory.
      assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage))).includes('attic'))
    })
    // Of one that is there, what was written of it, and not of another.
    await on({ ...at('ssh-1'), scene: 'ssh' }, async (page) => {
      const change = async (): Promise<void> => {
        await openSetup(page)
        await setup(page).getByText('Over SSH: git@192.0.2.30:2222').waitFor()
        await pressSetup(page, 'Change how it connects')
      }
      await change()
      await fieldOf(page, 'Port').fill('2200')
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      // To add one there is nothing of that, nor here of what is written there.
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      await add(page)
      assert.deepEqual(await written(page), ['', '', '', '', ''])
      await fieldOf(page, 'Address').fill('server')
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      await press(page, 'Open gitea')
      await change()
      assert.deepEqual(await written(page), ['192.0.2.30', 'git', '2200', '~/.ssh/deploy key'])
      await pressSetup(page, 'Cancel')
      await pressSetup(page, 'Close')
      await change()
      assert.equal(await fieldOf(page, 'Port').inputValue(), '2222', 'which Cancel takes out')
    })
  })

  test('what was left written of a host comes back only to change it: the rest of its sheet is of how it is connected to', async () => {
    const open = async (page: Page): Promise<void> => {
      await openSetup(page)
      await setup(page).getByText('Over SSH: pi', { exact: true }).waitFor()
    }
    const close = async (page: Page): Promise<void> => {
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
    }
    for (const ssh of ['same', 'refused'] as const) {
      await on({ ...at('small'), scene: 'ssh', ssh }, async (page) => {
        await open(page)
        await pressSetup(page, 'Change how it connects')
        await showTab(page, 'New host')
        await paste(fieldOf(page, 'Address'), 'other.example.org:2200')
        // Also when it is closed again with nothing done.
        for (let i = 0; i < 2; i += 1) {
          await close(page)
          await open(page)
        }
        await pressSetup(page, 'Test it again')
        await setup(page).getByRole('heading', { name: ssh === 'same' ? /^It works/ : 'No SSH at that port' }).waitFor()
        await setup(page).getByText('Over SSH: pi', { exact: true }).waitFor()
        assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.testSsh', input: { id: 'small', alias: 'pi' } })
        if (ssh === 'same') {
          await pressSetup(page, 'Keep reading it')
          await setup(page).waitFor({ state: 'detached' })
          assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.saveSsh', input: { id: 'small', alias: 'pi', anyway: false } })
          await open(page)
        }
        // That was neither tried nor saved: it is still there.
        await pressSetup(page, 'Change how it connects')
        assert.deepEqual([await tab(page), (await written(page)).slice(0, 3)], ['New host', ['other.example.org', '', '2200']])
        if (ssh !== 'same') return
        await tryNew(page)
        await pressSetup(page, 'Save')
        await setup(page).waitFor({ state: 'detached' })
        await openSetup(page)
        await setup(page).getByText('Over SSH: other.example.org:2200').waitFor()
        await pressSetup(page, 'Change how it connects')
        await pressSetup(page, 'Cancel')
        await setup(page).getByText('Over SSH: other.example.org:2200').waitFor()
      })
    }
  })

  test('how a host is connected to is not changed without knowing what it has, and nothing of that is lost', () =>
    on({ ...at('ssh-1'), scene: 'ssh', clock: true }, async (page) => {
      await page.evaluate(() => {
        const { plugin } = window.fake.orca
        const usual = plugin.request
        // It fails twice, and the third time it says nothing of this host.
        let asked = 0
        plugin.request = (name, ...rest) => (name !== 'fleet.ssh' || (asked += 1) > 3 ? usual(name, ...rest) : asked < 3 ? Promise.reject(new Error('busy')) : Promise.resolve({ chosen: [], aliases: ['nas'] }))
      })
      await openSetup(page)
      await setup(page).getByRole('heading', { name: 'Connected over SSH' }).waitFor()
      for (let i = 0; i < 2; i += 1) {
        await pressSetup(page, 'Change how it connects')
        await setup(page).getByText('Orca did not say how it connects').waitFor()
        assert.equal(await asksName(page), 0, 'there is nowhere to write over it')
        await pressSetup(page, 'Cancel')
      }
      // Each time it is asked again.
      await pressSetup(page, 'Change how it connects')
      await fieldOf(page, 'Address').waitFor()
      assert.deepEqual(await written(page), ['192.0.2.30', 'git', '2222', '~/.ssh/deploy key'])
      await fieldOf(page, 'Port').fill('')
      await tryNew(page)
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).at(-1)!.input, { id: 'ssh-1', alias: 'git@192.0.2.30', key: '~/.ssh/deploy key', anyway: false })
    }))

  test('something wrong in a field does not take from under the pointer a button that is being pressed', async () => {
    for (const calm of [true, false]) {
      await on({ scene: 'three', live: false, clock: true, calm }, async (page) => {
        await add(page)
        for (const name of ['From SSH config', 'Close']) {
          await fieldOf(page, 'Key file').fill('key')
          await settled(page)
          const button = setup(page).getByRole('button', { name })
          const { x, y, width, height } = (await button.boundingBox())!
          await page.mouse.move(x + width / 2, y + height / 2)
          await page.mouse.down()
          await setup(page).locator('.wrong').waitFor({ state: 'attached' })
          await later(page)
          assert.deepEqual(await button.boundingBox(), { x, y, width, height }, name)
          await page.mouse.up()
          if (name === 'Close') await setup(page).waitFor({ state: 'detached' })
          else {
            assert.equal(await tab(page), name)
            await showTab(page, 'New host')
            await setup(page).getByText('The whole path').waitFor()
          }
        }
      })
    }
  })

  test('what is written in one tab is still there on coming back from the other, and only what is in front is tried', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await connect(page)
      await setup(page).getByRole('radio', { name: 'gitea' }).click()
      await showTab(page, 'New host')
      await fieldOf(page, 'Address').fill('server')
      await fieldOf(page, 'Port').fill('99999')
      await showTab(page, 'From SSH config')
      assert.deepEqual([await setup(page).getByRole('textbox').inputValue(), await setup(page).getByRole('radio', { checked: true }).inputValue()], ['gitea', 'gitea'])
      await showTab(page, 'New host')
      assert.deepEqual(await written(page), ['server', '', '99999', ''])
      await setup(page).getByText('From 1 to 65535').waitFor()
      await showTab(page, 'From SSH config')
      await pressSetup(page, 'Test the connection')
      await setup(page).getByRole('heading', { name: 'It works: linux-amd' }).waitFor()
      assert.deepEqual((await sshAsked(page)).slice(1), [{ name: 'fleet.testSsh', input: { id: 'linux-amd', alias: 'gitea' } }])
      // Going back to what was asked, both are as they were.
      await pressSetup(page, 'Change how it connects')
      assert.deepEqual([await tab(page), await nameField(page)], ['From SSH config', [true, 'gitea']])
      await showTab(page, 'New host')
      assert.deepEqual(await written(page), ['server', '', '99999', ''])
      // A name that is searched and is not one cannot be tried.
      await showTab(page, 'From SSH config')
      await setup(page).getByRole('textbox').fill('me@gitea')
      await setup(page).getByText('No name like that. Use New host.').waitFor()
      await setup(page).getByRole('textbox').press('Enter')
      await later(page)
      assert.equal((await sshAsked(page)).length, 2)
    }))

  test('what to write in a terminal has all that the host was given, whole and as that system takes it', async () => {
    for (const [scene, key] of [['three', 'C:\\Users\\some one\\key'], ['one', '/Users/someone/my key']] as const) {
      await on({ scene, ssh: 'key-unknown', live: false, width: 264 }, async (page) => {
        await add(page)
        await paste(fieldOf(page, 'Address'), `ssh -p 2222 -i "${key}" deploy@server.example.com`)
        await pressSetup(page, 'Test the connection')
        const code = setup(page).locator('.said code')
        await code.waitFor()
        assert.equal(await code.innerText(), `ssh -p 2222 -i "${key}" -o IdentityFile=none -o IdentitiesOnly=yes deploy@server.example.com`)
        assert.deepEqual(await code.evaluate((node) => [node.scrollWidth - node.clientWidth, node.scrollHeight - node.clientHeight]), [0, 0], 'to the end')
      })
    }
  })

  test('what is wrong with a host comes first, and its name is tested again without writing it', async () => {
    for (const [id, alias, wrong] of [['server', 'db02', 'Its key has changed'], ['laptop', 'web', 'Its hostname is now laptop']] as const) {
      await on({ ...at(id), scene: 'ssh', clock: true }, async (page) => {
        await openSetup(page)
        await setup(page).getByRole('heading', { name: wrong }).waitFor()
        await later(page)
        assert.equal(await asksName(page), 0)
        assert.equal((await sshAsked(page)).length, 1, 'nothing is tested by itself')
        await pressSetup(page, 'Test it again')
        await setup(page).getByRole('heading', { name: /^It works/ }).waitFor()
        assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.testSsh', input: { id, alias } })
        await pressSetup(page, 'Keep reading it')
        await setup(page).waitFor({ state: 'detached' })
        await openSetup(page)
        await setup(page).getByRole('heading', { name: /^Connect/ }).waitFor()
        assert.equal(await setup(page).getByRole('heading', { name: wrong }).count(), 0)
      })
    }
  })

  test('a host that was failing and may be another computer is read once the person says that it is not', () =>
    on({ ...at('server'), scene: 'ssh', ssh: 'other' }, async (page) => {
      await openSetup(page)
      await pressSetup(page, 'Test it again')
      await setup(page).getByRole('heading', { name: 'Looks like another computer' }).waitFor()
      assert.equal(await setup(page).getByRole('button', { name: 'Keep reading it' }).count(), 0, 'which it is not')
      await pressSetup(page, 'It is the same one, save it')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.saveSsh', input: { id: 'server', alias: 'db02', anyway: true } })
    }))

  test('with the keyboard alone, from the settings, and Escape goes back to them', () =>
    on({ scene: 'ssh', live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      const row = page.locator('[data-layer="section"]').getByRole('button', { name: /^ci-runner-07/ })
      await row.press('Enter')
      // One with only what Orca tells opens the ways to see more of it, and SSH is the first of them.
      assert.equal(await hasFocus(way(page, 'Over SSH')), true)
      await page.keyboard.press('Enter')
      await setup(page).getByRole('radio').first().waitFor()
      assert.deepEqual(await layers(page), ['setup'], 'what is behind cannot be used')
      // Past what closes it and the two tabs.
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('Tab')
      await page.keyboard.type('git')
      assert.equal(await setup(page).getByRole('radio').count(), 1, 'what is written leaves only the names that have it')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Space')
      assert.equal(await setup(page).getByRole('radio', { checked: true }).inputValue(), 'gitea')
      await setup(page).getByRole('textbox').press('Enter')
      await setup(page).getByRole('button', { name: 'Save' }).waitFor()
      const inFront = (): Promise<string | null> => page.evaluate(() => document.activeElement!.getAttribute('role') ?? document.activeElement!.textContent)
      assert.equal(await inFront(), 'status', 'the focus is on what came, which a screen reader says')
      await page.keyboard.press('Tab')
      assert.equal(await inFront(), 'Save', 'and then on what can be done')
      await setup(page).getByRole('button', { name: 'Change how it connects' }).press('Enter')
      await setup(page).getByRole('radio', { checked: true }).waitFor()
      assert.deepEqual(await nameField(page), [true, 'gitea'])
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['section'])
      assert.equal(await row.evaluate((button) => button === document.activeElement), true, 'the focus is where it was')
    }))

  test('what comes of a try is said, and is kept only when it answers; a doubt has to be accepted', async () => {
    for (const ssh of TRIES.filter((one) => one !== 'same' && one !== 'wsl' && one !== 'trying')) {
      await on({ ...at('linux-amd'), scene: 'three', ssh }, async (page) => {
        await connect(page)
        await tryName(page)
        await setup(page).getByRole('status').getByRole('heading').waitFor()
        // Said in words, with an icon that is no tick and what to look at, or both computers to be compared.
        const said = await setup(page).locator('.said').evaluate((card) => ({
          title: card.querySelector('[role=heading]')!.textContent!.length,
          ticks: card.querySelectorAll('.icon.check').length,
          coloured: getComputedStyle(card.querySelector('.disc')!).color !== getComputedStyle(card).color,
          help: card.querySelectorAll('.look li, .prose, dl > div').length
        }))
        assert.deepEqual([said.title > 0, said.ticks, said.coloured], [true, 0, ssh === 'key-changed'], ssh)
        assert.ok(said.help >= 1, ssh)
        // In the smallest window Orca has, and in a narrow sidebar, without going down to it.
        for (const width of [406, 300]) {
          await resize(page, width, 300)
          const { y, height } = (await setup(page).locator('.said').boundingBox())!
          assert.ok(y >= 0 && y + height <= 300, `${ssh}, ${width} wide: from ${y} to ${y + height}`)
        }
        const sure = setup(page).getByRole('button', { name: 'It is the same one, save it' })
        const doubt = ssh === 'other' || ssh === 'unsure'
        assert.equal(await setup(page).getByRole('status').getByRole('button', { name: /save|add|keep/i }).count(), doubt ? 1 : 0, ssh)
        assert.equal(await setup(page).getByRole('button', { name: 'Test it again' }).count(), doubt ? 0 : 1, ssh)
        if (!doubt) return
        await sure.click()
        await setup(page).waitFor({ state: 'detached' })
        assert.deepEqual((await sshAsked(page)).at(-1), { name: 'fleet.saveSsh', input: { id: 'linux-amd', alias: 'render', anyway: true } })
      })
    }
  })

  test('after a test that goes well the hostname is what is seen first, with a green tick that is also said in words', async () => {
    for (const theme of ['dark', 'light'] as const) {
      await on({ ...at('linux-amd'), scene: 'three', theme }, async (page) => {
        await connect(page)
        await tryName(page)
        const came = setup(page).getByRole('status')
        await came.getByRole('heading', { name: 'It works: linux-amd' }).waitFor()
        assert.equal(await seen(came), 'linux-amd 32 cores 62.7 GB Here it is called render-box. Is it the same one? Save')
        assert.equal(await came.getByText('32 cores and 62.7\u00a0GB of memory').count(), 1, 'what has icons has words too')
        const [[red, green, blue]] = (await colours(came.locator('.disc'), 'color')) as [number[]]
        assert.ok(green! > 1.5 * red! && green! > 1.5 * blue!, `${theme}: ${[red, green, blue]}`)
        const [tick] = await lightness(came.locator('.disc'), 'color')
        const [disc] = await lightness(came.locator('.disc'), 'backgroundColor')
        assert.ok(Math.abs(tick! - disc!) >= 40, `${theme}: ${tick} on ${disc}`)
      })
    }
  })

  test('what comes of a test takes the place of the form, and what is over it does not move but with the edge of the sheet', async () => {
    for (const width of [264, 406]) {
      await on({ scene: 'three', live: false, width }, async (page) => {
        await add(page)
        const top = async (): Promise<number[]> => {
          const [edge, ...within] = await tops(page, '[data-layer="setup"], [data-layer="setup"] :is(h1, .card)')
          return within.map((one) => one - edge!)
        }
        await fieldOf(page, 'Address').fill('deploy@server.example.com')
        const before = await top()
        await answers(page, 'fleet.testSsh', 'late')
        await pressSetup(page, 'Test the connection')
        await setup(page).getByRole('heading', { name: 'Connecting to deploy@server.example.com…' }).waitFor()
        assert.equal(await setup(page).getByText('Nothing is saved yet').count(), 1)
        assert.deepEqual(await top(), before, `${width} px, while it is tried`)
        await page.evaluate(() => window.answer())
        await setup(page).getByRole('button', { name: 'Add this host' }).waitFor()
        assert.deepEqual(await top(), before, `${width} px, once it has answered`)
      })
    }
  })

  test('what explains a problem opens under it, with the keyboard, and nothing moves but with the edge of the sheet', async () => {
    for (const [ssh, first, rest] of [['denied', /Your key is locked/, /turned off.*OpenSSH Authentication Agent.*WSL has another ssh/], ['refused', /turn on Remote Login/, /System Settings > General > Sharing/], ['no-answer', /Your VPN/, /a host on the way/]] as const) {
      await on({ ...at('linux-amd'), scene: 'three', ssh, width: 264 }, async (page) => {
        await connect(page)
        await tryName(page)
        const more = setup(page).getByRole('button', { name: 'More', exact: true })
        const card = (): Promise<{ words: string; open: string | null; own: boolean; places: number[] }> =>
          setup(page).locator('.said').evaluate((card) => {
            const button = card.querySelector<HTMLElement>('.opens')!
            return { words: (card as HTMLElement).innerText.replaceAll('\u00a0', ' ').replaceAll('\n', ' '), open: button.getAttribute('aria-expanded'), own: button === document.activeElement, places: [...document.querySelectorAll('[data-layer="setup"] :is(h1, .lead, li, .opens)')].map((one) => Math.round(one.getBoundingClientRect().top - one.closest('[data-layer]')!.getBoundingClientRect().top)) }
          })
        await more.waitFor()
        const closed = await card()
        assert.match(closed.words, first)
        assert.deepEqual([closed.open, rest.test(closed.words)], ['false', false], ssh)
        await more.press('Enter')
        const open = await card()
        assert.match(open.words, rest)
        assert.deepEqual([open.open, open.own, open.places], ['true', true, closed.places], ssh)
        await more.press('Space')
        assert.deepEqual((await card()).words, closed.words)
      })
    }
  })

  test('the keys, that nothing is saved and that nothing is installed are said once each, where they matter', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      const told = async (): Promise<number[]> => {
        const words = (await page.locator('[data-layer]:not([inert])').innerText()).toLowerCase()
        return ['never sees your keys', 'nothing is saved', 'nothing to install'].map((one) => words.split(one).length - 1)
      }
      await connect(page)
      assert.deepEqual(await told(), [1, 0, 1], 'straight from its page')
      await answers(page, 'fleet.testSsh', 'late')
      await tryName(page)
      await setup(page).getByText('Nothing is saved yet').waitFor()
      assert.deepEqual(await told(), [0, 1, 0], 'as it is tried')
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      await add(page)
      assert.deepEqual(await told(), [1, 0, 1], 'and of a new one')
    }))

  test('another name while one is tried forgets what comes of the first', () =>
    on({ ...at('linux-amd'), scene: 'three', ssh: 'trying', clock: true }, async (page) => {
      await connect(page)
      await tryName(page)
      await setup(page).getByRole('heading', { name: 'Connecting to render…' }).waitFor()
      await pressSetup(page, 'Change how it connects')
      await setup(page).getByRole('textbox').fill('gitea')
      await setup(page).getByRole('button', { name: 'Test the connection' }).waitFor()
      await setup(page).getByRole('textbox').fill('two words')
      await later(page)
      assert.equal((await sshAsked(page)).filter(({ name }) => name === 'fleet.testSsh').length, 1)
    }))

  test('after the hosts, however many there are, comes a button to add another computer, which takes nothing from their cards', async () => {
    for (const [scene, width] of [['one', 406], ['one', 264], ['three', 406], ['three', 264], ['ten', 300]] as const) {
      // They do not fit, but for the one that is alone: each is as low as it can be.
      await on({ scene, width, height: 500, live: false }, async (page) => {
        await adder(page).scrollIntoViewIfNeeded()
        assert.equal(await adder(page).evaluate((button) => button.closest('main > *')!.nextElementSibling), null)
        const all = await placesOf(page, '.computer, main > .pop')
        const gaps = all.slice(1).map(([, y], i) => Math.round(y! - all[i]![1]! - all[i]![3]!))
        const [left, , wide, high] = all.at(-1)!
        assert.deepEqual([new Set(gaps).size, high, Math.round(left! * 2 + wide!)], [1, 32, width], `${scene}: ${all}`)
        // It says what it does while there is one host. With more it is round, and says it to who points at it.
        const text = await adder(page).innerText()
        assert.deepEqual([text, await adder(page).getAttribute('title'), wide! > 100, (await adder(page).evaluate((button) => button.scrollWidth - button.clientWidth))], scene === 'one' ? ['Add a computer', null, true, 0] : ['', 'Add a computer', false, 0])
        if (scene !== 'one') assert.equal(wide, 32)
        await adder(page).evaluate((button) => (button.style.display = 'none'))
        const without = await placesOf(page, '.computer')
        if (scene !== 'one') assert.deepEqual(without.map(([, , , height]) => height), all.slice(0, -1).map(([, , , height]) => height))
      })
    }
  })

  test('which of the two it is goes by how many hosts there are, and not by how they are', () =>
    on({ scene: 'one', live: false }, async (page) => {
      const shape = (): Promise<string> => adder(page).innerText()
      assert.equal(await shape(), 'Add a computer')
      await page.evaluate(() => window.fake.change(([own]) => [own!, { ...own!, id: 'nas', name: 'nas', kind: 'remote' }]))
      await page.locator('.host[data-id="nas"]').waitFor()
      assert.equal(await shape(), '')
      await page.evaluate(() => window.fake.change(([own, nas]) => [own!, { ...nas!, status: 'offline', online: false, memory: null }]))
      await page.locator('.host[data-id="nas"]').getByText('Offline').waitFor()
      assert.equal(await shape(), '')
      await page.evaluate(() => window.fake.change(([own]) => [own!]))
      await page.locator('.host[data-id="nas"]').waitFor({ state: 'detached' })
      assert.equal(await shape(), 'Add a computer')
    }))

  test('it is not dragged, nor has a place among the hosts', () =>
    on({ live: false }, async (page) => {
      const drag = async (id: string, by: number): Promise<string[]> => {
        await lift(page, id, by)
        assert.equal(await adder(page).evaluate((button) => getComputedStyle(button.closest('main > *')!).transform), 'none', 'and does not make room for one')
        await page.mouse.up()
        await page.waitForFunction(() => !document.querySelector('.lifted'))
        assert.equal(await adder(page).evaluate((button) => button.closest('main > *')!.nextElementSibling), null)
        return order(page)
      }
      assert.deepEqual(await drag('linux-amd', 400), ['local', 'wsl', 'linux-amd'], 'the last one has nothing to pass')
      assert.deepEqual(await drag('local', 900), ['linux-amd', 'local', 'wsl'])
      const { x, y } = (await adder(page).boundingBox())!
      await page.mouse.move(x + 16, y + 15)
      await page.mouse.down()
      await page.mouse.move(x + 16, y - 300, { steps: 6 })
      await page.mouse.up()
      for (const key of ['Alt+ArrowUp', 'Alt+ArrowDown']) await adder(page).press(key)
      assert.deepEqual([await order(page), await layers(page)], [['linux-amd', 'local', 'wsl'], ['overview']])
      assert.deepEqual((await saved(page)).order, ['linux-amd', 'local', 'wsl'])
    }))

  test('the two ways to add a computer are a menu, from the hosts and from the settings, with the keyboard, and each goes to its sheet and back there', async () => {
    for (const from of ['overview', 'section'] as const) {
      await on({ scene: 'three', clock: true }, async (page) => {
        if (from === 'section') await pressSettings(page, 'Hosts')
        const before = (await sshAsked(page)).length
        const opener = adder(page, from)
        assert.deepEqual([await opener.getAttribute('aria-haspopup'), await opener.getAttribute('aria-expanded')], ['menu', 'false'])
        await opener.press('Enter')
        assert.deepEqual(await Promise.all((await page.getByRole('menuitem').all()).map(seen)), ['Over SSH Linux, WSL or Mac', 'With Orca Needs the Orca app there'])
        assert.deepEqual([await page.getByRole('menu', { name: 'Add a computer' }).count(), await opener.getAttribute('aria-expanded'), await layers(page), await page.locator('.shade').count()], [1, 'true', [from], 0], 'and nothing comes up for that')
        // It is gone through as the others, and Escape closes it before what it is on.
        assert.equal(await hasFocus(way(page, 'Over SSH')), true)
        await page.keyboard.press('ArrowDown')
        assert.equal(await hasFocus(way(page, 'With Orca')), true)
        await page.keyboard.press('ArrowDown')
        assert.equal(await hasFocus(way(page, 'Over SSH')), true)
        await page.keyboard.press('Escape')
        assert.deepEqual([await page.getByRole('menu').count(), await layers(page), await hasFocus(opener)], [0, [from], true])
        for (const [name, sheet, title, dialog] of [['Over SSH', setup(page), 'New SSH host', 'SSH connection'], ['With Orca', adding(page), 'With Orca', 'Add a computer, With Orca']] as const) {
          for (const close of ['Escape', 'Enter']) {
            await add(page, name, from === 'section' ? from : undefined)
            await sheet.getByRole('heading', { name: title }).waitFor()
            assert.deepEqual([await page.getByRole('menu').count(), await page.getByRole('dialog', { name: dialog, exact: true }).count(), (await layers(page)).length, await focused(page)], [0, 1, 1, 'Close'], 'what is behind cannot be used')
            await page.keyboard.press(close)
            await sheet.waitFor({ state: 'detached' })
            assert.deepEqual([await layers(page), await hasFocus(opener)], [[from], true], `${name}, ${close}`)
          }
        }
        await later(page)
        assert.deepEqual(new Set((await sshAsked(page)).slice(before).map(({ name }) => name)), new Set(['fleet.ssh']), 'it only asks for the names')
      })
    }
  })

  test('from how to add one with Orca, the way for a server goes to SSH in its place: never two sheets, and closing it goes back to what opened the first', async () => {
    for (const from of ['overview', 'section'] as const) {
      await on({ scene: 'three', live: false, height: 900 }, async (page) => {
        if (from === 'section') await pressSettings(page, 'Hosts')
        for (const close of ['Escape', 'Enter', 'the shade']) {
          await add(page, 'With Orca', from === 'section' ? from : undefined)
          // It is the last thing there is, and says by itself what it is for.
          for (const _ of ['Copy', 'Use SSH']) await page.keyboard.press('Tab')
          assert.equal(await hasFocus(adding(page).getByRole('button', { name: 'Use SSH', exact: true, description: 'Only a server there, without the app?' })), true)
          await page.keyboard.press('Enter')
          await setup(page).getByRole('heading', { name: 'New SSH host' }).waitFor()
          assert.deepEqual([await adding(page).count(), await page.getByRole('dialog', { name: 'SSH connection', exact: true }).count(), await page.locator('.shade').count(), await layers(page), await focused(page)], [0, 1, 1, ['setup'], 'Close'])
          if (close === 'the shade') await page.mouse.click(200, 70)
          else await page.keyboard.press(close)
          await setup(page).waitFor({ state: 'detached' })
          assert.deepEqual([await layers(page), await page.locator('.shade').count(), await hasFocus(adder(page, from))], [[from], 0, true], `${from}, ${close}`)
        }
      })
    }
  })

  test('pressing twice what puts a sheet in the place of another does nothing in the new one: what is under the pointer by then has not been asked for', async () => {
    for (const [width, count] of [[264, 2], [406, 2], [406, 3]] as const) {
      await on({ scene: 'three', clock: true, width, height: 420 }, async (page) => {
        await add(page)
        await fieldOf(page, 'Address').fill('server')
        await page.keyboard.press('Escape')
        await add(page, 'With Orca')
        const { x, y, width: wide, height } = (await adding(page).getByRole('button', { name: 'Use SSH' }).boundingBox())!
        const at = [x + wide / 2, y + height / 2] as const
        await page.mouse.click(...at, { clickCount: count })
        await setup(page).waitFor()
        await later(page)
        const tests = async (): Promise<number> => (await sshAsked(page)).filter(({ name }) => name === 'fleet.testSsh').length
        assert.equal(await tests(), 0, `${count} at ${width} px`)
        assert.equal(await fieldOf(page, 'Address').inputValue(), 'server')
        assert.equal(await page.evaluate((at) => document.elementFromPoint(...at)!.closest('button')?.textContent, at), 'Test the connection')
        // Who presses it there, twice too, does ask for it.
        await page.mouse.dblclick(...at)
        await setup(page).locator('.said').waitFor()
        assert.equal(await tests(), 1)
      })
    }
  })

  test('a sheet that is still coming up when another takes its place is not seen under it, nor makes it darker', () =>
    on({ scene: 'three', live: false, calm: false }, async (page) => {
      await adder(page).press('Enter')
      await settled(page)
      await holdMoves(page)
      await way(page, 'With Orca').press('Enter')
      await adding(page).waitFor()
      await moveTo(page, 0.3)
      await press(page, 'Use SSH')
      await setup(page).waitFor()
      await drawn(page)
      const inSight = (): Promise<string[]> => page.locator('.shade, .sheet').evaluateAll((all) => all.filter((one) => one.checkVisibility({ visibilityProperty: true })).map((one) => (one as HTMLElement).dataset.layer ?? 'shade'))
      assert.deepEqual(await inSight(), ['shade', 'setup'])
      await page.evaluate(() => document.getAnimations().forEach((move) => move.finish()))
      await adding(page).waitFor({ state: 'detached' })
      assert.deepEqual([await inSight(), await layers(page)], [['shade', 'setup'], ['setup']])
    }))

  test('the way for a server is never broken in two, and what SSH needs is whole, at any width', () =>
    on({ scene: 'three', live: false }, async (page) => {
      await add(page, 'With Orca')
      const link = adding(page).getByRole('button', { name: 'Use SSH' })
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.ok((await link.boundingBox())!.height < 20, `${width} px`)
      }
      await link.press('Enter')
      await setup(page).getByText('Linux, WSL or Mac · nothing to install', { exact: true }).waitFor()
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.deepEqual([await cut(page, '[data-layer="setup"] .over span'), await spilt(page, 'setup')], [[], []], `${width} px`)
      }
    }))

  test('the steps with Orca say on which computer each one is', () =>
    on({ scene: 'three', live: false, width: 264 }, async (page) => {
      await add(page, 'With Orca')
      assert.deepEqual((await adding(page).locator('li').allInnerTexts()).map((step) => step.replace(/\s+/g, ' ')), ['1 On the other computer, share it in its Orca, under Settings > Remote Orca Servers', '2 On this computer, add it in that same place', '3 On this computer, write in a terminal:'])
      assert.equal(await adding(page).locator('code').isVisible(), true)
    }))

  test('one that is added over SSH is there, before the button to add another, and the sheet closes', async () => {
    await on({ scene: 'one', live: false }, async (page) => {
      const byMouse = async (from: 'overview' | 'section', name: string): Promise<void> => {
        await adder(page, from).click()
        await way(page, 'Over SSH').click()
        await showTab(page, 'From SSH config')
        await tryName(page, name)
        await pressSetup(page, 'Add this host')
        await setup(page).waitFor({ state: 'detached' })
        assert.deepEqual(await layers(page), [from])
      }
      await byMouse('overview', 'nas')
      await page.getByRole('button', { name: 'Open nas', exact: true }).waitFor()
      assert.equal(await adder(page).evaluate((row) => row.closest('main > *')!.previousElementSibling!.querySelector('.host')!.getAttribute('aria-label')), 'nas')
      await pressSettings(page, 'Hosts')
      await byMouse('section', 'gitea')
      await page.locator('[data-layer="section"]').getByRole('button', { name: /^gitea/ }).waitFor()
    })
  })

  test('the command that installs FleetStats on a paired host is whole at any width, and says that it is copied', () =>
    on({ scene: 'sparse', live: false, clock: 'stopped' }, async (page) => {
      await add(page, 'With Orca')
      const command = 'orca-ide plugin install juanvillasanteg.fleetstats --environment "<its name in Orca>"'
      const code = adding(page).locator('code')
      for (const width of WIDTHS) {
        await resize(page, width, 700)
        assert.equal(await code.textContent(), command)
        assert.deepEqual([await code.evaluate((code) => code.scrollWidth - code.clientWidth), await spilt(page, 'add')], [0, []], `${width} px`)
        // And all that there is can be reached in the smallest window Orca has.
        await resize(page, width, 300)
        const last = adding(page).getByText('Then approve it')
        await last.scrollIntoViewIfNeeded()
        const { y, height } = (await last.boundingBox())!
        assert.ok(y > 40 && y + height <= 300, `from ${y} to ${y + height}, ${width} px`)
      }
      const copy = adding(page).getByRole('button', { name: 'Copy' })
      const said = adding(page).getByRole('status')
      await page.evaluate(() => document.addEventListener('copy', () => Object.assign(window, { copied: (document.activeElement as HTMLTextAreaElement).value })))
      await copy.press('Enter')
      await adding(page).getByRole('button', { name: 'Copied' }).waitFor()
      assert.equal(await page.evaluate(() => (window as { copied?: string }).copied), command)
      assert.deepEqual([await said.innerText(), await focused(page)], ['Copied', 'Copied'], 'and the focus stays there')
      await page.clock.runFor(2_000)
      assert.deepEqual([await copy.count(), await said.textContent()], [1, ''])
    }))

  test('that something is copied is in what a screen reader is told, wherever there is a command or an address', async () => {
    /** Copies it, and looks at all that comes to be said by whatever announces its changes. An icon has nothing to say. */
    const isSaid = async (page: Page, layer: string): Promise<void> => {
      await page.evaluate(() => {
        const told: string[] = []
        Object.assign(window, { told })
        new MutationObserver((changes) => {
          for (const { target, type, addedNodes } of changes) {
            if (type === 'childList' && ![...addedNodes].some((node) => node.textContent)) continue
            const live = (target instanceof Element ? target : target.parentElement)?.closest('[role=status]')
            if (live) told.push(live.textContent!)
          }
        }).observe(document, { subtree: true, childList: true, characterData: true })
      })
      const button = (name: string): Locator => page.locator(`[data-layer="${layer}"]`).getByRole('button', { name, exact: true })
      await button('Copy').click()
      // With the clock stopped: it goes by itself in a moment.
      await button('Copied').waitFor()
      assert.deepEqual(await page.evaluate(() => (window as unknown as { told: string[] }).told), ['Copied'], `${layer}: only that, and not all that is around it again`)
    }
    await on({ ...at('linux-amd'), scene: 'three', ssh: 'denied', live: false, clock: 'stopped' }, async (page) => {
      await connect(page)
      await tryName(page)
      await isSaid(page, 'setup')
    })
    // The sheet of one that is read already says how that goes, and announces nothing by itself.
    await on({ ...at('linux-amd'), scene: 'ssh', live: false, clock: 'stopped' }, async (page) => {
      await alter(page, { ssh: { problem: 'denied', retryAt: null } })
      await openSetup(page)
      await isSaid(page, 'setup')
    })
    await on({ scene: 'three', live: false, opens: 'nowhere', clock: 'stopped' }, async (page) => {
      await pressSettings(page)
      await page.getByRole('button', { name: 'Report a problem' }).click()
      await isSaid(page, 'settings')
    })
  })

  /** The line on the card of a host that has only what Orca tells of it. */
  const more = (page: Page, id: string) => page.locator(`.host[data-id="${id}"]`).getByRole('button', { name: /^More stats of / })
  /** From there or from somewhere else, how to see it with the plugin. */
  async function seeMore(page: Page, from = more(page, 'basic')): Promise<void> {
    await from.press('Enter')
    await way(page, 'With FleetStats').press('Enter')
    await adding(page).waitFor()
  }
  const readInFull = (page: Page): Promise<void> => alter(page, { tier: 'full', basicSince: undefined }, 'basic')

  test('the card of a host with only what Orca tells says that there is more, and what that opens says how to see it, or why not', () =>
    on({ scene: 'basic', live: false, clock: true }, async (page) => {
      const cards = page.locator('.host')
      const ids = await order(page)
      assert.deepEqual(await cards.evaluateAll((all) => all.map((card) => card.querySelector('.offer')?.textContent ?? '')), ['', ...Array(ids.length - 1).fill('More stats')])
      const estimate = 'Only memory and an estimate of its CPU'
      const install = ['Install it from this computer, in a terminal:']
      const arrive = ['It runs, but its readings do not arrive', 'There, in FleetStats, turn on "Share this computer\'s readings", under Settings. Up to version 0.3.0 it is in Orca, under Settings > Plugins: "Publish this computer\'s readings".']
      /** `way`: what the menu says of the plugin on that host, and null of one that has no menu. */
      const shown: Record<string, [now: string, way: string | null, plugin: string[], command?: string]> = {
        'ci-runner-07': [estimate, 'With FleetStats Install it there', install, '"ci-runner-07"'],
        'Ana’s Mac mini': [estimate, 'With FleetStats Install it there', install, '"Ana’s Mac mini"'],
        'Lab & "kiosk" 100%': ['Only memory', null, install, `"${ids[3]}"`],
        'build-server': [estimate, 'With FleetStats Not possible there', ['Not possible: its Orca has no plugins']],
        'backup-2': [estimate, 'With FleetStats Its readings do not arrive', arrive],
        'front-desk': ['Only memory', null, arrive],
        'lab-3': [estimate, 'With FleetStats It does not run there', ['It is there, but does not run', 'Turn it on there, in Orca, under Settings > Plugins']],
        attic: [estimate, 'With FleetStats', ['Orca does not say whether it is there', 'Look there, in Orca, under Settings > Plugins']]
      }
      for (const [i, [name, [now, plugged, plugin, command]]] of Object.entries(shown).entries()) {
        const id = ids[i + 1]!
        await more(page, id).press('Enter')
        // With only one way there is nothing to choose, and it goes there.
        assert.equal(await more(page, id).getAttribute('aria-haspopup'), plugged ? 'menu' : null, name)
        if (plugged) {
          assert.deepEqual(await Promise.all((await page.getByRole('menuitem').all()).map(seen)), ['Over SSH Nothing to install', plugged])
          for (const width of [240, 264]) {
            await resize(page, width)
            assert.deepEqual(await cut(page, '[role=menu] .cut'), [], `${name} at ${width}`)
          }
          await way(page, 'With FleetStats').press('Enter')
        }
        await page.getByRole('dialog', { name: `More stats of ${name}`, exact: true }).getByRole('heading', { name: `More stats of ${name}` }).waitFor()
        assert.deepEqual([await layers(page), await page.getByRole('menu').count(), await focused(page), await adding(page).locator('.head p').innerText()], [['add'], 0, 'Close', now])
        const all = adding(page).locator('.card')
        assert.deepEqual(await all.locator('b').allInnerTexts(), ['With FleetStats'], name)
        assert.deepEqual([await all.locator('small, li').allInnerTexts(), (await all.locator('code').allTextContents()).map((one) => one.split('--environment ')[1])], [plugin, command ? [command] : []])
        await fits(page, 'add', name)
        await page.keyboard.press('Escape')
        await adding(page).waitFor({ state: 'detached' })
        assert.deepEqual([await layers(page), await more(page, id).evaluate((line) => line === document.activeElement)], [['overview'], true])
      }
      assert.equal(ids.length, 1 + Object.keys(shown).length)
      await later(page)
      assert.deepEqual(await sshAsked(page), [], 'and nothing is connected to')
    }))

  test('that line is a target of its own, which lights up within the card: the rest of the card opens the host, and it can be dragged from there', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      const host = page.locator('.host[data-id="basic"]')
      const line = more(page, 'basic')
      /** How far in the card is what the line paints around it: its light or, with the focus, its ring. */
      const within = (what: 'light' | 'ring'): Promise<number[]> =>
        line.evaluate((line, what) => {
          const [card, box] = [line.closest('.host')!, line].map((one) => one.getBoundingClientRect()) as [DOMRect, DOMRect]
          const [light, own] = [getComputedStyle(line, '::before'), getComputedStyle(line)]
          const ring = -parseFloat(own.outlineWidth) - parseFloat(own.outlineOffset)
          const [top, right, bottom, left] = what === 'ring' ? [ring, ring, ring, ring] : [light.top, light.right, light.bottom, light.left].map(parseFloat) as [number, number, number, number]
          return [box.top + top - card.top, card.right - box.right + right, card.bottom - box.bottom + bottom, box.left + left - card.left]
        }, what)
      for (const width of [240, 264, 350, 406, 540]) {
        await resize(page, width)
        await line.press('Shift')
        for (const what of ['light', 'ring'] as const) {
          const by = await within(what)
          assert.ok(by.every((px) => px >= 5), `${what}, ${width} px: ${by}`)
        }
      }
      await resize(page, 406)
      const lit = (): Promise<unknown[]> => host.evaluate((card) => [getComputedStyle(card).backgroundColor, getComputedStyle(card.querySelector('.offer')!, '::before').opacity])
      await page.mouse.move(1, 1)
      const [rest] = await lit()
      await line.hover()
      assert.deepEqual(await lit(), [rest, '1'], 'the line and not the card')
      await host.locator('.how').hover()
      assert.equal((await lit())[1], '0')
      const { x, y, height } = (await line.boundingBox())!
      const { y: top, height: tall } = (await host.boundingBox())!
      await page.mouse.move(x + 10, y + height / 2)
      await page.mouse.down()
      await page.mouse.move(x + 10, y + height / 2 + tall + 40, { steps: 8 })
      await page.mouse.up()
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      assert.deepEqual([(await order(page)).slice(0, 3), await layers(page)], [['local', 'basic-mac', 'basic'], ['overview']])
      await line.press('Alt+ArrowUp')
      assert.deepEqual((await order(page)).slice(0, 3), ['local', 'basic', 'basic-mac'])
      // Beside it, at the same height.
      await host.click({ position: { x: 300, y: y + height / 2 - top } })
      await page.locator('[data-layer="page"] h1', { hasText: 'ci-runner-07' }).waitFor()
      assert.deepEqual(await layers(page), ['page'])
    }))

  test('the card with that line is as tall as it has to be, and its graphs are as high as those of the others', async () => {
    for (const width of [264, 406]) {
      await on({ scene: 'basic', live: false, width, height: 1_000 }, async (page) => {
        await page.evaluate(() => window.fake.change((all) => all.slice(0, 3)))
        await page.locator('.host').nth(3).waitFor({ state: 'detached' })
        assert.deepEqual(await graphsOf(page), Array.from({ length: 7 }, () => GRAPH), `${width}`)
        const [full, basic] = await page.locator('.host').evaluateAll((all) => all.map((card) => card.getBoundingClientRect().height)) as [number, number]
        assert.ok(basic < full, `${basic} and ${full}`)
      })
    }
  })

  test('it goes on to how that host is read over SSH, and once it is there is nothing more to offer', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      const over = async (): Promise<void> => {
        await more(page, 'basic').press('Enter')
        await way(page, 'Over SSH').press('Enter')
        await setup(page).getByRole('heading', { name: 'ci-runner-07' }).waitFor()
      }
      await over()
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual([await layers(page), await hasFocus(more(page, 'basic'))], [['overview'], true])
      await over()
      await tryName(page, 'ci-07')
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual([await layers(page), await more(page, 'basic').count(), await focused(page)], [['overview'], 0, 'Open ci-runner-07'])
    }))

  test('its page offers the same, and neither it nor the menu of hosts says that it is basic', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      const layer = page.locator('[data-layer="page"]')
      const id = (await order(page))[3]!
      await page.locator(`.host[data-id="${id}"] .who`).press('Enter')
      await layer.getByRole('button', { name: 'Host', exact: true }).click()
      assert.deepEqual([await layer.getByText(/basic/i).count(), await layer.locator('.head').innerHTML().then((html) => /basic/i.test(html))], [0, false])
      await page.keyboard.press('Escape')
      const open = layer.getByRole('button', { name: 'More stats' })
      await open.press('Enter')
      await adding(page).getByRole('heading', { name: 'With FleetStats' }).waitFor()
      await page.keyboard.press('Escape')
      await adding(page).waitFor({ state: 'detached' })
      assert.deepEqual([await layers(page), await open.evaluate((button) => button === document.activeElement)], [['page'], true])
    }))

  test('when all of a host is read while that is open, it says so and nothing else, also to who was copying', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      await seeMore(page)
      await adding(page).getByRole('button', { name: 'Copy' }).press('Enter')
      await readInFull(page)
      const done = adding(page).getByRole('status').filter({ hasText: 'All of it is read now' })
      await done.waitFor()
      assert.deepEqual([await adding(page).locator('.card').count(), await adding(page).locator('.head p').innerText(), await done.evaluate((said) => said === document.activeElement)], [1, 'Read through its plugin', true])
      await page.keyboard.press('Escape')
      await adding(page).waitFor({ state: 'detached' })
      assert.deepEqual([await layers(page), await focused(page)], [['overview'], 'Open ci-runner-07'])
    }))

  /** Where a menu of the ways opens from: what is open before, and the button. */
  const OPENERS: Record<string, { shown: Shown; first?: (page: Page) => Promise<unknown>; button: (page: Page) => Locator }> = {
    'under the hosts': { shown: { scene: 'three' }, button: adder },
    'under the only one': { shown: { scene: 'one' }, button: adder },
    'in the settings': { shown: { scene: 'three' }, first: (page) => pressSettings(page, 'Hosts'), button: (page) => adder(page, 'section') },
    'on the card of a host': { shown: { scene: 'basic' }, button: (page) => more(page, 'basic') },
    'on its page': { shown: { ...at('basic'), scene: 'basic' }, button: (page) => page.locator('[data-layer="page"]').getByRole('button', { name: 'More stats' }) },
    'on its row in the settings': { shown: { scene: 'basic' }, first: (page) => pressSettings(page, 'Hosts'), button: (page) => page.locator('[data-layer="section"]').getByRole('button', { name: /^ci-runner-07/ }) }
  }

  test('the menu of the ways goes under its button or, where it does not fit, over it: always whole, and nothing makes room for it', async () => {
    for (const [where, { shown, first, button }] of Object.entries(OPENERS)) {
      await on({ live: false, ...shown }, async (page) => {
        await first?.(page)
        const sides = new Set<string>()
        for (const height of [900, 420, 300]) for (const width of [240, 264, 560]) {
          const what = `${where}, ${width}×${height}`
          await resize(page, width, height)
          // In the middle, or at the bottom where there is little room.
          await button(page).evaluate((button, block) => button.scrollIntoView({ block }), height > 420 ? 'center' as const : 'end' as const)
          const around = (): Promise<unknown> => page.locator('[data-layer]:not([inert]) .scroll').evaluate((list) => [list.scrollTop, list.scrollHeight, ...[...list.querySelectorAll('.card, .pop')].map((one) => one.getBoundingClientRect().top)])
          const before = await around()
          await button(page).click()
          const { box, own, cut } = await page.getByRole('menu').evaluate((menu) => ({
            box: menu.getBoundingClientRect().toJSON() as DOMRect,
            own: document.getElementById(menu.getAttribute('aria-labelledby')!)!.getBoundingClientRect().toJSON() as DOMRect,
            cut: [menu, ...menu.querySelectorAll('.cut')].filter((one) => one.scrollWidth > one.clientWidth || one.scrollHeight > one.clientHeight).length
          }))
          assert.ok(box.left >= 6 && box.right <= width - 6 && box.top >= 6 && box.bottom <= height - 6, `${what}: ${JSON.stringify(box)}`)
          const isUnder = own.bottom + box.height + 12 <= height
          assert.equal(Math.round(isUnder ? box.top - own.bottom : own.top - box.bottom), 6, `${what}: beside its button, ${isUnder ? 'under' : 'over'} it`)
          sides.add(isUnder ? 'under' : 'over')
          assert.deepEqual([cut, await around()], [0, before], what)
          await page.keyboard.press('Escape')
          assert.equal(await page.getByRole('menu').count(), 0, what)
        }
        assert.ok(sides.has('over') || ['under the only one', 'on its row in the settings'].includes(where), `${where}: ${[...sides]}`)
      })
    }
  })

  test('while a menu of the ways is open under the hosts, or on the card of one, no reading closes or moves it, nor the hosts, which are up to date once it closes', async () => {
    // One that comes before that card, which would move with it.
    for (const [scene, leaves, button] of [['three', 'linux-amd', adder], ['basic', 'basic', (page: Page) => more(page, 'stopped')]] as const) {
      await on({ scene, live: false, clock: true, height: 700 }, async (page) => {
        const all = await order(page)
        await button(page).evaluate((button) => button.scrollIntoView({ block: 'center' }))
        const now = async (): Promise<unknown[]> => [await placesOf(page, '.host, .add, [role=menu]'), await page.locator('[data-layer="overview"] .scroll').evaluate((list) => list.scrollTop), await hasFocus(way(page, 'Over SSH'))]
        await button(page).press('Enter')
        const before = await now()
        const steps: [string, () => Promise<unknown>][] = [
          ['more readings', () => read(page, 3)],
          ['a host that does not answer', () => alter(page, { online: false, status: 'offline', memory: null }, all[1])],
          ['one more', () => page.evaluate(() => window.fake.change((all) => [...all.slice(0, 1), { ...all[0]!, id: 'other', name: 'other', kind: 'remote' }, ...all.slice(1)]))],
          ['one that leaves', () => page.evaluate((id) => window.fake.change((all) => all.filter((one) => one.id !== id)), leaves)],
          ['Orca failing to say them', () => page.evaluate(() => window.fake.failList('it timed out'))]
        ]
        // Then only this computer is there, and the menu of a host goes with it.
        if (scene === 'three') steps.push(['the plugin starting again', () => page.evaluate(() => window.fake.startOver())])
        for (const [what, step] of steps) {
          await step()
          await later(page)
          assert.deepEqual(await now(), before, `${scene}: ${what}`)
        }
        if (scene === 'three') await page.evaluate(() => window.fake.list())
        await page.keyboard.press('Escape')
        await page.locator('.host[data-id="other"]').waitFor()
        assert.deepEqual((await order(page)).sort(), [...all.filter((id) => id !== leaves), 'other'].sort())
        await page.getByText('Other hosts cannot be read: it timed out').waitFor()
        // And with one of them chosen they go on behind its sheet, where they are in sight.
        await button(page).press('Enter')
        await way(page, 'Over SSH').press('Enter')
        await page.evaluate(() => window.fake.change((all) => all.filter(({ id }) => id !== 'other')))
        await page.locator('.host[data-id="other"]').waitFor({ state: 'detached' })
        assert.deepEqual(await layers(page), ['setup'])
      })
    }
  })

  test('the menu of a host goes with it, and as soon as there is nothing more to see of it: the focus goes to its name, or to the first there is, and nothing is left behind', async () => {
    const changes: Record<string, (page: Page) => Promise<void>> = {
      'it leaves': (page) => page.evaluate(() => window.fake.change((all) => all.filter(({ id }) => id !== 'basic'))),
      'it is read in full': readInFull,
      'it is read in full and has Windows': (page) => page.evaluate(() => window.fake.change((all) => all.map((one) => (one.id !== 'basic' ? one : { ...one, tier: 'full', basicSince: undefined, host: { ...one.host, platform: 'win32' } }))))
    }
    const after: [where: string, what: string, front: string, focus: string | null][] = [
      ['on the card of a host', 'it leaves', 'overview', OF_SEVERAL],
      ['on the card of a host', 'it is read in full', 'overview', 'Open ci-runner-07'],
      ['on its page', 'it leaves', 'overview', OF_SEVERAL],
      ['on its page', 'it is read in full', 'page', 'Back to all hosts'],
      ['on its row in the settings', 'it leaves', 'section', 'Back to the settings'],
      // Its row is still there, with something else to open.
      ['on its row in the settings', 'it is read in full', 'section', null],
      // Now with nothing: what is left of it is to call it something else.
      ['on its row in the settings', 'it is read in full and has Windows', 'section', 'Rename ci-runner-07']
    ]
    for (const [where, what, front, focus] of after) for (const byMouse of [false, true]) {
      const { shown, first, button } = OPENERS[where]!
      await on({ live: false, clock: true, ...shown }, async (page) => {
        await first?.(page)
        await (byMouse ? button(page).click() : button(page).press('Enter'))
        await way(page, 'Over SSH').waitFor()
        await changes[what]!(page)
        await page.getByRole('menu').waitFor({ state: 'detached' })
        const which = `${where}, ${what}`
        assert.deepEqual([await layers(page), await page.locator('.fitted').count()], [[front], 0], which)
        assert.equal(focus === null ? await hasFocus(button(page)) : await focused(page), focus ?? true, which)
        // Nothing waits for it to close: what comes afterwards is there, also if the host is back.
        await page.evaluate(() => window.fake.change((all) => [...all, { ...all[0]!, id: 'other', name: 'other', kind: 'remote' }]))
        if (front === 'overview') await page.locator('.host[data-id="other"]').waitFor()
        await page.locator('[data-layer]:not([inert])').getByRole('button', { name: front === 'section' ? 'Back to the settings' : 'Options' }).click()
        assert.equal(await (front === 'section' ? page.locator('[data-layer="settings"]:not([inert])') : page.getByRole('menu')).count(), 1)
      })
    }
  })

  test('a host that leaves with its menu open, and comes back, does not keep the others still', () =>
    on({ scene: 'basic', live: false, clock: 'stopped' }, async (page) => {
      await more(page, 'basic').press('Enter')
      await restart(page)
      assert.deepEqual([await page.getByRole('menu').count(), await order(page)], [0, ['local']])
      await page.clock.runFor(1_500)
      await more(page, 'basic').waitFor()
      assert.equal(await page.getByRole('menu').count(), 0)
      await page.evaluate(() => window.fake.change((all) => all.filter(({ id }) => id !== 'stopped')))
      await page.clock.runFor(1_500)
      assert.equal(await page.locator('.host[data-id="stopped"]').count(), 0)
    }))

  test('a menu closes when a sheet comes back over it by itself, with its host', () =>
    on({ scene: 'basic', live: false, clock: 'stopped' }, async (page) => {
      await seeMore(page)
      await restart(page)
      assert.deepEqual(await layers(page), ['overview'])
      await press(page, 'Options')
      assert.equal(await page.getByRole('menu').count(), 1)
      await page.clock.runFor(1_500)
      assert.deepEqual([await layers(page), await page.getByRole('menu').count(), await focused(page)], [['add'], 0, 'Close'])
    }))

  test('and when what was open the last time comes by itself, which has then the focus that the menu had', () =>
    on(starting(1, { panel: { host: 'linux-amd', part: 'cpu' } }), async (page) => {
      await press(page, 'Options')
      assert.equal(await page.getByRole('menu').count(), 1)
      await page.clock.runFor(8_000)
      await sheet(page).waitFor()
      assert.deepEqual([await layers(page), await page.getByRole('menu').count(), await focused(page)], [['part'], 0, 'Close'])
    }))

  test('Escape closes a menu, and only that, after its edge has been pressed, and the arrows go through it', () =>
    on({ ...at('basic'), scene: 'basic', live: false }, async (page) => {
      const options = page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' })
      for (const [button, first] of [[options, 'Rename'], [OPENERS['on its page']!.button(page), 'Over SSH']] as const) for (const byMouse of [true, false]) {
        await (byMouse ? button.click() : button.press('Enter'))
        const { x, y } = (await page.getByRole('menu').boundingBox())!
        // Not at its corner, which is round.
        await page.mouse.click(x + 90, y + 3)
        assert.equal(await page.getByRole('menu').count(), 1)
        await page.keyboard.press('ArrowDown')
        assert.equal(await hasFocus(page.getByRole('menuitem', { name: new RegExp(`^${first}`) })), true)
        await page.keyboard.press('Escape')
        assert.deepEqual([await page.getByRole('menu').count(), await layers(page), await hasFocus(button)], [0, ['page'], true], first)
      }
    }))

  test('the menu on the card of a host is not the card: pressing or dragging it neither opens the host nor lifts it, and what it opens gives the focus back', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      const host = page.locator('.host[data-id="basic"]')
      const back = (): Promise<string> => host.evaluate((card) => getComputedStyle(card).backgroundColor)
      await page.mouse.move(1, 1)
      const rest = await back()
      await more(page, 'basic').click()
      const { x, y } = (await page.getByRole('menu').boundingBox())!
      await page.mouse.click(x + 90, y + 3)
      assert.deepEqual([await layers(page), await page.getByRole('menu').count(), await back()], [['overview'], 1, rest], 'its edge does nothing')
      const item = (await way(page, 'Over SSH').boundingBox())!
      await page.mouse.move(item.x + 20, item.y + 10)
      await page.mouse.down()
      await page.mouse.move(item.x + 90, item.y + 14, { steps: 6 })
      assert.deepEqual([await page.locator('.lifted').count(), await back()], [0, rest])
      await page.mouse.up()
      await setup(page).waitFor()
      assert.deepEqual(await layers(page), ['setup'])
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual([await layers(page), await hasFocus(more(page, 'basic'))], [['overview'], true])
      // Opened with the mouse, Escape closes it and not what it is on.
      await host.locator('.who').click()
      const button = OPENERS['on its page']!.button(page)
      await button.click()
      await page.keyboard.press('Escape')
      assert.deepEqual([await page.getByRole('menu').count(), await layers(page)], [0, ['page']])
      // And a press anywhere else closes it, and does nothing else.
      await button.click()
      await page.locator('[data-layer="page"] [data-part="cpu"]').click()
      assert.deepEqual([await page.getByRole('menu').count(), await layers(page)], [0, ['page']])
    }))

  test('one that is set up from the settings keeps the focus on its row, which goes then straight to how it is connected to', () =>
    on({ scene: 'basic', live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      const row = OPENERS['on its row in the settings']!.button(page)
      await row.press('Enter')
      await way(page, 'Over SSH').press('Enter')
      await tryName(page, 'ci-07')
      await pressSetup(page, 'Save')
      await setup(page).waitFor({ state: 'detached' })
      await row.filter({ hasText: 'Connecting' }).waitFor()
      assert.deepEqual([await layers(page), await hasFocus(row), await row.getAttribute('aria-haspopup')], [['section'], true, null])
      await row.press('Enter')
      await setup(page).getByRole('heading', { name: 'Connecting over SSH' }).waitFor()
    }))

  /** Everything that a sheet can have. */
  const SHEETS: Record<string, { shown?: Shown; open: (page: Page) => Promise<unknown> }> = {
    'a new host': { open: (page) => add(page) },
    'a new host with all of it wrong': {
      open: async (page) => {
        await add(page)
        for (const [name, text] of [['Address', 'a b'], ['Username', 'a b'], ['Port', '0'], ['Key file', 'key']] as const) await fieldOf(page, name).fill(text)
        await fieldOf(page, 'Name').focus()
        await setup(page).locator('.wrong').nth(3).waitFor()
      }
    },
    'the names of the configuration': { shown: at('linux-amd'), open: connect },
    'no names': { shown: { aliases: [] }, open: async (page) => (await add(page), await showTab(page, 'From SSH config')) },
    'one that is connected': { shown: { ...at('linux-amd'), scene: 'ssh' }, open: openSetup },
    'one that fails': { shown: { ...at('server'), scene: 'ssh' }, open: openSetup },
    ...Object.fromEntries((['same', 'wsl', 'other', 'trying', 'denied', 'no-answer'] as const).map((ssh) => [`a test that is ${ssh}`, {
      shown: { ...at('linux-amd'), ssh },
      open: async (page: Page) => {
        await connect(page)
        await tryName(page)
        await setup(page).locator('.said').waitFor()
        const explains = setup(page).getByRole('button', { name: 'More', exact: true })
        if (await explains.count()) await explains.click()
      }
    }])),
    'how to add one with Orca': { open: (page) => add(page, 'With Orca') },
    'how to see more with the plugin': { shown: { scene: 'basic' }, open: (page) => seeMore(page) }
  }

  test('a sheet is as tall as what it has, up to where the header stays in sight: then it scrolls, down to its last button', async () => {
    for (const [what, { shown, open }] of Object.entries(SHEETS)) {
      await on({ live: false, ...shown }, async (page) => {
        await open(page)
        const layer = page.locator('.fitted')
        const tall = new Set<boolean>()
        for (const height of [900, 430, 420, 300]) for (const width of [240, 264, 406, 560]) {
          const where = `${what}, ${width}×${height}`
          await resize(page, width, height)
          const { top, bottom, over, room, wide, from, to } = await layer.evaluate((sheet) => {
            const [list, box] = [sheet.querySelector('.scroll')!, sheet.getBoundingClientRect()]
            list.scrollTop = 0
            const last = Math.max(...[...list.querySelectorAll('.card, .act, .server')].map((one) => one.getBoundingClientRect().bottom))
            const button = [...sheet.querySelectorAll('button')].at(-1)!
            button.scrollIntoView({ block: 'nearest' })
            const { top: from, bottom: to } = button.getBoundingClientRect()
            return { top: box.top, bottom: box.bottom, over: list.scrollHeight - list.clientHeight, room: box.bottom - last, wide: sheet.scrollWidth - sheet.clientWidth, from, to }
          })
          const least = height > 420 ? 58 : 10
          assert.ok(top >= least && bottom === height, `${where}: from ${top} to ${bottom}`)
          if (top > least + 1) assert.ok(over <= 1 && Math.abs(room - 14) <= 1, `${where}: it has ${over} px more, and ${room} px under all of it`)
          tall.add(top > least + 1)
          assert.ok(wide === 0 && from >= top && to <= height, `${where}: ${wide} px wider, and its last button from ${from} to ${to}`)
        }
        assert.ok(tall.has(true), `${what} is never lower than there is room for`)
      })
    }
  })

  /** Has what moves from now on stay where it begins, to be looked at anywhere of its way (`moveTo`). */
  const holdMoves = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const { animate } = Element.prototype
      Element.prototype.animate = function (...how) {
        const move = animate.apply(this, how)
        move.pause()
        return move
      }
    })
  const moveTo = (page: Page, part: number): Promise<void> => page.evaluate((part) => document.getAnimations().forEach((move) => (move.currentTime = part * Number(move.effect!.getComputedTiming().duration))), part)
  /** What changes in a sheet that is open, and what is under that and stays where it is. */
  const CHANGES: Record<string, { shown?: Shown; first: (page: Page) => Promise<unknown>; act: (page: Page) => Promise<unknown>; stays?: string }> = {
    'from a new host to the names': { first: (page) => add(page), act: (page) => showTab(page, 'From SSH config'), stays: '.form > .act, .keys' },
    'and back': { first: async (page) => (await add(page), await showTab(page, 'From SSH config')), act: (page) => showTab(page, 'New host'), stays: '.form > .act, .keys' },
    'something wrong': { first: async (page) => (await add(page), await fieldOf(page, 'Key file').fill('key')), act: (page) => page.keyboard.press('Tab'), stays: '#ssh-called, .form > .act' },
    'which is put right': { first: async (page) => (await add(page), await fieldOf(page, 'Key file').fill('key'), await page.keyboard.press('Tab'), await setup(page).locator('.wrong').waitFor()), act: (page) => fieldOf(page, 'Key file').fill('~/key'), stays: '#ssh-called, .form > .act' },
    'a test': { shown: at('linux-amd'), first: connect, act: (page) => tryName(page) },
    'what explains a problem': { shown: { ...at('linux-amd'), ssh: 'denied' }, first: async (page) => (await connect(page), await tryName(page), await setup(page).locator('.opens').waitFor()), act: (page) => press(page, 'More'), stays: '.again' },
    'one that is not saved': { shown: at('linux-amd'), first: async (page) => (await answers(page, 'fleet.saveSsh', { ok: false, why: 'untested' }), await connect(page), await tryName(page), await setup(page).locator('.said .main').waitFor()), act: (page) => pressSetup(page, 'Save') },
    'changing how one is connected to': { shown: { ...at('linux-amd'), scene: 'ssh' }, first: async (page) => (await openSetup(page), await setup(page).getByText('Over SSH: render').waitFor()), act: (page) => pressSetup(page, 'Change how it connects') },
    // With a clock of its own: the graphs behind move on with each bar of the time of day.
    'one that is read in full': { shown: { scene: 'basic', clock: true }, first: (page) => seeMore(page), act: readInFull },
    'from Orca to SSH': { first: (page) => add(page, 'With Orca'), act: (page) => press(page, 'Use SSH') },
    'from Orca to SSH, which has more than there is room for': { shown: { height: 480 }, first: (page) => add(page, 'With Orca'), act: (page) => press(page, 'Use SSH') }
  }

  test('what changes in a sheet takes it to its new height little by little, with no jump and no hole, and what is under that does not move', async () => {
    for (const [what, { shown, first, act, stays }] of Object.entries(CHANGES)) {
      await on({ live: false, height: 700, ...shown, calm: false }, async (page) => {
        await first(page)
        await settled(page)
        await drawn(page)
        const look = (): Promise<{ top: number; bottom: number; under: number[] }> =>
          page.locator('.fitted').evaluate((sheet, stays) => {
            const { top, bottom } = sheet.getBoundingClientRect()
            return { top, bottom, under: stays ? [...sheet.querySelectorAll(stays)].map((one) => Math.round(one.getBoundingClientRect().top * 10) / 10) : [] }
          }, stays)
        const before = await look()
        await holdMoves(page)
        await act(page)
        await page.waitForFunction(() => document.getAnimations().length > 0)
        // The answer to a test comes after what says that it is being tried.
        if (what === 'a test') await setup(page).getByRole('button', { name: 'Save' }).waitFor()
        await drawn(page)
        assert.equal(await page.evaluate(() => document.getAnimations().length), 1, `${what}: only that moves, and what is around it goes with it`)
        const way = []
        for (const part of [0, 0.05, 0.3, 0.7, 1]) {
          await moveTo(page, part)
          way.push(await look())
        }
        const [start, end] = [way[0]!, way.at(-1)!]
        assert.ok(Math.abs(start.top - before.top) < 1, `${what}: it was at ${before.top} and begins at ${start.top}`)
        assert.ok(Math.abs(end.top - before.top) > 5, `${what}: from ${before.top} to ${end.top}`)
        for (const [i, { top, bottom, under }] of way.entries()) {
          assert.equal(bottom, before.bottom, `${what}: nothing is seen under it`)
          assert.deepEqual(under, before.under, what)
          if (i) assert.ok((top - way[i - 1]!.top) * Math.sign(end.top - start.top) >= 0, `${what}: ${way.map(({ top }) => top)}`)
        }
        assert.ok(!stays || before.under.length > 0, what)
        // Once it is there it is as tall as what it has, and moves no more.
        await page.evaluate(() => document.getAnimations().forEach((move) => move.finish()))
        await drawn(page)
        assert.deepEqual([await look(), await page.evaluate(() => document.getAnimations().length)], [end, 0], what)
      })
    }
  })

  test('what changes in a sheet that is on its way goes on from there, with no jump', () =>
    on({ ...at('linux-amd'), live: false, height: 1_000, ssh: 'denied', calm: false }, async (page) => {
      const tall = (): Promise<number> => page.locator('.fitted').evaluate((sheet) => sheet.getBoundingClientRect().height)
      await connect(page)
      await answers(page, 'fleet.testSsh', 'late')
      await settled(page)
      const form = await tall()
      await holdMoves(page)
      await tryName(page)
      await moveTo(page, 0.1)
      await drawn(page)
      const first = await tall()
      assert.ok(first < form - 20, `${form} and ${first}`)
      // The answer, which is taller, before it has got there.
      await page.evaluate(() => window.answer())
      await setup(page).locator('.opens').waitFor()
      await drawn(page)
      assert.ok(Math.abs((await tall()) - first) < 1, `${first} and ${await tall()}`)
      // And what explains it, while that comes: once the first has ended there is still some of it to come.
      await setup(page).locator('.opens').evaluate((button: HTMLElement) => button.click())
      await page.waitForFunction(() => document.getAnimations().length === 2)
      await moveTo(page, 0.9)
      await drawn(page)
      const [second, more] = [await tall(), await setup(page).locator('.more').evaluate((more) => more.clientHeight)]
      await page.evaluate(() => document.getAnimations().find((move) => (move.effect as KeyframeEffect).target!.querySelector('.fit'))!.finish())
      await drawn(page)
      assert.ok(more > 60 && Math.abs((await tall()) - second) < 20, `${second} and ${await tall()}, with ${more} px more`)
    }))

  test('a sheet gets to its height also where a frame takes longer than all of its way', async () => {
    for (const what of ['from a new host to the names', 'a test', 'something wrong', 'one that is read in full', 'from Orca to SSH']) {
      const { shown, first, act } = CHANGES[what]!
      await on({ live: false, height: 700, ...shown, calm: false }, async (page) => {
        await first(page)
        await settled(page)
        await drawn(page)
        // Of what moves from now on no frame is drawn but the first.
        await page.evaluate(() => {
          const { animate } = Element.prototype
          Element.prototype.animate = function (frames, how) {
            return animate.call(this, frames, { ...(how as KeyframeAnimationOptions), duration: 0.1 })
          }
        })
        const [before] = await tops(page, '.fitted')
        await act(page)
        if (what === 'a test') await setup(page).getByRole('button', { name: 'Save' }).waitFor()
        await page.waitForFunction((before) => {
          const sheet = document.querySelector('.fitted')!
          const isThere = [...sheet.querySelectorAll('.fit')].every((part) => Math.abs(part.getBoundingClientRect().height - part.firstElementChild!.getBoundingClientRect().height) < 1)
          return isThere && Math.abs(sheet.getBoundingClientRect().top - before) > 5 && document.getAnimations().length === 0
        }, before!, { timeout: 10_000 })
      })
    }
  })

  test('in a low panel what comes of a test is in sight from the start, however far down its button was', () =>
    on({ ...at('linux-amd'), live: false, width: 264, height: 300, calm: false }, async (page) => {
      await connect(page)
      await setup(page).getByRole('radio', { name: 'render' }).click()
      await settled(page)
      const list = setup(page).locator('.scroll')
      await list.evaluate((list) => (list.scrollTop = list.scrollHeight))
      assert.ok((await list.evaluate((list) => list.scrollTop)) > 100)
      await answers(page, 'fleet.testSsh', 'late')
      await holdMoves(page)
      await pressSetup(page, 'Test the connection')
      const title = (await setup(page).getByRole('heading', { name: 'Connecting to render…' }).boundingBox())!
      assert.deepEqual([await list.evaluate((list) => list.scrollTop), title.y > 60 && title.y < 120], [0, true], String(title.y))
    }))

  test('with less motion asked for, a sheet is at once as tall as what it has', async () => {
    for (const what of ['from a new host to the names', 'one that is read in full', 'from Orca to SSH']) {
      const { shown, first, act } = CHANGES[what]!
      await on({ live: false, height: 700, ...shown }, async (page) => {
        await first(page)
        await drawn(page)
        const [before] = await tops(page, '.fitted')
        await noteMoves(page)
        await act(page)
        await page.waitForFunction((before) => Math.abs(document.querySelector('.fitted')!.getBoundingClientRect().top - before) > 5, before!)
        assert.deepEqual(await page.evaluate(() => window.moves), [], what)
      })
    }
  })

  test('what comes while a button of a sheet is being pressed waits until it is let go, and does not take it from under the pointer', async () => {
    for (const [calm, ends] of [[true, 'on it'], [false, 'out of it'], [true, 'pointercancel'], [false, 'pointercancel'], [false, 'blur']] as const) {
      await on({ ...at('linux-amd'), scene: 'three', ssh: 'denied', calm }, async (page) => {
        await connect(page)
        await answers(page, 'fleet.testSsh', 'late')
        await tryName(page)
        await setup(page).getByRole('heading', { name: 'Connecting to render…' }).waitFor()
        await settled(page)
        const button = setup(page).getByRole('button', { name: 'Close' })
        const before = (await button.boundingBox())!
        await page.mouse.move(before.x + 15, before.y + 15)
        await page.mouse.down()
        await page.evaluate(() => window.answer())
        await setup(page).getByRole('heading', { name: 'Access denied' }).waitFor()
        await drawn(page)
        assert.deepEqual(await button.boundingBox(), before)
        // A finger that goes on to scroll is let go without saying so, and so is one that is in another window by then.
        if (ends === 'pointercancel') await button.evaluate((button) => button.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true })))
        else if (ends === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        else {
          if (ends === 'out of it') await page.mouse.move(before.x - 60, before.y + 15)
          await page.mouse.up()
        }
        if (ends === 'on it') {
          await setup(page).waitFor({ state: 'detached' })
          assert.deepEqual(await layers(page), ['page'])
          return
        }
        await page.waitForFunction((y) => document.querySelector('.fitted')!.getBoundingClientRect().top < y - 100, before.y)
        await settled(page)
        assert.equal(await setup(page).locator('.scroll').evaluate((list) => list.scrollHeight - list.clientHeight <= 1), true)
      })
    }
  })

  test('nothing is lost as a sheet or the panel changes size: what is written, the focus, what is selected and how far down it is', () =>
    on({ scene: 'three', live: false, width: 406, height: 300 }, async (page) => {
      await add(page)
      const texts = ['server', 'me', '2222', '~/key', 'attic']
      for (const [i, name] of ['Address', 'Username', 'Port', 'Key file', 'Name'].entries()) await fieldOf(page, name).fill(texts[i]!)
      const list = setup(page).locator('.scroll')
      await fieldOf(page, 'Address').evaluate((field: HTMLInputElement) => (field.focus({ preventScroll: true }), field.setSelectionRange(1, 4)))
      await list.evaluate((list) => (list.scrollTop = 90))
      const now = async (): Promise<unknown[]> => [await written(page), await page.evaluate(() => { const { id, selectionStart, selectionEnd } = document.activeElement as HTMLInputElement; return [id, selectionStart, selectionEnd] }), await list.evaluate((list) => list.scrollTop)]
      const before = await now()
      assert.deepEqual(before.slice(1), [['ssh-address', 1, 4], 90])
      for (const [width, height] of [[264, 300], [560, 300], [240, 320], [351, 340], [406, 300]] as const) {
        await resize(page, width, height)
        assert.deepEqual(await now(), before, `${width}×${height}`)
      }
      // Where all of it fits there is nowhere to go down to.
      for (const [width, height] of [[406, 900], [264, 421], [406, 300]] as const) {
        await resize(page, width, height)
        assert.deepEqual((await now()).slice(0, 2), before.slice(0, 2), `${width}×${height}`)
      }
      // Nor with what comes in it.
      await list.evaluate((list) => (list.scrollTop = 40))
      await fieldOf(page, 'Address').evaluate((field: HTMLInputElement) => field.setSelectionRange(6, 6))
      await page.keyboard.type('%')
      await page.keyboard.press('Tab')
      await setup(page).locator('.wrong').waitFor()
      assert.deepEqual([await written(page), await page.evaluate(() => document.activeElement!.id), await list.evaluate((list) => list.scrollTop)], [['server%', ...texts.slice(1)], 'ssh-user', 40])
    }))

  test('the processes of a page are not asked for while the settings, or how to add a computer, cover it', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false, clock: true }, async (page) => {
      await card(page, 'processes').locator('.cut').first().waitFor()
      await pressSettings(page, 'Hosts')
      const before = await asked(page)
      await page.clock.runFor(20_000)
      await add(page, 'With Orca', 'section')
      await adding(page).waitFor()
      await page.clock.runFor(20_000)
      assert.equal(await asked(page), before)
      for (let i = 0; i < 3; i += 1) await page.keyboard.press('Escape')
      await page.clock.runFor(5_000)
      assert.ok((await asked(page)) > before)
    }))

  test('another computer can still be added while Orca fails to say its hosts again', () =>
    on({ scene: 'three', live: false }, async (page) => {
      await adder(page).waitFor()
      await page.evaluate(() => window.fake.failList('it timed out'))
      await page.getByText('Other hosts cannot be read: it timed out').waitFor()
      assert.equal(await adder(page).count(), 1)
      await page.evaluate(() => window.fake.failList(null))
      await page.getByText('Other hosts cannot be read').waitFor({ state: 'detached' })
      assert.equal(await adder(page).count(), 1)
    }))

  test('how to see more of a host closes while it is not there, and is not left to come back once something else is done', () =>
    on({ scene: 'basic', live: false, clock: 'stopped' }, async (page) => {
      await seeMore(page)
      await restart(page)
      assert.deepEqual(await layers(page), ['overview'])
      await page.clock.runFor(1_500)
      assert.deepEqual(await layers(page), ['add'])
      await restart(page)
      await page.locator('[data-id="local"] .who').press('Enter')
      await page.clock.runFor(1_500)
      assert.deepEqual(await layers(page), ['page'])
    }))

  test('until Orca says which hosts it has, no host is missing and there is nothing to add one', async () => {
    await on({ scene: 'three', live: false, clock: 'stopped' }, async (page) => {
      const close = async (): Promise<string[]> => {
        await page.keyboard.press('Escape')
        await adding(page).waitFor({ state: 'detached' })
        return page.evaluate(() => [String(document.activeElement!.getAttribute('aria-label')), String(document.activeElement!.closest('[data-layer]')?.getAttribute('data-layer'))])
      }
      await add(page, 'With Orca')
      await restart(page)
      assert.deepEqual([await layers(page), await adder(page).count()], [['add'], 0], 'what is open stays')
      assert.equal((await close())[1], 'overview')
      await page.clock.runFor(1_500)
      await add(page, 'With Orca')
      await restart(page)
      await page.clock.runFor(1_500)
      assert.deepEqual(await close(), ['Add a computer', 'overview'], 'the focus is where it was')
    })
    await on({ ...at('linux-amd'), scene: 'ssh', clock: true }, async (page) => {
      await openSetup(page)
      await setup(page).getByRole('heading', { name: 'Connected over SSH' }).waitFor()
      await page.evaluate(() => window.fake.startOver())
      // How it is connected to can still be taken away, but there is nothing to try a name for.
      await setup(page).getByRole('heading', { name: 'render', exact: true }).waitFor()
      await setup(page).getByRole('button', { name: 'Stop reading it over SSH' }).waitFor()
      assert.deepEqual([await setup(page).getByRole('button', { name: 'Change how it connects' }).count(), await setup(page).getByText(/any more/).count()], [0, 0])
      await pressSetup(page, 'Close')
      // Its page is on its way until it takes too long.
      await page.clock.runFor(10_000)
      await pressSettings(page, 'Hosts')
      const settings = page.locator('[data-layer="section"]')
      await settings.getByRole('button', { name: /gitea.*Read over SSH/ }).waitFor()
      await later(page)
      assert.equal(await settings.getByText('Not in Orca any more').count(), 0)
    })
  })

  test('a host that goes away while its name is chosen leaves something in the sheet, and what was written', async () => {
    await on({ ...at('linux-amd'), scene: 'ssh', clock: true }, async (page) => {
      await openSetup(page)
      await pressSetup(page, 'Change how it connects')
      await setup(page).getByRole('textbox').fill('gitea')
      await page.evaluate(() => window.fake.startOver())
      await setup(page).getByRole('heading', { name: 'Read over SSH' }).waitFor()
      await setup(page).getByRole('button', { name: 'Stop reading it over SSH' }).waitFor()
      assert.deepEqual([await asksName(page), await setup(page).getByRole('button', { name: 'Cancel' }).count()], [0, 0])
    })
    await on({ ...at('basic'), scene: 'ssh', clock: true }, async (page) => {
      await connect(page)
      await setup(page).getByRole('textbox').fill('ci-07')
      await page.evaluate(() => window.fake.startOver())
      await later(page)
      assert.deepEqual(await setup(page).getByRole('textbox').inputValue(), 'ci-07', 'it may be there again in a moment')
    })
    await on({ ...at('basic'), scene: 'ssh', clock: true }, async (page) => {
      await connect(page)
      await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => id !== 'basic')))
      await setup(page).getByRole('heading', { name: 'Not in Orca any more' }).waitFor()
      assert.deepEqual([await asksName(page), await setup(page).getByRole('button').count()], [0, 1], 'only the one that closes it')
    })
    // With what came of a test in sight, it goes by how it is connected to.
    for (const [ssh, said] of [['same', 'Here it is called render. Is it the same one?'], ['other', 'render in Orca']] as const) {
      await on({ ...at('linux-amd'), scene: 'three', ssh, live: false }, async (page) => {
        await connect(page)
        await tryName(page)
        await setup(page).locator('.said').waitFor()
        await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => id !== 'linux-amd')))
        await setup(page).getByText(said, { exact: true }).waitFor()
      })
    }
  })

  test('Escape before the answer to what was pressed closes the sheet, and nothing else closes when it comes', async () => {
    const leave = async (page: Page): Promise<void> => {
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      await page.evaluate(() => window.answer())
      await later(page)
    }
    await on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await connect(page)
      await tryName(page)
      await answers(page, 'fleet.saveSsh', 'late')
      await pressSetup(page, 'Save')
      await leave(page)
      assert.deepEqual(await layers(page), ['page'])
    })
    await on({ scene: 'ssh', live: false, clock: true }, async (page) => {
      await pressSettings(page, 'Hosts')
      const row = page.locator('[data-layer="section"]').getByRole('button', { name: /^old-nas/ })
      await row.click()
      await answers(page, 'fleet.removeSsh', 'late')
      await pressSetup(page, 'Remove this host')
      await leave(page)
      assert.deepEqual([await layers(page), await row.count()], [['section'], 0], 'which have what came of it')
    })
  })

  test('a host whose SSH fails says why, what to do and when it is tried again, or now', () =>
    on({ ...at('server'), scene: 'ssh' }, async (page) => {
      const layer = page.locator('[data-layer="page"]')
      await layer.getByRole('heading', { name: 'Its key has changed' }).waitFor()
      await layer.getByText(/^Next try in \d+.min$/).waitFor()
      assert.equal(await layer.locator('[data-part="memory"]').count(), 1, 'with what Orca tells of it')
      await layer.getByRole('button', { name: 'Try again now' }).click()
      assert.deepEqual(await page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.retry').map(({ input }) => input)), [{ id: 'server' }])
      await layer.getByRole('button', { name: 'SSH connection' }).click()
      await setup(page).getByRole('heading', { name: 'Its key has changed' }).waitFor()
    }))

  test('what a terminal would tell is not on the page of the host, which leads to where the command is', () =>
    on({ ...at('linux-amd'), scene: 'ssh', live: false }, async (page) => {
      const layer = page.locator('[data-layer="page"]')
      await alter(page, { ssh: { problem: 'denied', retryAt: null } })
      await layer.getByRole('heading', { name: 'Access denied' }).waitFor()
      assert.equal(await seen(layer.locator('.said')), 'Access denied See SSH connection Try again now SSH connection')
      await layer.getByRole('button', { name: 'SSH connection' }).click()
      await setup(page).getByText('Try it in PowerShell, not in WSL').waitFor()
      assert.equal(await setup(page).locator('code').innerText(), 'ssh render')
    }))

  /** The problems that a terminal says more of. */
  const IN_TERMINAL = ['key-unknown', 'denied', 'key-denied', 'waiting', 'bad-config', 'bad-key', 'unclear'] as const
  /** The sheet of a host with this problem, until it says what that is. */
  async function openTrouble(page: Page, problem: (typeof IN_TERMINAL)[number], id: string): Promise<void> {
    await alter(page, { ssh: { problem, retryAt: null } }, id)
    await openSetup(page)
    await setup(page).locator('.said li').first().waitFor()
  }

  test('the sheet of a host that fails says what to look at before it is known how it connects, and nothing moves when the command comes', async () => {
    for (const [id, width, command] of [['linux-amd', 264, 'ssh render'], ['linux-amd', 406, 'ssh render'], ['ssh-1', 264, /^ssh -p 2222 -i .* git@192\.0\.2\.30$/]] as const) {
      await on({ ...at(id), scene: 'ssh', live: false, width, clock: true }, async (page) => {
        const places = (): Promise<number[][]> => placesOf(page, '[data-layer="setup"] :is(h1, .lead b, li, .opens, .act)')
        for (const problem of IN_TERMINAL) {
          await answers(page, 'fleet.ssh', 'late')
          await openTrouble(page, problem, id)
          await later(page)
          const [before, words] = [await places(), await seen(setup(page).locator('.said'))]
          assert.ok(!/terminal|PowerShell/.test(words.replace('Open Orca from that terminal', '')), `${problem}: ${words}`)
          assert.equal(await setup(page).getByRole('button', { name: 'Test it again' }).getAttribute('aria-disabled'), 'true', 'there is nothing to test yet')
          await page.evaluate(() => window.answer())
          const code = setup(page).locator('code')
          await code.waitFor()
          assert.match(await code.innerText(), typeof command === 'string' ? new RegExp(`^${command}$`) : command)
          assert.deepEqual(await places(), before, `${problem} at ${width}`)
          await setup(page).getByText('Try it in PowerShell, not in WSL').waitFor()
          assert.equal(await setup(page).getByRole('button', { name: 'Test it again' }).getAttribute('aria-disabled'), 'false')
          // What does not fit in the room there was is whole on pointing at it.
          assert.ok(await code.evaluate((code: HTMLElement) => code.scrollWidth <= code.clientWidth || code.title === code.textContent), problem)
          await page.keyboard.press('Escape')
          await setup(page).waitFor({ state: 'detached' })
        }
        // One that comes at once, as they do now, is seen whole however long it is.
        await openTrouble(page, 'denied', id)
        await setup(page).locator('code').waitFor()
        assert.deepEqual(await cut(page, '[data-layer="setup"] code'), [])
      })
    }
  })

  test('and when it is never known it says so, with all that there is to look at', () =>
    on({ ...at('linux-amd'), scene: 'ssh', live: false, width: 264 }, async (page) => {
      await answers(page, 'fleet.ssh', 'never')
      for (const problem of IN_TERMINAL) {
        await openTrouble(page, problem, 'linux-amd')
        await setup(page).getByText('Orca did not say how it connects', { exact: true }).waitFor()
        assert.deepEqual([await setup(page).locator('code').count(), await setup(page).getByText('Try it in').count()], [0, 0], problem)
        const more = setup(page).getByRole('button', { name: 'More', exact: true })
        await more.click()
        assert.ok(await setup(page).locator('.more .prose').first().isVisible(), problem)
        await fits(page, 'setup', problem)
        await resize(page, 264)
        await page.keyboard.press('Escape')
        await setup(page).waitFor({ state: 'detached' })
      }
    }))

  test('what is wrong with a host is read in the settings at any width, before its name: the key that has changed always whole, and the rest at least on pointing', () =>
    on({ scene: 'ssh', live: false }, async (page) => {
      /** Has a host with this name for each of them. */
      const giveAll = async (panel: Page | Frame, name: string): Promise<void> => {
        await panel.evaluate(([problems, name]) => window.fake.change((all) => problems.map((problem, i) => ({ ...all[1]!, id: `${name}-${i}`, name, ssh: { problem, retryAt: null } }))), [PROBLEMS, name] as const)
        await panel.locator('.hosts li b', { hasText: name }).nth(PROBLEMS.length - 1).waitFor()
      }
      await pressSettings(page, 'Hosts')
      await giveAll(page, 'ci-runner-07')
      await fits(page, 'section')
      // The width of a frame can be changed and looked at with nothing in between.
      const frame = await framed(page)
      await pressSettings(frame, 'Hosts')
      for (const name of ['ci-runner-07', 'M'.repeat(64)]) {
        await giveAll(frame, name)
        const wrong = await page.locator('iframe').evaluate((iframe: HTMLIFrameElement) => {
          const wrong: string[] = []
          for (let width = 256; width <= 560; width += 1) {
            iframe.style.width = `${width}px`
            for (const row of iframe.contentDocument!.querySelectorAll<HTMLElement>('.hosts li')) {
              const [name, how] = [row.querySelector<HTMLElement>('b')!, row.querySelector<HTMLElement>('small')!]
              const said = how.querySelector<HTMLElement>('.cut')!
              const isCut = said.scrollWidth > said.clientWidth
              if (row.offsetHeight !== 32 || row.scrollWidth > row.clientWidth) wrong.push(`${width}: ${said.innerText} sticks out`)
              if (isCut && how.matches('.red')) wrong.push(`${width}: ${said.innerText} is cut`)
              if (isCut && name.offsetWidth > 45) wrong.push(`${width}: ${said.innerText} is cut beside ${name.offsetWidth} px of name`)
              if (name.offsetWidth < Math.min(20, name.scrollWidth)) wrong.push(`${width}: nothing is left of the name beside ${said.innerText}`)
            }
          }
          return wrong
        })
        assert.deepEqual(wrong, [], name)
      }
    }))

  test('each host of the settings has an icon and a word for how it is read, and all of it for whoever points at them or cannot see them', () =>
    on({ scene: 'ssh', live: false, width: 264 }, async (page) => {
      await pressSettings(page, 'Hosts')
      const list = page.locator('[data-layer="section"] .hosts')
      await list.getByText('old-nas').waitFor()
      const rows = await list.locator('li').evaluateAll((all) => all.map((row) => {
        const how = row.querySelector('small')!
        const [icon, word, hint] = [how.querySelector('.icon')!, how.querySelector<HTMLElement>('.cut')!, how.querySelector<HTMLElement>('.iconed')!]
        return {
          said: `${row.querySelector('b')!.textContent}: ${icon.classList[1]} ${word.firstChild!.textContent}`,
          why: [hint.title, how.querySelector('.spoken')?.textContent ?? ''],
          whole: word.scrollWidth <= word.clientWidth,
          red: getComputedStyle(how).color === getComputedStyle(row).color ? 'as the text' : getComputedStyle(icon).color === getComputedStyle(word).color,
          opens: row.querySelector('button.one') !== null
        }
      }))
      const [own, ssh, , , , plugin] = rows
      assert.deepEqual([rows.length, own!.said, ssh!.said, plugin!.said], [10, 'Windows: host This computer', 'render-box: terminal SSH', 'tower-nvidia: plug Plugin'])
      assert.deepEqual([own, ssh, plugin].map((row) => row!.why), [['This computer', ''], ['Read over SSH', '. Read over SSH'], ['Read through its plugin', '. Read through its plugin']])
      assert.ok(rows.every(({ whole, red }) => whole && red === true), 'and is whole at 264 px, with its icon in the colour of the word')
      assert.deepEqual(rows.filter(({ opens }) => !opens).map(({ said }) => said), ['Windows: host This computer', 'tower-nvidia: plug Plugin'], 'which have nothing to do with SSH')
      await seeMore(page, list.getByRole('button', { name: /^ci-runner-07/ }))
      await adding(page).getByRole('heading', { name: 'More stats of ci-runner-07' }).waitFor()
      await page.keyboard.press('Escape')
      await list.getByRole('button', { name: /^db-02/ }).press('Enter')
      await setup(page).getByRole('heading', { name: 'Its key has changed' }).waitFor()
    }))

  test('a host that Orca does not have any more is in the settings, and can be removed', () =>
    on({ scene: 'ssh', live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      const row = page.locator('[data-layer="section"]').getByRole('button', { name: /^old-nas/ })
      await row.click()
      await setup(page).getByRole('heading', { name: 'Not in Orca any more' }).waitFor()
      assert.equal(await setup(page).getByRole('button', { name: /name|Test/ }).count(), 0, 'nothing else can be done with it')
      await pressSetup(page, 'Remove this host')
      await setup(page).waitFor({ state: 'detached' })
      await row.waitFor({ state: 'detached' })
      assert.deepEqual((await sshAsked(page)).filter(({ name }) => name === 'fleet.removeSsh'), [{ name: 'fleet.removeSsh', input: { id: 'gone' } }])
    }))

  test('that a host may be one that Orca has now is asked, and the person says it', async () => {
    await on({ ...at('ssh-1'), scene: 'ssh' }, async (page) => {
      const layer = page.locator('[data-layer="page"]')
      await layer.getByRole('heading', { name: 'It may be db-02' }).waitFor()
      assert.equal((await sshAsked(page)).length, 0, 'nothing is done by itself')
      await layer.getByRole('button', { name: 'They are the same one' }).click()
      // It is the paired one now, with the name that it had here.
      await layer.locator('.names > p', { hasText: / · db-02 in Orca$/ }).waitFor()
      assert.deepEqual([await layer.getAttribute('aria-label'), (await saved(page)).page], ['gitea', 'server'])
      assert.deepEqual(await sshAsked(page), [{ name: 'fleet.joinSsh', input: { id: 'ssh-1' } }])
      await page.keyboard.press('Escape')
      await layer.waitFor({ state: 'detached' })
      assert.equal(await page.locator('.host[data-id="ssh-1"]').count(), 0)
    })
    await on({ ...at('ssh-1'), scene: 'ssh' }, async (page) => {
      const layer = page.locator('[data-layer="page"]')
      await answers(page, 'fleet.joinSsh', { ok: false })
      await layer.getByRole('button', { name: 'They are the same one' }).click()
      await layer.locator('h1', { hasText: 'gitea' }).waitFor()
      await layer.getByRole('heading', { name: 'It may be db-02' }).waitFor()
      assert.equal((await saved(page)).page, 'ssh-1', 'it could not be done')
    })
  })

  test('a test that does not count any more, as after the plugin starts again, has to be done again', () =>
    on({ ...at('linux-amd'), scene: 'three' }, async (page) => {
      await connect(page)
      await tryName(page)
      await answers(page, 'fleet.saveSsh', { ok: false, why: 'untested' })
      await pressSetup(page, 'Save')
      await setup(page).getByText('Test it again before saving it.').waitFor()
      await setup(page).getByRole('button', { name: 'Test it again' }).waitFor()
      assert.deepEqual(await layers(page), ['setup'])
    }))

  test('a worker that does not know about SSH, or does not answer, leaves the rest working', () =>
    on({ ...at('linux-amd'), scene: 'three' }, async (page) => {
      for (const name of ['fleet.ssh', 'fleet.testSsh']) await answers(page, name, 'never')
      await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'SSH connection' }).click()
      await setup(page).locator('.segments').waitFor()
      await showTab(page, 'From SSH config')
      await setup(page).getByText('Orca did not give the names').waitFor()
      await showTab(page, 'New host')
      await fieldOf(page, 'Address').fill('render')
      await pressSetup(page, 'Test the connection')
      await setup(page).getByText('Orca did not answer').waitFor()
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['page'])
    }))

  test('a card is dragged to another place, the others make room and nothing opens', () =>
    on({ scene: 'macs', live: false, calm: false }, async (page) => {
      assert.deepEqual(await order(page), ['local', 'mac-intel', 'basic-mac'])
      const from = (await page.locator('[data-id="local"]').boundingBox())!
      const to = (await page.locator('[data-id="basic-mac"]').boundingBox())!
      await page.mouse.move(from.x + 90, from.y + 45)
      await page.mouse.down()
      await page.mouse.move(from.x + 90, from.y + 70, { steps: 3 })
      await page.mouse.move(from.x + 90, to.y + 100, { steps: 8 })
      assert.match((await page.locator('[data-moves="mac-intel"]').getAttribute('style'))!, /translateY\(-\d/)
      await page.mouse.up()
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      assert.deepEqual(await order(page), ['mac-intel', 'basic-mac', 'local'])
      assert.deepEqual((await saved(page)).order, ['mac-intel', 'basic-mac', 'local'])
      assert.deepEqual(await layers(page), ['overview'])
      assert.equal(await page.locator('.computer[style*="transform"]').count(), 0)
      // And a plain press after it still opens.
      await page.locator('[data-id="mac-intel"] .how').click()
      await page.locator('[data-layer="page"]').waitFor()
    }))

  test('Escape puts a dragged card back', () =>
    on({ live: false, calm: false }, async (page) => {
      const box = (await page.locator('[data-id="local"]').boundingBox())!
      await page.mouse.move(box.x + 90, box.y + 45)
      await page.mouse.down()
      await page.mouse.move(box.x + 90, box.y + 420, { steps: 8 })
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      await page.mouse.up()
      assert.deepEqual(await order(page), ['local', 'wsl', 'linux-amd'])
      assert.deepEqual(await layers(page), ['overview'])
    }))

  test('Alt and the arrows move a card, keep the focus on it and say where it is', () =>
    on({ scene: 'macs', live: false, calm: false }, async (page) => {
      await page.locator('[data-id="local"] .who').focus()
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await order(page), ['mac-intel', 'local', 'basic-mac'])
      assert.equal(await focused(page), 'Open Anas-MacBook')
      await page.getByRole('status').getByText('Anas-MacBook, position 2 of 3').waitFor()
      await page.keyboard.press('Alt+ArrowDown')
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await order(page), ['mac-intel', 'basic-mac', 'local'], 'the last one stays the last')
      await page.reload()
      assert.deepEqual(await order(page), ['mac-intel', 'basic-mac', 'local'], 'and that is kept')
    }))

  test('the options have what is done with all the readings and with this host, each with its icon', () =>
    on({ ...at('linux-amd'), scene: 'ssh', clock: true }, async (page) => {
      const grey = await ink(page.locator('[data-layer="page"] .muted'))
      /** Each option: its text, its icon, and what a screen reader says of it if that is not the text. */
      const options = async (): Promise<string[]> => {
        await page.locator('[data-layer]:not([inert])').getByRole('button', { name: 'Options' }).click()
        const all = page.getByRole('menu').locator('button')
        // Each has an icon before it, and their texts start at the same place.
        assert.equal(new Set(await all.locator('.text').evaluateAll((texts) => texts.map((text) => text.getBoundingClientRect().left))).size, 1)
        const icons = await all.locator('.icon').evaluateAll((icons) => icons.map((icon) => [getComputedStyle(icon).color, icon.childElementCount > 0]))
        assert.deepEqual(new Set(icons.map(String)), new Set([`${grey},true`]), 'in grey')
        return all.evaluateAll((all) => all.map((one) => [(one as HTMLElement).innerText.trim(), one.querySelector('.icon')?.classList[1], one.getAttribute('aria-label'), one.getAttribute('aria-checked')].filter((said) => said !== null).join(', ')))
      }
      assert.deepEqual(await options(), ['Rename, pencil', 'Pause, pause, Pause the readings', 'SSH connection, terminal', 'Settings, system'])
      await page.getByRole('menuitem', { name: 'Pause the readings' }).click()
      await page.locator('[data-layer="page"] .names').getByText('Paused · Strained').waitFor()
      assert.deepEqual(await options(), ['Rename, pencil', 'Resume, play, Resume the readings, which are paused', 'SSH connection, terminal', 'Settings, system'])
      await page.getByRole('menuitem', { name: 'Resume the readings' }).click()
      await page.locator('[data-layer="page"] .names').getByText('Paused').waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.deepEqual(await options(), ['Pause, pause, Pause the readings', 'Settings, system'])
    }))

  /** The name of a host while it is written, on its page or in the settings. */
  const naming = (page: Page | Frame, layer: 'page' | 'section' = 'page'): Locator => page.locator(`[data-layer="${layer}"]`).getByRole('textbox', { name: 'Name', exact: true })
  const title = (page: Page): Promise<string> => page.locator('[data-layer="page"] h1').innerText()
  /** Has the name of a host written: with its option, or in the settings with its pencil. */
  async function startNaming(page: Page | Frame): Promise<void> {
    await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
    await page.getByRole('menuitem', { name: 'Rename', exact: true }).click()
    await naming(page).waitFor()
  }
  /** Until the page of a host has this name, and no more than that. */
  const isCalled = (page: Page | Frame, name: string): Promise<void> => page.locator('[data-layer="page"] h1').getByText(name, { exact: true }).waitFor()
  /** Writes another over the one there is, and has it kept. */
  async function renameTo(page: Page, name: string, shows = name): Promise<void> {
    await startNaming(page)
    await naming(page).fill(name)
    await page.keyboard.press('Enter')
    await isCalled(page, shows)
  }
  /** Changes something of a host as the worker says it. */
  const alter = (page: Page, over: Partial<MachineView>, id = 'linux-amd'): Promise<void> => page.evaluate(([over, id]) => window.fake.change((all) => all.map((one) => (one.id === id ? { ...one, ...over } : one))), [over, id] as const)
  const pencil = (page: Page | Frame, name: string): Locator => page.locator('[data-layer="section"]').getByRole('button', { name: `Rename ${name}`, exact: true })
  /** What the worker has been asked to call each host. */
  const renames = (page: Page | Frame): Promise<unknown[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.rename').map(({ input }) => input))
  /** The names in the list of hosts of the settings. */
  const listed = (page: Page): Promise<string[]> => page.locator('[data-layer="section"] .hosts b').allInnerTexts()
  /** All that a screen reader hears of the hosts, in sight or not, but for the name of the logo of each system. */
  const heard = (page: Page): Promise<string> => page.evaluate(() => {
    const labels = [...document.querySelectorAll('[aria-label]:not(.system-icon)')].map((one) => one.getAttribute('aria-label'))
    const words = [...document.querySelectorAll('.host, .names')].map((one) => {
      const copy = one.cloneNode(true) as Element
      copy.querySelectorAll('.system-icon').forEach((icon) => icon.remove())
      return copy.textContent
    })
    return [...labels, ...words].join('\n')
  })

  test('a host is renamed on its page, where its name is, and is called so everywhere at once, with no reading in between', async () => {
    for (const [id, was, now] of [['local', 'Windows', 'My tower'], ['wsl', 'desk-wsl', 'Penguin'], ['linux-amd', 'render-box', 'Attic']] as const) {
      await on({ ...at(id), scene: 'three', clock: true }, async (page) => {
        // The worker keeps it, and no reading comes to say so.
        await answers(page, 'fleet.rename', { ok: true })
        await startNaming(page)
        const field = await naming(page).evaluate((input: HTMLInputElement) => [input === document.activeElement, input.value, input.value.slice(input.selectionStart!, input.selectionEnd!), input.placeholder])
        assert.deepEqual(field, [true, was, was, was], 'it is ready to be written over')
        await page.keyboard.type(`  ${now}\u200b `)
        assert.ok((await heard(page)).includes(was), 'until it is kept it is as it was')
        await page.keyboard.press('Enter')
        await isCalled(page, now)
        assert.equal(await naming(page).count(), 0)
        assert.equal(await focused(page), 'Options', 'the focus is where it was opened from')
        assert.equal(await page.locator('[data-layer="page"]').getAttribute('aria-label'), now)
        // Only of a paired one that goes by another name is it said which one it is in Orca, and of the WSL whose it is.
        const line = await page.locator('[data-layer="page"] .names > p').innerText()
        assert.equal(/ · (\S+) in Orca$/.exec(line)?.[1], id === 'local' ? undefined : was, line)
        await page.getByRole('button', { name: 'Host', exact: true }).click()
        const menu = await page.getByRole('menu').locator('[role^=menuitem]').allInnerTexts()
        assert.equal(menu.filter((text) => text.includes(now)).length, id === 'local' ? 2 : 1, 'in the menu of hosts')
        assert.ok(menu.every((text) => !text.includes(was)), String(menu))
        await page.keyboard.press('Escape')
        await card(page, 'cpu').locator('h2 button').first().click()
        assert.match((await sheet(page).getAttribute('aria-label'))!, new RegExp(`^CPU, ${now}`))
        for (const layer of ['part', 'page']) {
          await page.keyboard.press('Escape')
          await page.locator(`[data-layer="${layer}"]`).waitFor({ state: 'detached' })
        }
        await page.getByRole('button', { name: `Open ${now}`, exact: true }).waitFor()
        const all = await heard(page)
        assert.ok(all.includes(now) && !all.includes(was), `${was} in ${all}`)
        assert.deepEqual(await renames(page), [])
        assert.deepEqual([await order(page), await sshAsked(page)], [['local', 'wsl', 'linux-amd'], []], 'each in its place, and nothing is connected to')
      })
    }
  })

  test('Enter, the tick and going out of the field keep the name; Escape, the cross and the same one leave it as it was', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      const button = (name: string) => (): Promise<void> => page.locator('[data-layer="page"] .naming').getByRole('button', { name }).click()
      const key = (...keys: string[]) => async (): Promise<void> => { for (const one of keys) await page.keyboard.press(one) }
      const ways: [string, () => Promise<void>, boolean][] = [
        ['Enter', key('Enter'), true],
        ['the tick', button('Save'), true],
        ['a press elsewhere', () => page.locator('[data-layer="page"] .names > p').click(), true],
        ['Tab, past its buttons', key('Tab', 'Tab', 'Tab'), true],
        ['the tick with the keyboard', key('Tab', 'Enter'), true],
        ['Escape', key('Escape'), false],
        ['Escape on a button', key('Tab', 'Escape'), false],
        ['the cross', button('Cancel'), false],
        ['the cross with the keyboard', key('Tab', 'Tab', 'Space'), false]
      ]
      let is = 'render-box'
      const kept: string[] = []
      for (const [i, [way, act, keeps]] of ways.entries()) {
        await startNaming(page)
        await naming(page).fill(`Name ${i}`)
        await act()
        await naming(page).waitFor({ state: 'detached' })
        if (keeps) kept.push((is = `Name ${i}`))
        assert.deepEqual([await title(page), await layers(page)], [is, ['page']], way)
      }
      // As it is, or with nothing new to see, there is nothing to ask.
      for (const text of [is, ` ${is}  `, `${is}\u202e`]) {
        await startNaming(page)
        await naming(page).fill(text)
        await page.keyboard.press('Enter')
        await naming(page).waitFor({ state: 'detached' })
      }
      // With nothing it goes back to its own, which is what the field says then; and its own is no name.
      for (const text of ['', ' \u200b ', 'render-box']) {
        await renameTo(page, text, 'render-box')
        assert.ok(!/in Orca/.test(await page.locator('[data-layer="page"] .names > p').innerText()))
        await renameTo(page, 'Attic')
        kept.push('', 'Attic')
      }
      assert.deepEqual(await renames(page), kept.map((name) => ({ id: 'linux-amd', name })))
    }))

  test('a word that is accepted with Enter, as in Japanese or Chinese, or left with Escape, does not end the name', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await startNaming(page)
      await naming(page).fill('工作')
      const press = (key: string, isComposing: boolean): Promise<unknown> => naming(page).evaluate((field, init) => field.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })), { key, isComposing })
      for (const key of ['Enter', 'Escape']) await press(key, true)
      await later(page)
      assert.deepEqual([await naming(page).inputValue(), await layers(page), await renames(page)], ['工作', ['page'], []])
      await press('Enter', false)
      await isCalled(page, '工作')
    }))

  test('every host has a pencil in the settings, on or off, this computer and one that Orca does not have any more too', () =>
    on({ ...at('linux-amd'), scene: 'ssh', clock: true }, async (page) => {
      await pressSettings(page, 'Hosts')
      const old = page.locator('[data-layer="section"]').getByRole('button', { name: /^old-nas/ })
      await old.waitFor()
      const names = await listed(page)
      assert.deepEqual([names[0], names.at(-1), names.length], ['Windows', 'old-nas', 10])
      const grey = await ink(page.locator('[data-layer="section"] small'))
      assert.deepEqual(new Set(await page.locator('[data-layer="section"] .pen').evaluateAll((all) => all.map((one) => getComputedStyle(one).color))), new Set([grey]))
      for (const [i, name] of names.entries()) {
        await pencil(page, name).press('Enter')
        assert.deepEqual(await naming(page, 'section').evaluate((input: HTMLInputElement) => [input === document.activeElement, input.value]), [true, name])
        await page.keyboard.type(`Host ${i}`)
        await page.keyboard.press('Enter')
        await pencil(page, `Host ${i}`).waitFor()
        await drawn(page)
        assert.equal(await focused(page), `Rename Host ${i}`, 'the focus is where it was')
      }
      assert.deepEqual(await listed(page), names.map((_, i) => `Host ${i}`))
      // Escape is of the field first, and then of where it is.
      await pencil(page, 'Host 3').press('Enter')
      await page.keyboard.type('x')
      await page.keyboard.press('Escape')
      await pencil(page, 'Host 3').waitFor()
      for (const behind of ['section', 'settings', 'page']) {
        assert.deepEqual(await layers(page), [behind])
        if (behind !== 'page') await page.keyboard.press('Escape')
      }
      await isCalled(page, 'Host 1')
      assert.deepEqual((await sshAsked(page)).map(({ name }) => name), ['fleet.ssh'], 'and nothing is connected to')
    }))

  test('a name that Orca does not keep is still there to be tried again, and that is said', async () => {
    for (const how of ['refused', 'unknown'] as const) {
      await on({ ...at('linux-amd'), scene: 'three', live: false, refuses: how === 'refused' }, async (page) => {
        // As a worker of an earlier version, which does not know what it is asked.
        if (how === 'unknown') await answers(page, 'fleet.rename', 'never')
        await startNaming(page)
        const places = (): Promise<number[][]> => placesOf(page, '.page > .head, .page > .head .system-icon, .page .naming input, .page [data-part=cpu]')
        const before = await places()
        assert.equal(before.length, 4)
        await naming(page).fill('Attic')
        for (const act of [() => page.keyboard.press('Enter'), () => card(page, 'cpu').locator('h2').click({ position: { x: 60, y: 9 } })]) {
          await naming(page).focus()
          await act()
          await page.locator('[data-layer="page"]').getByRole('status').getByText('Orca did not save it').waitFor()
          assert.deepEqual([await naming(page).inputValue(), await places()], ['Attic', before], 'and nothing has moved')
          if (await sheet(page).count()) await page.keyboard.press('Escape')
        }
        await naming(page).fill('Attics')
        assert.equal(await page.getByText('Orca did not save it').count(), 0, 'nor of what is being written')
        await page.keyboard.press('Escape')
        assert.equal(await title(page), 'render-box')
        // In the settings each says it of itself, and stays while another is written.
        await pressSettings(page, 'Hosts')
        for (const name of ['render-box', 'desk-wsl']) await pencil(page, name).click()
        await naming(page, 'section').fill('Penguin')
        await pencil(page, 'render-box').click()
        await page.locator('[data-layer="section"] li', { has: page.getByText('Orca did not save it') }).waitFor()
        assert.deepEqual(await naming(page, 'section').evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value)), ['Penguin', 'render-box'])
      })
    }
  })

  test('a name that was not kept, and is written again after pressing something else, is kept on going out of it', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      const row = (id: string): Locator => page.locator(`[data-layer="section"] .hosts li[data-id="${id}"]`)
      const refused = (id: string): Promise<void> => row(id).getByText('Orca did not save it').waitFor()
      await answers(page, 'fleet.rename', { ok: false })
      await pressSettings(page, 'Hosts')
      await pencil(page, 'desk-wsl').click()
      await page.keyboard.type('Peng')
      await pencil(page, 'render-box').click()
      await refused('wsl')
      await page.keyboard.type('Att')
      // The tick of the other one, which leaves the focus where it is.
      await row('wsl').getByRole('button', { name: 'Save' }).click()
      await refused('linux-amd')
      await page.keyboard.type('ic')
      assert.deepEqual(await typed(page), [['Peng', 'Attic'], true])
      await answers(page, 'fleet.rename', { ok: true })
      await page.locator('[data-layer="section"] h1').click()
      await pencil(page, 'Attic').waitFor()
      // And with the other one kept by its tick, the focus is not taken back to where nobody is any more.
      await answers(page, 'fleet.rename', { ok: false })
      await pencil(page, 'Attic').click()
      await page.keyboard.type('Cellar')
      await answers(page, 'fleet.rename', { ok: true })
      await row('wsl').getByRole('button', { name: 'Save' }).click()
      await pencil(page, 'Cellar').waitFor()
      await pencil(page, 'Peng').waitFor()
      await drawn(page)
      assert.equal(await focused(page), 'BODY')
    }))

  test('a name is another one while the readings are paused too, and follows what is said of it later from somewhere else', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await pause(page)
      const figure = card(page, 'cpu').locator('.big').first()
      const before = await figure.innerText()
      await renameTo(page, 'Attic')
      assert.equal(await figure.innerText(), before, 'and nothing else is another')
      await pause(page)
      await isCalled(page, 'Attic')
      // Another window gives it another, and then takes it out.
      await alter(page, { called: 'Cellar' })
      await isCalled(page, 'Cellar')
      await alter(page, { called: undefined })
      await isCalled(page, 'render-box')
      // Also before anything is heard of the one that was given here.
      await pause(page)
      await renameTo(page, 'Attic')
      await alter(page, { called: undefined })
      await pause(page)
      await isCalled(page, 'render-box')
    }))

  test('what is being written is not touched by a reading, and what nobody has written is no name', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await startNaming(page)
      await page.keyboard.type('Att')
      await alter(page, { name: 'render-2' })
      await later(page)
      await page.keyboard.type('ic')
      assert.deepEqual(await naming(page).evaluate((input: HTMLInputElement) => [input.value, input.placeholder]), ['Attic', 'render-2'])
      await page.keyboard.press('Escape')
      await startNaming(page)
      await alter(page, { name: 'render-3' })
      await page.locator('[data-layer="page"][aria-label="render-3"]').waitFor()
      await page.keyboard.press('Enter')
      await isCalled(page, 'render-3')
      assert.deepEqual(await renames(page), [])
    }))

  /** The hosts of the settings, by their ids. */
  const rowIds = (page: Page): Promise<string[]> => order(page, '[data-layer="section"] .hosts li')
  /** What is written in the fields that are open, wherever they are, and whether one has the focus. */
  const typed = (page: Page | Frame): Promise<[texts: string[], hasFocus: boolean]> => page.locator('.naming input').evaluateAll((all) => [all.map((input) => (input as HTMLInputElement).value), all.some((input) => input === document.activeElement)])

  test('half a name is not kept when it is its host or its page that goes, and not the person', async () => {
    for (const calm of [true, false]) {
      for (const what of ['leaves', 'startOver'] as const) {
        // Opened by the person, so what comes in front takes the focus as this goes.
        await on({ scene: 'three', clock: true, calm }, async (page) => {
          await page.locator('[data-id="linux-amd"] .who').click()
          await startNaming(page)
          await page.keyboard.type('Att')
          await page.evaluate((what) => (what === 'startOver' ? window.fake.startOver() : window.fake.change((all) => all.filter(({ id }) => id !== 'linux-amd'))), what)
          await naming(page).waitFor({ state: 'detached' })
          await later(page)
          assert.deepEqual(await renames(page), [], what)
        })
      }
    }
    // Who goes back has gone out of the field, and it is kept.
    await on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      await startNaming(page)
      await page.keyboard.type('Attic')
      await page.getByRole('button', { name: 'Back to all hosts' }).click()
      await page.getByRole('button', { name: 'Open Attic', exact: true }).waitFor()
      assert.deepEqual(await layers(page), ['overview'])
    })
  })

  test('the hosts of the settings stay where they are while a name is written, and take their place after that', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      // Until its first reading nobody knows that one that is new is the WSL of the first.
      await page.evaluate(() => window.fake.change(([own, wsl, other]) => [own!, other!, { ...wsl!, id: 'new', host: { ...wsl!.host, hostname: null, platform: null } }]))
      await pressSettings(page, 'Hosts')
      assert.deepEqual(await rowIds(page), ['local', 'linux-amd', 'new'])
      await pencil(page, 'desk-wsl').click()
      await page.keyboard.type('Peng')
      await page.evaluate(() => window.fake.change((all) => all.map((one) => (one.id === 'new' ? { ...one, host: { ...one.host, hostname: all[0]!.host.hostname, platform: 'linux' } } : one))))
      await later(page)
      assert.deepEqual([await rowIds(page), await typed(page), await renames(page)], [['local', 'linux-amd', 'new'], [['Peng'], true], []])
      // One that comes meanwhile goes after the one it follows, and one that leaves takes nothing else with it.
      await page.evaluate(() => window.fake.change((all) => [{ ...all[1]!, id: 'late', name: 'late' }, ...all.filter(({ id }) => id !== 'linux-amd')]))
      await later(page)
      assert.deepEqual([(await rowIds(page)).filter((id) => id !== 'late'), await typed(page), await renames(page)], [['local', 'new'], [['Peng'], true], []])
      await page.keyboard.type('uin')
      await page.keyboard.press('Enter')
      await pencil(page, 'Penguin').waitFor()
      const now = await rowIds(page)
      assert.equal(now.indexOf('new'), now.indexOf('local') + 1, String(now))
      await later(page)
      assert.equal(await focused(page), 'Rename Penguin')
    }))

  test('what the person does out of the panel, or the plugin starting again, neither keeps half a name nor closes it', async () => {
    for (const layer of ['page', 'section'] as const) {
      await on({ ...at('local'), scene: 'three', clock: true }, async (page) => {
        const frame = await framed(page)
        await frame.locator('[data-layer="page"] h1').waitFor()
        if (layer === 'page') await startNaming(frame)
        else {
          await pressSettings(frame, 'Hosts')
          await pencil(frame, 'Windows').click()
        }
        await page.keyboard.type('My')
        // Another window, or the rest of Orca.
        await page.locator('textarea').click()
        await later(page)
        assert.deepEqual([await page.evaluate(() => document.activeElement!.localName), (await typed(frame))[0], await renames(frame)], ['textarea', ['My'], []], layer)
        for (const what of ['startOver', 'list'] as const) {
          await frame.evaluate((what) => window.fake[what](), what)
          await later(page)
          assert.deepEqual([(await typed(frame))[0], await renames(frame)], [['My'], []], `${layer}, ${what}`)
        }
        // Back in the panel, a press anywhere but there is of the person.
        await (layer === 'page' ? frame.locator('[data-layer="page"] .head > .names').click({ position: { x: 5, y: 34 } }) : frame.locator('[data-layer="section"] h1').click())
        await (layer === 'page' ? isCalled(frame, 'My') : pencil(frame, 'My').waitFor())
        assert.deepEqual([(await typed(frame))[0], await renames(frame)], [[], [{ id: 'local', name: 'My' }]])
      })
    }
  })

  test('a field that has gone does not open by itself, and what comes of it late closes no other', async () => {
    // In the settings, as the plugin starts again.
    await on({ scene: 'three', clock: true }, async (page) => {
      await pressSettings(page, 'Hosts')
      await pencil(page, 'desk-wsl').click()
      await page.keyboard.type('Peng')
      await page.evaluate(() => window.fake.startOver())
      await naming(page, 'section').waitFor({ state: 'detached' })
      await page.evaluate(() => window.fake.list())
      await pencil(page, 'desk-wsl').waitFor()
      await later(page)
      assert.deepEqual([await typed(page), await renames(page)], [[[], false], []])
    })
    /** From the page of the WSL to that of its Windows. */
    const toWindows = async (page: Page): Promise<void> => {
      await page.locator('[data-layer="page"]').getByRole('button', { name: /, in Windows$/ }).click()
      await isCalled(page, 'Windows')
    }
    // On a page, when its name was not kept.
    await on({ ...at('wsl'), scene: 'three', live: false, refuses: true }, async (page) => {
      await startNaming(page)
      await page.keyboard.type('Penguin')
      await page.keyboard.press('Enter')
      await page.getByText('Orca did not save it').waitFor()
      await toWindows(page)
      await page.getByRole('button', { name: 'Host', exact: true }).click()
      await page.getByRole('menuitemcheckbox', { name: /desk-wsl/ }).click()
      await isCalled(page, 'desk-wsl')
      assert.deepEqual(await typed(page), [[], false])
    })
    // And there too, when the answer comes once another one is being written.
    await on({ ...at('wsl'), scene: 'three', clock: true }, async (page) => {
      await answers(page, 'fleet.rename', 'late')
      await startNaming(page)
      await page.keyboard.type('Penguin')
      await page.keyboard.press('Enter')
      await toWindows(page)
      await startNaming(page)
      await page.keyboard.type('My')
      await page.evaluate(() => window.answer())
      await later(page)
      assert.deepEqual([await typed(page), await renames(page)], [[['My'], true], [{ id: 'wsl', name: 'Penguin' }]])
      await page.keyboard.press('Escape')
      await isCalled(page, 'Windows')
    })
  })

  test('while a name is being saved there is nothing to leave: neither Escape nor the cross does anything', () =>
    on({ ...at('linux-amd'), scene: 'three', clock: true }, async (page) => {
      await answers(page, 'fleet.rename', 'late')
      await startNaming(page)
      await page.keyboard.type('Attic')
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"] .naming').getByRole('button', { name: 'Cancel' }).click()
      await later(page)
      assert.deepEqual([(await typed(page))[0], await layers(page)], [['Attic'], ['page']])
      await page.evaluate(() => window.answer())
      await isCalled(page, 'Attic')
    }))

  test('a name that is the same as the one in Orca is taken out as any other', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      await alter(page, { called: 'render-box' })
      await startNaming(page)
      await page.keyboard.press('Backspace')
      await page.keyboard.press('Enter')
      await naming(page).waitFor({ state: 'detached' })
      assert.deepEqual(await renames(page), [{ id: 'linux-amd', name: '' }])
    }))

  test('a name goes with a host that is taken out', () =>
    on({ scene: 'ssh', live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      await pencil(page, 'old-nas').click()
      await page.keyboard.type('Old one')
      await page.keyboard.press('Enter')
      await page.locator('[data-layer="section"]').getByRole('button', { name: /^Old one/ }).click()
      await pressSetup(page, 'Remove this host')
      await setup(page).waitFor({ state: 'detached' })
      await pencil(page, 'Old one').waitFor({ state: 'detached' })
    }))

  test('writing a name moves nothing at any width a sidebar may have, on the page or in the settings, and it fits', async () => {
    for (const layer of ['page', 'section'] as const) {
      await on({ ...at('linux-amd'), scene: 'ssh', live: false }, async (page) => {
        // In a frame, whose width can be changed and looked at with nothing in between.
        await page.setContent(`<iframe src="${ORIGIN}/" style="border:0;width:406px;height:900px"></iframe>`)
        const frame = page.frameLocator('iframe')
        await frame.locator('[data-layer="page"] h1').waitFor()
        await frame.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
        await frame.getByRole('menuitem', { name: layer === 'page' ? 'Rename' : 'Settings', exact: true }).click()
        if (layer === 'page') await frame.getByRole('textbox', { name: 'Name' }).press('Escape')
        else {
          await frame.getByRole('button', { name: /^Hosts/ }).click()
          await frame.locator('[data-id="gone"]').waitFor()
        }
        /** At each width: where all that is not the field begins and how tall it is, and what sticks out or has no room. */
        const look = (): Promise<{ places: string[]; wrong: string[] }> => page.locator('iframe').evaluate((iframe: HTMLIFrameElement, layer) => {
          const [places, wrong]: [string[], string[]] = [[], []]
          const within = iframe.contentDocument!
          for (let width = 256; width <= 560; width += 1) {
            iframe.style.width = `${width}px`
            // What is pressed has been brought into sight before that.
            within.querySelector(`[data-layer=${layer}] .scroll`)!.scrollTop = 0
            const all = [...within.querySelectorAll<HTMLElement>(layer === 'page' ? '.page > .head, .page .names > p, .page main, .page [data-part=cpu], .page > .head > .round' : '[data-layer=section], [data-layer=section] .hosts li, [data-layer=section] .card')]
            places.push(`${width}: ${all.map((one) => { const box = one.getBoundingClientRect(); return `${box.top},${box.height}` }).join(' ')}`)
            for (const how of within.querySelectorAll('.hosts small .cut')) if (how.scrollWidth > how.clientWidth) wrong.push(`${width}: ${how.textContent}`)
            const field = within.querySelector('.naming')
            if (!field) continue
            const [box, input, ...buttons] = [field, ...field.querySelectorAll('input, button')].map((one) => one.getBoundingClientRect())
            const next = layer === 'page' ? within.querySelector('.page > .head > .pop')!.getBoundingClientRect().left : field.closest('.card')!.getBoundingClientRect().right
            if (input!.width < 80 || buttons.at(-1)!.right > box!.right + 0.5 || box!.right > next) wrong.push(`${width}: ${input!.width}, ${buttons.at(-1)!.right}, ${box!.right}, ${next}`)
          }
          return { places, wrong }
        }, layer)
        const before = await look()
        assert.deepEqual(before.wrong, [], 'how each host is read is whole')
        if (layer === 'page') {
          await frame.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
          await frame.getByRole('menuitem', { name: 'Rename', exact: true }).click()
        } else await frame.getByRole('button', { name: 'Rename db-02', exact: true }).click()
        await frame.getByRole('textbox', { name: 'Name' }).fill('M'.repeat(64))
        const during = await look()
        assert.deepEqual(during.wrong, [])
        assert.deepEqual(during.places.filter((place, i) => place !== before.places[i]), [])
        assert.equal(before.places.length, 305)
      })
    }
  })

  test('the longest name there can be, and one that is written from right to left, stick out of nothing', () =>
    on({ ...at('linux-amd'), scene: 'ssh', live: false }, async (page) => {
      for (const name of ['M'.repeat(64), 'سرور البيانات '.repeat(4).trim(), '👩‍💻'.repeat(12), 'e\u0301'.repeat(32)]) {
        await renameTo(page, name)
        await pressSettings(page, 'Hosts')
        await pencil(page, name).waitFor()
        for (const width of [406, 300, 264, 240]) {
          await resize(page, width)
          assert.deepEqual([await spilt(page, 'page'), await spilt(page, 'section')], [[], []], `${name.slice(0, 4)} at ${width}`)
          assert.deepEqual(await cut(page, '[data-layer="section"] .hosts small .cut'), [], `how each is read is whole at ${width}`)
        }
        for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
        await page.locator('[data-layer="settings"]').waitFor({ state: 'detached' })
      }
    }))

  test('the command that installs the plugin has the name in Orca, which is said beside it when the host is called something else here', () =>
    on({ ...at('basic'), scene: 'basic', live: false }, async (page) => {
      const more = async (): Promise<string> => {
        await seeMore(page, OPENERS['on its page']!.button(page))
        const text = await seen(adding(page))
        await page.keyboard.press('Escape')
        await adding(page).waitFor({ state: 'detached' })
        return text
      }
      const command = '--environment "ci-runner-07"'
      const before = await more()
      assert.ok(before.startsWith('More stats of ci-runner-07') && before.includes(command) && !before.includes('in Orca '), before)
      await renameTo(page, 'Attic')
      const now = await more()
      assert.ok(now.startsWith('More stats of Attic') && now.includes(command) && now.includes('With FleetStats ci-runner-07 in Orca'), now)
      // It is still the name that Orca said, also when it cannot say it again.
      await page.evaluate(() => window.fake.failList('timed out'))
      assert.equal(await more(), now)
    }))

  test('until Orca has said which hosts it has, what one goes by is not said to be its name there', () =>
    on({ ...at('basic'), scene: 'basic', live: false }, async (page) => {
      await renameTo(page, 'Attic')
      const line = page.locator('[data-layer="page"] .names > p')
      const inOrca = page.getByText(/ in Orca$/)
      await line.filter({ hasText: / · ci-runner-07 in Orca$/ }).waitFor()
      await seeMore(page, OPENERS['on its page']!.button(page))
      await adding(page).getByText('ci-runner-07 in Orca', { exact: true }).waitFor()
      // The plugin starts again, and one that was added over SSH goes by its address until then.
      await page.evaluate(() => {
        let all: MachineView[] = []
        window.fake.change((machines) => (all = machines))
        window.fake.startOver()
        window.fake.change(() => all.map((one) => (one.id === 'basic' ? { ...one, name: '192.0.2.7' } : one)))
      })
      await adding(page).getByText('ci-runner-07 in Orca', { exact: true }).waitFor({ state: 'detached' })
      await adding(page).getByRole('heading', { name: 'More stats of Attic' }).waitFor()
      assert.equal(await inOrca.count(), 0)
      await page.keyboard.press('Escape')
      await adding(page).waitFor({ state: 'detached' })
      assert.deepEqual([await title(page), await inOrca.count()], ['Attic', 0], await line.innerText())
      await page.evaluate(() => window.fake.list())
      await line.filter({ hasText: / · ci-runner-07 in Orca$/ }).waitFor()
    }))

  test('a test that matches asks about the hostname when it is not the own name of the host, whatever it is called here', () =>
    on({ ...at('linux-amd'), scene: 'three', live: false }, async (page) => {
      /** Tries it with this hostname, and whether that is asked. */
      const saysOf = async (hostname: string): Promise<boolean> => {
        await page.evaluate((hostname) => window.fake.change((all) => all.map((one) => (one.id === 'linux-amd' ? { ...one, host: { ...one.host, hostname } } : one))), hostname)
        await connect(page)
        await tryName(page)
        await setup(page).getByRole('heading', { name: `It works: ${hostname}` }).waitFor()
        const says = (await seen(setup(page))).includes('Here it is called Attic. Is it the same one?')
        await pressSetup(page, 'Close')
        await setup(page).waitFor({ state: 'detached' })
        return says
      }
      await renameTo(page, 'Attic')
      assert.deepEqual([await saysOf('render-box'), await saysOf('attic')], [false, true], 'the name that it was given says nothing of which computer it is')
    }))

  test('pointing at a graph changes its own figure and note, and no other', () =>
    on({ live: false }, async (page) => {
      const texts = (): Promise<string[]> => page.locator('.host .tap').evaluateAll((all) => all.map((tap) => (tap as HTMLElement).innerText))
      const at = await texts()
      const plot = graph(page, 'linux-amd', 'memory').locator('.plot')
      const box = (await plot.boundingBox())!
      await page.mouse.move(box.x + 8, box.y + 30)
      await page.waitForFunction(() => document.querySelector('.reading'))
      const reading = await texts()
      const changed = reading.filter((text, i) => text !== at[i])
      assert.equal(changed.length, 1)
      assert.match(changed[0]!, /Memory\s+3\d\s*%\s+\d\d:\d\d-\d\d:\d\d/)
      assert.equal(await page.locator('.reading').count(), 1)
      await page.mouse.move(5, 5)
      assert.deepEqual(await texts(), at)
    }))

  for (const style of ['bars', 'pixels'] as const) {
    test(`the last of the ${style} is what the figure says and changes with each reading, whatever the period`, () =>
      on({ ...at('linux-amd', 'cpu'), clock: 'stopped' }, async (page) => {
        const load = sheet(page).locator('[data-graph="tot"]')
        /** When the last reading was: `readAt` lets a second go by after it. */
        const moment = (): Promise<string> => page.evaluate(() => Date.now()).then((now) => clock(now - 1_000, true))
        /** What a graph says it is now, and what its last bar or column says. */
        const both = async (plot: Locator): Promise<[now: string, last: string]> => {
          const now = await said(plot)
          await plot.focus()
          await page.keyboard.press('End')
          const last = await said(plot)
          await page.keyboard.press('Escape')
          // With when it was taken, and not the stretch it is in.
          const [when, value] = [last.slice(0, 8), last.slice(10)]
          assert.equal(when, await moment())
          return [now.replace('Now: ', ''), value]
        }
        for (const minutes of [5, 30, 360]) {
          await choose(page, { style, minutes, cores: 'graphs' })
          const plot = load.locator('.plot')
          await plot.waitFor()
          for (const [i, total] of [60, 20, 45].entries()) {
            await readAt(page, total)
            const [now, last] = await both(plot)
            assert.equal(last, now, `${minutes}`)
            assert.match(now, new RegExp(`^User \\d+%, System \\d+%, Total ${total}%$`))
            assert.equal(await load.locator('h2 b').innerText(), `${total}%`)
            if (style === 'bars') {
              // And so it is drawn, the whole of it: the average of six hours would hardly move.
              const [tall] = await tallOf(load)
              assert.ok(Math.abs(tall! - total) < 0.1, `${minutes}: ${tall}`)
            }
            // Each core, by its own figure.
            const core = sheet(page).locator('ol li').nth(i)
            const [, one] = await both(core.locator('.plot'))
            assert.equal(one, await core.locator('p b').innerText(), `${minutes}, core ${i + 1}`)
          }
        }
      }))
  }

  test('the last column of the map of the cores is how busy they are now, and changes with each reading', () =>
    on({ ...mapped('linux-amd', 'cpu'), clock: true }, async (page) => {
      const [bars, map] = ['.bars', '.map'].map((what) => sheet(page).locator(what)) as [Locator, Locator]
      for (const period of ['5 min', '6 hours']) {
        await cover(page, period)
        await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 58)
        const seen = new Set<string>()
        for (let i = 0; i < 3; i += 1) {
          await read(page)
          await map.focus()
          await page.keyboard.press('End')
          const [, when, core] = /^(\d\d:\d\d:\d\d): (Core 1: \d+%)$/.exec(await said(map))!
          assert.equal(core, await said(bars), period)
          seen.add(when!)
          await page.keyboard.press('Escape')
        }
        assert.equal(seen.size, 3, 'each at its own moment')
      }
    }))

  test('a graph is read with the arrows, and Enter opens it', () =>
    on({ live: false }, async (page) => {
      const plot = graph(page, 'linux-amd', 'gpu').locator('.plot')
      await plot.focus()
      assert.match((await plot.getAttribute('aria-valuetext'))!, /^Now: 9\d%$/)
      await page.keyboard.press('Home')
      assert.match((await plot.getAttribute('aria-valuetext'))!, /^\d\d:\d\d-\d\d:\d\d: [0-3]%$/)
      await page.keyboard.press('Escape')
      assert.match((await plot.getAttribute('aria-valuetext'))!, /^Now/)
      await page.keyboard.press('Enter')
      await page.locator('[data-layer="part"] h1', { hasText: 'GPU' }).waitFor()
    }))

  test('a graph on a page is read into its own card, and pressing it opens its panel', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const texts = (): Promise<string[]> => page.locator('[data-layer="page"] section').evaluateAll((all) => all.map((one) => (one as HTMLElement).innerText))
      await card(page, 'cpu').locator('.heaviest, .cores').first().waitFor()
      await stop(page)
      const before = await texts()
      const plot = card(page, 'network').locator('.plot')
      await plot.scrollIntoViewIfNeeded()
      const box = (await plot.boundingBox())!
      await page.mouse.move(box.x + 4, box.y + 20)
      await page.locator('.reading').first().waitFor()
      const after = await texts()
      assert.deepEqual(after.flatMap((text, i) => (text === before[i] ? [] : [text.split('\n')[0]])), ['Network'])
      assert.match(after.find((text) => text.startsWith('Network'))!, /\d\d:\d\d-\d\d:\d\d/)
      await page.mouse.click(box.x + 4, box.y + 20)
      await sheet(page).locator('h1', { hasText: 'Network' }).waitFor()
    }))

  /** The card of what was moved each day: its bars, what it says of each total, and what a screen reader is told. */
  const daily = (page: Page) => sheet(page).locator('[data-graph="days"]')
  const totals = async (page: Page): Promise<string[]> => (await daily(page).locator('dl > div').allInnerTexts()).map((text) => plain(text).replace(/\s+/g, ' '))
  const trafficAsked = (page: Page): Promise<string[]> => askedBefore(page, 'fleet.traffic')

  test('pointing at the bar of a day says which one and both its figures in the place of today, and in no other graph', () =>
    on({ ...at('linux-amd', 'network'), clock: true }, async (page) => {
      await daily(page).waitFor()
      await stop(page)
      const [before, traffic] = [await totals(page), await sheet(page).locator('[data-graph="network"]').innerText()]
      assert.deepEqual(before.map((text) => text.replace(/ .*[↓].*/, '')), ['Today', 'Yesterday', '7', '30'])
      // How much it is by now goes with the hour, which is another in each time zone.
      assert.match(before[0]!, /^Today ↓\s?Received [\d.]+ [KMG]B ↑\s?Sent [\d.]+ [KMG]B$/)
      const bars = daily(page).getByRole('slider')
      await bars.scrollIntoViewIfNeeded()
      const box = (await bars.boundingBox())!
      const top = async (): Promise<number> => (await bars.boundingBox())!.y
      const still = await top()
      // The copy of everything, ten days ago.
      await page.mouse.move(box.x + (box.width * 20.5) / 30, box.y + 30)
      await daily(page).locator('.reading').first().waitFor()
      const read = await totals(page)
      const [name] = /^\w{3}, \w{3} \d+/.exec(read[0]!)!
      assert.match(read[0]!, /^\w{3}, \w{3} \d+ ↓\s?Received 1\.\d TB ↑/)
      assert.deepEqual([read.slice(1), await sheet(page).locator('[data-graph="network"]').innerText(), await top()], [before.slice(1), traffic, still])
      assert.match(await said(bars), new RegExp(`^${name}: Received 1\\.\\d TB, Sent [\\d.]+ GB$`))
      assert.equal(await daily(page).locator('.mean.now').count(), 2, 'its bar, in both')
      await page.mouse.move(box.x + box.width / 2, box.y - 60)
      await daily(page).locator('.reading').first().waitFor({ state: 'detached' })
      assert.deepEqual(await totals(page), before)
      // And with the keys.
      await bars.focus()
      for (let i = 0; i < 9; i += 1) await page.keyboard.press('ArrowLeft')
      assert.equal((await totals(page))[0], read[0])
      await page.keyboard.press('Escape')
      assert.deepEqual([await totals(page), await layers(page)], [before, ['part']])
    }))

  test('a day that nobody counted has no bar, and says so instead of a zero', () =>
    on(at('local', 'network'), async (page) => {
      const bars = daily(page).getByRole('slider')
      const days: string[] = []
      await bars.focus()
      await page.keyboard.press('Home')
      for (let i = 0; i < 30; i += 1) {
        days.push(await said(bars))
        if (days.at(-1)!.endsWith('not counted')) assert.match((await totals(page))[0]!, /↓\s?Received – ↑\s?Sent –$/)
        await page.keyboard.press('ArrowRight')
      }
      const missing = days.filter((text) => text.endsWith(': not counted'))
      assert.ok(missing.length >= 7 && missing.every((text) => /^S(?:at|un), /.test(text)), String(missing))
      assert.equal(await daily(page).locator('.half').first().locator('.mean').evaluateAll((all) => all.reduce((sum, path) => sum + path.getAttribute('d')!.split('M').length - 1, 0)), 30 - missing.length)
    }))

  test('since when it is counted is said while that is less than a month, and nothing at all with a version that does not count', async () => {
    await on(at('wsl', 'network'), async (page) => {
      await daily(page).waitFor()
      assert.match(await daily(page).locator('h2 small').innerText(), /^since \w{3} \d+$/)
      assert.equal((await totals(page)).length, 1)
    })
    for (const shown of [{ ...at('server', 'network'), scene: 'linux' as const }, { ...at('linux-amd', 'network'), old: true }]) {
      await on(shown, async (page) => {
        await sheet(page).locator('[data-graph="network"] table').waitFor()
        await page.waitForFunction(() => window.fake.requests.some(({ name }) => name === 'fleet.traffic'))
        await drawn(page)
        assert.equal(await sheet(page).locator('main > *').count(), 1)
      })
    }
  })

  test('what was moved each day is asked for while the network of a host is on screen, and only then', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      await later(page)
      assert.deepEqual(await trafficAsked(page), [], 'its card says nothing of it')
      await card(page, 'network').locator('h2 button').first().click()
      await daily(page).waitFor()
      assert.deepEqual(await trafficAsked(page), ['linux-amd'])
      await page.clock.runFor(20_000)
      assert.equal((await trafficAsked(page)).length, 3)
      await become(page, 'hidden')
      await page.clock.runFor(60_000)
      assert.equal((await trafficAsked(page)).length, 3)
      await become(page, 'visible')
      assert.equal((await trafficAsked(page)).length, 4, 'at once: it may be another day')
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
      await page.clock.runFor(60_000)
      assert.equal((await trafficAsked(page)).length, 4)
    }))

  test('a host never has the days of another while its own are on their way, nor any once there is no answer', () =>
    on({ ...at('linux-amd', 'network'), clock: true }, async (page) => {
      await daily(page).waitFor()
      const other = await totals(page)
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
      await page.getByRole('button', { name: 'Host', exact: true }).click()
      await page.locator('[role^=menuitem]', { hasText: 'desk-wsl' }).click()
      await page.locator('[data-layer="page"] h1', { hasText: 'desk-wsl' }).waitFor()
      await answers(page, 'fleet.traffic', 'late')
      await card(page, 'network').locator('h2 button').first().click()
      await sheet(page).locator('[data-graph="network"] table').waitFor()
      await later(page)
      assert.equal(await daily(page).count(), 0)
      await page.evaluate(() => window.answer())
      await daily(page).waitFor()
      assert.notDeepEqual(await totals(page), other)
      await answers(page, 'fleet.traffic', 'never')
      await page.clock.runFor(10_000)
      await daily(page).waitFor({ state: 'detached' })
    }))

  test('with the panel open at midnight, today is another day and the one before has its bar', () =>
    on({ ...at('linux-amd', 'network'), clock: true }, async (page) => {
      const bars = daily(page).getByRole('slider')
      const before = async (): Promise<string> => {
        await bars.focus()
        await page.keyboard.press('End')
        await page.keyboard.press('ArrowLeft')
        const said = (await totals(page))[0]!
        await page.keyboard.press('Escape')
        return /^\w{3}, \w{3} \d+/.exec(said)![0]
      }
      const yesterday = await before()
      await page.clock.fastForward('24:00:00')
      await page.clock.runFor(11_000)
      const dayAfter = (day: string): string => new Date(Date.parse(`${day}, 2027`) + 86_400_000).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      assert.equal(await before(), dayAfter(yesterday))
      assert.match((await totals(page))[0]!, /^Today /)
    }))

  test('several GPUs: a line on the card for each of the others, and pressing any opens them all, each with its own graph', () =>
    on({ ...at('four'), scene: 'gpus', clock: 'stopped' }, async (page) => {
      const lines = await card(page, 'gpu').locator('li').evaluateAll((all) => all.map((line) => line.textContent!.replace(/\s+/g, ' ')))
      assert.deepEqual(lines.map((line) => /^\d · RTX 6000 Ada Generation/.exec(line)?.[0]), [2, 3, 4].map((n) => `${n} · RTX 6000 Ada Generation`))
      await card(page, 'gpu').locator('li').last().click()
      const graphs = sheet(page).locator('[data-graph]')
      await graphs.nth(3).waitFor()
      assert.deepEqual(await graphs.locator('h2 > span').allInnerTexts(), [1, 2, 3, 4].flatMap((n) => [`${n} · RTX 6000 Ada Generation`, 'VRAM']))
      assert.deepEqual(await labels(page), [1, 2, 3, 4].flatMap((n) => ['Usage', 'VRAM'].map((graph) => `GPU of render-4, ${n} · RTX 6000 Ada Generation, ${graph}, last 30 minutes`)))
      assert.deepEqual(await sheet(page).locator('.card').evaluateAll((all) => all.map((card) => [...card.querySelectorAll('dt')].map((name) => name.textContent!.split(',')[0]))), [['Highest', 'Lowest', 'Average', 'Highest', 'Lowest', 'Average', 'Temperature', 'Power'], ...[2, 3, 4].map(() => ['Temperature', 'Power'])])
      // One under another, with the same hours. The scale of the memory takes a little more room beside its graph.
      const drawn = await graphs.evaluateAll((all) => all.map((one) => {
        const [{ left, top, width, height }, hours] = [one.querySelector('.plot')!.getBoundingClientRect(), [...one.querySelectorAll('span')].filter((name) => /^\d\d:\d\d$/.test(name.textContent!))]
        return { top, shape: [left, width, height].map(Math.round).join(), hours: hours.map((hour) => hour.textContent).join(), at: hours.map((hour) => Math.round(hour.getBoundingClientRect().x)).join() }
      }))
      assert.ok(drawn.every(({ top }, i) => i === 0 || top > drawn[i - 1]!.top))
      assert.deepEqual([new Set(drawn.map(({ hours }) => hours)).size, drawn[0]!.hours.split(',').length > 1], [1, true])
      for (const figure of [0, 1]) assert.equal(new Set(drawn.filter((_, i) => i % 2 === figure).map(({ shape, at }) => `${shape} ${at}`)).size, 1, 'the same hours, in the same places')
      const texts = (): Promise<string[]> => graphs.locator('h2').allInnerTexts()
      const before = await texts()
      const second = (await sheet(page).locator('[data-graph="vram-1"] .plot').boundingBox())!
      await page.mouse.move(second.x + 30, second.y + 20)
      await page.waitForFunction(() => document.querySelector('[data-layer="part"] .reading'))
      const after = await texts()
      assert.deepEqual(after.flatMap((text, i) => (text === before[i] ? [] : [i])), [3], 'pointing at one says nothing of the others, nor of its own use')
    }))

  test('several GPUs: what they have done is asked for only while they are on screen, and goes on with each reading', () =>
    on({ scene: 'gpus', clock: 'stopped', prefs: { [PREFS]: { page: 'eight', minutes: 60 } } }, async (page) => {
      const asked = async (): Promise<string[][]> => [await askedBefore(page, 'fleet.gpus'), await askedBefore(page, 'fleet.gpuMinutes')]
      await page.clock.runFor(20_000)
      assert.deepEqual(await asked(), [[], []])
      await card(page, 'gpu').click()
      const bars = (n: number) => sheet(page).locator(`[data-graph="gpu-${n}"]`).getByRole('slider')
      await bars(7).waitFor()
      await page.clock.runFor(5_000)
      assert.deepEqual(await asked(), [['eight'], ['eight']])
      // The first stretch of the hour is of before the half hour.
      const memory = sheet(page).locator('[data-graph="vram-7"]').getByRole('slider')
      for (const [graph, says] of [[bars(7), /\d+%/], [memory, /\d GB/]] as const) {
        await graph.focus()
        await page.keyboard.press('Home')
        assert.match(await said(graph), says)
        await page.keyboard.press('Escape')
      }
      // From 93% to near 40%, in the next reading.
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id === 'eight' ? { ...machine, system: { ...machine.system!, gpus: machine.system!.gpus!.map((gpu) => ({ ...gpu, percent: 40 })) } } : machine))))
      await page.clock.runFor(6_000)
      assert.match(await said(bars(7)), /^Now: [34]\d%$/)
    }))

  test('several GPUs: one that is taken out goes from the page and from its panel, and with one it is all as with any other', () =>
    on({ ...at('mac-two', 'gpu'), scene: 'gpus' }, async (page) => {
      await sheet(page).locator('[data-graph]').nth(1).waitFor()
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id === 'mac-two' ? { ...machine, system: { ...machine.system!, gpus: undefined } } : machine))))
      await sheet(page).getByText('Highest').first().waitFor()
      assert.deepEqual(await sheet(page).locator('[data-graph]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.graph)), ['gpu', 'vram'])
      await page.keyboard.press('Escape')
      assert.equal(await card(page, 'gpu').locator('li').count(), 0)
    }))

  test('several GPUs: however long their names are, no figure leaves its card at any width, and it is the name that is cut', async () => {
    const names = ['NVIDIA RTX 5000 Ada Generation Laptop GPU', 'Quadro RTX 8000 with Max-Q Design', 'NVIDIA RTX 4000 SFF Ada Generation', 'A GPU whose maker has given it a name of eighty letters, which is as long as it is']
    const widths = Array.from({ length: 39 }, (_, i) => 256 + i * 8)
    await Promise.all([undefined, 'gpu', 'power'].map((part) => on({ ...at('four', part), scene: 'gpus' }, async (page) => {
      const layer = part ? 'part' : 'page'
      await page.evaluate((names) => window.fake.change((machines) => machines.map((machine) => {
        const { gpu, gpus, ...system } = machine.system!
        return machine.id !== 'four' ? machine : { ...machine, system: { ...system, gpu: { ...gpu!, name: names[0]! }, gpus: gpus!.map((one, i) => ({ ...one, name: names[i + 1]!, ...(i === 1 && { percent: 0, asleep: true as const }) })) } }
      })), names)
      await page.locator(`[data-layer="${layer}"]`).getByText('A GPU whose maker').first().waitFor()
      for (const width of widths) {
        await resize(page, width)
        const out = await page.evaluate((layer) => [...document.querySelectorAll<HTMLElement>(`[data-layer="${layer}"] .card`)].flatMap((card) => {
          const edge = card.getBoundingClientRect().right - Number.parseFloat(getComputedStyle(card).paddingRight)
          const whole = [...card.querySelectorAll<HTMLElement>('b, dd, li > .figure, li > .muted, h2 > small')].filter((one) => one.getBoundingClientRect().right > edge + 0.5 || one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).display !== 'inline')
          const lost = [...card.querySelectorAll<HTMLElement>('h2 > .cut:first-child, li > .cut')].filter((name) => name.clientWidth < 40)
          return [...whole, ...lost].map((one) => `${one.tagName} ${one.textContent}`)
        }), layer)
        assert.deepEqual(out, [], `${part ?? 'page'} at ${width}`)
      }
    })))
  })

  test('several GPUs: the panel of eight is gone through to its end in a narrow sidebar, with the wheel and with the keyboard', () =>
    on({ ...at('eight', 'gpu'), scene: 'gpus', width: 264, height: 600 }, async (page) => {
      const last = sheet(page).locator('.card').last()
      await last.getByText('Power').waitFor({ state: 'attached' })
      const isSeen = (): Promise<boolean> => last.evaluate((card) => card.getBoundingClientRect().bottom <= innerHeight)
      const scrolled = (): Promise<number> => sheet(page).locator('.scroll').evaluate((all) => all.scrollTop)
      assert.equal(await isSeen(), false)
      await page.mouse.move(130, 400)
      await page.mouse.wheel(0, 20_000)
      await page.waitForFunction(() => { const all = document.querySelector('[data-layer="part"] .scroll')!; return all.scrollTop > 0 && all.scrollTop + all.clientHeight >= all.scrollHeight - 1 })
      assert.equal(await isSeen(), true)
      await page.mouse.wheel(0, -20_000)
      await page.waitForFunction(() => document.querySelector('[data-layer="part"] .scroll')!.scrollTop === 0)
      // Each graph takes the focus in its turn, and is in sight when it does.
      const graphs = sheet(page).getByRole('slider')
      assert.equal(await graphs.count(), 16)
      await graphs.first().focus()
      for (let i = 1; i < 16; i += 1) await page.keyboard.press('Tab')
      assert.equal(await graphs.last().evaluate((one) => one === document.activeElement), true)
      assert.ok((await scrolled()) > 0)
      const { y, height } = (await graphs.last().boundingBox())!
      assert.ok(y >= 0 && y + height <= 600, `from ${y} to ${y + height}`)
    }))

  test('several GPUs: with a worker that does not know of them there is what each is at', () =>
    on({ ...at('four', 'gpu'), scene: 'gpus', old: true }, async (page) => {
      await sheet(page).locator('[data-graph]').nth(3).waitFor()
      assert.match(await said(sheet(page).locator('[data-graph="gpu-1"]').getByRole('slider')), /\d+%/)
    }))

  test('a GPU and its memory are side by side, and pointing at one leaves the other as it is', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const half = (id: string) => card(page, 'gpu').locator(`[data-graph="${id}"]`)
      const texts = async (): Promise<string[]> => [plain(await half('gpu').innerText()), plain(await half('vram').innerText())]
      const [load, vram] = [(await half('gpu').locator('.plot').boundingBox())!, (await half('vram').locator('.plot').boundingBox())!]
      assert.deepEqual([load.y, load.width, load.height], [vram.y, vram.width, vram.height])
      assert.deepEqual(await Promise.all(['gpu', 'vram'].map((id) => half(id).locator('.mean').count().then((count) => count > 0))), [true, true], 'the same kind of graph')
      const before = await texts()
      assert.match(before[1]!, /^VRAM\s+21\.4\s*GB\s+of 24 GB$/)
      await page.mouse.move(load.x + 4, load.y + 20)
      await page.waitForFunction(() => document.querySelector('.reading'))
      const [first, second] = await texts()
      assert.match(first!, /^Usage\s+\d\s*%\s+\d\d:\d\d-\d\d:\d\d/)
      assert.equal(second, before[1])
      await page.mouse.move(2, 2)
      await page.waitForFunction(() => !document.querySelector('.reading'))
      assert.deepEqual(await texts(), before)
      // And both are in one panel, where an old place for the memory leads too.
      await card(page, 'gpu').locator('h2 button').click()
      assert.deepEqual(await sheet(page).locator('[data-graph]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.graph)), ['gpu', 'vram'])
    }))

  test('the panel of the video memory that was open the last time is now that of its GPU', () =>
    on(at('linux-amd', 'vram'), async (page) => {
      await sheet(page).locator('h1', { hasText: 'GPU' }).waitFor()
      await sheet(page).locator('[data-graph="vram"]').waitFor()
      assert.equal(await sheet(page).locator('nav button[aria-current]').getAttribute('aria-label'), 'GPU')
    }))

  test('the bars of the processor in the overview are its programs and its system too, in the last one with each reading, and they say what it all is', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      const cpu = graph(page, 'linux-amd', 'cpu')
      const plot = cpu.locator('.plot')
      for (const minutes of [5, 30, 360]) {
        await choose(page, { minutes })
        await plot.waitFor()
        const users = new Set<number>()
        for (const total of [60, 20, 45]) {
          await readAt(page, total)
          const [whole, user] = await tallOf(cpu)
          assert.ok(Math.abs(whole! - total) < 0.1 && user! > 1 && user! < total - 1, `${minutes}: ${user} of ${whole}, at ${total}`)
          users.add(user!)
          assert.deepEqual([await said(plot), plain(await cpu.locator('.figure').innerText())], [`Now: ${total}%`, `${total}%`])
        }
        assert.equal(users.size, 3)
        assert.equal(await cpu.locator('li').count(), 0, 'which is which is told on its page')
      }
      // Any other, by its average.
      const box = (await plot.boundingBox())!
      await page.mouse.move(box.x + 8, box.y + 30)
      await page.waitForFunction(() => document.querySelector('.reading'))
      assert.match(await said(plot), /^\d\d:\d\d-\d\d:\d\d: \d+%$/)
      assert.match(await cpu.innerText(), /^CPU\s+\d+\s*%\s+\d\d:\d\d-\d\d:\d\d$/)
      assert.equal(await page.locator('.reading').count(), 2, 'both parts of it, and no other graph')
    }))

  test('a screen reader hears the time that is written, also of what has no parts just then', () =>
    on({ live: false, scene: 'linux', clock: true, prefs: { [PREFS]: { style: 'lines' } } }, async (page) => {
      // Neither those of the processor in the first half, nor the watts of the GPU for a while.
      await page.evaluate(() => window.fake.change((machines) => machines.map(({ history, ...machine }) => ({ ...machine, history: { ...history, ...(history.cs && { cs: history.cs.map((part, i) => (i < 180 ? null : part)) }), ...(history.gw && { gw: history.gw.map((part, i) => (i > 90 && i < 150 ? null : part)) }) } }))))
      await become(page, 'hidden')
      await become(page, 'visible')
      const cpu = graph(page, 'local', 'cpu')
      const hears = async (where: Locator, written: string): Promise<void> => {
        await layersOf(where).first().or(where.locator('.half').first()).waitFor()
        const times = (await along(page, where, written)).map(({ heard, written }) => [/^[\d:-]+(?=: )/.exec(heard)?.[0], ...written[0]!])
        assert.ok(times.length > 20)
        assert.deepEqual(times.filter(([heard, seen, ...more]) => heard !== seen || more.length), [], written)
        await page.keyboard.press('Escape')
      }
      await layersOf(cpu).nth(2).waitFor({ state: 'attached' })
      await hears(cpu, '.note')
      await page.locator('[data-id="local"] [data-part="power"]').click()
      await hears(sheet(page).locator('[data-graph="power"]'), 'th.now')
      await sheet(page).locator('nav button[aria-label="Network"]').click()
      await hears(sheet(page).locator('[data-graph="network"]'), 'th.now')
      await sheet(page).locator('nav button[aria-label="CPU"]').click()
      await hears(sheet(page).locator('[data-graph="tot"]'), 'h2 > small')
    }))

  test('what is under the programs\' part of a line is of the ground that lights up under the pointer', async () =>
    void (await Promise.all((['dark', 'light'] as const).map((theme) => on({ live: false, theme, prefs: { [PREFS]: { style: 'lines' } } }, async (page) => {
      const cpu = graph(page, 'linux-amd', 'cpu')
      const grounds = (): Promise<string[]> => cpu.evaluate((tap) => [getComputedStyle(tap.querySelector('.under')!).fill, getComputedStyle(tap, '::before').backgroundColor, getComputedStyle(tap.closest('.card')!).backgroundColor])
      await cpu.locator('.under').first().waitFor({ state: 'attached' })
      const [before, , card] = await grounds()
      assert.equal(before, card)
      await cpu.locator('.plot').hover()
      const [under, ground, own] = await grounds()
      assert.deepEqual([under, own], [ground, card])
      assert.notEqual(under, before)
    })))))

  test('one that does not tell them apart has one bar in the overview, and so has every other graph there', () =>
    on({ live: false, scene: 'linux', clock: true }, async (page) => {
      const layers = (host: string, part: string): Promise<number> => graph(page, host, part).locator('.plot svg').count()
      await graph(page, 'server', 'cpu').locator('.mean').first().waitFor({ state: 'attached' })
      await read(page)
      assert.deepEqual(await Promise.all([layers('local', 'cpu'), layers('server', 'cpu'), layers('local', 'gpu'), layers('local', 'memory')]), [2, 1, 1, 1])
      const inks = await page.locator('.host :is([data-part="cpu"], [data-part="gpu"]) .plot path').evaluateAll((all) => [...new Set(all.map((bars) => bars.classList[0]))])
      assert.deepEqual(inks, ['mean'])
    }))

  test('the watts of both chips are one on top of the other, and pointing at them says each one and the total of that moment', () =>
    on({ ...at('local', 'power'), scene: 'linux', clock: true }, async (page) => {
      const pair = sheet(page).locator('[data-graph="power"]')
      const cells = (): Promise<string[][]> => pair.locator('tr').evaluateAll((all) => all.map((row) => [...row.children].map((cell) => cell.textContent!.trim()))).then((all) => all.map((row) => row.map(plain)))
      const sums = ([, cpu, gpu, total]: string[][]): void => {
        const [a, b, whole] = [cpu, gpu, total].map((row) => Number.parseFloat(row![1]!))
        assert.ok(Math.abs(a! + b! - whole!) <= 1.1, `${a} and ${b} are ${whole}`)
      }
      const now = await cells()
      assert.deepEqual([now[0], now.slice(1).map(([name]) => name)], [['', 'Now', 'Low', 'Average', 'High', '30 min'], ['CPU', 'GPU', 'Total']])
      sums(now)
      const plot = pair.locator('.plot')
      const [whole, part] = await plot.locator('svg').evaluateAll((all) => all.map((svg) => Math.max(...[...svg.querySelectorAll('path')].map((path) => path.getBBox().height))))
      assert.ok(part! > 5 && whole! > part! * 2, `${part} of ${whole}`)
      const box = (await plot.boundingBox())!
      await page.mouse.move(box.x + 6, box.y + 60)
      await page.waitForFunction(() => document.querySelector('.reading'))
      const then = await cells()
      assert.match(then[0]![1]!, /^\d\d:\d\d-\d\d:\d\d$/)
      sums(then)
      assert.ok(Number.parseFloat(then[2]![1]!) < 20, 'the GPU was doing nothing')
      assert.deepEqual(then.map((row) => row.slice(2)), now.map((row) => row.slice(2)), 'what it has been stays')
      await plot.focus()
      await page.keyboard.press('Home')
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^\d\d:\d\d-\d\d:\d\d: CPU \d+ W, GPU \d+ W, Total \d+ W$/)
    }))

  for (const theme of ['dark', 'light'] as const) for (const style of STYLES) {
    test(`the two parts of a graph differ in how light they are, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ ...at('local', 'power'), scene: 'linux', theme }, async (page) => {
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          await sheet(page).locator('td').first().waitFor()
          const swatches = await lightness(sheet(page).locator('table i'), 'backgroundColor')
          assert.ok(Math.abs(swatches[0]! - swatches[1]!) >= 15, `${colors}: ${swatches.map(Math.round)}`)
          const inks = await partsApart(sheet(page).locator('[data-graph="power"]'), style, colors)
          // The newest bar, which is lit, and any other.
          if (style === 'bars') assert.equal(inks.length, 2, `${colors}: ${inks}`)
        }
      }))

    test(`what the programs take and what the system does differ in how light they are, over their limit too, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ ...at('local', 'cpu'), scene: 'limit', theme }, async (page) => {
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          const load = sheet(page).locator('[data-graph="tot"]')
          await load.locator('li i').nth(1).waitFor()
          const [user, system] = await lightness(load.locator('li i'), 'backgroundColor')
          assert.ok(Math.abs(user! - system!) >= 15, `${colors}: ${[user, system].map((light) => Math.round(light!))}`)
          const inks = await partsApart(load, style, colors)
          if (style === 'bars') assert.deepEqual([inks.filter((ink) => ink.includes('over')).length, inks.some((ink) => !ink.includes('over'))], [2, true], String(inks))
        }
      }))

    test(`and so they do in the overview, however high it is, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ live: false, scene: 'limit', theme }, async (page) => {
        const load = graph(page, 'local', 'cpu')
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          await layersOf(load).nth(1).waitFor()
          // From nothing to its limit, for there to be a bar in each colour.
          await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => {
            const cpu = machine.history.cpu.map((_, i, { length }) => (100 * i) / length)
            return { ...machine, history: { ...machine.history, cpu, ...(machine.history.cs && { cs: cpu.map((value) => value * 0.4) }) } }
          })))
          await become(page, 'hidden')
          await become(page, 'visible')
          await drawn(page)
          const inks = await partsApart(load, style, colors)
          if (style === 'bars') assert.deepEqual(inks.sort(), [...(BY_HEIGHT.has(colors) ? [0, 1, 2, 3, 4].map((step) => `mean h${step}`) : ['mean']), 'mean over', 'mean over now'], colors)
        }
      }))

    test(`what comes in and what goes out, which touch, differ in how light they are, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ ...at('linux-amd'), theme }, async (page) => {
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          for (const part of ['network', 'disk']) {
            const halves = card(page, part).locator('.half')
            await halves.nth(1).locator(inkOf(style).what).first().waitFor({ state: 'attached' })
            const far = await apart(halves.nth(0), halves.nth(1), style)
            assert.ok(far >= 6, `${colors}, ${part}: ${Math.round(far)}`)
          }
        }
      }))

    // They are bars in every style.
    if (style === 'bars') test(`and so do both in the bars of each day, in every palette of the ${theme} theme`, () =>
      on({ ...at('linux-amd', 'network'), theme }, async (page) => {
        for (const [i, colors] of COLORS.entries()) {
          await choose(page, { colors, style: STYLES[i % STYLES.length] })
          const halves = daily(page).locator('.half')
          await halves.nth(1).locator('.mean').first().waitFor({ state: 'attached' })
          assert.equal(await halves.locator('.line, .pixels').count(), 0)
          const far = await apart(halves.nth(0), halves.nth(1), 'bars')
          assert.ok(far >= 6, `${colors}: ${Math.round(far)}`)
        }
      }))

    test(`the level of a battery, when it was charging and what is estimated differ in how light they are, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ ...at('local'), theme }, async (page) => {
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          const inks = card(page, 'battery').locator('.chart li i')
          await inks.nth(2).waitFor()
          if (style !== 'bars') {
            // What the lines and the pixels have, which is not what the list under them has.
            const [past, next] = ['.past', '.estimated'].map((where) => card(page, 'battery').locator(where)) as [Locator, Locator]
            for (const drawing of [past.locator('.charging'), next.locator(inkOf(style).what)]) await drawing.first().waitFor({ state: 'attached' })
            const levels = await lightness(past.locator(inkOf(style).what), 'stopColor')
            const [green] = await lightness(past.locator(':is(.line, .pixels).charging'), 'stroke')
            const [left] = await lightness(next.locator(inkOf(style).what), 'stopColor')
            const said = `${colors}: ${[...levels, green!, left!].map(Math.round)}`
            assert.ok(levels.every((level) => Math.abs(level - green!) >= 10 && Math.abs(level - left!) >= 15), said)
          }
          const [level, charging, left] = (await lightness(inks, 'backgroundColor')) as [number, number, number]
          await inks.nth(2).evaluate((ink) => ink.classList.add('charging'))
          const toGo = (await lightness(inks.nth(2), 'backgroundColor'))[0]!
          const said = `${colors}: ${[level, charging, left, toGo].map(Math.round)}`
          assert.ok(Math.abs(level - charging) >= 10, said)
          assert.ok(Math.min(Math.abs(level - left), Math.abs(charging - toGo)) >= 15, said)
        }
      }))

    test(`what goes into a battery and what goes out of it differ in how light they are, as ${style}, in every palette of the ${theme} theme`, () =>
      on({ ...at('local', 'battery'), scene: 'batteries', theme }, async (page) => {
        for (const { colors, peaks } of tonesOf(style)) {
          await choose(page, { colors, peaks, style })
          const [into, out] = [0, 1].map((i) => sheet(page).locator('[data-graph="flow"] .half').nth(i)) as [Locator, Locator]
          await into.locator('.charging').first().waitFor({ state: 'attached' })
          assert.equal(await out.locator('.charging').count(), 0)
          // What is charging has its colour in itself, and not in what runs up the graph.
          const [what, as] = style === 'bars' ? (['.mean:not(.now)', 'fill'] as const) : ([':is(.line, .pixels)', 'stroke'] as const)
          const [green] = await lightness(into.locator(what), as)
          const rest = style === 'bars' ? await lightness(out.locator(what), as) : await lightness(out.locator(inkOf(style).what), 'stopColor')
          assert.ok(rest.length && rest.every((light) => Math.abs(light - green!) >= 10), `${colors}: ${[green!, ...rest].map(Math.round)}`)
        }
      }))

  }

  for (const theme of ['dark', 'light'] as const) {
    test(`no colour can be taken for the red of a warning, in any palette of the ${theme} theme`, () =>
      on({ ...at('linux-amd'), theme }, async (page) => {
        const inks = [...PARTS.flatMap((part) => [`tone tone-${part}`, `tone tone-${part} second`]), ...[0, 1, 2, 3, 4].map((step) => `h${step}`), 'flat', 'charging'].map((name) => [name, 'var(--tone)'])
        const all = [...inks, ...[1, 2, 3, 4, 5].map((i) => ['', `var(--p${i}, transparent)`]), ['', 'var(--red)']]
        for (const colors of COLORS) {
          await choose(page, { colors })
          await card(page, 'cpu').waitFor()
          await card(page, 'cpu').evaluate((card, all) => card.append(...all.map(([name, ink]) => Object.assign(document.createElement('s'), { className: name, style: `background-color: ${ink}` }))), all)
          const found = (await colours(card(page, 'cpu').locator('s'), 'backgroundColor')).map(hueOf)
          assert.equal(found.length, all.length)
          const red = found.pop()!.hue
          found.forEach(({ hue, chroma }, i) => {
            const apart = Math.abs(((hue - red + 540) % 360) - 180)
            assert.ok(chroma < 0.04 || apart >= 25, `${colors}, ${all[i]}: ${Math.round(apart)} degrees from red`)
          })
        }
      }))
  }

  test('a palette is the same in the overview and inside a host', () =>
    on({ live: false }, async (page) => {
      const inks = (where: Locator, what: string): Promise<string[]> => where.locator(what).evaluateAll((all) => [...new Set(all.map((one) => `${['--tone', '--strong'].map((name) => getComputedStyle(one).getPropertyValue(name)).join(' ')} ${one instanceof SVGPathElement ? getComputedStyle(one).fill : ''}`))].sort())
      const overview = page.locator('[data-layer="overview"] [data-id="linux-amd"]')
      const seen = new Set<string>()
      for (const colors of COLORS) {
        await choose(page, { colors, page: null })
        await overview.locator('.mean').first().waitFor()
        const outside = [await inks(overview, '[data-part="cpu"] .mean'), await inks(overview, '[data-part="gpu"] .mean'), await inks(overview, '[data-part="disk"] .full')]
        seen.add([...outside, await inks(overview, '.edge')].join())
        await choose(page, { colors, page: 'linux-amd' })
        await card(page, 'disk').locator('.tube').waitFor()
        const inside = [await inks(card(page, 'cpu').locator('.plot'), '.mean'), await inks(card(page, 'gpu').locator('.plot').first(), '.mean'), await inks(card(page, 'disk'), '.tube')]
        // By height, a moment later one bar can be of another of the five.
        if (BY_HEIGHT.has(colors)) inside.forEach((found, i) => assert.ok(found.some((ink) => outside[i]!.includes(ink)), `${colors}: ${found} and ${outside[i]}`))
        else assert.deepEqual(inside, outside, colors)
      }
      assert.equal(seen.size, COLORS.length, 'and each is another')
    }))

  test('the sample of a palette is the same whichever one is chosen, and no two are alike', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page, 'Appearance')
      const group = page.locator('[data-layer="section"]').getByRole('group', { name: 'Colours' })
      const samples = (): Promise<string[]> => group.locator('[data-colors]').evaluateAll((all) => all.map((sample) => [...sample.querySelectorAll('path')].map((path) => getComputedStyle(path).fill).join()))
      const first = await samples()
      assert.equal(new Set(first).size, COLORS.length)
      // One graph, that takes the colours of the components one after another.
      assert.deepEqual(await group.locator('.sample').evaluateAll((all) => [...new Set(all.map((sample) => [...sample.children].map((one) => /tone-\w+/.exec(one.className)![0]).join()))]), ['tone-cpu,tone-gpu,tone-memory'])
      for (const button of await group.getByRole('button').all()) {
        await button.click()
        assert.deepEqual(await samples(), first, await button.innerText())
      }
    }))

  for (const style of STYLES) for (const width of [406, 264]) {
    test(`the sample of a palette is one graph, the same as that of ${style}, at ${width} px`, () =>
      on({ live: false, width, prefs: { [PREFS]: { style, colors: 'blue' } } }, async (page) => {
        await pressSettings(page, 'Appearance')
        /** What a sample draws in each colour it goes through, with its inks, and from where to where that is seen. */
        const drawn = (name: string, id: number) => page.getByRole('group', { name }).locator('.sample').nth(id).evaluate((sample) => ({
          size: [sample.clientWidth, sample.clientHeight],
          layers: [...sample.children].map((one) => {
            // The browser leaves out of an `inset` the sides that are as the ones before.
            const [top, right = top, , left = right] = ((one as HTMLElement).style.clipPath.match(/-?[\d.]+/g) ?? []).map(Number)
            return {
              from: left!, to: sample.clientWidth - right!,
              shape: [...one.querySelectorAll('path')].map((path) => path.getAttribute('d')).join(),
              inks: [...one.querySelectorAll('path, stop')].map((it) => { const { fill, stroke, stopColor } = getComputedStyle(it); return [fill, stroke, stopColor].map((ink) => ink.replace(/url\(.*?\)/, 'url')).join() }).join()
            }
          })
        }))
        for (const [i, palette] of COLORS.entries()) {
          await page.getByRole('group', { name: 'Colours' }).getByRole('button').nth(i).click()
          await page.locator(`[data-layer="section"] [aria-pressed="true"] .sample[data-colors="${palette}"]`).nth(1).waitFor()
          const [of, { size, layers }] = await Promise.all([drawn('Graph style', STYLES.indexOf(style)), drawn('Colours', i)])
          const [{ shape, inks }] = of.layers as [(typeof layers)[number]]
          assert.ok(shape.length > 20)
          assert.deepEqual(size, of.size, palette)
          assert.deepEqual(layers.map((one) => one.shape), [shape, shape, shape], palette)
          // That of the style has the colour of the processor. Only in these has each component its own.
          assert.equal(new Set(layers.map((one) => one.inks)).size, ['vivid', 'cool'].includes(palette) ? 3 : 1, palette)
          assert.equal(layers[0]!.inks, inks, palette)
          // Each colour begins where the one before ends, from one side to the other.
          const [first, second, third] = layers as [(typeof layers)[number], (typeof layers)[number], (typeof layers)[number]]
          assert.ok(first.from <= 0 && first.to > 0 && first.to === second.from && second.to > second.from && second.to === third.from && third.to >= size[0]!, `${palette}: ${layers.map(({ from, to }) => `${from}-${to}`)}`)
        }
      }))
  }

  test('nothing is said in sight under the palettes, and each one says for a screen reader what it is like', () =>
    on({ live: false }, async (page) => {
      await pressSettings(page, 'Appearance')
      const group = page.getByRole('group', { name: 'Colours' })
      assert.equal(await group.locator('xpath=..').locator('.about').count(), 0)
      const names = await group.getByRole('button').evaluateAll((all) => all.map((one) => one.textContent!.trim()))
      assert.deepEqual(names.slice(1, 3), ['Vivid. A bright colour for each component.', 'Cool. A soft tone for each component.'])
      const spoken = await group.locator('.spoken').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).filter(({ width, height }) => width <= 1 && height <= 1).length)
      assert.deepEqual([names.length, spoken], [COLORS.length, COLORS.length])
    }))

  test('by height, what has no most is blue, and how full a disk is goes by that', () =>
    on(at('linux-amd'), async (page) => {
      for (const colors of ['traffic', 'heatmap']) for (const style of STYLES) {
        await choose(page, { colors, style })
        const drawn = { bars: '.mean.flat', pixels: 'stop.flat', lines: 'stop.flat' }[style]
        await card(page, 'network').locator(drawn).first().waitFor({ state: 'attached' })
        for (const part of ['network', 'disk', 'power', 'temperature']) assert.equal(await card(page, part).locator('.plot :is(.h0, .h1, .h2, .h3, .h4)').count(), 0, `${colors}, ${style}, ${part}`)
        assert.ok((await card(page, 'cpu').locator('.plot :is(.h0, .h1)').count()) > 0, `${colors}, ${style}`)
        assert.match((await card(page, 'disk').locator('.tube').getAttribute('class'))!, /\bh3\b/)
      }
    }))

  for (const theme of ['dark', 'light'] as const) {
    test(`a disk that is nearly full is as red as any warning, and told from what is free of it, in every palette of the ${theme} theme`, () =>
      on({ live: false, scene: 'disks', theme }, async (page) => {
        const overview = page.locator('[data-layer="overview"]')
        const fact = (id: string): Locator => overview.locator(`[data-id="${id}"] [data-part="disk"]`)
        /** What is red of these: the figure of a disk on the overview and its ring. */
        const reds = async (what: Locator, as: Drawn, red: number[]): Promise<boolean[]> => (await colours(what, as)).map((one) => one.join() === red.join())
        for (const colors of COLORS) {
          await choose(page, { colors, page: null, panel: null })
          await fact('linux-amd').locator('.full').waitFor()
          await fact('linux-amd').evaluate((node) => node.append(Object.assign(document.createElement('s'), { className: 'warning', style: 'color: var(--red)' })))
          const [red] = await colours(fact('linux-amd').locator('.warning'), 'color')
          // That of the host, another one and that of a WSL, but none that has room or is not judged.
          for (const [id, isRed] of [['linux-amd', true], ['local', true], ['wsl', true], ['server', false], ['top', false]] as const) {
            assert.deepEqual([await reds(fact(id).locator('b'), 'color', red!), await reds(fact(id).locator('.full'), 'stroke', red!)], [[isRed], [isRed]], `${colors}, ${id}`)
          }
          assert.equal(await fact('laptop').count(), 0, 'one that could not be read')
          for (const id of ['linux-amd', 'local'] as const) {
            const isOwn = id === 'linux-amd'
            // The page is there under the panel.
            await choose(page, { colors, page: id, panel: { host: id, part: 'disk' } })
            const disk = card(page, 'disk')
            await disk.locator('.tube').waitFor()
            await sheet(page).locator('.tube').first().waitFor()
            assert.deepEqual([await reds(disk.locator('.big'), 'color', red!), await reds(disk.locator('.tube i'), 'backgroundColor', red!), await reds(disk.locator('.ends span:last-child'), 'color', red!)], [[isOwn], [isOwn], isOwn ? [false] : [false, true]], `${colors}, on the page of ${id}`)
            const own = isOwn ? [true] : [false, true, false]
            assert.deepEqual([await reds(sheet(page).locator('li b'), 'color', red!), await reds(sheet(page).locator('.tube i'), 'backgroundColor', red!)], [own, own], `${colors}, in the panel of ${id}`)
            const [full] = await lightness(sheet(page).locator('.tube.over i'), 'backgroundColor')
            const [free] = await lightness(sheet(page).locator('.tube.over'), 'backgroundColor')
            assert.ok(Math.abs(full! - free!) >= 10, `${colors}: ${Math.round(full!)} and ${Math.round(free!)}`)
          }
        }
      }))
  }

  test('a disk turns red as it gets nearly full and not before, with nothing else moving, and how the host is stays', () =>
    on({ live: false, scene: 'disks' }, async (page) => {
      const host = page.locator('[data-id="server"]')
      const fact = host.locator('[data-part="disk"]')
      const leave = (free: number): Promise<void> => page.evaluate((free) => window.fake.change((all) => all.map((one) => (one.id === 'server' ? { ...one, system: { ...one.system!, disk: { ...one.system!.disk!, totalBytes: 1e12, usedBytes: 1e12 - free } } } : one))), free)
      const isRed = async (): Promise<boolean> => (await fact.locator('b.red').count()) === 1
      const before = await placesOf(page, '[data-id="server"] :is(header, .how, .plot, .fact)')
      const how = await host.locator('.how').innerText()
      for (const [free, text, red] of [[25e9, '25 GB free', false], [25e9 - 1, '25 GB free', true], [7e9, '7 GB free', true], [31e9, '31 GB free', false]] as const) {
        await leave(free)
        await fact.locator(red ? 'b.red' : 'b:not(.red)', { hasText: text }).waitFor()
        assert.deepEqual([await isRed(), await host.locator('.how').innerText(), await placesOf(page, '[data-id="server"] :is(header, .how, .plot, .fact)')], [red, how, before], text)
      }
    }))

  test('another disk that is nearly full has its name where the disk of the host was, whole on both sides of each width at which something changes', () =>
    on({ live: false, scene: 'disks' }, async (page) => {
      const fact = page.locator('[data-id="local"] [data-part="disk"]')
      const wide: Record<number, boolean> = {}
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.equal(await seen(fact), 'Data (D:) 9 GB free', String(width))
        // The arrow that is there on pointing goes out of its box, and takes no room.
        assert.ok(await fact.locator('.name').evaluate((name) => {
          const text = document.createRange()
          text.selectNodeContents(name.firstChild!)
          return text.getBoundingClientRect().right <= name.closest('.cut')!.getBoundingClientRect().right
        }), String(width))
        wide[width] = await fact.locator('svg').first().isVisible()
      }
      assert.deepEqual([wide[350], wide[351]], [false, true], 'the ring is there where it always is')
      assert.equal(plain((await fact.getAttribute('aria-label'))!), 'Data (D:) of Windows, 9 GB free, details')
      await fact.click()
      assert.match(await seen(sheet(page).locator('main')), /Data \(D:\) 9 GB free of 1\.0 TB RECOVERY \(E:\) 1 GB free of 16 GB/)
    }))

  for (const theme of ['dark', 'light'] as const) {
    test(`the squares under the graph of the watts have the colours of what is drawn, in every palette of the ${theme} theme`, () =>
      on({ ...at('local'), scene: 'linux', theme }, async (page) => {
        for (const { colors, peaks } of tonesOf('bars')) {
          await choose(page, { colors, peaks })
          const power = card(page, 'power')
          await power.locator('li .swatch').nth(1).waitFor()
          const inks = (await colours(power.locator('li .swatch:not(.peak)'), 'backgroundColor')).join(' ')
          const layers = power.locator('.over')
          const bars = [1, 0].map(async (i) => (await colours(layers.nth(i).locator('.mean:not(.now)').first(), 'fill'))[0])
          assert.equal(inks, (await Promise.all(bars)).join(' '), colors)
        }
      }))
  }

  /** The same with the peaks over its bars. */
  const peaked = (shown: Shown, prefs: { colors?: (typeof COLORS)[number]; minutes?: number } = {}): Shown => having(shown, { peaks: true, ...prefs })
  const front = (page: Page): Locator => page.locator('[data-layer]:not([inert])')
  const peaksIn = (where: Locator): Promise<number> => where.locator('path.peak').count()

  test('the peaks are off at first, and once they are asked for they are over the bars of the overview, of a page and of its panels', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      const overview = page.locator('[data-layer="overview"]')
      /** All that there is in the overview but for the peaks, and where each thing is. */
      const rest = async (): Promise<unknown[]> => [
        await overview.locator('path:not(.peak)').evaluateAll((all) => all.map((path) => `${path.getAttribute('class')} ${path.getAttribute('d')} ${getComputedStyle(path).fill}`)),
        await placesOf(page, '[data-layer="overview"] :is(.host, .tap, .plot, .note)'),
        await overview.evaluate((layer) => (layer as HTMLElement).innerText)
      ]
      const peaked = (): Promise<number[]> => Promise.all(['cpu', 'gpu', 'memory'].map((part) => peaksIn(graph(page, 'linux-amd', part))))
      const before = await rest()
      assert.deepEqual(await peaked(), [0, 0, 0])
      await pressSettings(page, 'Appearance')
      assert.deepEqual(await choices(page, 'Show highest'), ['Off true', 'On false'])
      const settings = page.locator('[data-layer="section"]')
      const samples = settings.locator('.samples button')
      const [style, colours] = [samples.filter({ hasText: 'Bars' }), samples.filter({ hasText: 'Heatmap' })]
      assert.equal(await peaksIn(settings), 0)
      await settings.getByRole('group', { name: 'Show highest' }).getByRole('button', { name: 'On' }).click()
      // What they are is seen here, and not told.
      assert.deepEqual([await peaksIn(style), await peaksIn(colours), await peaksIn(samples.filter({ hasText: 'Lines' }))], [2, 6, 0])
      assert.equal(await settings.locator('.card', { has: page.getByRole('heading', { name: 'Show highest' }) }).innerText().then((text) => text.replace(/\s+/g, ' ').trim()), 'Show highest Off On')
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      await later(page)
      assert.deepEqual(await rest(), before)
      const [cpu, gpu, memory] = await peaked()
      assert.ok(cpu! > 0 && gpu! > 0 && memory === 0, `${cpu}, ${gpu} and ${memory}`)
      await page.reload()
      await graph(page, 'linux-amd', 'cpu').locator('.mean').first().waitFor({ state: 'attached' })
      await later(page)
      assert.deepEqual([(await saved(page)).peaks, await rest(), await overview.getByText('Highest').count()], [true, before, 0])
      await page.locator('[data-id="linux-amd"] .who').click()
      await card(page, 'cpu').locator('path.peak').first().waitFor({ state: 'attached' })
      for (const part of ['cpu', 'gpu', 'temperature', 'power', 'network', 'disk']) assert.ok((await peaksIn(card(page, part))) > 0, part)
      await card(page, 'cpu').locator('h2 button').click()
      await sheet(page).locator('[data-graph="tot"] path.peak').first().waitFor({ state: 'attached' })
      assert.ok((await peaksIn(sheet(page).locator('li .plot'))) > 20, 'and over those of the cores')
    }))

  for (const style of ['lines', 'pixels'] as const) {
    test(`in ${style} the setting is there, greyed out, as it was left, and nothing is drawn of it`, async () => {
      const drawings = await Promise.all([false, true].map(async (peaks) => {
        let drawing: string[] = []
        await on(having({ ...at('linux-amd'), clock: 'stopped' }, { style, peaks, colors: 'grey' }), async (page) => {
          await card(page, 'cpu').locator('.plot path').first().waitFor({ state: 'attached' })
          await later(page)
          // With their colours too: in the greys those of the bars are others while there are peaks.
          drawing = await page.locator('[data-layer="page"] :is(path, stop, .swatch, .card, li)').evaluateAll((all) => all.map((one) => {
            const { fill, stroke, stopColor, backgroundColor } = getComputedStyle(one)
            return [one.getAttribute('d'), fill, stroke, stopColor, backgroundColor, one.getBoundingClientRect().height].join(' ')
          }))
          assert.equal(await page.getByText('Highest').count(), 0)
          await pressSettings(page, 'Appearance')
          const settings = page.locator('[data-layer="section"]')
          const looks = (): Promise<[off: boolean[], through: number]> => settings.getByRole('group', { name: 'Show highest' }).evaluate((group) => [[...group.querySelectorAll('button')].map(({ disabled }) => disabled), Number(getComputedStyle(group).opacity)])
          const [off, through] = await looks()
          assert.deepEqual([await choices(page, 'Show highest'), off], [[`Off ${!peaks}`, `On ${peaks}`], [true, true]])
          assert.ok(through < 0.7, String(through))
          const places = await placesOf(page, '[data-layer="section"] .card')
          await settings.getByRole('group', { name: 'Graph style' }).getByRole('button', { name: 'Bars' }).click()
          await card(page, 'cpu').locator(peaks ? 'path.peak' : '.mean').first().waitFor({ state: 'attached' })
          assert.deepEqual([await looks(), await placesOf(page, '[data-layer="section"] .card')], [[[false, false], 1], places])
        })
        return drawing
      }))
      assert.ok(drawings[0]!.length > 20)
      assert.deepEqual(drawings[1], drawings[0])
    })
  }

  /** All that a page or a panel draws and says but for the peaks: every bar, what is beside the graphs, and what a
   *  screen reader is told, of each stretch of each graph too. */
  type Whole = { peaks: number; bars: string[]; texts: string[]; spoken: string; heard: Told[] }
  async function wholeOf(page: Page): Promise<Whole> {
    const layer = front(page)
    const all = await layer.evaluate((layer) => ({
      peaks: layer.querySelectorAll('.plot path.peak').length,
      bars: [...layer.querySelectorAll('.plot path:not(.peak)')].map((path) => `${path.getAttribute('class')} ${path.getAttribute('d')}`),
      texts: [...layer.querySelectorAll<HTMLElement>('.scale, .hours, .limit, .figures, dl, table')].map((one) => `${one.innerText} ${one.getAttribute('style')}`)
    }))
    const spoken = await layer.ariaSnapshot()
    const heard: Told[] = []
    // Those that are alone in their card, or in a part of it with a name: not each core.
    for (const one of await layer.locator('.card:not(:has(ol)), [data-graph], .tap').all()) if ((await one.locator('.plot').count()) === 1) heard.push(...(await along(page, one, '.figure, .note, h2 b, h2 small, h3, td')))
    return { ...all, spoken, heard }
  }
  for (const [scene, host, part] of [['three', null, undefined], ['limit', null, undefined], ['three', 'linux-amd', undefined], ['linux', 'local', undefined], ['three', 'linux-amd', 'cpu'], ['linux', 'local', 'power'], ['three', 'local', 'network'], ['three', 'local', 'battery'], ['linux', 'local', 'temperature']] as const) for (const minutes of [30, 360]) {
    test(`with the peaks, the bars and the scale of ${scene}/${host ?? 'overview'} ${part ?? (host ? 'page' : '')} in ${minutes} minutes are as they were, and so is all that is said of them`, async () => {
      const seen: Record<string, Whole> = {}
      await Promise.all([false, true].map((peaks) => on(having({ ...at(host, part), scene, clock: 'stopped' }, { minutes, peaks }), async (page) => {
        await front(page).locator('.plot :is(.mean, .body)').first().waitFor({ state: 'attached' })
        await page.clock.runFor(2_000)
        seen[String(peaks)] = await wholeOf(page)
      })))
      const [without, all] = [seen.false!, seen.true!]
      assert.deepEqual([without.peaks, all.peaks > 0], [0, part !== 'battery'])
      assert.ok(all.bars.length > 0 && all.heard.length >= 30, `${all.bars.length} and ${all.heard.length}`)
      assert.deepEqual({ ...all, peaks: 0 }, without)
    })
  }

  /** Opens the panel of each component of the page that is open, one after another. */
  async function eachPanel(page: Page, look: (part: string) => Promise<void>): Promise<void> {
    await card(page, 'cpu').locator('h2 button').first().click()
    const parts = await sheet(page).locator('nav button').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label')!))
    for (const part of parts) {
      await sheet(page).locator('nav').getByRole('button', { name: part, exact: true }).click()
      await sheet(page).locator('h1', { hasText: part }).waitFor()
      await page.waitForFunction(() => [...document.querySelectorAll('[data-layer="part"] .plot')].every((plot) => plot.querySelector('path')))
      await look(part)
    }
    await page.keyboard.press('Escape')
    await sheet(page).waitFor({ state: 'detached' })
  }
  /** What fills up and a battery have no peaks. */
  const NEVER = ['mem', 'pressure', 'bat', 'flow']
  /** The first graph of a panel that was read and can have peaks, if there is one. A steady one has none for now, and says
   *  what they are too: that would come and go. */
  const firstRead = async (page: Page): Promise<string[]> =>
    (await sheet(page).locator('[data-graph]:not(:has([data-graph])):has(.plot path)').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.graph!))).filter((id) => id !== 'days' && !NEVER.includes(id)).slice(0, 1)

  /** With both sides of each width at which something of a page changes. */
  const EDGES = [...WIDTHS, 255, 261, 262, 280, 281]
  /** From this width on, what the peaks are has room beside User and System. */
  const ONE_LINE = 262
  /** How tall each card of the page is at each width, and what goes under the graph of its processor. */
  const tallAt = async (page: Page, widths: readonly number[]): Promise<{ width: number; cpu: number; others: string; words: string[]; apart: number[] }[]> => {
    const all = []
    for (const width of widths) {
      await resize(page, width, 1_400)
      all.push(await page.evaluate((width) => {
        const cards = [...document.querySelectorAll<HTMLElement>('[data-layer="page"] [data-part]')]
        const cpu = cards.find((card) => card.dataset.part === 'cpu')!
        const said = [...cpu.querySelectorAll('.zone > ul > li')]
        const boxes = said.map((one) => one.getBoundingClientRect())
        return {
          width,
          cpu: cpu.getBoundingClientRect().height,
          others: cards.filter((card) => card !== cpu).map((card) => `${card.dataset.part} ${card.getBoundingClientRect().height}`).join(),
          words: said.map((one) => /User|System|Highest/.exec(one.textContent!)![0]),
          // How far each is from the one before it, or -1 if it is in another line.
          apart: boxes.slice(1).map((box, i) => (box.top === boxes[i]!.top ? Math.round(box.left - boxes[i]!.right) : -1))
        }
      }, width))
    }
    return all
  }
  /** What `tallAt` gives with the peaks and without them, compared. */
  function assertAsTall(without: Awaited<ReturnType<typeof tallAt>>, all: Awaited<ReturnType<typeof tallAt>>, isDrawn: boolean, what: string): void {
    for (const [i, { width, cpu, others, words, apart }] of all.entries()) {
      const where = `${what}, ${width} px`
      const isBeside = width >= ONE_LINE
      assert.ok(others.split(',').length >= 4, others)
      assert.equal(others, without[i]!.others, where)
      assert.deepEqual([without[i]!.words, words], [['User', 'System'], isDrawn ? ['User', 'System', 'Highest'] : ['User', 'System']], where)
      if (isDrawn) assert.deepEqual(apart, [16, isBeside ? 16 : -1], where)
      if (isBeside || !isDrawn) assert.equal(cpu, without[i]!.cpu, where)
    }
  }

  // One with no GPU, and one with four.
  for (const [scene, host] of [['sparse', 'local'], ['gpus', 'four']] as const) {
    // A palette changes no width and no panel: only the first is looked at where the styles change and in each panel, which
    // is of one colour in one theme and goes by the height in the other. Lines and pixels have nothing to tell in any.
    for (const [style, theme, palettes] of [['bars', 'dark', COLORS], ['bars', 'light', [...COLORS].reverse()], ['lines', 'dark', ['blue']], ['pixels', 'light', ['blue']]] as const) {
      test(`what the peaks are is told once on the page, beside User and System, and once in each panel, and makes no other card taller: ${scene}/${host} in ${style}, in the ${theme} theme`, () =>
        on({ ...having(at(host), { style }), scene, theme, height: 1_400, clock: 'stopped' }, async (page) => {
          const isDrawn = style === 'bars'
          for (const colors of palettes) {
            const isFirst = colors === palettes[0]
            const seen = []
            for (const peaks of [false, true]) {
              await choose(page, { colors, peaks })
              await card(page, 'cpu').locator('.plot path').first().waitFor({ state: 'attached' })
              seen.push(await tallAt(page, isFirst ? EDGES : [406]))
            }
            assertAsTall(seen[0]!, seen[1]!, isDrawn, colors)
            assert.deepEqual(await highestAt(front(page)), isDrawn ? ['cpu'] : [], colors)
            if (!isFirst) continue
            let count = 0
            await eachPanel(page, async (part) => {
              const first = isDrawn ? await firstRead(page) : []
              count += first.length
              assert.deepEqual([await highestAt(front(page)), await named(front(page))], [first, first.length], `${part}, ${colors}`)
            })
            assert.ok(isDrawn ? count >= 3 : count === 0, String(count))
          }
        }))
    }

    for (const [minutes, widths, where] of [[30, Array.from({ length: 321 }, (_, i) => 240 + i), 'at any width'], [360, EDGES, 'where the styles change']] as const) test(`nor does it ${where}: ${scene}/${host} in ${minutes} minutes`, async () => {
      const [without, all] = await Promise.all([false, true].map(async (peaks) => {
        let seen: Awaited<ReturnType<typeof tallAt>> = []
        await on(having({ ...at(host), scene, height: 1_400, clock: 'stopped' }, { peaks, minutes }), async (page) => {
          await card(page, 'cpu').locator(peaks ? 'path.peak' : '.mean').first().waitFor({ state: 'attached' })
          await later(page)
          seen = await tallAt(page, widths)
        })
        return seen
      }))
      assertAsTall(without!, all!, true, `${minutes} minutes`)
    })
  }

  for (const [scene, host] of [['three', 'linux-amd'], ['three', 'local'], ['linux', 'local'], ['linux', 'server'], ['macs', 'local'], ['sparse', 'basic']] as const) {
    test(`what the peaks are is told once on the page and in each panel, also where User and System are not told apart: ${scene}/${host} in six hours`, () =>
      on(peaked({ ...at(host), scene }, { minutes: 360 }), async (page) => {
        await card(page, 'cpu').locator('path.peak').first().waitFor({ state: 'attached' })
        assert.deepEqual([await highestAt(front(page)), await named(front(page))], [['cpu'], 1])
        await eachPanel(page, async (part) => {
          const first = await firstRead(page)
          assert.deepEqual([await highestAt(front(page)), await named(front(page))], [first, first.length], part)
        })
      }))
  }

  /** How many times it is said what the peaks are: not how high they got, "Highest, 12:03". */
  const named = (where: Locator): Promise<number> => where.getByText('Highest', { exact: true }).count()

  test('what the peaks are is told by the next graph of a panel when the first was never read', async () =>
    void (await Promise.all((['gput', 'cput'] as const).map((never) => on(peaked({ ...at('local', 'temperature'), scene: 'linux', clock: 'stopped' }), async (page) => {
      await sheet(page).locator('[data-graph="gput"] path.peak').first().waitFor({ state: 'attached' })
      assert.deepEqual(await highestAt(sheet(page)), ['cput'])
      await neverRead(page, never)
      assert.deepEqual([await highestAt(sheet(page)), await named(sheet(page))], [[never === 'cput' ? 'gput' : 'cput'], 1], never)
    })))))

  test('nor is it told while the six hours are on their way, and nothing moves as they come', () =>
    on({ ...peaked({ ...at('linux-amd'), clock: 'stopped' }), height: 2_600 }, async (page) => {
      await card(page, 'cpu').locator('path.peak').first().waitFor({ state: 'attached' })
      await answers(page, 'fleet.minutes', 'late')
      await cover(page, '6 hours')
      await later(page)
      assert.deepEqual([await named(front(page)), await peaksIn(front(page))], [0, 0])
      const before = await placesOf(page, '[data-layer="page"] :is([data-part], .plot)')
      await page.evaluate(() => window.answer())
      await card(page, 'cpu').locator('path.peak').first().waitFor({ state: 'attached' })
      assert.equal(await named(front(page)), 1)
      assert.deepEqual(await placesOf(page, '[data-layer="page"] :is([data-part], .plot)'), before)
    }))

  for (const [how, peaks] of [['with the peaks', true], ['without them', false]] as const) for (const [scene, host, minutes, time] of [['linux', 'local', 30, /^30\smin$/], ['laptops', 'laptop', 360, /^\dh\s\d+m$/], ['three', 'linux-amd', 5, /^5\smin$/], ['three', 'wsl', 30, /^30\smin$/]] as const) {
    test(`a graph that is pointed at says when, and no card changes its height for that nor with the longest figures, at any width, ${how}: ${scene}/${host} in ${minutes} minutes`, () =>
      on(having({ ...at(host), scene, height: 1_400, css: FONT }, { peaks, minutes }), async (page) => {
        await card(page, 'cpu').locator('.mean').first().waitFor({ state: 'attached' })
        await card(page, 'network').getByText(time).waitFor()
        await page.evaluate(() => document.fonts.load('11px Geist'))
        const wrong: string[] = []
        for (let width = 256; width <= 560; width += 1) {
          await resize(page, width, 1_400)
          wrong.push(...(await page.evaluate(async (width) => {
            const cards = [...document.querySelectorAll<HTMLElement>('[data-layer="page"] [data-part]')].filter((card) => ['cpu', 'power', 'network', 'disk'].includes(card.dataset.part!))
            /** How tall each card is, where its graph is and in which line it says what the peaks are: along it, that goes after two figures. */
            const tall = (): string => cards.map((card) => [card.getBoundingClientRect().height, ...[...card.querySelectorAll('.plot, .zone > ul .swatch.peak')].map((one) => { const { x, y } = one.getBoundingClientRect(); return (one.matches('.plot') ? [x, y] : [y]).map(Math.round) })].join('/')).join()
            const textsOf = (all: Iterable<Element>): Text[] => [...all].flatMap((one) => {
              const [walk, texts] = [document.createTreeWalker(one, NodeFilter.SHOW_TEXT), [] as Text[]]
              while (walk.nextNode()) texts.push(walk.currentNode as Text)
              return texts
            })
            /** Writes the longest that there can be in every figure, large or under its graph, and gives what puts them back. */
            const lengthen = (): (() => void) => {
              const texts = textsOf(cards.flatMap((card) => [...card.querySelectorAll('.zone > ul b, .figures .big, .figures .note')]))
              const before = texts.map(({ data }) => data)
              // Both parts of the processor come to 100% at most.
              for (const text of texts) text.data = text.data.replace(/^([↓↑]?)[\d.,<]+$/, '$1888').replace(/[\d.,<]+(?=\s?(?:[KMG]B|[KMG]\/s|W))/g, '888').replace(/[KG](?=B|\/s)/g, 'M').replace(/^\d+%$/, '58%')
              return () => texts.forEach((text, i) => (text.data = before[i]!))
            }
            /** What can be read in a card of a time: each character of it that nothing cuts, nor the dots that say so. */
            const timeIn = (card: Element): string => textsOf(card.querySelectorAll('.zone > ul, .figures')).map((text) => {
              const time = /\d\d:[\d:-]+|^-\d\d:\d\d$/.exec(text.data)
              if (!time) return ''
              const cuts: DOMRect[] = []
              for (let box = text.parentElement!; box !== card; box = box.parentElement!) {
                const { overflowX, textOverflow } = getComputedStyle(box)
                const { x, y, width, height } = box.getBoundingClientRect()
                if (overflowX !== 'visible') cuts.push(new DOMRect(x, y, width - (textOverflow === 'ellipsis' && box.scrollWidth > box.clientWidth ? 9 : 0), height))
              }
              return [...time[0]].filter((_, i) => {
                const range = document.createRange()
                range.setStart(text, time.index + i)
                range.setEnd(text, time.index + i + 1)
                const { width, right, bottom } = range.getBoundingClientRect()
                return width > 0 && cuts.every((cut) => right < cut.right + 0.5 && bottom < cut.bottom + 2)
              }).join('')
            }).join('')
            const [out, rest] = [[] as string[], tall()]
            const check = (what: string): void => {
              if (tall() !== rest) out.push(`${width}, ${what}: ${rest} to ${tall()}`)
              const back = lengthen()
              if (tall() !== rest) out.push(`${width}, ${what}, the longest: ${rest} to ${tall()}`)
              back()
            }
            check('as it is')
            for (const card of cards) for (const plot of card.querySelectorAll('.plot')) {
              const { left, width, top } = plot.getBoundingClientRect()
              plot.dispatchEvent(new PointerEvent('pointermove', { clientX: left + width * 0.8, clientY: top + 5, bubbles: true }))
              await Promise.resolve()
              const what = `${card.dataset.part} pointed at`
              check(what)
              // Whole, or at least when it starts.
              const when = /^[\d:-]+(?=: )/.exec(plot.getAttribute('aria-valuetext')!)![0]
              const isTold = (): boolean => timeIn(card).length >= 5 && when.startsWith(timeIn(card))
              if (!isTold()) out.push(`${innerWidth}, ${what}: "${timeIn(card)}" of ${when}`)
              const back = lengthen()
              if (!isTold()) out.push(`${innerWidth}, ${what}, the longest: "${timeIn(card)}" of ${when}`)
              back()
              plot.dispatchEvent(new PointerEvent('pointerleave'))
              await Promise.resolve()
            }
            return out
          }, width)))
        }
        assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length}`)
      }))
  }

  test('between a bar and its peak there is always some of the card, for they can be as light as each other', () =>
    on(peaked({ ...at('local'), scene: 'limit' }, { minutes: 360 }), async (page) => {
      await page.locator('[data-layer="page"] path.peak').first().waitFor({ state: 'attached' })
      const found = await page.locator('[data-layer="page"] .plot').evaluateAll((plots) => plots.flatMap((plot) => {
        const { width, height } = plot.getBoundingClientRect()
        const count = Number(plot.getAttribute('aria-valuemax'))
        // What covers each point of the middle of each bar: the graph is one or several drawings, one over another.
        const drawings = [...plot.querySelectorAll('svg')].filter((svg) => svg.clientHeight === Math.round(height))
        if (!drawings.some((svg) => svg.querySelector('.peak'))) return []
        return Array.from({ length: count }, (_, k) => {
          const x = ((k + 0.5) * width) / count
          const at = (y: number): string => drawings.flatMap((svg) => [...svg.querySelectorAll<SVGPathElement>('path')].filter((path) => path.isPointInFill(new DOMPoint(x, y))).map((path) => (path.classList.contains('peak') ? 'peak' : 'bar'))).sort()[0] ?? 'card'
          const all = Array.from({ length: Math.floor(height * 4) }, (_, i) => at(i / 4 + 0.1))
          return all.filter((what, i) => what !== all[i - 1]).join(' ')
        })
      }))
      const over = found.filter((column) => column.includes('peak'))
      assert.ok(over.length > 20, String(over.length))
      assert.deepEqual([...new Set(over.map((column) => column.replace(/^card /, '')))], ['peak card bar'])
    }))

  for (const theme of ['dark', 'light'] as const) {
    test(`the peaks are of the same grey in every palette, over a limit and under the zero too, in the ${theme} theme`, () =>
      on(peaked({ ...at('local'), scene: 'limit', theme }, { minutes: 360 }), async (page) => {
        const greys: number[][] = []
        for (const colors of COLORS) {
          await choose(page, { colors, page: null })
          await graph(page, 'local', 'cpu').locator('path.peak').first().waitFor({ state: 'attached' })
          greys.push(...(await colours(page.locator('[data-layer="overview"] path.peak'), 'fill')))
          await choose(page, { page: 'local' })
          await card(page, 'network').locator('.down path.peak').first().waitFor({ state: 'attached' })
          assert.ok((await card(page, 'cpu').locator('.mean.over').count()) > 1)
          const [drawn, marks] = [await colours(page.locator('[data-layer="page"] path.peak'), 'fill'), await colours(page.locator('[data-layer="page"] .swatch.peak'), 'backgroundColor')]
          assert.ok(drawn.length > 5 && marks.length === 1, `${drawn.length} and ${marks.length}`)
          greys.push(...drawn, ...marks)
        }
        // What is see-through twice can be a hair from what is so once.
        const apart = greys.map((grey) => Math.max(...grey.map((part, i) => Math.abs(part - greys[0]![i]!))))
        assert.ok(Math.max(...apart) < 0.01, String(Math.max(...apart)))
      }))

    test(`in the palette of the greys the peaks, what the programs take and what the system does differ in how light they are, in the ${theme} theme`, () =>
      on(peaked({ ...at('local'), scene: 'limit', theme }, { colors: 'grey', minutes: 360 }), async (page) => {
        for (const where of [card(page, 'cpu'), sheet(page).locator('[data-graph="tot"]')]) {
          await where.locator('path.peak').first().waitFor({ state: 'attached' })
          const marks = await lightness(where.locator('li .swatch'), 'backgroundColor')
          const [user, system, highest] = marks as [number, number, number]
          const all = marks.map(Math.round).join()
          assert.ok(marks.length === 3 && Math.min(Math.abs(user - system), Math.abs(system - highest), Math.abs(user - highest)) >= 15, all)
          // The same as is drawn.
          const [whole, part] = [layersOf(where).nth(0), layersOf(where).nth(1)]
          const bars = '.mean:not(.over):not(.now)'
          const drawn = [(await lightness(part.locator(bars), 'fill'))[0]!, (await lightness(whole.locator(bars), 'fill'))[0]!, (await lightness(whole.locator('.peak'), 'fill'))[0]!]
          assert.ok(drawn.every((light, i) => Math.abs(light - marks[i]!) < 0.5), `${drawn.map(Math.round)} and ${all}`)
          if (!(await sheet(page).count())) await card(page, 'cpu').locator('h2 button').click()
        }
      }))
  }

  test('a peak steps back with its bar while another one is read', () =>
    on(peaked({ ...at('linux-amd', 'gpu'), clock: 'stopped' }), async (page) => {
      const usage = sheet(page).locator('[data-graph="gpu"]')
      const seenThrough = (): Promise<string[]> => usage.locator('.plot path').evaluateAll((all) => all.map((path) => `${path.getAttribute('class')} ${getComputedStyle(path).opacity}`).sort())
      await usage.locator('path.peak').waitFor({ state: 'attached' })
      assert.ok((await seenThrough()).every((path) => path.endsWith(' 1')))
      await usage.locator('.plot').focus()
      for (let i = 0; i < 20 && !(await usage.locator('.reading path.peak.now').count()); i += 1) await page.keyboard.press('ArrowLeft')
      assert.deepEqual(await seenThrough(), ['mean 0.45', 'mean now 1', 'peak 0.45', 'peak now 1'])
    }))

  test('a battery has its history, green while it was charging, and what is only estimated cannot be read off it', () =>
    on({ ...at('local'), clock: true }, async (page) => {
      const battery = card(page, 'battery')
      const plot = battery.locator('.plot')
      await plot.scrollIntoViewIfNeeded()
      assert.deepEqual(await battery.locator('.chart li').allInnerTexts(), ['Level', 'Charging', 'Estimated'])
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^Now: 17%\. Estimated: 0% at about \d\d:\d\d$/)
      const before = await battery.innerText()
      const [past, next] = [(await plot.boundingBox())!, (await battery.locator('.estimated').boundingBox())!]
      assert.ok(Math.abs(past.x + past.width - next.x) < 1 && next.width > 50, 'one after the other')
      for (const share of [0.05, 0.5, 0.95]) {
        await page.mouse.move(next.x + next.width * share, next.y + next.height - 3)
        await later(page)
        assert.deepEqual([await battery.innerText(), await page.locator('.reading').count()], [before, 0], 'it has not been read')
      }
      await page.mouse.move(past.x + 4, past.y + 40)
      await battery.locator('.figures .note', { hasText: /^\d\d:\d\d-\d\d:\d\d$/ }).waitFor()
      // Its last bar is the newest reading, and the keys go no further.
      await plot.focus()
      await page.keyboard.press('End')
      await page.keyboard.press('ArrowRight')
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^\d\d:\d\d:\d\d: 17%$/)
      assert.equal(await battery.locator('.fill, .tube').count(), 0)
    }))

  test('while the graph of a battery is read, the one beside the figure has what the figure says', () =>
    on({ ...at('local'), clock: true }, async (page) => {
      const battery = card(page, 'battery')
      const plot = battery.locator('.plot')
      await plot.scrollIntoViewIfNeeded()
      const cell = async (): Promise<[full: number, look: string]> => [Math.round(await battery.locator('.cell i').evaluate((one) => (one as HTMLElement).offsetWidth / one.parentElement!.clientWidth * 100) / 10), (await battery.locator('.cell').getAttribute('class'))!.replace(/ ?(cell|svelte-\w+) ?/g, '')]
      assert.equal((await cell())[1], 'low')
      const box = (await plot.boundingBox())!
      // It went from 24% down to 18%, up to 33% while it charged and down again.
      const read = async (minute: number): Promise<number> => {
        await page.mouse.move(box.x + (box.width * minute) / 30, box.y + 40)
        await battery.locator('.figures .note', { hasText: /^\d\d:\d\d-\d\d:\d\d$/ }).waitFor()
        await drawn(page)
        const figure = Number.parseInt((await battery.locator('.figures .big').innerText())!)
        const wide = await battery.locator('.cell i').evaluate((one) => Number.parseFloat((one as HTMLElement).style.width))
        assert.ok(Math.abs(figure - wide) <= 1, `${figure}% and ${wide}%`)
        return figure
      }
      assert.ok((await read(12)) > 20)
      assert.equal((await cell())[1], 'plugged', 'green while it was charging')
      assert.ok((await read(3)) > 18)
      assert.equal((await cell())[1], '', 'and neither that nor the red of now')
      await page.mouse.move(2, 2)
      await battery.getByText('15 min left').waitFor()
      assert.equal((await cell())[1], 'low')
    }))

  test('however soon a battery is empty or full, "Now" does not touch the hour of that', async () => {
    for (const width of [264, 300, 406]) {
      await on({ ...at('local'), width }, async (page) => {
        for (const minutesRemaining of [1, 2, 3, 5, 10, 25, 90]) {
          await page.evaluate((minutesRemaining) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'local' ? { ...machine, system: { ...machine.system!, battery: { ...machine.system!.battery!, minutesRemaining } } } : machine))), minutesRemaining)
          await card(page, 'battery').getByText(minutesRemaining === 90 ? '1h 30m left' : `${minutesRemaining} min left`).waitFor()
          const [first, now, last] = await card(page, 'battery').locator('.ends span').evaluateAll((all) => all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => ({ left, right })))
          assert.ok(first!.right + 3 <= now!.left && now!.right + 3 <= last!.left, `${width} px, ${minutesRemaining} min: ${JSON.stringify([first, now, last])}`)
        }
      })
    }
  })

  test('one that charges and does not say for how long has an estimate that is said to be so', () =>
    on({ ...at('local'), scene: 'laptops' }, async (page) => {
      const note = card(page, 'battery').locator('.figures .note')
      assert.match(plain((await note.textContent())!), /^about (1h 0m|59 min) to go\. An estimate from how fast it has been going: the system does not say\.$/)
      assert.deepEqual(await card(page, 'battery').locator('.chart li').allInnerTexts(), ['Charging', 'Estimated'])
      assert.match(plain((await card(page, 'battery').locator('.plot').getAttribute('aria-valuetext'))!), /^Now: 60%\. Estimated: 100% at about \d\d:\d\d$/)
    }))

  test('each thing a battery can be doing is told on its card and in its panel', async () => {
    const said: Record<string, [card: RegExp, flow: RegExp, health: RegExp | null]> = {
      local: [/^62 % 31 min to go · \+4\d W$/, /^Power into the battery \+4\d W$/, /^Health 193 cycles 81 % 46\.2 Wh now 57\.0 Wh new$/],
      roaming: [/^47 % 2h 10m left · 1\d W$/, /^Power the whole laptop 1\d W$/, /^Health 212 cycles 86 % 64\.5 Wh now 75\.0 Wh new$/],
      topped: [/^100 % charged$/, /^Power in or out 0 W$/, /^Health 4 cycles 100 % 58\.6 Wh now 57\.0 Wh new$/],
      untold: [/^47 % 2h 10m left · 1\d W$/, /^Power the whole laptop 1\d W$/, null],
      two: [/^68 % 6h 42m left · [\d.]+ W$/, /^Power the whole laptop [\d.]+ W$/, /^Health 193 \+ 45 cycles 81 % 92\.9 Wh now 114\.0 Wh new$/],
      weak: [/^71 % 4h 28m left · plugged in · −[\d.]+ W$/, /^Power out of the battery −[\d.]+ W$/, /^Health 88 % 50\.4 Wh now 57\.0 Wh new$/]
    }
    await Promise.all(Object.entries(said).map(([id, [card_, flow, health]]) => on({ ...at(id), scene: 'batteries' }, async (page) => {
      assert.match(await seen(card(page, 'battery').locator('.figures')), card_, id)
      await card(page, 'battery').click()
      await sheet(page).locator('[data-graph="bat"]').waitFor()
      const [title, bar] = [sheet(page).locator('[data-graph="flow"] h2'), sheet(page).locator('.card').filter({ has: page.locator('.tube.tall') }).filter({ hasText: 'Health' })]
      assert.match(await seen(title), flow, id)
      if (health) assert.match(await seen(bar), health, id)
      else assert.equal(await bar.count(), 0, id)
      assert.equal(await sheet(page).locator('.red, .over').filter({ visible: true }).count(), 0, `${id}: nothing of it is a warning`)
    })))
  })

  test('where the watts do not fit on the card of a battery they go, and the time that is left is always whole', async () => {
    const parts = (page: Page): Promise<{ time: boolean; watts: boolean; within: boolean }> => card(page, 'battery').locator('.figures').evaluate((figures) => {
      const line = figures.querySelector('.tail')!
      const box = line.getBoundingClientRect()
      const [time, watts] = [...line.children].map((one) => one.getBoundingClientRect())
      const note = line.children[0]!
      return { time: note.scrollWidth <= note.clientWidth && time!.top < box.bottom, watts: watts!.top < box.bottom - 2, within: figures.scrollWidth <= figures.clientWidth }
    })
    /** Its next reading goes on from the last one there is. */
    const become = (page: Page, watts: number, battery: Partial<BatteryReading>): Promise<void> =>
      page.evaluate(([watts, battery]) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'local' ? { ...machine, history: { ...machine.history, bw: machine.history.t.map(() => watts) }, system: { ...machine.system!, battery: { ...machine.system!.battery!, ...battery } } } : machine))), [watts, battery] as const)
    await Promise.all([264, 300, 406, 540].map((width) => on({ ...at('local'), scene: 'batteries', width }, async (page) => {
      const fits: Record<string, boolean> = {}
      for (const [minutesRemaining, time] of [[7, '7 min to go'], [31, '31 min to go'], [130, '2h 10m to go'], [1_439, '23h 59m to go'], [6_000, '4d 4h to go']] as const) for (const [watts, shown] of [[4.2, '\\d\\.\\d'], [42, '4\\d'], [142, '14\\d']] as const) {
        await become(page, watts, { minutesRemaining })
        await card(page, 'battery').locator('.figures', { hasText: new RegExp(`${time.replaceAll(' ', '\\s')}.*\\+${shown}\\sW`) }).waitFor()
        const now = await parts(page)
        assert.deepEqual([now.time, now.within], [true, true], `${width} px, ${time}, ${watts} W`)
        fits[`${time} ${watts}`] = now.watts
      }
      assert.equal(fits['31 min to go 42'], true, `${width} px: ${JSON.stringify(fits)}`)
      // With the longest there is, the watts are what goes.
      await become(page, -8, { state: 'discharging', source: 'ac', minutesRemaining: 1_439, watts: -8 })
      await card(page, 'battery').getByText('23h 59m left · plugged in').waitFor()
      if (width === 300) assert.equal((await parts(page)).watts, false, 'they are on a line that is not seen')
    })))
  })

  test('the watts of only one chip have what they come to', () =>
    on({ ...at('local', 'power'), scene: 'laptops' }, async (page) => {
      const told = (await sheet(page).locator('[data-graph="cpuw"] dl > div').allInnerTexts()).map((text) => plain(text).replace(/\s+/g, ' '))
      assert.deepEqual(told.map((text) => text.replace(/[\d.]+(?= W)/, '#').replace(/\d\d:\d\d/, 'then')), ['Highest, then # W', 'Lowest, then # W', 'Average # W', 'In 30 min # Wh'])
    }))

  test('while a GPU sleeps, what the processor draws is still there, alone and with no total', () =>
    on({ ...at('dozing', 'power'), scene: 'laptops' }, async (page) => {
      const power = sheet(page).locator('[data-graph="power"]')
      const plot = power.locator('.plot')
      const { width } = (await plot.boundingBox())!
      const [whole, cpu] = await plot.locator('svg').evaluateAll((all) => all.map((svg) => [...svg.querySelectorAll('.mean')].flatMap((bars) => bars.getAttribute('d')!.match(/M/g) ?? []).length))
      assert.deepEqual([cpu, whole! > 6 && whole! < 15], [30, true], `${whole} of both`)
      await plot.hover({ position: { x: width / 2, y: 60 } })
      await power.locator('th.now', { hasText: /^\d\d:\d\d-\d\d:\d\d$/ }).waitFor()
      assert.deepEqual((await power.locator('td.now').allInnerTexts()).map((text) => plain(text).replace(/\d+/, '#')), ['# W', '–', '–'])
      assert.equal(await power.locator('h2 b').innerText(), '–')
    }))

  test('a battery that has always been full has its watts all the same, flat in the middle', () =>
    on({ ...at('docked', 'battery'), scene: 'batteries' }, async (page) => {
      const drawn = ':is(.mean, .line, .pixels)'
      const flow = sheet(page).locator('[data-graph="flow"]')
      for (const style of STYLES) {
        await choose(page, { style })
        await flow.locator('.plot').locator(drawn).first().waitFor({ state: 'attached' })
        // How far from its middle and from its sides what is drawn gets.
        const [up, down, left, right] = (await flow.locator('.plot').evaluate((plot, what) => {
          const box = plot.getBoundingClientRect()
          const all = [...plot.querySelectorAll(what)].map((path) => path.getBoundingClientRect())
          const middle = box.top + box.height / 2
          return [middle - Math.min(...all.map(({ top }) => top)), Math.max(...all.map(({ bottom }) => bottom)) - middle, Math.min(...all.map(({ left }) => left)) - box.left, box.right - Math.max(...all.map(({ right }) => right))]
        }, drawn)) as [number, number, number, number]
        assert.ok([up, down, left, right].every((px) => Math.abs(px) <= 5), `${style}: ${[up, down, left, right]}`)
      }
      assert.equal(await seen(flow.locator('h2')), 'Power in or out 0 W')
      assert.equal(await said(flow.locator('.plot')), 'Now: 0 W')
    }))

  test('one that does not say its watts has only its level', () =>
    on({ ...at('laptop', 'battery'), scene: 'odd' }, async (page) => {
      const level = sheet(page).locator('[data-graph="bat"]')
      assert.deepEqual([await level.locator('.chart li').allInnerTexts(), await level.locator('.estimated').count(), await level.locator('.charging').count()], [['Level'], 0, 0])
      assert.match(await level.innerText(), /charged/)
    }))

  test('a disk keeps its bar, and what is read and written has its own figures under its graph', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const disk = card(page, 'disk')
      const before = plain(await disk.innerText())
      assert.match(before, /590\s*GB\s+free[\s\S]*69% used\s+1\.9 TB/)
      await disk.locator('.plot').scrollIntoViewIfNeeded()
      const box = (await disk.locator('.plot').boundingBox())!
      await page.mouse.move(box.x + box.width / 2, box.y + 5)
      await disk.getByText(/^\d\d:\d\d-\d\d:\d\d$/).waitFor()
      const reading = plain(await disk.innerText())
      assert.match(reading, /590\s*GB\s+free/, 'how much room there is is not of that graph')
      assert.match(plain((await disk.locator('.plot').getAttribute('aria-valuetext'))!), /: Read [\d.]+ [KMG]B\/s, Written [\d.]+ [KMG]B\/s$/)
    }))

  test('why a host is as it is, is for whoever points at the word and for a screen reader, and not in sight', () =>
    on({ live: false }, async (page) => {
      const why = 'CPU has been above 85% for 3 minutes.'
      const said = async (word: Locator): Promise<void> => {
        await word.waitFor()
        assert.match((await word.getAttribute('title'))!, /^CPU has been above 85% for \d minutes\.$/)
        assert.equal((await word.textContent())!.replace(/\d minutes/, '3 minutes'), `Strained. ${why}`)
        const seen = await word.locator('.spoken').boundingBox()
        assert.ok(seen!.width <= 1 && seen!.height <= 1)
      }
      await said(page.locator('[data-id="local"] .how > span').first())
      await page.locator('[data-id="local"] .who').click()
      await said(page.locator('[data-layer="page"] .names p > span').first())
    }))

  /** The columns of the map of cores that have something. */
  const columns = (page: Page): Promise<number> => sheet(page).locator('.map g').count()
  const askedCores = (page: Page): Promise<unknown[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.cores').map(({ input }) => input))

  /** The page of a host with the cores seen as a map in its panel. */
  const mapped = (host: string, part?: string): Shown => having(at(host, part), { cores: 'map' })
  test('each core can be read, now on the page and in the panel, and over time in its map', () =>
    on(mapped('local'), async (page) => {
      /** Every core is there with its number, and its figure goes where the one of all of them was. */
      const reads = async (where: Locator, figure: string): Promise<void> => {
        const now = await where.locator(figure).innerText()
        const box = (await where.locator('.bars').boundingBox())!
        await page.mouse.move(box.x + box.width - 2, box.y + 20)
        await where.getByText('Core 16', { exact: true }).waitFor()
        assert.notEqual(await where.locator(figure).innerText(), now)
        await page.mouse.move(2, 2)
        await where.getByText('Core 16', { exact: true }).waitFor({ state: 'detached' })
        assert.equal(await where.locator(figure).innerText(), now)
      }
      await reads(card(page, 'cpu'), '.big')
      await card(page, 'cpu').click()
      const load = sheet(page).locator('[data-graph="tot"]')
      assert.deepEqual(await load.locator('.numbers span').allInnerTexts(), Array.from({ length: 16 }, (_, i) => String(i + 1)))
      await reads(load, 'h2 b')
      const map = sheet(page).locator('.map')
      await map.scrollIntoViewIfNeeded()
      const place = (await map.boundingBox())!
      await page.mouse.move(place.x + place.width / 2, place.y + 14)
      await sheet(page).locator('h2 small', { hasText: /^\d\d:\d\d:\d\d\nCore 2: \d+%$/ }).waitFor()
      assert.deepEqual((await map.boundingBox())!, place, 'and nothing moves')
    }))

  test('with the keyboard alone, how each core is now and how it has been', () =>
    on({ ...mapped('local', 'cpu'), clock: true }, async (page) => {
      const [bars, map] = ['.bars', '.map'].map((what) => sheet(page).locator(what)) as [Locator, Locator]
      await bars.focus()
      assert.equal(await focused(page), '16 cores, now')
      assert.match(await said(bars), /^Core 1: \d+%$/)
      for (const [key, core] of [['End', 16], ['ArrowLeft', 15], ['ArrowRight', 16], ['ArrowRight', 16], ['Home', 1]] as const) {
        await page.keyboard.press(key)
        assert.match(await said(bars), new RegExp(`^Core ${core}: \\d+%$`), key)
      }
      await sheet(page).getByText('Core 1', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await sheet(page).getByText('Core 1', { exact: true }).waitFor({ state: 'detached' })
      await later(page)
      assert.deepEqual(await layers(page), ['part'], 'the first one only stops reading')
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      await map.focus()
      assert.equal(await focused(page), 'Load of each core over the last 30 minutes')
      for (const [key, core] of [['ArrowDown', 2], ['ArrowDown', 3], ['Home', 3], ['ArrowUp', 2]] as const) {
        await page.keyboard.press(key)
        assert.match(await said(map), new RegExp(`^\\d\\d:\\d\\d:\\d\\d: Core ${core}: \\d+%$`), key)
      }
    }))

  test('a processor with a long name is told whole in the details of the system at any width, and the figure of its base speed is not broken', () =>
    on({ ...at('laptop', 'system'), scene: 'odd' }, async (page) => {
      const line = sheet(page).locator('dl div').filter({ hasText: 'Processor' }).locator('dd')
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.equal(await seen(line), 'AMD Ryzen 7 PRO 7840U w/ Radeon 780M Graphics, 16 cores, 3.30 GHz')
        assert.deepEqual(await line.evaluate((dd) => {
          const text = dd.firstChild as Text
          const figure = document.createRange()
          figure.setStart(text, text.data.lastIndexOf('3.30'))
          figure.setEnd(text, text.length)
          return [dd.scrollWidth - dd.clientWidth, dd.scrollHeight - dd.clientHeight, figure.getClientRects().length]
        }), [0, 0, 1], `at ${width}`)
        assert.deepEqual(await spilt(page, 'part'), [], `at ${width}`)
      }
    }))

  /** Has the processor of every host go at this, as hot as one can be and as busy, or as `busy` says. The next reading goes
   *  on from there, and no further than what can be. */
  const goes = (page: Page, mhz: number | null, { busy = 900, cpuZone = true }: { busy?: number; cpuZone?: boolean } = {}): Promise<void> =>
    page.evaluate(([mhz, percent, cpuZone]) => window.fake.change((machines) => machines.map((machine) => ({
      ...machine, cpu: { ...machine.cpu, percent, system: 40 }, system: machine.system && { ...machine.system, temp: { cpuC: 115, gpuC: null, ...(cpuZone && { cpuZone }) }, speed: { mhz, baseMhz: 10_000 } }
    }))), [mhz, busy, cpuZone] as const)

  test('how fast the processor goes is whole beside its use at any width, and nothing moves when it changes, is not known or the graph is read', () =>
    on({ ...at('local', 'cpu'), fahrenheit: true }, async (page) => {
      const load = sheet(page).locator('[data-graph="tot"]')
      const note = load.locator('h2 > small')
      const places = (): Promise<number[][]> => placesOf(page, '[data-graph="tot"], [data-graph="tot"] :is(h2, h2 > span, .area, .parts, .cores, dl), .card')
      for (const width of WIDTHS) {
        await resize(page, width)
        await goes(page, 90_000)
        await note.getByText('10.00').waitFor()
        assert.equal(await seen(note), '239 °F · Thermal zone 10.00 GHz')
        assert.deepEqual(await note.evaluate((small) => [small.scrollWidth - small.clientWidth, small.scrollHeight - small.clientHeight]), [0, 0], `it is whole at ${width}`)
        assert.deepEqual(await spilt(page, 'part'), [], `at ${width}`)
        assert.match(await seen(sheet(page).locator('.names p')), / · 10\.00 GHz$/)
        const before = await places()
        await goes(page, 400)
        await note.getByText(/0\.[34]\d/).waitFor()
        assert.deepEqual(await places(), before, `another speed, at ${width}`)
        await goes(page, null)
        await note.getByText('GHz').waitFor({ state: 'detached' })
        assert.deepEqual(await places(), before, `none, at ${width}`)
        await load.locator('.plot').hover({ position: { x: 30, y: 40 } })
        await note.getByText(/^\d\d:\d\d/).waitFor()
        assert.deepEqual(await places(), before, `while it is read, at ${width}`)
        await page.mouse.move(2, 2)
        await note.getByText(/^\d\d:\d\d/).waitFor({ state: 'detached' })
      }
    }))

  test('on the page how fast the processor goes is after how hot it is, or under it where they do not fit, and nothing moves when it changes, is not known or the graph is read', async () =>
    void (await Promise.all((['dark', 'light'] as const).map((theme) => on({ ...at('local'), theme, fahrenheit: true }, async (page) => {
      const cpu = card(page, 'cpu')
      const note = cpu.locator('.figures > .note')
      /** The cards, and what is in this one. */
      const places = (): Promise<number[][]> => placesOf(page, '[data-layer="page"] .card, [data-layer="page"] [data-part="cpu"] :is(.figures, .zone, .zone > *)')
      /** What the note says of each thing, where it begins and ends, and whether it is in one line and can be pointed at from end
       *  to end, which only what is seen can. */
      const words = (): Promise<{ text: string; x: number; y: number; end: number; whole: boolean }[]> => note.evaluate((note) => {
        const lines = [...note.querySelectorAll('span:not(.spoken)')]
        return (lines.length ? lines.map((line) => line.lastChild!) : [note.firstChild!]).map((words) => {
          const text = document.createRange()
          text.selectNodeContents(words)
          const boxes = [...text.getClientRects()]
          const [{ x, y, right, height }] = boxes as [DOMRect]
          const [start, top, end] = [x, y, right].map(Math.round) as [number, number, number]
          return { text: words.textContent!.replaceAll('\u00a0', ' '), x: start, y: top, end, whole: boxes.length === 1 && [x + 1, right - 1].every((at) => note.contains(document.elementFromPoint(at, y + height / 2))) }
        })
      })
      const under: Record<number, string> = {}
      for (const width of WIDTHS) {
        await resize(page, width)
        for (const cpuZone of [true, false]) {
          // The longest that is told, and the longest that there is.
          for (const [mhz, text] of [[90_000, /10\.00/], [9_800, /9\.[78]\d/]] as const) {
            await goes(page, mhz, { cpuZone })
            await note.getByText(text).waitFor()
            const [heat, speed] = await words()
            assert.deepEqual([heat!.text, heat!.whole, speed!.whole], [`239 °F${cpuZone ? ' · Thermal zone' : ''}`, true, true], `at ${width}`)
            if (speed!.y > heat!.y) assert.equal(speed!.x, heat!.x, `right under it, at ${width}`)
            else assert.ok(Math.abs(speed!.x - heat!.end - 9) <= 1, `after it, with room for the dot, at ${width}`)
            assert.deepEqual(await spilt(page, 'page'), [], `at ${width}`)
          }
          const [heat, speed] = await words()
          under[width] = `${under[width] ?? ''}${speed!.y > heat!.y ? 'under ' : 'after '}`
          const before = await places()
          await goes(page, null, { cpuZone })
          await note.getByText('GHz').waitFor({ state: 'detached' })
          assert.deepEqual([await words(), await places()], [[heat], before], `none, at ${width}`)
          await goes(page, 400, { cpuZone })
          await note.getByText(/0\.[2-5]\d/).waitFor()
          const now = await words()
          assert.deepEqual([[now[0], { ...now[1], text: speed!.text }], await places()], [[heat, speed], before], `another speed, at ${width}`)
          await goes(page, 400, { cpuZone, busy: -900 })
          await cpu.locator('.big', { hasText: /^\d%/ }).waitFor()
          assert.equal((await words())[1]!.y, speed!.y, `with a shorter figure it stays in its line, at ${width}`)
          await cpu.locator('.plot').first().hover({ position: { x: 30, y: 40 } })
          await note.getByText(/^\d\d:\d\d/).waitFor()
          assert.deepEqual(await places(), before, `while it is read, at ${width}`)
          await page.mouse.move(2, 2)
          await note.getByText('GHz').waitFor()
        }
      }
      assert.deepEqual([under[240], under[406], under[560]], ['under after ', 'after after ', 'after after '])
      assert.equal(await note.getAttribute('title'), 'The average of its cores, each counted by how long it has worked.')
      assert.match(plain((await note.textContent())!), /^239 °F · 0\.\d\d GHz\. The average of its cores, each counted by how long it has worked\.$/, 'for a screen reader too')
    })))))

  test('a card is as tall, and its note in the same place, with any reading at any width', () =>
    on({ width: 4_700, height: 1_500 }, async (page) => {
      // All of them side by side, for each width to be of all at once: what takes long is to change it. And all in sight,
      // because a frame that is not does not hear of its size.
      const hosts = ([['three', 'local'], ['laptops', 'unplugged'], ['batteries', 'roaming'], ['gpus', 'four'], ['macs', 'mac-intel'], ['odd', 'local'], ['disks', 'local'], ['disks', 'linux-amd']] as const).map(([scene, host]) => ({ scene, host, origin: `http://${scene}-${host}.panel.test` }))
      for (const { scene, host, origin } of hosts) await serve(page.context(), { ...at(host), scene, css: FONT }, origin)
      await page.setContent(hosts.map(({ origin }) => `<iframe src="${origin}/" style="height:1400px"></iframe>`).join(''))
      const frames = await Promise.all((await page.locator('iframe').elementHandles()).map(async (one) => (await one.contentFrame())!))
      for (const frame of frames) {
        await frame.locator('[data-layer="page"] .figures').first().waitFor()
        await frame.evaluate(() => document.fonts.load('11px Geist'))
      }
      /** What is not in the same place with the shortest and with the longest readings, at this width. */
      const moving = async (width: number): Promise<string[]> => {
        // Once all that goes by its size has heard of it, as in `resize`.
        if (innerWidth !== width) await new Promise((resolve) => addEventListener('resize', resolve, { once: true }))
        await new Promise<void>((resolve) => new ResizeObserver((_, own) => (own.disconnect(), resolve())).observe(document.body))
        const all = [...document.querySelectorAll<HTMLElement>('[data-layer="page"] .card .figures')].flatMap((figures) => {
          const [note, unit] = [figures.querySelector<HTMLElement>('.note'), figures.querySelector('.big small')?.textContent ?? '']
          const total = /of ([\d,]+)/.exec(note?.textContent ?? '')?.[1]
          const watts = /[\d,.]{5}\sW/.test(note?.textContent ?? '') ? '8,888' : '888'
          /** The shortest that the large figure can be, a usual one and the longest. */
          const large: Record<string, string[]> = { '%': ['1', '88', '100'], '°C': ['8', '58', '108'], W: ['1.1', '28', watts], GB: total ? ['0.1', '1.1', `${total}.0`] : ['1', '28', '888'] }
          // Nothing changes where there is no figure, and that of the network has a line for what goes with it.
          if (!unit || unit.endsWith('B/s')) return []
          if (!large[unit]) throw new Error(`${unit}: how long can it be?`)
          /** The shortest and the longest of each that a note has. */
          const small: [RegExp, string, string][] = [[/[\d.,]+(?= of \d)/, '0.1', `${total}.0`], [/[\d.,]+(?=\s(?:W|°C))/, '1.1', watts], [/\d+(?=%)/, '1', '100'], [/\d+h\s\d+m/, '1h\u00a01m', '23h\u00a058m']]
          const walk = document.createTreeWalker(figures, NodeFilter.SHOW_TEXT)
          const texts: { text: Text; was: string }[] = []
          while (walk.nextNode()) if (!walk.currentNode.parentElement!.closest('.spoken')) texts.push({ text: walk.currentNode as Text, was: walk.currentNode.nodeValue! })
          return [{ figures, note, large: large[unit], small, texts, seen: [] as { said: string; at: string }[] }]
        })
        // All of them at once, for the page to be laid out only once for each.
        for (const step of [0, 1, 2]) for (const isLong of [false, true]) {
          for (const { large, small, texts } of all) for (const { text, was } of texts) text.data = text.parentElement!.matches('.big') ? large[step]! : small.reduce((said, [what, least, most]) => said.replace(what, isLong ? most : least), was)
          for (const { figures, note, texts, seen } of all) seen.push({ said: texts.map(({ text }) => text.data).join(''), at: `${figures.clientHeight}, ${note?.offsetTop}` })
        }
        for (const { texts } of all) for (const { text, was } of texts) text.data = was
        return all.flatMap(({ figures, seen: [first, ...rest] }) => {
          const other = rest.find(({ at }) => at !== first!.at)
          return other ? [`${width}, ${figures.closest<HTMLElement>('.card')!.dataset.part}: ${first!.said} at ${first!.at}, ${other.said} at ${other.at}`] : []
        })
      }
      const wrong: string[] = []
      for (let width = 240; width <= 560; width += 1) {
        await page.locator('iframe').evaluateAll((all, width) => all.forEach((one) => (one.style.width = `${width}px`)), width)
        const found = await Promise.all(frames.map((frame) => frame.evaluate(moving, width)))
        wrong.push(...found.flatMap((all, i) => all.map((one) => `${hosts[i]!.scene}/${hosts[i]!.host}, ${one}`)))
      }
      assert.deepEqual(wrong.slice(0, 12), [], `${wrong.length}`)
    }))

  test('the cards of the watts and of how hot it is do not move when a reading has a longer figure, nor back, nor while one is read', () =>
    on({ ...at('local'), css: FONT }, async (page) => {
      const watts = card(page, 'power').locator('.big')
      const where = async (): Promise<number[][]> =>
        (await placesOf(page, '[data-layer="page"] .card, [data-layer="page"] :is([data-part="power"], [data-part="temperature"]) :is(.zone, .note)')).map(([, y, , height]) => [y!, height!])
      /** Its next reading is as near to these as any is to the one before. */
      const draws = (watts: number, celsius: number): Promise<void> => page.evaluate(([watts, cpuC]) => window.fake.change((machines) => machines.map((machine) => {
        machine.history.cw?.splice(-1, 1, watts)
        return { ...machine, system: machine.system && { ...machine.system, temp: { cpuC, gpuC: null } } }
      })), [watts, celsius] as const)
      for (const width of [264, 280, 290, 406, 412, 420, 440, 480]) {
        await resize(page, width, 2_000)
        await draws(5, 9)
        await watts.getByText(/^\d\.\d/).waitFor()
        await drawn(page)
        const before = await where()
        for (const [drew, celsius, text] of [[30, 58, /^[23]\d/], [500, 108, /^\d{3}/], [5, 9, /^\d\.\d/]] as const) {
          await draws(drew, celsius)
          await watts.getByText(text).waitFor()
          await drawn(page)
          assert.deepEqual(await where(), before, `${drew} W and ${celsius} °C at ${width}`)
        }
        const drawings = (): Promise<number[][]> => placesOf(page, '[data-layer="page"] .card, [data-layer="page"] .plot')
        const still = await drawings()
        await card(page, 'power').locator('.plot').hover()
        await card(page, 'power').locator('.figures.reading').waitFor()
        assert.deepEqual(await drawings(), still, `while it is read, at ${width}`)
        await page.mouse.move(2, 2)
        await card(page, 'power').locator('.figures.reading').waitFor({ state: 'detached' })
        assert.deepEqual(await where(), before, `and once it is not, at ${width}`)
      }
    }))

  test('nor when the watts come to a thousand', () =>
    on({ ...at('local'), scene: 'odd', css: FONT }, async (page) => {
      const draws = (watts: number): Promise<void> => page.evaluate((watts) => window.fake.change((machines) => machines.map((machine) => (machine.history.gw?.splice(-1, 1, watts), machine))), watts)
      for (const width of [242, 480]) {
        await resize(page, width, 2_000)
        await draws(950)
        await card(page, 'power').locator('.big', { hasText: /^9\d\d/ }).waitFor()
        await drawn(page)
        const before = await placesOf(page, '[data-layer="page"] .card')
        await draws(1_100)
        await card(page, 'power').locator('.big', { hasText: /^1,\d{3}/ }).waitFor()
        await drawn(page)
        assert.deepEqual(await placesOf(page, '[data-layer="page"] .card'), before, `at ${width}`)
      }
    }))

  test('nor when a reading gets old, where what says so has room or would have it without the longest figure', () =>
    on({ ...at('local'), css: FONT }, async (page) => {
      const read = (ageMs: number): Promise<void> => page.evaluate((ageMs) => window.fake.change((machines) => machines.map((machine) => ({ ...machine, system: machine.system && { ...machine.system, temp: { cpuC: 58, gpuC: null, ageMs } } }))), ageMs)
      /** The card beside it can be the taller one, and hide that this one grows. */
      const where = (): Promise<number[][]> => placesOf(page, '[data-layer="page"] .card, [data-part="temperature"] .figures')
      // Between 300 and 400 px it has none in any case, and then it goes under the figure.
      for (const width of [264, 280, 406, 440, 480]) {
        await resize(page, width, 2_000)
        await read(0)
        await card(page, 'temperature').getByText('ago').waitFor({ state: 'detached' })
        await drawn(page)
        const before = await where()
        await read(5 * 60_000)
        await card(page, 'temperature').getByText('5 min ago').waitFor()
        await drawn(page)
        assert.deepEqual(await where(), before, `at ${width}`)
      }
    }))

  test('what is read off the graph of a card is told where the card has nothing to say of now', () =>
    on({ ...at('wsl'), css: FONT }, async (page) => {
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id === 'wsl' ? { ...machine, cpu: { ...machine.cpu, percent: null }, system: machine.system && { ...machine.system, temp: null, speed: null } } : machine))))
      await card(page, 'cpu').locator('.figures').waitFor({ state: 'detached' })
      await card(page, 'cpu').locator('.plot').first().hover()
      assert.match(await seen(card(page, 'cpu').locator('.figures')), /^\d+ % \d\d:\d\d/)
    }))

  test('the bars of the processor are the programs\' part under the system\'s, with what each one is, now or when it is pointed at', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      for (const [where, figure] of [[card(page, 'cpu'), '.big'], [sheet(page).locator('[data-graph="tot"]'), 'h2 b']] as const) {
        const parts = async (): Promise<number[]> => {
          const all = [...(await where.locator('li').allInnerTexts()), await where.locator(figure).innerText()].map((text) => Number(/\d+/.exec(text)![0]))
          assert.equal(all[0]! + all[1]!, all[2], String(all))
          return all
        }
        assert.deepEqual((await where.locator('li').allInnerTexts()).map((text) => /^\w+/.exec(text)![0]), ['User', 'System'])
        const now = await parts()
        const box = (await where.locator('.plot').boundingBox())!
        await page.mouse.move(box.x + 6, box.y + 60)
        await page.waitForFunction(() => document.querySelector('.reading'))
        assert.notDeepEqual(await parts(), now)
        await page.mouse.move(2, 2)
        if (figure === '.big') await where.locator('h2 button').click()
      }
      assert.match(plain((await sheet(page).locator('[data-graph="tot"] .plot').getAttribute('aria-valuetext'))!), /^Now: User \d+%, System \d+%, Total \d+%$/)
    }))

  test('a processor at its limit has its two parts in red, and says what each one is now and in every stretch', () =>
    on({ ...at('local'), scene: 'limit', clock: true }, async (page) => {
      const load = sheet(page).locator('[data-graph="tot"]')
      for (const where of [card(page, 'cpu'), load]) {
        await where.locator('li').first().waitFor()
        /** The system's part, if it is at its limit. */
        const shareOf = ({ heard, written: [parts] }: Told): number[] => {
          const [user, system, total] = /User (\d+)%, System (\d+)%, Total (\d+)%$/.exec(heard)?.slice(1).map(Number) ?? assert.fail(heard)
          assert.deepEqual([user! + system!, parts!.map((text) => Number(/\d+/.exec(text)![0]))], [total, [user, system]])
          return total! > 85 ? [system!] : []
        }
        assert.equal(shareOf(await told(where, 'li')).length, 1, 'it is at its limit now')
        const shares = (await along(page, where, 'li')).flatMap(shareOf)
        assert.ok(shares.length > 15 && Math.min(...shares) < 10 && Math.max(...shares) > 30, String(shares))
        // As high as the two together, and the programs' part, which goes over it.
        const [whole, user] = await tallOf(where)
        assert.ok(user! > 40 && whole! > user! * 1.4, `${user} of ${whole}`)
        assert.equal(await layersOf(where).locator('.mean.over.now').count(), 2)
        if (where !== load) await where.locator('h2 button').click()
      }
    }))

  test('a host that does not tell them apart has one bar, and nothing under it', () =>
    on({ ...at('server'), scene: 'linux', clock: true }, async (page) => {
      const load = sheet(page).locator('[data-graph="tot"]')
      for (const where of [card(page, 'cpu'), load]) {
        await where.locator('.mean').first().waitFor({ state: 'attached' })
        await read(page)
        assert.deepEqual([await where.locator('.over').count(), await where.locator('li').count()], [0, 0])
        if (where !== load) await where.locator('h2 button').click()
      }
    }))

  test('a stretch in which the parts of the processor are not known for a good while is drawn whole, and says only what it all was', () =>
    on({ ...at('linux-amd', 'cpu'), clock: true }, async (page) => {
      const load = sheet(page).locator('[data-graph="tot"]')
      await load.locator('li').first().waitFor()
      // Its first ten minutes, and a while of the eleventh, came with no parts; and later only a reading.
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, history: { ...machine.history, cs: machine.history.cs!.map((part, i) => (i < 126 || i === 250 ? null : part)) } }))))
      await become(page, 'hidden')
      await become(page, 'visible')
      await load.locator('.over').nth(2).waitFor({ state: 'attached' })
      const kinds = (await along(page, load, 'li', 'h2 b')).map(({ heard, written }) => {
        const said = heard.replace(/^[\d:-]+: /, '')
        const [user, system, total] = written.flat().map((text) => /\d+|–/.exec(text)![0])
        const apart = /^User (\d+)%, System (\d+)%, Total (\d+)%$/.exec(said)
        if (apart) assert.deepEqual([Number(apart[1]) + Number(apart[2]), apart.slice(1)], [Number(apart[3]), [user, system, total]], said)
        else assert.deepEqual([said, user, system], [`Total ${total}%`, '–', '–'])
        return apart ? 'apart' : 'whole'
      })
      const first = kinds.indexOf('apart')
      assert.ok(first > 9 && first < 13 && !kinds.includes('whole', first), String(kinds))
    }))

  test('each chip has a graph of how hot it has been, on its card and in its panel, and pointing at one leaves the other as it is', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const rows = card(page, 'temperature').locator('.row')
      const said = async (): Promise<string[]> => (await rows.locator('h3').allInnerTexts()).map((text) => plain(text).replace(/\s+/g, ' ').trim())
      const now = await said()
      assert.deepEqual(now.map((text) => /^(CPU|GPU) \d+°$/.exec(text)?.[1]), ['CPU', 'GPU'], String(now))
      const box = (await rows.first().locator('.plot').boundingBox())!
      await page.mouse.move(box.x + 4, box.y + 20)
      await page.waitForFunction(() => document.querySelector('.reading'))
      const [cpu, gpu] = await said()
      assert.match(cpu!, /^CPU \d\d:\d\d(-\d\d:\d\d)? \d+°$/)
      assert.equal(gpu, now[1])
      await page.mouse.click(box.x + 4, box.y + 20)
      const graphs = sheet(page).locator('.card[data-graph]')
      await graphs.nth(1).waitFor()
      const plot = graphs.nth(1).locator('.plot')
      await plot.focus()
      await page.keyboard.press('Home')
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^\d\d:\d\d-\d\d:\d\d: \d+ °C$/)
      assert.equal(await plot.getAttribute('aria-label'), 'Temperature of render-box, GPU, last 30 minutes')
    }))

  test('a temperature that is old says so in the panel, and so does one of a chip that is alone', () =>
    on({ ...at('old', 'temperature'), scene: 'odd' }, async (page) => {
      const notes = async (): Promise<string[]> => (await sheet(page).locator('.card h2 > small').evaluateAll((all) => all.map((note) => note.querySelector('span')?.firstChild?.textContent ?? ''))).map(plain)
      await sheet(page).locator('.card').nth(1).waitFor()
      assert.deepEqual(await notes(), ['7 min ago', '7 min ago · Asleep'])
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => {
        const { gt: _, ...history } = machine.history
        return { ...machine, history, system: machine.system && { ...machine.system, temp: { cpuC: 61, gpuC: null } } }
      })))
      // As it is when it comes back, with no history of the other one.
      await become(page, 'hidden')
      await become(page, 'visible')
      await sheet(page).getByText('CPU only').waitFor()
      assert.deepEqual(await notes(), ['CPU only'])
    }))

  test('a GPU that is asleep says so in its row, with what there was before it slept', () =>
    on({ ...at('laptop'), scene: 'odd' }, async (page) => {
      const gpu = card(page, 'temperature').locator('.row', { hasText: 'GPU' })
      assert.deepEqual([await gpu.locator('small').getByText('Asleep').count(), await gpu.locator('b').count()], [1, 0])
      const bars = await gpu.locator('.mean').first().evaluate((path) => [(path as SVGPathElement).getBBox().width, path.closest('.plot')!.clientWidth])
      assert.ok(bars[0]! > 10 && bars[0]! < bars[1]! * 0.7, `${bars[0]} of ${bars[1]}`)
    }))

  const coresCard = '[data-layer="part"] .card:has(> .map, [aria-label="How to see the cores"])'
  test('the cores are seen in one of two ways, and the one that was chosen stays', () =>
    on({ ...at('linux-amd', 'cpu'), clock: true }, async (page) => {
      const cores = page.locator(coresCard)
      await page.waitForFunction(() => document.querySelectorAll('[data-layer="part"] ol .plot').length === 32)
      assert.equal(await cores.locator('.map').count(), 0)
      await cores.getByRole('button', { name: 'Heatmap' }).click()
      await cores.locator('.map').waitFor()
      assert.deepEqual([await cores.locator('.plot').count(), await cores.locator('li').filter({ visible: true }).count(), (await saved(page)).cores], [0, 0, 'map'])
      await page.reload()
      await cores.locator('.map').waitFor()
      await cores.getByRole('button', { name: 'Graphs' }).click()
      await cores.locator('.plot').nth(31).waitFor()
      assert.equal((await saved(page)).cores, 'graphs')
    }))

  /** Has a host read with these cores, each kind of them with its name where there are two. */
  const withCores = (page: Page, ...kinds: number[]): Promise<void> =>
    page.evaluate((kinds) => window.fake.change((machines) => machines.map((machine) => {
      const [fast, slow] = kinds as [number, number?]
      const groups = slow ? [{ kind: 'performance' as const, start: slow, count: fast }, { kind: 'efficiency' as const, start: 0, count: slow }] : null
      return { ...machine, cpu: { ...machine.cpu, groups, perCore: Array.from({ length: fast + (slow ?? 0) }, (_, i) => (i % 5) * 25) } }
    })), kinds)

  test('the card of the cores takes the same room in both ways, whatever its width and however many there are', async () =>
    void (await Promise.all(([[264], [300], [406], [540], [264, 'peaks'], [406, 'peaks']] as const).map(([width, peaks]) => on(having({ ...at('local', 'cpu'), width }, { peaks: Boolean(peaks) }), async (page) => {
      const pick = (view: string): Promise<void> => page.locator(coresCard).getByRole('button', { name: view }).click()
      for (const kinds of [[1], [4], [5], [16], [17], [24], [32], [10, 4], [16, 8], [24, 8], [16, 16], [10, 1], [1, 2], [4, 4]]) {
        const [where, count] = [`${kinds} at ${width} ${peaks ?? ''}`, kinds.reduce((sum, own) => sum + own)]
        await withCores(page, ...kinds)
        await page.waitForFunction((count) => document.querySelectorAll('[data-layer="part"] li .plot').length === count, count)
        // The card, the next one, the name of each kind and all there is in the panel.
        const places = async (): Promise<number[][]> => [...(await placesOf(page, `${coresCard}, ${coresCard} + .card, ${coresCard} h3`)), [await sheet(page).locator('.scroll').evaluate((all) => all.scrollHeight)]]
        const before = await places()
        assert.equal(before.length, kinds.length === 2 ? 5 : 3, where)
        await pick('Heatmap')
        await page.locator(`${coresCard} .hours`).waitFor()
        assert.deepEqual(await places(), before, where)
        const [title, buttons, rooms, maps, hours] = (await Promise.all(['h2', '.segments', '.room', '.drawn', '.hours'].map((what) => placesOf(page, `${coresCard} ${what}`)))) as [number[][], number[][], number[][], number[][], number[][]]
        const foot = ([, top, , tall]: number[]): number => Math.round((top! + tall!) * 10) / 10
        assert.deepEqual(maps.map(([left, , wide]) => [left, wide]), kinds.map(() => [title[0]![0], title[0]![2]]), `${where}: the whole width`)
        assert.deepEqual([maps.map(([, top]) => top), maps.map((map, k) => foot(map) + (k === kinds.length - 1 ? hours[0]![3]! : 0))], [rooms.map(([, top]) => top), rooms.map(foot)], `${where}: all the room there is`)
        const [first] = await placesOf(page, `${coresCard} :is(h3, .drawn)`)
        assert.ok(first![1]! - foot(buttons[0]!) >= 8, `${where}: under the buttons`)
        // Of a few there are all that can be seen well.
        const least = kinds.length === 1 && count <= 4 ? 10 : 3.8
        kinds.forEach((own, k) => assert.ok(maps[k]![3]! / own >= least, `${where}: ${maps[k]![3]} for ${own}`))
        await pick('Graphs')
        await page.locator(`${coresCard} .plot`).first().waitFor()
        assert.deepEqual(await places(), before, `${where}, and back`)
      }
    })))))

  test('what is read off the map of the cores is whole in its heading at any width, and moves nothing', async () =>
    void (await Promise.all(([[32, 256, 278], [32, 279, 300], [32, 349, 351], [128, 256, 257]] as const).map(([count, from, to]) => on({ ...mapped('local', 'cpu'), clock: 'stopped' }, async (page) => {
      const [map, note] = [page.locator(`${coresCard} .drawn`), page.locator(`${coresCard} h2 small`)]
      await withCores(page, count)
      const places = (): Promise<number[][]> => placesOf(page, `${coresCard}, ${coresCard} :is(h2, h2 > :not(small), button, .drawn, .hours)`)
      for (let width = from; width <= to; width += 1) {
        const where = `${count} at ${width}`
        await page.mouse.move(2, 2)
        await resize(page, width, 1060)
        const { width: wide, height } = (await map.boundingBox())!
        const last = { x: wide - 2, y: height - 1 }
        // It scrolls to where it is pointed at, and that is not to be taken for something that moves.
        await map.hover({ position: last })
        await page.mouse.move(2, 2)
        await sheet(page).locator('.reading').waitFor({ state: 'detached' })
        const before = await places()
        await map.hover({ position: last })
        await note.getByText(`Core ${count}: `).waitFor()
        if (width === from) await later(page)
        assert.match(await note.innerText(), new RegExp(`^\\d\\d:\\d\\d:\\d\\d\\nCore ${count}: \\d+%$`), where)
        // The longest there is to say: of any other stretch, and at its most.
        await note.locator('span').evaluate((span, count) => void (span.firstChild!.textContent = `00:00-00:00\nCore ${count}: 100%`), count)
        assert.deepEqual(await places(), before, where)
        // Neither it, nor the title, nor the words of the buttons are cut: what gives way is their sides.
        const cut = await page.locator(`${coresCard} :is(h2 > .cut, button)`).evaluateAll((all) => all.map((one) => Math.max(0, one.scrollWidth - one.clientWidth)))
        assert.deepEqual(cut, cut.map(() => 0), where)
      }
    })))))

  test('with more cores than there is room for a graph of there is only the map, and its heading is in sight in a low panel', async () =>
    void (await Promise.all([264, 406].map((width) => on({ ...at('local', 'cpu'), scene: 'odd', width, height: 500 }, async (page) => {
      const [map, note] = [page.locator(`${coresCard} .drawn`), page.locator(`${coresCard} h2 small`)]
      await map.waitFor()
      assert.deepEqual([await sheet(page).getByRole('group', { name: 'How to see the cores' }).count(), await page.locator(`${coresCard} ol`).count()], [0, 0])
      assert.equal(await map.evaluate((map) => map.clientHeight), 256)
      await map.scrollIntoViewIfNeeded()
      const inSight = (): Promise<boolean> => note.evaluate((note) => {
        const [box, all] = [note.getBoundingClientRect(), note.closest('.scroll')!.getBoundingClientRect()]
        return box.top >= all.top && box.bottom <= all.bottom
      })
      // Each one is there for the pointer, and for the keys.
      const { x, y } = (await map.boundingBox())!
      for (let core = 1; core <= 128; core += 1) {
        await page.mouse.move(x + 100, y + core * 2 - 1)
        assert.match(await note.innerText(), new RegExp(`\nCore ${core}: `))
      }
      assert.ok(await inSight(), `the last one, at ${width}`)
      await page.mouse.move(2, 2)
      await sheet(page).locator('.map').focus()
      await page.keyboard.press('End')
      for (let core = 2; core <= 128; core += 1) {
        await page.keyboard.press('ArrowDown')
        assert.match(await said(sheet(page).locator('.map')), new RegExp(`: Core ${core}: `))
      }
      assert.ok(await inSight(), `with the keys, at ${width}`)
    })))))

  test('the two kinds of core of an Apple chip have a map each, read as one', () =>
    on({ ...mapped('local', 'cpu'), scene: 'one', clock: true }, async (page) => {
      const [map, maps, note] = [sheet(page).locator('.map'), page.locator(`${coresCard} .drawn`), page.locator(`${coresCard} h2 small`)]
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 2 * 59)
      assert.deepEqual([await page.locator(`${coresCard} h3`).allInnerTexts(), await maps.count(), await page.locator(`${coresCard} .hours`).count(), await page.locator(`${coresCard} [tabindex="0"]`).count()], [['Performance', 'Efficiency'], 2, 1, 1])
      await map.focus()
      await page.keyboard.press('End')
      for (const [k, name, core] of [...Array.from({ length: 10 }, (_, i) => [0, 'Performance', 5 + i] as const), ...Array.from({ length: 4 }, (_, i) => [1, 'Efficiency', 1 + i] as const)]) {
        assert.match(await said(map), new RegExp(`^\\d\\d:\\d\\d:\\d\\d: ${name}, Core ${core}: \\d+%$`))
        assert.match(await note.innerText(), new RegExp(`\nCore ${core}: \\d+%$`))
        assert.deepEqual([await maps.nth(k).locator('i').count(), await map.locator('i').count(), await map.locator('g.now').count()], [1, 1, 2], `${core}`)
        await page.keyboard.press('ArrowDown')
      }
      await page.keyboard.press('Escape')
      for (const [k, core] of [[1, 4], [0, 14]] as const) {
        const { width, height } = (await maps.nth(k).boundingBox())!
        await maps.nth(k).hover({ position: { x: width - 2, y: height - 2 } })
        await note.getByText(`Core ${core}: `).waitFor()
      }
    }))

  test('the map of each kind of core is of what its own did, from the first to the last', () =>
    on({ ...mapped('local', 'cpu'), scene: 'one' }, async (page) => {
      await withCores(page, 10, 4)
      const maps = page.locator(`${coresCard} .drawn`)
      await page.locator(`${coresCard} .drawn g:last-child path`).nth(1).waitFor({ state: 'attached' })
      /** How busy each row of the newest column is, by which of its eight steps it is drawn with. */
      const drawn = (map: Element): number[] => [...map.querySelectorAll('g:last-child path')]
        .flatMap((path) => [...path.getAttribute('d')!.matchAll(/M0 ([\d.]+)/g)].map(([, y]) => [Number(y), Math.round(((Number(path.getAttribute('opacity')) - 0.1) / 0.9) * 8) * 12.5] as const))
        .sort(([one], [other]) => one - other)
        .map(([, load]) => load)
      // The efficient ones are the first four by their numbers, and go last.
      assert.deepEqual([await maps.nth(0).evaluate(drawn), await maps.nth(1).evaluate(drawn)], [[100, 0, 25, 50, 75, 100, 0, 25, 50, 75], [0, 25, 50, 75]])
    }))

  test('with fewer cores than there were, the one that is read is the last there is, and its frame is in the map', () =>
    on(mapped('local', 'cpu'), async (page) => {
      const map = sheet(page).locator('.map')
      await withCores(page, 14)
      await map.focus()
      await page.keyboard.press('End')
      for (let i = 1; i < 14; i += 1) await page.keyboard.press('ArrowDown')
      assert.match(await said(map), /: Core 14: /)
      await withCores(page, 8)
      await page.locator(`${coresCard} h2 small`, { hasText: 'Core 8: ' }).waitFor()
      await measured(page)
      const [[, top, , tall], [, y, , height]] = [(await placesOf(page, `${coresCard} .drawn`))[0]!, (await placesOf(page, `${coresCard} i`))[0]!] as [number[], number[]]
      assert.ok(y! >= top! && y! + height! <= top! + tall! + 0.2, `${y} and ${height}, in ${top} and ${tall}`)
      await page.keyboard.press('ArrowUp')
      assert.match(await said(map), /: Core 7: /)
    }))

  test('the graph of a core is read on its own, with the pointer or with the keyboard', () =>
    on({ ...at('local', 'cpu'), clock: true }, async (page) => {
      const one = (core: number) => sheet(page).locator('ol li').filter({ has: page.locator('.plot') }).nth(core - 1)
      const figures = (): Promise<string[]> => sheet(page).locator('ol li p').allInnerTexts()
      await page.waitForFunction(() => document.querySelectorAll('[data-layer="part"] li .mean').length > 16)
      const before = await figures()
      const note = sheet(page).locator('h2 small', { has: page.getByText(/^\d\d:\d\d-\d\d:\d\d/) })
      const tall = (): Promise<number> => sheet(page).evaluate((all) => all.querySelector('.scroll')!.scrollHeight)
      const height = await tall()
      const box = (await one(3).locator('.plot').boundingBox())!
      await page.mouse.move(box.x + 3, box.y + 10)
      await page.waitForFunction(() => document.querySelector('.reading'))
      const after = await figures()
      assert.deepEqual(after.flatMap((text, i) => (text === before[i] ? [] : [i + 1])), [3])
      // Of when it is and, under it, how high it got then: whole in the narrowest, and nothing moves.
      assert.match(await note.innerText(), /^\d\d:\d\d-\d\d:\d\d\nup to \d+%$/)
      for (const width of [406, 300, 264]) {
        await resize(page, width)
        await one(3).locator('.plot').hover({ position: { x: 4, y: 8 } })
        assert.deepEqual(await note.evaluate((small) => [small.scrollWidth - small.clientWidth, small.scrollHeight - small.clientHeight]), [0, 0], `at ${width}`)
      }
      await resize(page, 406, 1060)
      assert.equal(await tall(), height)
      await page.mouse.move(2, 2)
      // The Tab key goes to one of them, and the arrows to the rest.
      assert.equal(await sheet(page).locator('ol .plot[tabindex="0"]').count(), 1)
      await one(1).locator('.plot').focus()
      await page.keyboard.press('ArrowDown')
      assert.equal(await focused(page), 'Core 2, last 30 minutes')
      await page.keyboard.press('Home')
      assert.match((await one(2).locator('.plot').getAttribute('aria-valuetext'))!, /^\d\d:\d\d-\d\d:\d\d: \d+%(, up to \d+%)?$/)
      assert.equal(await one(2).locator('.plot').getAttribute('tabindex'), '0', 'and it goes back to this one')
    }))

  test('going from one core to any other, the time of what is pointed at stays in the heading', () =>
    on({ ...at('local', 'cpu'), clock: true }, async (page) => {
      await page.waitForFunction(() => document.querySelectorAll('[data-layer="part"] li .mean').length > 16)
      const time = (): Promise<string> => page.locator(`${coresCard} h2 small`).first().innerText()
      /** Leaves a core and enters another at once, with nothing drawn between them, as a quick pointer does. */
      const go = (from: number | null, to: number | null): Promise<void> =>
        page.locator(`${coresCard} li .plot`).evaluateAll((plots, [from, to]) => {
          if (from !== null) plots[from - 1]!.dispatchEvent(new PointerEvent('pointerleave'))
          if (to === null) return
          const { x, y } = plots[to - 1]!.getBoundingClientRect()
          plots[to - 1]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: x + 4, clientY: y + 8 }))
        }, [from, to] as const)
      let last: number | null = null
      for (const core of [9, 3, 12, 1]) {
        await go(last, core)
        await later(page)
        assert.match(await time(), /^\d\d:\d\d-\d\d:\d\d\nup to \d+%$/, `core ${core}, from ${last}`)
        last = core
      }
      await go(last, null)
      await later(page)
      assert.equal(await time(), '', 'and none once nothing is pointed at')
    }))

  test('the map of cores has the last half hour as it opens, asked for once and only then', () =>
    on({ ...mapped('linux-amd'), clock: true }, async (page) => {
      await read(page)
      assert.deepEqual(await askedCores(page), [], 'the page shows the cores as they are now')
      await card(page, 'cpu').click()
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      await read(page, 3)
      await cover(page, '5 min')
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 58)
      assert.deepEqual(await askedCores(page), [{ id: 'linux-amd' }])
      await sheet(page).locator('nav button[aria-label="Memory"]').click()
      await sheet(page).locator('nav button[aria-label="CPU"]').click()
      await sheet(page).locator('.map').waitFor()
      assert.equal((await askedCores(page)).length, 2, 'and again when it is opened again')
    }))

  test('after being hidden, the map of cores asks for what it missed', () =>
    on({ ...mapped('linux-amd', 'cpu'), clock: true }, async (page) => {
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      for (const state of ['hidden', 'visible'] as const) {
        await become(page, state)
        await later(page)
        assert.equal((await askedCores(page)).length, state === 'hidden' ? 1 : 2)
      }
    }))

  test('with a worker that has just started, or one that keeps no cores, since when it has them is only for a screen reader', async () => {
    for (const shown of [{ ...mapped('linux-amd', 'cpu'), scene: 'restarted' }, { ...mapped('linux-amd', 'cpu'), old: true }] as Shown[]) {
      await on({ ...shown, clock: true }, async (page) => {
        await sheet(page).getByRole('slider', { name: /^Load of each core over the last 30 minutes, since \d\d:\d\d$/ }).waitFor()
        assert.ok((await columns(page)) <= 2)
        await read(page)
        await sheet(page).getByRole('button', { name: 'Graphs' }).click()
        await sheet(page).getByRole('slider', { name: /^Core 1, last 30 minutes, since \d\d:\d\d$/ }).waitFor()
        await later(page)
        assert.equal(await sheet(page).getByText(/since/i).count(), 0)
      })
    }
  })

  /** What has been asked for of before the half hour, in order: of which host, and whether only what is new. */
  const askedBefore = (page: Page, what = 'fleet.minutes'): Promise<string[]> =>
    page.evaluate((what) => window.fake.requests.flatMap(({ name, input }) => (name === what ? [`${(input as { id: string }).id}${'rev' in (input as object) ? ' new' : ''}`] : [])), what)
  /** The same with a longer period: the overview, or a host's page or panel. */
  const longer = (minutes: number, page: string | null = null, part?: string): Shown => having({ ...at(page, part), clock: true }, { minutes })
  const labels = (page: Page): Promise<(string | null)[]> => page.locator('[data-layer]:not([inert]) .plot').evaluateAll((all) => all.map((plot) => plot.getAttribute('aria-label')))
  /** What is said of the whole period under the first graph of a panel. */
  const extremes = async (page: Page): Promise<string[]> => (await sheet(page).locator('.card').first().locator('dl:not([aria-hidden]) > div').allInnerTexts()).map((text) => plain(text).replace(/\s+/g, ' '))
  /** How many bars there are in some paths. */
  const barsIn = (paths: Locator): Promise<number> => paths.evaluateAll((all) => all.reduce((sum, path) => sum + path.getAttribute('d')!.split('Z').length - 1, 0))
  const MINUTE = 60_000

  test('with up to half an hour, nothing is asked for but what every reading has', async () => {
    for (const minutes of [5, 15, 30]) {
      await on(longer(minutes), async (page) => {
        await page.locator('[data-id="linux-amd"] .who').click()
        await card(page, 'cpu').click()
        await sheet(page).locator('.plot').first().waitFor()
        await read(page, 3)
        await page.clock.runFor(2 * MINUTE)
        for (const what of ['fleet.minutes', 'fleet.coreMinutes']) assert.deepEqual(await askedBefore(page, what), [], `${minutes}, ${what}`)
        assert.ok(!(await labels(page)).some((label) => label!.includes('since')))
      })
    }
  })

  test('with a longer period only the hosts on screen are asked, all of it once and then each minute what is new', () =>
    on(longer(360), async (page) => {
      const since = async (from: number): Promise<string[]> => (await askedBefore(page)).slice(from).sort()
      assert.deepEqual(await since(0), ['linux-amd', 'local', 'wsl'])
      await read(page, 3)
      assert.equal((await askedBefore(page)).length, 3)
      await page.clock.runFor(MINUTE)
      await read(page)
      assert.deepEqual(await since(3), ['linux-amd new', 'local new', 'wsl new'])
      await page.locator('[data-id="linux-amd"] .who').click()
      await page.clock.runFor(MINUTE)
      await read(page)
      assert.deepEqual([await since(6), await askedBefore(page, 'fleet.coreMinutes')], [['linux-amd new'], []])
      await card(page, 'cpu').click()
      await sheet(page).getByRole('button', { name: 'Heatmap' }).click()
      // The hour is even, and so the first column is of a time from before anything was asked for.
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      assert.deepEqual(await askedBefore(page, 'fleet.coreMinutes'), ['linux-amd'])
      assert.ok((await labels(page)).every((label) => /last 6 hours$/.test(label!)), String(await labels(page)))
      // And back on the overview, the others again.
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      await later(page)
      assert.deepEqual((await since(7)).filter((one) => one !== 'linux-amd new'), ['local new', 'wsl new'])
    }))

  test('until what there was before comes, what there is is drawn, and nothing is said of the period', () =>
    on({ ...at('linux-amd', 'cpu'), clock: 'stopped' }, async (page) => {
      const drawnBars = (): Promise<number> => barsIn(sheet(page).locator('.card').first().locator('.over').first().locator('path'))
      const half = await extremes(page)
      assert.match(half.join(), /^Highest, \d\d:\d\d \d+%,Lowest, \d\d:\d\d \d+%,Average \d+%$/)
      await answers(page, 'fleet.minutes', 'late')
      const tall = (): Promise<number> => sheet(page).locator('.card').first().evaluate((card) => card.clientHeight)
      const before = await tall()
      await cover(page, '6 hours')
      await later(page)
      assert.deepEqual([await extremes(page), await tall(), (await labels(page))[0]], [[], before, 'CPU of render-box, Usage, last 6 hours'])
      const few = await drawnBars()
      assert.ok(few >= 2 && few <= 4, `${few} bars of twelve minutes`)
      // Changed again before the answer: when it comes, it is of neither.
      await cover(page, '1 hour')
      await cover(page, '6 hours')
      await page.evaluate(() => window.answer())
      await later(page)
      const whole = await extremes(page)
      assert.ok((await drawnBars()) >= 29)
      assert.match(whole.join(), /^Highest, \d\d:\d\d \d+%,Lowest, \d\d:\d\d \d+%,Average \d+%$/)
      assert.notDeepEqual(whole, half)
      await page.reload()
      await sheet(page).getByText('Average', { exact: true }).waitFor()
      await later(page)
      assert.deepEqual(await extremes(page), whole, 'the same as asking for it from the start')
      await cover(page, '30 min')
      assert.deepEqual(await extremes(page), half)
    }))

  test('with a worker that knows of nothing from before there is what there is and since when, and with one that does not answer it is awaited', async () => {
    for (const how of ['old', 'never', 'late'] as const) {
      await on({ ...longer(30, 'linux-amd', 'gpu'), old: how === 'old' }, async (page) => {
        if (how !== 'old') await answers(page, 'fleet.minutes', how)
        // Orca gives up one that takes longer than it is told to wait.
        await page.evaluate(() => {
          const { plugin } = window.fake.orca
          const usual = plugin.request
          plugin.request = (name, input, options) => Promise.race([usual(name, input, options), new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), options?.timeoutMs))])
        })
        await cover(page, '6 hours')
        await later(page)
        const plot = sheet(page).locator('.plot').first()
        const isWhole = async (): Promise<boolean> => /last 6 hours$/.test((await plot.getAttribute('aria-label'))!)
        if (how === 'late') {
          assert.deepEqual([await extremes(page), await isWhole()], [[], true])
          await page.clock.runFor(10_000)
          await later(page)
          assert.deepEqual([await extremes(page), await isWhole()], [[], true], 'nor does nobody answering say that there is nothing')
          // It is asked again, and answers now.
          await page.evaluate(() => window.answer())
          await page.clock.runFor(MINUTE)
          await read(page)
          assert.deepEqual([(await extremes(page)).length, await isWhole()], [3, true])
          return
        }
        assert.match((await plot.getAttribute('aria-label'))!, /last 6 hours, since \d\d:\d\d$/, how)
        assert.match((await extremes(page)).join(), /^Highest, \d\d:\d\d \d+%,Lowest, \d\d:\d\d \d+%$/, 'and no average of a time that is not known')
      })
    }
  })

  test('one that nobody answers is still awaited, and nothing of a shorter time is said to be all there is', () =>
    on(longer(60, 'linux-amd', 'gpu'), async (page) => {
      await sheet(page).getByText('Average', { exact: true }).first().waitFor()
      // Once, and only the first of what is asked for from now on.
      await page.evaluate(() => {
        const { plugin } = window.fake.orca
        const usual = plugin.request
        let failed = false
        plugin.request = (name, input, options) => {
          if (name !== 'fleet.minutes' || failed) return usual(name, input, options)
          failed = true
          return Promise.reject(Object.assign(new Error('too slow'), { code: 'timeout' }))
        }
      })
      await cover(page, '6 hours')
      await later(page)
      await page.clock.runFor(MINUTE / 2)
      assert.deepEqual([await extremes(page), (await labels(page))[0]], [[], 'GPU of render-box, Usage, last 6 hours'])
      await cover(page, '1 hour')
      await later(page)
      assert.equal((await extremes(page)).length, 3, 'what was there is still so')
      await cover(page, '6 hours')
      await page.clock.runFor(MINUTE)
      await read(page)
      assert.deepEqual([(await extremes(page)).length, (await labels(page))[0]], [3, 'GPU of render-box, Usage, last 6 hours'])
    }))

  test('while it is paused nothing is said of after that, whatever period is chosen, and it goes on from there', () =>
    on({ ...longer(30, 'linux-amd', 'cpu'), live: false }, async (page) => {
      await sheet(page).getByText('Average', { exact: true }).waitFor()
      const pauseBehind = async (): Promise<void> => {
        await page.keyboard.press('Escape')
        await pause(page)
        await card(page, 'cpu').locator('h2 button').click()
        await sheet(page).getByText('Average', { exact: true }).waitFor()
      }
      const clockIn = async (): Promise<string> => clock(await page.evaluate(() => Date.now()))
      const half = await extremes(page)
      await pauseBehind()
      const at = await clockIn()
      /** How many minutes before the pause an hour is, with midnight between them or not: one from after it is most of a day before. */
      const minuteOf = (text: string): number => Number(/(\d\d):(\d\d)/.exec(text)![1]) * 60 + Number(/(\d\d):(\d\d)/.exec(text)![2])
      const agoOf = (text: string): number => (minuteOf(at) - minuteOf(text) + 24 * 60) % (24 * 60)
      // Twenty minutes of a load that it had not had. A reading too near the last one would take its place.
      await page.clock.runFor(5_000)
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, cpu: { ...machine.cpu, percent: 99, perCore: machine.cpu.perCore!.map(() => 99) } }))))
      for (let minute = 0; minute < 20; minute += 1) {
        await page.clock.runFor(MINUTE)
        await page.evaluate(() => window.fake.read())
      }
      for (const period of ['1 hour', '6 hours']) {
        await cover(page, period)
        await later(page)
        const all = await extremes(page)
        assert.equal(all.length, 3, period)
        for (const text of all.slice(0, 2)) assert.ok(agoOf(text) <= 6 * 60, `${text}, and it was paused at ${at}`)
        assert.ok(Number(/(\d+)%$/.exec(all[0]!)![1]) < 95, all[0])
        // No more than six hours are kept, and some minutes have gone by since the pause.
        assert.equal((await labels(page))[0]!.includes('since'), period === '6 hours')
      }
      await sheet(page).getByRole('button', { name: 'Heatmap' }).click()
      await later(page)
      await sheet(page).locator('.map').focus()
      assert.match(plain((await sheet(page).locator('.map').getAttribute('aria-valuetext'))!), /: (\d|[1-8]\d)%$|no reading$/)
      await cover(page, '30 min')
      assert.deepEqual(await extremes(page), half)
      await cover(page, '6 hours')
      await pauseBehind()
      await later(page)
      assert.match((await extremes(page))[0]!, /(9\d|100)%$/, 'and now what there was meanwhile')
    }))

  test('a host that goes away while it is asked leaves the others as they are', () =>
    on(longer(30), async (page) => {
      await answers(page, 'fleet.minutes', 'late')
      await cover(page, '6 hours')
      await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => id !== 'linux-amd')))
      await page.locator('[data-id="linux-amd"]').waitFor({ state: 'detached' })
      await page.evaluate(() => window.answer())
      await later(page)
      const bars = await barsIn(graph(page, 'wsl', 'cpu').locator('.mean'))
      assert.ok(bars > 15, `${bars}`)
      assert.equal(await page.locator('.host').count(), 2)
    }))

  test('hidden or paused nothing is asked for, and shown again only what is new', () =>
    on(longer(360, 'linux-amd', 'gpu'), async (page) => {
      assert.deepEqual(await askedBefore(page), ['linux-amd'])
      await become(page, 'hidden')
      await page.clock.runFor(3 * MINUTE)
      assert.equal((await askedBefore(page)).length, 1)
      await become(page, 'visible')
      await later(page)
      assert.deepEqual(await askedBefore(page), ['linux-amd', 'linux-amd new'])
      await page.keyboard.press('Escape')
      await pause(page)
      await page.clock.runFor(3 * MINUTE)
      assert.equal((await askedBefore(page)).length, 2)
      await pause(page)
      await read(page)
      assert.equal((await askedBefore(page)).length, 3)
      await card(page, 'gpu').locator('h2 button').click()
      // Hidden for longer than the half hour, nothing is said of all of it until it is all here.
      await answers(page, 'fleet.minutes', 'late')
      await become(page, 'hidden')
      await page.clock.runFor(40 * MINUTE)
      await become(page, 'visible')
      await read(page)
      assert.deepEqual(await extremes(page), [])
      await page.evaluate(() => window.answer())
      await later(page)
      // Its own readings stopped too, and so there is no average.
      assert.equal((await extremes(page)).length, 2)
    }))

  test('a host that has not been read for so long has a hole, in its place and with nothing in it, and since when for a screen reader', () =>
    on({ ...longer(360, 'mac-intel', 'memory'), scene: 'macs' }, async (page) => {
      const plot = sheet(page).locator('.plot').first()
      await sheet(page).getByRole('slider', { name: /last 6 hours, since \d\d:\d\d$/ }).first().waitFor()
      await plot.focus()
      await page.keyboard.press('Home')
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^\d\d:\d\d-\d\d:\d\d: no reading$/, 'and not a zero')
      await page.keyboard.press('End')
      assert.match(plain((await plot.getAttribute('aria-valuetext'))!), /^\d\d:\d\d:\d\d: \d+%$/)
      await later(page)
      assert.equal(await plot.innerText(), '')
      // It has been read for 2.3 of the six hours.
      const from = await plot.evaluate((plot) => (Math.min(...[...plot.querySelectorAll('path')].map((path) => path.getBoundingClientRect().left)) - plot.getBoundingClientRect().left) / plot.clientWidth)
      assert.ok(Math.abs(from - 3.7 / 6) < 0.05, `${from}`)
      assert.deepEqual((await extremes(page)).length, 2, 'of less than half of it there is no average')
    }))

  test('processes are asked for while something on screen names them, and not otherwise', () =>
    on({ live: false, clock: true }, async (page) => {
      assert.equal(await asked(page), 0, 'the overview names none')
      await page.locator('[data-id="linux-amd"] .who').click()
      await card(page, 'processes').getByText('python3.12').waitFor()
      const first = await asked(page)
      await page.clock.runFor(2_600)
      assert.ok((await asked(page)) > first, 'they keep coming')
      await card(page, 'gpu').click()
      await sheet(page).waitFor()
      const covered = await asked(page)
      await page.clock.runFor(2_600)
      assert.equal(await asked(page), covered, 'the panel of the GPU names none')
      await page.keyboard.press('Escape')
      await drawn(page)
      assert.ok((await asked(page)) > covered)
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      const back = await asked(page)
      await page.clock.runFor(2_600)
      assert.equal(await asked(page), back)
    }))

  test('a host that cannot list its processes is not asked, and says why', () =>
    on({ ...at('blocked', 'processes'), scene: 'odd' }, async (page) => {
      await sheet(page).getByText('Blocked by Windows').waitFor()
      assert.match((await sheet(page).locator('.none span').first().getAttribute('title'))!, /^Windows does not let the plugin list the processes here/)
      assert.equal(await asked(page), 0)
      assert.equal(await sheet(page).locator('input').count(), 0)
    }))

  test('what is not known of a program is a dash, and not nothing', () =>
    on({ ...at('started'), scene: 'odd' }, async (page) => {
      const known = card(page, 'processes').locator('li', { hasText: 'chrome' }).locator('b')
      await known.first().waitFor()
      assert.match((await known.allInnerTexts()).join(), /^–,\d/)
      assert.deepEqual(await card(page, 'processes').locator('li', { hasText: 'MsMpEng' }).locator('b').allInnerTexts(), ['–', '–'])
    }))

  test('the processes of a page go by CPU or by memory, without opening anything', () =>
    on(at('local'), async (page) => {
      const names = (): Promise<string[]> => card(page, 'processes').locator('li > span').allInnerTexts()
      await card(page, 'processes').getByText('MsMpEng').waitFor()
      assert.match((await names())[0]!, /^MsMpEng/)
      await card(page, 'processes').getByRole('button', { name: 'Memory' }).click()
      assert.match((await names())[0]!, /^chrome/)
      assert.deepEqual(await layers(page), ['page'])
      await card(page, 'processes').locator('li').first().click()
      await sheet(page).locator('h1', { hasText: 'Processes' }).waitFor()
    }))

  test('a process is found by its name or its PID, and the list sorted either way', () =>
    on(at('linux-amd', 'processes'), async (page) => {
      const list = sheet(page)
      await list.locator('tr[data-pid="400"]').waitFor()
      assert.equal((await rows(page)).length, 100, 'the rest come as they are needed')
      assert.equal((await rows(page))[0], '400')
      await list.getByRole('button', { name: 'Name', exact: true }).click()
      assert.match(await list.locator('tr[data-pid] .name').first().innerText(), /^bash/)
      await list.getByRole('button', { name: 'Name', exact: true }).click()
      assert.match(await list.locator('tr[data-pid] .name').first().innerText(), /^worker/)
      assert.equal(await list.locator('th').first().getAttribute('aria-sort'), 'descending')
      const find = list.getByRole('searchbox')
      await find.fill('PYTHON')
      assert.deepEqual((await rows(page)).sort(), ['400', '437'])
      await find.fill('437')
      assert.deepEqual(await rows(page), ['437'])
      await find.fill('nothing like it')
      await list.getByText('No process has that name.').waitFor()
      await find.fill('')
      assert.equal((await saved(page)).sort, 'name')
      await list.locator('.scroll').evaluate((scroll) => scroll.scrollTo(0, scroll.scrollHeight))
      await page.waitForFunction(() => document.querySelectorAll('tr[data-pid]').length === 200)
    }))

  test('the list keeps its order under the pointer and while one is open', () =>
    on({ ...at('linux-amd', 'processes'), live: true, clock: true }, async (page) => {
      const list = sheet(page)
      await list.locator('tr[data-pid="400"]').waitFor()
      // The quiet ones weigh next to nothing and change places with every list.
      const quiet = async (): Promise<string> => (await rows(page)).slice(8, 40).join(' ')
      /** Until another list has been drawn: no two say the same of every process. What is open says
       *  more, which changes with the readings too. */
      const nextList = async (): Promise<void> => {
        const said = (): string => [...document.querySelectorAll('tr[data-pid]')].map((row) => row.textContent).join()
        const before = await page.evaluate(said)
        // One comes every 2 s.
        await page.clock.runFor(2_000)
        await page.waitForFunction(`(${said})() !== ${JSON.stringify(before)}`)
      }
      const moves = async (): Promise<void> => {
        const before = await quiet()
        await nextList()
        assert.notEqual(await quiet(), before)
      }
      const stays = async (why: string): Promise<void> => {
        const before = await quiet()
        for (let i = 0; i < 2; i += 1) {
          await nextList()
          assert.equal(await quiet(), before, why)
        }
      }
      await moves()
      await list.locator('tr[data-pid="437"]').hover()
      await stays('under the pointer')
      await list.locator('tr[data-pid="437"] .name').click()
      await page.mouse.move(3, 3)
      await stays('while one is open')
      await page.keyboard.press('Escape')
      assert.equal(await list.locator('.details').count(), 0)
      assert.deepEqual(await layers(page), ['part'], 'Escape closes the process first')
      await moves()
    }))

  test('the list is walked with the arrows, and a process opens to be copied', () =>
    on({ ...at('linux-amd', 'processes'), clock: 'stopped' }, async (page) => {
      const list = sheet(page)
      await list.locator('tr[data-pid="400"] .name').focus()
      await page.keyboard.press('ArrowDown')
      assert.equal(await focused(page), 'python3.12, process 437')
      await page.keyboard.press('Enter')
      await list.locator('.details').getByText('of one core').waitFor()
      assert.match(await list.locator('.details').innerText(), /Started by\s+python3\.12, 400/i)
      await list.getByRole('button', { name: 'Copy PID' }).click()
      await list.getByRole('button', { name: 'Copied' }).waitFor()
      await page.clock.runFor(2_000)
      await list.getByRole('button', { name: 'Copy PID' }).waitFor()
    }))

  test('whoever chose the share of one core before it was in the settings still has it', () =>
    on({ live: false, prefs: { [PREFS]: { scale: 'core' } } }, async (page) => {
      await pressSettings(page)
      assert.deepEqual(await offered(page, 'CPU of each process'), ['% of the whole CPU', '% of one core, chosen'])
    }))

  test('the CPU of a process can be its share of one core, in every place it is said', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const share = async (): Promise<number> => Number.parseFloat((await card(page, 'processes').locator('li .cpu').first().innerText()).replace(',', ''))
      await card(page, 'processes').getByText('python3.12').waitFor()
      await stop(page)
      const machine = await share()
      await pressSettings(page)
      await pick(page, 'CPU of each process', '% of one core')
      await page.keyboard.press('Escape')
      assert.ok(Math.abs((await share()) / machine - 32) < 2, 'it has 32 cores')
      assert.equal((await saved(page)).scale, 'core')
    }))

  for (const scale of [1, 1.25, 1.5]) for (const theme of ['dark', 'light'] as const) {
    test(`nothing shows between the parts of the memory, at ${scale * 100}% in the ${theme} theme`, async () => {
      // Hardly anything and nearly everything taken, both with several tiny parts.
      for (const [host, palettes] of [['wsl', COLORS.filter((colors) => !BY_HEIGHT.has(colors))], ['linux-amd', [...BY_HEIGHT]]] as const) {
        await on({ live: false, theme, scale, prefs: { [PREFS]: { page: host, panel: { host, part: 'memory' }, colors: palettes[0] } } }, async (page) => {
          const shares = sheet(page).locator('.shares').first()
          const parts = shares.locator('.parts')
          await shares.locator('li').nth(6).waitFor()
          // The line of the limit is over the bar.
          await page.addStyleTag({ content: '.shares .bar s { visibility: hidden; }' })
          for (const width of [406, 300, 540]) {
            await resize(page, width, 1060)
            const widths = await parts.locator('i').evaluateAll((all) => all.map((part) => part.clientWidth))
            assert.ok(widths.every((part) => part >= 2), `each can be seen: ${widths}`)
            const { x, y, width: wide, height } = (await parts.boundingBox())!
            // If something behind them shows, its colour is seen: only at the ends, which are round.
            const over = async (colour: string): Promise<Buffer> => {
              await parts.evaluate((parts, colour) => void (parts.style.background = colour), colour)
              return page.screenshot({ clip: { x: x + 6, y: y + 1, width: wide - 12, height: height - 2 } })
            }
            for (const colors of palettes) {
              await parts.evaluate((parts, colors) => void (parts.closest<HTMLElement>('[data-colors]')!.dataset.colors = colors), colors)
              assert.ok((await over('#fff')).equals(await over('#000')), `${host}, ${colors}, ${width}`)
            }
          }
        })
      }
    })
  }

  for (const theme of ['dark', 'light'] as const) {
    test(`two parts of the memory that touch differ in how light they are, in the ${theme} theme`, () =>
      on({ ...at('wsl', 'memory'), theme }, async (page) => {
        const shares = sheet(page).locator('.shares').first()
        await shares.locator('li').nth(7).waitFor()
        for (const { colors, peaks, heat } of tonesOf('bars').flatMap((tones) => (BY_HEIGHT.has(tones.colors) ? [0, 1, 2, 3, 4].map((step) => `h${step}`) : ['']).map((heat) => ({ ...tones, heat })))) {
          await shares.evaluate((shares, { colors, peaks, heat }) => {
            const { dataset } = shares.closest<HTMLElement>('[data-colors]')!
            dataset.colors = colors
            if (peaks) dataset.peaks = 'true'
            shares.setAttribute('class', `${shares.getAttribute('class')!.replace(/\bh\d\b/, '')} ${heat}`)
          }, { colors, peaks, heat })
          const light = await lightness(shares.locator('li i'), 'backgroundColor')
          const [free, rest] = [light.pop()!, light.pop()!]
          assert.equal(light.length, 6)
          // The last program can be any of them, and there may be nothing between it and what is free.
          const apart = [rest - free, ...light.flatMap((part, i) => [part - (light[i + 1] ?? rest), part - rest, part - free])].map(Math.abs)
          assert.ok(Math.min(...apart) >= 6, `${colors} ${heat} ${peaks}: ${light.map(Math.round)}, then ${Math.round(rest)} and ${Math.round(free)}`)
        }
      }))
  }

  test('what the bar of the memory says when pointed at is what its list says', () =>
    on(at('linux-amd'), async (page) => {
      const memory = card(page, 'memory')
      await memory.locator('.shares li').nth(5).waitFor()
      const total = SCENES.three(Date.now()).find(({ id }) => id === 'linux-amd')!.memory!.total / 2 ** 30
      for (const i of [0, 4, 5]) {
        const [name, size] = [await memory.locator('li span').nth(i).innerText(), await memory.locator('li b').nth(i).innerText()]
        await memory.locator('.parts i').nth(i).hover()
        await memory.locator('li.now', { hasText: name }).waitFor()
        await drawn(page)
        const text = await memory.innerText()
        const said = Number(/(\d+)\s*%/.exec(text)![1])
        assert.ok(Math.abs(said - ((parseFloat(size) / (size.includes('MB') ? 1024 : 1)) / total) * 100) <= 1, `${name}: ${size}, ${said}%`)
      }
    }))

  test('a part of the memory that goes from under the pointer leaves none marked, nor does the one that comes in its place', () =>
    on(at('wsl', 'memory'), async (page) => {
      const shares = sheet(page).locator('.shares').first()
      const use = (percent: number): Promise<void> =>
        page.evaluate((percent) => window.fake.change((machines) => machines.map((machine) => ({ ...machine, history: { ...machine.history, mem: machine.history.mem.map(() => percent) } }))), percent)
      await shares.locator('li').nth(7).hover()
      await shares.locator('li.now', { hasText: 'Free' }).waitFor()
      // Too little for any program to fit in it.
      await use(1)
      await shares.locator('li').nth(2).waitFor({ state: 'detached' })
      await page.mouse.move(0, 0)
      await drawn(page)
      assert.equal(await sheet(page).locator('.reading').count(), 0, 'with two parts')
      await use(60)
      await shares.locator('li').nth(7).waitFor()
      assert.equal(await shares.locator('.now').count(), 0, 'with all of them again')
    }))

  test('a page is not touched while a panel covers it, and is up to date when it is back', () =>
    on({ ...at('linux-amd'), calm: false, clock: true }, async (page) => {
      await card(page, 'disk').click()
      await leftAlone(page, '[data-layer="page"]')
    }))

  test('the panel of a component covers the header behind it, and pressing the strip that is left closes it', async () => {
    for (const [width, height] of [[264, 1_060], [300, 1_060], [406, 1_060], [406, 300]] as const) {
      for (const [behind, opens] of [[null, '[data-id="linux-amd"] .tap[data-part="disk"]'], ['linux-amd', '[data-layer="page"] [data-part="cpu"] h2 button']] as const) {
        await on({ ...at(behind), width, height }, async (page) => {
          const opener = page.locator(opens).first()
          await opener.focus()
          await page.keyboard.press('Enter')
          await sheet(page).waitFor()
          const [top] = await tops(page, '[data-layer="part"]')
          assert.ok(top! >= 8 && top! <= 10, `${width} x ${height}: ${top}`)
          const header = await tops(page, `[data-layer="${behind ? 'page' : 'overview'}"] .head > *`)
          assert.ok(header.length > 1 && Math.min(...header) >= top!, `nothing of it is in the strip: ${header}`)
          await page.mouse.click(width / 2, 4)
          await sheet(page).waitFor({ state: 'detached' })
          assert.deepEqual([await layers(page), await opener.evaluate((one) => one === document.activeElement)], [[behind ? 'page' : 'overview'], true])
        })
      }
    }
  })

  test('the panel of a component says how its host is only when something is wrong, as the overview does, and while it is open', () =>
    on({ live: false, clock: true }, async (page) => {
      const line = sheet(page).locator('.names p')
      const word = line.getByRole('status')
      const answer = (cpu: number, online = true): Promise<void> =>
        page.evaluate(([cpu, online]) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'wsl' ? { ...machine, online: online as boolean, status: online ? 'online' : 'offline', cpu: { ...machine.cpu, percent: cpu as number }, health: { ...machine.health, level: cpu > 85 ? 'strained' : 'ok', cpu: cpu > 85 ? 'strained' : 'ok' } } : machine))), [cpu, online] as const)
      const how = page.locator('[data-id="wsl"] .how > span').first()
      /** What the line has in sight, and what the panel is called. */
      const said = async (): Promise<[string, string | null]> => [await seen(line), await sheet(page).getAttribute('aria-label')]
      await answer(90)
      await how.getByText('Strained').waitFor()
      const red = await ink(how)
      await answer(40, false)
      await how.getByText('Offline').waitFor()
      const grey = await ink(how)
      await answer(40)
      await how.getByText('Healthy').waitFor()
      await graph(page, 'wsl', 'disk').click()
      await line.waitFor()
      assert.deepEqual([await said(), await word.textContent()], [['desk-wsl', 'Disk, desk-wsl'], ''], 'nothing when all is well')
      await answer(90)
      await word.getByText('Strained').waitFor()
      assert.deepEqual([await said(), await ink(word)], [['Strained · desk-wsl', 'Disk, desk-wsl, Strained'], red])
      assert.match((await word.locator('..').getAttribute('title'))!, /^CPU is above 85%\.$/)
      await answer(40, false)
      await word.getByText('Offline').waitFor()
      assert.deepEqual([await said(), await ink(word)], [['Offline · desk-wsl', 'Disk, desk-wsl, Offline'], grey])
      await answer(40)
      await word.getByText('Offline').waitFor({ state: 'detached' })
      assert.equal((await said())[0], 'desk-wsl')
    }))

  /** Of the word, the host, the chip and its base speed in the heading of a panel at this width: whether it is there, seen and whole. */
  async function headed(page: Page, width: number): Promise<string> {
    await resize(page, width)
    return sheet(page).locator('.names p').evaluate((line) => ['[role=status]', '.who > .cut', '.model', '.base'].map((which) => {
      const one = line.querySelector(which)
      if (!one) return 'none'
      const [box, its] = [line.getBoundingClientRect(), one.getBoundingClientRect()]
      return its.top >= box.bottom ? 'gone' : its.right > box.right + 1 || one.scrollWidth > one.clientWidth && getComputedStyle(one).display !== 'inline' ? 'cut' : 'whole'
    }).join(' '))
  }

  test('with no room in that line the chip goes first, then its base speed, then the name is cut, and never how the host is', async () =>
    void (await Promise.all(([
      ['cpu', ['whole whole whole whole', 'whole whole gone whole', 'whole whole gone whole'], 'whole cut gone gone'],
      ['gpu', ['whole whole whole none', 'whole whole cut none', 'whole whole gone none'], 'whole cut gone none']
    ] as const).map(([part, all, long]) => on(at('linux-amd', part), async (page) => {
      const line = sheet(page).locator('.names p')
      const named = (name: string): Promise<void> => page.evaluate((name) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'linux-amd' ? { ...machine, name } : machine))), name)
      await line.getByText('Strained').waitFor()
      const wide = await headed(page, 406)
      const from = (await placesOf(page, '[data-layer="part"] .names p :is(.who, .model, .base)')).map(([x]) => x!)
      assert.deepEqual(from, from.toSorted((a, b) => a - b), `${part}: the host, its chip and the base speed, in the order in which they are read out`)
      assert.deepEqual([wide, await headed(page, 300), await headed(page, 264)], all, part)
      await named('a-name-that-is-longer-than-there-is-room-for')
      await line.getByText('a-name-that').waitFor()
      assert.deepEqual([await headed(page, 264), await headed(page, 300)], [long, long], part)
    })))))

  test('the name of a chip that fits has all of its last letter, whose edge goes out of its width', async () =>
    void (await Promise.all(([['linux-amd', 'gpu'], ['wsl', 'cpu']] as const).map(([host, part]) => on(at(host, part), async (page) => {
      const line = sheet(page).locator('.names p')
      const before = await line.screenshot()
      await line.locator('.model').evaluate((chip) => void (chip.style.overflow = 'visible'))
      assert.ok(before.equals(await line.screenshot()), part)
    })))))

  test('the base speed of a processor is whole after its name, which gives way at any width, and says what it is', () =>
    on({ ...at('laptop', 'cpu'), scene: 'odd' }, async (page) => {
      const line = sheet(page).locator('.names p')
      const base = line.locator('.base')
      for (const width of WIDTHS) {
        const [, host, chip, figure] = (await headed(page, width)).split(' ')
        assert.deepEqual([host, figure], ['whole', 'whole'], `at ${width}`)
        if (width < 480) assert.notEqual(chip, 'whole', `at ${width}`)
      }
      assert.equal(await seen(line), 'field-laptop · AMD Ryzen 7 PRO 7840U w/ Radeon 780M Graphics · 3.30 GHz')
      assert.equal(plain((await base.getByTitle('Its base speed, not how fast it goes now.').textContent())!), '3.30 GHz. Its base speed, not how fast it goes now.', 'for a screen reader too')
      // Where it is not known, nothing is left of it.
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, system: machine.system && { ...machine.system, speed: null } }))))
      await base.waitFor({ state: 'detached' })
      assert.equal(await seen(line), 'field-laptop · AMD Ryzen 7 PRO 7840U w/ Radeon 780M Graphics')
    }))

  test('a page is left as it was behind a panel and behind the settings, and is up to date as soon as it can be seen', () =>
    on({ ...at('linux-amd'), clock: true }, async (page) => {
      const [behind, header] = [page.locator('[data-layer="page"]'), page.locator('[data-layer="page"] .names')]
      const answer = (online: boolean): Promise<void> =>
        page.evaluate((online) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'linux-amd' ? { ...machine, online, status: online ? 'online' : 'offline' } : machine))), online)
      await card(page, 'disk').click()
      await sheet(page).waitFor()
      await count(page, '[data-layer="page"]')
      await answer(false)
      await sheet(page).getByText('Not read now').waitFor()
      await later(page)
      assert.equal(await changes(page), 0)
      await page.keyboard.press('Escape')
      await header.getByText('Offline').waitFor()
      await behind.getByText('Last reading').waitFor()
      await pressSettings(page)
      await page.locator('[data-layer="settings"]').waitFor()
      await count(page, '[data-layer="page"] main')
      await answer(true)
      await read(page)
      assert.equal(await changes(page), 0)
      await page.keyboard.press('Escape')
      await header.getByText('Strained').waitFor()
      await behind.getByText('Last reading').waitFor({ state: 'detached' })
    }))

  test('graphs do not move on as they are uncovered, but only as they are looked at', async () => {
    const rolled = (page: Page): Promise<number> => page.evaluate(() => window.moves.filter(({ what }) => what.includes('div.layers')).length)
    const covers: [Shown, string | null][] = [
      [at('linux-amd'), '[data-layer="page"] [data-part="disk"]'],
      // Covered from the start.
      [at('linux-amd', 'disk'), null],
      [at(null), '[data-id="wsl"] .who'],
      [at(null), '[data-id="wsl"] [data-part="cpu"]']
    ]
    for (const [shown, cover] of covers) {
      await on({ ...shown, calm: false, clock: true }, async (page) => {
        const minute = await evenMinute(page)
        await page.clock.pauseAt(minute - 3_000)
        if (cover) {
          await read(page)
          await page.locator(cover).first().click()
        }
        // Drawn again, for the width there is now.
        await resize(page, 390, 1_060)
        await page.clock.pauseAt(minute + 1_000)
        await read(page)
        await noteMoves(page)
        await page.keyboard.press('Escape')
        await later(page)
        assert.equal(await rolled(page), 0, `after ${cover ?? 'what covered it from the start'}`)
        await page.clock.pauseAt(minute + 121_000)
        await read(page)
        assert.ok((await rolled(page)) > 0, 'and then they do')
      })
    }
  })

  test('what a host starts or stops giving comes and goes on its page', () =>
    on(at('wsl'), async (page) => {
      assert.equal(await card(page, 'gpu').count(), 0)
      const give = (gpu: { percent: number } | null): Promise<void> =>
        page.evaluate((gpu) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'wsl' ? { ...machine, system: { ...machine.system!, gpu }, history: { ...machine.history, gpu: machine.history.t.map((_, i) => (i % 2 ? 12 : 14)) } } : machine))), gpu)
      await give({ percent: 12 })
      await card(page, 'gpu').waitFor()
      await give(null)
      await card(page, 'gpu').getByText('Not read now').waitFor()
    }))

  test('what was open is open again when the panel is shown again, without coming in', () =>
    on({ live: false, calm: false }, async (page) => {
      await graph(page, 'wsl', 'cpu').click()
      await page.locator('[data-layer="part"]').waitFor()
      await page.reload()
      await page.locator('[data-layer="part"] h1', { hasText: 'CPU' }).waitFor()
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
    }))

  test('a host that leaves closes its page, and a GPU that arrives late finds its place', () =>
    on({ live: false }, async (page) => {
      assert.equal(await page.locator('[data-id="wsl"] .plot').count(), 2)
      await page.evaluate(() =>
        window.fake.change((machines) =>
          machines.map((machine) => (machine.id === 'wsl' ? { ...machine, system: { ...machine.system!, gpu: { percent: 12 } }, history: { ...machine.history, gpu: machine.history.t.map(() => null) } } : machine))
        )
      )
      await graph(page, 'wsl', 'gpu').waitFor()
      await page.locator('[data-id="wsl"] .who').click()
      await page.locator('[data-layer="page"]').waitFor()
      await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => id !== 'wsl')))
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.deepEqual(await order(page), ['local', 'linux-amd'])
      assert.deepEqual(await layers(page), ['overview'])
    }))

  test('with no new reading nothing changes and nothing moves', async () => {
    // The GPU's panel and not the CPU's: a list of processes is a reading too.
    for (const shown of [{ scene: 'ten', live: false }, at('linux-amd', 'gpu'), { ...at('blocked'), scene: 'odd' }] as Shown[]) {
      await on({ ...shown, calm: false, clock: true }, async (page) => {
        // What is still to come moves, but not for longer than this.
        await page.clock.runFor(10_000)
        await settled(page)
        await count(page)
        await page.clock.runFor(1_500)
        assert.equal(await changes(page), 0)
        assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
      })
    }
  })

  test('a reading writes only what it changes', () =>
    on({ scene: 'ten', live: false, clock: true }, async (page) => {
      const nodes = await page.evaluate(() => document.querySelectorAll('#app *').length)
      await count(page)
      await read(page)
      const written = await changes(page)
      assert.ok(written > 10 && written < nodes / 4, `${written} changes in ${nodes} nodes`)
    }))

  test('the overview is not touched while a host, a panel or the settings cover it, nor a page while the settings do, and is up to date when it is back', async () => {
    const covers: [Shown, covered: string, (page: Page) => Promise<void>][] = [
      [{}, 'overview', (page) => page.locator('[data-id="wsl"] .who').click()],
      [{}, 'overview', (page) => page.locator('[data-id="wsl"] .tap[data-part="cpu"]').click()],
      [{}, 'overview', pressSettings],
      [at('linux-amd'), 'page', pressSettings]
    ]
    for (const [shown, covered, cover] of covers) {
      await on({ ...shown, live: false, clock: true }, async (page) => {
        await cover(page)
        await leftAlone(page, `[data-layer="${covered}"]`)
      })
    }
  })

  test('hidden or paused, no reading is drawn; back again, all of them are', () =>
    on({ live: false, clock: true }, async (page) => {
      await become(page, 'hidden')
      await count(page)
      await read(page, 5)
      assert.equal(await changes(page), 0)
      await become(page, 'visible')
      await page.waitForFunction(() => window.changes > 0)
      await pause(page)
      await page.getByText('Paused').waitFor()
      const before = await changes(page)
      await read(page, 5)
      assert.equal(await changes(page), before)
    }))

  test('with less motion asked for, everything is there at once', () =>
    on({ live: false, calm: true }, async (page) => {
      await page.locator('[data-id="wsl"] .who').click()
      await page.locator('[data-layer="page"]').waitFor()
      assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
      await page.keyboard.press('Escape')
      await drawn(page)
      assert.deepEqual(await layers(page), ['overview'])
      assert.equal(await page.locator('[data-layer="page"]').count(), 0)
    }))

  /** Takes note of all that moves from now on: what it is, and how it ends. */
  const noteMoves = (page: Page): Promise<void> =>
    page.evaluate(() => {
      window.moves = []
      const note = (on: Element, name = '') => {
        const layer = on.closest<HTMLElement>('[data-layer]')?.dataset.layer ?? 'panel'
        const move: (typeof window.moves)[number] = { what: `${layer} ${on.localName}.${on.classList[0]} ${name}`.trim(), how: 'moving' }
        window.moves.push(move)
        return move
      }
      const { animate } = Element.prototype
      Element.prototype.animate = function (...how) {
        const animation = animate.apply(this, how)
        // Svelte starts each one with another that lasts nothing.
        if (animation.effect!.getComputedTiming().duration) {
          const move = note(this)
          animation.finished.then(() => void (move.how = 'ended'), () => void (move.how = 'cut short'))
        }
        return animation
      }
      // Those of the styles say it themselves.
      const now = new Map<Element, Map<string, (typeof window.moves)[number]>>()
      const listen = (event: string, how: 'moving' | 'ended' | 'cut short'): void =>
        document.addEventListener(event, (said) => {
          const on = said.target as Element
          const name = said instanceof TransitionEvent ? said.propertyName : (said as AnimationEvent).animationName.replace(/^svelte-\w+-/, '')
          const its = now.get(on) ?? new Map()
          now.set(on, its)
          if (how !== 'moving') {
            // What was moving before is not of these.
            if (its.has(name)) its.get(name)!.how = how
            return
          }
          const move = note(on, name)
          its.set(name, move)
          // What is taken away with its animation says so to nobody else.
          on.addEventListener('animationcancel', () => (move.how = 'cut short'), { once: true })
        })
      for (const event of ['transitionrun', 'animationstart']) listen(event, 'moving')
      for (const event of ['transitionend', 'animationend']) listen(event, 'ended')
      for (const event of ['transitioncancel', 'animationcancel']) listen(event, 'cut short')
    })

  test('the sheet of a host whose page has gone and come back behind it goes as always', () =>
    on({ ...at('linux-amd'), clock: 'stopped', calm: false }, async (page) => {
      await openSetup(page)
      await page.clock.runFor(1_000)
      // For longer than the panel waits for a host that it had.
      await restart(page, 14_000)
      await page.clock.runFor(13_000)
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['setup'])
      await page.clock.runFor(3_000)
      await page.locator('[data-layer="page"]').waitFor()
      await settled(page)
      await noteMoves(page)
      await page.keyboard.press('Escape')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual([...new Set(await page.evaluate(() => window.moves.map(({ what, how }) => `${what} ${how}`)))].sort(), ['panel div.shade ended', 'setup div.layer ended'])
      assert.deepEqual(await layers(page), ['page'])
    }))

  const lift = async (page: Page, id = 'local', by = 375): Promise<void> => {
    const { x, y } = (await page.locator(`[data-id="${id}"]`).boundingBox())!
    await page.mouse.move(x + 90, y + 45)
    await page.mouse.down()
    await page.mouse.move(x + 90, y + 45 + by, { steps: 8 })
  }
  const liftRow = (page: Page): Promise<void> => dragRow(page, barRow(page, 'local').locator('b'), 34)
  type Motion = {
    /** What is open, and what is done before it. */
    shown?: Shown
    first?: (page: Page) => Promise<unknown>
    act: (page: Page) => Promise<unknown>
    moves: string[]
    /** What is done once they have ended, and what is not there any more then. */
    last?: (page: Page) => Promise<unknown>
    gone?: string
  }
  /** Everything that moves in the panel. What is new goes here too. */
  const motions: Record<string, Motion> = {
    'a page comes in': {
      act: (page) => page.locator('[data-id="wsl"] .who').press('Enter'),
      moves: ['overview div.layer opacity ended', 'overview div.layer transform ended', 'overview div.layer visibility ended', 'page div.layer ended']
    },
    'a page goes': {
      shown: at('wsl'),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['overview div.layer opacity ended', 'overview div.layer transform ended', 'page div.layer ended'],
      gone: '[data-layer="page"]'
    },
    'another host takes its page': {
      shown: at('wsl'),
      first: (page) => press(page, 'Host'),
      act: (page) => page.locator('[role^=menuitem]', { hasText: 'render-box' }).press('Enter'),
      moves: ['page main.scroll ended']
    },
    'a component comes up': {
      act: (page) => graph(page, 'wsl', 'cpu').locator('.plot').press('Enter'),
      moves: ['panel div.shade ended', 'part div.layer ended']
    },
    'a component goes': {
      shown: at('wsl', 'cpu'),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['panel div.shade ended', 'part div.layer ended'],
      gone: '[data-layer="part"], .shade'
    },
    'another component takes its place': {
      shown: at('wsl', 'cpu'),
      act: (page) => press(page, 'Memory'),
      moves: ['part main.scroll ended']
    },
    'the settings come in': {
      first: (page) => press(page, 'Options'),
      act: (page) => page.getByRole('menuitem', { name: 'Settings' }).press('Enter'),
      moves: ['overview div.layer opacity ended', 'overview div.layer transform ended', 'overview div.layer visibility ended', 'settings div.layer ended']
    },
    'the settings go': {
      shown: at('wsl'),
      first: (page) => pressSettings(page),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['page div.layer opacity ended', 'page div.layer transform ended', 'settings div.layer ended'],
      gone: '[data-layer="settings"]'
    },
    'a section of the settings comes in': {
      first: (page) => pressSettings(page),
      act: (page) => sectionRow(page, 'Appearance').press('Enter'),
      moves: ['section div.layer ended', 'settings div.layer opacity ended', 'settings div.layer transform ended', 'settings div.layer visibility ended']
    },
    'a section of the settings goes': {
      first: (page) => pressSettings(page, 'Appearance'),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['section div.layer ended', 'settings div.layer opacity ended', 'settings div.layer transform ended'],
      gone: '[data-layer="section"]'
    },
    'a switch of the settings goes to its other side': {
      first: (page) => pressSettings(page),
      act: (page) => page.getByRole('switch').first().press('Space'),
      moves: ['settings i.knob transform ended', 'settings span.switch background-color ended']
    },
    'the ways to add a computer open under the hosts': {
      act: (page) => adder(page).press('Enter'),
      moves: ['overview div.menu pop ended', 'overview svg.icon transform ended']
    },
    'how to add one with Orca comes up': {
      first: (page) => adder(page).press('Enter'),
      act: (page) => way(page, 'With Orca').press('Enter'),
      moves: ['add div.layer ended', 'overview svg.icon transform ended', 'panel div.shade ended']
    },
    'how to add one with Orca goes': {
      first: (page) => add(page, 'With Orca'),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['add div.layer ended', 'panel div.shade ended'],
      gone: '[data-layer="add"], .shade'
    },
    'how a host is connected to comes up': {
      shown: { ...at('linux-amd'), scene: 'ssh' },
      first: (page) => press(page, 'Options'),
      act: (page) => page.getByRole('menuitem', { name: 'SSH connection' }).press('Enter'),
      moves: ['panel div.shade ended', 'setup div.layer ended']
    },
    'how a host is connected to goes': {
      first: (page) => add(page),
      act: (page) => page.keyboard.press('Escape'),
      moves: ['panel div.shade ended', 'setup div.layer ended'],
      gone: '[data-layer="setup"], .shade'
    },
    'a sheet goes to the height of what takes the place of the rest': { ...CHANGES['from a new host to the names']!, moves: ['setup div.fit ended'] },
    'a sheet takes the place of another, from its height': { ...CHANGES['from Orca to SSH']!, moves: ['setup div.fit ended'], gone: '[data-layer="add"]' },
    'a sheet makes room for what comes in it': { ...CHANGES['something wrong']!, moves: ['setup div.fit ended'] },
    'a menu opens': {
      act: (page) => press(page, 'Options'),
      moves: ['overview div.menu pop ended']
    },
    'a card shows that it can be dragged': {
      act: (page) => page.locator('[data-id="local"]').hover(),
      moves: ['overview i.grip opacity ended']
    },
    'the other cards make room for one': {
      first: (page) => page.locator('[data-id="local"]').hover(),
      act: lift,
      moves: ['overview i.grip opacity ended', 'overview section.card transform ended']
    },
    'a card settles where it is put down': {
      shown: { clock: true },
      first: lift,
      act: async (page) => {
        // The list takes its new order by its own clock, a moment before the card is there.
        await stop(page)
        await page.mouse.up()
      },
      moves: ['overview section.card transform ended'],
      last: later,
      gone: '.lifted'
    },
    'the other row of the status bar makes room for one': {
      shown: two(),
      first: (page) => pressSettings(page, 'Status bar'),
      act: liftRow,
      moves: ['section li.row transform ended']
    },
    'a row of the status bar settles where it is put down': {
      shown: two({ clock: true }),
      first: async (page) => {
        await pressSettings(page, 'Status bar')
        await settled(page)
        await liftRow(page)
      },
      act: async (page) => {
        await stop(page)
        await page.mouse.up()
      },
      moves: ['section li.row transform ended'],
      last: later,
      gone: '.lifted'
    },
    'the rows of the status bar change places with the keyboard': {
      shown: two(),
      first: (page) => pressSettings(page, 'Status bar'),
      act: (page) => page.locator('[data-layer="section"] li[data-id="local"] .out').press('Alt+ArrowDown'),
      moves: ['section li.row ended']
    },
    'a host in one line opens': {
      shown: { prefs: { [PREFS]: { turned: ['local', 'wsl', 'linux-amd'] } } },
      act: (page) => page.locator('.host[data-id="local"]').click(),
      moves: ['overview i.grip opacity ended', 'overview main.scroll ended', 'overview svg.icon transform ended'],
      gone: '.turning'
    },
    'a host goes to one line': {
      act: (page) => page.locator('.host[data-id="wsl"] .fold').press('Enter'),
      moves: ['overview main.scroll ended', 'overview section.host ended', 'overview svg.icon transform ended'],
      gone: '.turning'
    },
    'all of them go to one line': {
      act: (page) => press(page, 'Fold all'),
      moves: ['overview main.scroll ended', 'overview section.host ended', 'overview svg.icon transform ended'],
      gone: '.turning'
    },
    'cards change places with the keyboard': {
      act: (page) => page.locator('[data-id="local"] .who').press('Alt+ArrowDown'),
      moves: ['overview section.card ended']
    },
    'what is on its way moves until it comes': {
      shown: starting(1),
      act: async (page) => {
        await page.clock.runFor(500)
        await page.waitForFunction(() => window.moves.length === 2)
        await page.clock.runFor(5_000)
      },
      moves: ['overview div.coming coming cut short']
    },
    'the graphs move on when a stretch of time is over': {
      shown: { clock: true },
      act: async (page) => {
        for (let i = 0; i < 12 && !(await page.evaluate(() => window.moves.length)); i += 1) {
          await page.clock.runFor(10_000)
          await page.evaluate(() => window.fake.read())
        }
      },
      moves: ['overview div.layers ended']
    }
  }
  for (const [what, { shown, first, act, moves, last, gone }] of Object.entries(motions)) {
    test(`${what}, and that gets to its end`, () =>
      on({ live: false, ...shown, calm: false }, async (page) => {
        await first?.(page)
        await settled(page)
        await noteMoves(page)
        await act(page)
        // Until something has moved, and all that did has ended.
        await page.waitForFunction(() => window.moves.length > 0 && window.moves.every(({ how }) => how !== 'moving'))
        assert.deepEqual([...new Set(await page.evaluate(() => window.moves.map(({ what, how }) => `${what} ${how}`)))].sort(), moves)
        await last?.(page)
        await page.waitForFunction((gone) => !(gone && document.querySelector(gone)) && document.getAnimations().length === 0, gone)
      }))
  }

  test('Orca not answering is said with what to do, and to a screen reader that it has not answered yet', async () => {
    await on({ broken: 'error' }, async (page) => {
      await page.getByText('Orca is not answering').waitFor()
      await page.getByText('under Settings > Plugins, or restart Orca.').waitFor()
      assert.equal(await page.getByText('unavailable').count(), 0, 'and not as Orca says it')
    })
    await on({ broken: 'silent' }, async (page) => page.getByRole('status').getByText('Connecting to Orca…').waitFor())
  })

  test('once that is said it stays while Orca is asked again, until it answers', () =>
    on({ live: false, clock: 'stopped', broken: 'silent', prefs: { [PREFS]: { last: were('local wsl', 'linux-amd') } } }, async (page) => {
      const failed = page.getByText('Orca is not answering')
      const tries = (): Promise<number> => page.evaluate(() => window.fake.requests.length)
      /** Lets this many seconds pass, and looks at each. */
      const still = async (seconds: number): Promise<void> => {
        for (let s = 0; s < seconds; s += 1) {
          await page.clock.runFor(1_000)
          assert.deepEqual([await failed.count(), await page.locator('.coming').count(), await adder(page).count()], [1, 0, 0], `try ${await tries()}`)
        }
      }
      await page.clock.runFor(9_999)
      assert.equal(await failed.count(), 0)
      await page.clock.runFor(1)
      await still(34)
      assert.ok((await tries()) >= 3)
      await page.evaluate(() => window.fake.mend('error'))
      await still(12)
      await page.evaluate(() => window.fake.mend())
      await page.clock.runFor(5_000)
      assert.deepEqual([await failed.count(), await page.locator('.coming').count(), (await order(page)).length, await adder(page).count()], [0, 0, 3, 1])
    }))

  test('the hosts come to where their empty cards were, one after another, and nothing moves from its place', async () => {
    for (const [width, height] of [[406, 1_060], [300, 1_060], [406, 800], [300, 800], [406, 500], [300, 500]] as const) {
      await on({ ...starting(1), width, height }, async (page) => {
        const places = (): Promise<number[][]> => placesOf(page, '[data-layer="overview"] > .head, main > .card')
        await page.clock.runFor(900)
        const before = await places()
        assert.deepEqual([before.length, (await coming(page))[0], await page.locator('.host').count()], [3, 2, 0], 'a card for each computer there was')
        for (const [hosts, plots] of [[1, 0], [1, 3], [3, 3], [3, 5], [3, 8]]) {
          await page.clock.runFor(hosts === 1 && !plots ? 150 : 700)
          assert.deepEqual([await page.locator('.host').count(), await page.locator('.plot').count(), await adder(page).count()], [hosts, plots, hosts === 3 ? 1 : 0])
          assert.deepEqual(await places(), before, `${hosts} hosts and ${plots} graphs, ${width} x ${height} px`)
        }
        assert.deepEqual(await coming(page), [0, 0])
      })
    }
  })

  test('and so on the page of a host that was open, which is there from the start and takes no focus', async () => {
    for (const width of [406, 300]) {
      await on({ ...starting(1, { page: 'linux-amd' }), width, calm: false }, async (page) => {
        const places = async (): Promise<number[][]> => [...(await placesOf(page, '[data-layer="page"] > .head, [data-layer="page"] .periods')), (await placesOf(page, '[data-layer="page"] main .card'))[0]!.slice(0, 3)]
        await page.clock.runFor(900)
        const before = await places()
        assert.deepEqual([await layers(page), await focused(page), await page.locator('[data-layer="overview"] .coming').count()], [['page'], 'BODY', 0])
        await page.clock.runFor(1_700)
        await page.locator('[data-layer="page"] h1', { hasText: 'render-box' }).waitFor()
        assert.deepEqual([await places(), await card(page, 'cpu').count()], [before, 0], 'it is there, and has not been read')
        await page.clock.runFor(1_400)
        assert.deepEqual([await places(), await card(page, 'cpu').count()], [before, 1])
        assert.deepEqual([await layers(page), await focused(page)], [['page'], 'BODY'])
      })
    }
    // The first time after an update it is not known how many hosts there were, which says nothing of the page.
    await on(starting(1, { page: 'linux-amd', last: undefined }), async (page) => {
      await page.clock.runFor(300)
      for (let ms = 300; !(await card(page, 'cpu').count()); ms += 50) {
        assert.ok(ms < 5_000)
        assert.deepEqual([await layers(page), (await coming(page))[0] > 0], [['page'], true], `the shapes are there until the cards are, ${ms} ms`)
        await page.clock.runFor(50)
      }
    })
    await on(starting('always', { page: 'linux-amd' }), async (page) => {
      await page.clock.runFor(500)
      await page.getByRole('button', { name: 'Back to all hosts' }).click()
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      await page.clock.runFor(500)
      assert.deepEqual([await layers(page), (await coming(page))[0]], [['overview'], 2], 'it can be left before it comes')
    })
  })

  test('what was open of a host that Orca does not have any more is forgotten as soon as Orca says so, and not when the plugin starts again', async () => {
    const open = async (page: Page): Promise<unknown[]> => [await layers(page), await focused(page), (await saved(page)).page, (await saved(page)).panel]
    for (const gone of [{ page: 'unpaired' }, { panel: { host: 'unpaired', part: 'cpu' } }]) {
      await on({ ...starting(1, gone), calm: false }, async (page) => {
        await page.clock.runFor(3_000)
        assert.deepEqual(await open(page), [['overview'], 'BODY', null, null])
        await page.evaluate(() => window.fake.startOver())
        await page.clock.runFor(1_000)
        assert.deepEqual(await open(page), [['overview'], 'BODY', null, null])
      })
    }
    const kept = { host: 'linux-amd', part: 'cpu' }
    await on({ ...at('linux-amd', 'cpu'), clock: 'stopped' }, async (page) => {
      await restart(page)
      assert.deepEqual(await open(page), [['page'], 'BODY', 'linux-amd', kept])
      await page.clock.runFor(1_500)
      assert.deepEqual(await open(page), [['part'], 'BODY', 'linux-amd', kept])
    })
    await on(at('linux-amd', 'cpu'), async (page) => {
      await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => id !== 'linux-amd')))
      assert.deepEqual(await open(page), [['overview'], 'BODY', null, null], 'it has left')
    })
  })

  test('closing a page that was open since the last time leaves the focus on the card of its host', async () => {
    for (const shown of [starting(1, { page: 'linux-amd' }), { ...at('linux-amd'), clock: 'stopped' } as Shown]) {
      await on(shown, async (page) => {
        await page.clock.runFor(5_000)
        await page.keyboard.press('Escape')
        assert.deepEqual([await layers(page), await focused(page)], [['overview'], 'Open render-box'])
      })
    }
    await on(starting('always', { page: 'linux-amd' }), async (page) => {
      await page.clock.runFor(500)
      await page.keyboard.press('Escape')
      assert.deepEqual([await layers(page), await focused(page)], [['overview'], OF_SEVERAL], 'its card has not come')
    })
  })

  test('and so does closing the panel of a component that the plugin starting again has closed and opened', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      const opener = graph(page, 'linux-amd', 'cpu').locator('.plot')
      const name = await opener.getAttribute('aria-label')
      const close = async (): Promise<string> => {
        assert.deepEqual(await layers(page), ['part'])
        await page.keyboard.press('Escape')
        assert.deepEqual(await layers(page), ['overview'])
        return focused(page)
      }
      await opener.press('Enter')
      assert.equal(await close(), name, 'it is what opened it')
      for (const [goes, focus] of [[null, 'Open render-box'], ['local', 'Open Windows']] as const) {
        await opener.press('Enter')
        await restart(page)
        assert.deepEqual([await layers(page), await focused(page)], [['overview'], OF_SEVERAL])
        // Where the person may go meanwhile.
        if (goes) await page.locator(`[data-id="${goes}"] .who`).focus()
        await page.clock.runFor(1_500)
        assert.equal(await close(), focus)
      }
    }))

  test('and so does closing one after the other a panel and its page, when their host has taken long to be back', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      await page.locator('[data-id="linux-amd"] .who').press('Enter')
      await card(page, 'cpu').locator('h2 button').first().press('Enter')
      await restart(page, 12_000)
      await page.clock.runFor(11_000)
      assert.deepEqual(await layers(page), ['overview'], 'they are not waited for any more')
      await page.clock.runFor(2_000)
      for (const front of ['part', 'page']) {
        assert.deepEqual(await layers(page), [front])
        await page.keyboard.press('Escape')
      }
      assert.deepEqual([await layers(page), await focused(page)], [['overview'], 'Open render-box'])
    }))

  test('a panel that has gone with its page is not taken for the next one that is opened', () =>
    on({ live: false }, async (page) => {
      await page.locator('[data-id="linux-amd"] .who').press('Enter')
      await card(page, 'cpu').locator('h2 button').first().press('Enter')
      await page.evaluate(() => window.fake.change((machines) => machines.slice(0, -1)))
      await drawn(page)
      assert.deepEqual(await layers(page), ['overview'])
      const opener = graph(page, 'wsl', 'cpu').locator('.plot')
      await opener.press('Enter')
      assert.deepEqual(await layers(page), ['part'])
      await page.keyboard.press('Escape')
      assert.equal(await focused(page), await opener.getAttribute('aria-label'))
    }))

  test('what closes or opens by itself leaves the focus where the person is writing, out of the panel', () =>
    on({ scene: 'ten', live: false, clock: 'stopped' }, async (page) => {
      const frame = await framed(page)
      const writing = page.locator('textarea')
      /** Where the focus is, out of the panel and in it. */
      const focus = async (): Promise<string[]> => [await page.evaluate(() => document.activeElement!.localName), await focused(frame)]
      const openLast = async (): Promise<void> => {
        await frame.locator('.host .who').last().click()
        await frame.locator('[data-layer="page"] h1').waitFor()
        assert.deepEqual(await focus(), ['iframe', 'Back to all hosts'])
      }
      const lastLeaves = async (): Promise<void> => {
        await frame.evaluate(() => window.fake.change((machines) => machines.slice(0, -1)))
        await later(page)
        assert.deepEqual(await layers(frame), ['overview'])
      }
      await openLast()
      await lastLeaves()
      assert.deepEqual(await focus(), ['iframe', OF_SEVERAL], 'whoever is in the panel is not left with none')
      await openLast()
      await writing.focus()
      await lastLeaves()
      assert.equal((await focus())[0], 'textarea', 'its host has left')
      await openLast()
      await writing.focus()
      await restart(frame)
      for (const shape of [1, 0]) {
        assert.deepEqual([await frame.locator('[data-layer="page"] .names > .coming').count(), (await focus())[0]], [shape, 'textarea'], 'the plugin starts again')
        await later(page)
        await later(page)
      }
      await page.keyboard.type('still here')
      assert.equal(await writing.inputValue(), 'still here')
    }))

  /** All that moves, but for what is on its way. */
  const moving = (page: Page): Promise<number> => page.evaluate(() => document.getAnimations().filter((move) => (move as CSSAnimation).animationName?.includes('coming') !== true).length)
  test('a panel that was open since the last time is there as soon as its host, without moving or taking the focus', () =>
    on({ ...starting(1, { panel: { host: 'linux-amd', part: 'cpu' } }), calm: false }, async (page) => {
      await page.clock.runFor(1_900)
      assert.deepEqual([await layers(page), await order(page)], [['overview'], ['local']])
      await page.clock.runFor(520)
      assert.deepEqual([await layers(page), await focused(page), await moving(page)], [['part'], 'BODY', 0])
    }))

  test('but not once the person has done something else, which moves and takes the focus as always', async () => {
    const panel = { host: 'linux-amd', part: 'cpu' }
    /** `what` moves, or did: on a busy computer it may be over before anybody looks. */
    const after = async (page: Page, front: string, focus: string, what = front): Promise<void> => {
      assert.deepEqual([await layers(page), await focused(page)], [[front], focus])
      await page.waitForFunction((what) => window.moves.some((move) => move.what === what), `${what} div.layer`)
      await page.clock.runFor(5_000)
      assert.deepEqual([await layers(page), await sheet(page).count(), (await saved(page)).panel], [[front], 0, null])
    }
    await on({ ...starting(1, { page: 'linux-amd', panel }), calm: false }, async (page) => {
      await page.clock.runFor(600)
      await noteMoves(page)
      await page.getByRole('button', { name: 'Back to all hosts' }).click()
      await after(page, 'overview', OF_SEVERAL, 'page')
    })
    await on({ ...starting(1, { panel }), calm: false }, async (page) => {
      await page.clock.runFor(1_900)
      await noteMoves(page)
      await page.locator('[data-id="local"] .who').focus()
      await page.keyboard.press('Enter')
      await after(page, 'page', 'Back to all hosts')
    })
    await on({ ...starting(1, { panel }), calm: false }, async (page) => {
      await page.clock.runFor(1_900)
      await noteMoves(page)
      await pressSettings(page)
      await after(page, 'settings', 'Back')
    })
    // Orca takes so long to say which hosts it has that the page is not on its way any more.
    await on({ ...starting(1, { page: 'linux-amd' }), step: 13_000 }, async (page) => {
      await page.clock.runFor(12_000)
      assert.deepEqual([await layers(page), (await saved(page)).page], [['overview'], 'linux-amd'], 'it may still come by itself')
      await pressSettings(page)
      await page.keyboard.press('Escape')
      await page.clock.runFor(60_000)
      assert.deepEqual([await order(page), await layers(page), (await saved(page)).page], [['local', 'wsl', 'linux-amd'], ['overview'], null])
    })
  })

  test('a page keeps the focus while the plugin starts again, but does not take it from what is in front', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      const through = async (): Promise<string[]> => {
        const out: string[] = []
        await restart(page)
        for (const shape of [1, 0]) {
          assert.equal(await page.locator('[data-layer="page"] .names > .coming').count(), shape)
          out.push(await focused(page))
          await page.clock.runFor(1_500)
        }
        return out
      }
      await page.locator('[data-id="linux-amd"] .who').click()
      await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).focus()
      assert.deepEqual(await through(), ['Back to all hosts', 'Back to all hosts'])
      await pressSettings(page, 'Appearance')
      const lines = page.locator('[data-layer="section"]').getByRole('button', { name: 'Lines' })
      await lines.focus()
      const before = await focused(page)
      assert.deepEqual(await through(), [before, before])
      assert.ok(await hasFocus(lines))
    }))

  test('the cards cannot be put in another order until all of them have come', () =>
    on({ ...starting(1, { last: were(...SCENES.ssh(0).map(({ id }) => id)), order: ['local', 'linux-amd', 'small', 'ssh-1'] }), scene: 'ssh', calm: false }, async (page) => {
      const before = ['local', 'small', 'ssh-1', 'new']
      /** Drags a card up, and says which ones move. */
      const drag = async (id: string): Promise<string[]> => {
        await lift(page, id, -150)
        const moved = await order(page, '.computer[style*="translateY"] .host')
        await page.keyboard.press('Escape')
        await page.mouse.up()
        // Until it is back in its place.
        await page.clock.runFor(250)
        return moved
      }
      await page.clock.runFor(1_900)
      assert.deepEqual([await order(page), (await coming(page))[0] > 0], [before, true])
      assert.deepEqual([await page.locator('.movable').count(), await drag('ssh-1')], [0, []])
      await page.locator('[data-id="local"] .who').focus()
      await page.evaluate(() => window.addEventListener('keydown', (event) => (window.changes = Number(!event.defaultPrevented))))
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual([await order(page), await layers(page), await changes(page)], [before, ['overview'], 0], 'nor does the browser scroll')
      await page.clock.runFor(12_000)
      assert.deepEqual([await page.locator('.movable').count(), await drag('small')], [9, ['server', 'small']])
    }))

  test('a card that is moved before Orca has said which hosts it has leaves the others their place', async () => {
    const ids = ['server', 'local', 'unpaired', 'linux-amd', 'small', 'ssh-1', 'new']
    /** With as many as there are before that: none is waited for. */
    const shown: Shown = { ...starting(1, { last: were('local', 'small', 'ssh-1', 'new'), order: ids }), scene: 'ssh', calm: false }
    const kept = async (page: Page): Promise<unknown> => (await saved(page)).order
    const all = (page: Page, order: string[]): Promise<void> => page.waitForFunction((order) => [...document.querySelectorAll<HTMLElement>('.host')].map((card) => card.dataset.id).filter((id) => order.includes(id!)).join() === order.join(), order).then(() => undefined)
    await on(shown, async (page) => {
      await page.clock.runFor(1_900)
      assert.deepEqual(await order(page), ['local', 'small', 'ssh-1', 'new'])
      await page.locator('[data-id="local"] .who').press('Alt+ArrowDown')
      assert.deepEqual([await order(page), await kept(page)], [['small', 'local', 'ssh-1', 'new'], ['server', 'small', 'unpaired', 'linux-amd', 'local', 'ssh-1', 'new']])
      await page.clock.runFor(8_000)
      await all(page, ['server', 'small', 'linux-amd', 'local', 'ssh-1', 'new'])
    })
    // The others come while it is in the air: it is the one that is moved.
    await on(shown, async (page) => {
      await page.clock.runFor(1_900)
      await lift(page, 'ssh-1', -150)
      await page.clock.runFor(8_000)
      assert.equal((await order(page)).length, 4)
      await page.mouse.up()
      await later(page)
      await all(page, ['server', 'local', 'linux-amd', 'ssh-1', 'small', 'new'])
    })
  })

  test('a host that is missing from a list and is in the next one has its place, also when another card is moved meanwhile', () =>
    on({ scene: 'macs', live: false, clock: true, prefs: { [PREFS]: { order: ['basic-mac', 'mac-intel', 'local'] } } }, async (page) => {
      const away = async (meanwhile: () => Promise<unknown>): Promise<void> => {
        const all = await page.evaluateHandle(() => {
          let all: MachineView[]
          window.fake.change((machines) => (all = machines).filter(({ id }) => id !== 'mac-intel'))
          return all!
        })
        await later(page)
        assert.equal((await order(page)).length, 2)
        await meanwhile()
        await page.evaluate((all) => window.fake.change(() => all), all)
        await later(page)
      }
      await away(() => read(page))
      assert.deepEqual(await order(page), ['basic-mac', 'mac-intel', 'local'])
      await away(() => page.locator('[data-id="local"] .who').press('Alt+ArrowUp'))
      assert.deepEqual(await order(page), ['local', 'mac-intel', 'basic-mac'])
    }))

  test('what comes in under 300 ms has nothing before it', async () => {
    /** Looks at each moment of this long. */
    const nothing = async (page: Page, long: number, since: string): Promise<void> => {
      for (let ms = 0; ms < long; ms += 20) {
        assert.deepEqual([await coming(page), await page.getByText('Connecting to Orca').count()], [[0, 0], 0], `${ms} ms after ${since}`)
        await page.clock.runFor(20)
      }
    }
    await on({ ...starting(0.2), step: 20 }, async (page) => {
      await nothing(page, 600, 'it opens')
      assert.equal(await page.locator('.plot').count(), 8)
    })
    // Two more hosts than there was room for, which are read 100 and 200 ms after Orca says that it has them.
    await on({ ...starting(1, { last: were('local') }), step: 100 }, async (page) => {
      await page.clock.runFor(1_110)
      await nothing(page, 500, 'the first host is read')
      assert.equal(await page.locator('.plot').count(), 8)
    })
    // A list that did not come before its page was left, and does as soon as it is back.
    await on({ live: false, clock: 'stopped' }, async (page) => {
      await answers(page, 'fleet.processes', 'late')
      const open = (): Promise<void> => page.locator('[data-id="linux-amd"] .who').click()
      await open()
      await page.clock.runFor(1_000)
      assert.deepEqual(await coming(page), [1, 0])
      await page.keyboard.press('Escape')
      await page.clock.runFor(90_000)
      await open()
      await nothing(page, 100, 'it is open again')
      await page.evaluate(() => window.answer())
      await card(page, 'processes').locator('li').first().waitFor()
    })
    await on(starting('always'), async (page) => {
      await page.clock.runFor(299)
      assert.deepEqual(await coming(page), [0, 0])
      await page.clock.runFor(1)
      assert.deepEqual(await coming(page), [2, 0], 'and with less motion asked for, nothing moves later either')
    })
  })

  test('while there are empty cards, a screen reader is told what they are', async () => {
    for (const [layer, open, shape] of [['overview', {}, 'main > .coming'], ['page', { page: 'linux-amd' }, '.names > .coming']] as const) {
      await on(starting(1, open), async (page) => {
        const shapes = page.locator(`[data-layer="${layer}"] ${shape}`)
        const said = async (): Promise<string> => (await page.locator(`[data-layer="${layer}"] [role="status"]`).allInnerTexts()).join('')
        await page.clock.runFor(400)
        assert.equal(await said(), 'Connecting to Orca…')
        await page.clock.runFor(800)
        while (await shapes.count()) {
          assert.equal(await said(), 'The first readings are on their way.')
          await page.clock.runFor(100)
        }
        assert.equal(await said(), '')
      })
    }
  })

  test('they stop moving when Orca does not answer, when the panel is hidden or paused, and behind something else', () =>
    on({ ...starting(1), wait: undefined, broken: 'silent', calm: false }, async (page) => {
      await page.clock.runFor(500)
      assert.deepEqual(await coming(page), [2, 2])
      await become(page, 'hidden')
      assert.deepEqual(await coming(page), [2, 0])
      await become(page, 'visible')
      assert.deepEqual(await coming(page), [2, 2])
      await pause(page)
      assert.deepEqual(await coming(page), [2, 0])
      await pause(page)
      assert.deepEqual(await coming(page), [2, 2])
      await page.getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'Settings' }).click()
      assert.deepEqual(await coming(page), [2, 0])
      await page.keyboard.press('Escape')
      await page.clock.runFor(9_400)
      assert.deepEqual(await coming(page), [2, 2])
      await page.clock.runFor(100)
      await page.getByText('Orca is not answering').waitFor()
      assert.equal(await page.locator('.coming').count(), 0)
    }))

  test('a worker that does not say which hosts there are is not waited for for ever, nor is a host that is never read', async () => {
    await on({ old: true, live: false, clock: 'stopped', prefs: { [PREFS]: { last: were('local wsl', 'gone', 'linux-amd', 'away') } } }, async (page) => {
      await page.clock.runFor(400)
      assert.deepEqual([(await order(page)).length, (await coming(page))[0]], [3, 2])
      await page.clock.runFor(10_000)
      assert.deepEqual([(await order(page)).length, await page.locator('.coming').count(), (await saved(page)).last], [3, 0, were('local wsl', 'gone', 'linux-amd', 'away')])
    })
    await on({ scene: 'sparse', live: false, clock: 'stopped' }, async (page) => {
      await page.clock.runFor(400)
      assert.deepEqual([await page.locator('.host .coming').count(), await page.locator('[data-id="new"] .coming').count()], [1, 1])
      await page.clock.runFor(10_000)
      assert.equal(await page.locator('.coming').count(), 0)
      await page.locator('[data-id="new"]').getByText('Its first reading is on its way.').waitFor()
    })
    await on({ ...at('new'), scene: 'ssh', clock: 'stopped' }, async (page) => {
      const shown = async (): Promise<number[]> => [await page.locator('[data-layer="page"] .coming').count(), await page.locator('[data-layer="page"] .periods').count(), await page.getByRole('button', { name: 'Try again now' }).count()]
      assert.deepEqual(await shown(), [2, 1, 0], 'it is being reached')
      await page.clock.runFor(10_000)
      assert.deepEqual(await shown(), [0, 0, 1])
    })
  })

  test('of the hosts there is kept only which they are and how each one is on the overview, for the next time', () =>
    on({ live: false }, async (page) => {
      assert.deepEqual([await saved(page), await page.evaluate(() => Object.keys(localStorage))], [{ ...DEFAULTS, last: were('local wsl', 'linux-amd') }, [PREFS]])
      await page.evaluate(() => window.fake.change((machines) => machines.slice(0, 2)))
      assert.deepEqual((await saved(page)).last, were('local wsl'))
      await page.locator('[data-id="wsl"] .fold').click()
      assert.deepEqual((await saved(page)).last, [[{ id: 'local' }, { id: 'wsl' }]])
    }))

  test('a list of processes has its room before it comes, and says that it is on its way when it takes too long', async () => {
    /** Where the words in place of the list are, in its card. */
    const box = (page: Page): Promise<string> => card(page, 'processes').locator('.zone p').evaluate((node) => `${getComputedStyle(node).padding}, lines of ${getComputedStyle(node).lineHeight}`)
    let words = ''
    for (const late of [false, true]) {
      await on({ live: false, clock: 'stopped' }, async (page) => {
        await answers(page, 'fleet.processes', 'late')
        await page.locator('[data-id="linux-amd"] .who').click()
        await page.clock.runFor(400)
        assert.equal((await coming(page))[0], 1)
        const said = card(page, 'processes').getByText('Reading the processes…')
        const room = (): Promise<number> => card(page, 'processes').evaluate((node) => node.getBoundingClientRect().height)
        const before = await room()
        if (late) {
          await page.clock.runFor(10_000)
          assert.deepEqual([await card(page, 'processes').locator('.coming').count(), await said.count()], [0, 1])
          words = await box(page)
        } else {
          await page.evaluate(() => window.answer())
          await card(page, 'processes').locator('li').nth(4).waitFor()
          assert.deepEqual([await room(), await card(page, 'processes').locator('.coming').count(), await said.count()], [before, 0, 0])
        }
      })
    }
    await on({ live: false }, async (page) => {
      await answers(page, 'fleet.processes', 'never')
      await page.locator('[data-id="linux-amd"] .who').click()
      await card(page, 'processes').getByText('Not read now').waitFor()
      assert.equal(words, await box(page), 'as why it cannot be had')
    })
  })

  /** Closes what covers something, which has not been touched since `count`. What is there after this is
   *  there at once: the page's clock is stopped. */
  const uncover = async (page: Page): Promise<void> => {
    const [covering] = await layers(page)
    assert.equal(await changes(page), 0)
    await page.keyboard.press('Escape')
    assert.ok((await layers(page))[0] !== covering, 'it is closing')
  }
  test('a panel over a page, open since the last time, leaves what is on its way there as it was, and closes on what has come', () =>
    on({ ...starting(1, { page: 'linux-amd', panel: { host: 'linux-amd', part: 'cpu' } }), calm: false }, async (page) => {
      const under = page.locator('[data-layer="page"] main')
      await page.clock.runFor(2_600)
      assert.deepEqual([await layers(page), await under.locator('.coming').count(), await sheet(page).locator('.coming').count()], [['part'], 2, 1])
      await count(page, '[data-layer="page"] main')
      await page.clock.runFor(14_000)
      assert.deepEqual([await sheet(page).locator('.plot').count() > 0, await sheet(page).locator('.coming').count()], [true, 0], 'all has come')
      await uncover(page)
      assert.deepEqual([await under.locator('.coming').count(), await under.locator('.plot').count() > 2], [0, true])
    }))

  test('and so do a panel and a page over the overview, opened while other hosts are on their way', async () => {
    // Before Orca says that it has them, and before they are read.
    for (const [ms, hosts] of [[1_900, 1], [2_600, 3]] as const) {
      for (const what of ['.tap[data-part="cpu"]', '.who']) {
        await on({ ...starting(1), calm: false }, async (page) => {
          const under = page.locator('[data-layer="overview"] main')
          await page.clock.runFor(ms)
          assert.deepEqual([(await order(page)).length, await coming(page)], [hosts, [2, 2]])
          await page.locator('[data-id="local"]').locator(what).click()
          // The cards leave what was pointed at.
          await page.mouse.move(0, 0)
          await count(page, '[data-layer="overview"] main')
          await page.clock.runFor(14_000)
          await uncover(page)
          assert.deepEqual([await under.locator('.coming').count(), (await order(page)).length, await under.locator('.plot').count()], [0, 3, 8])
        })
      }
    }
  })

  test('nor is what takes too long given up under a panel, but as soon as it closes', () =>
    on({ ...at('new', 'cpu'), scene: 'ssh', clock: 'stopped', calm: false }, async (page) => {
      const under = page.locator('[data-layer="page"] main')
      await page.clock.runFor(400)
      await count(page, '[data-layer="page"] main')
      await page.clock.runFor(12_000)
      await uncover(page)
      assert.deepEqual([await under.locator('.coming').count(), await under.getByRole('button', { name: 'Try again now' }).count()], [0, 1])
    }))

  for (const [part, asks] of [['cpu', true], ['disk', false]] as const) {
    test(`the list of processes of a page is left on its way under the panel of the ${part}, which ${asks ? 'asks' : 'does not ask'} for it too`, () =>
      on({ live: false, clock: 'stopped', calm: false }, async (page) => {
        const list = card(page, 'processes')
        const shown = async (): Promise<number[]> => [await list.locator('.coming').count(), await list.locator('li').count()]
        await answers(page, 'fleet.processes', 'late')
        await page.locator('[data-id="linux-amd"] .who').click()
        await page.clock.runFor(2_000)
        await card(page, part).click()
        await page.clock.runFor(1_000)
        assert.deepEqual(await shown(), [1, 0])
        await count(page, '[data-layer="page"] main')
        await page.clock.runFor(12_000)
        if (asks) await page.evaluate(() => window.answer())
        await page.clock.runFor(1_000)
        await uncover(page)
        if (!asks) {
          assert.deepEqual([await shown(), await coming(page)], [[1, 0], [0, 0]], 'it is asked for again, and may come at once')
          await page.clock.runFor(300)
          assert.deepEqual(await coming(page), [1, 1])
          await page.evaluate(() => window.answer())
          await list.locator('li').first().waitFor()
        }
        assert.deepEqual(await shown(), [0, 5])
      }))
  }

  test('the processes of a page are not those of long ago when it is back, but those of a moment ago stay until there are others', () =>
    on({ live: false, clock: 'stopped' }, async (page) => {
      const list = card(page, 'processes')
      const row = page.locator('[data-id="linux-amd"] .who')
      /** How many programs it names, whether its shape is seen, and whether it says anything else. */
      const shown = async (): Promise<number[]> => [await list.locator('li').count(), (await coming(page))[0], await list.locator('.none').count()]
      const covers: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
        ['a panel', () => card(page, 'disk').click(), () => page.keyboard.press('Escape')],
        ['the overview', () => page.keyboard.press('Escape'), () => row.click()]
      ]
      await row.click()
      for (const [what, leave, back] of covers) {
        for (const [ms, there] of [[4_000, 5], [600_000, 0]] as const) {
          await list.locator('li').nth(4).waitFor()
          await answers(page, 'fleet.processes', 'late')
          await leave()
          await page.clock.runFor(ms)
          await readAt(page, 10)
          await back()
          assert.deepEqual(await shown(), [there, 0, 0], `${what}, for ${ms} ms`)
          await later(page)
          assert.deepEqual(await shown(), [there, there ? 0 : 1, 0], `${what}, for ${ms} ms, and what comes is late`)
          await page.evaluate(() => window.answer())
        }
      }
      // With the readings stopped, all that is on screen is of when they were.
      await list.locator('li').nth(4).waitFor()
      await pause(page)
      await card(page, 'disk').click()
      await page.clock.runFor(600_000)
      await page.keyboard.press('Escape')
      await later(page)
      assert.deepEqual(await shown(), [5, 0, 0])
    }))

  test('nor when the readings go on after a pause, or the panel is shown again', () =>
    on({ ...at('linux-amd'), clock: 'stopped' }, async (page) => {
      const list = card(page, 'processes')
      const shown = async (): Promise<number[]> => [await list.locator('li').count(), (await coming(page))[0]]
      const ways: [string, () => Promise<void>, () => Promise<void>][] = [
        ['paused', () => pause(page), () => pause(page)],
        ['hidden', () => become(page, 'hidden'), () => become(page, 'visible')]
      ]
      for (const [what, stops, goesOn] of ways) {
        for (const [ms, there] of [[3_000, 5], [600_000, 0]] as const) {
          await list.locator('li').nth(4).waitFor()
          await answers(page, 'fleet.processes', 'late')
          await stops()
          await page.clock.runFor(ms)
          assert.deepEqual(await shown(), [5, 0], `${what}, all is as it was`)
          await goesOn()
          assert.deepEqual(await shown(), [there, 0], `${what} for ${ms} ms`)
          await later(page)
          assert.deepEqual(await shown(), [there, there ? 0 : 1], `${what} for ${ms} ms, and what comes is late`)
          await page.evaluate(() => window.answer())
        }
      }
    }))

  /** Runs `check` at each width a sidebar may have. The panel starts again at each, in the same page:
   *  opening another one takes three times as long. */
  const atEachWidth = (shown: Shown, check: (page: Page, width: number) => Promise<void>): Promise<void> =>
    on({ ...shown, width: 406, height: 900 }, async (page) => {
      for (const width of [406, 300, 264, 240]) {
        if (width < 406) {
          await page.setViewportSize({ width, height: 900 })
          await page.reload()
          await opened(page, shown)
        }
        await drawn(page)
        await check(page, width)
      }
    })

  for (const scene of Object.keys(SCENES) as Scene[]) {
    test(`nothing sticks out of any card of ${scene}, even in a narrow sidebar`, () =>
      atEachWidth({ scene, live: false }, async (page, width) => {
        const out = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>('.host, .head')].flatMap((box) => {
            const { left, right } = box.getBoundingClientRect()
            return [...box.querySelectorAll<HTMLElement>('b, span, p, button, .plot')].filter((el) => el.clientWidth && (el.getBoundingClientRect().right > right + 1 || el.getBoundingClientRect().left < left - 1)).map((el) => `${box.dataset.id}: ${el.textContent}`)
          })
        )
        assert.deepEqual(out, [], `at ${width}`)
        assert.equal(await page.evaluate(() => document.querySelector('.scroll')!.scrollWidth <= document.querySelector('.scroll')!.clientWidth), true, `at ${width}`)
        const tall = await page.locator('.plot').evaluateAll((plots) => plots.map((plot) => plot.clientHeight))
        assert.ok(tall.every((height) => height >= 64 && height <= 120), `at ${width}: ${tall}`)
      }))
  }

  const places: [Scene, string, string[]][] = [
    ['one', 'local', ['cpu', 'memory', 'processes', 'gpu', 'temperature', 'battery', 'system']],
    ['three', 'linux-amd', ['cpu', 'memory', 'processes', 'gpu', 'temperature', 'power', 'network', 'disk', 'system']],
    ['three', 'local', ['cpu', 'memory', 'gpu', 'temperature', 'power', 'network', 'battery']],
    ['three', 'wsl', ['network', 'disk']],
    ['linux', 'local', ['memory', 'power']],
    ['odd', 'local', ['cpu', 'gpu', 'disk', 'memory', 'system']],
    ['odd', 'laptop', ['memory']],
    ['odd', 'blocked', ['memory']],
    ['laptops', 'local', ['power', 'battery']],
    ['laptops', 'dozing', ['power', 'memory', 'temperature']],
    ['sparse', 'basic', ['cpu']],
    ['wsl', 'wsl-alone', ['memory', 'system']],
    ['disks', 'local', ['disk']],
    ['disks', 'linux-amd', ['disk']],
    ['gpus', 'laptop', ['gpu']],
    ['gpus', 'two', ['gpu', 'power']],
    ['gpus', 'four', ['gpu', 'power']],
    ['gpus', 'eight', ['gpu']]
  ]
  for (const [scene, host, part] of places.flatMap(([scene, host, parts]) => [undefined, ...parts].map((part) => [scene, host, part] as const))) {
    test(`nor of ${scene}/${host} ${part ?? 'page'}`, () =>
      atEachWidth({ ...at(host, part), scene }, async (page, width) => assert.deepEqual(await spilt(page, part ? 'part' : 'page'), [], `at ${width}`)))
  }
  for (const [scene, host, part] of [['three', 'local', undefined], ['three', 'local', 'battery'], ['linux', 'local', 'power'], ['three', 'linux-amd', 'disk'], ['macs', 'mac-intel', undefined], ['macs', 'mac-intel', 'cpu']] as const) {
    test(`nor of ${scene}/${host} ${part ?? 'page'} in six hours`, () =>
      atEachWidth({ ...longer(360, host, part), scene }, async (page, width) => assert.deepEqual(await spilt(page, part ? 'part' : 'page'), [], `at ${width}`)))
  }
  for (const [scene, host, part] of [['three', 'linux-amd', undefined], ['linux', 'local', undefined], ['three', 'local', 'cpu'], ['linux', 'local', 'power'], ['three', 'linux-amd', 'network'], ['macs', 'mac-intel', undefined]] as const) {
    test(`nor of ${scene}/${host} ${part ?? 'page'} with the peaks`, () =>
      atEachWidth(peaked({ ...at(host, part), scene }), async (page, width) => assert.deepEqual([await spilt(page, part ? 'part' : 'page'), await peaksIn(front(page)) > 0], [[], true], `at ${width}`)))
  }
  test('nor of what was moved each day with the longest figures and the longest date', () =>
    on(at('linux-amd', 'network'), async (page) => {
      const today = Math.floor(Date.UTC(2026, 11, 30) / 86_400_000)
      await answers(page, 'fleet.traffic', { traffic: { today: today + 1, since: today - 28, days: Array.from({ length: 30 }, (_, i) => [today - 28 + i, 888.8e9, 888.8e6]).filter((_, i) => i !== 2 && i !== 3) } })
      await sheet(page).getByRole('button', { name: 'Disk' }).click()
      await sheet(page).getByRole('button', { name: 'Network' }).click()
      for (const width of [406, 380, 368, 300, 264, 240]) {
        await resize(page, width)
        await daily(page).getByRole('slider').focus()
        await page.keyboard.press('End')
        await page.keyboard.press('ArrowLeft')
        await daily(page).getByText('Wed, Dec 30').waitFor()
        await daily(page).getByText('28 of 30 days').waitFor()
        await drawn(page)
        assert.deepEqual(await spilt(page, 'part'), [], `at ${width}`)
        // Nor does what is written of one total touch the next one, or the edge of the card.
        const gaps = await daily(page).locator('dl > div').evaluateAll((all) => all.map((one, i) => {
          const [next, card] = [all[i + 1]?.getBoundingClientRect(), one.closest('.card')!.getBoundingClientRect()]
          const ends = [...one.children].map((line) => {
            const range = document.createRange()
            range.selectNodeContents(line)
            return range.getBoundingClientRect().right
          })
          return (next?.top === one.getBoundingClientRect().top ? next.left : card.right) - Math.max(...ends)
        }))
        assert.ok(gaps.length && gaps.every((gap) => gap >= 4), `at ${width}: ${gaps}`)
      }
    }))
  for (const part of ['network', 'disk', 'power']) {
    test(`the table under the graph of ${part} fits in its card at every width, with the longest figures there can be`, () =>
      on({ ...at('local', part), scene: 'linux' }, async (page) => {
        const table = sheet(page).locator('table').first()
        await table.waitFor()
        /** The widths of the card at which the table takes more than it has, or a name is cut: to nothing, with the longest. */
        const wrong = (longest = false): Promise<number[]> => table.evaluate((table, longest) => {
          const card = table.parentElement!
          const all: number[] = []
          // What it leaves out goes by the width of the card: from that of a panel of 240 px to one of 420.
          for (let width = 226; width <= 400; width += 1) {
            card.style.width = `${width}px`
            const room = card.clientWidth - 2 * parseFloat(getComputedStyle(card).paddingRight)
            const cut = [...table.querySelectorAll<HTMLElement>('tbody th .cut')].some((name) => getComputedStyle(name).position !== 'absolute' && name.offsetWidth < (longest ? 14 : name.scrollWidth))
            if (table.clientWidth > room || cut) all.push(width)
          }
          card.style.width = ''
          return all
        }, longest)
        for (const width of [406, 264, 240]) {
          await resize(page, width)
          assert.deepEqual(await wrong(), [], `at ${width}`)
        }
        await table.evaluate((table, rate) => {
          table.querySelector('thead .total')!.textContent = '5 h 48 min'
          for (const cell of table.querySelectorAll('tbody td')) cell.textContent = `888\u00a0${cell.matches('.total') ? 'GB' : rate}`
        }, part === 'power' ? 'W' : 'MB/s')
        assert.deepEqual(await wrong(true), [], 'with the longest')
      }))
  }
  test('how much memory a Mac without the plugin has is whole beside its pressure in a narrow sidebar', () =>
    on({ ...at('basic-mac', 'memory'), scene: 'macs', width: 264 }, async (page) => {
      const title = sheet(page).locator('.card h2').first()
      const note = title.locator('small').first()
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, memory: machine.memory && { ...machine.memory, total: 512 * 2 ** 30 } }))))
      await title.getByText('512').waitFor()
      // The longest that its figure can be.
      await title.locator('b').evaluate((figure) => (figure.firstChild!.textContent = '100'))
      assert.equal(await note.evaluate((small) => small.scrollWidth - small.clientWidth), 0)
    }))
  test('the list of processes of a Mac leaves room for their names in a narrow sidebar, and for the longest figures', () =>
    on({ ...at('local', 'processes'), scene: 'macs', width: 264 }, async (page) => {
      const table = sheet(page).locator('table')
      const row = table.locator('tr[data-pid]').first()
      await row.waitFor()
      const head = await table.locator('th').first().evaluate((th) => (th as HTMLElement).offsetHeight)
      assert.ok(head < 30, `the heads take ${head} px, and not one line`)
      await row.evaluate((row) => {
        row.querySelector('.name')!.textContent = 'Google Chrome Helper'
        for (const [i, text] of ['6,400%', '1,023\u00a0MB', '1,234'].entries()) row.children[i + 1]!.textContent = text
      })
      const room = await row.locator('.name').evaluate((name) => (name as HTMLElement).offsetWidth)
      assert.ok(room >= 70, `${room} px`)
      assert.deepEqual(await row.locator('td:not(.who)').evaluateAll((all) => all.map((cell) => Math.max(0, cell.scrollWidth - cell.clientWidth))), [0, 0, 0])
    }))
  for (const [how, long] of [['one word', (letters: number) => 'M'.repeat(letters)], ['several', (letters: number) => 'Backup Plus '.repeat(12).slice(0, letters)]] as const) {
    test(`nor of any card with the longest names there can be, in ${how}`, () =>
      on({ ...at('linux-amd'), scene: 'three' }, async (page) => {
        await page.evaluate(([name, volume, gpu]) => {
          const { plugin } = window.fake.orca
          const usual = plugin.request
          // The heaviest programs too.
          plugin.request = async (asked, ...rest) => {
            const answer = await usual(asked, ...rest)
            if (asked === 'fleet.processes') (answer as { columns: { name: string[]; user: string[] } }).columns.name.forEach((_, i, names) => (names[i] = `${i} ${name}`))
            return answer
          }
          window.fake.change((machines) => machines.map((machine) => {
            const { system } = machine
            const disk = system!.disk!
            const volumes = [{ name: volume!, usedBytes: 5e11, totalBytes: 1e12, main: true }, { name: `/${volume!.slice(0, -2)}E`, usedBytes: 9.95e11, totalBytes: 1e12 }]
            return { ...machine, name: name!, host: { ...machine.host, cpuModel: gpu!, about: { system: gpu!, model: gpu!.repeat(2).slice(0, 96), memory: { slots: 2, kinds: [0, 1].map((at) => ({ at: [at], bytes: 2 ** 40, type: 'LPDDR5X', speed: 10_667, top: 12_800, maker: `${volume!.slice(0, 31)}${at}`, part: volume!.slice(0, 32) })) } } }, system: { ...system!, disk: { ...disk, volumes }, gpu: system!.gpu && { ...system!.gpu, name: gpu! }, net: { ...system!.net!, iface: volume! } } }
          }))
        }, [long(128), long(40), long(64)])
        await card(page, 'disk').getByText('5\u00a0GB free').waitFor()
        await card(page, 'processes').locator('.cut', { hasText: long(20) }).first().waitFor()
        /** What sticks out of its card, on its right or on its left. */
        const out = (layer: string): Promise<string[]> => page.locator(`[data-layer="${layer}"] .card`).evaluateAll((cards) => cards.flatMap((card) => {
          const { left, right } = card.getBoundingClientRect()
          return [...card.querySelectorAll('*')].filter((one) => {
            const box = one.getBoundingClientRect()
            return box.width && !one.closest('svg, .hours, .tube, .spoken') && !one.parentElement!.closest('.cut') && (box.right > right + 1 || box.left < left - 1)
          }).map((one) => `${(card as HTMLElement).dataset.part ?? 'card'}: ${one.tagName}.${one.className} ${one.textContent!.slice(0, 20)}`)
        }))
        for (const width of [406, 300, 264, 240]) {
          await resize(page, width)
          assert.deepEqual([await out('page'), await spilt(page, 'page')], [[], []], `at ${width}`)
        }
        for (const part of ['disk', 'cpu', 'memory', 'network', 'processes']) {
          await card(page, part).locator('h2 button').first().click()
          await sheet(page).locator(`main.tone-${part}`).waitFor()
          for (const width of [406, 300, 264, 240]) {
            await resize(page, width)
            assert.deepEqual([await out('part'), await spilt(page, 'part')], [[], []], `${part} at ${width}`)
          }
          await page.keyboard.press('Escape')
          await sheet(page).waitFor({ state: 'detached' })
        }
        await page.keyboard.press('Escape')
        await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
        // And with only what Orca tells of it: its card has a line for that, and what that opens has its name.
        await page.evaluate(() => window.fake.change((all) => all.map((one) => (one.id === 'linux-amd' ? { ...one, tier: 'basic', basicSince: 0, processes: { state: 'unavailable', reason: 'basic', takenAt: null } } : one))))
        for (const layer of ['overview', 'add']) {
          if (layer === 'add') await seeMore(page, more(page, 'linux-amd'))
          for (const width of [406, 300, 264, 240]) {
            await resize(page, width)
            assert.deepEqual([await out(layer), await spilt(page, layer)], [[], []], `${layer} at ${width}`)
          }
        }
      }))
  }

  for (const ssh of ['same', 'key-unknown', 'key-changed'] as const) {
    test(`nor of connecting to a host, when it is ${ssh}, or of the settings`, () =>
      on({ ...at('linux-amd'), scene: 'three', ssh, refuses: true, opens: 'nowhere', aliases: ['render', 'a-name-that-is-much-longer-than-any-panel-has-room-for-in-one-line.example.com'] }, async (page) => {
        await connect(page)
        await fits(page, 'setup')
        await tryName(page)
        await setup(page).getByRole('status').getByRole('heading').waitFor()
        await fits(page, 'setup')
        await pressSetup(page, 'Change how it connects')
        await showTab(page, 'New host')
        for (const text of ['ssh -J bastion server', 'CORP\\a-long-user@a-name-that-is-much-longer-than-any-panel-has-room-for-in-one-line.example.com:99999']) {
          await paste(fieldOf(page, 'Address'), text)
          await fieldOf(page, 'Key file').fill('%$!#;&{}[]"<>|')
          await fieldOf(page, 'Address').focus()
          await fits(page, 'setup')
        }
        await paste(fieldOf(page, 'Address'), `ssh -p 2222 -i "C:\\Users\\${'a long folder '.repeat(6)}key" deploy@a-name-that-is-much-longer-than-any-panel-has-room-for-in-one-line.example.com`)
        await pressSetup(page, 'Test the connection')
        await setup(page).getByRole('status').getByRole('heading').waitFor()
        await fits(page, 'setup')
        await page.keyboard.press('Escape')
        await pressSettings(page)
        const settings = page.locator('[data-layer="settings"]')
        await settings.getByRole('button', { name: 'Fahrenheit' }).click()
        await settings.getByText('Orca did not save it').waitFor()
        await settings.getByRole('button', { name: 'Report a problem' }).click()
        await settings.getByText('Orca could not open it').waitFor()
        await fits(page, 'settings')
      }))
  }

  for (const ssh of TRIES) {
    test(`nor of what comes of a test that is ${ssh}, with all of it open`, () =>
      on({ ...at('linux-amd'), scene: 'three', ssh }, async (page) => {
        await connect(page)
        await tryName(page)
        await setup(page).getByRole('status').getByRole('heading').waitFor()
        const more = setup(page).getByRole('button', { name: 'More', exact: true })
        if (await more.count()) await more.click()
        await fits(page, 'setup')
      }))
  }

  test('it works in a frame with no storage, as Orca\'s in a browser', async () => {
    const context = await browser.newContext()
    await serve(context, { live: false })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.setContent(`<iframe sandbox="allow-scripts" src="${ORIGIN}/" style="width:406px;height:900px"></iframe>`)
    const frame = page.frameLocator('iframe')
    await frame.locator('.host').first().waitFor()
    await frame.locator('[data-id="wsl"] .how').click()
    await frame.locator('[data-layer="page"] h1', { hasText: 'desk-wsl' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  })
})

describe('a stretch of a graph', { concurrency: AT_ONCE }, () => {
  /** The graphs of a panel with hours, or days, each by what it is of. */
  const timed = (page: Page): Locator => sheet(page).locator('[data-graph]:not(:has([data-graph]))')
  const graphOf = (page: Page, id: string): Locator => sheet(page).locator(`[data-graph="${id}"]`)
  /** Drags over a graph, from one part of its width to another, and leaves the pointer there. */
  async function drag(page: Page, where: Locator, from: number, to: number, { drops = true, steps = 6 } = {}): Promise<void> {
    const plot = where.locator('.plot')
    await plot.scrollIntoViewIfNeeded()
    const { x, y, width, height } = (await plot.boundingBox())!
    await page.mouse.move(x + width * from, y + height / 3)
    await page.mouse.down()
    await page.mouse.move(x + width * to, y + height / 2, { steps })
    if (drops) await page.mouse.up()
  }
  /** Presses a point of a graph, by its part of the width. */
  async function pressAt(page: Page, where: Locator, at: number): Promise<void> {
    const { x, y, width } = (await where.locator('.plot').boundingBox())!
    await page.mouse.click(x + width * at, y + 20)
  }
  const pill = (where: Locator): Locator => where.locator('.pill')
  const cross = (where: Locator): Locator => pill(where).getByRole('button', { name: 'Show all of it' })
  /** What is in sight of its heading: the figure whose room it keeps is not. */
  const headingOf = async (where: Locator): Promise<string> =>
    plain(await where.locator('h2').evaluate((node) => {
      const [walk, texts] = [document.createTreeWalker(node, NodeFilter.SHOW_TEXT), [] as string[]]
      while (walk.nextNode()) if (walk.currentNode.parentElement!.checkVisibility({ visibilityProperty: true }) && !walk.currentNode.parentElement!.closest('.spoken')) texts.push(walk.currentNode.textContent!)
      return texts.join(' ').replace(/\s+/g, ' ').trim()
    }))
  /** What there is in sight of all that a graph says, but its scale. */
  const saidBy = async (where: Locator): Promise<string> => (await headingOf(where)) + (await where.locator('dl:not([aria-hidden]), table').evaluateAll((all) => all.map((one) => ` | ${(one as HTMLElement).innerText.replace(/\s+/g, ' ')}`).join('')))
  /** How many bars, from the left, there are before what is chosen and how many in it, by where it is not dimmed. */
  const barsOf = (where: Locator): Promise<[before: number, chosen: number]> =>
    where.locator('.plot').evaluate((plot) => {
      const drawing = plot.querySelector<HTMLElement>('.layers')!
      const [from, to] = ['--from', '--to'].map((name) => parseFloat(drawing.style.getPropertyValue(name)))
      const wide = plot.clientWidth / Number(plot.getAttribute('aria-valuemax'))
      return [Math.round(from! / wide), Math.round((to! - from!) / wide)]
    })
  const HOURS = /^\d\d:\d\d(:\d\d)?-\d\d:\d\d(:\d\d)?$/
  const hoursOf = (where: Locator): Promise<string> => pill(where).locator('b').innerText()
  /** Every graph with hours that a panel has, and some of what each says of a stretch. */
  const GRAPHS: [scene: Scene, host: string, part: string, graphs: [id: string, says: RegExp][]][] = [
    ['three', 'linux-amd', 'cpu', [['tot', /Highest, .* Lowest, .* Average/]]],
    ['sparse', 'basic', 'cpu', [['tot', /Highest, .* Lowest, .* Average/]]],
    ['three', 'linux-amd', 'memory', [['mem', /Highest, .* Lowest, .* Average .* Change [+−][\d.]+ GB/]]],
    ['macs', 'mac-intel', 'memory', [['mem', /Change/], ['pressure', /Change ([+−]\d+|0)%/]]],
    ['three', 'linux-amd', 'gpu', [['gpu', /Average/], ['vram', /Change/]]],
    ['gpus', 'two', 'gpu', [['gpu', /Average/], ['vram', /Change/], ['gpu-1', /^RTX 3060 .*High \d+% Low \d+% Average \d+%/], ['vram-1', /Change .* High .* Low .* Average/]]],
    ['three', 'linux-amd', 'temperature', [['cput', /Highest, .* °C .* Average/], ['gput', /Highest, .* °C .* Average/]]],
    ['linux', 'local', 'power', [['power', /Low Average High \d+ min .* Total/]]],
    ['three', 'local', 'power', [['cpuw', /Highest, .* Average .* In \d+ min [\d.]+ Wh/]]],
    ['batteries', 'roaming', 'battery', [['bat', /Highest, .* Used \d+%/], ['flow', /Went out [\d.]+ Wh/]]],
    ['three', 'linux-amd', 'network', [['network', /Received .* [KMG]B ↑ Sent .* [KMG]B$/], ['days', /^By day \w{3} \d+-\w{3} \d+ \d+ days \| \d+ days /]]],
    ['three', 'linux-amd', 'disk', [['disk', /Read .* [KMG]B W Written .* [KMG]B$/]]]
  ]

  for (const [scene, host, part, graphs] of GRAPHS) {
    test(`of every graph with hours in the panel of ${scene}/${host} ${part} is told in the place of all of it, with no more in the card nor taller, and back again`, () =>
      on({ ...at(host, part), scene, clock: 'stopped' }, async (page) => {
        await timed(page).first().waitFor()
        await later(page)
        assert.deepEqual(await timed(page).locator('.plot').evaluateAll((all) => all.map((plot) => plot.closest<HTMLElement>('[data-graph]')!.dataset.graph)), graphs.map(([id]) => id), 'and there is no other')
        const card = (one: Locator): Promise<number[]> => one.evaluate((one) => [one.getBoundingClientRect().height, one.querySelector('h2')!.getBoundingClientRect().height, one.closest('main')!.scrollHeight, one.closest('main')!.querySelectorAll('.card').length])
        /** The heading of each of the others, what is under it and what is heard of it. Those of the days are apart. */
        const others = (id: string): Promise<string[][]> => Promise.all(graphs.filter(([other]) => other !== id).map(async ([other]) => {
          const [one, heading] = [graphOf(page, other), await headingOf(graphOf(page, other))]
          return [other, heading, (await saidBy(one)).slice(heading.length), await said(one.locator('.plot'))]
        }))
        for (const [id, says] of graphs) {
          const one = graphOf(page, id)
          await page.mouse.move(2, 2)
          const [before, shape, heard, rest] = [await saidBy(one), await card(one), await said(one.locator('.plot')), await others(id)]
          await drag(page, one, 0.32, 0.62)
          const chosen = await saidBy(one)
          assert.match(chosen, says)
          assert.notEqual(chosen, before)
          assert.deepEqual(await card(one), shape, id)
          if (id !== 'days') assert.match(await hoursOf(one), HOURS)
          assert.equal(await sheet(page).locator('.pill').count(), 1, 'its hours are told once')
          // The others with hours have the same ones, and go on saying over them what there is now.
          for (const [i, [other, heading, under, hears]] of (await others(id)).entries()) {
            const isApart = other === 'days' || id === 'days'
            const [, was, had, heardOf] = rest[i]!
            assert.deepEqual([heading, under === had, hears === heardOf, await graphOf(page, other!).locator('.chosen').count()], [was, isApart, isApart, isApart ? 0 : 1], `${other}, with ${id}`)
            if (!isApart) assert.ok(hears!.startsWith(`${await hoursOf(one)}, `), hears)
          }
          // Who does not see it hears the same, once it is over it no more.
          await page.mouse.move(2, 2)
          assert.ok((await said(one.locator('.plot'))).startsWith(`${await hoursOf(one)}, `), await said(one.locator('.plot')))
          await cross(one).click()
          await page.mouse.move(2, 2)
          assert.deepEqual([await saidBy(one), await said(one.locator('.plot')), await card(one), await others(id)], [before, heard, shape, rest])
        }
      }))
  }

  for (const [scene, host, part, id, never] of [['three', 'linux-amd', 'cpu', 'tot'], ['gpus', 'four', 'gpu', 'gpu'], ['sparse', 'local', 'network', 'network'], ['linux', 'local', 'temperature', 'cput'], ['linux', 'local', 'temperature', 'gput', 'cput']] as const) {
    test(`what the peaks are stays under the same graph with another period, a stretch or a new reading: ${scene}/${host} ${part}${never ? `, with no ${never}` : ''}`, () =>
      on(having({ ...at(host, part), scene, clock: 'stopped' }, { peaks: true }), async (page) => {
        await graphOf(page, id).locator('path.peak').first().waitFor({ state: 'attached' })
        if (never) await neverRead(page, never)
        const check = async (when: string, how = ''): Promise<void> => assert.deepEqual(await highestAt(sheet(page)), [id + how], when)
        await check('at first')
        const seenIn = async (time: string): Promise<void> => {
          await check(time)
          await drag(page, graphOf(page, id), 0.32, 0.62)
          await check(`${time}, with a stretch`)
          await cross(graphOf(page, id)).click()
          await check(`${time}, with all of it again`)
          // What was never read would be there with the next reading.
          if (!never) await read(page, 3)
          await check(`${time}, with new readings`)
        }
        for (const time of ['5 min', '15 min', '30 min']) {
          await cover(page, time)
          await later(page)
          await seenIn(time)
        }
        await answers(page, 'fleet.minutes', 'late')
        await cover(page, '6 hours')
        await later(page)
        await check('6 hours, on their way', ', awaited')
        // The minutes before have what this one never had in the half hour.
        if (never) return
        await page.evaluate(() => window.answer())
        await graphOf(page, id).locator('path.peak').first().waitFor({ state: 'attached' })
        await seenIn('6 hours')
      }))
  }

  test('is not chosen in the overview nor on the page of a host, where pressing opens something, nor in the graph of a core', async () => {
    await on({ live: false }, async (page) => {
      const usage = graph(page, 'linux-amd', 'cpu')
      // That takes the card to another place, as from anywhere in it.
      await drag(page, usage, 0.3, 0.6)
      await page.locator('.lifted, .settling').waitFor({ state: 'detached' })
      assert.deepEqual([await page.locator('.pill, .chosen, .chooses').count(), await layers(page)], [0, ['overview']])
      await pressAt(page, usage, 0.4)
      await sheet(page).waitFor()
    })
    await on(at('linux-amd'), async (page) => {
      await drag(page, card(page, 'cpu'), 0.3, 0.6)
      assert.equal(await page.locator('[data-layer="page"]').locator('.pill, .chosen, .chooses').count(), 0)
    })
    await on(at('linux-amd', 'cpu'), async (page) => {
      const core = sheet(page).locator('.cell, li').filter({ has: page.locator('.plot') }).first()
      await drag(page, core, 0.2, 0.8)
      assert.equal(await sheet(page).locator('.pill, .chosen').count(), 0)
      assert.equal(await sheet(page).locator('.chooses').count(), 1, 'only the first graph has any to choose')
    })
  })

  test('goes with a press out of it, with its cross or with Escape, which then closes the panel; and not with a press in it', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const [usage, vram] = [graphOf(page, 'gpu'), graphOf(page, 'vram')]
      const isChosen = async (): Promise<boolean> => (await pill(usage).count()) === 1
      await usage.locator('.plot').waitFor()
      await drag(page, usage, 0.3, 0.6)
      await pressAt(page, usage, 0.45)
      assert.equal(await isChosen(), true)
      await pressAt(page, usage, 0.8)
      assert.equal(await isChosen(), false)
      await drag(page, usage, 0.6, 0.3)
      assert.equal(await isChosen(), true, 'from the end to the beginning too')
      await page.keyboard.press('Escape')
      assert.deepEqual([await isChosen(), await layers(page)], [false, ['part']])
      // Wherever the focus is.
      await drag(page, usage, 0.3, 0.6)
      await sheet(page).getByRole('button', { name: 'Close' }).focus()
      await page.keyboard.press('Escape')
      assert.deepEqual([await isChosen(), await layers(page)], [false, ['part']])
      await page.keyboard.press('Escape')
      assert.deepEqual(await layers(page), ['page'])
      // From any other graph, which has it too.
      await card(page, 'gpu').locator('h2 button').first().click()
      await drag(page, usage, 0.3, 0.6)
      await pressAt(page, vram, 0.45)
      assert.equal(await isChosen(), true)
      await pressAt(page, vram, 0.8)
      assert.deepEqual([await isChosen(), await sheet(page).locator('.chosen').count()], [false, 0])
      // One that is chosen there takes its place, and another component has none of it.
      await drag(page, usage, 0.3, 0.6)
      await drag(page, vram, 0.4, 0.7)
      assert.deepEqual([await isChosen(), await pill(vram).count(), await barsOf(usage)], [false, 1, await barsOf(vram)])
      for (const [name, id] of [['Memory', 'mem'], ['GPU', 'vram']] as const) {
        await sheet(page).locator('nav').getByRole('button', { name }).click()
        await graphOf(page, id).locator('.plot').waitFor()
      }
      await vram.locator('.plot').waitFor()
      assert.equal(await sheet(page).locator('.pill').count(), 0)
    }))

  test('that is being dragged goes back to what there was with Escape, and a press that hardly moves is no drag', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'gpu')
      await usage.locator('.plot').waitFor()
      await drag(page, usage, 0.5, 0.51, { steps: 2 })
      assert.equal(await pill(usage).count(), 0)
      await drag(page, usage, 0.3, 0.6)
      const first = await hoursOf(usage)
      await drag(page, usage, 0.7, 0.9, { drops: false })
      assert.notEqual(await hoursOf(usage), first)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      assert.deepEqual([await hoursOf(usage), await layers(page)], [first, ['part']])
      // Out of the graph it goes on, up to its ends.
      const { x, y, width } = (await usage.locator('.plot').boundingBox())!
      await page.mouse.move(x + width / 2, y + 20)
      await page.mouse.down()
      await page.mouse.move(x + width + 200, y - 80, { steps: 4 })
      await page.mouse.up()
      assert.deepEqual(await barsOf(usage), [15, 15])
    }))

  test('with one of another graph chosen, Escape while dragging leaves that one as it was, with the end that moves', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const [usage, vram] = [graphOf(page, 'gpu'), graphOf(page, 'vram')]
      await usage.locator('.plot').waitFor()
      await drag(page, usage, 9.5 / 30, 14.5 / 30)
      const first = await hoursOf(usage)
      await drag(page, vram, 0.7, 0.9, { drops: false })
      assert.deepEqual([await pill(usage).count(), await pill(vram).count(), await barsOf(usage)], [0, 1, await barsOf(vram)])
      await page.keyboard.press('Escape')
      await page.mouse.up()
      assert.deepEqual([await pill(vram).count(), await hoursOf(usage), await barsOf(vram), await layers(page)], [0, first, [9, 6], ['part']])
      // Dragged back from its end, and left: the end that moved before is still the one that does.
      await drag(page, usage, 25.5 / 30, 20.5 / 30, { drops: false })
      await page.keyboard.press('Escape')
      await page.mouse.up()
      assert.deepEqual([await hoursOf(usage), await barsOf(usage)], [first, [9, 6]])
      await usage.locator('.plot').press('Shift+ArrowRight')
      assert.deepEqual(await barsOf(usage), [9, 7])
    }))

  test('is over when nobody says that the button was let go, as with a menu of the system in between', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'gpu')
      const plot = usage.locator('.plot')
      await plot.waitFor()
      const { x, y, width } = (await plot.boundingBox())!
      /** The pointer goes over it with no button pressed. */
      const goOver = (at: number): Promise<void> => plot.evaluate((plot, clientX) => void plot.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, pointerType: 'mouse', buttons: 0, clientX, clientY: plot.getBoundingClientRect().top + 20, bubbles: true })), x + width * at)
      await page.mouse.move(x + width * 0.3, y + 20)
      await page.mouse.down()
      await goOver(0.6)
      assert.equal(await pill(usage).count(), 0, 'a press that nobody ended is no drag')
      await page.mouse.up()
      await drag(page, usage, 0.3, 0.5, { drops: false })
      const hours = await hoursOf(usage)
      for (const at of [0.6, 0.8]) await goOver(at)
      assert.deepEqual([await hoursOf(usage), await usage.locator('.reading').count()], [hours, 1])
      await page.mouse.up()
      assert.equal(await hoursOf(usage), hours)
    }))

  test('goes on in another graph when its own goes, as with a chip that does not say its watts any more, and with the only one it goes', () =>
    on({ ...at('local', 'power'), scene: 'linux', clock: 'stopped' }, async (page) => {
      /** Without these readings, now nor before. */
      const without = async (...columns: string[]): Promise<void> => {
        await page.evaluate((columns) => window.fake.change((machines) => machines.map((machine) => {
          const { system } = machine
          return {
            ...machine,
            history: Object.fromEntries(Object.entries(machine.history).filter(([name]) => !columns.includes(name))) as typeof machine.history,
            system: system && { ...system, power: system.power && { ...system.power, gpuW: null, ...(columns.includes('cw') && { cpuW: null }) } }
          }
        })), columns)
        await later(page)
      }
      const [both, alone] = [graphOf(page, 'power'), graphOf(page, 'cpuw')]
      await both.locator('.plot').waitFor()
      await drag(page, both, 0.3, 0.6)
      const hours = await hoursOf(both)
      await without('gw')
      await alone.locator('.plot').waitFor()
      assert.equal(await hoursOf(alone), hours)
      await page.keyboard.press('Escape')
      assert.deepEqual([await sheet(page).locator('.pill, .chosen').count(), await layers(page)], [0, ['part']])
      await drag(page, alone, 0.3, 0.6)
      assert.equal(await pill(alone).count(), 1)
      await without('cw')
      await alone.waitFor({ state: 'detached' })
      assert.deepEqual(await layers(page), ['part'])
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
    }))

  test('is of the same hours in every graph, whatever its bars, and stays where one of them does not draw any of it', () =>
    on({ ...at('roaming', 'battery'), scene: 'batteries', clock: 'stopped' }, async (page) => {
      // What it will hold takes a part of the graph, and there a bar is of two minutes.
      const [level, watts] = [graphOf(page, 'bat'), graphOf(page, 'flow')]
      await watts.locator('.plot').waitFor()
      const many = async (one: Locator): Promise<number> => Number(await one.locator('.plot').getAttribute('aria-valuemax'))
      assert.deepEqual([await many(level), await many(watts)], [15, 30])
      const hoursIn = async (one: Locator): Promise<string> => (await said(one.locator('.plot'))).split(':').slice(0, 3).join(':')
      await drag(page, watts, 9.5 / 30, 13.5 / 30)
      await page.mouse.move(2, 2)
      assert.match(await hoursIn(level), /^\d\d:\d\d-\d\d:\d\d, 5 min/)
      assert.equal(await hoursIn(level), await hoursIn(watts))
      assert.ok([2, 3].includes((await barsOf(level))[1]))
      // The first of the others may be before all of these, as the clock goes on.
      const drawnIn: number[] = []
      for (let minutes = 0; minutes < 2; minutes += 1) {
        await drag(page, watts, 0.2 / 30, 0.8 / 30)
        await page.mouse.move(2, 2)
        assert.deepEqual([await pill(watts).count(), await level.locator('.chosen').count(), await hoursIn(level)], [1, 1, await hoursIn(watts)])
        drawnIn.push((await barsOf(level))[1])
        // And it can be taken out from there.
        await pressAt(page, level, 0.4)
        assert.equal(await sheet(page).locator('.pill, .chosen').count(), 0)
        await page.clock.runFor(60_000)
        await read(page)
      }
      assert.deepEqual(drawnIn.sort(), [0, 1])
    }))

  test('says where nothing was read of it in one graph, though it was in another, and goes from all of them with either cross', () =>
    on({ ...at('dozing', 'temperature'), scene: 'laptops', clock: 'stopped' }, async (page) => {
      // Nobody asks a GPU for it while it sleeps.
      const [cpu, gpu] = [graphOf(page, 'cput'), graphOf(page, 'gput')]
      await gpu.locator('.plot').waitFor()
      const now = [await headingOf(cpu), await headingOf(gpu)]
      await drag(page, cpu, 0.4, 0.6)
      await page.mouse.move(2, 2)
      assert.match(await saidBy(cpu), /^CPU \d\d:\d\d-\d\d:\d\d \d+ min \| Highest, .* \d+ °C/)
      assert.match(await saidBy(gpu), /^GPU \d\d:\d\d-\d\d:\d\d no reading \| High – Low – Average –$/)
      assert.equal(await hoursOf(gpu), await hoursOf(cpu))
      assert.match(await said(gpu.locator('.plot')), /, no reading: High: –\. Low: –\. Average: –$/)
      await cross(gpu).click()
      await page.mouse.move(2, 2)
      assert.deepEqual([await headingOf(cpu), await headingOf(gpu), await sheet(page).locator('.chosen').count()], [...now, 0])
      // Of a part, as much as there was; and it is chosen where there was least too.
      await drag(page, gpu, 0.05, 0.95)
      await page.mouse.move(2, 2)
      assert.match(await headingOf(gpu), /\d+ of \d+ min$/)
      assert.equal(await headingOf(cpu), now[0])
      await cross(gpu).click()
      assert.equal(await sheet(page).locator('.pill, .chosen').count(), 0)
    }))

  test('is not said to have no reading in a bar that is drawn between two of them, as when they come once a minute', () =>
    on(having({ ...at('two', 'gpu'), scene: 'gpus', every: 60_000, live: false, clock: 'stopped' }, { minutes: 15 }), async (page) => {
      const usage = graphOf(page, 'gpu')
      await usage.locator('.plot').waitFor()
      for (const bar of [14, 15]) {
        await drag(page, usage, (bar + 0.2) / 30, (bar + 0.8) / 30)
        await page.mouse.move(2, 2)
        assert.deepEqual([await barsOf(usage), await sheet(page).locator('.pill').count(), await sheet(page).locator('.chosen').count()], [[bar, 1], 1, 4])
        assert.match(await seen(pill(usage)), /^\d\d:\d\d:\d\d-\d\d:\d\d:\d\d 30 s$/)
      }
    }))

  test('keeps the end that stays at its moment when the other one is moved from a graph with wider bars', () =>
    on({ ...at('roaming', 'battery'), scene: 'batteries', clock: 'stopped' }, async (page) => {
      const [level, watts] = [graphOf(page, 'bat'), graphOf(page, 'flow')]
      await watts.locator('.plot').waitFor()
      // One of each two begins inside a bar of the level.
      for (const bar of [9, 10]) for (const isBack of [false, true]) {
        const ends = [(bar + 0.5) / 30, (bar + 5.5) / 30] as const
        await drag(page, watts, ends[isBack ? 1 : 0], ends[isBack ? 0 : 1])
        await page.mouse.move(2, 2)
        const stays = isBack ? 1 : 0
        const first = (await hoursOf(watts)).split('-')
        await level.locator('.plot').focus()
        for (const key of isBack ? ['ArrowLeft', 'ArrowLeft', 'ArrowRight'] : ['ArrowRight', 'ArrowRight', 'ArrowLeft']) {
          await page.keyboard.press(`Shift+${key}`)
          const hours = (await hoursOf(level)).split('-')
          assert.equal(hours[stays], first[stays], `${first} to ${hours}`)
          assert.notEqual(hours[1 - stays], first[1 - stays])
        }
        await page.keyboard.press('Escape')
      }
    }))

  test('is moved in every graph from the one with the focus, and only that one is heard', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const [usage, vram] = [graphOf(page, 'gpu'), graphOf(page, 'vram')]
      await usage.locator('.plot').waitFor()
      await drag(page, usage, 9.5 / 30, 14.5 / 30)
      await page.mouse.move(2, 2)
      await vram.locator('.plot').focus()
      assert.match(await said(vram.locator('.plot')), /^\d\d:\d\d-\d\d:\d\d, 6 min: .*Change: /)
      // Whatever speaks by itself, wherever it is, has nothing new to say.
      await page.evaluate(() => {
        window.moves = []
        for (const one of document.querySelectorAll('[role=status], [role=alert], [aria-live]')) new MutationObserver(() => window.moves.push({ what: one.textContent ?? '', how: 'ended' })).observe(one, { subtree: true, childList: true, characterData: true, attributes: true })
      })
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('Shift+ArrowRight')
      assert.deepEqual([await barsOf(usage), await barsOf(vram), await pill(usage).count(), await pill(vram).count()], [[9, 8], [9, 8], 0, 1], 'its hours are told where it was moved')
      assert.deepEqual([await focused(page), await page.evaluate(() => window.moves)], [await vram.locator('.plot').getAttribute('aria-label'), []])
      assert.equal(await sheet(page).locator('.pill, [data-graph] :is([role=status], [role=alert], [aria-live])').count(), 1)
      await page.keyboard.press('Escape')
      assert.deepEqual([await sheet(page).locator('.pill, .chosen').count(), await layers(page)], [0, ['part']])
    }))

  test('has whole bars, from the one pressed to the one it ends on, and says the hours of those', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'gpu')
      const plot = usage.locator('.plot')
      await plot.waitFor()
      await later(page)
      const when = async (at: number): Promise<string> => {
        const { x, y, width } = (await plot.boundingBox())!
        await page.mouse.move(x + width * at, y + 20)
        return usage.locator('h2 small').first().innerText()
      }
      const [first, last] = [await when(9.5 / 30), await when(17.5 / 30)].map((text) => /^(\S+)-(\d\d:\d\d)/.exec(text)!.slice(1)) as [string[], string[]]
      await drag(page, usage, 9.9 / 30, 17.1 / 30)
      assert.deepEqual([await hoursOf(usage), await barsOf(usage)], [`${first[0]}-${last[1]}`, [9, 9]])
      assert.equal(await seen(pill(usage)), `${first[0]}-${last[1]} 9 min`)
      // One alone says as an average what it says when it is pointed at.
      const figure = async (at: number): Promise<string> => (await when(at), seen(usage.locator('h2 > b')))
      const bar = plain(await figure(12.5 / 30)).replace(' ', '')
      await page.keyboard.press('Escape')
      await drag(page, usage, 12.1 / 30, 12.9 / 30)
      assert.deepEqual(await barsOf(usage), [12, 1])
      assert.match(await saidBy(usage), new RegExp(`Average ${bar}$`))
    }))

  test('stays at its hours as readings come and the graph moves on, and is gone once they are all out of it', () =>
    on({ ...at('linux-amd', 'network'), clock: 'stopped' }, async (page) => {
      const traffic = graphOf(page, 'network')
      await traffic.locator('.plot').waitFor()
      await drag(page, traffic, 0.05, 0.25)
      await page.mouse.move(2, 2)
      const [hours, [before, many], figures] = [await hoursOf(traffic), await barsOf(traffic), async () => (await traffic.locator('tbody tr').allInnerTexts()).map((row) => row.split('\t').slice(2).join(' '))]
      const said = await figures()
      assert.ok(before >= 1 && many >= 5, `${before} and ${many}`)
      await page.clock.runFor(60_000)
      await read(page)
      assert.deepEqual([await hoursOf(traffic), await barsOf(traffic), await figures()], [hours, [before - 1, many], said])
      // Going out, it is what is left of it; and then the graph is as with none, with nothing said of that.
      const [start, end] = hours.split('-')
      await page.clock.runFor((before + 2) * 60_000)
      await read(page)
      const [from, to] = (await hoursOf(traffic)).split('-')
      assert.ok(from! > start! && to === end, `${from}-${to} of ${hours}`)
      assert.equal((await barsOf(traffic))[0], 0)
      await page.clock.runFor(many * 60_000)
      await read(page)
      assert.deepEqual([await sheet(page).locator('.pill, .chosen').count(), await layers(page)], [0, ['part']])
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
    }))

  test('of the days stays at its days when it is another day', () =>
    on({ ...at('linux-amd', 'network'), clock: true }, async (page) => {
      const days = graphOf(page, 'days')
      await days.locator('.plot').waitFor()
      await drag(page, days, 10.5 / 30, 14.5 / 30)
      await page.mouse.move(2, 2)
      const nameOf = async (): Promise<string> => plain(await days.locator('dl dt').first().innerText())
      const hours = await hoursOf(days)
      assert.deepEqual([await barsOf(days), await nameOf()], [[10, 5], '5 days'])
      await page.clock.fastForward('24:00:00')
      await page.clock.runFor(11_000)
      await page.waitForFunction(() => parseFloat(document.querySelector<HTMLElement>('[data-graph="days"] .layers')!.style.getPropertyValue('--from')) > 0)
      assert.deepEqual([await hoursOf(days), await barsOf(days), await nameOf()], [hours, [9, 5], '5 days'])
    }))

  test('says how many of its days were counted', () =>
    on(at('local', 'network'), async (page) => {
      const days = graphOf(page, 'days')
      await days.locator('.plot').waitFor()
      await drag(page, days, 0.5 / 30, 13.5 / 30)
      assert.match(await saidBy(days), /^By day \w{3} \d+-\w{3} \d+ 10 of 14 days \| 10 of 14 days /)
    }))

  test('is the same one with another period, style or width, or goes if it is not in the graph any more', () =>
    on({ ...at('linux-amd', 'memory'), clock: 'stopped' }, async (page) => {
      const memory = graphOf(page, 'mem')
      await memory.locator('.plot').waitFor()
      await drag(page, memory, 0.42, 0.68)
      await page.mouse.move(2, 2)
      const hours = await hoursOf(memory)
      const figures = async (): Promise<string> => (await saidBy(memory)).replace(/ Average \d+%/, '')
      const said = await figures()
      const [, chosen] = await barsOf(memory)
      for (const width of [560, 300, 240, 406]) {
        await resize(page, width)
        assert.deepEqual([await hoursOf(memory), await figures()], [hours, said], `at ${width}`)
      }
      await cover(page, '1 hour')
      await later(page)
      assert.equal(await hoursOf(memory), hours)
      assert.ok(Math.abs((await barsOf(memory))[1] - chosen / 2) <= 1)
      await cover(page, '5 min')
      await later(page)
      assert.equal(await sheet(page).locator('.pill').count(), 0)
      await cover(page, '30 min')
      await later(page)
      assert.equal(await sheet(page).locator('.pill').count(), 0, 'and it does not come back')
    }))

  test('leaves the pill in sight until the pointer goes on, and then pointing says what it always does, in it and out of it', () =>
    on({ ...at('linux-amd', 'cpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'tot')
      const plot = usage.locator('.plot')
      await plot.waitFor()
      const { x, y, width } = (await plot.boundingBox())!
      const point = async (at: number): Promise<[string, string, string]> => {
        await page.mouse.move(x + width * at, y + 30)
        return [await headingOf(usage), await said(plot), await seen(usage.locator('.parts'))]
      }
      const always = [await point(0.45), await point(0.85)]
      await drag(page, usage, 0.32, 0.6)
      const [heading, figures] = [await headingOf(usage), await usage.locator('dl').innerText()]
      assert.match(heading, /^Usage \d\d:\d\d-\d\d:\d\d \d+ min$/)
      await page.mouse.move(x + width * 0.6 + 4, y + 30)
      assert.deepEqual([await headingOf(usage), await plot.locator('.reading').count()], [heading, 0])
      assert.deepEqual([await point(0.45), await point(0.85)], always)
      assert.equal(await usage.locator('dl').innerText(), figures, 'what is under it is still of what is chosen')
      // What is read is as light as ever out of what is chosen.
      assert.match(await usage.locator('.layers').evaluate((layers) => getComputedStyle(layers).maskImage), /linear-gradient.*linear-gradient/)
      await page.mouse.move(2, 2)
      assert.equal(await headingOf(usage), heading)
    }))

  test('leaves the heading of what has a total to say that of the moment that is pointed at, and of what has none its pill', () =>
    on({ ...at('local', 'power'), scene: 'linux', clock: 'stopped' }, async (page) => {
      for (const [part, id] of [['Power', 'power'], ['Network', 'network']] as const) {
        await sheet(page).locator('nav').getByRole('button', { name: part }).click()
        const one = graphOf(page, id)
        const plot = one.locator('.plot')
        await plot.waitFor()
        await settled(page)
        const { x, y, width } = (await plot.boundingBox())!
        const point = async (): Promise<string> => (await page.mouse.move(x + width * 0.45, y + 30), headingOf(one))
        const always = await point()
        await drag(page, one, 0.32, 0.6)
        await page.mouse.move(2, 2)
        const chosen = await headingOf(one)
        assert.match(chosen, /\d\d:\d\d-\d\d:\d\d \d+ min$/)
        assert.equal(await point(), id === 'power' ? always : chosen, id)
        await page.mouse.move(2, 2)
        assert.equal(await headingOf(one), chosen)
      }
    }))

  test('with a finger is chosen by holding it, and going over the graph scrolls the panel or reads, as always', () =>
    on({ ...at('linux-amd', 'gpu'), height: 420, clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'gpu')
      await usage.locator('.plot').waitFor()
      const touch = await page.context().newCDPSession(page)
      await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true })
      const { x, y, width, height } = (await usage.locator('.plot').boundingBox())!
      const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', at = 0, down = 0): Promise<unknown> => touch.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + width * at, y: y + height - 10 + down }] })
      const list = sheet(page).locator('main')
      const scrolled = (): Promise<number> => list.evaluate((main) => main.scrollTop)
      /** Up from this part of it, until the panel has stopped, which goes on for a while by itself; and back to its top. */
      const scroll = async (at: number): Promise<void> => {
        await list.evaluate((main) => {
          window.changes = 0
          main.addEventListener('scrollend', () => void (window.changes += 1), { once: true })
        })
        await finger('touchStart', at)
        for (const down of [-10, -30, -50, -70]) await finger('touchMove', at, down)
        await finger('touchEnd')
        await page.waitForFunction(() => window.changes > 0)
        assert.ok((await scrolled()) > 0)
        await list.evaluate((main) => (main.scrollTop = 0))
      }
      await scroll(0.5)
      assert.equal(await pill(usage).count(), 0)
      // Along it, at once.
      await finger('touchStart', 0.3)
      for (const at of [0.35, 0.4, 0.5]) await finger('touchMove', at)
      assert.deepEqual([await usage.locator('.reading').count(), await pill(usage).count()], [1, 0])
      await finger('touchEnd')
      // Holding it, and then anywhere.
      await finger('touchStart', 0.3)
      await page.clock.runFor(200)
      assert.equal(await pill(usage).count(), 0)
      await page.clock.runFor(200)
      assert.deepEqual(await barsOf(usage), [9, 1], 'the one that is under it')
      for (const [at, down] of [[0.35, -20], [0.45, -50], [0.55, -60]] as const) await finger('touchMove', at, down)
      await finger('touchEnd')
      assert.deepEqual([await barsOf(usage), await scrolled()], [[9, 8], 0])
      // A touch out of it, and a scroll that begins there, which leaves it.
      await scroll(0.8)
      assert.equal(await pill(usage).count(), 1)
      await finger('touchStart', 0.8)
      await finger('touchEnd')
      assert.equal(await pill(usage).count(), 0)
    }))

  test('with the keyboard is chosen, changed and taken out, and is heard with its figures', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'gpu')
      const plot = usage.locator('.plot')
      await plot.focus()
      assert.deepEqual([await plot.getAttribute('aria-keyshortcuts'), await page.locator(`#${await plot.getAttribute('aria-describedby')}`).textContent()], ['Shift+ArrowLeft Shift+ArrowRight', 'Shift and an arrow choose a stretch'])
      const heard: string[] = []
      const type = async (...keys: string[]): Promise<[number, number]> => {
        for (const key of keys) {
          await page.keyboard.press(key)
          heard.push(await said(plot))
        }
        return barsOf(usage)
      }
      const left = (count: number): string[] => Array(count).fill('ArrowLeft')
      // From the bar that is read.
      assert.deepEqual(await type(...left(10), 'Shift+ArrowLeft', 'Shift+ArrowLeft'), [17, 3])
      assert.match(heard.at(-1)!, /^\d\d:\d\d-\d\d:\d\d, 3 min: Highest, \d\d:\d\d: \d+%\. Lowest, \d\d:\d\d: \d+%\. Average: \d+%$/)
      assert.equal(new Set(heard).size, heard.length, 'each says something else')
      assert.equal(await plot.getAttribute('aria-valuenow'), '18', 'the end that moves')
      // Back, past where it began, and to the ends.
      assert.deepEqual([await type('Shift+ArrowRight', 'Shift+ArrowRight'), await type('Shift+ArrowRight', 'Shift+ArrowRight'), await type('Shift+End'), await type('Shift+Home')], [[19, 1], [19, 3], [19, 11], [0, 20]])
      // Reading goes on from there, and does not change it.
      await type('ArrowRight', 'ArrowRight')
      assert.match(heard.at(-1)!, /^\d\d:\d\d-\d\d:\d\d: \d+%/)
      assert.deepEqual([await barsOf(usage), await plot.getAttribute('aria-valuenow')], [[0, 20], '3'])
      // The cross is there for the keyboard while something else is said in its place, and leaves the focus in the graph.
      await page.keyboard.press('Shift+Tab')
      assert.equal(await focused(page), 'Show all of it')
      await page.keyboard.press('Enter')
      assert.deepEqual([await pill(usage).count(), await focused(page)], [0, await plot.getAttribute('aria-label')])
      assert.match(await said(plot), /^Now: /)
      await type('Shift+ArrowLeft')
      await page.keyboard.press('Escape')
      assert.deepEqual([await pill(usage).count(), await said(plot), await layers(page)], [0, await said(plot), ['part']])
      // And in the days.
      await press(page, 'Network')
      const days = graphOf(page, 'days')
      await days.locator('.plot').focus()
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('Shift+ArrowLeft')
      assert.match(await said(days.locator('.plot')), /^\w{3} \d+-\w{3} \d+, 3 days: Received [\d.]+ [KMGT]B, Sent [\d.]+ [KMGT]B$/)
    }))

  test('dragging draws nothing again: only what is dimmed changes, and what is said', () =>
    on({ ...at('linux-amd', 'cpu'), clock: 'stopped' }, async (page) => {
      const usage = graphOf(page, 'tot')
      await usage.locator('.plot path').first().waitFor({ state: 'attached' })
      await drag(page, usage, 0.3, 12.5 / 30, { drops: false })
      await page.evaluate(() => {
        window.moves = []
        const layer = document.querySelector('[data-layer="part"]')!
        new MutationObserver((all) => all.forEach(({ type, target, attributeName }) => window.moves.push({ what: `${type} ${attributeName ?? ''} ${target.nodeName.toLowerCase()}${target instanceof SVGElement ? ' drawn' : ''}`, how: 'ended' }))).observe(layer, { subtree: true, childList: true, characterData: true, attributes: true })
      })
      const { x, y, width } = (await usage.locator('.plot').boundingBox())!
      // Inside a bar there is nothing new.
      await page.mouse.move(x + (width * 12.4) / 30, y + 40)
      await page.mouse.move(x + (width * 12.6) / 30, y + 44)
      assert.deepEqual(await page.evaluate(() => window.moves), [])
      await page.mouse.move(x + width * 0.7, y + 40, { steps: 12 })
      const kinds = await page.evaluate(() => [...new Set(window.moves.map(({ what }) => what))].sort())
      assert.ok(kinds.includes('attributes style div') && kinds.includes('characterData  #text'), String(kinds))
      assert.deepEqual(kinds.filter((what) => !/^(characterData  #text|attributes (style|aria-value\w+) div)$/.test(what)), [])
      await page.mouse.up()
    }))

  test('costs nothing while there is none: a graph is drawn, moves on and is read as always', () =>
    on({ ...at('linux-amd', 'gpu'), clock: 'stopped' }, async (page) => {
      const layersIn = graphOf(page, 'gpu').locator('.layers')
      await layersIn.waitFor()
      const style = (): Promise<string[]> => layersIn.evaluate((layers) => [getComputedStyle(layers).maskImage, getComputedStyle(layers).backgroundImage, layers.getAttribute('style') ?? ''])
      assert.deepEqual(await style(), ['none', 'none', ''])
      await drag(page, graphOf(page, 'gpu'), 0.3, 0.6)
      assert.ok((await style()).every((one) => one !== 'none' && one !== ''))
      await page.keyboard.press('Escape')
      assert.deepEqual(await style(), ['none', 'none', ''])
    }))

  test('that was not read all of it says how much was, at any width, and has its pill whole', () =>
    on({ ...at('dozing', 'temperature'), scene: 'laptops', clock: 'stopped', css: FONT }, async (page) => {
      // Nobody asks a GPU for it while it sleeps.
      const heat = graphOf(page, 'gput')
      await heat.locator('.plot').waitFor()
      await page.evaluate(() => document.fonts.load('11px Geist'))
      for (const width of [406, ...WIDTHS]) {
        await resize(page, width)
        await drag(page, heat, 0.02, 0.98)
        await page.mouse.move(2, 2)
        const text = await seen(pill(heat))
        assert.match(text, /^\d\d:\d\d-\d\d:\d\d \d+ of \d+ min$/, `at ${width}`)
        const [, read, all] = /(\d+) of (\d+)/.exec(text)!.map(Number)
        assert.ok(read! < all! - 3, text)
        assert.match(await pill(heat).locator('span').first().getAttribute('title') ?? '', /not read/)
        const [box, card] = await Promise.all([pill(heat), heat].map(async (one) => (await one.boundingBox())!))
        assert.ok(box!.x >= card!.x + 8 && box!.x + box!.width <= card!.x + card!.width - 8, `at ${width}`)
        await page.keyboard.press('Escape')
      }
    }))

  /** Nothing sticks out of its card, and its heading and every card of the panel are as tall as with none chosen. */
  const LONGEST: [scene: Scene, host: string, part: string, id: string, prefs: object][] = [
    ['three', 'linux-amd', 'cpu', 'tot', { minutes: 5 }],
    ['three', 'linux-amd', 'memory', 'mem', { minutes: 30 }],
    ['macs', 'mac-intel', 'memory', 'pressure', { minutes: 360 }],
    ['three', 'local', 'power', 'cpuw', { minutes: 360 }],
    ['restarted', 'local', 'power', 'cpuw', { minutes: 30 }],
    ['linux', 'local', 'power', 'power', { minutes: 5 }],
    ['batteries', 'roaming', 'battery', 'bat', { minutes: 30 }],
    ['batteries', 'weak', 'battery', 'flow', { minutes: 30 }],
    ['gpus', 'two', 'gpu', 'gpu-1', { minutes: 5 }],
    ['gpus', 'eight', 'gpu', 'vram-1', { minutes: 360 }],
    ['three', 'linux-amd', 'network', 'network', { minutes: 5 }],
    ['three', 'linux-amd', 'network', 'days', {}]
  ]
  for (const [scene, host, part, id, prefs] of LONGEST) for (const theme of ['dark', 'light'] as const) {
    test(`fits in the card of ${scene}/${host} ${id} from 240 to 560 px, with the longest hours, and nothing moves, in the ${theme} theme`, () =>
      on(having({ ...at(host, part), scene, theme, clock: 'stopped', css: FONT, height: 900 }, prefs), async (page) => {
        const one = graphOf(page, id)
        await one.locator('.plot').waitFor()
        await later(page)
        await page.evaluate(() => document.fonts.load('11px Geist'))
        const shape = (): Promise<string> => one.evaluate((one) => JSON.stringify([one, one.querySelector('h2')!, one.querySelector('.plot')!, ...one.closest('main')!.querySelectorAll('.card, [data-graph]')].map((node) => { const { y, height } = node.getBoundingClientRect(); return [y, height].map((side) => Math.round(side * 10)) })))
        for (const style of STYLES) {
          if (style !== 'bars') {
            await choose(page, { style })
            await one.locator('.plot').waitFor()
            await later(page)
          }
          for (const width of WIDTHS) {
            await resize(page, width, 900)
            await one.locator('.plot').scrollIntoViewIfNeeded()
            const before = await shape()
            await drag(page, one, 0.34, 0.66)
            await page.mouse.move(2, 2)
            assert.equal(await shape(), before, `${style} at ${width}`)
            // Nor does the name of a figure touch the next one.
            const gaps = await one.locator('dl:not(.chart dl)').evaluateAll((all) => all.flatMap((list) => {
              const names = [...list.querySelectorAll('dt')].filter((name) => name.checkVisibility()).map((name) => {
                const range = document.createRange()
                range.selectNodeContents(name)
                return range.getBoundingClientRect()
              })
              return names.slice(1).flatMap((name, i) => (name.top === names[i]!.top ? [name.left - names[i]!.right] : []))
            }))
            assert.ok(gaps.every((gap) => gap >= 1), `${style} at ${width}: ${gaps.map((gap) => gap.toFixed(1))}`)
            // With the longest hours and time there can be.
            await pill(one).evaluate((pill, isDays) => {
              pill.querySelector('b')!.textContent = isDays ? 'Nov 28-Dec 28' : '20:48:50-20:58:50'
              pill.querySelector('span')!.textContent = isDays ? '28 of 30 days' : '2m\u00a050s of 4m\u00a050s'
            }, id === 'days')
            assert.equal(await shape(), before, `${style} at ${width}, the longest`)
            const out = await one.evaluate((one) => {
              const { left, right } = one.closest('.card')!.getBoundingClientRect()
              const [pill, title] = [one.querySelector('.pill')!, one.querySelector('h2 > span')!].map((node) => node.getBoundingClientRect())
              const past = [...one.querySelectorAll<HTMLElement>('.pill, .pill *, dt, dd, table')].filter((node) => { const box = node.getBoundingClientRect(); return box.width && (box.right > right - 6 || box.left < left) && getComputedStyle(node.parentElement!).position !== 'absolute' })
              return [...past.map((node) => `${node.localName}: ${node.textContent}`), ...(title!.right > pill!.left ? ['over the title'] : [])]
            })
            // What is under a graph with none of its own goes to a line that is not seen.
            assert.deepEqual(out, [], `${style} at ${width}`)
            await page.keyboard.press('Escape')
            assert.equal(await shape(), before, `${style} at ${width}, and back`)
          }
        }
      }))
  }

  /** How light something is that is painted, and how light it is once it is dimmed. */
  type Light = { was: number; is: number }
  /** How light the bars, the line or the pixels of a graph are, as they are painted, before any of it is chosen and once a
   *  stretch at its right is: each ink there is on its left, and what stands out most from the card, which of a line is
   *  only some points of it. */
  async function dimmed(page: Page, one: Locator): Promise<{ inks: Light[]; strongest: Light; card: number }> {
    const { x, y, width, height } = (await one.locator('.plot').boundingBox())!
    const clip = { x: Math.round(x), y: Math.round(y), width: Math.floor(width * 0.55), height: Math.floor(height) }
    const paint = async (): Promise<Uint8ClampedArray> => (await drawn(page), (await pixelsOf(page, await page.screenshot({ clip }))).data)
    await page.mouse.move(2, 2)
    const before = await paint()
    await drag(page, one, 0.6, 0.72)
    await page.mouse.move(2, 2)
    const after = await paint()
    const light = (data: Uint8ClampedArray, i: number): number => lightOf([...data.subarray(i, i + 3)].map(linear))
    const points = new Map<string, Light[]>()
    for (let i = 0; i < before.length; i += 4) {
      const ink = before.subarray(i, i + 3).join()
      const point = { was: light(before, i), is: light(after, i) }
      if (!points.get(ink)?.push(point)) points.set(ink, [point])
    }
    const average = (all: Light[]): Light => ({ was: all.reduce((sum, { was }) => sum + was, 0) / all.length, is: all.reduce((sum, { is }) => sum + is, 0) / all.length })
    const all = [...points.values()].sort((one, other) => other.length - one.length)
    const card = all[0]![0]!.was
    const far = ({ was }: Light): number => Math.abs(was - card)
    return {
      // Not the edges, where an ink is mixed with what is beside it.
      inks: all.filter((ink) => ink.length > 40 && far(ink[0]!) > 12).map(average),
      strongest: average(all.flat().sort((one, other) => far(other) - far(one)).slice(0, 40)),
      card
    }
  }
  /** Without the lines of its scale and of a limit, which stay as they are. */
  const BARE = '.lines { background: none !important } .limit { display: none }'
  for (const theme of ['dark', 'light'] as const) for (const style of STYLES) {
    test(`stands out from the rest by how light it is, as ${style}, in every palette of the ${theme} theme`, () =>
      on(having({ ...at('linux-amd', 'cpu'), theme, clock: true, css: BARE }, { style }), async (page) => {
        for (const [part, id] of [['cpu', 'tot'], ['memory', 'mem'], ['network', 'network']] as const) for (const colors of COLORS) {
          await choose(page, { colors, panel: { host: 'linux-amd', part } })
          const one = graphOf(page, id)
          await one.locator('.plot path').first().waitFor({ state: 'attached' })
          const { inks, strongest, card } = await dimmed(page, one)
          const name = `${colors} ${id}, on ${Math.round(card)}: ${[strongest, ...inks].map(({ was, is }) => `${Math.round(was)} to ${Math.round(is)}`)}`
          assert.ok(inks.length > 0, name)
          // Each goes most of the way to the card, and what is strongest is still there.
          for (const { was, is } of inks) assert.ok(Math.abs(was - is) >= Math.min(12, Math.abs(was - card) * 0.6) && Math.abs(is - card) < Math.abs(was - card), name)
          assert.ok(Math.abs(strongest.was - strongest.is) >= 15 && Math.abs(strongest.is - card) >= 5, name)
        }
      }))
  }
})

/** The hosts of each card by their ids, in capitals the ones in one line. */
const cards = (page: Page): Promise<string[]> => page.locator('.computer').evaluateAll((all) => all.map((card) => [...card.querySelectorAll<HTMLElement>('.host')].map((host) => (host.classList.contains('line') ? host.dataset.id!.toUpperCase() : host.dataset.id!)).join(' ')))

describe('the overview, a card for each computer', { concurrency: AT_ONCE }, () => {
  /** With the hosts of a scene, and what was chosen before. */
  const of = (scene: Scene, prefs: object = {}, more: Shown = {}): Shown => having({ live: false, scene, ...more }, prefs)
  /** All of them turned from how they begin. */
  const idsOf = (scene: Scene): string[] => SCENES[scene](0).map(({ id }) => id)
  const hostOf = (page: Page, id: string): Locator => page.locator(`.host[data-id="${id}"]`)
  const foldOf = (page: Page, id: string): Locator => hostOf(page, id).locator('.fold')
  const cell = (page: Page, id: string, part: string): Locator => hostOf(page, id).locator(`.cells > .cell[data-part="${part}"]`)
  /** Has a host at these figures, and only so much room in its disk. The next reading of its memory is near the last one. */
  const change = (page: Page, id: string, { memory, cpu, disk }: { memory?: number; cpu?: number; disk?: number }): Promise<void> =>
    page.evaluate(([id, memory, cpu, disk]) => window.fake.change((machines) => machines.map((machine) => (machine.id !== id ? machine : {
      ...machine,
      ...(cpu !== undefined && { cpu: { ...machine.cpu, percent: cpu } }),
      ...(memory !== undefined && { history: { ...machine.history, mem: [...machine.history.mem.slice(0, -1), memory] } }),
      ...(disk !== undefined && { system: { ...machine.system!, disk: { ...machine.system!.disk!, usedBytes: machine.system!.disk!.totalBytes! - disk, volumes: undefined } } })
    } as MachineView))), [id, memory, cpu, disk] as const)
  /** Every host in a line: the other one there begins so. */
  const ALL = idsOf('computers').filter((id) => id !== 'its-windows')

  test('a Windows and its WSL share one, with a rule between them, and what only comes with another is a line under it', () =>
    on(of('computers'), async (page) => {
      assert.deepEqual(await cards(page), ['local wsl', 'workstation ITS-WINDOWS', 'mac-intel', 'nas'])
      const rules = await page.locator('.host').evaluateAll((all) => all.map((host) => getComputedStyle(host, '::after').content !== 'none'))
      assert.deepEqual(rules, [false, true, false, true, false, false])
      const [[, top, , tall], [, under]] = (await placesOf(page, '.computer:first-of-type > .host')) as [number[], number[]]
      assert.equal(top! + tall!, under, 'one right under the other')
    }))

  test('the second one of a computer goes from one edge of the card to the other, with a lighter name, and only in a line is it darker than the card, in every theme and palette', async () => {
    await Promise.all((['dark', 'light'] as const).flatMap((theme) => [260, 406].map((width) => on(of('computers', {}, { theme, width, css: FONT }), async (page) => {
      const seconds = page.locator('.host.beneath')
      assert.deepEqual(await seconds.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.id)), ['wsl', 'its-windows'])
      const look = (): Promise<{ edges: number; names: number[]; weights: string[] }[]> => seconds.evaluateAll((all) => all.map((second) => {
        const [card, main] = [second.closest('.card')!, second.previousElementSibling!]
        const [own, its] = [second.getBoundingClientRect(), card.getBoundingClientRect()]
        const names = [main, second].map((host) => host.querySelector('header b')!)
        const icons = [main, second].map((host) => host.querySelector('.system-icon')!.getBoundingClientRect().left)
        return {
          edges: Math.abs(own.left - its.left) + Math.abs(own.right - its.right) + Math.abs(own.bottom - its.bottom) + Math.abs(icons[0]! - icons[1]!),
          names: names.map((name) => name.getBoundingClientRect().left),
          weights: names.map((name) => getComputedStyle(name).fontWeight)
        }
      }))
      for (const colors of COLORS) for (const isOpen of [false, true]) {
        await choose(page, { colors, turned: isOpen ? ['its-windows'] : ['wsl', 'local'] })
        await page.locator(`.host[data-id="${isOpen ? 'its-windows' : 'local'}"].${isOpen ? 'open' : 'line'}`).waitFor()
        const where = `${colors}, ${theme} at ${width}${isOpen ? ', open' : ''}`
        for (const { edges, names, weights } of await look()) {
          assert.deepEqual([edges, weights], [0, ['600', '400']], where)
          assert.ok(Math.abs(names[0]! - names[1]!) <= 2, `${where}: ${names}`)
        }
        const card = (await lightness(page.locator('.card:has(> .beneath)').first(), 'backgroundColor'))[0]!
        const darker = (await lightness(seconds, 'backgroundColor')).map((one) => card - one)
        assert.ok(darker.every((by) => (isOpen ? by === 0 : by > 2 && by < 3)), `${where}: ${darker}`)
      }
    }))))
  })

  test('over whatever background Orca has, a second one in a line is a little darker than its card and not as the page, with what is in it as plain as in the rest', () =>
    on(of('computers', { turned: ['wsl'] }), async (page) => {
      for (const [name, { theme, tokens }] of BACKGROUNDS) {
        const seen = await page.evaluate(({ theme, tokens }) => {
          const root = document.documentElement
          root.classList.remove('dark', 'light')
          root.classList.add(theme)
          for (const [name, value] of Object.entries(tokens)) root.style.setProperty(`--orca-${name}`, value)
          const paper = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })!
          const of = (one: Element, what: 'backgroundColor' | 'color', part?: string): number[] => {
            paper.fillStyle = getComputedStyle(one, part)[what]
            paper.fillRect(0, 0, 1, 1)
            return [...paper.getImageData(0, 0, 1, 1).data].slice(0, 3)
          }
          const line = document.querySelector('.beneath.line')!
          return { page: of(line.closest('.layer')!, 'backgroundColor'), card: of(line.parentElement!, 'backgroundColor'), line: of(line, 'backgroundColor'), rule: of(line, 'backgroundColor', '::after'), bar: of(line.querySelector('.tube')!, 'backgroundColor'), text: of(line.querySelector('.sign')!, 'color') }
        }, { theme, tokens })
        const light = (what: keyof typeof seen): number => lightOf(seen[what].map(linear))
        const [darker, left] = [light('card') - light('line'), light('line') - light('page')]
        // A light card over grey, or over a light yellow, is only three from its page.
        assert.ok(darker > 1.4 && darker < 3 && left > 1.4, `${name}: ${darker} from its card, and ${left} from the page`)
        for (const what of ['rule', 'bar'] as const) assert.ok(Math.abs(light(what) - light('line')) > 5, `${name}, ${what}: ${light(what)} over ${light('line')}`)
        const [line, card, page_] = (['line', 'card', 'page'] as const).map((under) => {
          const [one, other] = [seen.text, seen[under]].map((colour) => shine(colour.map(linear)) + 0.05).sort((a, b) => b - a)
          return one! / other!
        })
        assert.ok(line! >= Math.min(4.5, card!, page_!), `${name}: ${line}`)
      }
    }))

  test('a second one gets the background of a line, or loses it, little by little as it folds or opens, and has it as its card is lifted', () =>
    on(of('computers', {}, { calm: false }), async (page) => {
      const beneath = hostOf(page, 'wsl')
      const light = async (): Promise<number> => (await lightness(beneath, 'backgroundColor'))[0]!
      /** Folds it or opens it, and says how light it is before, on the way and at the end. */
      const turn = async (): Promise<number[]> => {
        const before = await light()
        await beneath.evaluate((one) => {
          one.querySelector<HTMLElement>('.fold')!.click()
          for (const move of document.getAnimations()) Object.assign(move, { currentTime: 40 }).pause()
        })
        const between = await light()
        await page.evaluate(() => document.getAnimations().forEach((move) => move.finish()))
        return [before, between, await light()]
      }
      const [open, folding, line] = await turn()
      assert.ok(open! > folding! && folding! > line!, `folds: ${open} ${folding} ${line}`)
      const [, opening, after] = await turn()
      assert.ok(line! < opening! && opening! < open! && after === open, `opens: ${line} ${opening} ${after}`)
      await turn()
      await dragRow(page, hostOf(page, 'local').locator('.who'), 30)
      const lifted = (await lightness(page.locator('.card.lifted'), 'backgroundColor'))[0]! - (await light())
      assert.ok(lifted > 1.4 && lifted < 3.5, String(lifted))
      await page.mouse.up()
    }))

  test('each host has one arrow, at its end and in the same place in all of them, and says which one it goes with to who hears it', () =>
    on(of('computers', { turned: ['workstation'] }), async (page) => {
      const arrows = (): Promise<number[][]> => page.locator('.host').evaluateAll((all) => all.map((host) => [...host.querySelectorAll('header .icon')].filter((icon) => icon.classList.contains('right')).map((icon) => Math.round(host.getBoundingClientRect().right - icon.getBoundingClientRect().right))))
      for (const width of WIDTHS) {
        await resize(page, width)
        const all = await arrows()
        assert.ok(all.every((one) => one.length === 1 && one[0] === all[0]![0]), `${width}: ${JSON.stringify(all)}`)
      }
      assert.deepEqual(await page.locator('.host').evaluateAll((all) => all.map((one) => one.getAttribute('aria-label'))), ['Windows', 'desk-wsl, same computer as Windows', 'render-wsl', 'Windows, same computer as render-wsl', 'editing-imac', 'nas'])
      assert.match((await foldOf(page, 'its-windows').getAttribute('aria-label'))!, /^Windows, same computer as render-wsl: CPU /)
      // From the keyboard: its name goes in, and the arrow folds it.
      await hostOf(page, 'local').locator('.who').press('Enter')
      await page.locator('[data-layer="page"]').waitFor()
      await page.keyboard.press('Escape')
      await foldOf(page, 'local').press('Enter')
      await page.locator('.host[data-id="local"].line').waitFor()
      assert.equal(await hasFocus(foldOf(page, 'local')), true)
    }))

  test('the room of a second one that is on its way is as that one will be, with its rule and only in a line darker than the card, and as round as the card at its end and nowhere else', async () => {
    for (const turned of [['wsl'], []]) await on(of('computers', { last: [[{ id: 'local' }, { id: 'wsl' }], [{ id: 'workstation' }, { id: 'its-windows', hangs: true }]], turned }, { clock: 'stopped', wait: 1 }), async (page) => {
      await page.clock.runFor(1_500)
      const looks = await page.locator('.computer').evaluateAll((all) => all.map((card) => [...card.querySelectorAll(':scope > :is(.host, .room)')].map((one) => {
        const { borderTopLeftRadius: top, borderBottomLeftRadius: bottom } = getComputedStyle(one)
        const { backgroundColor, content } = getComputedStyle(one, '::after')
        const has = [content !== 'none' && backgroundColor !== 'rgba(0, 0, 0, 0)' && 'a rule', getComputedStyle(one).backgroundColor !== 'rgba(0, 0, 0, 0)' && 'darker']
        return [one.classList[0], top, bottom, ...has.filter(Boolean)].join(' ')
      })))
      assert.deepEqual(looks, [['host 18px 0px', `room 0px 18px a rule${turned.length ? ' darker' : ''}`], ['room 18px 0px', 'host 0px 18px a rule darker']])
    })
  })

  test('nobody who comes from an earlier version finds one in a line, and a WSL that was apart is back with its Windows, with the others as they were', () =>
    on(of('computers', { hosts: 6, order: ['wsl', 'mac-intel', 'nas', 'local', 'workstation', 'its-windows'] }), async (page) => {
      assert.deepEqual(await cards(page), ['mac-intel', 'nas', 'local wsl', 'workstation ITS-WINDOWS'])
    }))

  test('pressing a line opens it, pressing it then opens its page, and a component its panel; the arrow puts it back in a line, and that is kept', () =>
    on(of('computers'), async (page) => {
      await hostOf(page, 'its-windows').click()
      assert.deepEqual([(await cards(page))[1], await layers(page)], ['workstation its-windows', ['overview']])
      await hostOf(page, 'its-windows').locator('.how').click()
      await page.locator('[data-layer="page"] h1', { hasText: 'Windows' }).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      await graph(page, 'its-windows', 'memory').click()
      await sheet(page).locator('h1', { hasText: 'Memory' }).waitFor()
      await page.keyboard.press('Escape')
      await sheet(page).waitFor({ state: 'detached' })
      await foldOf(page, 'its-windows').click()
      await foldOf(page, 'local').click()
      const now = ['LOCAL wsl', 'workstation ITS-WINDOWS', 'mac-intel', 'nas']
      assert.deepEqual([await cards(page), await layers(page), (await saved(page)).turned], [now, ['overview'], ['local']])
      await page.reload()
      await page.locator('.host').first().waitFor()
      assert.deepEqual(await cards(page), now)
    }))

  test('pressing twice opens a line and nothing else, wherever it is pressed, and so does its arrow and the button for all of them', () =>
    on(of('computers', { turned: ALL }, { calm: false }), async (page) => {
      const twice = async (what: Locator, after: string[], position?: { x: number; y: number }): Promise<void> => {
        await what.dblclick(position && { position })
        await settled(page)
        assert.deepEqual([await cards(page), await layers(page)], [after, ['overview']])
      }
      await twice(hostOf(page, 'local'), ['local WSL', 'WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'NAS'])
      // Right where the name is that opens its page once it is whole.
      await twice(hostOf(page, 'mac-intel').locator('b').first(), ['local WSL', 'WORKSTATION ITS-WINDOWS', 'mac-intel', 'NAS'])
      await twice(foldOf(page, 'nas'), ['local WSL', 'WORKSTATION ITS-WINDOWS', 'mac-intel', 'nas'])
      await twice(foldOf(page, 'nas'), ['local WSL', 'WORKSTATION ITS-WINDOWS', 'mac-intel', 'NAS'])
      await twice(page.getByRole('button', { name: 'Fold all' }), ['LOCAL WSL', 'WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'NAS'])
      await page.locator('.host .fold').first().press('Enter')
      await hostOf(page, 'local').locator('.how').click()
      await page.locator('[data-layer="page"]').waitFor()
    }))

  test('one button puts all of them in a line, and then opens all that the person has added, and not what comes with it', async () => {
    await on(of('computers'), async (page) => {
      const press = (name: string): Promise<void> => page.getByRole('button', { name, exact: true }).click()
      await press('Fold all')
      assert.deepEqual(await cards(page), ['LOCAL WSL', 'WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'NAS'])
      await hostOf(page, 'its-windows').click()
      assert.deepEqual(await cards(page), ['LOCAL WSL', 'WORKSTATION its-windows', 'MAC-INTEL', 'NAS'])
      await press('Fold all')
      assert.deepEqual(await cards(page), ['LOCAL WSL', 'WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'NAS'], 'as one of them was open')
      await press('Open all')
      assert.deepEqual(await cards(page), ['local wsl', 'workstation ITS-WINDOWS', 'mac-intel', 'nas'])
    })
    await on(of('one'), async (page) => assert.equal(await page.getByRole('button', { name: 'Fold all' }).count(), 0))
    // The other one only comes with it.
    await on(of('computers'), async (page) => {
      await page.evaluate(() => window.fake.change((machines) => machines.filter(({ id }) => ['workstation', 'its-windows'].includes(id))))
      await drawn(page)
      assert.deepEqual([await cards(page), await page.getByRole('button', { name: 'Fold all' }).count()], [['workstation ITS-WINDOWS'], 0])
    })
  })

  test('the GPU is of the one that has it, whichever is open, and opening or folding one changes nothing of the other', () =>
    on(of('computers'), async (page) => {
      const partsOf = (id: string): Promise<(string | null)[]> => hostOf(page, id).locator(':is(.cell, .tap.tone:not(.fact))').evaluateAll((all) => all.map((one) => one.getAttribute('data-part')))
      const look = async (): Promise<(string | null)[][]> => [await partsOf('workstation'), await partsOf('its-windows')]
      assert.deepEqual(await look(), [['cpu', 'gpu', 'memory'], ['cpu', 'memory']])
      await foldOf(page, 'its-windows').click()
      assert.deepEqual(await look(), [['cpu', 'gpu', 'memory'], ['cpu', 'memory']])
      await foldOf(page, 'workstation').click()
      assert.deepEqual(await look(), [['gpu', 'cpu', 'memory'], ['cpu', 'memory']])
    }))

  test('its card is moved whole, with the pointer and with the keyboard', () =>
    on(of('computers', {}, { height: 900 }), async (page) => {
      await page.getByRole('button', { name: 'Fold all' }).click()
      const [from, to] = [(await hostOf(page, 'wsl').boundingBox())!, (await hostOf(page, 'mac-intel').boundingBox())!]
      await dragRow(page, hostOf(page, 'wsl'), to.y - from.y)
      await page.mouse.up()
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      assert.deepEqual(await cards(page), ['WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'LOCAL WSL', 'NAS'])
      assert.deepEqual((await saved(page)).order, ['workstation', 'its-windows', 'mac-intel', 'local', 'wsl', 'nas'])
      await foldOf(page, 'its-windows').focus()
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await cards(page), ['MAC-INTEL', 'WORKSTATION ITS-WINDOWS', 'LOCAL WSL', 'NAS'])
      assert.equal(await hasFocus(foldOf(page, 'its-windows')), true)
      await page.getByRole('status').getByText('render-wsl, position 2 of 4').waitFor()
    }))

  test('a card that is in the air when its Windows comes goes where it is put, with it', () =>
    on(of('wsl', {}, { height: 900 }), async (page) => {
      await page.getByRole('button', { name: 'Fold all' }).click()
      const [from, to] = [(await hostOf(page, 'wsl-alone').boundingBox())!, (await hostOf(page, 'local').boundingBox())!]
      await dragRow(page, hostOf(page, 'wsl-alone'), to.y - from.y - 10)
      await page.evaluate(() => window.fake.change((machines) => {
        const wsl = machines.find(({ id }) => id === 'wsl-alone')!
        return [...machines, { ...wsl, id: 'tower', name: 'tower', ssh: undefined, host: { ...wsl.host, platform: 'win32', wsl: undefined } } as unknown as MachineView]
      }))
      await page.mouse.up()
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      assert.equal((await cards(page))[0], 'tower WSL-ALONE')
    }))

  test('with the keyboard, and for a screen reader, a line says its host, its figures and that it is not open, and is opened, entered and folded', () =>
    on(of('computers', { turned: ALL }), async (page) => {
      const arrow = foldOf(page, 'mac-intel')
      const told = async (): Promise<(string | null)[]> => [plain((await arrow.getAttribute('aria-label'))!), await arrow.getAttribute('aria-expanded')]
      assert.match((await told())[0]!, /^editing-imac: GPU \d+%, CPU \d+%, Memory \d+%$/)
      assert.equal((await told())[1], 'false')
      assert.match(plain((await foldOf(page, 'nas').getAttribute('aria-label'))!), /^nas: Offline$/)
      assert.equal(await hostOf(page, 'mac-intel').locator('button').count(), 1, 'there is one thing to press in a line')
      await arrow.press('Enter')
      assert.deepEqual([await told(), await hasFocus(arrow)], [['editing-imac', 'true'], true])
      // Its watts are between its name and the arrow.
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Shift+Tab')
      assert.equal(await focused(page), 'Open editing-imac')
      await page.keyboard.press('Enter')
      await page.locator('[data-layer="page"]').waitFor()
      await page.keyboard.press('Escape')
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.equal(await focused(page), 'Open editing-imac')
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      assert.deepEqual([(await told())[1], await hasFocus(arrow)], ['false', true])
    }))

  test('a page that was open since the last time gives the focus to the line of its host', () =>
    on(of('computers', { turned: ALL, page: 'mac-intel' }), async (page) => {
      await page.locator('[data-layer="page"]').getByRole('button', { name: 'Back to all hosts' }).click()
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.equal(await hasFocus(foldOf(page, 'mac-intel')), true)
    }))

  test('pointing at a bar tells its figure, and that it is only estimated where it is', () =>
    on(of('lines'), async (page) => {
      assert.match(plain((await cell(page, 'gamer', 'gpu').getAttribute('title'))!), /^GPU \d+%$/)
      assert.match(plain((await cell(page, 'basic', 'cpu').getAttribute('title'))!), /^CPU \d+%, estimated$/)
      assert.match(plain((await cell(page, 'linux-amd', 'memory').getAttribute('title'))!), /^Memory \d+%\. Memory has been above/)
    }))

  test('in every card each component has its own column, and a host with no GPU leaves that room to its name', async () => {
    for (const line of ['bars', 'figures', 'both']) for (const signs of ['icons', 'words']) {
      // With the font that Orca has.
      await on(of('lines', { line, signs }, { css: FONT }), async (page) => {
        await page.evaluate(() => document.fonts.ready)
        await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => ({ ...machine, name: 'a-name-that-is-longer-than-any-line-has-room-for', host: { ...machine.host, hostname: `${machine.host.hostname}-${machine.id}` } }))))
        await drawn(page)
        // One of them does not say what is in use of its memory.
        await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id !== 'small' ? machine : { ...machine, memory: null }))))
        await cell(page, 'small', 'memory').waitFor({ state: 'detached' })
        for (const width of WIDTHS) {
          await resize(page, width)
          const where = `${line} and ${signs} at ${width}`
          const columns = await page.locator('.cells > .cell').evaluateAll((all) => all.map((cell) => [(cell as HTMLElement).dataset.part!, cell.getBoundingClientRect().left] as const))
          const at = new Map(columns)
          assert.deepEqual([...new Set(columns.map(([part, left]) => `${part} ${left}`))].length, 3, `${where}: ${columns.join(' ')}`)
          assert.ok(at.get('gpu')! < at.get('cpu')! && at.get('cpu')! < at.get('memory')!, where)
          assert.deepEqual([await spilt(page, 'overview'), await cut(page, '.sign')], [[], []], where)
          const names = new Map(await page.locator('.told').evaluateAll((all) => all.map((one) => [one.closest<HTMLElement>('.host')!.dataset.id!, one.querySelector('b')!.getBoundingClientRect().right] as const)))
          assert.ok(names.get('server')! > at.get('gpu')! && names.get('server')! < at.get('cpu')!, `${where}: ${names.get('server')}`)
          assert.ok(names.get('gamer')! < at.get('gpu')!, `${where}: ${names.get('gamer')}`)
        }
      })
    }
  })

  test('no figure moves anything, nor does one that is over its limit: only its bar is red, and its icon is as it was', async () => {
    for (const line of ['bars', 'figures', 'both']) for (const [width, signs] of [[406, 'icons'], [264, 'words']] as const) {
      await on(of('lines', { line, signs }, { width }), async (page) => {
        const places = (): Promise<number[][]> => placesOf(page, '.computer, .host, .told > b, .cells > .cell, .cell .sign, .cell .bar')
        await change(page, 'server', { memory: 1, cpu: 1 })
        await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-id="server"] .cell[data-part="memory"]')!.title.includes('Memory 1%'))
        const [before, sign] = [await places(), await ink(cell(page, 'server', 'memory').locator('.sign'))]
        for (const [memory, cpu] of [[38, 9], [100, 100], [92, 0]]) {
          await change(page, 'server', { memory, cpu })
          await page.waitForFunction((memory) => document.querySelector<HTMLElement>('[data-id="server"] .cell[data-part="memory"]')!.title.includes(`Memory ${memory}%`), memory)
          assert.deepEqual(await places(), before, `${line} with ${memory}% at ${width}`)
        }
        assert.equal(await ink(cell(page, 'server', 'memory').locator('.sign')), sign)
        const [figure, bar] = [cell(page, 'server', 'memory').locator('b'), cell(page, 'server', 'memory').locator('.tube > i')]
        const reds = (await Promise.all([line !== 'bars' && colours(figure, 'color'), line !== 'figures' && colours(bar, 'backgroundColor')])).flatMap((all) => all || []).map((one) => hueOf(one).hue)
        assert.ok(reds.length > 0 && reds.every((hue) => hue > 10 && hue < 40), `${line}: ${reds}`)
        assert.match((await foldOf(page, 'server').getAttribute('aria-label'))!, /^db-02: Strained, /)
      })
    }
  })

  test('what is no bar is said in the place of them, in red only when it is a warning, and whole at any width', () =>
    on(of('ssh', { turned: idsOf('ssh') }), async (page) => {
      const saidOf = (id: string): Locator => hostOf(page, id).locator('.said')
      for (const width of WIDTHS) {
        await resize(page, width)
        assert.deepEqual([await spilt(page, 'overview'), await cut(page, '.said .red')], [[], []], `at ${width}`)
        assert.ok((await page.locator('.told > b').evaluateAll((all) => Math.min(...all.map((name) => name.clientWidth)))) >= 24, `some of each name is seen at ${width}`)
      }
      assert.deepEqual([await saidOf('server').innerText(), await saidOf('server').locator('.red').count(), await cell(page, 'server', 'cpu').count()], ['Its key has changed', 1, 0])
      assert.deepEqual([await saidOf('small').innerText(), await saidOf('small').locator('.red').count()], ['No answer', 0])
      assert.deepEqual([await saidOf('new').innerText(), await saidOf('new').locator('.red').count()], ['Connecting', 0])
      assert.equal(await saidOf('small').locator('span').getAttribute('title'), 'No answer.')
    }))

  test('a disk that is nearly full has its ring beside the name, with what is left where there is room, and the bars stay', () =>
    on(of('lines'), async (page) => {
      const cells = await placesOf(page, '.cells > .cell')
      const ring = hostOf(page, 'server').locator('.aside[data-part="disk"]')
      assert.equal(await ring.count(), 0)
      await change(page, 'server', { disk: 9e9 })
      await ring.waitFor()
      assert.deepEqual(await placesOf(page, '.cells > .cell'), cells)
      assert.deepEqual([plain(await ring.innerText()), plain((await ring.getAttribute('title'))!)], ['9 GB', 'Disk: 9 GB free'])
      assert.match(plain((await foldOf(page, 'server').getAttribute('aria-label'))!), /, Disk: 9 GB free$/)
      await resize(page, 264)
      assert.deepEqual([await ring.locator('.amount').isVisible(), await ring.locator('svg').isVisible()], [false, true])
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id !== 'server' ? machine : { ...machine, system: { ...machine.system!, disk: { ...machine.system!.disk!, volumes: [{ name: '/', main: true, totalBytes: 7_600e9, usedBytes: 7_591e9 }, { name: '/data', totalBytes: 1_000e9, usedBytes: 995e9 }] } } })) as MachineView[]))
      await page.waitForFunction(() => document.querySelector('.aside[data-part="disk"]')?.getAttribute('title')?.includes('/data'))
      assert.deepEqual([plain(await ring.locator('.amount').textContent() ?? ''), plain((await ring.getAttribute('title'))!)], ['5 GB', '/data: 5 GB free, Disk: 9 GB free'])
    }))

  test('with a disk nearly full and a battery that is low there is still some of its name, and its bars are in their columns', async () => {
    await Promise.all((['bars', 'figures', 'both'] as const).flatMap((line) => (['icons', 'words'] as const).map((signs) => on(of('computers', { turned: ALL, line, signs }, { css: FONT }), async (page) => {
      await change(page, 'local', { disk: 9e9 })
      await hostOf(page, 'local').locator('.aside + .aside').waitFor()
      for (const width of [...WIDTHS, 380, 395, 396, 420, 460, 461]) {
        await resize(page, width)
        const where = `${line} and ${signs} at ${width}`
        const columns = await page.locator('.cells > .cell').evaluateAll((all) => new Set(all.map((cell) => `${(cell as HTMLElement).dataset.part} ${Math.round(cell.getBoundingClientRect().left * 10)}`)).size)
        assert.deepEqual([columns, await spilt(page, 'overview')], [3, []], where)
        const name = await hostOf(page, 'local').locator('.told > b').evaluate((name) => name.clientWidth)
        // At least its first letters, or the first one with words before each figure.
        assert.ok(name >= (signs === 'icons' ? 30 : 20), `${where}: ${name} px of its name`)
      }
    }))))
  })

  test('all that is wrong at once is within its line, however much that is', () =>
    on(of('ssh', { turned: idsOf('ssh') }, { css: FONT }), async (page) => {
      await page.evaluate(() => window.fake.change((machines) => machines.map((machine) => (machine.id === 'linux-amd' ? { ...machine, ssh: { ...machine.ssh!, problem: 'key-changed' } } : machine))))
      await change(page, 'linux-amd', { memory: 100, cpu: 100 })
      await page.waitForFunction(() => document.querySelectorAll('.host[data-id="linux-amd"] .said > span').length === 3)
      for (const width of WIDTHS) {
        await resize(page, width)
        const [line, said] = [(await hostOf(page, 'linux-amd').boundingBox())!, (await hostOf(page, 'linux-amd').locator('.said').boundingBox())!]
        assert.ok(said.y >= line.y && said.y + said.height <= line.y + line.height, `at ${width}: ${said.height} in ${line.height}`)
        assert.deepEqual([await cut(page, '.said .red'), await spilt(page, 'overview')], [[], []], `at ${width}`)
      }
    }))

  test('a battery that is low is red beside the name, as on its card', () =>
    on(of('computers', { turned: ALL }), async (page) => {
      const low = hostOf(page, 'local').locator('.aside[data-part="battery"]')
      assert.deepEqual([await low.innerText(), await low.getAttribute('title')], ['17%', 'on battery'])
      assert.equal(await page.locator('.aside').count(), 1)
    }))

  for (const theme of ['dark', 'light'] as const)
    test(`a bar of a line has the colour that its component has in each palette, and differs from what is left of it, in the ${theme} theme`, () =>
      on(of('computers', { turned: ['mac-intel'] }, { theme }), async (page) => {
        for (const colors of COLORS) for (const style of STYLES) {
          await choose(page, { colors, style })
          await cell(page, 'mac-intel', 'gpu').waitFor()
          const bars = hostOf(page, 'mac-intel').locator('.tube > i')
          const [full, left] = [await lightness(bars, 'backgroundColor'), await lightness(hostOf(page, 'mac-intel').locator('.tube'), 'backgroundColor')]
          full.forEach((light, i) => assert.ok(Math.abs(light - left[i]!) >= 15, `${colors}: ${Math.round(light)} on ${Math.round(left[i]!)}`))
          if (style !== 'bars' || BY_HEIGHT.has(colors)) continue
          const drawn = await Promise.all(['gpu', 'cpu', 'memory'].map(async (part) => (await colours(graph(page, 'workstation', part).locator('svg .mean:not(.now), svg .edge:not(.now)').last(), 'fill'))[0]!.map((value) => value.toFixed(2)).join()))
          assert.deepEqual((await colours(bars, 'backgroundColor')).map((colour) => colour.map((value) => value.toFixed(2)).join()), drawn, colors)
        }
      }))

  for (const theme of ['dark', 'light'] as const)
    test(`the bar of an estimate is told from that of a measure and from nothing at all, by how light it is, in the ${theme} theme`, () =>
      on(of('lines', {}, { theme }), async (page) => {
        const bar = cell(page, 'basic', 'cpu').locator('.tube')
        // Of the least there is some of what is within its edge too.
        await page.evaluate(() => window.fake.change((all) => all.map((one) => (one.id === 'basic' ? { ...one, cpu: { ...one.cpu, percent: -9 } } : one))))
        await page.waitForFunction(() => document.querySelector<HTMLElement>('[data-id="basic"] .cell[data-part="cpu"]')!.title.startsWith('CPU 0%'))
        assert.equal(await bar.evaluate((tube) => Math.round(tube.firstElementChild!.getBoundingClientRect().right - tube.getBoundingClientRect().left)), 4)
        for (const colors of COLORS) for (const cpu of BY_HEIGHT.has(colors) ? [5, 40, 60, 80, 100] : [40]) {
          await choose(page, { colors })
          await bar.waitFor()
          await change(page, 'basic', { cpu })
          // Every reading is near the last one.
          await page.waitForFunction((cpu) => Math.abs(Number(/^CPU (\d+)%, estimated$/.exec(document.querySelector<HTMLElement>('[data-id="basic"] .cell[data-part="cpu"]')!.title)?.[1]) - cpu) <= 4, cpu)
          // Its edge has the ink of one that is measured, and what is within it a weaker one.
          const [width, ink, measured] = await bar.evaluate((tube) => {
            const { borderTopWidth, borderTopColor } = getComputedStyle(tube.firstElementChild!)
            tube.classList.remove('estimated')
            const { backgroundColor } = getComputedStyle(tube.firstElementChild!)
            tube.classList.add('estimated')
            return [borderTopWidth, borderTopColor, backgroundColor]
          })
          assert.deepEqual([width, ink], ['1px', measured], `${colors} at ${cpu}%`)
          const [left, edge, within] = [(await lightness(bar, 'backgroundColor'))[0]!, (await lightness(bar.locator('i'), 'borderTopColor'))[0]!, (await lightness(bar.locator('i'), 'backgroundColor'))[0]!]
          assert.ok(Math.abs(edge - left) >= 15 && Math.abs(edge - within) >= 15, `${colors} at ${cpu}%: ${[left, within, edge].map(Math.round)}`)
        }
      }))

  test('an estimate has its mark before the figure too, which fits however high it is and moves nothing', async () => {
    await Promise.all((['figures', 'both'] as const).flatMap((line) => (['icons', 'words'] as const).map((signs) => on(of('lines', { line, signs }, { css: FONT }), async (page) => {
      await page.evaluate(() => document.fonts.ready)
      const figure = cell(page, 'basic', 'cpu').locator('b')
      for (const width of WIDTHS) {
        await resize(page, width)
        const looks = []
        // Never over the most there is.
        for (const [cpu, long] of [[4, 2], [104, 4]] as const) {
          await change(page, 'basic', { cpu })
          await page.waitForFunction((long) => new RegExp(`^~\\d{${long - 1}}%$`).test(document.querySelector('[data-id="basic"] .cell[data-part="cpu"] b')!.textContent!), long)
          looks.push(await placesOf(page, '.computer, .host, .told > b, .cells > .cell, .cell .bar'))
        }
        assert.deepEqual(looks[0], looks[1], `${line} and ${signs} at ${width}`)
        const [own, next] = [(await figure.boundingBox())!, (await cell(page, 'basic', 'memory').boundingBox())!]
        assert.ok(own.x + own.width <= next.x, `${line} and ${signs} at ${width}: to ${own.x + own.width}, and the next from ${next.x}`)
        assert.deepEqual(await spilt(page, 'overview'), [], `${line} and ${signs} at ${width}`)
      }
      assert.match(plain((await foldOf(page, 'basic').getAttribute('aria-label'))!), /CPU 100%, estimated/)
      assert.equal(await cell(page, 'basic', 'memory').locator('b').innerText().then((text) => text.includes('~')), false)
    }))))
  })

  test('what a line has, and what says which component each thing is, are chosen with a sample of both, and are kept', () =>
    on(of('lines'), async (page) => {
      const looksOf = (cells: Locator): Promise<string[]> =>
        cells.evaluateAll((all) => all.map((cell) => [cell.querySelector('b') && 'figure', cell.querySelector('.tube') && 'bar', cell.querySelector('.icon') ? 'icon' : cell.querySelector('.sign')!.textContent].filter(Boolean).join(' ')))
      const group = (name: 'Hosts in one line' | 'What says which component it is'): Locator => page.getByRole('group', { name })
      const samples = async (): Promise<string[][]> => [await looksOf(group('Hosts in one line').locator('.cell')), await looksOf(group('What says which component it is').locator('.cell'))]
      const pressed = (): Promise<string[]> => page.locator('[role=group]:has(.cell) [aria-pressed=true]').evaluateAll((all) => all.map((one) => one.lastElementChild!.textContent!))
      assert.deepEqual(await looksOf(cell(page, 'server', 'cpu')), ['bar icon'])
      await pressSettings(page, 'Appearance')
      assert.deepEqual([await pressed(), await samples()], [['Bars', 'Icons'], [['bar icon', 'figure icon', 'figure bar icon'], ['bar icon', 'bar icon', 'bar CPU', 'bar Mem']]])
      const places = (): Promise<number[][]> => placesOf(page, '[data-layer="section"] :is(.card, .samples button)')
      const before = await places()
      await group('Hosts in one line').getByRole('button', { name: 'Both' }).click()
      await group('What says which component it is').getByRole('button', { name: 'Words' }).click()
      assert.deepEqual([await pressed(), await samples()], [['Both', 'Words'], [['bar Mem', 'figure Mem', 'figure bar Mem'], ['figure bar icon', 'figure bar icon', 'figure bar CPU', 'figure bar Mem']]])
      assert.deepEqual(await places(), before, 'and nothing moves')
      const { line, signs } = await saved(page)
      assert.deepEqual([line, signs], ['both', 'words'])
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      await page.locator('[data-layer="settings"]').waitFor({ state: 'detached' })
      assert.deepEqual(await looksOf(cell(page, 'server', 'cpu')), ['figure bar CPU'])
    }))

  test('every graph is as high in any panel and with any hosts, and opening or folding one changes no other: what is left over is empty, and what does not fit scrolls', async () => {
    await Promise.all((['one', 'three', 'computers', 'ten', 'basic'] as const).flatMap((scene) => [264, 406].map((width) => on(of(scene, {}, { width, height: 420 }), async (page) => {
      const left = (): Promise<[under: number, past: number]> => page.locator('[data-layer="overview"] main').evaluate((main) => [main.getBoundingClientRect().bottom - main.lastElementChild!.getBoundingClientRect().bottom, main.scrollHeight - main.clientHeight])
      const talls = (): Promise<Record<string, number>> => page.locator('.host').evaluateAll((all) => Object.fromEntries(all.map((one) => [(one as HTMLElement).dataset.id!, one.getBoundingClientRect().height])))
      const before = await talls()
      const fits = scene === 'one'
      assert.equal((await left())[1] > 0, !fits, `${scene} in a low panel`)
      for (const height of [420, 900, 4_000]) {
        await resize(page, width, height)
        assert.deepEqual([...new Set(await graphsOf(page))], [GRAPH], `${scene} at ${width} x ${height}`)
        assert.deepEqual(await talls(), before, `${scene} at ${width} x ${height}`)
      }
      const [under, past] = await left()
      assert.ok(under > 1_000 && past === 0, `${scene}: ${under}`)
      if (fits) return
      const [first] = Object.keys(before)
      await foldOf(page, first!).click()
      assert.deepEqual(await talls(), { ...before, [first!]: (await talls())[first!] }, `${scene}: with one folded`)
      assert.ok((await talls())[first!]! < before[first!]!)
      await foldOf(page, first!).click()
      assert.deepEqual(await talls(), before)
    }))))
  })

  test('the room of a host that is on its way is as tall as that host was: with its graphs, with less than others have, or off', async () => {
    const shapes = { three: ['graphs'], basic: ['graphs', 'offered'], windows: ['graphs', 'words'], ssh: ['graphs', 'offered', 'short', 'words'] } as const
    await Promise.all((Object.keys(shapes) as (keyof typeof shapes)[]).flatMap((scene) => [264, 406].map(async (width) => {
      let last: Prefs['last'] = []
      await on(of(scene, {}, { width }), async (page) => {
        await page.locator('.host .plot').first().waitFor()
        await drawn(page)
        last = (await saved(page)).last as Prefs['last']
        const were = new Map(last.flat().map(({ id, shape = 'graphs' }) => [id, shape]))
        assert.deepEqual([...new Set(were.values())].sort(), shapes[scene], scene)
        // How tall each is, but for what was last read of one that is off, and the room for one like it.
        const talls = await page.locator('.host.open').evaluateAll((all, were) => all.map((host) => {
          const room = document.createElement('div')
          Object.assign(room.style, { position: 'absolute', height: `var(--${new Map(were).get((host as HTMLElement).dataset.id!)})` })
          host.append(room)
          const sizes = [host.getBoundingClientRect().height - (host.querySelector('.how + p')?.getBoundingClientRect().height ?? 0), room.getBoundingClientRect().height]
          room.remove()
          return sizes
        }), [...were])
        for (const [host, room] of talls) assert.equal(host, room, `${scene} at ${width}: ${talls.join(' ')}`)
      })
      // There one passes by being off before it is read.
      if (scene === 'ssh') return
      await on(of(scene, { last }, { clock: 'stopped', wait: 1, width, height: 1_060 }), async (page) => {
        const places = (): Promise<number[][]> => placesOf(page, 'main > .card')
        await page.clock.runFor(900)
        const before = await places()
        assert.equal(await page.locator('.host').count(), 0)
        for (let ms = 0; ms < 8_000; ms += 500) {
          await page.clock.runFor(500)
          assert.deepEqual(await places(), before, `${scene} at ${width}, ${ms} ms, ${await page.locator('.host').count()} hosts`)
        }
        assert.deepEqual(await coming(page), [0, 0])
      })
    })))
  })

  test('there is room for each host that is on its way where it was and as tall as it was, in one line or whole, and nothing moves as they come', async () => {
    const last = [[{ id: 'local' }, { id: 'wsl' }], [{ id: 'workstation' }, { id: 'its-windows', hangs: true }], [{ id: 'mac-intel' }], [{ id: 'nas' }]]
    for (const [width, height, line] of [[406, 1_060, 'bars'], [264, 700, 'bars'], [264, 1_060, 'both'], [406, 500, 'both']] as const) {
      const shown = of('computers', { last, turned: ['wsl', 'workstation', 'nas'], line }, { clock: 'stopped', wait: 1, width, height })
      await on(shown, async (page) => {
        const places = (): Promise<number[][]> => placesOf(page, 'main > .card')
        await page.clock.runFor(900)
        const before = await places()
        assert.deepEqual([before.length, await page.locator('.host').count()], [4, 0])
        const seen: number[] = []
        for (let ms = 0; ms < 6_000; ms += 250) {
          await page.clock.runFor(250)
          seen.push(await page.locator('.host').count())
          assert.deepEqual(await places(), before, `${seen.at(-1)} hosts at ${width} x ${height} with ${line}`)
        }
        // The Windows of a WSL is there before it, as this computer is: Orca has nothing to say of either.
        assert.deepEqual([[...new Set(seen)], await coming(page)], [[2, 6], [0, 0]])
      })
    }
  })

  test('the button for all of them folds those that are still on their way too, and opens them', () =>
    on(of('computers', { last: [[{ id: 'local' }, { id: 'wsl' }], [{ id: 'workstation' }, { id: 'its-windows', hangs: true }], [{ id: 'mac-intel' }], [{ id: 'nas' }]] }, { clock: 'stopped', wait: 1 }), async (page) => {
      const rooms = (): Promise<number> => page.locator('.room.line').count()
      await page.clock.runFor(900)
      const press = (name: string): Promise<void> => page.getByRole('button', { name, exact: true }).click()
      await press('Fold all')
      assert.deepEqual([await page.locator('.host').count(), (await saved(page)).turned], [0, ['local', 'wsl', 'workstation', 'mac-intel', 'nas']])
      const folded = await placesOf(page, 'main > .card')
      await press('Open all')
      await press('Fold all')
      for (let ms = 0; ms < 6_000; ms += 500) await page.clock.runFor(500)
      assert.deepEqual([await cards(page), await rooms()], [['LOCAL WSL', 'WORKSTATION ITS-WINDOWS', 'MAC-INTEL', 'NAS'], 0])
      assert.deepEqual(await placesOf(page, 'main > .card'), folded, 'each was as tall as it is')
    }))

  test('one that opens takes its room little by little, with the others where they have to be at each moment, and with less motion at once', async () => {
    for (const calm of [false, true]) {
      await on(of('computers', { turned: ALL }, { calm }), async (page) => {
        /** At each moment, how tall its card is, how far the next one is, and how tall what is under its name is. */
        const moments = await page.evaluate(async () => {
          const card = document.querySelector('.computer')!
          const look = (): number[] => [card.clientHeight, card.nextElementSibling!.getBoundingClientRect().top - card.getBoundingClientRect().bottom, card.querySelector('.how')?.clientHeight ?? 19]
          const all = [look()]
          document.querySelector<HTMLElement>('.host')!.click()
          do {
            all.push(look())
            await new Promise(requestAnimationFrame)
          } while (document.getAnimations().some((animation) => animation.playState === 'running'))
          return [...all, look()]
        })
        assert.ok(moments.every(([, gap, how]) => Math.abs(gap! - 10) < 0.1 && how === 19), moments.join(' '))
        const tall = moments.map(([height]) => height!)
        assert.ok(tall.every((height, i) => !i || height >= tall[i - 1]!) && tall.at(-1)! > tall[0]! + 200, String(tall))
        assert.equal(new Set(tall).size > 2, !calm, String(tall))
        assert.equal(await page.locator('.turning').count(), 0)
      })
    }
  })

  test('the figure of each graph is in its column at any width, however long it is', () =>
    on(of('computers', { turned: ['wsl'] }), async (page) => {
      // What a Mac has in use goes by another name.
      await page.evaluate(() => {
        // Every reading is near the last one, and never over the most there is.
        const full = (values: (number | null)[] | undefined) => values && [...values.slice(0, -1), 104]
        window.fake.change((machines) => machines.map((machine) => ({ ...machine, cpu: { ...machine.cpu, percent: 104 }, history: { ...machine.history, mem: full(machine.history.mem)!, ...(machine.history.ram && { ram: full(machine.history.ram) }), ...(machine.history.gpu && { gpu: full(machine.history.gpu) }) } } as MachineView)))
      })
      await page.waitForFunction(() => [...document.querySelectorAll('.host.open .figure')].every((figure) => figure.textContent!.startsWith('100')))
      for (const width of WIDTHS) {
        await resize(page, width)
        const past = await page.locator('.host.open .top').evaluateAll((all) => all.map((top) => top.scrollWidth - top.clientWidth))
        assert.deepEqual(past.filter((px) => px > 0), [], `at ${width}: ${past}`)
      }
    }))
})

/** The options of the page that is open, as they are read, and whether each one that can be on is. */
const optionsOf = async (page: Page): Promise<string[]> => {
  await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
  return page.locator('.menu button').evaluateAll((all) => all.map((item) => [item.querySelector('.name')!.textContent, item.querySelector('small')?.textContent, item.getAttribute('title') && `(${item.getAttribute('title')})`, item.getAttribute('aria-checked')].filter(Boolean).join(' | ')))
}
/** Has the next request called `name` end so once `window.answer` is called: done, although nobody hears of it in time, or
 *  not; or answered with what there was as it was asked (`old`). */
const holds = (page: Page, how: 'late' | 'silent' | 'refused' | 'old', name = 'fleet.sshWindows'): Promise<void> =>
  page.evaluate(([how, held]) => {
    const { plugin } = window.fake.orca
    const usual = plugin.request
    plugin.request = (name, input, ...rest) => {
      if (name !== held) return usual(name, input, ...rest)
      plugin.request = usual
      const old = how === 'old' && usual(name, input, ...rest)
      return new Promise((resolve, reject) => {
        window.answer = () => {
          if (old) return resolve(old)
          if (how === 'refused') return resolve({ ok: false })
          if (how === 'late') void usual(name, input, ...rest)
          reject(Object.assign(new Error(`${held} timed out after 15000ms`), { code: 'timeout' }))
        }
      })
    }
  }, [how, name] as const)
const alerts = (page: Page): Promise<string[]> => page.getByRole('alert').allInnerTexts()
/** The lines under each host in the settings, and whether each is on. */
const linesOf = (page: Page): Promise<[string, ...string[]][]> =>
  page.locator('[data-layer="section"] .hosts li').evaluateAll((all) => all.map((one) => [(one as HTMLElement).dataset.id!, ...[...one.querySelectorAll('[role=switch]')].map((line) => `${(line as HTMLElement).innerText.replace(/\s+/g, ' ').trim()} ${line.getAttribute('aria-checked')}`)]))

describe('the Windows of a WSL that is read over SSH', { concurrency: AT_ONCE }, () => {
  const COST = 'About 150 MB of its RAM'
  const windowsOf = (id: string | null, more: Shown = {}): Shown => ({ ...at(id), scene: 'windows', ...more })
  const item = (page: Page): Locator => page.getByRole('menuitemcheckbox', { name: /^Show its Windows/ })
  /** What was asked to change, and not what was only tried or looked at. */
  const changed = async (page: Page): Promise<unknown[]> => (await sshAsked(page)).filter(({ name }) => /Windows|save/.test(name)).map(({ input }) => input)
  const too = (page: Page): Locator => setup(page).getByRole('switch', { name: 'Show its Windows too' })
  const isOn = async (page: Page): Promise<boolean> => (await too(page).getAttribute('aria-checked')) === 'true'

  test('is offered with a new host that turns out to be a WSL, off and with what it costs, and comes with it', () =>
    on({ scene: 'three', live: false, ssh: 'wsl' }, async (page) => {
      await add(page)
      await fieldOf(page, 'Address').fill('box.example.org')
      await tryNew(page)
      await setup(page).getByRole('heading', { name: 'It works: box WSL' }).waitFor()
      assert.equal(await seen(setup(page).locator('.said')), `box WSL 4 cores 3.8 GB Windows Show its Windows too ${COST} Add this host`)
      assert.equal(await isOn(page), false)
      const before = await placesOf(page, '[data-layer="setup"] :is(.card, .too, .act)')
      await too(page).click()
      assert.equal(await isOn(page), true)
      assert.deepEqual(await placesOf(page, '[data-layer="setup"] :is(.card, .too, .act)'), before, 'and nothing moves')
      await pressSetup(page, 'Add this host')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual(await changed(page), [{ id: null, alias: 'box.example.org', anyway: false, windows: true }])
      await page.locator('.host.line').waitFor()
      const [added] = (await cards(page)).slice(-1)
      assert.match(added!, /^(ssh-\d+) \1-windows$/i)
      assert.equal(await page.locator('.host.line b').first().innerText(), 'Windows')
    }))

  test('is not asked for unless it is chosen, nor of another one that is written after it', () =>
    on({ scene: 'three', live: false, ssh: 'wsl' }, async (page) => {
      await add(page)
      await fieldOf(page, 'Address').fill('box.example.org')
      await tryNew(page)
      await too(page).click()
      await setup(page).getByRole('button', { name: 'Change how it connects' }).click()
      await fieldOf(page, 'Address').fill('other.example.org')
      await tryNew(page)
      await too(page).waitFor()
      assert.equal(await isOn(page), false)
      await pressSetup(page, 'Add this host')
      await setup(page).waitFor({ state: 'detached' })
      assert.deepEqual(await changed(page), [{ id: null, alias: 'other.example.org', anyway: false }])
    }))

  test('stays chosen when the same one has to be tested again, and is offered of a paired one too', () =>
    on({ ...at('linux-amd'), scene: 'three', ssh: 'wsl' }, async (page) => {
      await connect(page)
      await tryName(page)
      await too(page).click()
      await answers(page, 'fleet.saveSsh', { ok: false, why: 'untested' })
      await pressSetup(page, 'Save')
      await setup(page).getByText('Test it again before saving it.').waitFor()
      await pressSetup(page, 'Test it again')
      await too(page).waitFor()
      assert.equal(await isOn(page), true)
    }))

  test('is not offered of one that is read already, nor when it is there by itself', async () => {
    const offered = async (page: Page): Promise<number> => {
      await setup(page).getByRole('heading', { name: /^It works/ }).waitFor()
      return too(page).count()
    }
    await on(windowsOf('wsl-alone'), async (page) => {
      await openSetup(page)
      await pressSetup(page, 'Change how it connects')
      await showTab(page, 'From SSH config')
      await tryName(page)
      assert.equal(await offered(page), 0, 'its page has it')
    })
    await on({ ...at('wsl'), scene: 'three' }, async (page) => {
      await openSetup(page)
      await fieldOf(page, 'Address').fill('box.example.org')
      await tryNew(page)
      assert.equal(await offered(page), 0, 'this computer is that Windows')
    })
  })

  test('is turned on among the options of its WSL, where it is taken out too', () =>
    on(windowsOf('wsl-alone'), async (page) => {
      const wanted = (on: boolean): string[] => ['Rename', 'Pause', 'SSH connection', `Show its Windows | (${COST}) | ${on}`, 'Settings']
      assert.deepEqual(await optionsOf(page), wanted(false))
      assert.equal(await item(page).locator('.icon.check').count(), 0)
      await item(page).click()
      const link = page.locator('[data-layer="page"] .link', { hasText: 'Its Windows' })
      await link.waitFor()
      assert.deepEqual(await optionsOf(page), wanted(true))
      assert.equal(await item(page).locator('.icon.check').count(), 1, 'its tick, beside what it is')
      await page.keyboard.press('Escape')
      // The way there, and back.
      await link.click()
      await page.locator('h1', { hasText: 'Windows' }).waitFor()
      assert.deepEqual(await optionsOf(page), ['Rename', 'Pause', 'Settings'], 'it has no connection of its own')
      await page.keyboard.press('Escape')
      assert.match(await page.locator('[data-layer="page"] header p').innerText(), /Read from build-wsl/)
      await page.locator('[data-layer="page"] .link', { hasText: 'Its WSL' }).click()
      await page.locator('h1', { hasText: 'build-wsl' }).waitFor()
      await optionsOf(page)
      await item(page).click()
      await link.waitFor({ state: 'detached' })
      assert.deepEqual(await changed(page), [{ id: 'wsl-alone', on: true }, { id: 'wsl-alone', on: false }])
      await page.keyboard.press('Escape')
      assert.equal((await cards(page)).at(-1), 'wsl-alone')
    }))

  test('one that is not kept says so where the state of its WSL is, until its options are opened again', () =>
    on(windowsOf('wsl-alone', { refuses: true }), async (page) => {
      await optionsOf(page)
      const says = page.locator('[data-layer="page"] .names p')
      const before = await placesOf(page, '[data-layer="page"] :is(h1, .card)')
      await item(page).click()
      await page.getByRole('alert').waitFor()
      assert.equal(await says.innerText(), 'Orca did not save it')
      assert.deepEqual(await placesOf(page, '[data-layer="page"] :is(h1, .card)'), before, 'and nothing moves')
      assert.deepEqual((await optionsOf(page))[3], `Show its Windows | (${COST}) | false`)
      assert.doesNotMatch(await says.innerText(), /Orca/)
    }))


  test('one whose answer does not come in time is not said to be lost: only that Orca has not answered, until it is seen to be there', () =>
    on(windowsOf('wsl-alone', { clock: true }), async (page) => {
      await holds(page, 'silent')
      await optionsOf(page)
      await item(page).click()
      await page.evaluate(() => window.answer())
      await page.getByRole('alert').waitFor()
      assert.deepEqual(await alerts(page), ['Orca did not answer'])
      await page.evaluate(() => window.fake.change((all) => all.map((one) => (one.id === 'wsl-alone' ? { ...one, ssh: { ...one.ssh!, windows: 'its' } } : one))))
      await page.getByRole('alert').waitFor({ state: 'detached' })
      await holds(page, 'late')
      await optionsOf(page)
      await item(page).click()
      await page.evaluate(() => window.answer())
      await later(page)
      assert.deepEqual([await alerts(page), (await optionsOf(page))[3]], [[], `Show its Windows | (${COST}) | false`])
    }))

  test('what comes of one press is not said once another has done it', () =>
    on(windowsOf('wsl-alone', { clock: true }), async (page) => {
      await holds(page, 'refused')
      // Asked for, taken out and asked for again, each once the one before is answered to: the first of them is what fails.
      for (const on of [false, true, false]) {
        assert.equal((await optionsOf(page))[3], `Show its Windows | (${COST}) | ${on}`)
        await item(page).click()
        await drawn(page)
      }
      await page.evaluate(() => window.answer())
      await later(page)
      assert.deepEqual([await alerts(page), (await optionsOf(page))[3]], [[], `Show its Windows | (${COST}) | true`])
    }))

  test('one that fails while its options are open again is said too', () =>
    on(windowsOf('wsl-alone', { clock: true }), async (page) => {
      await holds(page, 'refused')
      await optionsOf(page)
      await item(page).click()
      await optionsOf(page)
      await page.evaluate(() => window.answer())
      await page.getByRole('alert').waitFor()
      assert.deepEqual(await alerts(page), ['Orca did not save it'])
    }))

  /** The line under a WSL in the settings. */
  const line = (page: Page, id: string): Locator => page.locator(`[data-layer="section"] .hosts li[data-id="${id}"]`).getByRole('switch')

  test('is turned on and taken out in the settings too, in a line under its WSL that says the same as the option of its page', () =>
    on({ scene: 'windows', live: false }, async (page) => {
      await pressSettings(page, 'Hosts')
      assert.deepEqual(await linesOf(page), [
        ['local'], ['wsl', 'Its Windows It is this computer true'], ['workstation', 'Its Windows true'], ['closed', 'Its Windows WSL cannot start it true'], ['locked', 'Its Windows Access denied true'], ['wsl-alone', 'Its Windows false']
      ], 'and none is one more host there')
      const own = line(page, 'wsl-alone')
      assert.deepEqual([await own.getAttribute('aria-label'), await own.getAttribute('title')], ['Show the Windows of build-wsl', COST])
      const before = await placesOf(page, '[data-layer="section"] .hosts :is(li, b, .pen, [role=switch])')
      // Pressed anywhere in it, and with the keyboard.
      await own.click({ position: { x: 90, y: 16 } })
      await page.waitForFunction(() => window.fake.requests.some(({ name }) => name === 'fleet.sshWindows'))
      assert.deepEqual([await own.getAttribute('aria-checked'), await hasFocus(own), await placesOf(page, '[data-layer="section"] .hosts :is(li, b, .pen, [role=switch])')], ['true', true, before])
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      assert.ok((await cards(page)).includes('wsl-alone WSL-ALONE-WINDOWS'), String(await cards(page)))
      await page.locator('.host[data-id="wsl-alone"] .who').click()
      assert.equal((await optionsOf(page))[3], `Show its Windows | (${COST}) | true`)
      // And from there it is the same in the settings.
      await item(page).click()
      await page.locator('[data-layer="page"] .link').waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      await pressSettings(page, 'Hosts')
      assert.equal(await own.getAttribute('aria-checked'), 'false')
      await own.press('Space')
      await own.press('Space')
      assert.equal(await own.getAttribute('aria-checked'), 'false')
      await page.waitForFunction(() => window.fake.requests.filter(({ name }) => name === 'fleet.sshWindows').length === 4)
      assert.deepEqual(await changed(page), [true, false, true, false].map((on) => ({ id: 'wsl-alone', on })))
    }))

  test('there is no line where there is nothing to choose: under a Mac, a Linux that is no WSL, or a host with the plugin', async () => {
    for (const scene of ['ssh', 'three'] as const) {
      await on({ scene, live: false }, async (page) => {
        await pressSettings(page, 'Hosts')
        assert.deepEqual((await linesOf(page)).filter(([, ...lines]) => lines.length), [], scene)
      })
    }
  })

  test('that line is so at once and, when Orca does not save it, as it was, which is said under it, without losing the focus', () =>
    on({ scene: 'windows', live: false, clock: true }, async (page) => {
      await pressSettings(page, 'Hosts')
      await holds(page, 'refused')
      const own = line(page, 'wsl-alone')
      await own.press('Space')
      await drawn(page)
      const refused = page.locator('[data-layer="section"] .hosts li[data-id="wsl-alone"]').getByText('Orca did not save it. Try again in a moment.')
      assert.deepEqual([await own.getAttribute('aria-checked'), await refused.count()], ['true', 0])
      await page.evaluate(() => window.answer())
      await refused.waitFor()
      assert.deepEqual([await own.getAttribute('aria-checked'), await hasFocus(own)], ['false', true])
      await own.press('Space')
      await refused.waitFor({ state: 'detached' })
      await later(page)
      assert.deepEqual([await own.getAttribute('aria-checked'), await hasFocus(own)], ['true', true])
      // Of one that is there by itself too there is no more to choose once it is taken out: its host has the focus.
      await line(page, 'wsl').press('Space')
      await line(page, 'wsl').waitFor({ state: 'detached' })
      assert.equal(await focused(page), 'Rename desk-wsl')
    }))

  test('what comes of one press of that line is not said once it is as was chosen after it, and one that is not answered in time is not said to be lost', () =>
    on({ scene: 'windows', live: false, clock: true }, async (page) => {
      await pressSettings(page, 'Hosts')
      const [own, about] = [line(page, 'wsl-alone'), page.locator('[data-layer="section"] .hosts li[data-id="wsl-alone"] .about')]
      await holds(page, 'refused')
      for (let i = 0; i < 2; i += 1) await own.press('Space')
      await page.evaluate(() => window.answer())
      await later(page)
      assert.deepEqual([await own.getAttribute('aria-checked'), await about.count()], ['false', 0])
      await holds(page, 'silent')
      await own.press('Space')
      await page.evaluate(() => window.answer())
      await about.waitFor()
      assert.deepEqual([await own.getAttribute('aria-checked'), await about.innerText()], ['false', 'Orca did not answer'])
      // One can be wanted back at once also if its WSL has not been read since Orca started.
      const unread = line(page, 'locked')
      await holds(page, 'late')
      for (let i = 0; i < 2; i += 1) await unread.press('Space')
      await page.evaluate(() => window.answer())
      await later(page)
      assert.equal(await unread.getAttribute('aria-checked'), 'true')
    }))

  test('that line fits at any width, and takes no room from the name of its host', () =>
    on({ scene: 'windows', live: false, css: FONT }, async (page) => {
      await pressSettings(page, 'Hosts')
      const names = (): Promise<number[]> => page.locator('[data-layer="section"] .hosts b').evaluateAll((all) => all.map((one) => one.clientWidth))
      for (const width of [...WIDTHS, 260]) {
        await resize(page, width)
        assert.deepEqual(await cut(page, '[data-layer="section"] .hosts [role=switch] .cut'), [], String(width))
        assert.equal(await page.locator('[data-layer="section"] .hosts [role=switch]').evaluateAll((all) => all.some((one) => one.scrollWidth > one.clientWidth)), false, String(width))
        const with_ = await names()
        await page.addStyleTag({ content: '.companion { display: none }' }).then((tag) => tag.evaluate(() => undefined))
        assert.deepEqual(await names(), with_, String(width))
        await page.evaluate(() => [...document.querySelectorAll('style')].at(-1)!.remove())
      }
    }))

  test('while the readings are paused the option says how it is too, and what is taken out is not there', () =>
    on(windowsOf('workstation'), async (page) => {
      await pause(page)
      const press = async (on: boolean): Promise<void> => {
        await optionsOf(page)
        await item(page).click()
        await drawn(page)
        assert.equal((await optionsOf(page))[3], `Show its Windows | (${COST}) | ${on}`)
        await page.keyboard.press('Escape')
      }
      await press(false)
      await press(true)
      assert.deepEqual(await changed(page), [false, true].map((on) => ({ id: 'workstation', on })))
      // And as they go on, before the worker has said anything of it.
      await answers(page, 'fleet.sshWindows', { ok: true })
      await press(false)
      await answers(page, 'fleet.snapshot', 'never')
      await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'Resume' }).click()
      await drawn(page)
      assert.equal((await optionsOf(page))[3], `Show its Windows | (${COST}) | false`)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      assert.ok(!(await cards(page)).some((card) => /its-windows/i.test(card)))
    }))

  test('it can be taken out though its WSL has not been read since Orca started', () =>
    on(windowsOf('locked'), async (page) => {
      assert.deepEqual((await optionsOf(page)).at(-2), `Show its Windows | Access denied | (${COST}) | true`)
      await item(page).click()
      await page.locator('[data-layer="page"] .link').waitFor({ state: 'detached' })
      await page.keyboard.press('Escape')
      assert.ok((await cards(page)).includes('locked'))
    }))

  test('one that is in the fleet by itself is shown once, and the option of its WSL says which it is', () =>
    on(windowsOf(null), async (page) => {
      assert.deepEqual(await cards(page), ['local wsl', 'workstation ITS-WINDOWS', 'closed CLOSED-WINDOWS', 'locked LOCKED-WINDOWS', 'wsl-alone'])
      await press(page, 'Open desk-wsl')
      assert.equal((await optionsOf(page))[3], 'Show its Windows | It is this computer | true')
    }))

  test('why it cannot be read is said in its line and on its page, and its WSL goes on as it was', () =>
    on(windowsOf(null, { clock: 'stopped' }), async (page) => {
      const its = page.locator('.host[data-id="closed-windows"]')
      assert.equal(await its.locator('.said').innerText(), 'WSL cannot start it')
      assert.equal(await its.getByRole('img', { name: 'Windows' }).count(), 1, 'what it is, though nothing of it has been read')
      assert.equal(await graph(page, 'closed', 'cpu').count(), 1)
      assert.equal(await page.locator('.host[data-id="closed"] .red').count(), 0)
      await its.locator('.fold').click()
      await its.locator('.how').click()
      const problem = page.locator('[data-layer="page"] .said')
      assert.deepEqual([await problem.getByRole('heading').innerText(), await problem.getByRole('button').allInnerTexts()], ['WSL cannot start it', ['Try again now']], 'how its WSL connects has nothing to do with it')
      assert.match(await seen(problem), /\[interop\]/)
      await fits(page, 'page')
    }))

  test('one that waits for its WSL says what is wrong with that, and leads to it', () =>
    on(windowsOf('locked-windows'), async (page) => {
      const problem = page.locator('[data-layer="page"] .said')
      assert.equal(await problem.getByRole('heading').innerText(), 'Access denied')
      await problem.getByRole('button', { name: 'SSH connection' }).click()
      await setup(page).getByRole('heading', { level: 1, name: 'lab-wsl' }).waitFor()
    }))

  for (const id of ['workstation', 'its-windows'])
    test(`nothing is cut on the page of ${id}, nor in its options, at any width`, () =>
      on(windowsOf(id, { css: FONT }), async (page) => {
        await optionsOf(page)
        for (const width of WIDTHS) {
          await resize(page, width)
          assert.equal(await page.locator('.menu').evaluate((menu) => menu.getBoundingClientRect().left < 0 || menu.getBoundingClientRect().right > innerWidth), false, `at ${width}`)
          assert.deepEqual([await cut(page, '.menu .cut'), await cut(page, '[data-layer="page"] .link .cut')], [[], []], `at ${width}`)
        }
      }))
})

describe('the WSLs of this Windows', { concurrency: AT_ONCE }, () => {
  const WHY = 'FleetStats never turns it on, and it can still turn itself off'
  const OFF = 'FleetStats never turns it on. It is read again once you use it.'
  const wslsOf = (wsls: Shown['wsls'], more: Shown = {}): Shown => ({ scene: 'wsls', wsls, live: false, ...more })
  /** The same with the page of a host open. */
  const pageOf = (id: string, wsls: Shown['wsls'], more: Shown = {}): Shown => ({ ...at(id), ...wslsOf(wsls), ...more })
  /** Its line under this computer in the settings. */
  const line = (page: Page, name: string): Locator => page.locator('[data-layer="section"]').getByRole('switch', { name: `Show ${name}, a WSL of Windows` })
  const isOn = (one: Locator): Promise<string | null> => one.getAttribute('aria-checked')
  /** Among the options of the page of this computer. */
  const item = (page: Page, name: string): Locator => page.getByRole('menuitemcheckbox', { name: `Show its WSL: ${name}` })
  const own = async (page: Page): Promise<string[]> => (await linesOf(page)).find(([id]) => id === 'local')!.slice(1)
  /** How many times something was asked, and what was asked to change. */
  const asks = (page: Page): Promise<number> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.wsls').length)
  /** Once that has been asked so many times. */
  const requested = (page: Page, name: 'fleet.wsls' | 'fleet.setWsl', times = 1): Promise<unknown> =>
    page.waitForFunction(([name, times]) => window.fake.requests.filter((one) => one.name === name).length >= times, [name, times] as const)
  const changed = (page: Page): Promise<unknown[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.setWsl').map(({ input }) => input))
  /** Once Windows has said which there are: each is a line as soon as it does. */
  const come = (page: Page, count: number): Promise<unknown> => page.waitForFunction((count) => document.querySelectorAll('[data-layer="section"] .companion').length === count, count)
  const [UBUNTU, DEBIAN] = DISTROS

  test('each is a line under this computer: the ones that are on, off until somebody chooses them, and those chosen, on', async () => {
    const seenIn = (wsls: Shown['wsls'], ...wanted: string[]) => on(wslsOf(wsls), async (page) => {
      await pressSettings(page, 'Hosts')
      await come(page, wanted.length)
      assert.deepEqual(await own(page), wanted, String(wsls))
    })
    await seenIn(['read', 'free'], 'Its WSL: Ubuntu true', 'Its WSL: Debian false')
    await seenIn(['twin', 'broken'], 'Its WSL: Debian It does not answer true', 'Its WSL: Ubuntu It is desk-ubuntu true')
  })

  test('one that is in the list by itself is not there twice, and none is one more host of the list', () =>
    on(wslsOf(['paired', 'read']), async (page) => {
      await pressSettings(page, 'Hosts')
      await requested(page, 'fleet.wsls')
      await drawn(page)
      assert.deepEqual(await linesOf(page), [['local', 'Its WSL: Debian true'], ['ubuntu-paired']])
    }))

  test('it is turned on and off there and in the menu of the page of this computer, and each says what the other did', () =>
    on(wslsOf(['closed', 'free']), async (page) => {
      await pressSettings(page, 'Hosts')
      const debian = line(page, 'Debian')
      assert.deepEqual([await isOn(debian), await debian.getAttribute('title')], ['false', WHY])
      const before = await placesOf(page, '[data-layer="section"] :is(li, .pen, [role=switch], .act)')
      await debian.press('Space')
      await requested(page, 'fleet.setWsl')
      assert.deepEqual([await isOn(debian), await hasFocus(debian), await placesOf(page, '[data-layer="section"] :is(li, .pen, [role=switch], .act)')], ['true', true, before])
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      await page.locator('.host[data-id="debian"]').waitFor()
      await press(page, 'Open Windows')
      assert.deepEqual(await optionsOf(page), ['Rename', 'Pause', 'Settings', `Show its WSL: Debian | (${WHY}) | true`], 'after the rest, for nothing to move when they come')
      await item(page, 'Debian').click()
      await requested(page, 'fleet.setWsl', 2)
      assert.equal((await optionsOf(page)).at(-1), `Show its WSL: Debian | (${WHY}) | false`)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      assert.deepEqual(await cards(page), ['local'])
      await pressSettings(page, 'Hosts')
      assert.equal(await isOn(debian), 'false')
      assert.deepEqual(await changed(page), [{ distro: DEBIAN, on: true }, { distro: DEBIAN, on: false }])
    }))

  test('those that were chosen are there before Windows has said anything, and can be taken out though it never does', () =>
    on(wslsOf(['off', 'free']), async (page) => {
      await answers(page, 'fleet.wsls', 'never')
      await pressSettings(page, 'Hosts')
      assert.deepEqual(await own(page), ['Its WSL: Ubuntu Off true'])
      await line(page, 'Ubuntu').click()
      await line(page, 'Ubuntu').waitFor({ state: 'detached' })
      assert.deepEqual([await changed(page), await focused(page)], [[{ distro: UBUNTU, on: false }], 'Rename Windows'])
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      assert.deepEqual(await cards(page), ['local'])
    }))

  test('one that is off can be taken out and, while that is on screen, put back; after that it is not offered until it is on', () =>
    on(wslsOf(['off', 'closed'], { clock: true }), async (page) => {
      await pressSettings(page, 'Hosts')
      const ubuntu = line(page, 'Ubuntu')
      await requested(page, 'fleet.wsls')
      await ubuntu.press('Space')
      // Asked again meanwhile, Windows says that it is off.
      for (let i = 0; i < 6; i += 1) await later(page)
      assert.deepEqual([await isOn(ubuntu), await hasFocus(ubuntu)], ['false', true])
      await ubuntu.press('Space')
      await later(page)
      assert.deepEqual(await own(page), ['Its WSL: Ubuntu Off true'])
      await ubuntu.press('Space')
      await later(page)
      await page.keyboard.press('Escape')
      await openSection(page, 'Hosts')
      await later(page)
      assert.deepEqual(await own(page), [])
      await page.evaluate(() => window.fake.tell((told) => ({ distros: told.distros.map((one) => ({ ...one, running: true })) })))
      for (let i = 0; i < 6; i += 1) await later(page)
      assert.deepEqual(await own(page), ['Its WSL: Debian false', 'Its WSL: Ubuntu false'], 'as it is opened')
    }))

  test('one that is not in Windows any more is taken out for good, there and on its page', async () => {
    await on(wslsOf(['gone', 'closed']), async (page) => {
      await pressSettings(page, 'Hosts')
      await line(page, 'Ubuntu').press('Space')
      await line(page, 'Ubuntu').waitFor({ state: 'detached' })
      assert.equal(await focused(page), 'Rename Windows')
    })
    await on(pageOf('ubuntu', ['gone', 'closed']), async (page) => {
      const problem = page.locator('[data-layer="page"] .said')
      assert.deepEqual([await problem.getByRole('heading').innerText(), await problem.getByRole('button').allInnerTexts()], ['No longer in Windows', ['Take it out']])
      // When that could not be done it says so, each time, and is there to be tried again.
      for (const [how, says] of [['refused', 'It could not be done. Try again in a moment.'], ['silent', 'Orca did not answer']] as const) {
        await holds(page, how, 'fleet.setWsl')
        await problem.getByRole('button').click()
        await drawn(page)
        assert.deepEqual([await problem.getByRole('button').isDisabled(), await alerts(page)], [true, []], how)
        await page.evaluate(() => window.answer())
        await page.getByRole('alert').waitFor()
        assert.deepEqual([await alerts(page), await problem.getByRole('button').isDisabled()], [[says], false], how)
      }
      await problem.getByRole('button').click()
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      assert.deepEqual(await cards(page), ['local'])
    })
  })

  test('that line is so at once and, when it could not be done, as it was, which is said under it without losing the focus', () =>
    on(wslsOf(['closed', 'free'], { clock: true }), async (page) => {
      await pressSettings(page, 'Hosts')
      const debian = line(page, 'Debian')
      const about = page.locator('[data-layer="section"] .companion .about')
      for (const [how, says] of [['refused', 'It could not be done. Try again in a moment.'], ['silent', 'Orca did not answer']] as const) {
        await holds(page, how, 'fleet.setWsl')
        await debian.press('Space')
        await drawn(page)
        assert.deepEqual([await isOn(debian), await about.count()], ['true', 0], how)
        await page.evaluate(() => window.answer())
        await about.waitFor()
        assert.deepEqual([await isOn(debian), await about.innerText(), await hasFocus(debian)], ['false', says, true], how)
      }
      for (const on of ['true', 'false']) {
        await debian.press('Space')
        await later(page)
        assert.deepEqual([await isOn(debian), await about.count()], [on, 0])
      }
      await answers(page, 'fleet.setWsl', { ok: false, why: 'full' })
      await debian.press('Space')
      await page.getByText('No room for more hosts. Remove one first.').waitFor()
      assert.equal(await isOn(debian), 'false')
      // There is nothing to try again.
      await answers(page, 'fleet.setWsl', { ok: false, why: 'gone' })
      await debian.press('Space')
      await page.waitForFunction(() => document.querySelector('[data-layer="section"] .companion .about')?.textContent === 'No longer in Windows')
      assert.equal(await isOn(debian), 'false')
    }))

  test('and what Windows had said before does not undo it', () =>
    on(wslsOf(['closed', 'free'], { clock: true }), async (page) => {
      await pressSettings(page, 'Hosts')
      const debian = line(page, 'Debian')
      await debian.waitFor()
      // No host comes of it for now.
      await answers(page, 'fleet.setWsl', { ok: true, id: 'ssh-7' })
      // It is asked again, and answers with what there was once Debian has been chosen.
      await holds(page, 'old', 'fleet.wsls')
      const before = await asks(page)
      while ((await asks(page)) === before) await later(page)
      await debian.press('Space')
      await later(page)
      await page.evaluate(() => window.answer())
      await later(page)
      assert.equal(await isOn(debian), 'true')
    }))

  test('in the menu, one that is not kept says so where the state of this computer is, until it is opened again', () =>
    on(pageOf('local', ['off', 'free'], { refuses: true }), async (page) => {
      assert.deepEqual((await optionsOf(page)).slice(3), [`Show its WSL: Ubuntu | Off | (${OFF}) | true`, `Show its WSL: Debian | (${WHY}) | false`])
      await item(page, 'Ubuntu').click()
      await page.getByRole('alert').waitFor()
      assert.deepEqual(await alerts(page), ['It could not be done. Try again in a moment.'])
      await item(page, 'Debian').waitFor({ state: 'detached' })
      assert.equal((await optionsOf(page))[3], `Show its WSL: Ubuntu | Off | (${OFF}) | true`)
      assert.deepEqual(await alerts(page), [])
    }))

  test('in the menu nothing moves for one that comes, and a key does what is seen', () =>
    on(pageOf('local', ['read', 'free']), async (page) => {
      await answers(page, 'fleet.wsls', 'late')
      await optionsOf(page)
      const names = (): Promise<string[]> => page.locator('.menu .name').allInnerTexts()
      assert.equal((await names()).at(-1), 'Show its WSL: Ubuntu')
      await page.keyboard.press('ArrowUp')
      assert.ok(await hasFocus(item(page, 'Ubuntu')))
      const before = await placesOf(page, '.menu button')
      await page.evaluate(() => window.answer())
      await item(page, 'Debian').waitFor()
      assert.deepEqual([(await names()).slice(-2), await hasFocus(item(page, 'Ubuntu')), (await placesOf(page, '.menu button')).slice(0, before.length)], [['Show its WSL: Ubuntu', 'Show its WSL: Debian'], true, before])
      await page.keyboard.press('Enter')
      await requested(page, 'fleet.setWsl')
      assert.deepEqual(await changed(page), [{ distro: UBUNTU, on: false }])
    }))

  test('nor for one that goes: the focus stays on what it was on or, when it was on that one, in the menu', () =>
    on(pageOf('local', ['free', 'free'], { clock: true }), async (page) => {
      const isOnNow = (...on: string[]): Promise<void> => page.evaluate((on) => window.fake.tell((told) => ({ distros: told.distros.map((one) => ({ ...one, running: on.includes(one.name) })) })), on)
      await optionsOf(page)
      await item(page, 'Ubuntu').focus()
      await isOnNow('Ubuntu')
      while (await item(page, 'Debian').count()) await later(page)
      assert.ok(await hasFocus(item(page, 'Ubuntu')))
      await isOnNow()
      while (await item(page, 'Ubuntu').count()) await later(page)
      assert.equal(await focused(page), 'Options')
      // The keys go on being for the menu, and Escape closes that and not the page.
      await page.keyboard.press('ArrowDown')
      assert.equal(await page.locator('.menu button').first().evaluate((one) => one === document.activeElement), true)
      await page.keyboard.press('Escape')
      assert.deepEqual([await page.locator('.menu').count(), await layers(page)], [0, ['page']])
    }))

  test('in the settings none moves for being turned on or off either', () =>
    on(wslsOf(['read', 'free'], { clock: true }), async (page) => {
      await pressSettings(page, 'Hosts')
      await come(page, 2)
      for (const [name, states] of [['Debian', ['true', 'true']], ['Ubuntu', ['false', 'true']], ['Debian', ['false', 'false']], ['Ubuntu', ['true', 'false']]] as const) {
        await line(page, name).press('Space')
        for (let i = 0; i < 6; i += 1) await later(page)
        assert.deepEqual([await own(page), await hasFocus(line(page, name))], [[`Its WSL: Ubuntu ${states[0]}`, `Its WSL: Debian ${states[1]}`], true], name)
      }
    }))

  test('those that were offered stay while Windows does not say which are on, and so does the focus', async () => {
    const without = { distros: DISTROS.map((distro, i) => ({ distro, name: ['Ubuntu', 'Debian'][i]! })) }
    for (const how of ['never', { problem: 'broken', distros: [] }, { problem: 'broken', ...without }, { problem: 'wsl-forbidden', ...without }] as const) {
      await on(wslsOf(['read', 'free'], { clock: true }), async (page) => {
        await pressSettings(page, 'Hosts')
        await come(page, 2)
        // One that has just been taken out, which is there for that to be undone.
        await line(page, 'Ubuntu').press('Space')
        await answers(page, 'fleet.wsls', how)
        for (let i = 0; i < 12; i += 1) await later(page)
        assert.deepEqual([await own(page), await hasFocus(line(page, 'Ubuntu'))], [['Its WSL: Ubuntu false', 'Its WSL: Debian false'], true], JSON.stringify(how))
      })
    }
  })

  test('they are asked for with the readings paused too, but not while the panel is hidden', () =>
    on(wslsOf(['closed', 'free'], { clock: true }), async (page) => {
      await pause(page)
      assert.equal(await asks(page), 0)
      await pressSettings(page, 'Hosts')
      await line(page, 'Debian').waitFor()
      const first = await asks(page)
      for (let i = 0; i < 6; i += 1) await later(page)
      assert.ok((await asks(page)) > first, 'now and again')
      await line(page, 'Debian').press('Space')
      await requested(page, 'fleet.setWsl')
      for (let i = 0; i < 6; i += 1) await later(page)
      assert.equal(await isOn(line(page, 'Debian')), 'true')
      await become(page, 'hidden')
      const hidden = await asks(page)
      for (let i = 0; i < 12; i += 1) await later(page)
      assert.equal(await asks(page), hidden)
    }))

  test('a screen reader hears how each one is, and what there is to know of it', async () => {
    const said = (one: Locator): Promise<string | undefined> => one.evaluate((one) => document.getElementById(one.getAttribute('aria-describedby') ?? '')?.textContent ?? undefined)
    for (const [is, words] of [
      ['read', WHY], ['off', `Off. ${OFF}`], ['unused', 'Not in use. Nobody is using it, so FleetStats leaves it alone, for it to turn itself off.'], ['twin', 'It is desk-ubuntu'],
      ['gone', 'No longer in Windows'], ['forbidden', 'WSL is not allowed here'], ['no-interop', 'No Windows programs'], ['broken', 'It does not answer']
    ] as const) {
      await on(wslsOf([is, 'closed']), async (page) => {
        await pressSettings(page, 'Hosts')
        assert.equal(await said(line(page, 'Ubuntu')), words, is)
      })
    }
  })

  test('it is asked which there are only while that is on screen, and never on a computer without Windows', async () => {
    await on({ scene: 'three', live: false, clock: true }, async (page) => {
      const wait = async (seconds: number): Promise<number> => {
        for (let i = 0; i < seconds; i += 1) await later(page)
        return asks(page)
      }
      assert.equal(await wait(6), 0)
      await pressSettings(page)
      assert.equal(await wait(6), 0, 'nor with the settings open')
      await openSection(page, 'Hosts')
      const first = await wait(6)
      assert.ok(first >= 2, `now and again: ${first}`)
      assert.deepEqual(await own(page), [], 'there is no WSL')
      for (let i = 0; i < 2; i += 1) await page.keyboard.press('Escape')
      const closed = await wait(0)
      assert.equal(await wait(7), closed)
      await press(page, 'Open Windows')
      assert.equal(await wait(6), closed)
      assert.deepEqual(await optionsOf(page), ['Rename', 'Pause', 'Settings'])
      assert.ok((await wait(6)) > closed)
      await page.keyboard.press('Escape')
      const after = await wait(0)
      await page.keyboard.press('Escape')
      await press(page, 'Open render-box')
      await optionsOf(page)
      assert.equal(await wait(6), after, 'nor for another host')
    })
    for (const scene of ['one', 'linux'] as const) await on({ scene, live: false, clock: true }, async (page) => {
      const isWindows = scene === 'linux'
      await pressSettings(page, 'Hosts')
      await later(page)
      assert.equal((await asks(page)) > 0, isWindows, scene)
      assert.deepEqual((await linesOf(page)).filter(([, ...lines]) => lines.length), [])
    })
  })

  test('it hangs from this Windows in one line, and the GPU is only of that one', () =>
    on(wslsOf(['read', 'off'], { clock: 'stopped' }), async (page) => {
      assert.deepEqual(await cards(page), ['local UBUNTU DEBIAN'])
      const parts = (id: string): Promise<(string | null)[]> => page.locator(`.host[data-id="${id}"] [data-part]`).evaluateAll((all) => [...new Set(all.map((one) => (one as HTMLElement).dataset.part!))])
      assert.ok((await parts('local')).includes('gpu'))
      assert.ok(!(await parts('ubuntu')).includes('gpu'))
      const before = await parts('local')
      await page.locator('.host[data-id="ubuntu"] .fold').click()
      assert.deepEqual([await cards(page), (await parts('ubuntu')).includes('gpu'), await parts('local')], [['local ubuntu DEBIAN'], false, before])
      assert.equal(await page.locator('.host[data-id="ubuntu"] .tag').innerText(), 'WSL on Windows')
      assert.equal(await page.getByRole('region', { name: 'Debian, same computer as Windows' }).count(), 1)
    }))

  test('one that is off, or that nobody is using, says so in its line and on its page, with nothing red', async () => {
    for (const [is, word, why, buttons] of [['off', 'Off', OFF, 0], ['unused', 'Not in use', 'Nobody is using it, so FleetStats leaves it alone, for it to turn itself off.', 1]] as const) {
      await on(wslsOf([is, 'closed']), async (page) => {
        const ubuntu = page.locator('.host[data-id="ubuntu"]')
        assert.deepEqual([await ubuntu.locator('.said').innerText(), await ubuntu.locator('.said > span').getAttribute('title'), await ubuntu.locator('.red').count()], [word, `${word}. ${why}`, 0])
        assert.match((await ubuntu.locator('.fold').getAttribute('aria-label'))!, new RegExp(`: ${word}$`))
        await ubuntu.locator('.fold').click()
        await ubuntu.locator('.how').click()
        const open = page.locator('[data-layer="page"]')
        assert.match(await open.locator('.names p').innerText(), new RegExp(`^${word}`))
        assert.deepEqual([await open.getByText(why).count() > 0, await open.locator('.said').count(), await open.getByRole('button', { name: 'Try again now' }).count(), await open.locator('.red').count()], [true, 0, buttons, 0])
        await fits(page, 'page')
      })
    }
  })

  test('what is wrong with one is said on its page, with what to do, and nothing of it is cut at any width', async () => {
    for (const [is, title, says] of [['forbidden', 'WSL is not allowed here', /Whoever manages this computer/], ['no-interop', 'No Windows programs', /write enabled=true/], ['broken', 'It does not answer', /too busy/]] as const) {
      await on(pageOf('ubuntu', [is, 'closed'], { css: FONT }), async (page) => {
        const problem = page.locator('[data-layer="page"] .said')
        assert.deepEqual([await problem.getByRole('heading').innerText(), await problem.getByRole('button').allInnerTexts()], [title, ['Try again now']])
        assert.match(await seen(problem), says)
        await fits(page, 'page')
      })
    }
  })

  test('one that looks the same as a paired one is asked about, and once said is that one, read from here', () =>
    on(pageOf('ubuntu', ['like', 'closed']), async (page) => {
      const doubt = page.locator('[data-layer="page"] .said')
      assert.equal(await doubt.getByRole('heading').innerText(), 'It may be desk-ubuntu')
      await doubt.getByRole('button', { name: 'They are the same one' }).click()
      await page.locator('[data-layer="page"] h1', { hasText: 'desk-ubuntu' }).waitFor()
      await doubt.waitFor({ state: 'detached' })
      assert.ok(!(await optionsOf(page)).includes('SSH connection'), 'it needs none')
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      assert.deepEqual(await cards(page), ['local ubuntu-paired'])
      await pressSettings(page, 'Hosts')
      assert.deepEqual(await linesOf(page), [['local', 'Its WSL: Ubuntu It is desk-ubuntu true'], ['ubuntu-paired']])
    }))

  test('while the readings are paused one that is taken out goes from the overview too', () =>
    on(pageOf('local', ['read', 'closed']), async (page) => {
      await pause(page)
      await optionsOf(page)
      await item(page, 'Ubuntu').click()
      await requested(page, 'fleet.setWsl')
      await drawn(page)
      await page.keyboard.press('Escape')
      assert.deepEqual(await cards(page), ['local'])
    }))

  test('nothing is cut in those lines nor in that menu at any width, and what does not fit beside a name goes under it', async () => {
    for (const wsls of [['unused', 'gone'], ['no-interop', 'forbidden'], ['twin', 'broken']] as const) {
      await on(pageOf('local', wsls, { css: FONT }), async (page) => {
        await optionsOf(page)
        for (const width of WIDTHS) {
          await resize(page, width)
          assert.deepEqual(await cut(page, '.menu .cut'), [], `${wsls} at ${width}`)
        }
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await pressSettings(page, 'Hosts')
        for (const width of [...WIDTHS, 260]) {
          await resize(page, width)
          assert.deepEqual(await cut(page, '[data-layer="section"] .hosts [role=switch] .cut'), [], `${wsls} at ${width}`)
        }
      })
    }
  })

  test('a name as long as Windows lets it be takes no more room than there is', () =>
    on(wslsOf(['closed', 'free'], { css: FONT }), async (page) => {
      await page.evaluate(() => window.fake.tell((told) => ({ distros: told.distros.map((one) => ({ ...one, name: `${one.name}-${'long-name-'.repeat(20)}` })) })))
      await pressSettings(page, 'Hosts')
      await come(page, 1)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await press(page, 'Open Windows')
      await optionsOf(page)
      for (const width of [240, 264, 406]) {
        await resize(page, width)
        const menu = (await page.locator('.menu').boundingBox())!
        assert.ok(menu.x >= 0 && menu.x + menu.width <= width, String(width))
        assert.equal(await page.locator('.menu').evaluate((menu) => menu.scrollWidth > menu.clientWidth), false)
      }
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      await pressSettings(page, 'Hosts')
      const own = page.locator('[data-layer="section"] .companion [role=switch]')
      for (const width of [240, 264, 406]) {
        await resize(page, width)
        assert.equal(await own.evaluate((one) => one.scrollWidth > one.clientWidth), false, String(width))
        const { x, width: wide } = (await own.locator('.switch').boundingBox())!
        assert.ok(x + wide <= width, `the switch is in sight at ${width}`)
      }
    }))
})
