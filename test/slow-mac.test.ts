// A Mac whose programs take long, read over SSH: what cannot be waited for is not told, and comes with the next reading.
// The script and the shell are the real ones (slow-mac.ts), and the time is stopped: a slow computer does not change it.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { PATIENCE, sshReader } from '../src/ssh.ts'
import { sleep } from '../tools/smoke.ts'
import { decoded, INTEL_CPU } from './fake-hosts.ts'
import { come, gone, inStoppedTime, until } from './helpers.ts'
import { slowMac } from './slow-mac.ts'

/** What there is of a reading; null, or not there, is what it does not tell. */
function told(lines: { line: string }[]) {
  const { beacon: { cpu, cores, perCore, cpuModel, load, macMemory, system }, list } = decoded(lines)
  return { cpu, cores, perCore, cpuModel, load: load?.[0] ?? null, memory: macMemory?.ageMs === undefined ? macMemory?.pressure : 'old', net: system?.net?.rxBytesPerSec, disks: system?.disk?.volumes?.length, temp: system?.temp?.cpuC, watts: system?.battery?.watts, processes: list?.rows.length ?? null }
}

/** `count` readings of a Mac, each 5 s after the one before or as soon as that ends: how long it took and what it told, or why it
 *  did not; and how much of a processor a process that uses half of one is said to, whether it says that it cannot list them, and how
 *  its cores split. `takes`: how long each of its programs does, in ms, while the reading with that number goes on. `lag`: how long
 *  what it says is on its way. */
async function readings(count: number, takes: (question: string, reading: number) => number, lag = 0) {
  let nth = 0
  const mac = slowMac((question) => takes(question, nth), lag)
  const all: { ms: number; error?: string; told?: ReturnType<typeof told>; works?: number | null; cannotList?: boolean; groups?: number }[] = []
  try {
    await mac.ready()
    await inStoppedTime(async ({ through }) => {
      const reader = sshReader({ alias: 'mac' }, null, { start: mac.start })
      for (; nth < count; nth += 1) {
        const from = performance.now()
        const one = await through(reader.read(true).then((lines) => {
          const { beacon, list } = decoded(lines)
          return { told: told(lines), works: list?.rows.find(({ name }) => name === 'Example App')?.cpu, cannotList: beacon.cannotListProcesses === true, groups: beacon.coreGroups?.length }
        }, (error: Error) => ({ error: error.message })))
        const ms = performance.now() - from
        all.push({ ms, ...one })
        await through(sleep(Math.max(0, 5_000 - ms)))
      }
      reader.close()
    }, mac.settled)
  } finally {
    await mac.end()
  }
  return { all, asked: mac.asked, connections: mac.opened() }
}

const WHOLE = { cpu: 37.5, cores: 4, perCore: [100, 50, 0, 0], cpuModel: INTEL_CPU, load: 1.5, memory: 'normal', net: 1_000, disks: 2, temp: 62, watts: -11.4, processes: 2 }

