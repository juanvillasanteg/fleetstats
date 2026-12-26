// The page that a problem is reported on (dashboard/src/model/report.ts), which is public, and how a page is
// opened (dashboard/src/data/links.ts). Every host is invented.
import { readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'
import { ALIASES, SCENES, type Scene } from '../dashboard/dev/samples.ts'
import { openLink, type FrameShell } from '../dashboard/src/data/links.ts'
import { reportAddress } from '../dashboard/src/model/report.ts'
import type { MachineView } from '../src/model.ts'

const REPOSITORY = 'https://github.com/example/fleetstats'
const fields = (address: string): Record<string, string> => Object.fromEntries(new URL(address).searchParams)
const local = (host: Partial<MachineView['host']>) => ({ kind: 'local', host }) as MachineView

test('it has two versions and the system of this computer, and nothing else of any host', () => {
  for (const scene of Object.keys(SCENES) as Scene[]) {
    const machines = SCENES[scene](1_800_000_000_000)
    const address = reportAddress(REPOSITORY, '1.2.3', '1.4.300', machines)
    assert.ok(address.startsWith(`${REPOSITORY}/issues/new?`))
    const { template, version, system, ...more } = fields(address)
    assert.deepEqual([template, version, more], ['problem.yml', 'FleetStats 1.2.3, Orca 1.4.300', {}], scene)
    assert.match(system ?? 'Linux, x64', /^(Windows|macOS|Linux)(, (x64|arm64))?$/, scene)
    const said = decodeURIComponent(new URL(address).search).toLowerCase()
    const own = [...ALIASES, ...machines.flatMap(({ id, name, error, host }) => [id, name, error, host.hostname, host.cpuModel])]
    // This computer's Windows is called that, as its system is.
    for (const word of own) if (word && word !== 'Windows') assert.ok(!said.includes(word.toLowerCase()), `${scene}: ${word}`)
  }
})

test('it is this computer that is told of, wherever it is in the list, and only what is on the list of what can be said', () => {
  const others = SCENES.macs(0).filter(({ kind }) => kind === 'remote')
  assert.ok(others.length)
  assert.equal(fields(reportAddress(REPOSITORY, '1.2.3', null, [...others, local({ platform: 'win32', arch: 'arm64' })])).system, 'Windows, arm64')
  assert.deepEqual(fields(reportAddress(REPOSITORY, '1.2.3', null, others)), { template: 'problem.yml', version: 'FleetStats 1.2.3' })
  assert.deepEqual(fields(reportAddress(REPOSITORY, '1.2.3', null, [local({ platform: 'my-computer', arch: '/home/ana' })])), { template: 'problem.yml', version: 'FleetStats 1.2.3' })
})

test('the form has the fields that are filled, as text, and puts its label', () => {
  const form = readFileSync(new URL('../.github/ISSUE_TEMPLATE/problem.yml', import.meta.url), 'utf8')
  const kinds = Object.fromEntries([...form.matchAll(/- type: (\w+)\n\s+id: (\w+)/g)].map(([, type, id]) => [id, type]))
  const { template, ...filled } = fields(reportAddress(REPOSITORY, '1.2.3', null, [local({ platform: 'linux', arch: 'x64' })]))
  assert.equal(template, 'problem.yml')
  assert.deepEqual(Object.keys(filled).map((id) => kinds[id]), ['input', 'input'])
  assert.match(form, /^labels: \[reported\]$/m)
})

test('a page is opened by Orca; no from the person is an answer, and the rest is that it cannot be opened', async () => {
  const asked: string[] = []
  const as = (answer: () => ReturnType<FrameShell['openExternal']>): FrameShell => ({ openExternal: (url) => (asked.push(url), answer()) })
  const fails = (code: string): FrameShell => as(() => Promise.reject(Object.assign(new Error(code), { code })))
  assert.equal(await openLink(as(async () => ({ opened: true })), REPOSITORY), true)
  assert.equal(await openLink(as(async () => ({ opened: false, reason: 'cancelled' })), REPOSITORY), true)
  assert.equal(await openLink(as(async () => ({ opened: false })), REPOSITORY), true)
  assert.equal(await openLink(fails('cancelled'), REPOSITORY), true)
  assert.equal(await openLink(as(async () => ({ opened: false, reason: 'consent-unavailable' })), REPOSITORY), false)
  for (const code of ['unknown_method', 'not_permitted', 'unavailable', 'timeout']) assert.equal(await openLink(fails(code), REPOSITORY), false, code)
  assert.equal(await openLink(undefined, REPOSITORY), false)
  assert.deepEqual(new Set(asked), new Set([REPOSITORY]))
})
