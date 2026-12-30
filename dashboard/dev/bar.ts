// The development page used as a person uses it, in a real browser, on a server of its own: part of
// `npm run test:panel`. The last ones read the computer they run on.
import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { subscribe } from 'node:diagnostics_channel'
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer as createSite } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Browser, FrameLocator, Page } from 'playwright-core'
import { createServer, type InlineConfig, type ViteDevServer } from 'vite'
import type { FleetSnapshot } from '../../src/model.ts'
import type { FrameOrca } from '../src/data/feed.ts'
import { en } from '../src/text/en.ts'
import { launch, resize } from './browser.ts'
import { after, before, describe, test } from './parts.ts'
import { realReadings } from './real-readings.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const serve = async (host = '127.0.0.1', config: InlineConfig = { configFile: join(root, 'dashboard/vite.config.ts') }): Promise<ViteDevServer> =>
  (await createServer({ ...config, logLevel: 'error', server: { host, port: 0 } })).listen()
const originOf = ({ httpServer }: Pick<ViteDevServer, 'httpServer'>): string => {
  const { address, port } = httpServer!.address() as AddressInfo
  return `http://${address}:${port}`
}

let browser: Browser
let server: ViteDevServer
before(async () => void ([browser, server] = await Promise.all([launch(), serve()])))
after(async () => void (await Promise.all([browser.close(), server.close()])))

type Seen = { page: Page; panel: FrameLocator; query: () => Record<string, string> }
/** Runs `use` on the development page at an address, on a server. */
async function on(address: string, use: (seen: Seen) => Promise<void>, from = server, before?: (page: Page) => Promise<void>): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1_400, height: 900 } })
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (error) => console.error('page error:', error))
  try {
    await before?.(page)
    // Not until all is loaded, which the frame is part of.
    await page.goto(`${originOf(from)}/dev/${address}`, { waitUntil: 'domcontentloaded' })
    await use({ page, panel: page.frameLocator('iframe'), query: () => Object.fromEntries(new URL(page.url()).searchParams) })
  } finally {
    await page.close()
  }
}
const inFrame = <T>(page: Page, what: () => T): Promise<T> => page.frames()[1]!.evaluate(what)
const chosen = (page: Page): Promise<string[]> => page.locator('header select').evaluateAll((all) => all.map((one) => (one as HTMLSelectElement).selectedOptions[0]!.text))

