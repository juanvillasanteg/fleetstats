// The real worker outside Orca, reading only the computer it runs on: what the development page
// shows as real readings. dashboard/dev/real-readings.ts starts it, is the only one that can talk
// to it, and takes it along when it ends. It publishes nothing, sends no alerts, reads no other
// host and saves nothing.
import os from 'node:os'
import type { CommandRunner } from '../src/cli.ts'
import { startMonitor, type WorkerOrca } from '../src/monitor.ts'
import { realDeps } from '../src/worker.ts'

type Ask = { id: number; name: string; input: unknown }

const say = (message: object): void => void (process.connected && process.send!(message))
const handlers = new Map<string, (input: unknown) => unknown>()
const nothing = { dispose() {} }

const orca = {
  settings: { get: async () => ({ beacon: false, backgroundMonitoring: false, memoryAlerts: false }), onDidChange: () => nothing },
  panels: {
    handle(name: string, handler: (input: unknown) => unknown) {
      handlers.set(name, handler)
      return nothing
    },
    post: (event: string, payload: unknown) => say({ event, payload })
  },
  host: { call: () => Promise.reject(Object.assign(new Error('There is no Orca here'), { code: 'unavailable' })) },
  commands: { register: () => nothing },
  log: (line: string) => console.log(line)
} as unknown as WorkerOrca

/** What Orca's command line would answer, with no host paired. */
const answers: Record<string, () => unknown> = {
  environment: () => ({ environments: [] }),
  diagnostics: () => ({ collectedAt: Date.now(), host: { totalMemory: os.totalmem(), freeMemory: os.freemem(), cpuCoreCount: os.cpus().length, loadAverage1m: os.loadavg()[0] } })
}
const run: CommandRunner = async ([command]) => {
  const result = answers[command!]?.() ?? null
  return { code: 0, stdout: JSON.stringify({ ok: true, result }), stderr: '', timedOut: false, truncated: false, durationMs: 0, spawnError: null }
}

const monitor = await startMonitor(orca, {
  ...realDeps(new Map()),
  resolveCli: () => ({ path: null, source: null, tried: [], error: null }),
  createRunner: () => ({ run, stop() {} })
})

process.on('message', async ({ id, name, input }: Ask) => {
  try {
    const handler = handlers.get(name)
    if (!handler) throw Object.assign(new Error(`no handler for ${name}`), { code: 'unknown_method' })
    say({ id, result: await handler(input) })
  } catch (error) {
    const { code, message } = error as { code?: string; message: string }
    say({ id, error: { code, message } })
  }
})
// Ctrl+C reaches this process too: it ends as the server does, putting away what it started.
process.on('SIGINT', () => {})
process.on('disconnect', () => void monitor.stop().finally(() => process.exit()))