if (process.platform !== 'win32') describe('a Mac that is slow', () => {
  test('has its memory in the first reading, before its processor can be asked, and tells the rest as it comes', async () => {
    const { all, connections } = await readings(5, (question) => (question === 'the helper' ? 6_000 : 350))
    const [first, second] = all.map(({ told }) => told!)
    // No core, no zero: only how many it has, and what they are called.
    assert.deepEqual(first, { ...WHOLE, cpu: null, perCore: null, load: null, net: undefined, disks: undefined, temp: undefined, watts: undefined })
    // How busy it has been takes two. What else comes with the second is only a matter of time.
    assert.deepEqual([second!.memory, second!.load, second!.cpu, second!.perCore, second!.processes], ['normal', 1.5, null, null, 2])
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
      const { all, asked, connections } = await readings(5, (question, reading) => (question === 'the helper' ? 300 : reading === 0 && question.startsWith('helper temps') ? ms : 20))
      assert.deepEqual(all.slice(-2).map(({ told }) => told!.load), [1.5, 1.5], `${ms} ms`)
      assert.equal(all.at(-1)!.told!.cpu, 37.5)
      assert.equal(connections, 1)
      // What nobody waits for is not put before the processor of the second reading, which is the third time that it is asked: one
      // goes with the list. After 9 s it had been given up on, and is not asked at all.
      const [, , third] = asked.flatMap((question, i) => (question === 'helper now' ? i : []))
      const names = asked.indexOf('helper gpus 0')
      assert.ok(ms === 9_000 ? names === -1 : names > third!, asked.join('\n'))
    }
  })

  test('whose helper never answers is waited for once, and has everything else', async () => {
    const { all, connections } = await readings(5, (question) => (question.startsWith('helper') ? Infinity : question === 'the helper' ? 300 : 20))
    assert.ok(all[0]!.ms < 6_500, `${all[0]!.ms} ms`)
    assert.ok(all.slice(2).every(({ ms }) => ms < 2_000), all.map(({ ms }) => ms).join(', '))
    assert.deepEqual(all.at(-1)!.told, { ...WHOLE, cpu: null, perCore: null, load: null, temp: null, watts: undefined })
    assert.equal(connections, 1)
  })

  for (const [ms, starts] of [[350, 15_000], [350, 30_000], [600, Infinity], [1_200, 20_000], [1_200, Infinity]] as const) {
    test(`with programs of ${ms} ms, and an osascript that ${starts === Infinity ? 'never starts' : `takes ${starts / 1_000} s to`}, has its memory in every reading, with one connection`, async () => {
      const { all, connections } = await readings(12, (question) => (question === 'the helper' ? starts : question.startsWith('helper') ? 20 : ms))
      assert.deepEqual([connections, all.map(({ error, told }) => error ?? told!.memory)], [1, all.map(() => 'normal')])
      const last = all.at(-1)!.told!
      assert.deepEqual([last.processes, last.disks, last.net], [2, 2, 1_000])
      assert.deepEqual([last.cpu, last.load], starts === Infinity ? [null, null] : [37.5, 1.5])
    })
  }

  test('is not gone while it answers anything, though its memory takes longer than it takes to find out that one is', async () => {
    const { all, connections } = await readings(3, (question) => (question === 'the helper' ? Infinity : 4_000))
    assert.deepEqual([connections, all.map(({ error, told }) => error ?? told!.memory)], [1, [undefined, 'normal', 'normal']])
  })

  test('says how much each process works only when it knows, and never by a clock that was not its own', async () => {
    const { all } = await readings(6, (question) => (question === 'the helper' ? 6_000 : 350))
    const works = all.map(({ works }) => works)
    assert.ok(works.every((cpu) => cpu == null || (cpu > 48 && cpu < 52)), works.join(', '))
    assert.ok(works.at(-1) != null)
  })

  test('is given time for each thing that its helper is asked from when that has its turn', async () => {
    const { all, connections } = await readings(4, (question) => (question === 'the helper' ? 300 : /^helper (temps|battery)/.test(question) ? 4_500 : 20))
    assert.deepEqual([all.at(-1)!.told!.temp, all.at(-1)!.told!.watts, connections], [62, -11.4, 1])
  })

  test('has its processor and its memory again as soon as its programs answer, after 17 s, and never says that it cannot list its processes', async () => {
    let from: number | undefined
    const { all } = await readings(5, (question) => (performance.now() - (from ??= performance.now()) < 17_000 && !question.includes('hw.logicalcpu') ? Infinity : 20))
    assert.deepEqual(all.map(({ cannotList }) => cannotList === true), all.map(() => false))
    // The first one that is told since, and those after it. The rest comes back each at its own pace.
    const back = all.findIndex(({ told }) => told?.load === 1.5)
    assert.ok(back > 0 && back < 4, `reading ${back}`)
    for (const [i, { told }] of all.slice(back).entries()) assert.deepEqual([told!.memory, told!.load, told!.cpu, told!.processes], ['normal', 1.5, i === 0 ? null : 37.5, 2])
    // They are asked for once, and it had hung just then.
    assert.equal(all.at(-1)!.groups, 2)
  })

  test('is as good as gone when none of its programs answers, as soon as ever, whatever its shell still says', async () => {
    const { all } = await readings(3, (question, reading) => (reading < 2 ? 20 : Infinity), 100)
    assert.equal(all[2]!.error, 'the host gave no reading')
    // Sooner than what it was asked is given up on.
    assert.ok(all[2]!.ms < PATIENCE.stuckMs, `${all[2]!.ms} ms`)
  })

  test('is asked first for what a reading cannot do without, and only once that is over for what takes long', async () => {
    const { all, asked } = await readings(4, (question) => (question === 'the helper' ? 100 : 10))
    // The first one has all that does not need another before it.
    assert.deepEqual([all[0]!.told, all.at(-1)!.told], [{ ...WHOLE, cpu: null, perCore: null, net: null }, WHOLE])
    // The two that are asked together start at once.
    assert.deepEqual([asked.slice(0, 2).sort(), asked.slice(2, 5).sort()], [
      ['/usr/sbin/sysctl -n hw.logicalcpu hw.memsize kern.boottime machdep.cpu.brand_string', 'the helper'],
      ['/usr/bin/vm_stat', '/usr/sbin/sysctl -n hw.memsize vm.swapusage kern.memorystatus_vm_pressure_level kern.memorystatus_level', 'helper now']
    ])
    const last = asked.findIndex((question) => question.startsWith('/bin/ps'))
    assert.ok(['hw.perflevel0', 'kern.osproductversion'].every((what) => asked.findIndex((question) => question.includes(what)) > last), asked.join('\n'))
  })
})

/** Reads a Mac that never answers, and says where its programs are once they have started. */
const READS = `const [ssh, mac] = process.argv.slice(-2)
Promise.all([import(ssh), import(mac)]).then(async ([{ sshReader }, { slowMac }]) => {
  const { asked, folder, ready, start } = slowMac(() => Infinity)
  await ready()
  sshReader({ alias: 'mac' }, null, { start }).read()
  const says = setInterval(() => asked.length > 1 && (console.log(folder), clearInterval(says)), 10)
})`

if (process.platform !== 'win32') test('the invented Mac leaves nothing behind, also when what uses it is killed', async () => {
  const uses = spawn(process.execPath, ['-e', READS, ...['../src/ssh.ts', './slow-mac.ts'].map((file) => new URL(file, import.meta.url).href)], { stdio: ['ignore', 'pipe', 'inherit'] })
  const folder = String((await come(once(uses.stdout, 'data')))[0]).trim()
  // Each has a pipe there with its number.
  const programs = readdirSync(folder).filter((name) => /^\d+$/.test(name)).map(Number)
  assert.ok(programs.length > 1)
  uses.kill('SIGKILL')
  assert.deepEqual(await Promise.all(programs.map(gone)), programs.map(() => true))
  assert.ok(await until(() => !existsSync(folder)), 'its folder is there')
})