describe('the development page', () => {
  test('an address with only the hosts and the theme shows them, at the usual width', () =>
    on('?scene=macs&theme=light', async ({ page, panel }) => {
      await panel.locator('.host').nth(2).waitFor()
      assert.deepEqual(await chosen(page), ['Three Macs', 'Overview', 'None', 'Nothing', 'Works', 'Blue'])
      assert.deepEqual(await inFrame(page, () => [innerWidth, document.documentElement.className]), [406, 'light'])
    }))

  test('a background of a terminal is dark or light by itself, until one of the two themes is chosen', () =>
    on('?scene=one&background=fdf6e3', async ({ page, panel, query }) => {
      await panel.locator('.host').waitFor()
      const look = (): Promise<string[]> => inFrame(page, () => [document.documentElement.className, getComputedStyle(document.body).backgroundColor])
      assert.deepEqual(await look(), ['light', 'rgb(253, 246, 227)'])
      await page.getByRole('button', { name: 'Dark' }).click()
      await panel.locator('html.dark').waitFor()
      assert.deepEqual([await look(), query()], [['dark', 'rgb(13, 13, 13)'], { scene: 'one' }])
    }))

  test('the settings and each of their sections are over what the address has open, a component too, and go back to it as it was', () =>
    on('?scene=three&page=linux-amd&part=cpu&over=statusBar&live=0', async ({ page, panel, query }) => {
      await panel.locator('[data-layer="section"] h1', { hasText: 'Status bar' }).waitFor()
      assert.equal((await chosen(page))[3], 'Settings: Status bar')
      const list = panel.locator('[data-layer="part"] .scroll')
      const down = await list.evaluate((list) => ((list.scrollTop = list.scrollHeight), list.scrollTop))
      assert.ok(down > 50, String(down))
      for (const behind of ['settings', 'part']) {
        await panel.locator('[data-layer]:not([inert]) .head .round').click()
        await panel.locator(`[data-layer="${behind}"]:not([inert])`).waitFor()
      }
      assert.deepEqual([await list.evaluate((list) => list.scrollTop), query().over], [down, 'statusBar'])
      await page.getByLabel('Over it').selectOption('Settings: Appearance')
      await panel.locator('[data-layer="section"] h1', { hasText: 'Appearance' }).waitFor()
      assert.equal(query().over, 'appearance')
    }))

  test('the bar changes the panel without starting it again, and the address says it all', () =>
    on('?scene=three', async ({ page, panel, query }) => {
      await panel.locator('.host').first().waitFor()
      await inFrame(page, () => void Object.assign(window, { same: true }))
      for (const name of ['Light', '300 px wide', '700 px high', 'Lines']) await page.getByRole('button', { name }).click()
      await page.getByLabel('Colours').selectOption('Heatmap')
      await page.getByLabel('Page').selectOption('render-box')
      await panel.locator('[data-layer="page"]').waitFor()
      await page.getByLabel('Component').selectOption('GPU')
      await panel.locator('[data-layer="part"] h1', { hasText: 'GPU' }).waitFor()
      const all = { scene: 'three', theme: 'light', width: '300', height: '700', page: 'linux-amd', part: 'gpu', style: 'lines', colors: 'heatmap' }
      await page.waitForURL((url) => url.searchParams.has('part'))
      assert.deepEqual(query(), all)
      assert.deepEqual(await inFrame(page, () => [innerWidth, innerHeight, document.documentElement.className.includes('light'), 'same' in window]), [300, 700, true, true])

      await page.reload()
      await panel.locator('[data-layer="part"] h1', { hasText: 'GPU' }).waitFor()
      assert.deepEqual(query(), all)
      assert.deepEqual(await chosen(page), ['Laptop, WSL, workstation', 'render-box', 'GPU', 'Nothing', 'Works', 'Heatmap'])

      // Another host with the same component keeps it open, and other hosts start from the overview.
      await page.getByLabel('Page').selectOption('Windows')
      await panel.locator('[data-layer="part"] p', { hasText: 'Windows' }).waitFor()
      await page.getByLabel(/^\s*Hosts/).selectOption('One Mac')
      await panel.locator('[data-id="local"]').waitFor()
      assert.deepEqual(query(), { scene: 'one', theme: 'light', width: '300', height: '700', style: 'lines', colors: 'heatmap' })
    }))

  test('with a reader that fails or never answers there is no host to open, and what was open comes back', () =>
    on('?scene=three&page=wsl', async ({ page, panel, query }) => {
      await panel.locator('[data-layer="page"]').waitFor()
      await page.getByLabel('Reader').selectOption('Fails with an error')
      await panel.getByText(en['fleet.failed']).waitFor()
      assert.deepEqual([query().broken, await page.getByLabel('Page').isDisabled()], ['error', true])
      await page.clock.install()
      await page.getByLabel('Reader').selectOption('Never answers')
      await panel.getByText(en['fleet.connecting']).waitFor()
      // As long as the panel tells Orca to wait.
      await page.clock.fastForward(10_000)
      await panel.getByText(en['fleet.failed']).waitFor()
      assert.equal(query().broken, 'silent')
      await page.getByLabel('Reader').selectOption('Works')
      await panel.locator('[data-layer="page"]').waitFor()
      assert.deepEqual(query(), { scene: 'three', page: 'wsl' })
    }))

  test('what is chosen while the panel starts is not lost', () => {
    let start = (): void => {}
    const started = new Promise<void>((resolve) => (start = resolve))
    return on('?scene=three', async ({ page, panel, query }) => {
      await page.getByRole('button', { name: 'Lines' }).click()
      await page.getByLabel('Colours').selectOption('Heatmap')
      start()
      await panel.locator('.host').first().waitFor()
      await panel.locator('[data-colors="heatmap"] path.line').first().waitFor()
      assert.deepEqual(query(), { scene: 'three', style: 'lines', colors: 'heatmap' })
    }, server, async (page) => {
      await page.route('**/dev/frame.svelte.ts*', async (route) => {
        await started
        await route.continue()
      })
    })
  })

  test('the bar takes two rows at 1000 px', () =>
    on('?scene=three&page=linux-amd&part=temperature', async ({ page, panel }) => {
      await panel.locator('[data-layer="part"]').waitFor()
      await resize(page, 1_000, 700)
      const tops = await page.locator('header > *').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top + one.getBoundingClientRect().height / 2)))
      assert.equal(new Set(tops).size, 2, tops.join())
    }))

  test('what is opened in the panel is said in the bar and in the address', () =>
    on('?scene=three', async ({ page, panel, query }) => {
      await panel.locator('[data-id="linux-amd"] .who').click()
      await page.waitForURL((url) => url.searchParams.get('page') === 'linux-amd')
      assert.deepEqual(await chosen(page), ['Laptop, WSL, workstation', 'render-box', 'None', 'Nothing', 'Works', 'Blue'])
      await panel.locator('[data-layer="page"]').getByRole('button', { name: /^Period of every graph/ }).click()
      await panel.getByRole('menuitemcheckbox', { name: '5 min', exact: true }).click()
      await page.waitForURL((url) => url.searchParams.get('minutes') === '5')
      await page.keyboard.press('Escape')
      await page.waitForURL((url) => !url.searchParams.has('page'))
      assert.deepEqual(query(), { scene: 'three', minutes: '5' })
    }))
})

