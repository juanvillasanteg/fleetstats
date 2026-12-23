import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { BEACON_MAX_CHARS, BEACON_PREFIX, decodeBeacon } from './beacon.ts'
import { isEnvironmentId } from './bounds.ts'
import { SSH_PROCESS_MAX_CHARS, PROCESS_PREFIX } from './process-line.ts'
import { spawn } from './start.ts'

export interface RemoteReader {
  /** One reading: its beacon, and before it the machine's process list unless `processes` is
   *  false (listing every process costs the machine far more than the rest of a reading). */
  read(processes?: boolean, watched?: boolean): Promise<{ line: string }[]>
  close(): void
}

export function sshReaders(config: unknown): Map<string, RemoteReader> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Expected an SSH alias map')
  const readers = new Map<string, RemoteReader>()
  for (const [id, alias] of Object.entries(config)) {
    if (!isEnvironmentId(id) || typeof alias !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(alias)) {
      throw new Error('Invalid environment ID or SSH alias in ssh-hosts.json')
    }
    readers.set(id, new SshReader(alias))
  }
  return readers
}

export function loadSshReaders(): Map<string, RemoteReader> {
  try {
    return sshReaders(JSON.parse(readFileSync(new URL('../ssh-hosts.json', import.meta.url), 'utf8')))
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return new Map()
    throw error
  }
}

// The poller serializes requests per machine. Each response ends with one beacon.
class SshReader implements RemoteReader {
  private child: ChildProcessWithoutNullStreams | null = null
  private pending: { resolve: (lines: { line: string }[]) => void; reject: (error: Error) => void } | null = null
  private timer?: ReturnType<typeof setTimeout>
  private readonly alias: string

  constructor(alias: string) {
    this.alias = alias
  }

  private connect(): ChildProcessWithoutNullStreams {
    const env = { ...process.env }
    if (process.platform === 'win32' && !env.ProgramData && !env.PROGRAMDATA) {
      env.ProgramData = `${env.SystemDrive || env.SYSTEMDRIVE || 'C:'}\\ProgramData`
    }
    const child = spawn('ssh', [
      '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=6',
      '-o', 'ClearAllForwardings=yes', '-o', 'ForwardAgent=no', this.alias,
      'exec node "$HOME/.local/share/fleetstats/collector.mjs"'
    ], { env, windowsHide: true })
    this.child = child
    const fail = (error: Error) => {
      if (this.child === child) this.close(error)
    }
    child.on('error', fail)
    child.stdin.on('error', fail)
    child.stdout.on('error', fail)
    child.stderr.resume()
    child.on('close', code => fail(new Error(`SSH collector exited (${code})`)))
    let buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child) return
      buffer += chunk
      if (!this.pending || buffer.length > SSH_PROCESS_MAX_CHARS + BEACON_MAX_CHARS + 4) {
        return fail(new Error('Unexpected SSH collector output'))
      }
      if (!buffer.endsWith('\n')) return
      const lines = buffer.trimEnd().split('\n')
      if (lines.length === 1 && lines[0].startsWith(PROCESS_PREFIX)) return
      const last = lines.at(-1)
      if (lines.length > 2 || !last?.startsWith(BEACON_PREFIX) || !decodeBeacon(last)) {
        return fail(new Error('Invalid SSH collector response'))
      }
      buffer = ''
      this.pending.resolve(lines.map(line => ({ line })))
      this.pending = null
      clearTimeout(this.timer)
      this.timer = setTimeout(() => this.close(), 90_000)
    })
    return child
  }

  async read(processes = true, watched = false): Promise<{ line: string }[]> {
    if (this.pending) throw new Error('SSH reading already in progress')
    clearTimeout(this.timer)
    const child = this.child ?? this.connect()
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject }
      this.timer = setTimeout(() => this.close(new Error('SSH collector timed out')), 12_000)
      child.stdin.write(`${processes ? 'sample' : 'reading'}${watched ? ' watched' : ''}\n`)
    })
  }

  close(error = new Error('SSH collector stopped')): void {
    clearTimeout(this.timer)
    this.pending?.reject(error)
    this.pending = null
    this.child?.kill()
    this.child = null
  }
}
