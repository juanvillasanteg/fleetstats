// What the panel asks the worker about hosts over SSH, which no reading brings: how each one is
// connected to is private to this computer, and goes only where it is asked for.
import type { SshSetup, SshTest, SshTo } from '../../../src/model.ts'
import type { FleetOrca } from './binding.ts'

/** Longer than the worker takes to give a connection up (src/ssh.ts). */
const TEST_MS = 45_000
const ANSWER_MS = 15_000

export type SshLine = {
  setup(): Promise<SshSetup>
  /** Connects so: only for the person who has just asked for it. */
  test(id: string | null, to: SshTo): Promise<SshTest>
  /** `called`: the name for the host; as it is without one. `windows`: its Windows is shown too, when it is a WSL; as it
   *  is without that. */
  save(id: string | null, to: SshTo, anyway: boolean, more?: { called?: string; windows?: boolean }): Promise<Done>
  remove(id: string): Promise<Done>
  /** Shows the Windows of a WSL too from now on, or no more. */
  showWindows(id: string, on: boolean): Promise<Done>
  /** Says that a host is the paired one it looks the same as; gives the id of that one, or null. */
  join(id: string): Promise<string | null>
}
/** Whether something was done, or why it was not. Of what is `lost` nobody knows: the answer did not come in time. */
export type Done = 'done' | 'untested' | 'full' | 'failed' | 'lost'

const WHYS = ['untested', 'full', 'lost'] as const

export function sshLine({ plugin }: FleetOrca): SshLine {
  const ask = (name: string, input: unknown): Promise<any> => plugin.request(name, input, { timeoutMs: ANSWER_MS }).catch((error: unknown) => ({ why: (error as { code?: unknown } | null)?.code === 'timeout' ? 'lost' : 'failed' }))
  const done = async (name: string, input: unknown): Promise<Done> => {
    const answer = await ask(name, input)
    if (answer?.ok === true) return 'done'
    return WHYS.find((why) => why === answer?.why) ?? 'failed'
  }
  return {
    setup: () => plugin.request('fleet.ssh', undefined, { timeoutMs: ANSWER_MS }),
    test: (id, to) => plugin.request('fleet.testSsh', { id, ...to }, { timeoutMs: TEST_MS }),
    save: (id, to, anyway, { called, windows } = {}) => done('fleet.saveSsh', { id, ...to, anyway, ...(called && { called }), ...(windows && { windows }) }),
    remove: (id) => done('fleet.removeSsh', { id }),
    showWindows: (id, on) => done('fleet.sshWindows', { id, on }),
    join: async (id) => (await ask('fleet.joinSsh', { id }))?.id ?? null
  }
}
