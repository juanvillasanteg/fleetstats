// What Orca's command line would answer about this computer with no host paired, for the worker
// that runs without Orca (local-worker.ts).
import os from 'node:os'

type Computer = Pick<typeof os, 'totalmem' | 'freemem' | 'cpus' | 'loadavg'>

/** The `result` of `orca <command> …`; null for what is not asked for here. */
export function cliAnswer(command: string | undefined, platform: string = process.platform, computer: Computer = os): unknown {
  if (command === 'environment') return { environments: [] }
  if (command !== 'diagnostics') return null
  return {
    collectedAt: Date.now(),
    host: {
      totalMemory: computer.totalmem(),
      freeMemory: computer.freemem(),
      // Node gives what is available on Linux, and elsewhere only what is free, as Orca says when it
      // can do no better: the worker then knows which of these figures to believe.
      availableMemorySource: platform === 'linux' ? 'proc-meminfo' : 'free-memory',
      cpuCoreCount: computer.cpus().length,
      loadAverage1m: computer.loadavg()[0]
    }
  }
}
