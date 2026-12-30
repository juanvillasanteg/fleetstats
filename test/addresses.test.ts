// The local addresses (src/addresses.ts): what is told of them, and that they get to nobody but the
// panel that asks for them. Every address is invented.
import { readdirSync, readFileSync } from 'node:fs'
import os from 'node:os'
import { mock } from 'node:test'
import { assert, describe, mockHost, mountWorker, test } from 'orca/testing'
import { adaptersToShow, ownAdapters, parseIpAddr, parseNwi } from '../src/addresses.ts'
import { encodeBeacon } from '../src/beacon.ts'
import type { Adapter, MachineState } from '../src/model.ts'
import { startMonitor, type Monitor } from '../src/monitor.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'
import { LINUX, linuxHost, linuxNow, MAC, macHost, NWI, reading } from './fake-hosts.ts'
import { diagnosticsFor, envelope, FakeCli, FakeTime, flush, inStoppedTime, localSample, okResult, panelRequests } from './helpers.ts'

type Interfaces = ReturnType<typeof os.networkInterfaces>
const MAC_ADDRESS = '02:00:5e:10:00:01'
const four = (address: string, internal = false) => ({ address, family: 'IPv4', internal, mac: MAC_ADDRESS, netmask: '255.255.255.0', cidr: `${address}/24` })
const six = (address: string) => ({ address, family: 'IPv6', internal: false, mac: MAC_ADDRESS, netmask: 'ffff:ffff:ffff:ffff::', cidr: `${address}/64`, scopeid: 0 })
const has = (all: Record<string, object[]>) => () => all as Interfaces

describe('the adapters of a computer', () => {
  test('are told with their addresses, and nothing else of them', () => {
    const own = ownAdapters(has({
      lo: [four('127.0.0.1', true)],
      'Wi-Fi': [six('2001:db8::5e10:1'), four('192.0.2.24')],
      'vEthernet (WSL (Hyper-V firewall))': [four('192.0.2.193')],
      'Ethernet 3': [four('169.254.10.20')],
      docker0: [four('192.0.2.129')],
      'br-0123456789ab': [four('192.0.2.140')],
      veth12ab: [four('192.0.2.141')]
    }))
    assert.deepEqual(adaptersToShow(own, null), [{ name: 'Wi-Fi', addresses: ['192.0.2.24'] }, { name: 'WSL', addresses: ['192.0.2.193'] }, { name: 'docker0', addresses: ['192.0.2.129'] }])
    assert.ok(!JSON.stringify(own).includes(MAC_ADDRESS))
  })

  test('are the ones that are up: over SSH too, where `ip` lists every one with an address', () => {
    const ip = ['up0', 'tun0', 'docker0', 'off0', 'sleeps0', 'new0'].map((name, i) => `${i}: ${name}    inet 192.0.2.${i + 1}/24 scope global ${name}`)
    const states = { up0: 'up', tun0: 'unknown', docker0: 'down', off0: 'down', sleeps0: 'dormant', other0: 'up' }
    const said = [...ip, ...Object.entries(states).map(([name, state]) => `=/sys/class/net/${name}/operstate\t${state}`)].join('\n')
    // Of one that says nothing of it, there is no telling that it is not.
    assert.deepEqual(parseIpAddr(said).map(({ name }) => name), ['up0', 'tun0', 'new0'])
  })

  test('are each one, whatever label its second address has', () => {
    const own = ownAdapters(has({ eth0: [four('192.0.2.7')], 'eth0:1': [four('192.0.2.70')] }))
    assert.deepEqual(own, [{ name: 'eth0', addresses: ['192.0.2.7', '192.0.2.70'] }])
    assert.deepEqual(own, parseIpAddr('2: eth0    inet 192.0.2.7/24 scope global eth0\n2: eth0    inet 192.0.2.70/24 scope global secondary eth0:1'))
  })

  test('begin with the one that is in use, by the name it has in a reading', () => {
    const names = (inUse: string | null, all: string[]) => adaptersToShow(all.map((name) => ({ name, addresses: ['192.0.2.1'] })), inUse).map(({ name }) => name)
    assert.deepEqual(names('Ethernet-3', ['WLAN', 'Ethernet 3']), ['Ethernet 3', 'WLAN'])
    assert.deepEqual(names('vEthernet-Lab', ['Ethernet', 'vEthernet (Lab)']), ['Lab', 'Ethernet'])
    assert.deepEqual(names(null, ['b', 'a']), ['b', 'a'])
    // Whichever that is, it is never one of those left out.
    assert.equal(names('x30', Array.from({ length: 40 }, (_, i) => `x${i}`))[0], 'x30')
    assert.equal(names('x30', Array.from({ length: 40 }, (_, i) => `x${i}`)).length, 12)
  })

  test('are none when the system does not say them, and a name of any length or kind is one line', () => {
    assert.deepEqual(ownAdapters(() => { throw new Error('uv_interface_addresses 192.0.2.9') }), [])
    const [one] = adaptersToShow(ownAdapters(has({ [`a\n${'b'.repeat(300)}`]: [four('192.0.2.1'), four('192.0.2.1'), four('192.0.2.2')] })), null)
    assert.deepEqual([one!.name.length, /\n/.test(one!.name), one!.addresses], [48, false, ['192.0.2.1', '192.0.2.2']])
  })

  test('of a host with Linux come from `ip`, and of a Mac from `scutil`', () => {
    assert.deepEqual(parseIpAddr('1: lo    inet 127.0.0.1/8 scope host lo\\       valid_lft forever\n1: lo    inet 192.0.2.254/32 scope global lo\n2: eth0    inet 192.0.2.7/24 brd 192.0.2.255 scope global eth0\\       valid_lft 99sec\n2: eth0    inet 192.0.2.70/24 scope global secondary eth0\n3: wg0    inet 192.0.2.200 peer 192.0.2.201/32 scope global wg0\n4: eth1@if9    inet 192.0.2.8/24 scope global eth1\n5: bad    inet 999.0.2.1/24 scope global bad'), [
      { name: 'eth0', addresses: ['192.0.2.7', '192.0.2.70'] }, { name: 'wg0', addresses: ['192.0.2.200'] }, { name: 'eth1', addresses: ['192.0.2.8'] }
    ])
    assert.deepEqual(parseNwi(NWI), [{ name: 'en0', addresses: ['192.0.2.8'] }, { name: 'utun3', addresses: ['192.0.2.130'] }])
    assert.deepEqual([parseIpAddr(''), parseNwi('No network information')], [[], []])
  })
})

