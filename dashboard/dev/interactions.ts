// The built panel used as a person uses it, in a real browser: `npm run test:panel`. Not a
// *.test.ts file, so that `orca plugin test`, which has no browser, leaves it alone.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import type { Browser, Page } from 'playwright-core'
import { AT_ONCE, launch, ORIGIN, serve, show, type Shown } from './browser.ts'
import type { FakeOrca } from './fake-orca.ts'
import { SCENES, type Scene } from './samples.ts'

declare global {
  interface Window {
    fake: FakeOrca
    changes: number
  }
}

let browser: Browser
before(async () => void (browser = await launch()))
after(() => browser.close())

const PREFS = 'fleetstats:panel'
/** Runs `use` on a panel of its own, with no animations unless `calm` is false. */
async function on(shown: Shown, use: (page: Page) => Promise<void>): Promise<void> {
  const page = await show(browser, { calm: true, ...shown })
  try {
    await opened(page, shown)
    await use(page)
  } finally {
    await page.context().close()
  }
}
/** Until there is a host on screen, if one is expected. */
const opened = async (page: Page, { broken, scene }: Shown): Promise<void> => {
  if (!broken && scene !== 'none') await page.locator('.host, [data-layer="page"], [data-layer="part"]').first().waitFor()
}
const order = (page: Page): Promise<string[]> => page.locator('.host').evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset.id!))
const saved = (page: Page): Promise<Record<string, unknown>> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), PREFS)
const focused = (page: Page): Promise<string> => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? '')
/** What the panel last told the worker it is showing. */
const watched = (page: Page): Promise<unknown> => page.evaluate(() => (window.fake.requests.findLast(({ name }) => name === 'fleet.snapshot' || name === 'fleet.heartbeat')?.input as { view?: unknown }).view)
const layers = (page: Page): Promise<string[]> => page.locator('[data-layer]:not([inert])').evaluateAll((all) => all.map((layer) => (layer as HTMLElement).dataset.layer!))
const graph = (page: Page, host: string, part: string) => page.locator(`[data-id="${host}"] .tap[data-part="${part}"]`)
/** Opens the panel with a host's page, or one of its panels, in front. */
const at = (page: string | null, part?: string): Shown => ({ live: false, prefs: { [PREFS]: { page, ...(part ? { panel: { host: page, part } } : {}) } } })
const card = (page: Page, part: string) => page.locator(`[data-layer="page"] [data-part="${part}"]`)
const sheet = (page: Page) => page.locator('[data-layer="part"]')
const rows = (page: Page): Promise<string[]> => page.locator('tr[data-pid]').evaluateAll((all) => all.map((row) => (row as HTMLElement).dataset.pid!))
/** How many times the processes of a host were asked for. */
const asked = (page: Page): Promise<number> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.processes').length)
const settled = (page: Page): Promise<void> => page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== 'running')).then(() => undefined)
/** Until all that has been done so far is on screen: the frame after the next one. */
const drawn = (page: Page): Promise<void> => page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
/** New readings of every host, one after another, until the panel has drawn them. */
async function read(page: Page, times = 1): Promise<void> {
  await page.evaluate((times) => { for (let i = 0; i < times; i += 1) window.fake.read() }, times)
  await drawn(page)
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
      await page.locator('[data-id="linux-amd"] .story').click()
      await page.locator('[data-layer="page"] h1', { hasText: 'render-box' }).waitFor()
      await page.getByRole('button', { name: 'Back to all hosts' }).click()
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached' })
      for (const [part, title] of [['gpu', 'GPU'], ['disk', 'Disk'], ['power', 'Power']] as const) {
        await graph(page, 'linux-amd', part).click()
        await page.locator('[data-layer="part"] h1', { hasText: title }).waitFor()
        await page.locator('[data-layer="part"]').getByRole('button', { name: 'Close' }).click()
        await page.locator('[data-layer="part"]').waitFor({ state: 'detached' })
      }
      assert.deepEqual(await layers(page), ['overview'])
    }))

  test('a panel over a page closes on its own, and then the page', () =>
    on({ live: false }, async (page) => {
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

  test('a new reading leaves the focus and an open menu alone', () =>
    on({ live: false }, async (page) => {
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

  test('the settings change every graph at once and are kept', () =>
    on({ live: false }, async (page) => {
      await page.getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'Settings' }).click()
      const settings = page.locator('[data-layer="settings"]')
      const behind = page.locator('[data-layer="overview"] .plot').first()
      assert.equal(await behind.locator('.mean').count() > 0, true, 'bars to begin with')
      await settings.getByRole('button', { name: 'Lines' }).click()
      assert.equal(await behind.locator('path.line').count(), 1)
      await settings.getByRole('button', { name: 'Heatmap' }).click()
      assert.equal(await behind.locator('.stop-warm').count() > 0, true)
      await settings.getByRole('button', { name: 'Pixels' }).click()
      assert.equal(await behind.locator('path.pixels').count(), 1)
      await settings.getByRole('button', { name: 'Every 500 ms' }).click()
      assert.deepEqual(await watched(page), { id: null, intervalMs: 500 })
      assert.match(await settings.innerText(), /uses more CPU/)
      await page.keyboard.press('Escape')
      await settings.waitFor({ state: 'detached' })
      await page.getByRole('button', { name: '5 min', exact: true }).click()
      await page.reload()
      await page.locator('path.pixels').first().waitFor()
      const { style, colors, rate, minutes } = await saved(page)
      assert.deepEqual({ style, colors, rate, minutes }, { style: 'pixels', colors: 'heat', rate: 500, minutes: 5 })
      assert.equal(await page.getByRole('button', { name: '5 min', exact: true }).getAttribute('aria-pressed'), 'true')
    }))

  test('a card is dragged to another place, the others make room and nothing opens', () =>
    on({ live: false, calm: false }, async (page) => {
      assert.deepEqual(await order(page), ['local', 'wsl', 'linux-amd'])
      const from = (await page.locator('[data-id="local"]').boundingBox())!
      const to = (await page.locator('[data-id="linux-amd"]').boundingBox())!
      await page.mouse.move(from.x + 90, from.y + 45)
      await page.mouse.down()
      await page.mouse.move(from.x + 90, from.y + 70, { steps: 3 })
      await page.mouse.move(from.x + 90, to.y + 100, { steps: 8 })
      assert.match((await page.locator('[data-id="wsl"]').getAttribute('style'))!, /translateY\(-\d/)
      await page.mouse.up()
      await page.waitForFunction(() => !document.querySelector('.lifted'))
      assert.deepEqual(await order(page), ['wsl', 'linux-amd', 'local'])
      assert.deepEqual((await saved(page)).order, ['wsl', 'linux-amd', 'local'])
      assert.deepEqual(await layers(page), ['overview'])
      assert.equal(await page.locator('.host[style*="transform"]').count(), 0)
      // And a plain press after it still opens.
      await page.locator('[data-id="wsl"] .story').click()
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
    on({ live: false }, async (page) => {
      await page.locator('[data-id="local"] .who').focus()
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await order(page), ['wsl', 'local', 'linux-amd'])
      assert.equal(await focused(page), 'Open Windows')
      assert.equal(await page.locator('.spoken').innerText(), 'Windows, position 2 of 3')
      await page.keyboard.press('Alt+ArrowDown')
      await page.keyboard.press('Alt+ArrowDown')
      assert.deepEqual(await order(page), ['wsl', 'linux-amd', 'local'], 'the last one stays the last')
      await page.getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitem', { name: 'Default order' }).click()
      assert.deepEqual(await order(page), ['local', 'wsl', 'linux-amd'])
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
    on(at('linux-amd'), async (page) => {
      const texts = (): Promise<string[]> => page.locator('[data-layer="page"] section').evaluateAll((all) => all.map((one) => (one as HTMLElement).innerText))
      await card(page, 'cpu').locator('.heaviest, .cores').first().waitFor()
      const before = await texts()
      const box = (await card(page, 'gpu').locator('.plot').boundingBox())!
      await page.mouse.move(box.x + 4, box.y + 20)
      await page.locator('.reading').waitFor()
      const after = await texts()
      assert.deepEqual(after.flatMap((text, i) => (text === before[i] ? [] : [text.split('\n')[0]])), ['GPU'])
      assert.match(after.find((text) => text.startsWith('GPU'))!, /\d\d:\d\d-\d\d:\d\d/)
      await page.mouse.click(box.x + 4, box.y + 20)
      await sheet(page).locator('h1', { hasText: 'GPU' }).waitFor()
    }))

  /** The columns of the map of cores that have something. */
  const columns = (page: Page): Promise<number> => sheet(page).locator('.map g').count()
  const askedCores = (page: Page): Promise<unknown[]> => page.evaluate(() => window.fake.requests.filter(({ name }) => name === 'fleet.cores').map(({ input }) => input))

  test('each core can be read, now on the page and over time in the panel', () =>
    on(at('local'), async (page) => {
      const bars = card(page, 'cpu').locator('.bars')
      const box = (await bars.boundingBox())!
      await page.mouse.move(box.x + box.width - 2, box.y + 20)
      await card(page, 'cpu').getByText('Core 16').waitFor()
      await page.mouse.move(2, 2)
      assert.equal(await card(page, 'cpu').getByText('Core 16').count(), 0)
      await card(page, 'cpu').click()
      const map = sheet(page).locator('.map')
      await map.scrollIntoViewIfNeeded()
      const place = (await map.boundingBox())!
      await page.mouse.move(place.x + place.width / 2, place.y + 10)
      await sheet(page).locator('h2 small', { hasText: /^\d\d:\d\d:\d\d$/ }).waitFor()
    }))

  test('the map of cores has the last half hour as it opens, asked for once and only then', () =>
    on(at('linux-amd'), async (page) => {
      await read(page)
      assert.deepEqual(await askedCores(page), [], 'the page shows the cores as they are now')
      await card(page, 'cpu').click()
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      assert.equal(await sheet(page).getByText('readings of each core').count(), 0)
      await sheet(page).getByText('now, and their range in 30 min').waitFor()
      // The ranges are of the half hour too, and not of one reading.
      const wide = await sheet(page).locator('.list s').evaluateAll((all) => all.filter((range) => range.clientWidth > 8).length)
      assert.ok(wide > 16, `${wide} cores with a range`)
      await read(page, 3)
      await sheet(page).getByRole('button', { name: '5 min', exact: true }).click()
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 58)
      assert.deepEqual(await askedCores(page), [{ id: 'linux-amd' }])
      await sheet(page).locator('nav button[aria-label="Memory"]').click()
      await sheet(page).locator('nav button[aria-label="CPU"]').click()
      await sheet(page).locator('.map').waitFor()
      assert.equal((await askedCores(page)).length, 2, 'and again when it is opened again')
    }))

  test('after being hidden, the map of cores asks for what it missed', () =>
    on(at('linux-amd', 'cpu'), async (page) => {
      await page.waitForFunction(() => document.querySelectorAll('.map g').length >= 59)
      for (const state of ['hidden', 'visible']) {
        await page.evaluate((value) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
          document.dispatchEvent(new Event('visibilitychange'))
        }, state)
        await drawn(page)
        assert.equal((await askedCores(page)).length, state === 'hidden' ? 1 : 2)
      }
    }))

  test('with a worker that has just started, or one that keeps no cores, the map says since when it has them', async () => {
    for (const shown of [{ ...at('linux-amd', 'cpu'), scene: 'restarted' }, { ...at('linux-amd', 'cpu'), old: true }] as Shown[]) {
      await on(shown, async (page) => {
        await sheet(page).getByText(/^There are readings of each core since \d\d:\d\d\.$/).waitFor()
        await sheet(page).getByText('now, and their range so far').waitFor()
        assert.ok((await columns(page)) <= 2)
        await read(page)
        assert.equal(await sheet(page).locator('.list li').count(), 32)
      })
    }
  })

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
      await sheet(page).getByText('Windows does not let the plugin list the processes here').waitFor()
      assert.equal(await asked(page), 0)
      assert.equal(await sheet(page).locator('input').count(), 0)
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
      assert.match(await list.locator('tr[data-pid] .name').first().innerText(), /^Xorg|^worker/)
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
    on({ ...at('linux-amd', 'processes'), clock: true }, async (page) => {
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

  test('the CPU of a process can be its share of one core, in every place it is said', () =>
    on(at('linux-amd'), async (page) => {
      const share = async (): Promise<number> => Number.parseFloat(await card(page, 'processes').locator('li .cpu').first().innerText())
      await card(page, 'processes').getByText('python3.12').waitFor()
      const machine = await share()
      await page.locator('[data-layer="page"]').getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Share of one core' }).click()
      assert.ok(Math.abs((await share()) / machine - 32) < 2, 'it has 32 cores')
      assert.equal((await saved(page)).scale, 'core')
    }))

  test('a page is not touched while a panel covers it, and is up to date when it is back', () =>
    on(at('linux-amd'), async (page) => {
      await card(page, 'disk').click()
      await settled(page)
      await page.evaluate(() => {
        window.changes = 0
        new MutationObserver((records) => void (window.changes += records.length)).observe(document.querySelector('[data-layer="page"] .cards')!, { subtree: true, childList: true, characterData: true, attributes: true })
      })
      await read(page, 5)
      assert.equal(await page.evaluate(() => window.changes), 0)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => window.changes > 5)
    }))

  test('what a host starts or stops giving comes and goes on its page', () =>
    on(at('wsl'), async (page) => {
      assert.equal(await card(page, 'gpu').count(), 0)
      const give = (gpu: { percent: number } | null): Promise<void> =>
        page.evaluate((gpu) => window.fake.change((machines) => machines.map((machine) => (machine.id === 'wsl' ? { ...machine, system: { ...machine.system!, gpu }, history: { ...machine.history, gpu: machine.history.t.map((_, i) => (i % 2 ? 12 : 14)) } } : machine))), gpu)
      await give({ percent: 12 })
      await card(page, 'gpu').waitFor()
      await give(null)
      await card(page, 'gpu').getByText('It cannot be read just now.').waitFor()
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

  /** Counts what changes in the page from now on. */
  const count = (page: Page): Promise<void> =>
    page.evaluate(() => {
      window.changes = 0
      new MutationObserver((records) => void (window.changes += records.length)).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
    })
  const changes = (page: Page): Promise<number> => page.evaluate(() => window.changes)

  test('with no new reading nothing changes and nothing moves', async () => {
    // The GPU's panel and not the CPU's: a list of processes is a reading too.
    for (const shown of [{ scene: 'ten', live: false }, at('linux-amd', 'gpu'), { ...at('blocked'), scene: 'odd' }] as Shown[]) {
      await on({ ...shown, calm: false, clock: true }, async (page) => {
        await settled(page)
        await count(page)
        await page.clock.runFor(1_500)
        assert.equal(await changes(page), 0)
        assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
      })
    }
  })

  test('a reading writes only what it changes', () =>
    on({ scene: 'ten', live: false }, async (page) => {
      const nodes = await page.evaluate(() => document.querySelectorAll('#app *').length)
      await count(page)
      await read(page)
      const written = await changes(page)
      assert.ok(written > 10 && written < nodes / 4, `${written} changes in ${nodes} nodes`)
    }))

  test('the overview is not touched while a host covers it, and is up to date when it is back', () =>
    on({ live: false }, async (page) => {
      await page.locator('[data-id="wsl"] .who').click()
      await settled(page)
      await page.evaluate(() => {
        window.changes = 0
        new MutationObserver((records) => void (window.changes += records.length)).observe(document.querySelector('[data-layer="overview"]')!, { subtree: true, childList: true, characterData: true, attributes: true })
      })
      await read(page, 5)
      assert.equal(await changes(page), 0)
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => window.changes > 5)
    }))

  test('hidden or paused, no reading is drawn; back again, all of them are', () =>
    on({ live: false }, async (page) => {
      const hide = (state: string): Promise<void> =>
        page.evaluate((value) => {
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => value })
          document.dispatchEvent(new Event('visibilitychange'))
        }, state)
      await hide('hidden')
      await count(page)
      await read(page, 5)
      assert.equal(await changes(page), 0)
      await hide('visible')
      await page.waitForFunction(() => window.changes > 0)
      await page.getByRole('button', { name: 'Options' }).click()
      await page.getByRole('menuitemcheckbox', { name: 'Pause the readings' }).click()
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
      await page.locator('[data-layer="page"]').waitFor({ state: 'detached', timeout: 1_000 })
    }))

  test('Orca not answering is said, and so is that it has not answered yet', async () => {
    await on({ broken: 'error' }, async (page) => {
      await page.getByText('Orca is not answering').waitFor()
      await page.getByText('unavailable').waitFor()
    })
    await on({ broken: 'silent' }, async (page) => page.getByText('Connecting to Orca…').waitFor())
  })

  /** Runs `check` at each width a sidebar may have. The panel starts again at each, in the same page:
   *  opening another one takes three times as long. */
  const atEachWidth = (shown: Shown, check: (page: Page, width: number) => Promise<void>): Promise<void> =>
    on({ ...shown, width: 406, height: 900 }, async (page) => {
      for (const width of [406, 300, 240]) {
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
    ['one', 'local', ['cpu', 'memory', 'processes', 'gpu', 'temperature', 'battery']],
    ['three', 'linux-amd', ['cpu', 'memory', 'processes', 'gpu', 'vram', 'power', 'network', 'disk']],
    ['three', 'local', ['memory', 'temperature', 'battery']],
    ['odd', 'local', ['cpu', 'vram', 'disk']],
    ['odd', 'blocked', ['memory']]
  ]
  for (const [scene, host, part] of places.flatMap(([scene, host, parts]) => [undefined, ...parts].map((part) => [scene, host, part] as const))) {
    test(`nor of ${scene}/${host} ${part ?? 'page'}`, () =>
      atEachWidth({ ...at(host, part), scene }, async (page, width) => {
        const out = await page.locator(part ? '[data-layer="part"]' : '[data-layer="page"]').evaluate((layer) => {
          const { left, right } = layer.getBoundingClientRect()
          const past = [...layer.querySelectorAll<HTMLElement>('*')].filter((el) => {
            const box = el.getBoundingClientRect()
            return box.width && !el.closest('svg, .hours, .tube') && (box.right > right + 1 || box.left < left - 1)
          })
          // Text cut short without saying so: its box is smaller than it and has no ellipsis.
          const cut = [...layer.querySelectorAll<HTMLElement>('b, dd, p, h1, h2, td, th, small')].filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth && getComputedStyle(el).display !== 'inline' && getComputedStyle(el).textOverflow !== 'ellipsis' && !el.querySelector('.cut, button'))
          return [...past, ...cut].map((el) => `${el.tagName}.${el.className}: ${el.textContent!.slice(0, 40)}`)
        })
        assert.deepEqual(out, [], `at ${width}`)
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
    await frame.locator('[data-id="wsl"] .story').click()
    await frame.locator('[data-layer="page"] h1', { hasText: 'desk-wsl' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  })
})
