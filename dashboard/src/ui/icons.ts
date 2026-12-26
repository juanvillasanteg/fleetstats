// The panel's icons: what is inside a 24 by 24 <svg> (Icon.svelte), drawn with a 2 px line.
const DRUM = '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'
export const ICONS = {
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M10 2v4M14 2v4M10 18v4M14 18v4M2 10h4M2 14h4M18 10h4M18 14h4"/>',
  gpu: '<rect x="2.5" y="6" width="19" height="11" rx="2"/><circle cx="12" cy="11.5" r="2.7"/><path d="M6 17v3M10 17v3"/>',
  memory: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M7 11v2M12 11v2M17 11v2M6 17v3M10 17v3M14 17v3M18 17v3"/>',
  temperature: '<path d="M14 14.5V5a2 2 0 0 0-4 0v9.5a4 4 0 1 0 4 0zM12 10v7"/>',
  power: '<path d="M13 2 5 13.5h6L10 22l9-12h-6.5z"/>',
  battery: '<rect x="2" y="7" width="17" height="10" rx="2"/><path d="M22 10.5v3M5.5 10.5v3M9 10.5v3"/>',
  network: '<path d="M8 4v15M4 15l4 4 4-4M16 20V5M12 9l4-4 4 4"/>',
  disk: DRUM,
  processes: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/>',
  hosts: '<path d="M4 5h16v5H4zM4 14h16v5H4z"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  left: '<path d="m15 5-7 7 7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  warning: '<path d="M12 4 2.8 19.5h18.4zM12 10v4.2M12 17h.01"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.2"/>',

  // What a program is for (model/kinds.ts). None is anybody's logo.
  browser: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3.5 4.5 3.5 13.5 0 18M12 3c-3.5 4.5-3.5 13.5 0 18"/>',
  editor: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/>',
  runtime: '<path d="M9.5 4C6.5 4 7 6 7 8.5S6 12 4 12c2 0 3 1 3 3.5S6.5 20 9.5 20M14.5 4c3 0 2.5 2 2.5 4.5S18 12 20 12c-2 0-3 1-3 3.5s.5 4.5-2.5 4.5"/>',
  compiler: '<path d="M13.5 9.5 4.5 18.5a1.8 1.8 0 0 0 2.5 2.5l9-9M10 6c3-3 6-3 8.5-.5L21 8l-5 5-5.5-5.5z"/>',
  database: DRUM,
  container: '<path d="M12 3 4 7v10l8 4 8-4V7zM4 7l8 4 8-4M12 11v10"/>',
  terminal: '<rect x="2.5" y="4" width="19" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  server: '<rect x="3.5" y="4" width="17" height="6.5" rx="1.5"/><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.5"/><path d="M7.5 7.2h.01M7.5 16.8h.01"/>',
  chat: '<path d="M4 5h16v11h-8.5L7 20.5V16H4z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7.5 8 6 8-6"/>',
  media: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M10 9v6l5-3z"/>',
  security: '<path d="M12 3 5 6v5c0 5 3 8 7 10 4-2 7-5 7-10V6z"/>',
  machine: '<rect x="3" y="3" width="13" height="13" rx="2"/><path d="M20.5 8v10.5a2 2 0 0 1-2 2H8"/>',
  files: '<path d="M3 6h6l2 2.5h10V19H3z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  desktop: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  system: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.8"/><path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5M5.3 5.3l2.4 2.4M16.3 16.3l2.4 2.4M5.3 18.7l2.4-2.4M16.3 7.7l2.4-2.4"/>',
  program: '<rect x="4.5" y="4.5" width="15" height="15" rx="4"/>'
} as const
export type IconName = keyof typeof ICONS
