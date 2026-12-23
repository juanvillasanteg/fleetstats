// The comparison of screens (compare.ts) on copies of the panel changed on purpose: part of
// `npm run test:panel`. What it says has to be all that changes and nothing else, and it can never
// say that nothing is different of something that it has not looked at.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { AT_ONCE, PANEL, ROOT } from './browser.ts'
import { compare, type Result } from './compare.ts'
import { reportOf } from './report.ts'

const SAMPLES = 'dashboard/dev/samples.ts'
const copies: string[] = []
after(() => copies.forEach((copy) => rmSync(copy, { recursive: true, force: true })))

/** What a file says, and what it says instead. */
type Change = [file: string, from: string, to: string]
const change = (root: string, [file, from, to]: Change): void => {
  const text = readFileSync(join(root, file), 'utf8')
  assert.ok(text.includes(from), `${file} has no ${from}`)
  writeFileSync(join(root, file), text.replace(from, () => to))
}
/** A copy of what is compared, with some changes. */
function copyWith(...changes: Change[]): string {
  const copy = mkdtempSync(join(tmpdir(), 'fleetstats-changed-'))
  copies.push(copy)
  for (const path of ['src', 'dashboard/src', 'dashboard/dev', 'dashboard/dist', 'package.json']) cpSync(join(ROOT, path), join(copy, path), { recursive: true })
  for (const one of changes) change(copy, one)
  return copy
}
const inPage = (html: string): Change => [PANEL, '</head>', `${html}</head>`]
const styled = (css: string): Change => inPage(`<style>${css}</style>`)
const scripted = (js: string): Change => inPage(`<script>${js}</script>`)

/** The laptop's battery is not low. */
const CHARGE: Change = [SAMPLES, `battery: [17, 'discharging', 41]`, `battery: [64, 'discharging', 41]`]

type Said = Result & { text: string; page: string; folder: string }
async function comparing(before: string, now: string, only: string[]): Promise<Said> {
  const folder = join(now, 'changes')
  const result = await compare(before, now, folder, only)
  return { ...result, ...reportOf(result, { before: 'one', after: 'another', only }), folder }
}
/** One with the usual hosts, taken only once. */
const QUICK = 'three with hosts left out'
/** Compares this panel with a copy of it that has some changes. */
const changing = (only: string[], ...changes: Change[]): Promise<Said> => comparing(ROOT, copyWith(...changes), only)
const names = (list: readonly { screen: string }[]): string[] => list.map(({ screen }) => screen)
const NOTHING = /Nothing is different|No screen looks different/

