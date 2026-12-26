// The pages of GitHub that the panel opens. What is reported there is public, so its address says only what
// is written here: two versions, and which of the systems and processors below this computer has. Nothing
// that a host says goes in as it came.
import type { MachineView } from '../../../src/model.ts'

export const REPOSITORY = 'https://github.com/juanvillasanteg/fleetstats'

const SYSTEMS: ReadonlyMap<unknown, string> = new Map([['win32', 'Windows'], ['darwin', 'macOS'], ['linux', 'Linux']])
const PROCESSORS: ReadonlySet<unknown> = new Set(['x64', 'arm64'])

/** A new issue, with the form of .github/ISSUE_TEMPLATE/problem.yml begun: its fields go by their `id`. What
 *  is not known is left for the person to write. */
export function reportAddress(version: string, orca: string | null, machines: readonly Pick<MachineView, 'kind' | 'host'>[]): string {
  const { platform, arch } = machines.find(({ kind }) => kind === 'local')?.host ?? {}
  const system = [SYSTEMS.get(platform), PROCESSORS.has(arch) && arch].filter(Boolean).join(', ')
  const versions = [`FleetStats ${version}`, orca && `Orca ${orca}`].filter(Boolean).join(', ')
  return `${REPOSITORY}/issues/new?${new URLSearchParams({ template: 'problem.yml', version: versions, ...(system && { system }) })}`
}
