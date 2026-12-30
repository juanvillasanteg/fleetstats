// What is chosen from in several places: in the menus of options of the overview and of the page of a host, in those of the
// ways to add a computer or to see more of one, wherever they open from, and in what is on or off.
import type { Way } from '../model/add.ts'
import { say } from '../text/index.ts'
import type { Item } from './Menu.svelte'
import type { Panel } from './panel.svelte.ts'

export const onOff = (): { value: boolean; text: string }[] => [{ value: false, text: say('settings.off') }, { value: true, text: say('settings.on') }]

/** Stops the readings, or lets them go on. What it does says how they are too. */
export function pauseItem(panel: Panel): Item {
  const does = panel.paused ? 'resume' : 'pause'
  return { text: say(`menu.${does}`), spoken: say(`menu.${does}.spoken`), icon: panel.paused ? 'play' : 'pause', act: () => panel.pause() }
}

export const settingsItem = (panel: Panel): Item => ({ text: say('menu.settings'), icon: 'system', act: () => panel.openSettings() })

/** The ways to add a computer or, with its `id`, to see more of a host. */
export const waysOf = (panel: Panel, id: string | null = null, ways: readonly Way[] = ['ssh', 'orca']): Item[] =>
  ways.map((way): Item => {
    if (way === 'ssh') return { text: say('add.ssh'), detail: say(id === null ? 'add.ssh.about' : 'more.ssh.about'), icon: 'terminal', act: () => panel.connect(id) }
    const plugged = { icon: 'plug' as const, act: () => panel.add(id) }
    if (way === 'orca') return { text: say('add.orca'), detail: say('add.orca.about'), ...plugged }
    return { text: say('more.plugin'), ...(way !== 'unknown' && { detail: say(`more.way.${way}`) }), ...plugged }
  })
