// Every screen of the panel there is to look at, and how to get to it. capture.ts takes them.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { FleetSnapshot } from '../../src/model.ts'
import type { Prefs } from '../src/data/prefs.ts'
import type { Part } from '../src/model/host.ts'
import type { FakeOptions } from './fake-orca.ts'
import type { Scene } from './samples.ts'
import type { Theme } from './themes.ts'

export type Shot = { width: number; theme: Theme }
/** What is done to get to a screen: something is pressed, unless it says another thing. */
export type Step = { on: string; key?: string; write?: string; point?: true; /** To how far down, px. */ scroll?: number; /** How far down it is taken, without letting it go, px. */ drag?: number }
export type Screen = {
  /** scene, scene/host or scene/host/part, and what is particular about it. */
  name: string
  scene: Scene
  /** What its invented hosts say, to know whether it is the same in another version. */
  data: string
  prefs?: Partial<Prefs>
  broken?: FakeOptions['broken']
  said?: Partial<FleetSnapshot>
  steps?: readonly Step[]
  /** What there is to see in it. Without this on screen it has not been reached. */
  needs: string
  /** How it is taken. */
  shots: readonly Shot[]
  /** The least height it is given. */
  height?: number
  /** It is seen at that height, and not whole. */
  cut?: true
  /** The screen that it is a variation of, and in what. */
  like?: { name: string; how: string }
}

/** How a screen is taken. In this order the size changes only once. */
const SHOTS: readonly Shot[] = [{ width: 406, theme: 'dark' }, { width: 406, theme: 'light' }, { width: 300, theme: 'light' }, { width: 300, theme: 'dark' }]
/** For a state that neither the theme nor the width changes: its colours come from the same ones. */
const ONE = SHOTS.slice(0, 1)
/** Narrower and wider than the usual: the panel has rules of its own up to 270 px. */
const ASIDE: readonly Shot[] = [{ width: 260, theme: 'dark' }, { width: 600, theme: 'light' }]

/** In the middle of a stretch of every graph, so that its last bar is not one of a kind. */
export const NOW = Date.UTC(2026, 0, 15, 10, 23, 41)
/** A list of all the processes is ten times as high as anything else: this much of it is seen in
 *  each screen, and the whole of it in one of them, a stretch at a time. */
const LIST = 1_500
const STRETCH = 3_600

/** A version of the panel, in the repository at `root`. */
export const versionOf = (root: string): Promise<typeof import('./version.ts')> => import(pathToFileURL(join(root, 'dashboard/dev/version.ts')).href)

/** The screens a version of the panel has, by name. Its invented hosts, its components, its settings
 *  and its words are its own; what else there is to look at is said here for all of them. */
