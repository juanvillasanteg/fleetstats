// What the address of the development page says, which is all there is to know about what it shows:
// a link opens the same for anyone, and nothing is kept in the browser.
//
//   scene   real (this computer), or the invented hosts of samples.ts: one, three, desk, macs, linux,
//           sparse, computers, windows, lines, laptops, gpus, batteries, limit, disks, ten, odd, ssh, restarted,
//           full, none; three when absent
//   theme   dark (when absent) or light
//   background  one of BACKGROUNDS (themes.ts), as 000000: what Orca has with the colours of a terminal, dark or light by itself
//   width   264, 300, 406 (when absent) or 540
//   height  300 or 700; all there is when absent
//   page    the id of the host whose page is open
//   part    the component whose panel is open over that page; over the overview when its host is
//           said with `host` instead
//   power   ac or battery: what powers this computer, when it is not as its scene has it
//   style, colors, rate, saving, minutes, cores, scale, sort, order, line, signs
//           what a person chooses in the panel, when it is not what it starts with (prefs.ts)
//   turned  the id of each host that is not as it begins: in one line, or open if it only comes with another. When
//           absent, those of the scene (turnedIn in samples.ts); none: none is
//   peaks=1 how high each bar got is drawn over it
//   unit    fahrenheit: the settings that Orca keeps say so
//   bar     off: they say that there is nothing in the status bar; or all: what somebody has who chose all the hosts
//   in      each host in it, in their order, by its id, or `busiest`; and after it `gpu`, for that too, and its name there:
//           `in=local&in=wsl+gpu+Penguin`. none: none is. This computer when absent
//   others  off: the ones that are not there do not come when they are over a limit
//   set     any other of them that is not as usual, by its name in src/settings.ts: `set=beacon.false&set=language.es`
//   save    refused: Orca does not let them be changed
//   links   none: Orca cannot open a page in the browser
//   over    settings, or the one of their sections that is open: hosts, statusBar, appearance or limits;
//           add: how to see more of the host of `page` with the plugin, or with no page how to add another with Orca;
//           or ssh: how the host of `page` is connected to, or how to add one with no page
//   write   with `over=ssh`, what is pasted in the address of a new host as it opens
//   try     what comes of trying to connect to it: one of TRIES (fake-orca.ts); with `over=ssh`, that
//           or a name is tried as it opens
//   aliases none: the SSH configuration has no names
//   wsl     in the scene wsls, how each of its two WSLs is, in their order, as in WSL_STATES (samples.ts): `wsl=off&wsl=free`
//   live=0  no new readings
//   broken  error or silent: the worker fails, or never answers; never the one of this computer
//   wait    always, or how many seconds the worker takes to answer as it starts: the panel waits for as
//           many hosts as there are
import { changesIn, settingsIn, usual, type Values } from '../../src/settings.ts'
import { barHosts, barOf, STATUS_BAR, STATUS_BAR_HOSTS, STATUS_BAR_OTHERS, type BarHost } from '../../src/status-bar-shows.ts'
import { DEFAULTS, loadPrefs, type Prefs } from '../src/data/prefs.ts'
import { SECTIONS } from '../src/model/settings.ts'
import { POWERS, TRIES, type FakeOptions, type Power, type Try } from './fake-orca.ts'
import { SCENES, turnedIn, WSL_STATES, type Scene, type WslIs } from './samples.ts'
import { BACKGROUNDS, type Theme } from './themes.ts'

export const WIDTHS = [264, 300, 406, 540] as const
const WIDTH: number = 406
/** What Orca leaves for the panel in its smallest window, of 400 px, and in one of 800: on Windows
 *  and Linux 100 px are for the header, the tabs and the status bar. */
export const HEIGHTS = [300, 700] as const

/** What may be open over the rest, but for how a host is connected to. */
export const OVER = ['settings', ...SECTIONS, 'add'] as const
type Over = (typeof OVER)[number] | 'ssh'

export type Address = {
  scene: Scene | 'real'
  theme: Theme
  /** Null for that of the theme. */
  background: string | null
  width: number
  /** Null for all the height of the window. */
  height: number | null
  live: boolean
  power: Power | null
  broken: FakeOptions['broken']
  wait: FakeOptions['wait']
  over: Over | null
  write: string | null
  /** Null until it is tried by hand, which then goes well. */
  try: Try | null
  aliases: 'none' | null
  /** Null for those of the scene. */
  wsls: WslIs[] | null
  /** The settings that are not as usual, as Orca keeps them. */
  settings: Record<string, unknown>
  refuses: boolean
  links: boolean
  prefs: Prefs
}

/** `wsl gpu Penguin`: the id of a host in the status bar and, if they are there, its GPU and its name. */
function hostIn(text: string): unknown {
  const [id, ...rest] = text.split(' ')
  const gpu = rest[0] === 'gpu'
  return { id, gpu, name: rest.slice(gpu ? 1 : 0).join(' ') }
}
/** What is said of the first of them, when it is not that there is a list. */
const isBar = (value: unknown): value is 'off' | 'all' => value === 'off' || value === 'all'
const written = ({ id, gpu, name }: BarHost): string => [id, gpu && 'gpu', name].filter(Boolean).join(' ')

/** Those that `set` says, but for what cannot be. */
function settingsOf(all: string[]): Record<string, unknown> {
  const values = all.map((one) => /^(\w+)\.(.*)$/s.exec(one) ?? []).map(([, key = '', text = '']) => [key, /^(\d+|true|false)$/.test(text) ? (JSON.parse(text) as unknown) : text])
  return Object.fromEntries(changesIn(usual, settingsIn(Object.fromEntries(values) as Values)))
}

