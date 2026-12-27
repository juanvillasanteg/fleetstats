import { assert, describe, test } from 'orca/testing'
import { READ_PLUGIN_IDS } from '../src/monitor.ts'
import {
  findPluginKeys,
  parseDiagnostics,
  parseEnvelope,
  parseEnvironments,
  parseLocalHostName,
  parseLogs
} from '../src/parse.ts'
import { decodeBeacon, encodeBeacon } from '../src/beacon.ts'
import { clipText } from '../src/bounds.ts'
import { fixtureText, localSample } from './helpers.ts'

describe('parseEnvelope', () => {
  test('reads an ok answer and its _meta', () => {
    const env = parseEnvelope(fixtureText('diagnostics-remote.json'))
    assert.equal(env.ok, true)
    if (env.ok) assert.equal(env.meta?.runtimeId, 'rt-remote-0001')
  })

  test('reads the error envelope the CLI prints on stdout when it exits 1', () => {
    const env = parseEnvelope(fixtureText('error-unknown-environment.json'))
    assert.equal(env.ok, false)
    if (!env.ok) {
      assert.equal(env.code, 'invalid_argument')
      assert.match(env.message, /Unknown Orca server/)
    }
  })

  test('finds JSON after a stray line, and falls back to stderr', () => {
    const warned = parseEnvelope('warning: something\n{"ok":true,"result":{"x":1}}')
    assert.equal(warned.ok, true)
    const fromStderr = parseEnvelope('', '{"ok":false,"error":{"code":"unavailable","message":"down"}}')
    assert.deepEqual(fromStderr, { ok: false, code: 'unavailable', message: 'down' })
  })

  test('turns non-JSON output into bad_output with a hint', () => {
    const env = parseEnvelope('', 'bash: orca: command not found\n')
    assert.deepEqual(env, { ok: false, code: 'bad_output', message: 'bash: orca: command not found' })
  })
})

describe('parseDiagnostics', () => {
  test('maps the host', () => {
    const sample = parseDiagnostics(parseEnvelope(fixtureText('diagnostics-remote.json')))
    assert.ok(sample)
    assert.equal(sample.collectedAt, 1_800_000_000_000)
    assert.equal(sample.runtimeId, 'rt-remote-0001')
    assert.equal(sample.host.cores, 8)
    assert.equal(sample.host.load1, 6)
    assert.equal(sample.host.memoryPercent, 50)
    assert.equal(sample.host.availableMemorySource, 'memory-pressure')
  })

  test('refuses an answer without a host block, and error envelopes', () => {
    assert.equal(parseDiagnostics(parseEnvelope('{"ok":true,"result":{"app":{}}}')), null)
    assert.equal(parseDiagnostics(parseEnvelope(fixtureText('error-unknown-environment.json'))), null)
  })

  test('clamps nonsense numbers', () => {
    const env = parseEnvelope(
      JSON.stringify({ ok: true, result: { host: { totalMemory: 100, availableMemory: 500, usedMemory: -3, memoryUsagePercent: 140, cpuCoreCount: 0, loadAverage1m: -1 } } })
    )
    const sample = parseDiagnostics(env)
    assert.ok(sample)
    assert.equal(sample.host.availableMemory, 100)
    assert.equal(sample.host.usedMemory, 0)
    assert.equal(sample.host.memoryPercent, 100)
    assert.equal(sample.host.cores, 1)
    assert.equal(sample.host.load1, 0)
  })
})

describe('parseEnvironments', () => {
  test('keeps one entry per runtime, drops the local runtime and entries without an id', () => {
    const list = parseEnvironments(parseEnvelope(fixtureText('environments.json')), 'rt-local-0000')
    assert.deepEqual(list, [
      { id: 'env-0001', name: 'Build Box', runtimeId: 'rt-remote-0001' },
      { id: 'env-0002', name: 'Render Node', runtimeId: 'rt-remote-0002' }
    ])
  })

  test('says which ones Orca does not find by the name that is shown', () => {
    const named = (...names: unknown[]) => parseEnvelope(JSON.stringify({ ok: true, result: { environments: names.map((name, i) => ({ id: `env-${i}`, name, runtimeId: i < 2 ? 'rt-0' : `rt-${i}` })) } }))
    const only = (...names: unknown[]): string[] => parseEnvironments(named(...names)).filter(({ idOnly }) => idOnly).map(({ id }) => id)
    assert.deepEqual(only('web', 'db', 'Ana’s Mac', 'a "b" $c'), [], 'whatever a name has')
    assert.deepEqual(only('web', 'db', 'nas', 'nas'), ['env-2', 'env-3'], 'two with the same one')
    assert.deepEqual(only('web', 'web', 'nas'), ['env-0'], 'also when the other is the same computer, paired twice')
    // Orca takes these for the same name, and then for none of them: it asks for the id.
    for (const [one, other] of [['web', 'Web'], ['web', ' web'], ['web', '"web"'], ["' Web '", 'web'], ['caf\u00e9', 'cafe\u0301'], ['ÁGORA', 'ágora']]) {
      assert.deepEqual(only('db', 'db-2', one, other, 'nas'), ['env-2', 'env-3'], `${one} and ${other}`)
    }
    assert.deepEqual(only('web', 'db', 'web"', "we'b", '"', ''), ['env-5'], 'quotes count but for a pair around it')
    assert.deepEqual(only(' nas ', 'db', 'n'.repeat(200), null, '\u202egpj'), ['env-0', 'env-2', 'env-3', 'env-4'])
    assert.deepEqual(only('env-2', 'db', 'nas'), ['env-0'], 'the id of another goes first')
    for (const name of ['local', 'LOCAL', '"local"', "' Local '"]) assert.deepEqual(only(name, 'db', 'locals', 'my local'), ['env-0'], `${name} stands for this computer`)
  })

  test('answers nothing for an error', () => {
    assert.deepEqual(parseEnvironments(parseEnvelope(fixtureText('error-unknown-environment.json'))), [])
  })
})

