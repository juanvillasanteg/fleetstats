// Captures of every screen of the panel (screens.ts), whole, in both themes and at both widths, to
// look at. After building it:
//   node dashboard/dev/shoot.ts <folder> [part of a name …]      three, three/wsl, /cpu, settings …
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './browser.ts'
import { capture, inBrowsers } from './capture.ts'
import { fileOf, named, screensOf } from './screens.ts'

const [folder = 'dashboard/shots', ...only] = process.argv.slice(2)
const screens = await screensOf(ROOT)
const names = named(screens.keys(), only)
mkdirSync(folder, { recursive: true })
await inBrowsers(names, async (name, browser) => {
  const screen = screens.get(name)!
  const { images, missing, wrong } = await capture(browser, screen)
  images?.forEach((image, i) => writeFileSync(join(folder, fileOf(name, screen.shots[i]!)), image))
  if (!wrong && !missing) return
  console.error(`${name}: ${wrong ?? missing}`)
  process.exitCode = 1
})
