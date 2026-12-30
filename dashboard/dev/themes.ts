// What Orca sets on a frame.
type Tokens = { background: string; foreground: string; 'muted-foreground': string; border: string; popover: string; destructive: string; ring: string }

/** The two that everything is tried with. */
export const THEMES = {
  dark: { background: '#0d0d0d', foreground: '#d3d7cf', 'muted-foreground': '#989a95', border: '#262626', popover: '#171717', destructive: '#ff6568', ring: '#8c8c8c' },
  light: { background: '#ffffff', foreground: '#1c1c1c', 'muted-foreground': '#6b6b6b', border: '#e5e5e5', popover: '#ffffff', destructive: '#dc2626', ring: '#8c8c8c' }
} satisfies Record<string, Tokens>
export type Theme = keyof typeof THEMES

/** And with its "Match terminal", which has as many as there are themes for a terminal: the background and the text of some of
 *  them, with what Orca 1.4.321 makes of them. It is dark or light by which of white and black is read better over it, and
 *  both texts go towards that one until they are read. #0a0a0a and #ffffff are Orca's own. */
const TERMINALS: [background: string, theme: Theme, foreground: string, muted: string][] = [
  ['#000000', 'dark', '#ffffff', '#b2b2b2'],
  ['#0a0a0a', 'dark', '#f0f0f0', '#acacac'],
  ['#0d0d0d', 'dark', '#d3d7cf', '#989a95'],
  ['#1e1e1e', 'dark', '#d4d4d4', '#9d9d9d'],
  ['#282c34', 'dark', '#abb2bf', '#a3a7b0'],
  ['#002b36', 'dark', '#8f9fa0', '#8d9ea1'],
  ['#707070', 'dark', '#ffffff', '#f4f4f4'],
  ['#808080', 'light', '#000000', '#171717'],
  ['#fdf6e3', 'light', '#56696f', '#5f6868'],
  ['#f5f5f5', 'light', '#383a42', '#606166'],
  ['#ffffff', 'light', '#0a0a0a', '#696969']
]
const mix = (share: number, foreground: string, background: string): string => `color-mix(in srgb, ${foreground} ${share}%, ${background})`
/** Each by its background, without the #. */
export const BACKGROUNDS = new Map(TERMINALS.map(([background, theme, foreground, muted]) =>
  [background.slice(1), { theme, tokens: { ...THEMES[theme], background, foreground, 'muted-foreground': muted, popover: mix(5, foreground, background), border: mix(10, foreground, background) } satisfies Tokens }] as const))
