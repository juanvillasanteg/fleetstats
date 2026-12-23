import { mount } from 'svelte'
import type { FrameOrca } from './data/feed.ts'
import { say } from './text/index.ts'
import App from './ui/App.svelte'
import { Panel } from './ui/panel.svelte.ts'
import './ui/panel.css'
import './charts/charts.css'

const target = document.getElementById('app')!
const orca = (window as { orca?: Partial<FrameOrca> }).orca
if (orca?.plugin) mount(App, { target, props: { panel: new Panel(orca as FrameOrca) } })
else target.textContent = say('fleet.outside')
