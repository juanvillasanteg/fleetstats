// What a branch changes in how the panel looks: every screen (screens.ts) as it was and as it is,
// and a page with only the ones that are different, dashboard/changes/index.html.
//   npm run compare                       this checkout, with what is not committed, against main
//   npm run compare -- settings /cpu      only the screens with one of these in their name
//   npm run compare -- --from v0.1.0      against another version
// Both sides are captured now and on this computer, because each one draws the fonts in its own way:
// that is why there are no images to compare with in the repository. One pixel is enough to count.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import type { Browser, Page } from 'playwright-core'
import { ROOT } from './browser.ts'
import { AROUND, reportOf } from './report.ts'
import { capture, fileOf, inBrowsers, named, screensOf, SHOTS, type Shot } from './screens.ts'

/** Some rows of pixels: where they start, and how many they are. */
export type Stretch = { top: number; rows: number }
export type Part = {
  before: Stretch
  after: Stretch
  /** The same for the same change, in whatever screen and place it is. */
  key: string
}
export type Found = {
  heights: [before: number, after: number]
  parts: Part[]
  /** How many pixels are not the same, leaving out the rows that are new or gone, and the most that
   *  the red, the green or the blue of one of them changes. */
  pixels: number
  most: number
}
export type Change = { screen: string; shots: (Shot & Found)[] }
export type Result = { count: number; changed: Change[]; added: string[]; gone: string[] }

/**
 * What changes from an image to another, and an image of it; null when every pixel is the same. As
 * in a comparison of two texts, each row of pixels is a line: what is only further down, because
 * something above it has grown, has not changed. A page does it, as a browser reads images by itself.
 */
