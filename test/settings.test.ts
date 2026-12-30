// The person's settings (src/settings.ts). Orca keeps what the panel writes and gives it back, and nobody has checked it:
// the manifest has none of them.
import { readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { DEFAULT_HEALTH } from '../src/limits.ts'
import { LANGUAGES } from '../src/locales/names.ts'
import { changesIn, commandPath, leftOut, readSettings, settingsIn, usual } from '../src/settings.ts'
import { barOf } from '../src/status-bar-shows.ts'

test('the manifest has no setting, and asks for the store where they are kept', () => {
  const { contributes, capabilities } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: object; capabilities: { kind: string }[] }
  assert.ok(!('settings' in contributes))
  // `storage:own` is where the hosts over SSH are kept (src/ssh-hosts.ts).
  assert.deepEqual(capabilities.map(({ kind }) => kind), ['settings:own', 'storage:own', 'notifications:show'])
})

test('who has touched none has the same as when the manifest said them', () => {
  const asBefore = {
    language: 'auto', slowIntervalSeconds: 60, cpuBusyPercent: 70, cpuStrainedPercent: 85, cpuCriticalPercent: 95, memoryBusyPercent: 75, memoryStrainedPercent: 88,
    memoryCriticalPercent: 95, ramUsedBusyPercent: 90, fahrenheit: false, cliPath: '', beacon: true, backgroundMonitoring: true, memoryAlerts: true, diskAlerts: true
  }
  assert.deepEqual(settingsIn({}), asBefore)
  for (const nothing of [{}, null, undefined]) {
    const { fastIntervalMs, slowIntervalMs, health, memoryRules, cliPath, bar } = readSettings(nothing)
    assert.deepEqual({ fastIntervalMs, slowIntervalMs, health, memoryRules, cliPath, bar }, { fastIntervalMs: 5_000, slowIntervalMs: 60_000, health: DEFAULT_HEALTH, memoryRules: { ramUsedBusyPercent: 90 }, cliPath: null, bar: barOf({}) })
  }
  // One that updates has all of these kept by an earlier version, and nothing changes.
  assert.deepEqual(readSettings({ ...asBefore, statusBar: 'local' }), readSettings({}))
})

test('what a person has chosen is what there is', () => {
  const chosen = { language: 'es', slowIntervalSeconds: 45, cpuBusyPercent: 1, cpuStrainedPercent: 72, cpuCriticalPercent: 100, fahrenheit: true, beacon: false, backgroundMonitoring: false, memoryAlerts: false, diskAlerts: false, ramUsedBusyPercent: 83 }
  const { slowIntervalMs, health, memoryRules, ...rest } = readSettings(chosen)
  assert.deepEqual([slowIntervalMs, health.cpu, memoryRules], [45_000, { busy: 1, strained: 72, critical: 100 }, { ramUsedBusyPercent: 83 }])
  assert.deepEqual([rest.language, rest.fahrenheit, rest.beacon, rest.backgroundMonitoring, rest.memoryAlerts, rest.diskAlerts], ['es', true, false, false, false, false])
  assert.deepEqual(readSettings({ statusBar: 'off', statusBarHosts: [{ id: 'env-a' }], statusBarOthers: false }).bar, { on: false, hosts: [{ id: 'env-a' }], others: false })
})

describe('what cannot be a setting', () => {
  /** Of any kind, and too much of each. */
  const ODD: unknown[] = [null, [], {}, [true], { valueOf: 50 }, 'x', '', 'true', '80', 'x'.repeat(1_000_000), Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 0.5, 72.5, 101, 3_601, 1e300, '__proto__', 'toString']

  test('leaves the usual value of that one, and the others as they are', () => {
    for (const key of Object.keys(usual) as (keyof typeof usual)[]) {
      // Each with others that are not as usual, but for those that go in an order.
      const others = { ...(key !== 'language' && { language: 'es' }), ...(key !== 'slowIntervalSeconds' && { slowIntervalSeconds: 45 }), ...(key !== 'fahrenheit' && { fahrenheit: true }), ...(key !== 'beacon' && { beacon: false }) }
      for (const odd of ODD) {
        if (key === 'slowIntervalSeconds' && odd === 101) continue
        // What this computer publishes is the one that is not as usual: only who has never touched it, or has it on, publishes.
        assert.deepEqual(settingsIn({ ...others, [key]: odd }), { ...usual, ...others, ...(key === 'beacon' && { beacon: false }) }, `${key}: ${String(JSON.stringify(odd)).slice(0, 40)}`)
      }
    }
    for (const nothing of ['settings', 7, true, [], [1]]) assert.deepEqual(readSettings(nothing as never), readSettings({}), String(nothing))
  })

  test('is off for the readings of this computer, for whoever can read them', () => {
    assert.deepEqual([undefined, true, false, null, 'true', 'false', 1, 0].map((beacon) => settingsIn({ beacon }).beacon), [true, true, false, false, false, false, false, false])
    assert.deepEqual(settingsIn({ beacon: 'x' }, false), { beacon: false }, 'also while that is all that is known')
  })

  test('is not only what Orca would have refused: a number between two, one more, or a language that there is not', () => {
    const { slowIntervalSeconds, cpuBusyPercent } = settingsIn({ slowIntervalSeconds: 14, cpuBusyPercent: 0 })
    assert.deepEqual([slowIntervalSeconds, cpuBusyPercent], [60, 70])
    for (const [seconds, is] of [[15, 15], [3_600, 3_600], [3_601, 60]]) assert.equal(settingsIn({ slowIntervalSeconds: seconds }).slowIntervalSeconds, is)
    for (const id of Object.keys(LANGUAGES)) assert.equal(settingsIn({ language: id }).language, id)
    for (const id of ['nl', 'ES', ' es', 'constructor']) assert.equal(settingsIn({ language: id }).language, 'auto')
  })

  test('limits in another order are put in theirs', () => {
    assert.deepEqual(readSettings({ cpuBusyPercent: 90, cpuStrainedPercent: 50 }).health.cpu, { busy: 50, strained: 90, critical: 95 })
  })
})

