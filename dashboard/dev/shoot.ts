// Captures of every screen of the panel (screens.ts), whole, in both themes and at both widths, to
// look at. After building it:
//   node dashboard/dev/shoot.ts <folder> [part of a name …]      three, three/wsl, /cpu, settings …
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { capture, fileOf, inBrowsers, named, screensOf, SHOTS } from './screens.ts'

const [folder = 'dashboard/shots', ...only] = process.argv.slice(2)
mkdirSync(folder, { recursive: true })
const screens = await screensOf()
await inBrowsers(named(screens.keys(), only), async (name, browser) => {
  const images = await capture(browser, screens.get(name)!)
  images?.forEach((image, i) => writeFileSync(join(folder, fileOf(name, SHOTS[i]!)), image))
})
