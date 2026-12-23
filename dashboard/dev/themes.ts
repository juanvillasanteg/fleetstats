// What Orca's own themes set on a frame.
export const THEMES = {
  dark: { background: '#0d0d0d', foreground: '#d3d7cf', 'muted-foreground': '#989a95', border: '#262626', popover: '#171717', destructive: '#ff6568', ring: '#8c8c8c' },
  light: { background: '#ffffff', foreground: '#1c1c1c', 'muted-foreground': '#6b6b6b', border: '#e5e5e5', popover: '#ffffff', destructive: '#dc2626', ring: '#8c8c8c' }
}
export type Theme = keyof typeof THEMES
