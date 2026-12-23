// The development page used as a person uses it, in a real browser, on a server of its own: part of
// `npm run test:panel`. The last ones read the computer they run on.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Browser, FrameLocator, Page } from 'playwright-core'
import { createServer, type ViteDevServer } from 'vite'
import { launch } from './browser.ts'

const configFile = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
const serve = async (host = '127.0.0.1'): Promise<ViteDevServer> => (await createServer({ configFile, logLevel: 'error', server: { host, port: 0 } })).listen()

let browser: Browser
let server: ViteDevServer
before(async () => void ([browser, server] = await Promise.all([launch(), serve()])))
after(async () => void (await Promise.all([browser.close(), server.close()])))

type Seen = { page: Page; panel: FrameLocator; query: () => Record<string, string> }
/** Runs `use` on the development page at an address, on a server. */
async function on(address: string, use: (seen: Seen) => Promise<void>, { httpServer } = server): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1_400, height: 900 } })
  page.setDefaultTimeout(20_000)
  page.on('pageerror', (error) => console.error('page error:', error))
  const at = httpServer!.address() as AddressInfo
  try {
    await page.goto(`http://${at.address}:${at.port}/dev/${address}`)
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
      assert.deepEqual(await chosen(page), ['Three Macs', 'Overview', 'None'])
      assert.deepEqual(await inFrame(page, () => [innerWidth, document.documentElement.className]), [406, 'light'])
    }))

  test('the bar changes the panel without starting it again, and the address says it all', () =>
    on('?scene=three', async ({ page, panel, query }) => {
      await panel.locator('.host').first().waitFor()
      await inFrame(page, () => void Object.assign(window, { same: true }))
      for (const name of ['Light', '300 px', 'Lines', 'Heatmap']) await page.getByRole('button', { name }).click()
      await page.getByLabel('Page').selectOption('render-box')
      await panel.locator('[data-layer="page"]').waitFor()
      await page.getByLabel('Component').selectOption('GPU')
      await panel.locator('[data-layer="part"] h1', { hasText: 'GPU' }).waitFor()
      const all = { scene: 'three', theme: 'light', width: '300', page: 'linux-amd', part: 'gpu', style: 'lines', colors: 'heat' }
      await page.waitForURL((url) => url.searchParams.has('part'))
      assert.deepEqual(query(), all)
      assert.deepEqual(await inFrame(page, () => [innerWidth, document.documentElement.className.includes('light'), 'same' in window]), [300, true, true])

      await page.reload()
      await panel.locator('[data-layer="part"] h1', { hasText: 'GPU' }).waitFor()
      assert.deepEqual(query(), all)
      assert.deepEqual(await chosen(page), ['Laptop, WSL, workstation', 'render-box', 'GPU'])

      // Another host with the same component keeps it open, and other hosts start from the overview.
      await page.getByLabel('Page').selectOption('Windows')
      await panel.locator('[data-layer="part"] p', { hasText: 'Windows' }).waitFor()
      await page.getByLabel('Hosts').selectOption('One Mac')
      await panel.locator('[data-id="local"]').waitFor()
      assert.deepEqual(query(), { scene: 'one', theme: 'light', width: '300', style: 'lines', colors: 'heat' })
    }))

  test('what is opened in the panel is said in the bar and in the address', () =>
    on('?scene=three', async ({ page, panel, query }) => {
      await panel.locator('[data-id="linux-amd"] .who').click()
      await page.waitForURL((url) => url.searchParams.get('page') === 'linux-amd')
      assert.deepEqual(await chosen(page), ['Laptop, WSL, workstation', 'render-box', 'None'])
      await panel.locator('[data-layer="page"]').getByRole('button', { name: '5 min', exact: true }).click()
      await page.waitForURL((url) => url.searchParams.get('minutes') === '5')
      await page.keyboard.press('Escape')
      await page.waitForURL((url) => !url.searchParams.has('page'))
      assert.deepEqual(query(), { scene: 'three', minutes: '5' })
    }))
})

describe('the real readings', () => {
  const workers = (): string[] => execFileSync('ps', ['-eo', 'ppid=,args='], { encoding: 'utf8' }).split('\n').filter((line) => Number.parseInt(line) === process.pid && line.includes('local-worker'))

  test('are of this computer, read only once they are asked for, and end with the server', async () => {
    const own = await serve()
    try {
      await on('?scene=three', ({ panel }) => panel.locator('.host').first().waitFor(), own)
      assert.deepEqual(workers(), [])
      await on('?scene=real&page=local&part=cpu', async ({ panel }) => {
        await panel.locator('[data-layer="part"]').getByText(/^\d+$/).first().waitFor()
        assert.equal(workers().length, 1)
      }, own)
    } finally {
      await own.close()
    }
    for (let i = 0; i < 50 && workers().length; i += 1) await new Promise((resolve) => setTimeout(resolve, 100))
    assert.deepEqual(workers(), [])
  })

  test('are not given by a server on any other address', async () => {
    // Not the computer's real one, so that the test opens nothing to anyone.
    const own = await serve('127.0.0.2')
    try {
      await on('?scene=real', async ({ panel }) => {
        await panel.getByText('only shown by a server on 127.0.0.1').waitFor()
        assert.deepEqual(workers(), [])
      }, own)
    } finally {
      await own.close()
    }
  })
})
