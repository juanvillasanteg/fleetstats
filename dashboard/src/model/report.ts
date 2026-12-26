// The pages of GitHub that the panel opens. What is reported there is public, so its address says only what
// is written here: two versions, and which of the systems and processors below this computer has. Nothing
// that a host says goes in as it came.
import type { MachineView } from '../../../src/model.ts'
import { systemOf, type System } from './fleet.ts'

const SYSTEMS: Record<System, string> = { windows: 'Windows', mac: 'macOS', linux: 'Linux' }
const PROCESSORS: ReadonlySet<unknown> = new Set(['x64', 'arm64'])

/** A new issue, with the form of .github/ISSUE_TEMPLATE/problem.yml begun: its fields go by their `id`. What
 *  is not known is left for the person to write. */
export function reportAddress(repository: string, version: string, orca: string | null, machines: readonly Pick<MachineView, 'kind' | 'host'>[]): string {
  const local = machines.find(({ kind }) => kind === 'local')
  const named = local && systemOf(local)
  const system = [named && SYSTEMS[named], PROCESSORS.has(local?.host.arch) && local?.host.arch].filter(Boolean).join(', ')
  const versions = [`FleetStats ${version}`, orca && `Orca ${orca}`].filter(Boolean).join(', ')
  return `${repository}/issues/new?${new URLSearchParams({ template: 'problem.yml', version: versions, ...(system && { system }) })}`
}
