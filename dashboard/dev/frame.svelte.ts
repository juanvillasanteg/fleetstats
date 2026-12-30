// The real panel without Orca, inside the frame of the development page (Page.svelte): on invented
// hosts, or on the readings of this computer. It does what src/main.ts does, keeping hold of the
// panel so that the bar can change it without starting it again.
import { mount, untrack } from 'svelte'
import { StatusBar, type StatusBarView } from '../../src/status-bar.ts'
import type { Prefs } from '../src/data/prefs.ts'
import { lastOf } from '../src/model/coming.ts'
import { computersOf, label } from '../src/model/fleet.ts'
import type { Part } from '../src/model/host.ts'
import { partsOf } from '../src/model/page.ts'
import App from '../src/ui/App.svelte'
import { Panel } from '../src/ui/panel.svelte.ts'
import '../src/ui/panel.css'
import '../src/charts/charts.css'
import { readAddress, writeAddress, type Address } from './address.ts'
import { fakeOrca } from './fake-orca.ts'
import { realOrca, shell } from './real-orca.ts'
import { SCENES, withWsls } from './samples.ts'
import { BACKGROUNDS, THEMES } from './themes.ts'

/** What the bar can ask of the frame. */
export type Asked = Pick<Address, 'theme' | 'background'> & { prefs: Partial<Prefs> }
/** What the frame tells the bar: what is open and chosen, and what there is to open. */
export type Told = { prefs: Prefs; settings: Address['settings']; hosts: { id: string; name: string; parts: { part: Part; name: string }[] }[] }

/** And what the status bar of Orca would say of those hosts, with each reading. */
export type InBar = { item: StatusBarView }

const address = readAddress(location.search)

function dress({ theme, background }: Pick<Address, 'theme' | 'background'>): void {
  Object.assign(address, { theme, background })
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  root.classList.add(theme)
  for (const [name, value] of Object.entries(BACKGROUNDS.get(background ?? '')?.tokens ?? THEMES[theme])) root.style.setProperty(`--orca-${name}`, value)
}
dress(address)

// The panel remembers what the address says, and the browser nothing: two tabs do not mix.
if (address.scene !== 'real') address.prefs.last = lastOf(computersOf(address.wsls ? withWsls(address.wsls, Date.now()) : SCENES[address.scene](Date.now()), address.prefs.order), () => 'graphs')
Object.defineProperty(window, 'localStorage', { value: { getItem: () => JSON.stringify(address.prefs), setItem() {} } })
const { scene, live, power, broken, wait, over, aliases, wsls, settings, refuses, links } = address
const orca = scene === 'real' ? realOrca({ ...settings }) : { ...fakeOrca({ scene, live, broken, wait, settings, refuses, ssh: address.try ?? 'same', ...(power && { power }), ...(aliases && { aliases: [] }), ...(wsls && { wsls }) }).orca, shell: links ? shell : undefined }
const panel = new Panel(orca)
mount(App, { target: document.getElementById('app')!, props: { panel } })
/** Opens how a host is connected to, or how to add one with a null `id`, and does there what the address says, as
 *  a person would. */
function connect(id: string | null): void {
  panel.connect(id)
  const setup = panel.setup!
  const { write, try: tried } = address
  // Once the names have come.
  setTimeout(() => {
    if (write !== null || (tried && (id === null || tried === 'no-alias' || !setup.known?.aliases.includes('render')))) {
      setup.show('new')
      setup.write('address', write ?? (tried === 'no-alias' ? 'rendr' : 'nas'), true)
    } else if (tried) {
      setup.show('config')
      setup.search('render')
    }
    if (tried) void setup.test()
  })
}

let told = ''
$effect.root(() => {
  // Once the host that is open under it has come, if there is one, or it is known not to be there.
  let isDue = over !== null
  $effect(() => {
    const { page: id, panel: part } = address.prefs
    const under = id ?? part?.host ?? null
    if (!isDue || (under !== null && !panel.listed && !panel.machines.some((machine) => machine.id === under))) return
    isDue = false
    untrack(() => {
      if (over === 'add') panel.add(id)
      else if (over === 'ssh') connect(id)
      else {
        panel.openSettings()
        if (over && over !== 'settings') panel.openSection(over)
      }
    })
  })
  $effect(() => {
    // Again with each one that changes.
    void panel.kept
    const hosts = panel.machines.map((machine) => ({ id: machine.id, name: label(machine), parts: partsOf(panel.hostOf(machine)).map(({ part, name }) => ({ part, name })) }))
    const now: Told = { prefs: $state.snapshot(panel.prefs), settings: { ...orca.settings.values }, hosts }
    const text = JSON.stringify(now)
    // Every reading comes this way, and hardly any changes this.
    if (text === told) return
    told = text
    address.prefs = now.prefs
    address.settings = now.settings
    // Its own address too, so that it is the same after the code changes and it starts again.
    history.replaceState(null, '', writeAddress(address))
    parent.postMessage(now, location.origin)
  })
})
const bar = new StatusBar()
$effect.root(() => {
  $effect(() => {
    const { machines, now, listed } = panel
    if (panel.bar) parent.postMessage({ item: bar.see(machines, { bar: panel.bar, listed, now }) } satisfies InBar, location.origin)
  })
})
addEventListener('message', ({ origin, source, data }: MessageEvent<Asked>) => {
  if (origin !== location.origin || source !== parent || parent === window) return
  dress(data)
  panel.choose(data.prefs)
})
