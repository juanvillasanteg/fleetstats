// What a branch changes in how the panel looks: every screen (screens.ts) as it was and as it is,
// and a page with only the ones that are different, dashboard/changes/index.html.
//   npm run compare                       this checkout, with what is not committed, against main
//   npm run compare -- settings /cpu      only the screens with one of these in their name
//   npm run compare -- --from <commit>    against another version
// Both sides are captured now and on this computer, because each one draws the fonts in its own way:
// that is why there are no images to compare with in the repository. One pixel is enough to count, and
// what could not be looked at is an error: that nothing is different is only said of what was seen.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import type { Page } from 'playwright-core'
import { PANEL, ROOT } from './browser.ts'
import { capture, inBrowsers, type Taken } from './capture.ts'
import { AROUND, reportOf } from './report.ts'
import { fileOf, named, screensOf, type Screen, type Shot } from './screens.ts'
import { unseenOf, watched, type Unseen, type Watched } from './unseen.ts'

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
  /** How many of what has only moved are one level off, which is not taken for a change: the colours
   *  of a gradient are rounded by where it is. */
  off: number
}
/** A screen and how it was taken. */
export type Listed = { screen: string; shots: readonly Shot[] }
/** One that has changed, only as it was taken where it has; `of` is in how many it could. */
export type Change = { screen: string; shots: readonly (Shot & Found)[]; of: number }
export type Result = {
  /** How many screens were looked at, in one version at least, and how many there are. */
  count: number
  total: number
  /** How many are different. One can be more than once in `changed`, with other hosts. */
  different: number
  changed: Change[]
  added: Listed[]
  gone: Listed[]
  /** What could not be looked at, and why. */
  failed: { screen: string; why: string }[]
  unseen: Unseen
  /** The built panel is the same file in both. */
  same: boolean
  /** The files of its code that are not. */
  files: string[]
}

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
    let [pixels, most, off] = [0, 0, 0]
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
      if (i !== j && was === is && by <= 1) return void (off += runs.reduce((sum, { x, end }) => sum + end - x, 0))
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
      pixels, most, off, image: drawing.canvas.toDataURL().split(',')[1]!
    }
  }, [[before.toString('base64'), after.toString('base64')], AROUND] as const)
  return found && { ...found, parts: found.parts.map((part) => ({ ...part, key: createHash('sha256').update(part.key).digest('hex') })), image: Buffer.from(found.image, 'base64') }
}

/** The screens that a version has in its own list, if it is not from before there was one: how to
 *  get to them may be another there, and some may not be in the list of now. */
async function listOf(root: string): Promise<Map<string, Screen>> {
  const file = join(root, 'dashboard/dev/screens.ts')
  return existsSync(file) ? ((await import(pathToFileURL(file).href)) as { screensOf: typeof screensOf }).screensOf(root) : new Map()
}

/** The files of the panel's code that are not the same in two versions. */
function filesIn(...roots: [string, string]): string[] {
  const [was, is] = roots.map((root) => {
    const code = join(root, 'dashboard/src')
    return new Map(readdirSync(code, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => [relative(code, join(one.parentPath, one.name)).replaceAll('\\', '/'), readFileSync(join(one.parentPath, one.name), 'utf8')]))
  }) as [Map<string, string>, Map<string, string>]
  return [...new Set([...was.keys(), ...is.keys()])].filter((name) => was.get(name) !== is.get(name)).sort()
}

/** The variations that show nothing: with them, every screen where they are tried is as without them.
 *  `prints` has what tells the images of each screen apart. */
function idle(screens: Map<string, Screen>, prints: Map<string, string[]>): Result['failed'] {
  const tried = new Map<string, boolean[]>()
  for (const [name, { like, shots }] of screens) {
    if (!like) continue
    const [mine, base] = [prints.get(name), prints.get(like.name)]
    const other = screens.get(like.name)?.shots ?? []
    const both = shots.map((shot, i) => [mine?.[i], base?.[other.findIndex(({ width, theme }) => width === shot.width && theme === shot.theme)]]).filter(([one, two]) => one && two)
    // Without all of them to look at, nothing can be said.
    tried.set(like.how, [...(tried.get(like.how) ?? []), !both.length || both.some(([one, two]) => one !== two)])
  }
  return [...tried].filter(([, differs]) => !differs.includes(true)).map(([how]) => ({ screen: how, why: 'it looks the same as without it, so it shows nothing. Try it in dashboard/dev/screens.ts where it does' }))
}

/** Compares two checkouts of the repository, each with its panel built, and leaves in `folder` the
 *  images of every screen that is not the same in both. */
