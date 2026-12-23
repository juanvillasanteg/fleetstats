// The comparison of screens (compare.ts) on copies of the panel changed on purpose: part of
// `npm run test:panel`. What it says has to be all that changes, and nothing else.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { ROOT } from './browser.ts'
import { compare, type Result } from './compare.ts'
import { reportOf } from './report.ts'

const PANEL = 'dashboard/dist/index.html'
const copies: string[] = []
after(() => copies.forEach((copy) => rmSync(copy, { recursive: true, force: true })))

/** A copy of what is compared, where a file says something else. */
function copyWith(file?: string, from = '', to = ''): string {
  const copy = mkdtempSync(join(tmpdir(), 'fleetstats-changed-'))
  copies.push(copy)
  for (const path of ['src', 'dashboard/src', 'dashboard/dev', 'dashboard/dist', 'package.json']) cpSync(join(ROOT, path), join(copy, path), { recursive: true })
  if (file) {
    const text = readFileSync(join(copy, file), 'utf8')
    assert.ok(text.includes(from), `${file} has no ${from}`)
    writeFileSync(join(copy, file), text.replace(from, () => to))
  }
  return copy
}
/** Compares this panel with such a copy. */
async function changing(only: string[], ...change: [file?: string, from?: string, to?: string]): Promise<Result & { folder: string }> {
  const copy = copyWith(...change)
  const folder = join(copy, 'changes')
  return { ...(await compare(ROOT, copy, folder, only)), folder }
}
const styled = (css: string): [string, string, string] => [PANEL, '</head>', `<style>${css}</style></head>`]
const about = { before: 'one', after: 'another', only: [], invented: [] }

describe('the comparison of screens', () => {
  test('finds nothing in the same panel, and says so', async () => {
    const { folder, ...result } = await changing(['sparse/basic', 'three settings'])
    assert.ok(result.count >= 5, `only ${result.count} screens`)
    assert.deepEqual({ ...result, count: 0 }, { count: 0, changed: [], added: [], gone: [] })
    assert.deepEqual(readdirSync(join(folder, 'after')), [])
    assert.match(reportOf(result, about).text, /Nothing is different in \d+ screens/)
  })

  for (const [what, change, themes] of [
    ['a colour that is one level off', [PANEL, '--cool-memory:#5bb8c4', '--cool-memory:#5bb8c5'], ['dark', 'dark']],
    ['one letter more', [PANEL, 'Everything else', 'Everything elses'], ['dark', 'light', 'light', 'dark']],
    ['a title that is one pixel to the side', styled('.card > h2 { translate: 1px }'), ['dark', 'light', 'light', 'dark']]
  ] as const) {
    test(`finds ${what}`, async () => {
      const { changed, folder } = await changing(['three/wsl/memory'], ...change)
      assert.deepEqual(changed.map(({ screen }) => screen), ['three/wsl/memory'])
      assert.deepEqual(changed[0]!.shots.map(({ theme }) => theme), themes)
      for (const side of ['before', 'after', 'difference']) assert.equal(readdirSync(join(folder, side)).length, themes.length)
    })
  }

  test('what is only lower down has not changed', async () => {
    const { changed } = await changing(['three/linux-amd/cpu style=', 'three/linux-amd/cpu colors='], ...styled('.hero { border-bottom: 8px solid transparent }'))
    for (const { screen, shots } of changed) {
      for (const { width, theme, parts, pixels } of shots) assert.deepEqual([parts.map(({ before, after }) => [before.rows, after.rows]), pixels], [[[0, 8]], 0], `${screen} ${width} ${theme}`)
    }
    assert.equal(changed.length, 4)
    // And in all of them it is the same, so there is one to look at.
    const { page, text } = reportOf({ count: changed.length, changed, added: [], gone: [] }, about)
    assert.equal(page.match(/<section/g)?.length, 1)
    assert.match(text, /3 more change only in ways/)
  })

  test('a screen that only one of them has is new or gone', async () => {
    const { count, changed, added, gone } = await changing(['one/local/battery'], 'dashboard/dev/samples.ts', '  one: (now', '  alone: (now')
    assert.deepEqual({ count, changed, added, gone }, { count: 2, changed: [], added: ['alone/local/battery'], gone: ['one/local/battery'] })
    assert.match(reportOf({ count, changed, added, gone }, about).text, /Of 2 screens, 1 is new, 1 is gone/)
  })

  test('a screen that cannot be reached any more is not passed over', async () => {
    const copy = copyWith(PANEL, 'data-layer="part"', 'data-layer="other"')
    await assert.rejects(compare(copy, copy, join(copy, 'changes'), ['cpu over the overview']), /Neither version has the screen "three\/linux-amd\/cpu over the overview"/)
  })
})
