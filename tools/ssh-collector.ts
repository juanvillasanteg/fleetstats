// Each SSH connection owns one sampler. EOF ends it, and an idle connection does no work.
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { createInterface } from 'node:readline'
import { version } from '../orca-plugin.json'
import { BEACON_INTERVAL_MS, encodeBeacon } from '../src/beacon.ts'
import { LinuxProcessSampler } from '../src/linux-processes.ts'
import { LinuxSystemReader } from '../src/linux-system.ts'
import { encodeProcessLine } from '../src/process-line.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'

async function serve(): Promise<void> {
  if (process.platform !== 'linux') throw new Error('The SSH collector requires Linux')
  const sampler = new LocalSampler(realOs, null, undefined, {}, new LinuxSystemReader())
  const processes = new LinuxProcessSampler({ cores: () => cpus().length })
  const run = randomBytes(4).toString('hex')
  let seq = 0
  const requests = createInterface({ input: process.stdin, terminal: false })
  // Whether the last attempt to list processes gave a table: what a reading without one says.
  let listable = true
  for await (const request of requests) {
    // `sample`: a reading with every process, which costs this machine far more than the rest of
    // it. `reading`: one without, for a worker that asks for the list only when it is wanted.
    // Either followed by ` watched` while a panel shows this machine, which has its GPU and its
    // temperatures read more often.
    const [kind, flag, ...rest] = request.split(' ')
    if ((kind !== 'sample' && kind !== 'reading') || (flag !== undefined && flag !== 'watched') || rest.length > 0) throw new Error('Expected a sample request')
    const withProcesses = kind === 'sample'
    const [, table, meminfo] = await Promise.all([sampler.prepare(flag === 'watched'), withProcesses ? processes.publishTable() : null, readFile('/proc/meminfo', 'utf8')])
    const meta = { run, seq: ++seq, intervalMs: BEACON_INTERVAL_MS }
    const line = table && encodeProcessLine(table, { ...meta, full: true })
    if (withProcesses) listable = !!line
    const sample = sampler.sample()
    const available = Number(meminfo.match(/^MemAvailable:\s+(\d+) kB/m)?.[1]) * 1024
    if (available >= 0 && available <= sample.memory.total) sample.memory.free = available
    const beacon = encodeBeacon(sample, { ...meta, version, processes: listable ? true : 'unavailable' })
    if (!beacon) throw new Error('Invalid Linux sample')
    if (line) console.log(line)
    console.log(beacon)
  }
  // EOF: the session is over. Nothing still running (PowerShell asked for a WSL host's thermal
  // zone) keeps the collector alive past it.
  process.exit(0)
}

void serve().catch((error) => {
  console.error(error)
  process.exit(1)
})
