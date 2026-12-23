// What no image shows of the panel: the browser says which of its styles have been used in some
// screen, and its words are looked for in what was on them. It is what the comparison cannot answer
// for, and above all what has changed and is among it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { PANEL } from './browser.ts'
import { versionOf } from './screens.ts'

/** A version of the panel, and what has been seen of it. */
export type Watched = {
  root: string
  /** Its styles as they are written, and each rule by where it starts. */
  css: string
  rules: Map<number, string>
  /** Its words, each form of a plural apart. */
  words: Map<string, string>
  used: Set<number>
  read: Set<string>
}
export type Unseen = {
  /** What is not as it was. When it is in use in some screen, that does not say that it is seen: only
   *  the images do. */
  changed: { what: string; used: boolean }[]
  /** What is in no image, changed or not. */
  styles: string[]
  words: string[]
}

/** The rules of some styles, with the conditions each one is under. */
export function rulesOf(css: string): Map<number, string> {
  const rules = new Map<number, string>()
  const under: string[] = []
  for (let at = 0; at < css.length; ) {
    if (css[at] === '}') {
      under.pop()
      at += 1
      continue
    }
    const open = css.indexOf('{', at)
    if (open < 0) break
    if (/^@(media|container|supports|layer)/.test(css.slice(at, open))) {
      under.push(css.slice(at, open))
      at = open + 1
      continue
    }
    let end = open + 1
    for (let depth = 1; depth && end < css.length; end += 1) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0
    // Svelte names its styles by all there is in their file: one that changes would change them all.
    rules.set(at, [...under, css.slice(at, end)].join(' ').replace(/:where\(\.svelte-\w+\)|\.svelte-\w+|(?<=[\s:,])svelte-\w+-/g, ''))
    at = end
  }
  return rules
}

/** A version that has not been looked at yet. */
export async function watched(root: string): Promise<Watched> {
  const css = [...readFileSync(join(root, PANEL), 'utf8').matchAll(/<style>([^]*?)<\/style>/g)].map(([, text]) => text!).sort((a, b) => b.length - a.length)[0] ?? ''
  const { en } = await versionOf(root)
  const words = new Map(Object.entries(en).flatMap(([key, text]) => Object.entries(typeof text === 'string' ? { '': text } : text).map(([form, one]) => [`${key} ${form}`, one] as const)))
  return { root, css, rules: rulesOf(css), words, used: new Set(), read: new Set() }
}

/** Follows what a page uses and says, from before it opens; what it returns takes note of it. */
export async function watch(page: Page, of: Watched): Promise<() => Promise<void>> {
  await page.coverage.startCSSCoverage()
  return async () => {
    for (const { text, ranges } of await page.coverage.stopCSSCoverage()) {
      if (text === of.css) for (const at of of.rules.keys()) if (ranges.some(({ start, end }) => start <= at && at < end)) of.used.add(at)
    }
    const said = await page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll('[aria-label], [title], [placeholder]')].flatMap((one) => ['aria-label', 'title', 'placeholder'].map((name) => one.getAttribute(name) ?? ''))])
    for (const text of said) of.read.add(text)
  }
}

/** A rule without what only says how it moves, which an image does not show. */
const still = (rule: string): string => rule.replace(/(?<=[{;])(transition|animation)[\w-]*:[^;}]*;?/g, '')

/** The rules of a version that another does not have, and whether they are in use: one that only moves
 *  in another way is not. */
function other(of: Watched, than: Watched): Unseen['changed'] {
  const rules = new Set(than.rules.values())
  const stills = new Set([...rules].map(still))
  return [...of.rules].filter(([, rule]) => !rules.has(rule)).map(([at, rule]) => ({ what: rule, used: of.used.has(at) && !stills.has(still(rule)) }))
}

export function unseenOf(before: Watched, now: Watched): Unseen {
  const said = [...now.read].join('\n')
  const isRead = (text: string): boolean => {
    const fixed = text.split(/\{\w+\}/)
    // With no words of its own there is nothing to look for.
    return !/\p{L}/u.test(fixed.join('')) || new RegExp(fixed.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^\\n]+?'), 'u').test(said)
  }
  const added = other(now, before)
  const selector = (rule: string): string => rule.slice(0, rule.lastIndexOf('{'))
  const known = new Set(added.map(({ what }) => selector(what)))
  return {
    changed: [
      ...added,
      ...other(before, now).filter(({ what }) => !known.has(selector(what))).map(({ what, used }) => ({ what: `taken away: ${what}`, used })),
      ...[...now.words].filter(([key, text]) => before.words.get(key) !== text).map(([, text]) => ({ what: `"${text}"`, used: isRead(text) }))
    ],
    styles: [...now.rules].filter(([at]) => !now.used.has(at)).map(([, rule]) => rule),
    words: [...new Set(now.words.values())].filter((text) => !isRead(text))
  }
}
