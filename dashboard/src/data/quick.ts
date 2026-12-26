// The status bar item, which opens the panel on its quick view. Orca tells only the worker that it was pressed,
// so a panel asks: as it opens, for it may be why it does, and whenever the worker says that it was pressed again.
import type { FleetOrca } from './binding.ts'

export function onQuick({ plugin }: FleetOrca, open: () => void): void {
  // A worker that does not know it, or does not answer, leaves the panel as it is.
  const ask = (): void => void plugin.request('fleet.quick').then((answer) => answer?.quick === true && open(), () => undefined)
  plugin.on('fleet.quick', ask)
  ask()
}