export async function compare(before: string, after: string, folder: string, only: readonly string[] = []): Promise<Result> {
  const [list, old, now, seenBefore, seenNow] = await Promise.all([listOf(before), screensOf(before), screensOf(after), watched(before), watched(after)])
  for (const [name, screen] of list) if (!old.has(name)) old.set(name, screen)
  const every = new Set([...now.keys(), ...old.keys()])
  const names = named(every, only)
  const same = readFileSync(join(before, PANEL)).equals(readFileSync(join(after, PANEL)))
  // Not sooner: with a mistake in a name, what there is stays.
  rmSync(folder, { recursive: true, force: true })
  for (const side of ['before', 'after', 'difference']) mkdirSync(join(folder, side), { recursive: true })
  const save = (side: string, screen: string, shot: Shot, image: Buffer): void => writeFileSync(join(folder, side, fileOf(screen, shot)), image)
  const prints = new Map<string, string[]>()

  const all = await inBrowsers(names, async (name, browser) => {
    const out: Pick<Result, 'changed' | 'added' | 'gone' | 'failed'> & { looked: boolean } = { looked: false, changed: [], added: [], gone: [], failed: [] }
    const look = async (screen: Screen | undefined, side: Watched, hosts = side.root): Promise<Taken | null> => (screen ? capture(browser, screen, { panel: side.root, hosts, watched: side }) : null)
    const fail = (screen: string, side: string, why: string | null | undefined): void => void (why && out.failed.push({ screen, why: `${side}, ${why}` }))
    /** Notes how a screen changes, if it does. */
    const pair = async (screen: string, shots: readonly Shot[], a: Taken | null, b: Taken | null): Promise<void> => {
      if (!a?.images || !b?.images) return
      const changed: (Shot & Found)[] = []
      let page: Page | undefined
      for (const [i, shot] of shots.entries()) {
        const [from, to] = [a.images[i]!, b.images[i]!]
        // The same file is the same image, which is nearly always.
        if (from.equals(to)) continue
        const found = await differ((page ??= await browser.newPage()), from, to)
        if (!found) continue
        const { image, ...rest } = found
        changed.push({ ...shot, ...rest })
        save('before', screen, shot, from)
        save('after', screen, shot, to)
        save('difference', screen, shot, image)
      }
      await page?.close()
      if (changed.length) out.changed.push({ screen, shots: changed, of: shots.length })
    }

    const [is, own] = [now.get(name), list.get(name)]
    let was = old.get(name)
    let [a, b] = await Promise.all([look(was, seenBefore), look(is, seenNow)])
    // It may have been somewhere else then.
    if (a?.missing && was && own && own !== was) a = await look((was = { ...own, shots: was.shots, data: was.data }), seenBefore)
    fail(name, 'before', a?.wrong)
    fail(name, 'after', b?.wrong)
    out.looked = Boolean(a?.images || b?.images)
    if (b?.images) prints.set(name, b.images.map((image) => createHash('sha256').update(image).digest('hex')))
    // Before, it may not have been there; now it is in the list, and it has to be.
    const lost = is ? b?.missing : a?.missing
    if (lost) out.failed.push({ screen: name, why: `${lost}. If it is not a mistake, change dashboard/dev/screens.ts` })

    if (was && is && a?.images && b?.images) {
      // With the hosts changed too, one change could cover another: both panels with the same ones,
      // first those of before and then the new ones, say what is of the panel.
      if (was.data !== is.data && !same) {
        const [c, d] = await Promise.all([look(is, seenNow, before), look(was, seenBefore, after)])
        const [those, these] = [`${name} (same hosts, those of before)`, `${name} (same hosts, the new ones)`]
        fail(those, 'after', c?.wrong ?? c?.missing)
        fail(these, 'before', d?.wrong ?? d?.missing)
        await pair(those, is.shots, a, c)
        await pair(these, is.shots, d, b)
      }
      await pair(name, is.shots, a, b)
    } else if (is && b?.images && !a?.wrong) {
      out.added.push({ screen: name, shots: is.shots })
      b.images.forEach((image, i) => save('after', name, is.shots[i]!, image))
    } else if (was && a?.images && !is) {
      const { shots } = was
      out.gone.push({ screen: name, shots })
      a.images.forEach((image, i) => save('before', name, shots[i]!, image))
    }
    return out
  })
  return {
    count: all.filter(({ looked }) => looked).length, total: every.size, same,
    different: all.filter(({ changed }) => changed.length).length,
    changed: all.flatMap(({ changed }) => changed),
    added: all.flatMap(({ added }) => added),
    gone: all.flatMap(({ gone }) => gone),
    failed: [...all.flatMap(({ failed }) => failed), ...idle(now, prints)],
    unseen: unseenOf(seenBefore, seenNow),
    files: filesIn(before, after)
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
    // A version from before there was this file answers with the one of now.
    if (!existsSync(join(before, 'dashboard/dev/version.ts'))) cpSync(join(ROOT, 'dashboard/dev/version.ts'), join(before, 'dashboard/dev/version.ts'))
    const result = await compare(before, ROOT, folder, positionals)
    const { page, text } = reportOf(result, { before: `${values.from ?? 'main'} (${commit.slice(0, 7)})`, after: `${git('branch', '--show-current') || git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') && ', with what is not committed'}`, only: positionals })
    writeFileSync(join(folder, 'index.html'), page)
    console.log(`${text}\n${Math.round((performance.now() - start) / 1_000)} s. The page is dashboard/changes/index.html, or /changes/ with npm run dev:panel.`)
    if (result.failed.length) process.exitCode = 1
  } finally {
    rmSync(before, { recursive: true, force: true })
  }
}
