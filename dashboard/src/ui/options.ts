// What the menus of options of the overview and of the page of a host have in common.
import { say } from '../text/index.ts'
import type { Item } from './Menu.svelte'
import type { Panel } from './panel.svelte.ts'

/** Stops the readings, or lets them go on. What it does says how they are too. */
export const pauseItem = (panel: Panel): Item => ({
  ...(panel.paused ? { text: say('menu.resume'), spoken: say('menu.resume.spoken'), icon: 'play' } : { text: say('menu.pause'), spoken: say('menu.pause.spoken'), icon: 'pause' }),
  act: () => panel.pause()
})

export const settingsItem = (panel: Panel): Item => ({ text: say('menu.settings'), icon: 'system', act: () => panel.openSettings() })