test('while Orca does not say them, only what has been chosen here is known', () => {
  assert.deepEqual(settingsIn({ memoryAlerts: false, fahrenheit: 'yes' }, false), { memoryAlerts: false, fahrenheit: false })
  assert.deepEqual(settingsIn({}, false), {})
})

test('only what is another is written', () => {
  assert.deepEqual(changesIn({ cpuBusyPercent: 60 }, { cpuBusyPercent: 60, cpuStrainedPercent: 85, cpuCriticalPercent: 96, beacon: true }), [['cpuCriticalPercent', 96]])
  // What Orca has not said may be anything.
  assert.deepEqual(changesIn({}, { beacon: true }, false), [['beacon', true]])
  // Nor does what makes no sense stay there once somebody chooses, though it was taken for the same.
  assert.deepEqual(changesIn({ cpuBusyPercent: 'x', cliPath: '/opt/orca-nightly' }, { cpuBusyPercent: 70, cliPath: '' }), [['cpuBusyPercent', 70], ['cliPath', '']])
})

describe('the path of the command of Orca, which is run', () => {
  const GOOD = [
    'C:\\Users\\ana\\AppData\\Local\\Programs\\Orca\\resources\\bin\\orca.exe', 'D:/Orca/bin/orca.exe', 'C:\\Orca\\bin\\orca.cmd', 'C:\\Orca\\ORCA.EXE',
    '/opt/Orca/resources/bin/orca-ide', '/Applications/Orca.app/Contents/Resources/bin/orca', '/home/ana/.local/bin/orca-dev', '/home/José/mis cosas/orca'
  ]
  test('is a whole one, of this computer, to something called as it is', () => {
    for (const path of GOOD) {
      assert.equal(commandPath(path), path)
      assert.equal(settingsIn({ cliPath: path }).cliPath, path)
    }
    // As Windows copies it.
    assert.equal(commandPath(`  "${GOOD[0]}" `), GOOD[0])
    // With nothing written it is found by itself.
    for (const nothing of ['', '  ', '""']) assert.equal(commandPath(nothing), '')
  })

  test('is told when there is one that is not accepted, as one of an earlier version', () => {
    for (const path of ['/opt/orca/Orca.AppImage', '/usr/local/bin/orca-nightly', '\\\\nas\\apps\\orca.exe', 'orca']) {
      assert.deepEqual([leftOut({ cliPath: path }), readSettings({ cliPath: path }).cliPath], [path, null], path)
    }
    for (const cliPath of [undefined, null, '', '  ', 7, GOOD[0], `"${GOOD[0]}"`]) assert.equal(leftOut({ cliPath }), null, String(cliPath))
    // Whoever has written it can have written anything.
    assert.equal(leftOut({ cliPath: `a\nb\u202e${'x'.repeat(5_000)}` }), `a b\ufffd${'x'.repeat(195)}…`)
  })

  test('is never on another computer, nor a device, nor from wherever Orca was started, nor another program', () => {
    const bad = [
      // The first look at one of these is already a connection to somebody's server, with who this person is.
      '\\\\evil.example\\share\\orca.exe', '//evil.example/share/orca.exe', '/\\evil.example\\share\\orca.exe', '\\/evil.example/share/orca.exe',
      '\\\\?\\UNC\\evil.example\\share\\orca.exe', '\\\\.\\pipe\\orca', '\\??\\UNC\\evil.example\\share\\orca.exe', '/??/UNC/evil.example/share/orca.exe', 'http://evil.example/orca', 'file:///opt/orca',
      'orca', './orca', '../orca', 'bin/orca', 'C:orca.exe', '\\Orca\\orca.exe', '~/bin/orca', '$HOME/orca', '%APPDATA%\\orca.exe',
      'C:\\Windows\\System32\\cmd.exe', '/bin/sh', '/usr/bin/env', '/opt/orca/', '/opt/orca/run', '/tmp/not-orca', '/tmp/orca.sh', '/tmp/orca.bat', 'C:\\x.exe:orca.exe', 'C:\\Orca\\orca.exe:x', 'C:\\Orca\\orca.exe ..\\x',
      '/tmp/a\u0000/orca', '/tmp/a\n/orca', '/opt/orca --environment x', `/${'x'.repeat(1_024)}/orca`
    ]
    for (const path of bad) {
      assert.equal(commandPath(path), null, path)
      assert.equal(readSettings({ cliPath: path }).cliPath, null, path)
    }
  })
})