export async function screensOf(root: string): Promise<Map<string, Screen>> {
  const { COLORS, DEFAULTS, en, fleetOf, MINUTES, PARTS, processesFor, RATES, SCALES, SCENES, SORTS, STYLES } = await versionOf(root)
  const fake = readFileSync(join(root, 'dashboard/dev/fake-orca.ts'), 'utf8')
  // `full` is for measuring.
  const scenes = (Object.keys(SCENES) as Scene[]).filter((scene): scene is Exclude<Scene, 'full'> => scene !== 'full')
  const fleets = new Map<Scene, ReturnType<typeof fleetOf>>(scenes.map((scene) => [scene, fleetOf(scene, NOW)]))
  const data = new Map([...fleets].map(([scene, hosts]) => [scene, JSON.stringify([fake, hosts.map(({ machine }) => [machine, processesFor(machine, NOW)])])]))

  const overviewOf = (scene: Scene): Screen => ({ name: scene, scene, data: data.get(scene) ?? '', needs: fleets.get(scene)?.length ? '.host' : '.notice', shots: SHOTS })
  const page = (scene: Scene, host: string): Screen => ({ ...overviewOf(scene), name: `${scene}/${host}`, prefs: { page: host }, needs: '[data-layer="page"] .hero' })
  const part = (scene: Scene, host: string, part: Part): Screen => ({
    ...overviewOf(scene), name: `${scene}/${host}/${part}`, prefs: { page: host, panel: { host, part } }, needs: '[data-layer="part"] nav [aria-current]',
    ...(part === 'processes' && fleets.get(scene)?.find(({ machine }) => machine.id === host)?.machine.processes?.state === 'full' ? { height: LIST, cut: true } : {})
  })
  const but = (screen: Screen, how: string, { steps = [], prefs, ...change }: Partial<Screen>): Screen => ({ ...screen, ...change, name: `${screen.name} ${how}`, like: { name: screen.name, how }, prefs: { ...screen.prefs, ...prefs }, steps: [...(screen.steps ?? []), ...steps] })
  const button = (text: keyof typeof en): Step => ({ on: `button:is([aria-label="${en[text]}"], :has-text("${en[text]}"))` })
  const pointing = (screen: Screen, at: string, on: string): Screen => but(screen, `pointing at ${at}`, { steps: [{ on, point: true }], needs: `${on}:hover`, shots: ONE })

  // One host is in several scenes, and is looked at once. Those of these two are the ones of others
  // with little that is different, so one image of each is enough.
  const seen = new Set<string>()
  const hosts = [...fleets].flatMap(([scene, fleet]) => fleet.map(({ machine, parts }) => ({ scene, id: machine.id, parts, all: JSON.stringify([machine, parts]), once: scene === 'ten' || scene === 'restarted' })))
    .filter(({ all }) => !seen.has(all) && seen.add(all))
  const once = (screen: Screen): Screen => ({ ...screen, shots: ONE })

  const [overview, host, windows, cpu, processes] = [overviewOf('three'), page('three', 'linux-amd'), page('three', 'local'), part('three', 'linux-amd', 'cpu'), part('three', 'linux-amd', 'processes')]
  /** The one that says what each process weighs on the energy: only a Mac does. */
  const energy = part('one', 'local', 'processes')
  /** One of each component: the workstation's, or that of the first host that has it. */
  const panels = PARTS.flatMap((one) => {
    const has = [...hosts.filter(({ scene, id }) => scene === 'three' && id === 'linux-amd'), ...hosts].find(({ parts }) => parts.includes(one))
    return has ? [part(has.scene, has.id, one)] : []
  })
  const options = (screen: Screen): Screen => but(screen, 'options', { steps: [button('menu.options')], needs: '[role="menu"]' })
  const settingsOver = (screen: Screen): Screen => but(screen, 'settings', { steps: [button('menu.options'), button('menu.settings')], needs: '[data-layer="settings"] .samples' })
  const settings = settingsOver(overview)
  const others = but(windows, 'hosts', { steps: [button('menu.host')], needs: '[role="menu"]' })
  const open = but(processes, 'open', { steps: [{ on: 'tr[data-pid] .name' }], needs: 'tr.details' })
  const reading = [overview, host, cpu, part('three', 'linux-amd', 'network')].map((screen) => but(screen, 'read at one moment', { steps: [{ on: '.plot', key: 'ArrowLeft' }], needs: '.graph.reading' }))
  /** The hosts where something is missing or goes wrong: hardly any history, no answer, nothing read. */
  const poor = [...(['odd', 'sparse'] as const).map(overviewOf), ...hosts.filter(({ scene }) => scene === 'odd' || scene === 'sparse').map(({ scene, id }) => page(scene, id))]

  // What a person can choose, and where it is seen. The type asks for any setting that is new. A
  // version from before it has no values for it.
  const choices: { [name in Exclude<keyof Prefs, 'page' | 'panel'>]: [values: readonly Prefs[name][], on: Screen[]] } = {
    style: [STYLES, [overview, host, ...panels, settings, ...[...reading, ...poor].map(once)]],
    colors: [COLORS, [overview, host, ...panels, settings, ...poor.map(once)]],
    rate: [RATES, [settings]],
    minutes: [MINUTES, [overview, host, cpu]],
    scale: [SCALES, [host, processes]],
    sort: [SORTS, [energy]],
    order: [[['linux-amd', 'local', 'wsl']], [options(overview)]]
  }
  const chosen = (Object.keys(choices) as (keyof typeof choices)[]).flatMap((name) => {
    const [values = [], on] = choices[name]
    return values.filter((value) => value !== DEFAULTS[name]).flatMap((value) => on.map((screen) => but(screen, `${name}=${value}`, { prefs: { [name]: value } })))
  })
  const both = STYLES.filter((style) => style !== DEFAULTS.style).flatMap((style) => COLORS.filter((colors) => colors !== DEFAULTS.colors).map((colors) => ({ style, colors })))

  const all: Screen[] = [
    ...scenes.map(overviewOf),
    ...hosts.flatMap(({ scene, id, parts, once: single }) => [page(scene, id), ...parts.map((one) => part(scene, id, one))].map((screen) => (single ? once(screen) : screen))),
    but(overview, 'with height to spare', { height: 1_060 }),
    but(overview, 'without an answer', { broken: 'silent', needs: '.notice' }),
    but(overview, 'with an error', { broken: 'error', needs: '.notice' }),
    but(overview, 'with no command of Orca', { said: { cli: { path: null, source: null, error: 'no orca command was found' } }, needs: '.notice', shots: ONE }),
    but(overview, 'with hosts left out', { said: { omitted: 3 }, needs: '.notice', shots: ONE }),
    ...[overview, host, part('three', 'linux-amd', 'temperature')].map((screen) => but(screen, 'in Fahrenheit', { said: { fahrenheit: true }, shots: ONE })),
    options(overview),
    options(host),
    others,
    settings,
    settingsOver(host),
    ...[overview, host].map((screen) => but(screen, 'paused', { steps: [button('menu.options'), button('menu.pause')], needs: `:has-text("${en['fleet.paused']}")` })),
    but(part('three', 'wsl', 'gpu'), 'gone', { needs: '[data-layer="part"] .hero' }),
    but(cpu, 'over the overview', { prefs: { page: null } }),
    ...reading,
    open,
    but(open, 'and copied', { steps: [{ on: '.details button' }], needs: `.details :has-text("${en['processes.copied']}")`, shots: ONE }),
    ...[['python', 'tr[data-pid]'], ['nothing', 'table + .why']].map(([text, needs]) => but(processes, `finding ${text}`, { steps: [{ on: 'input', write: text! }], needs: needs! })),
    but(part('odd', 'top', 'processes'), 'finding nothing', { steps: [{ on: 'input', write: 'nothing' }], needs: 'table + .why', shots: ONE }),
    ...[1, 2, 3].map((n) => but(processes, n < 3 ? `further down, ${n}` : 'to its end', { steps: [{ on: '.scroll', scroll: n * (STRETCH - 200) }], height: STRETCH, shots: ONE })),
    pointing(overview, 'a host', '.host > header'),
    pointing(overview, 'a graph', '.tap .plot'),
    pointing(overview, 'the options', '.round'),
    pointing(overview, 'a period', '.segments button'),
    pointing(options(overview), 'one', '[role="menu"] button'),
    pointing(settings, 'a style', '.samples button'),
    pointing(host, 'a component', '.card h2'),
    pointing(host, 'its name', '.pick'),
    pointing(page('three', 'wsl'), 'its Windows', '.link'),
    pointing(cpu, 'another component', 'nav button:not([aria-current])'),
    pointing(cpu, 'the cores', '.map'),
    pointing(part('three', 'linux-amd', 'memory'), 'a share', '.bar i'),
    pointing(processes, 'one', 'tr[data-pid]'),
    pointing(processes, 'a column', 'th button:not(.on)'),
    pointing(open, 'what copies', '.details button'),
    but(overview, 'dragging a host', { steps: [{ on: '.host > header', drag: 260 }], needs: '.dragging .lifted', shots: ONE }),
    ...chosen,
    ...both.flatMap(({ style, colors }) => [overview, host].map((screen) => but(screen, `style=${style} colors=${colors}`, { prefs: { style, colors } }))),
    ...[overview, host, ...panels, settings, options(overview), options(host), others].map((screen) => but(screen, 'narrow and wide', { shots: ASIDE }))
  ]
  return new Map(all.map((screen) => [screen.name, screen]))
}

/** The names with one of `parts` in them, or all when there are none to look for. */
export function named(names: Iterable<string>, parts: readonly string[]): string[] {
  const found = [...names].filter((name) => !parts.length || parts.some((part) => name.includes(part)))
  if (!found.length) throw new Error(`No screen has ${parts.join(' or ')} in its name`)
  return found
}

/** What an image is of, in words. */
export const nameOf = ({ width, theme }: Shot): string => `${width} px, ${theme}`

/** What an image of a screen is called as a file, or the screen in an address. */
export const fileOf = (screen: string, shot?: Shot): string => screen.replace(/[^\w-]+/g, '.') + (shot ? `-${shot.width}-${shot.theme}.png` : '')
