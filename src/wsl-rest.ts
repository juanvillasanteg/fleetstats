// When a WSL of this Windows has nothing to read and nothing wrong: it is off, or on with nobody using it. In one place for
// whoever reads it (src/poller.ts), the status bar and the panel to tell it from a host that is off in the same way.
import type { SshProblem, WslProblem } from './model.ts'

const RESTS = { 'wsl-off': 'off', 'wsl-idle': 'unused' } as const satisfies Partial<Record<WslProblem, string>>
export type Resting = keyof typeof RESTS
export type Rest = (typeof RESTS)[Resting]

/** How it rests, by why it was not read; null when it does not. */
export const restBy = (problem: SshProblem | WslProblem | null | undefined): Rest | null => (problem && Object.hasOwn(RESTS, problem) ? RESTS[problem as Resting] : null)
export const restOf = ({ wsl }: { wsl?: { problem?: WslProblem | null } }): Rest | null => restBy(wsl?.problem)
