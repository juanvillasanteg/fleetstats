// The panel's icons: what is inside a 24 by 24 <svg> (Icon.svelte), drawn with a 2 px line.
export const ICONS = {
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/>',
  gpu: '<rect x="2.5" y="6" width="19" height="11" rx="2"/><circle cx="12" cy="11.5" r="2.7"/><path d="M6 17v3M10 17v3"/>',
  vram: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  memory: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M7 11v2M12 11v2M17 11v2M6 17v3M10 17v3M14 17v3M18 17v3"/>',
  temperature: '<path d="M14 14.5V5a2 2 0 0 0-4 0v9.5a4 4 0 1 0 4 0zM12 10v7"/>',
  power: '<path d="M13 2 5 13.5h6L10 22l9-12h-6.5z"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 10.5v3M5.5 10.5v3M9 10.5v3"/>',
  network: '<path d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4"/>',
  disk: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  processes: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
  hosts: '<path d="M4 5h16v5H4zM4 14h16v5H4z"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  warning: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.2M12 17h.01"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>'
} as const
export type IconName = keyof typeof ICONS
