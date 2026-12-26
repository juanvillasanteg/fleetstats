// What the menus of options of the overview and of the page of a host have in common.
import { say } from '../text/index.ts'
import type { Item } from './Menu.svelte'
import type { Panel } from './panel.svelte.ts'

/** Stops the readings, or lets them go on. What it does says how they are too. */
export function pauseItem(panel: Panel): Item {
  const does = panel.paused ? 'resume' : 'pause'
  return { text: say(`menu.${does}`), spoken: say(`menu.${does}.spoken`), icon: panel.paused ? 'play' : 'pause', act: () => panel.pause() }
}

export const settingsItem = (panel: Panel): Item => ({ text: say('menu.settings'), icon: 'system', act: () => panel.openSettings() })
