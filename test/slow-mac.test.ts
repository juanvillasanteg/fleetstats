// A Mac whose programs take long, read over SSH: what cannot be waited for is not told, and comes with the next reading.
// The script and the shell are the real ones (slow-mac.ts), and the time is stopped: a slow computer does not change it.
import { assert, describe, test } from 'orca/testing'
import { sshReader } from '../src/ssh.ts'
import { sleep } from '../tools/smoke.ts'
import { decoded, INTEL_CPU } from './fake-hosts.ts'
import { inStoppedTime } from './helpers.ts'
import { slowMac } from './slow-mac.ts'

/** What starts an `osascript`, which takes longer than the rest. */
const STARTS_OSASCRIPT = /^(the helper|gpus|modules|name)$/

/** What there is of a reading; null, or not there, is what it does not tell. */
function told(lines: { line: string }[]) {
  const { beacon: { cpu, cores, perCore, cpuModel, load, macMemory, system }, list } = decoded(lines)
  return { cpu, cores, perCore, cpuModel, load: load?.[0] ?? null, memory: macMemory?.pressure, net: system?.net?.rxBytesPerSec, disks: system?.disk?.volumes?.length, temp: system?.temp?.cpuC, watts: system?.battery?.watts, processes: list?.rows.length ?? null }
}

/** `count` readings of a Mac, each 5 s after the one before or as soon as that ends: how long it took and what it told, or why it
 *  did not. `takes`: how long each of its programs does, in ms, while the reading with that number goes on. */
async function readings(count: number, takes: (question: string, reading: number) => number) {
  let nth = 0
  const mac = slowMac((question) => takes(question, nth))
  const all: { ms: number; error?: string; told?: ReturnType<typeof told> }[] = []
  try {
    await mac.ready()
    await inStoppedTime(async ({ through }) => {
      const reader = sshReader({ alias: 'mac' }, null, { start: mac.start })
      for (; nth < count; nth += 1) {
        const from = performance.now()
        const one = await through(reader.read(true).then((lines) => ({ told: told(lines) }), (error: Error) => ({ error: error.message })))
        const ms = performance.now() - from
        all.push({ ms, ...one })
        await through(sleep(Math.max(0, 5_000 - ms)))
      }
      reader.close()
    }, mac.settled)
  } finally {
    mac.end()
  }
  return { all, asked: mac.asked, connections: mac.opened() }
}

const WHOLE = { cpu: 37.5, cores: 4, perCore: [100, 50, 0, 0], cpuModel: INTEL_CPU, load: 1.5, memory: 'normal', net: 1_000, disks: 2, temp: 62, watts: -11.4, processes: 2 }

if (process.platform !== 'win32') describe('a Mac that is slow', () => {
  test('has its memory in the first reading, before its processor can be asked, and tells the rest as it comes', async () => {
    const { all, connections } = await readings(5, (question) => (STARTS_OSASCRIPT.test(question) ? 6_000 : 350))
    const [first, second] = all.map(({ told }) => told)
    // No core, no zero: only how many it has, and what they are called.
    assert.deepEqual(first, { ...WHOLE, cpu: null, perCore: null, load: null, net: undefined, disks: undefined, temp: undefined, watts: undefined })
    // How busy it has been takes two.
    assert.deepEqual(second, { ...WHOLE, cpu: null, perCore: null, net: null })
    assert.deepEqual(all.at(-1)!.told, WHOLE)
    assert.deepEqual([connections, all.flatMap(({ error }) => error ?? [])], [1, []])
  })

  test('has its processor and its memory in every reading, however many questions there are before them', async () => {
    const { all, connections } = await readings(6, () => 1_200)
    for (const [i, { told, error }] of all.entries()) {
      assert.deepEqual([error, told?.load, told?.cpuModel, told?.memory, told?.cpu], [undefined, 1.5, INTEL_CPU, 'normal', i === 0 ? null : 37.5], `reading ${i}`)
      // What the network moves is counted over the time between the two that it was read at.
      assert.ok(told!.net == null || told!.net === 1_000, `reading ${i}: ${told!.net}`)
    }
    assert.deepEqual(all.at(-1)!.told, WHOLE)
    assert.equal(connections, 1)
  })

  test('is still asked for its processor after an answer of its helper that took too long', async () => {
    for (const ms of [6_000, 9_000]) {
      const { all, connections } = await readings(5, (question, reading) => (STARTS_OSASCRIPT.test(question) ? 300 : reading === 0 && question.startsWith('helper temps') ? ms : 20))
      assert.deepEqual(all.slice(2).map(({ told }) => told!.load), [1.5, 1.5, 1.5], `${ms} ms`)
      assert.equal(all.at(-1)!.told!.cpu, 37.5)
      assert.equal(connections, 1)
    }
  })

  test('whose helper never answers is waited for once, and has everything else', async () => {
    const { all, connections } = await readings(5, (question) => (question.startsWith('helper') ? Infinity : STARTS_OSASCRIPT.test(question) ? 300 : 20))
    assert.ok(all[0]!.ms < 6_500, `${all[0]!.ms} ms`)
    assert.ok(all.slice(2).every(({ ms }) => ms < 500), all.map(({ ms }) => ms).join(', '))
    assert.deepEqual(all.at(-1)!.told, { ...WHOLE, cpu: null, perCore: null, load: null, temp: null, watts: undefined })
    assert.equal(connections, 1)
  })

  test('is as good as gone when nothing of it answers, as soon as ever', async () => {
    const { all } = await readings(3, (question, reading) => (reading < 2 ? 20 : Infinity))
    assert.equal(all[2]!.error, 'the host gave no reading')
    assert.ok(all[2]!.ms <= 7_800, `${all[2]!.ms} ms`)
  })

  test('is asked first for what a reading cannot do without, and only once that is over for what takes long', async () => {
    const { all, asked } = await readings(2, (question) => (STARTS_OSASCRIPT.test(question) ? 100 : 10))
    assert.deepEqual(all[1]!.told, WHOLE)
    // The two that are asked together start at once.
    assert.deepEqual([asked.slice(0, 2).sort(), asked.slice(2, 5).sort()], [
      ['/usr/sbin/sysctl -n hw.logicalcpu hw.memsize kern.boottime machdep.cpu.brand_string', 'the helper'],
      ['/usr/bin/vm_stat', '/usr/sbin/sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level kern.memorystatus_level', 'helper now']
    ])
    const ofTheFirst = ['/bin/ps', '/sbin/route', '/usr/sbin/netstat', 'df ', 'helper battery'].map((start) => asked.findIndex((question) => question.startsWith(start)))
    assert.ok(ofTheFirst.every((at) => at > 0 && at < Math.min(asked.indexOf('gpus'), asked.indexOf('modules'))), asked.join('\n'))
  })
})