export function readAddress(search: string): Address {
  const query = new URLSearchParams(search)
  const scene = query.get('scene') ?? ''
  const [width, height] = [Number(query.get('width')), Number(query.get('height'))]
  const broken = query.get('broken')
  const page = query.get('page')
  const over = query.get('over')
  const tried = query.get('try')
  const wait = query.get('wait')
  const background = query.get('background') ?? ''
  const terminal = BACKGROUNDS.get(background)
  const wsls = query.getAll('wsl').flatMap((one) => WSL_STATES.find((is) => is === one) ?? [])
  const saved = {
    ...Object.fromEntries(query),
    rate: Number(query.get('rate')),
    minutes: Number(query.get('minutes')),
    peaks: query.get('peaks') === '1',
    order: query.getAll('order'),
    turned: query.has('turned') ? query.getAll('turned').filter((id) => id !== 'none') : turnedIn(scene as Scene),
    page,
    panel: { host: query.get('host') ?? page, part: query.get('part') }
  }
  return {
    scene: scene === 'real' || Object.hasOwn(SCENES, scene) ? (scene as Address['scene']) : 'three',
    theme: terminal?.theme ?? (query.get('theme') === 'light' ? 'light' : 'dark'),
    background: terminal ? background : null,
    width: WIDTHS.some((one) => one === width) ? width : WIDTH,
    height: HEIGHTS.some((one) => one === height) ? height : null,
    live: query.get('live') !== '0',
    power: (scene !== 'real' && POWERS.find((one) => one === query.get('power'))) || null,
    broken: scene !== 'real' && (broken === 'error' || broken === 'silent') ? broken : undefined,
    wait: scene === 'real' || wait === null ? undefined : wait === 'always' ? wait : Number(wait) || 0,
    over: OVER.find((one) => one === over) ?? (over === 'ssh' && scene !== 'real' ? over : null),
    write: query.get('write') || null,
    try: TRIES.find((one) => one === tried) ?? null,
    aliases: query.get('aliases') === 'none' ? 'none' : null,
    wsls: scene === 'wsls' && wsls.length === 2 ? wsls : null,
    settings: {
      ...settingsOf(query.getAll('set')),
      ...(query.get('unit') === 'fahrenheit' && { fahrenheit: true }),
      ...(isBar(query.get('bar')) && { [STATUS_BAR]: query.get('bar') }),
      ...(query.has('in') && { [STATUS_BAR_HOSTS]: barHosts(query.getAll('in').filter((one) => one !== 'none').map(hostIn)) }),
      ...(query.get('others') === 'off' && { [STATUS_BAR_OTHERS]: false })
    },
    refuses: scene !== 'real' && query.get('save') === 'refused',
    links: scene === 'real' || query.get('links') !== 'none',
    // The panel's own rules say what of it is understood.
    prefs: loadPrefs({ getItem: () => JSON.stringify(saved), setItem() {} })
  }
}

/** The address that says this. What is as it starts is left out, but for the scene. */
export function writeAddress({ scene, theme, background, width, height, live, power, broken, wait, over, write, try: tried, aliases, wsls, settings, refuses, links, prefs }: Address): string {
  const query = new URLSearchParams({ scene })
  if (background) query.set('background', background)
  else if (theme !== 'dark') query.set('theme', theme)
  if (width !== WIDTH) query.set('width', String(width))
  if (height !== null) query.set('height', String(height))
  if (prefs.page !== null) query.set('page', prefs.page)
  if (prefs.panel) {
    if (prefs.panel.host !== prefs.page) query.set('host', prefs.panel.host)
    query.set('part', prefs.panel.part)
  }
  for (const key of ['style', 'colors', 'rate', 'saving', 'minutes', 'cores', 'scale', 'sort', 'line', 'signs'] as const) if (prefs[key] !== DEFAULTS[key]) query.set(key, String(prefs[key]))
  if (prefs.peaks) query.set('peaks', '1')
  for (const id of prefs.order) query.append('order', id)
  if (prefs.turned.join() !== turnedIn(scene).join()) for (const id of prefs.turned.length ? prefs.turned : ['none']) query.append('turned', id)
  if (settings.fahrenheit === true) query.set('unit', 'fahrenheit')
  const shows = settings[STATUS_BAR]
  if (isBar(shows)) query.set('bar', shows)
  const hosts = barHosts(settings[STATUS_BAR_HOSTS]).map(written)
  if (hosts.join('&') !== 'local') for (const one of hosts.length ? hosts : ['none']) query.append('in', one)
  if (!barOf(settings).others) query.set('others', 'off')
  for (const [key, value] of changesIn(usual, settingsIn(settings))) if (key !== 'fahrenheit') query.append('set', `${key}.${value}`)
  if (refuses) query.set('save', 'refused')
  if (!links) query.set('links', 'none')
  if (!live) query.set('live', '0')
  if (power) query.set('power', power)
  if (broken) query.set('broken', broken)
  if (wait !== undefined) query.set('wait', String(wait))
  if (over) query.set('over', over)
  if (write) query.set('write', write)
  if (tried) query.set('try', tried)
  if (aliases) query.set('aliases', aliases)
  for (const is of wsls ?? []) query.append('wsl', is)
  return `?${query}`
}
