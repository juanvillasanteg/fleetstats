// What the panel asks the worker about hosts over SSH, which no reading brings: how each one is
// connected to is private to this computer, and goes only where it is asked for.
import type { SshSetup, SshTest } from '../../../src/model.ts'
import type { FleetOrca } from './binding.ts'

/** Longer than the worker takes to give a connection up (src/ssh.ts). */
const TEST_MS = 45_000
const ANSWER_MS = 15_000

export type SshLine = {
  setup(): Promise<SshSetup>
  /** Connects to `alias`: only for the person who has just asked for it. */
  test(id: string | null, alias: string): Promise<SshTest>
  save(id: string | null, alias: string, anyway: boolean): Promise<Done>
  remove(id: string): Promise<Done>
  /** Says that a host is the paired one it looks the same as; gives the id of that one, or null. */
  join(id: string): Promise<string | null>
}
/** Whether something was done, or why it was not. */
export type Done = 'done' | 'untested' | 'full' | 'failed'

export function sshLine({ plugin }: FleetOrca): SshLine {
  const ask = (name: string, input: unknown): Promise<any> => plugin.request(name, input, { timeoutMs: ANSWER_MS }).catch(() => null)
  const done = async (name: string, input: unknown): Promise<Done> => {
    const answer = await ask(name, input)
    if (answer?.ok === true) return 'done'
    return answer?.why === 'untested' || answer?.why === 'full' ? answer.why : 'failed'
  }
  return {
    setup: () => plugin.request('fleet.ssh', undefined, { timeoutMs: ANSWER_MS }),
    test: (id, alias) => plugin.request('fleet.testSsh', { id, alias }, { timeoutMs: TEST_MS }),
    save: (id, alias, anyway) => done('fleet.saveSsh', { id, alias, anyway }),
    remove: (id) => done('fleet.removeSsh', { id }),
    join: async (id) => (await ask('fleet.joinSsh', { id }))?.id ?? null
  }
}