test('a host over SSH is asked for them only when somebody wants to know, and says those of now', async () => {
  for (const [about, host, question, first] of [[LINUX, linuxHost({ up: 1_000 }), 'addresses', '192.0.2.7'], [MAC, macHost(), '/usr/sbin/scutil --nwi', '192.0.2.8']] as const) {
    const { reader } = reading(host.answers, about)
    assert.deepEqual(await reader.adapters(), [], 'with no connection there is nobody to ask')
    await reader.read(true)
    assert.ok(!host.asked.includes(question))
    assert.equal((await reader.adapters())[0]?.addresses[0], first)
    await reader.adapters()
    assert.equal(host.asked.filter((asked) => asked === question).length, 2)
    reader.close()
    assert.deepEqual(await reader.adapters(), [])
  }
})

/** Where the invented addresses of this computer and of a host over SSH begin: nothing else has them. */
const HERE = '192.0.2.'

test('they get to nobody but the panel that asks for them, by any way there is', () => inStoppedTime(async ({ pass, through }) => {
  const interfaces = mock.method(os, 'networkInterfaces', has({ eth0: [four(`${HERE}101`)] }))
  const time = new FakeTime()
  // A host over SSH whose memory fills up, for there to be alerts of it, and that ends up failing. The time that is
  // stopped is that of its connection, and passes only once it fails: until then it cannot be late.
  const clock = { up: 1_000 }
  let full = false
  let broken = false
  const base = linuxHost(clock)
  const answers = (question: string): string | null => {
    if (question === 'now') clock.up += 5
    if (broken && question !== 'addresses') return null
    if (question === 'now' && full) return linuxNow(clock.up).replace(/MemAvailable: +\d+/, 'MemAvailable: 90000')
    return base.answers(question)
  }
  const cli = new FakeCli(time, (args) => {
    if (args[0] === 'environment') return okResult(envelope({ environments: [{ id: 'env-paired', name: 'Paired' }, { id: 'env-ssh', name: 'Over SSH' }] }))
    if (args[0] === 'diagnostics') return okResult(diagnosticsFor({ collectedAt: time.now() }))
    if (args[1] === 'list') return okResult(envelope({ plugins: [{ pluginKey: 'local.fleetstats', status: 'running', isDev: true }] }))
    const line = encodeBeacon(localSample({ t: time.now() }), { run: 'abcd', seq: Math.floor(time.now() / 1_000) % 1e6, intervalMs: 5_000 })
    return okResult(envelope({ lines: [{ ts: time.now(), level: 'log', line }] }))
  })
  const adapters = (): Adapter[] => ownAdapters()
  let monitor!: Monitor
  const host = mockHost({ storage: { sshHosts: { rev: 1, hosts: { 'env-ssh': { alias: 'box' } } } }, settings: {} })
  const mounted = await mountWorker({
    default: async (orca) => {
      monitor = await startMonitor(orca, {
        now: time.now, setInterval: time.setInterval, clearInterval: time.clearInterval, setTimeout: time.setTimeout, clearTimeout: time.clearTimeout,
        ssh: { reader: () => reading(answers).reader, aliases: async () => ['box'], before: () => null },
        sampler: new LocalSampler(realOs), adapters,
        resolveCli: () => ({ path: '/fake/orca', source: 'bundled', tried: [], error: null }), createRunner: () => ({ run: cli.run, stop: () => undefined }),
        localName: () => 'desk', runId: () => 'cafe01', platform: 'linux', declaredCommands: ['fleet.testAlert']
      })
    },
    deactivate: async () => monitor?.stop()
  }, { host })
  const ask = (name: string, input?: unknown): Promise<unknown> => (mounted.request(name as never, input as never) as Promise<unknown>).catch((error: Error) => `${error.name} ${error.message}`)
  const come = <T>(answer: Promise<T>): Promise<T> => (broken ? through(answer) : answer)
  const requests = panelRequests()
  assert.ok(requests.includes('fleet.addresses') && requests.includes('fleet.snapshot'))
  const answered: unknown[] = []
  const told: Record<string, Adapter[]> = {}
  try {
    for (let round = 0; round < 40; round += 1) {
      full = round > 8
      broken = round > 30
      for (const id of ['local', 'env-paired', 'env-ssh', 'nobody']) {
        const { adapters = [] } = (await come(ask('fleet.addresses', { id }))) as { adapters: Adapter[] }
        if (adapters.length) told[id] = adapters
        const others = requests.filter((name) => !['fleet.addresses', 'fleet.removeSsh', 'fleet.joinSsh'].includes(name))
        answered.push(...(await come(Promise.all(others.map((name) => ask(name, { id, alias: 'box', view: { id: null, intervalMs: 1_000 } }))))))
      }
      for (let i = 0; i < 60; i += 1) {
        time.advance(1_000)
        for (let k = 0; k < 4; k += 1) await flush()
        if (broken) await pass(1_000, 1_000)
      }
    }
    assert.deepEqual(told, { local: [{ name: 'eth0', addresses: [`${HERE}101`] }], 'env-ssh': [{ name: 'eth0', addresses: [`${HERE}7`] }] }, 'a paired host has none, and nobody asks it')
    const states: MachineState[] = monitor.poller.entries().map(({ state }) => state)
    const everywhere = {
      // The log, which paired computers read, is one of these calls, and so are alerts, posts and the status bar.
      calls: host.calls, kept: host.data(), mounted, answered, states, asked: cli.calls
    }
    const text = JSON.stringify(everywhere, (_, value) => (typeof value === 'function' ? undefined : value))
    for (const what of ['SSH env-ssh: broken', 'FLEETMON1', 'notifications.show', 'statusBar.update', 'fleet.update']) assert.ok(text.includes(what), `${what} is among what is looked at`)
    assert.equal(new RegExp(`.{0,80}${HERE.replaceAll('.', '\\.')}.{0,20}`).exec(text)?.[0], undefined)
    assert.ok(!text.includes(MAC_ADDRESS))
  } finally {
    interfaces.mock.restore()
    await mounted.deactivate()
  }
}))

test('nothing else in the worker reads them or is given them', () => {
  const src = new URL('../src/', import.meta.url)
  const read = (file: string): string => readFileSync(new URL(file, src), 'utf8')
  const files = readdirSync(src).filter((file) => file.endsWith('.ts')).sort()
  const having = (word: RegExp): string[] => files.filter((file) => word.test(read(file).replace(/^\s*(?:\/\/|\/?\*).*$/gm, '')))
  assert.deepEqual(having(/networkInterfaces|UnicastAddresses/), ['addresses.ts'])
  // The sample, its line in the log, the state of a machine and the alerts are made by the others.
  assert.deepEqual(having(/addresses\.ts/), ['monitor.ts', 'ssh-host.ts', 'worker.ts'])
  assert.deepEqual(having(/^import type \{[^}]*\bAdapter\b/m), ['addresses.ts', 'monitor.ts', 'protocol.ts', 'ssh-host.ts', 'ssh-windows.ts', 'ssh.ts', 'wsl-reader.ts'])
  assert.match(read('ssh-windows.ts'), /async adapters\(\): Promise<Adapter\[\]> \{\s+return \[\]/, 'and one of them has none')
})
