// What a host is called, wherever a person reads it: in the panel and in the status bar.
import type { MachineState } from './model.ts'

/** This computer's own name says less than that it is this one's Windows. */
export const label = ({ kind, host, name }: Pick<MachineState, 'kind' | 'host' | 'name'>): string => (kind === 'local' && host.platform === 'win32' ? 'Windows' : name)