async function differ(page: Page, before: Buffer, after: Buffer): Promise<(Found & { image: Buffer }) | null> {
  const found = await page.evaluate(async ([files, around]) => {
    const canvasOf = (width: number, height: number): CanvasRenderingContext2D => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d', { willReadFrequently: true })!
    const known = new Map<string, number>()
    const read = async (file: string) => {
      const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${file}`)).blob())
      const { width, height } = image
      const context = canvasOf(width, height)
      context.drawImage(image, 0, 0)
      const { data } = context.getImageData(0, 0, width, height)
      // A number for each row, the same for two that are the same.
      const rows = Array.from({ length: height }, (_, y) => {
        const row = String.fromCharCode(...new Uint16Array(data.buffer, y * width * 4, width * 2))
        return known.get(row) ?? known.set(row, known.size).size - 1
      })
      return { image, width, height, data, rows }
    }
    const [a, b] = [await read(files[0]), await read(files[1])]
    const { width } = b
    let [top, end] = [0, 0]
    const shortest = Math.min(a.height, b.height)
    while (top < shortest && a.rows[top] === b.rows[top]) top += 1
    if (top === a.height && top === b.height) return null
    while (end < shortest - top && a.rows.at(-1 - end) === b.rows.at(-1 - end)) end += 1

    // How many rows can be paired from each place on: the longest common subsequence.
    const [n, m] = [a.height - top - end, b.height - top - end]
    const paired = new Uint16Array((n + 1) * (m + 1))
    const from = (i: number, j: number): number => paired[i * (m + 1) + j]!
    for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) paired[i * (m + 1) + j] = a.rows[top + i] === b.rows[top + j] ? from(i + 1, j + 1) + 1 : Math.max(from(i + 1, j), from(i, j + 1))

    // What is not the same, over the new image, faint.
    const drawing = canvasOf(width, b.height)
    drawing.fillStyle = '#808080'
    drawing.fillRect(0, 0, width, b.height)
    drawing.globalAlpha = 0.35
    drawing.drawImage(b.image, 0, 0)
    drawing.globalAlpha = 1
    drawing.fillStyle = '#ff00e6'
    let [pixels, most] = [0, 0]
    const parts: { before: Stretch; after: Stretch; left: number; right: number }[] = []

    /** A run of rows that are not in the other image: `was` from `i` on, `is` from `j` on. */
    const note = (i: number, was: number, j: number, is: number): void => {
      const both = Math.min(was, is)
      const runs: { x: number; end: number; y: number }[] = []
      let by = 0
      for (let y = 0; y < both; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const [p, q] = [((i + y) * width + x) * 4, ((j + y) * width + x) * 4]
          const here = Math.max(Math.abs(a.data[p]! - b.data[q]!), Math.abs(a.data[p + 1]! - b.data[q + 1]!), Math.abs(a.data[p + 2]! - b.data[q + 2]!))
          if (!here) continue
          by = Math.max(by, here)
          const last = runs.at(-1)
          if (last?.y === y && last.end === x) last.end += 1
          else runs.push({ x, end: x + 1, y })
        }
      }
      // The colours of a gradient are rounded by where it is, and come out one off when it moves.
      if (i !== j && was === is && by <= 1) return
      most = Math.max(most, by)
      let part = parts.at(-1)
      if (!part || i - part.before.top - part.before.rows > around * 2) parts.push((part = { before: { top: i, rows: 0 }, after: { top: j, rows: 0 }, left: width, right: 0 }))
      part.before.rows = i + was - part.before.top
      part.after.rows = j + is - part.after.top
      for (const { x, end, y } of runs) {
        pixels += end - x
        part.left = Math.min(part.left, x)
        part.right = Math.max(part.right, end)
        // Larger than it is: a single pixel would not be seen.
        drawing.fillRect(x - 1, j + y - 1, end - x + 2, 3)
      }
      if (was === is) return
      Object.assign(part, { left: 0, right: width })
      // Rows that are gone have no place in the new image: a line where they were.
      drawing.fillRect(0, j + both - (is > was ? 0 : 1), width, Math.max(2, is - was))
    }
    const same = (i: number, j: number): boolean => i < n && j < m && a.rows[top + i] === b.rows[top + j]
    let [i, j] = [0, 0]
    while (i < n || j < m) {
      if (same(i, j)) {
        i += 1
        j += 1
        continue
      }
      let [was, is] = [0, 0]
      while ((i + was < n || j + is < m) && !same(i + was, j + is)) {
        const [without, with_] = [i + was < n ? from(i + was + 1, j + is) : -1, j + is < m ? from(i + was, j + is + 1) : -1]
        // Either is as good: as many of one as of the other, for a row that changes where it is.
        if (without > with_ || (without === with_ && was <= is)) was += 1
        else is += 1
      }
      note(top + i, was, top + j, is)
      i += was
      j += is
    }
    const cut = ({ image }: { image: ImageBitmap }, { top, rows }: Stretch, left: number, right: number): string => {
      if (!rows) return ''
      const piece = canvasOf(right - left, rows)
      piece.drawImage(image, -left, -top)
      return piece.canvas.toDataURL()
    }
    return {
      heights: [a.height, b.height] as [number, number],
      parts: parts.map(({ before, after, left, right }) => ({ before, after, key: `${cut(a, before, left, right)} ${cut(b, after, left, right)}` })),
      pixels, most, image: drawing.canvas.toDataURL().split(',')[1]!
    }
  }, [[before.toString('base64'), after.toString('base64')], AROUND] as const)
  return found && { ...found, parts: found.parts.map((part) => ({ ...part, key: createHash('sha256').update(part.key).digest('hex') })), image: Buffer.from(found.image, 'base64') }
}

/** Compares two checkouts of the repository, each with its panel built, and leaves in `folder` the
 *  images of every screen that is not the same in both. */
export async function compare(before: string, after: string, folder: string, only: readonly string[] = []): Promise<Result> {
  const [old, now] = await Promise.all([screensOf(before), screensOf(after)])
  const names = named(new Set([...now.keys(), ...old.keys()]), only)
  for (const side of ['before', 'after', 'difference']) mkdirSync(join(folder, side), { recursive: true })
  const save = (side: string, screen: string, shot: Shot, image: Buffer): void => writeFileSync(join(folder, side, fileOf(screen, shot)), image)
  const take = async (screens: typeof now, screen: string, browser: Browser, root: string): Promise<Buffer[] | null> => (screens.has(screen) ? capture(browser, screens.get(screen)!, root) : null)

  const all = await inBrowsers(names, async (screen, browser) => {
    const [was, is] = await Promise.all([take(old, screen, browser, before), take(now, screen, browser, after)])
    const shots: Change['shots'] = []
    if (!was && !is && !now.get(screen)?.maybe) throw new Error(`Neither version has the screen "${screen}": say in dashboard/dev/screens.ts how to get to it now`)
    if (was && is) {
      // The same file is the same image, which is nearly always.
      const other = SHOTS.map((shot, i) => ({ shot, was: was[i]!, is: is[i]! })).filter(({ was, is }) => !was.equals(is))
      const page = other.length ? await browser.newPage() : null
      for (const { shot, was, is } of other) {
        const found = await differ(page!, was, is)
        if (!found) continue
        const { image, ...rest } = found
        shots.push({ ...shot, ...rest })
        save('before', screen, shot, was)
        save('after', screen, shot, is)
        save('difference', screen, shot, image)
      }
      await page?.close()
    } else {
      was?.forEach((image, i) => save('before', screen, SHOTS[i]!, image))
      is?.forEach((image, i) => save('after', screen, SHOTS[i]!, image))
    }
    return { screen, was: Boolean(was), is: Boolean(is), shots }
  })
  return {
    count: all.filter(({ was, is }) => was || is).length,
    changed: all.filter(({ shots }) => shots.length).map(({ screen, shots }) => ({ screen, shots })),
    added: all.filter(({ was, is }) => is && !was).map(({ screen }) => screen),
    gone: all.filter(({ was, is }) => was && !is).map(({ screen }) => screen)
  }
}

const git = (...args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

if (import.meta.main) {
  const start = performance.now()
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { from: { type: 'string' } } })
  // Where the branch left main, and not what main is by now: what others have merged since then
  // would look like something that this branch takes away.
  const commit = values.from ? git('rev-parse', '--verify', `${values.from}^{commit}`) : git('merge-base', 'HEAD', 'origin/main')
  const folder = join(ROOT, 'dashboard/changes')
  const before = mkdtempSync(join(tmpdir(), 'fleetstats-before-'))
  try {
    // Its panel comes built, and the CI sees that it is what its source builds.
    git('archive', '--format=tar', `--output=${join(before, 'all.tar')}`, commit, 'package.json', 'src', 'dashboard')
    execFileSync('tar', ['-xf', 'all.tar'], { cwd: before })
    rmSync(folder, { recursive: true, force: true })
    const result = await compare(before, ROOT, folder, positionals)
    const invented = ['samples.ts', 'fake-orca.ts'].filter((name) => readFileSync(join(before, 'dashboard/dev', name), 'utf8') !== readFileSync(join(ROOT, 'dashboard/dev', name), 'utf8'))
    const { page, text } = reportOf(result, { before: `${values.from ?? 'main'} (${commit.slice(0, 7)})`, after: `${git('branch', '--show-current') || git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') && ', with what is not committed'}`, only: positionals, invented })
    writeFileSync(join(folder, 'index.html'), page)
    console.log(`${text}\n${Math.round((performance.now() - start) / 1_000)} s. The page is dashboard/changes/index.html, or /changes/ with npm run dev:panel.`)
  } finally {
    rmSync(before, { recursive: true, force: true })
  }
}
