// The real panel without Orca, inside the frame of the development page (Page.svelte): on invented
// hosts, or on the readings of this computer. It does what src/main.ts does, keeping hold of the
// panel so that the bar can change it without starting it again.
import { mount } from 'svelte'
import type { Prefs } from '../src/data/prefs.ts'
import { label } from '../src/model/fleet.ts'
import type { Part } from '../src/model/host.ts'
import { partsOf } from '../src/model/page.ts'
import App from '../src/ui/App.svelte'
import { Panel } from '../src/ui/panel.svelte.ts'
import '../src/ui/panel.css'
import '../src/charts/charts.css'
import { readAddress, writeAddress, type Address } from './address.ts'
import { fakeOrca } from './fake-orca.ts'
import { realOrca, shell } from './real-orca.ts'
import { SCENES } from './samples.ts'
import { THEMES, type Theme } from './themes.ts'

/** What the bar can ask of the frame. */
export type Asked = { theme: Theme; prefs: Partial<Prefs> }
/** What the frame tells the bar: what is open and chosen, and what there is to open. */
export type Told = Pick<Address, 'prefs' | 'quick' | 'fahrenheit' | 'statusBar'> & { hosts: { id: string; name: string; parts: { part: Part; name: string }[] }[] }

const address = readAddress(location.search)

function dress(theme: Theme): void {
  address.theme = theme
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  root.classList.add(theme)
  for (const [name, value] of Object.entries(THEMES[theme])) root.style.setProperty(`--orca-${name}`, value)
}
dress(address.theme)

// The panel remembers what the address says, and the browser nothing: two tabs do not mix.
if (address.scene !== 'real') address.prefs.hosts = SCENES[address.scene](Date.now()).length
Object.defineProperty(window, 'localStorage', { value: { getItem: () => JSON.stringify(address.prefs), setItem() {} } })
const { scene, live, broken, wait, over, aliases, quick, fahrenheit, statusBar, refuses, links } = address
const panel = new Panel(scene === 'real' ? realOrca({ fahrenheit, statusBar }) : { ...fakeOrca({ scene, live, broken, wait, fahrenheit, statusBar, refuses, ssh: address.try ?? 'same', ...(aliases && { aliases: [] }) }).orca, shell: links ? shell : undefined })
if (quick) {
  const { page, panel: part } = address.prefs
  panel.openQuick()
  if (page !== null || part) panel.show({ page, panel: part })
}
mount(App, { target: document.getElementById('app')!, props: { panel } })
if (over === 'settings') panel.openSettings()
if (over === 'ssh') {
  const id = address.prefs.page
  panel.connect(id)
  // As a person would: a name, and then the button.
  if (address.try) {
    panel.setup!.write(address.try === 'no-alias' ? 'rendr' : id ? 'render' : 'nas')
    void panel.setup!.test()
  }
}

let told = ''
$effect.root(() => {
  $effect(() => {
    const hosts = panel.machines.map((machine) => ({ id: machine.id, name: label(machine), parts: partsOf(panel.hostOf(machine)).map(({ part, name }) => ({ part, name })) }))
    const { quick, fahrenheit, statusBar } = panel
    const now: Told = { prefs: $state.snapshot(panel.prefs), quick: quick !== null, fahrenheit: fahrenheit ?? address.fahrenheit, statusBar: statusBar ?? address.statusBar, hosts }
    const text = JSON.stringify(now)
    // Every reading comes this way, and hardly any changes this.
    if (text === told) return
    told = text
    const { hosts: _, ...chosen } = now
    Object.assign(address, chosen)
    // Its own address too, so that it is the same after the code changes and it starts again.
    history.replaceState(null, '', writeAddress(address))
    parent.postMessage(now, location.origin)
  })
})
addEventListener('message', ({ origin, source, data }: MessageEvent<Asked>) => {
  if (origin !== location.origin || source !== parent || parent === window) return
  dress(data.theme)
  const { page, panel: part, ...chosen } = data.prefs
  panel.choose(chosen)
  if (page !== undefined || part !== undefined) panel.show({ ...(page !== undefined && { page }), ...(part !== undefined && { panel: part }) })
})