describe('the real readings', () => {
  /** The workers this process has started. No list of processes is read to know. */
  const workers: ChildProcess[] = []
  subscribe('child_process', (message) => {
    const child = (message as { process: ChildProcess }).process
    // It is said before the program is known.
    queueMicrotask(() => child.spawnargs?.some((arg) => arg.endsWith('local-worker.ts')) && workers.push(child))
  })
  const running = (): number => workers.filter(({ exitCode, signalCode }) => exitCode === null && signalCode === null).length
  const until = async (done: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 20_000; !(await done()); await new Promise((resolve) => setTimeout(resolve, 100))) assert.ok(Date.now() < end, what)
  }

  test('are of this computer, read only once they are asked for, and end with the server', async () => {
    const own = await serve()
    const before = workers.length
    try {
      await on('?scene=three', ({ panel }) => panel.locator('.host').first().waitFor(), own)
      assert.equal(workers.length, before)
      await on('?scene=real&page=local&part=cpu', async ({ panel }) => {
        await panel.locator('[data-layer="part"]').getByText(/^\d+$/).first().waitFor()
        assert.equal(running(), 1)
      }, own)
    } finally {
      await own.close()
    }
    await until(() => running() === 0, 'the worker ends')
  })

  // Not the computer's real one, so that the test opens nothing to anyone.
  test('are not given by a server on any other address', { skip: process.platform === 'darwin' && 'a Mac has no 127.0.0.2' }, async () => {
    const own = await serve('127.0.0.2')
    const before = workers.length
    try {
      await on('?scene=real', ({ panel }) => panel.getByTitle('only shown by a server on 127.0.0.1').waitFor(), own)
      assert.equal(workers.length, before)
    } finally {
      await own.close()
    }
  })

  test('are not given to a page of another site on this computer, not even with the key to the connection', async () => {
    const site = createSite((_, answer) => answer.setHeader('content-type', 'text/html').end('<!doctype html>'))
    await new Promise<void>((resolve) => site.listen(0, '127.0.0.1', resolve))
    const own = await serve()
    // After the readings' own handler, which was there first.
    let asked = false
    own.ws.on('fleetstats:ask', () => void (asked = true))
    const page = await browser.newPage()
    const before = workers.length
    try {
      await page.goto(`http://localhost:${(site.address() as AddressInfo).port}`)
      const read = await page.evaluate((origin) => fetch(`${origin}/@vite/client`).then((answer) => answer.ok, () => false), originOf(own))
      assert.equal(read, false, 'the key can be read')
      const heard = await page.evaluateHandle((url) => new Promise<string[]>((resolve, reject) => {
        const all: string[] = []
        const line = new WebSocket(url, 'vite-hmr')
        line.onmessage = ({ data }) => String(data).includes('fleetstats:') && all.push(String(data).slice(0, 60))
        line.onerror = reject
        line.onopen = () => {
          line.send(JSON.stringify({ type: 'custom', event: 'fleetstats:ask', data: { id: 1, name: 'fleet.snapshot' } }))
          resolve(all)
        }
      }), `${originOf(own).replace('http', 'ws')}/?token=${own.config.webSocketToken}`)
      await until(() => asked, 'the server hears it')
      assert.equal(workers.length, before, 'the worker is started')
      // And while a page of its own is getting readings.
      let post = (): void => {}
      const posted = new Promise<void>((resolve) => (post = resolve))
      await on('?scene=real&rate=500', () => posted, own, async (good) => {
        good.on('websocket', (line) => line.on('framereceived', ({ payload }) => String(payload).includes('fleetstats:post') && post()))
      })
      assert.deepEqual(await heard.jsonValue(), [])
    } finally {
      await page.close()
      await own.close()
      site.close()
    }
  })

  test('start again when src/ changes, say nothing is wrong, and do not need the SSH hosts', async () => {
    // On a copy, so that nothing is written in the project.
    const copy = mkdtempSync(join(tmpdir(), 'fleetstats-'))
    for (const path of ['src', 'tools', 'package.json', 'orca-plugin.json', 'dashboard/dev/real-orca.ts', 'dashboard/dev/settings.ts']) cpSync(join(root, path), join(copy, path), { recursive: true })
    writeFileSync(join(copy, 'ssh-hosts.json'), '{ not json')
    mkdirSync(join(copy, 'dashboard/dev'), { recursive: true })
    writeFileSync(join(copy, 'dashboard/index.html'), `<!doctype html><script type="module">import { realOrca } from './dev/real-orca.ts'; window.orca = realOrca({})</script>`)
    const own = await serve('127.0.0.1', { configFile: false, root: join(copy, 'dashboard'), cacheDir: join(copy, 'cache'), plugins: [realReadings()] })
    const page = await browser.newPage()
    try {
      await page.goto(originOf(own))
      await page.waitForFunction(() => 'orca' in window)
      const ask = (): Promise<FleetSnapshot | null> => page.evaluate(() => (window as unknown as { orca: FrameOrca }).orca.plugin.request('fleet.snapshot').catch(() => null))
      let snapshot: FleetSnapshot | null = null
      await until(async () => (snapshot = await ask())?.machines[0]?.load != null || snapshot?.machines[0]?.error != null, 'this computer is read')
      const { run, machines } = snapshot!
      assert.equal(machines[0]!.error, null)
      const first = workers.at(-1)!
      appendFileSync(join(copy, 'src/settings.ts'), '\n// Changed.\n')
      await until(async () => ![undefined, run].includes((await ask())?.run), 'it starts again')
      assert.notEqual(workers.at(-1), first)
      await until(() => first.exitCode !== null || first.signalCode !== null, 'the one before ends')
    } finally {
      await page.close()
      await own.close()
      rmSync(copy, { recursive: true, force: true })
    }
  })
})