describe('the comparison of screens', { concurrency: AT_ONCE }, () => {
  test('finds nothing in the same panel, and says so', async () => {
    const { count, changed, added, gone, text, folder } = await changing(['sparse/basic/memory'])
    assert.deepEqual([count, changed, added, gone], [1, [], [], []])
    assert.deepEqual(readdirSync(join(folder, 'after')), [])
    assert.match(text, /Nothing is different in 1 screen/)
  })

  for (const [what, by, themes] of [
    ['a colour that is one level off', [PANEL, '--cool-memory:#5bb8c4', '--cool-memory:#5bb8c5'], ['dark', 'dark']],
    ['one letter more', [PANEL, 'Everything else', 'Everything elses'], ['dark', 'light', 'light', 'dark']],
    ['a title that is one pixel to the side', styled('.card > h2 { translate: 1px }'), ['dark', 'light', 'light', 'dark']]
  ] as [string, Change, string[]][]) {
    test(`finds ${what}`, async () => {
      const { changed, folder } = await changing(['three/wsl/memory'], by)
      assert.deepEqual(names(changed), ['three/wsl/memory'])
      assert.deepEqual(changed[0]!.shots.map(({ theme }) => theme), themes)
      for (const side of ['before', 'after', 'difference']) assert.equal(readdirSync(join(folder, side)).length, themes.length)
    })
  }

  test('what is only lower down has not changed', async () => {
    const { changed, page, text } = await changing(['three/linux-amd/cpu style=', 'three/linux-amd/cpu colors='], styled('.hero { border-bottom: 8px solid transparent }'))
    for (const { screen, shots } of changed) {
      for (const { width, theme, parts, pixels } of shots) assert.deepEqual([parts.map(({ before, after }) => [before.rows, after.rows]), pixels], [[[0, 8]], 0], `${screen} ${width} ${theme}`)
    }
    assert.equal(changed.length, 4)
    // And in all of them it is the same, so there is one to look at.
    assert.equal(page.match(/<section/g)?.length, 1)
    assert.match(text, /3 more change only in ways/)
  })

  test('what is lower down and has another colour has changed, however little', async () => {
    const lower = '.hero { border-bottom: 8px solid transparent }'
    const { changed } = await changing(['three/wsl/memory'], styled(`${lower} :root:root { --cool-memory: #5dbac6 }`))
    const dark = changed[0]!.shots.find(({ width, theme }) => width === 406 && theme === 'dark')!
    assert.ok(dark.parts.length > 1 && dark.pixels > 1_000 && dark.most <= 4, JSON.stringify(dark))
  })

  test('one level of colour in what is lower down is told, as it can be a rounding or not', async () => {
    const { text } = await changing(['three/wsl/memory'], styled('.hero { border-bottom: 8px solid transparent } :root:root { --cool-memory: #5bb8c5 }'))
    assert.match(text, /one level.*three\/wsl\/memory/)
  })

  test('each of two changes is in the report, though one of the screens has both', async () => {
    const { page } = await changing(['three/wsl/memory', 'three/wsl/disk'], styled('.card > h2 { translate: 1px }'), [PANEL, 'Everything else', 'Everything elses'])
    assert.equal(page.match(/<section/g)?.length, 2)
    assert.ok(page.includes('three.wsl.memory-406-dark.png') && page.includes('three.wsl.disk-406-dark.png'))
  })

  test('nothing is captured until it has stopped changing', async () => {
    const busy = scripted(`let n = 0; requestAnimationFrame(function next() { const { style } = document.documentElement; n += 1; style.filter = n < 60 ? 'invert(' + n / 60 + ')' : ''; if (n < 60) requestAnimationFrame(next) })`)
    const { changed, text } = await changing([QUICK], busy)
    assert.deepEqual(changed, [])
    // It cannot say that it is all the same: the panel is not.
    assert.match(text, /No screen looks different, of 1/)
  })

  test('a screen that only one of them has is new or gone', async () => {
    const { count, changed, added, gone, text } = await changing(['one/local/battery'], [SAMPLES, '  one: (now', '  alone: (now'])
    assert.deepEqual([count, changed, names(added), names(gone)], [2, [], ['alone/local/battery'], ['one/local/battery']])
    assert.match(text, /Of 2 screens, 1 is new, 1 is gone/)
  })

  test('a component or a value of a setting that is taken away is gone, and the rest is compared', async () => {
    const { count, gone, failed, text } = await changing(['three/local/battery narrow', 'three settings rate=5000', 'three settings rate=10000'], ['dashboard/src/model/host.ts', `, 'battery'] as const`, '] as const'], ['dashboard/src/data/prefs.ts', '5_000, 10_000] as const', '5_000] as const'])
    assert.deepEqual([count, names(gone), failed], [3, ['three settings rate=10000', 'three/local/battery narrow and wide'], []], text)
  })

  test('a version gets to its screens in its own way, and one that is taken off the list is gone', async () => {
    const LIST = 'dashboard/dev/screens.ts'
    const before = copyWith([PANEL, 'data-layer="settings"', 'data-layer="other"'], [LIST, `[data-layer="settings"] .samples`, `[data-layer="other"] .samples`], [LIST, `but(cpu, 'over the overview'`, `but(cpu, 'over the old one'`])
    const { changed, added, gone, failed } = await comparing(before, copyWith(), ['three settings rate=10000', '/cpu over the'])
    assert.deepEqual([changed, names(added), names(gone), failed], [[], [], ['three/linux-amd/cpu over the old one'], []])
  })

  test('each component is looked at in every style, whichever host has it', async () => {
    const copy = copyWith([SAMPLES, `net: busyNet, disk: [1_310, 1_900], temp: [78, 71]`, 'disk: [1_310, 1_900], temp: [78, 71]'])
    const { count, text } = await comparing(copy, copy, ['/network style=lines'])
    assert.equal(count, 1)
    assert.match(text, NOTHING)
  })

  test('every state of the panel is looked at', async () => {
    const states: [screen: string, css: string][] = [
      ['three pointing at a host', '.host:hover { background: red !important }'],
      ['three pointing at a graph', '.tap:hover .name { color: red !important }'],
      ['three pointing at the options', '[data-layer="overview"] .round:hover { background: red !important }'],
      ['three options pointing at one', '[role="menu"] button:hover { background: red !important }'],
      ['three settings pointing at a style', '.samples button:hover { background: red !important }'],
      ['three/linux-amd pointing at a component', '.card:hover h2 { color: red !important }'],
      ['three/linux-amd/cpu pointing at another component', 'nav button:hover { background: red !important }'],
      ['three/linux-amd/processes pointing at one', 'tr:hover { background: red !important }'],
      ['three/linux-amd/processes finding python', 'input:not(:placeholder-shown) { color: red !important }'],
      ['three/linux-amd/processes finding nothing', 'table + .why { color: red !important }'],
      ['three/linux-amd/processes to its end', 'tr:last-child { background: red !important }'],
      ['odd/top/processes', '[data-layer="part"] main > .note:last-child { color: red !important }'],
      ['one/local/processes sort=energy', 'td.on:nth-child(4) { color: red !important }'],
      ['three/linux-amd/cpu read at one moment style=lines', '.graph.reading .line { stroke: red !important }'],
      ['three/linux-amd/cpu read at one moment style=pixels', '.graph.reading .pixels { stroke: red !important }'],
      ['three/linux-amd settings', '[data-layer="page"] ~ [data-layer="settings"] h1 { color: red !important }'],
      ['three narrow and wide', '@media (max-width: 270px) { h1 { color: red !important } }'],
      ['three/linux-amd narrow and wide', '@media (min-width: 541px) { h1 { color: red !important } }']
    ]
    const { changed, text } = await changing(states.map(([screen]) => screen), styled(states.map(([, css]) => css).join('\n')))
    const found = new Set(names(changed))
    assert.deepEqual(states.map(([screen]) => screen).filter((screen) => !found.has(screen)), [], text)
  })

  test('says what no image shows, and never that nothing is different when that is what has changed', async () => {
    // Something moves in another way, and a menu that is not open says another thing.
    const { changed, text, page } = await changing([QUICK], [PANEL, '-pop{', '-pop-in{'], ['dashboard/src/text/en.ts', `'menu.pause': 'Pause the readings'`, `'menu.pause': 'Stop the readings'`])
    assert.deepEqual(changed, [])
    assert.doesNotMatch(text, NOTHING)
    for (const said of [text, page]) assert.match(said, /@keyframes pop-in[^]*Stop the readings[^]*code of the panel has changed in text\/en\.ts/)
    assert.match(text, /No image .*shows how things move.* styles? and .* texts? of the panel/)
  })

  test('a state that looks as if it was not there is an error', async () => {
    // No process says what it weighs on the energy: sorted by it, the list is as it was.
    const copy = copyWith([SAMPLES, '(mac ? cpu * 0.6 : null)', 'null'])
    const { failed } = await comparing(copy, copy, ['one/local/processes'])
    assert.deepEqual(names(failed), ['sort=energy'])
  })

  test('a change of the invented hosts does not hide one of the panel', async () => {
    const { changed, text } = await changing([QUICK], CHARGE, styled('.cell.low i { background: #00f !important }'))
    // The battery is not low any more: this is only seen with the hosts of before.
    assert.deepEqual(names(changed), [`${QUICK} (same hosts, those of before)`, QUICK])
    assert.match(text, /Of 1 screen, 1 is different/)
  })

  test('and if a screen cannot be seen with the same hosts, that is said', async () => {
    const before = copyWith(scripted(`addEventListener('load', () => document.body.innerText.includes('64%') && document.querySelectorAll('.host').forEach((host) => host.remove()))`))
    const { failed } = await comparing(before, copyWith(CHARGE), ['with height to spare'])
    assert.deepEqual(names(failed), ['three with height to spare (same hosts, the new ones)'])
  })

  const LOST = 'what cannot be looked at is an error that says which: '

  test(`${LOST}an empty panel`, async () => {
    const copy = copyWith(styled('body { display: none }'))
    const { text, page } = await comparing(copy, copy, [QUICK, 'three options pointing at one'])
    assert.doesNotMatch(text, NOTHING)
    for (const said of [text, page]) assert.match(said, /could not be looked at[^]*three with hosts left out[^]*three options pointing at one/)
  })

  test(`${LOST}one that only has its background`, async () => {
    const copy = copyWith(styled('body > * { opacity: 0 }'))
    assert.match((await comparing(copy, copy, ['three with an error'])).text, /could not be looked at[^]*three with an error[^]*empty/)
  })

  test(`${LOST}an exception in the panel, or one that it catches`, async () => {
    const { text } = await comparing(copyWith(scripted(`console.error('the panel could not take a view')`)), copyWith(scripted(`setTimeout(() => { throw new Error('on purpose') })`)), [QUICK])
    assert.doesNotMatch(text, NOTHING)
    for (const why of ['before, the panel could not take a view', 'after, Error: on purpose']) assert.ok(text.includes(`could not be looked at: ${QUICK}: ${why}`), text)
  })

  test(`${LOST}one that cannot be reached any more, and the others are compared`, async () => {
    const copy = copyWith([PANEL, 'data-layer="settings"', 'data-layer="other"'])
    const { count, text } = await comparing(copy, copy, ['three settings rate=10000', QUICK])
    assert.match(text, /could not be looked at: three settings rate=10000/)
    assert.equal(count, 1)
  })

  test(`${LOST}none at all`, () => assert.rejects(changing(['three/wsl/battery']), /No screen has three\/wsl\/battery in its name/))

  const run = (root: string, script: string, ...args: string[]): Promise<{ status: number; stdout: string; stderr: string }> =>
    new Promise((resolve) => {
      const child = execFile(process.execPath, [join(root, 'dashboard/dev', script), ...args], { cwd: root }, (_, stdout, stderr) => resolve({ status: child.exitCode!, stdout, stderr }))
    })
  const ready = (...changes: Change[]): string => {
    const copy = copyWith(...changes)
    symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'), 'junction')
    return copy
  }

  test('the command compares with where the branch left main, and not with what main is now', async () => {
    const copy = ready()
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: copy, encoding: 'utf8' }).trim()
    const commit = (what: string): string => {
      git('add', '-A', '--', 'src', 'dashboard', 'package.json')
      git('commit', '-qm', what)
      return git('rev-parse', 'HEAD')
    }
    git('init', '-q')
    const left = commit('Where the branch leaves main')
    change(copy, styled('.card > h2 { translate: 1px }'))
    git('update-ref', 'refs/remotes/origin/main', commit('What others have merged'))
    git('reset', '-q', '--hard', left)
    change(copy, [PANEL, 'Everything else', 'Everything elses'])
    const { stdout, stderr, status } = await run(copy, 'compare.ts', 'three/wsl/memory')
    assert.equal(status, 0, stderr)
    assert.ok(stdout.includes(`against main (${left.slice(0, 7)})`) && /1 is different/.test(stdout), stdout)
    const page = (): string => readFileSync(join(copy, 'dashboard/changes/index.html'), 'utf8')
    const was = page()
    assert.equal(was.match(/class="row"/g)?.length, 4, 'the letter, in each image')
    // A mistake in a name does not take away the page of before.
    assert.equal((await run(copy, 'compare.ts', 'no-such-screen')).status, 1)
    assert.equal(page(), was)
    // What could not be looked at ends as an error, and is not taken for something that is gone.
    change(copy, styled('body { display: none }'))
    const empty = await run(copy, 'compare.ts', QUICK)
    assert.equal(empty.status, 1)
    assert.match(page(), /Could not be looked at/)
    assert.doesNotMatch(empty.stdout, /gone/)
  })

  test('the captures say which screens could not be taken', async () => {
    const copy = ready([PANEL, 'data-layer="settings"', 'data-layer="other"'])
    const { stderr, status } = await run(copy, 'shoot.ts', join(copy, 'shots'), 'three settings rate=10000', QUICK)
    assert.equal(status, 1)
    assert.match(stderr, /three settings rate=10000/)
    assert.deepEqual(readdirSync(join(copy, 'shots')), ['three.with.hosts.left.out-406-dark.png'])
  })
})
