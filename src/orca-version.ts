// Which version of Orca this is, for who reports a problem. Orca does not say it to a plugin: its command does.
import { isPluginVersion } from './bounds.ts'
import type { CommandRunner } from './cli.ts'
import { parseEnvelope, record } from './parse.ts'

/** Null when it cannot be told. */
export async function readOrcaVersion(run: CommandRunner): Promise<string | null> {
  const { stdout, stderr } = await run(['status', '--json'], { timeoutMs: 10_000 })
  const envelope = parseEnvelope(stdout, stderr)
  const version = envelope.ok ? record(record(envelope.result).runtime).appVersion : null
  return isPluginVersion(version) ? version : null
}
