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
  /** False when it was not kept. */
  save(id: string | null, alias: string, anyway: boolean): Promise<boolean>
  remove(id: string): Promise<boolean>
}

export function sshLine({ plugin }: FleetOrca): SshLine {
  const done = (name: string, input: unknown): Promise<boolean> => plugin.request(name, input, { timeoutMs: ANSWER_MS }).then((answer) => answer?.ok === true, () => false)
  return {
    setup: () => plugin.request('fleet.ssh', undefined, { timeoutMs: ANSWER_MS }),
    test: (id, alias) => plugin.request('fleet.testSsh', { id, alias }, { timeoutMs: TEST_MS }),
    save: (id, alias, anyway) => done('fleet.saveSsh', { id, alias, anyway }),
    remove: (id) => done('fleet.removeSsh', { id })
  }
}