describe('findPluginKeys', () => {
  test('matches the id after the publisher, running copies first', () => {
    const info = findPluginKeys(parseEnvelope(fixtureText('plugins.json')), ['fleetstats', 'fleet-monitor'])
    assert.deepEqual(info, { state: 'running', keys: ['local.fleetstats', 'example-owner.fleetstats'] })
  })

  test('finds FleetStats and Fleet Monitor, a running copy first and FleetStats before the other', () => {
    const found = (...plugins: [pluginKey: string, status: string][]) =>
      findPluginKeys(parseEnvelope(JSON.stringify({ ok: true, result: { plugins: plugins.map(([pluginKey, status]) => ({ pluginKey, status })) } })), READ_PLUGIN_IDS)
    assert.deepEqual(found(['someone.fleet-monitor', 'running'], ['local.fleetstats', 'running'])?.keys, ['local.fleetstats', 'someone.fleet-monitor'])
    assert.deepEqual(found(['local.fleetstats', 'idle'], ['someone.fleet-monitor', 'running'])?.keys, ['someone.fleet-monitor', 'local.fleetstats'])
    assert.deepEqual(found(['local.my-fleetstats', 'running'], ['local.other', 'running']), { state: 'absent', keys: [] })
  })

  test('says of Fleet Monitor alone that FleetStats is not there, and that it is another that may be read while it can be', () => {
    const found = (...plugins: [pluginKey: string, status: string][]) => findPluginKeys(parseEnvelope(JSON.stringify({ ok: true, result: { plugins: plugins.map(([pluginKey, status]) => ({ pluginKey, status })) } })), READ_PLUGIN_IDS)
    for (const status of ['running', 'idle']) assert.deepEqual(found(['someone.fleet-monitor', status]), { state: 'other', keys: ['someone.fleet-monitor'] })
    for (const status of ['disabled', 'pending', 'errored']) assert.deepEqual(found(['someone.fleet-monitor', status]), { state: 'absent', keys: [] })
    assert.deepEqual(found(['someone.fleet-monitor', 'running'], ['local.fleetstats', 'disabled']), { state: 'installed', keys: ['someone.fleet-monitor'] }, 'it is there, and is not the one that runs')
    assert.deepEqual(found(['someone.fleet-monitor', 'disabled'], ['local.fleetstats', 'running']), { state: 'running', keys: ['local.fleetstats'] })
  })

  test('says absent when no copy is installed, installed when none can be read', () => {
    const none = parseEnvelope(JSON.stringify({ ok: true, result: { plugins: [] } }))
    assert.deepEqual(findPluginKeys(none, ['fleetstats', 'fleet-monitor']), { state: 'absent', keys: [] })
    const disabled = parseEnvelope(
      JSON.stringify({ ok: true, result: { plugins: [{ pluginKey: 'x.fleetstats', status: 'disabled' }] } })
    )
    assert.deepEqual(findPluginKeys(disabled, ['fleetstats', 'fleet-monitor']), { state: 'installed', keys: [] })
  })

  test('is unknown (null) when the list could not be read', () => {
    assert.equal(findPluginKeys(parseEnvelope(fixtureText('error-unknown-environment.json')), ['fleetstats', 'fleet-monitor']), null)
    for (const result of [null, {}, { plugins: null }]) assert.equal(findPluginKeys(parseEnvelope(JSON.stringify({ ok: true, result })), READ_PLUGIN_IDS), null, 'no list does not say that it is not there')
  })
})

test('parseLogs reads lines, and an unknown key answers ok with none', () => {
  const env = parseEnvelope(JSON.stringify({ ok: true, result: { pluginKey: 'local.none', lines: [], cursor: 'x:0' } }))
  assert.deepEqual(parseLogs(env), { pluginKey: 'local.none', lines: [] })
})

