// The page that compare.ts leaves: the parts of each screen that change, before and after. A change
// that is in many screens is shown in the first one only.
import type { Change, Listed, Part, Result, Stretch } from './compare.ts'
import { fileOf, nameOf, type Shot } from './screens.ts'

/** Rows that are the same and are shown around a part. Two parts nearer than twice that are one. */
export const AROUND = 24

/** What was compared, in words. */
export type About = { before: string; after: string; only: readonly string[] }

/** What no image can show, whatever screens there are. */
const NEVER = ['how things move', 'what is cut or scrolls when there is no room', 'the fonts of other systems', 'screens with more than one pixel for each of the page']

const safe = (text: string): string => text.replace(/[&<>"]/g, (letter) => `&#${letter.charCodeAt(0)};`)
const count = (many: number, what: string): string => `${many} ${what}${many === 1 ? '' : 's'}`

type Seen = Change['shots'][number]

/** The screens with something that is not in one before them, each with only that; and the others. */
function fresh(changed: readonly Change[]): { shown: (Change & { more: string })[]; rest: string[] } {
  const seen = new Set<string>()
  const shown: (Change & { more: string })[] = []
  const rest: string[] = []
  for (const change of changed) {
    const left = change.shots.map((shot) => ({ ...shot, parts: shot.parts.filter(({ key }) => !seen.has(key)) })).filter(({ parts }) => parts.length)
    for (const { parts } of left) for (const { key } of parts) seen.add(key)
    if (left.length) shown.push({ ...change, shots: left, more: whereOf(change) })
    else rest.push(change.screen)
  }
  return { shown, rest }
}

/** In which of its images, when it is not in all of them: "only in dark". */
function whereOf({ shots, of }: Change): string {
  const [widths, themes] = [new Set(shots.map(({ width }) => width)), new Set(shots.map(({ theme }) => theme))]
  if (shots.length === of) return ''
  if (shots.length === 2 && themes.size === 1) return `only in ${[...themes][0]}`
  if (shots.length === 2 && widths.size === 1) return `only at ${[...widths][0]} px`
  return `only at ${shots.map(nameOf).join('; ')}`
}

/** "12 px taller, 340 pixels by up to 6 of 255". */
function wordsOf({ heights: [was, is], pixels, most }: Seen): string {
  const grown = is - was
  const said = [grown && `${Math.abs(grown)} px ${grown > 0 ? 'taller' : 'shorter'}`, pixels && `${count(pixels, 'pixel')} by up to ${most} of 255`].filter(Boolean)
  return said.join(', ') || 'something is higher or lower'
}

const image = (side: string, screen: string, shot: Shot, height: number, up: number): string => `<img src="${side}/${fileOf(screen, shot)}" width="${shot.width}" height="${height}" style="margin-top:${-up}px" loading="lazy" alt="">`

/** One part, before, after and what is different, with some of what is around it. */
function part(screen: string, shot: Seen, { before, after }: Part): string {
  const [was, is] = shot.heights
  const above = Math.min(AROUND, before.top, after.top)
  const below = Math.min(AROUND, was - before.top - before.rows)
  const cut = (side: string, height: number, { top, rows }: Stretch, over = ''): string =>
    `<a href="${side}/${fileOf(screen, shot)}" style="width:${shot.width}px;height:${above + rows + below}px">${image(side, screen, shot, height, top - above)}${over}</a>`
  return `<div class="row">${cut('before', was, before)}${cut('after', is, after, `<span>${image('before', screen, shot, was, before.top - above)}</span>`)}${cut('difference', is, after)}</div>`
}

const compared = (screen: string, shot: Seen): string => `<p>${nameOf(shot)}: ${wordsOf(shot)}</p>${shot.parts.map((one) => part(screen, shot, one)).join('')}`

function section({ screen, shots: [shot, ...others] }: Change): string {
  const more = others.length ? `<details><summary>And at ${others.map(nameOf).join('; ')}</summary>${others.map((other) => compared(screen, other)).join('')}</details>` : ''
  return `<section id="${fileOf(screen)}"><h2>${safe(screen)}</h2>${compared(screen, shot!)}${more}</section>`
}

function whole(side: 'before' | 'after', { screen, shots }: Listed): string {
  const all = shots.map((shot) => `<figure><figcaption>${nameOf(shot)}</figcaption><a href="${side}/${fileOf(screen, shot)}"><img src="${side}/${fileOf(screen, shot)}" width="${shot.width}" loading="lazy" alt=""></a></figure>`)
  return `<section id="${fileOf(screen)}"><h2>${safe(screen)} <small>${side === 'after' ? 'new' : 'gone'}</small></h2><div class="row">${all.join('')}</div></section>`
}

const STYLE = `
  :root { color-scheme: light dark; }
  body { margin: 24px; font: 14px/1.45 system-ui, sans-serif; }
  h1 { margin: 0; font-size: 22px; } h2 { margin: 0; font-size: 16px; } p { margin: 4px 0 8px; max-width: 1240px; }
  small, figcaption, p, summary { color: color-mix(in srgb, CanvasText 68%, Canvas); }
  small { font-weight: 400; } .sum { font-size: 17px; font-weight: 600; color: CanvasText; }
  nav { columns: 280px; max-width: 1240px; margin: 14px 0; }
  nav a { display: block; }
  section { margin-top: 18px; padding-top: 14px; border-top: 1px solid color-mix(in srgb, CanvasText 18%, Canvas); }
  .row { display: flex; gap: 14px; align-items: flex-start; max-height: 85vh; overflow: auto; padding: 1px; margin-bottom: 10px; }
  .row > * { flex: none; }
  figure { margin: 0; }
  .row a { position: relative; display: block; overflow: hidden; outline: 1px solid #8888; }
  img { display: block; }
  .row span { position: absolute; inset: 0; visibility: hidden; }
  .row a:hover span { visibility: visible; }
  summary { cursor: pointer; }
  ul { margin: 6px 0; padding-left: 20px; max-width: 1240px; font: 12px/1.5 ui-monospace, monospace; overflow-wrap: anywhere; }
  .bad { padding: 12px 14px; border: 1px solid #d33; border-radius: 8px; }`

const list = (items: readonly string[]): string => `<ul>${items.map((item) => `<li>${safe(item)}</li>`).join('')}</ul>`

/** The page, and what is said of it in the terminal. */
export function reportOf({ count: looked, total, different, changed, added, gone, failed, unseen, same, files }: Result, { before, after, only }: About): { page: string; text: string } {
  const { shown, rest } = fresh(changed)
  const are = (many: number, what: string): string => (many ? `${many} ${many === 1 ? 'is' : 'are'} ${what}` : '')
  const said = [are(different, 'different'), are(added.length, 'new'), are(gone.length, 'gone')].filter(Boolean)
  // With nothing to see, all that has changed is what no image shows.
  const hidden = unseen.changed.filter(({ used }) => !used || !said.length).map(({ what }) => what)
  const used = said.length ? unseen.changed.filter(({ used }) => used).map(({ what }) => what) : []
  const sum = [
    failed.length && `${count(new Set(failed.map(({ screen }) => screen)).size, 'screen')} could not be looked at.`,
    said.length && `Of ${count(looked, 'screen')}, ${said.join(', ')}.`,
    !said.length && !failed.length && !hidden.length && (same ? `Nothing is different in ${count(looked, 'screen')}, and the built panel is the same file.` : `No screen looks different, of ${looked}.`),
    hidden.length && `${said.length ? 'Something else' : 'Something'} has changed that no image shows.`
  ].filter(Boolean).join(' ')
  const what = `${after}, against ${before}. ${only.length ? `Only the screens with ${only.join(' or ')} in the name: ${looked} of ${total}, and the rest has not been looked at.` : `All the ${total} screens there are.`}`
  const off = changed.filter(({ shots }) => shots.some(({ off }) => off)).map(({ screen }) => screen)
  const rounded = off.length ? `Something that has moved is one level of 255 off, which a gradient does by itself and is not shown, in ${off.join(', ')}.` : ''
  const never = `No image${only.length ? ' of these' : ''} shows ${NEVER.join(', ')}, nor ${count(unseen.styles.length, 'style')} and ${count(unseen.words.length, 'text')} of the panel`
  const others = rest.length ? `${rest.length} more change${rest.length === 1 ? 's' : ''} only in ways that are in these` : ''
  const code = files.length ? `The code of the panel has changed in ${files.join(', ')}: see that the images show what it does.` : ''
  const lines = [
    ...shown,
    ...added.map(({ screen }) => ({ screen, more: 'new' })),
    ...gone.map(({ screen }) => ({ screen, more: 'gone' }))
  ]
  const page = `<!doctype html><html lang="en"><meta charset="utf-8"><title>${safe(sum)}</title><style>${STYLE}</style>
<h1>What changes in the panel</h1><p>${safe(what)}</p><p class="sum">${safe(sum)}</p>
${failed.length ? `<section class="bad"><h2>Could not be looked at</h2>${list(failed.map(({ screen, why }) => `${screen}: ${why}`))}</section>` : ''}
${hidden.length ? `<section class="bad"><h2>Has changed, and no image shows it</h2>${list(hidden)}</section>` : ''}
<nav>${lines.map(({ screen, more }) => `<a href="#${fileOf(screen)}">${safe(screen)}${more ? ` <small>${safe(more)}</small>` : ''}</a>`).join('')}</nav>
${others ? `<details><summary>${others}</summary><p>${safe(rest.join(', '))}</p></details>` : ''}${rounded ? `<p>${safe(rounded)}</p>` : ''}${code ? `<p>${safe(code)}</p>` : ''}
${used.length ? `<details><summary>${count(used.length, 'change')} of its styles and texts, in use in these images</summary>${list(used)}</details>` : ''}
<details><summary>${safe(never)}</summary>${list(unseen.words)}${list(unseen.styles)}</details>
${shown.length ? '<p>From left to right: before, after (with the pointer over it, before) and what is different. Each one opens whole.</p>' : ''}
${[...shown.map(section), ...added.map((one) => whole('after', one)), ...gone.map((one) => whole('before', one))].join('\n')}
</html>\n`
  const text = [
    what, sum,
    ...failed.map(({ screen, why }) => `  could not be looked at: ${screen}: ${why}`),
    ...hidden.slice(0, 20).map((one) => `  has changed, and no image shows it: ${one}`), hidden.length > 20 && `  and ${hidden.length - 20} more, in the page`,
    ...lines.map(({ screen, more }) => `  ${screen}${more ? ` (${more})` : ''}`),
    others && `  ${others}: ${rest.join(', ')}`, rounded, code, `${never}: they are in the page.`
  ]
  return { page, text: text.filter(Boolean).join('\n') }
}
