// Captures of the panel on every kind of host, in both themes and at both widths, to look at:
//   node dashboard/dev/shoot.ts <folder> overview [scene …]
//   node dashboard/dev/shoot.ts <folder> hosts [scene/host …]     the page of each host
//   node dashboard/dev/shoot.ts <folder> parts [scene/host …]     each panel of a host
//   node dashboard/dev/shoot.ts <folder> settings [scene …]       the settings, and each of their sections
// A page or a panel is captured whole, however long it is.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { AT_ONCE, launch, show } from './browser.ts'
import { SCENES, type Scene } from './samples.ts'
import type { Theme } from './themes.ts'
import { PARTS } from '../src/model/host.ts'
import { SECTIONS, type Section } from '../src/model/settings.ts'
import { say } from '../src/text/index.ts'

const [folder = 'dashboard/shots', what = 'overview', ...only] = process.argv.slice(2)
mkdirSync(folder, { recursive: true })
const SIZES = [{ width: 406, height: 1060 }, { width: 300, height: 900 }]
const THEMES: Theme[] = ['dark', 'light']
type Job = { name: string; scene: Scene; host?: string; part?: string; settings?: Section | 'all'; theme: Theme; width: number; height: number }

const every = (job: Omit<Job, 'theme' | 'width' | 'height'>): Job[] => SIZES.flatMap((size) => THEMES.map((theme) => ({ ...job, ...size, theme })))
const scenes = (Object.keys(SCENES) as Scene[]).filter((scene) => scene !== 'full')
const hosts = scenes.flatMap((scene) => (['ten', 'lines'].includes(scene) ? [] : SCENES[scene](Date.now()).map(({ id }) => ({ scene, host: id })))).filter(({ scene, host }) => !only.length || only.includes(`${scene}/${host}`))
let jobs: Job[] = scenes.filter((scene) => !only.length || only.includes(scene)).flatMap((scene) => every({ name: scene, scene }))
if (what === 'hosts') jobs = hosts.flatMap(({ scene, host }) => every({ name: `${scene}-${host}`, scene, host }))
if (what === 'parts') jobs = hosts.flatMap(({ scene, host }) => PARTS.flatMap((part) => every({ name: `${scene}-${host}-${part}`, scene, host, part })))

if (what === 'settings') jobs = scenes.filter((scene) => (only.length ? only.includes(scene) : scene === 'three')).flatMap((scene) => (['all', ...SECTIONS] as const).flatMap((settings) => every({ name: `${scene}-settings-${settings}`, scene, settings })))

const browser = await launch()
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { name, host, part, settings, ...shown } = job
      const page = await show(browser, { ...shown, live: false, clock: true, ...(host ? { prefs: { 'fleetstats:panel': { page: host, ...(part ? { panel: { host, part } } : {}) } } } : {}) })
      if (host) await page.locator(part ? '[data-layer="part"]' : '[data-layer="page"]').waitFor()
      // What has not come by then is not waited for any more: this is what stays.
      await page.clock.runFor(11_000)
      if (settings) {
        await page.getByRole('button', { name: say('menu.options') }).click()
        await page.getByRole('menuitem', { name: say('menu.settings') }).click()
        if (settings !== 'all') await page.locator('[data-layer="settings"]').getByRole('button', { name: say(`settings.${settings}`) }).click()
        await page.locator(`[data-layer="${settings === 'all' ? 'settings' : 'section'}"]`).waitFor()
        await page.clock.runFor(1_000)
      }
      await page.waitForTimeout(250)
      if (host || settings) {
        const more = await page.locator('[data-layer]:not([inert]) .scroll').evaluate((list) => list.scrollHeight - list.clientHeight)
        if (more > 0) await page.setViewportSize({ width: job.width, height: job.height + more })
        await page.waitForTimeout(80)
      }
      await page.screenshot({ path: join(folder, `${name}-${job.width}-${job.theme}.png`) })
      await page.context().close()
    }
  })
)
await browser.close()