test('parseLocalHostName takes the local host\'s machine name from `orca host list`', () => {
  const answer = (hosts: unknown) => parseEnvelope(JSON.stringify({ ok: true, result: { hosts } }))
  const hosts = [
    { kind: 'local', name: 'this machine', id: 'local', machineName: '  Example Workstation  ', platform: 'darwin' },
    { kind: 'environment', name: 'Build Box', id: 'env-1' }
  ]
  assert.equal(parseLocalHostName(answer(hosts)), 'Example Workstation')
  assert.equal(parseLocalHostName(answer([{ kind: 'local', name: 'this machine', id: 'local' }])), null, 'older Orca: no machineName')
  assert.equal(parseLocalHostName(answer('nope')), null)
  assert.equal(parseLocalHostName(parseEnvelope(fixtureText('error-unknown-environment.json'))), null)
})

describe('bounds on what another machine sends', () => {
  const ok = (result: unknown, meta: Record<string, unknown> = {}) => parseEnvelope(JSON.stringify({ ok: true, result, _meta: meta }))

  test('the runtime id and the memory source are cut, and figures bounded', () => {
    const sample = parseDiagnostics(
      ok({ host: { totalMemory: 1e300, availableMemory: 1, cpuCoreCount: 1e9, loadAverage1m: 1e300, availableMemorySource: 'x'.repeat(5_000) } }, { runtimeId: 'z'.repeat(9_000) })
    )
    assert.ok(sample)
    assert.equal(sample.runtimeId?.length, 128)
    assert.equal(sample.host.availableMemorySource.length, 64)
    assert.deepEqual([sample.host.totalMemory, sample.host.cores, sample.host.load1], [2 ** 52, 4_096, 1_000_000])
  })

  test('CLI error text is cut', () => {
    const env = parseEnvelope(JSON.stringify({ ok: false, error: { code: 'c'.repeat(1_000), message: 'm'.repeat(100_000) } }))
    assert.equal(env.ok, false)
    if (!env.ok) {
      assert.equal(env.code.length, 64)
      assert.equal(env.message.length, 500)
    }
  })

  test('environments: at most 64, names cut, and only ids that can be passed to --environment', () => {
    const environments = [
      { id: '--approve=x', name: 'flag', runtimeId: 'rt-f' },
      { id: 'has space', name: 'space', runtimeId: 'rt-s' },
      { id: 'env-ok', name: '  Long '.padEnd(1_000, 'n'), runtimeId: 'r'.repeat(5_000) },
      ...Array.from({ length: 200 }, (_, i) => ({ id: `env-${i}`, name: `Box ${i}`, runtimeId: `rt-${i}` }))
    ]
    const list = parseEnvironments(ok({ environments }))
    assert.equal(list.length, 64)
    assert.equal(list[0]?.id, 'env-ok')
    assert.ok(list[0]!.name.length <= 128 && !list[0]!.name.startsWith(' '))
    assert.ok(list[0]!.runtimeId!.length <= 128)
  })

  test('a plugin key must look like one before it can become a CLI argument', () => {
    const plugins = [
      '--approve=x.fleetstats',
      '-x.fleetstats',
      'has space.fleetstats',
      'a"b.fleetstats',
      `${'o'.repeat(200)}.fleetstats`,
      '.fleetstats',
      'example-owner.fleetstats'
    ].map((pluginKey) => ({ pluginKey, status: 'running', isDev: false }))
    assert.deepEqual(findPluginKeys(ok({ plugins }), ['fleetstats', 'fleet-monitor']), { state: 'running', keys: ['example-owner.fleetstats'] })
  })

  test('bidirectional controls in names, messages and beacons become U+FFFD', () => {
    const controls = ['‮', '‪', '‫', '‬', '‭', '⁦', '⁧', '⁨', '⁩', '‎', '‏', '؜']
    const bidi = /[؜‎‏‪-‮⁦-⁩]/
    const tainted = (base: string) => controls.map((c) => `${c}${base}`).join('')
    const [env] = parseEnvironments(ok({ environments: [{ id: 'env-a', name: `‮Build Box`, runtimeId: 'rt-a' }] }))
    assert.equal(env?.name, '�Build Box')
    const error = parseEnvelope(JSON.stringify({ ok: false, error: { code: tainted('c'), message: tainted('m') } }))
    assert.ok(!error.ok && !bidi.test(error.message) && !bidi.test(error.code))
    const hint = parseEnvelope('', `‮orca: not found\n`)
    assert.ok(!hint.ok && hint.message === '�orca: not found')
    const name = parseLocalHostName(ok({ hosts: [{ kind: 'local', machineName: '⁧Desk' }] }))
    assert.equal(name, '�Desk')
    const beacon = decodeBeacon(encodeBeacon(localSample({ hostname: tainted('host'), cpuModel: tainted('chip'), platform: '‮linux', release: '‏1' }), { run: 'r', seq: 1, intervalMs: 5_000 }))
    assert.ok(beacon)
    for (const text of [beacon.hostname, beacon.cpuModel, beacon.platform, beacon.release]) assert.ok(!bidi.test(text), JSON.stringify(text))
    assert.equal(clipText('a‮b', 128), 'a�b')
  })

  test('a logs answer keeps only its last 400 lines', () => {
    const logs = parseLogs(ok({ pluginKey: 'k', lines: Array.from({ length: 2_000 }, (_, i) => ({ ts: i, line: `l${i}` })) }))
    assert.equal(logs?.lines.length, 400)
  })
})
