// What stands in for Orca's command line when the worker runs without it (tools/cli-answers.ts):
// before the first sample, that is all there is to show of this computer. Every value is invented.
import type os from 'node:os'
import { assert, test } from 'orca/testing'
import { DEFAULT_HEALTH } from '../src/health.ts'
import { mergeMachine } from '../src/merge.ts'
import type { MachineState } from '../src/model.ts'
import { parseDiagnostics, parseEnvelope, parseEnvironments } from '../src/parse.ts'
import { cliAnswer } from '../tools/cli-answers.ts'

const GIB = 2 ** 30

/** A computer with nothing read of it but the diagnostics. */
function before(platform: string, load: number): MachineState {
  const computer = { totalmem: () => 16 * GIB, freemem: () => 4 * GIB, cpus: () => Array.from({ length: 8 }, () => ({}) as os.CpuInfo), loadavg: () => [load, load, load] }
  const diag = parseDiagnostics(parseEnvelope(JSON.stringify({ ok: true, result: cliAnswer('diagnostics', platform, computer) }), ''))
  assert.ok(diag, 'the answer is understood')
  return mergeMachine({ id: 'local', name: 'desk', kind: 'local', status: 'online', now: 1_000, lastSeenAt: 1_000, latencyMs: null, error: null, local: null, diag, platform, health: DEFAULT_HEALTH })
}

test('Linux: its load and its memory are figures', () => {
  const { load, cpu, memory } = before('linux', 2)
  assert.deepEqual([load?.one, cpu.percent, memory?.percent, memory?.reliable], [2, 25, 75, true])
  assert.equal(before('linux', 0).cpu.percent, 0, 'and an idle one is at 0')
})

test('Windows has no load average: neither it nor a CPU worked out from it is 0', () => {
  const { load, cpu, memory } = before('win32', 0)
  assert.deepEqual([load, cpu.percent, memory?.percent, memory?.reliable], [null, null, 75, true])
})

test("a Mac's free memory is not how much it has left", () => {
  const { load, memory } = before('darwin', 2)
  assert.deepEqual([load?.one, memory?.kind, memory?.reliable], [2, 'unavailable', false])
})

test('no host is paired', () => {
  assert.deepEqual(parseEnvironments(parseEnvelope(JSON.stringify({ ok: true, result: cliAnswer('environment') }), '')), [])
})
