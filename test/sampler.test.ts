import { assert, describe, test } from 'orca/testing'
import type { LocalSample, MacMemory } from '../src/model.ts'
import { cpuDelta, GUESTS_MAX_AGE_MS, LocalSampler, SYSTEM_WAIT_MS, type CpuInfo, type OsSource, type SystemReader } from '../src/sampler.ts'
import { FakeTime, flush, macMemory } from './helpers.ts'

const cpu = (user: number, sys: number, idle: number): CpuInfo => ({
  model: '  Example CPU  ',
  times: { user, nice: 0, sys, idle, irq: 0 }
})

test('cpuDelta is busy time over total time, per core and overall', () => {
  const before = [cpu(100, 0, 900), cpu(0, 0, 1_000)]
  const after = [cpu(150, 50, 1_000), cpu(0, 0, 1_200)]
  const d = cpuDelta(before, after)
  assert.ok(d)
  assert.deepEqual(d.perCore, [50, 0])
  assert.equal(Math.round(d.total * 100) / 100, 25)
  assert.equal(Math.round(d.system! * 100) / 100, 12.5)
})

// The system's is the kernel's own work, interrupts included, and the rest is of the programs, at any priority.
test('cpuDelta tells the time of the system from that of the programs, and means the same on every system', () => {
  const at = (user: number, nice: number, sys: number, idle: number, irq: number): CpuInfo => ({ model: 'x', times: { user, nice, sys, idle, irq } })
  const before = [at(0, 0, 0, 0, 0), at(0, 0, 0, 0, 0)]
  const shares = (after: CpuInfo[], options: Parameters<typeof cpuDelta>[2]): number[] => {
    const { total, system } = cpuDelta(before, after, options)!
    return [total, system!].map((value) => Math.round(value * 10) / 10)
  }
  // Linux gives interrupts apart, and leaves out what waits for the disk or is taken by a hypervisor: here, 200 ms of each core.
  assert.deepEqual(shares([at(200, 100, 80, 400, 20), at(0, 0, 0, 800, 0)], { platform: 'linux', elapsedMs: 1_000 }), [20, 5])
  // Windows has them in the time of the system already.
  assert.deepEqual(shares([at(300, 0, 100, 600, 60), at(0, 0, 0, 1_000, 0)], { platform: 'win32' }), [20, 5])
  // A Mac has them there too, and gives none.
  assert.deepEqual(shares([at(200, 100, 100, 600, 0), at(0, 0, 0, 1_000, 0)], { platform: 'darwin' }), [20, 5])
  // Of what Windows takes for its own, 400 ms were of the programs in a virtual machine.
  assert.deepEqual(shares([at(0, 0, 500, 500, 60), at(0, 0, 0, 1_000, 0)], { platform: 'win32', guestMs: 400 }), [25, 5])
  // One that says it for all the cores together (a Mac over SSH).
  assert.deepEqual(shares([at(400, 0, 0, 600, 0), at(0, 0, 0, 1_000, 0)], { platform: 'darwin', systemMs: 100 }), [20, 5])
})

test('the time of the system is never more than there was, nor less than nothing', () => {
  // On Windows it is worked out from two counters that are not read at the same moment, and can go back.
  assert.equal(cpuDelta([cpu(0, 50, 0)], [cpu(100, 40, 910)])!.system, 0)
  const all = cpuDelta([cpu(50, 0, 0)], [cpu(40, 100, 910)])!
  assert.equal(all.system, all.total)
  assert.equal(cpuDelta([cpu(0, 0, 0)], [cpu(10, 0, 990)], { systemMs: 500 })!.system, 1)
  assert.equal(cpuDelta([cpu(0, 0, 0)], [cpu(10, 0, 990)], { systemMs: -500 })!.system, 0)
  assert.equal(cpuDelta([cpu(0, 0, 0)], [cpu(0, 100, 900)], { guestMs: 130 })!.system, 0)
})

test('cpuDelta cannot compare readings with a different core count, or no baseline', () => {
  assert.equal(cpuDelta([cpu(1, 1, 1)], [cpu(1, 1, 1), cpu(1, 1, 1)]), null)
  assert.equal(cpuDelta([], [cpu(1, 1, 1)]), null)
})

test('cpuDelta treats a counter that went backwards as idle', () => {
  const d = cpuDelta([cpu(500, 0, 500)], [cpu(100, 0, 600)])
  assert.deepEqual(d, { total: 0, perCore: [0], system: 0 })
})

// Node on Windows gives `sys` as kernel time less idle, which already holds interrupt time.
test('cpuDelta on Windows does not count interrupt time twice', () => {
  const at = (user: number, sys: number, idle: number, irq: number): CpuInfo => ({ model: 'x', times: { user, nice: 0, sys, idle, irq } })
  const before = [at(0, 0, 0, 0)]
  const after = [at(100, 100, 800, 80)] // 80 ms of interrupts, inside the 100 ms of sys
  assert.deepEqual(cpuDelta(before, after, { platform: 'win32' }), { total: 20, perCore: [20], system: 10 })
  // Elsewhere `irq` is its own slice of the time.
  assert.equal(Math.round(cpuDelta(before, after, { platform: 'linux' })!.total * 10) / 10, 25.9)
  assert.equal(Math.round(cpuDelta(before, after)!.total * 10) / 10, 25.9)
})

// Node on Linux leaves out time waiting for disk (and soft interrupts, and time a hypervisor took).
test('cpuDelta on Linux does not read a core waiting for disk as busy', () => {
  const before = [cpu(0, 0, 0), cpu(0, 0, 0)]
  const after = [cpu(1_200, 300, 500), cpu(250, 0, 4_750)] // core 0: 3 s of its 5 s waited for disk
  const blind = cpuDelta(before, after, { platform: 'linux' })!
  assert.deepEqual(blind.perCore, [75, 5], 'without the time that passed, the wait is missing from the total')
  const timed = cpuDelta(before, after, { platform: 'linux', elapsedMs: 5_000 })!
  assert.deepEqual(timed.perCore, [30, 5])
  assert.equal(timed.total, 17.5)
  // A clock a little behind the counters never shrinks a core's total, and only Linux uses it.
  assert.deepEqual(cpuDelta(before, after, { platform: 'linux', elapsedMs: 1_000 })!.perCore, [75, 5])
  assert.deepEqual(cpuDelta(before, after, { platform: 'darwin', elapsedMs: 5_000 })!.perCore, [75, 5])
  assert.deepEqual(cpuDelta(before, after, { platform: 'linux', elapsedMs: Number.NaN })!.perCore, [75, 5])
})

test('LocalSampler times its own readings, for Linux', () => {
  const readings = [[cpu(0, 0, 0)], [cpu(1_500, 0, 500)]] // 3 s of the 5 s waited for disk
  let i = 0
  let clock = 0
  const source: OsSource = {
    cpus: () => readings[i]!,
    totalmem: () => 8_000,
    freemem: () => 2_000,
    loadavg: () => [0, 0, 0],
    uptime: () => 1,
    hostname: () => 'h',
    platform: () => 'linux',
    arch: () => 'x64',
    release: () => 'r',
    now: () => 1_000
  }
  const sampler = new LocalSampler(source, null, () => clock)
  i = 1
  clock = 5_000
  assert.deepEqual(sampler.sample().cpu, { total: 30, perCore: [30], system: 0 })
})

test('LocalSampler reports CPU since its previous reading', () => {
  const readings = [
    [cpu(0, 0, 0), cpu(0, 0, 0)],
    [cpu(30, 10, 60), cpu(10, 0, 90)],
    [cpu(30, 10, 160), cpu(10, 0, 190)]
  ]
  let i = 0
  const source: OsSource = {
    cpus: () => readings[Math.min(i, readings.length - 1)]!,
    totalmem: () => 8_000,
    freemem: () => 9_000,
    loadavg: () => [0.5, 0.25],
    uptime: () => 12.6,
    hostname: () => 'test-host',
    platform: () => 'linux',
    arch: () => 'arm64',
    release: () => '6.1.0-test',
    now: () => 1_000 + i
  }
  const sampler = new LocalSampler(source)
  assert.equal(sampler.latest(), null)
  i = 1
  const first = sampler.sample()
  assert.deepEqual(first.cpu, { total: 25, perCore: [40, 10], system: 5 })
  assert.equal(first.cpuModel, 'Example CPU')
  assert.equal(first.cores, 2)
  assert.deepEqual(first.memory, { total: 8_000, free: 8_000 }) // free is capped at total
  assert.deepEqual(first.load, [0.5, 0.25, 0])
  assert.equal(first.uptimeSec, 13)
  i = 2
  const second = sampler.sample()
  assert.deepEqual(second.cpu, { total: 0, perCore: [0, 0], system: 0 })
  assert.equal(sampler.latest(), second)
  assert.equal(second.coreGroups, null, 'no split until one is handed in')
  sampler.setCoreGroups([
    { kind: 'performance', start: 1, count: 1 },
    { kind: 'efficiency', start: 0, count: 1 }
  ])
  assert.deepEqual(sampler.sample().coreGroups, [
    { kind: 'performance', start: 1, count: 1 },
    { kind: 'efficiency', start: 0, count: 1 }
  ])
  sampler.setCoreGroups([{ kind: 'performance', start: 0, count: 8 }])
  assert.equal(sampler.sample().coreGroups, null, 'a split that does not fit these cores is ignored')
})

test('LocalSampler survives os.cpus() returning nothing', () => {
  const source: OsSource = {
    cpus: () => [],
    totalmem: () => 1,
    freemem: () => 1,
    loadavg: () => [],
    uptime: () => 1,
    hostname: () => 'h',
    platform: () => 'linux',
    arch: () => 'x64',
    release: () => 'r',
    availableParallelism: () => 3,
    now: () => 1
  }
  const s = new LocalSampler(source).sample()
  assert.equal(s.cpu, null)
  assert.equal(s.cores, 3)
})

/** A Windows with one core, whose virtual machines the test tells of when it likes. */
function windows() {
  const time = new FakeTime()
  const did = cpu(0, 0, 0)
  let tell!: (ms: number | null) => void
  let end: () => void = () => {}
  const system: SystemReader = {
    onGuests: (listener) => void (tell = listener),
    refresh: () => new Promise((resolve) => (end = resolve)),
    snapshot: () => null
  }
  const source: OsSource = { ...macSource(() => 1), platform: () => 'win32', cpus: () => [structuredClone(did)] }
  const sampler = new LocalSampler(source, null, () => time.now(), time, system)
  const sharesOf = (sample: LocalSample): unknown[] => [sample.cpu!.total, sample.cpu!.system].map((value) => value && Math.round(value * 10) / 10)
  return {
    time,
    sampler,
    sharesOf,
    /** The core works for a second, so much of it for programs and so much for the kernel. */
    work(user: number, sys: number): void {
      did.times.user += user
      did.times.sys += sys
      did.times.idle += 1_000 - user - sys
      time.advance(1_000)
    },
    tell,
    /** A reading that is told that they have run for so long, and has something else to wait for. */
    async read(guests: number | null, meanwhile = (): void => {}): Promise<unknown[]> {
      const ready = sampler.prepare()
      tell(guests)
      meanwhile()
      end()
      await ready
      return sharesOf(sampler.sample())
    },
    /** A reading that is told nothing in time. */
    async late(): Promise<LocalSample> {
      const ready = sampler.prepare()
      time.advance(SYSTEM_WAIT_MS)
      await ready
      return sampler.sample()
    }
  }
}

test('on Windows, what a virtual machine does is of the programs, by what is known at the moment the total is read; where nobody knows it there is a total and no more', async () => {
  const { work, read } = windows()
  work(100, 400)
  assert.deepEqual(await read(9_000), [50, undefined], 'how long since the reading before is not known yet')
  work(100, 400)
  assert.deepEqual(await read(9_300, () => work(0, 1_000)), [50, 10], 'what comes after it was told is of the next one')
  work(100, 0)
  assert.deepEqual(await read(9_900), [55, 20])
  work(100, 400)
  assert.deepEqual(await read(9_900), [50, 40], 'none has run')
  work(100, 400)
  assert.deepEqual(await read(null), [50, undefined], 'there are some, and nobody knows how long')
  work(100, 400)
  assert.deepEqual(await read(10_000), [50, undefined])
  work(100, 400)
  assert.deepEqual(await read(10_100), [50, 30])
  work(100, 400)
  assert.deepEqual(await read(300), [50, undefined], 'one of them has ended')
  work(100, 400)
  assert.deepEqual(await read(400), [50, 30])
})

describe('on Windows, a reading that is told of the virtual machines too late', () => {
  /** With three readings in time, the last one with three quarters of the kernel's time for them. */
  async function steady() {
    const it = windows()
    const changed: LocalSample[][] = []
    it.sampler.onParts((samples) => changed.push([...samples]))
    it.work(100, 400)
    await it.read(1_000)
    it.work(100, 400)
    assert.deepEqual(await it.read(1_300), [50, 10])
    return { ...it, changed }
  }

  test('goes out when it was to, and has its parts: as in the last measure first, and then as measured', async () => {
    const { work, late, tell, read, sharesOf, changed, sampler } = await steady()
    // The virtual machines stop, and it is the system that works.
    work(200, 800)
    const sample = await late()
    assert.deepEqual([sharesOf(sample), sample.cpu!.unsure], [[100, 20], true], 'a quarter of what the kernel did, as in the reading before')
    assert.deepEqual(changed, [])
    // Of the 1 000 ms that the kernel has worked since they were last known, 100 were theirs.
    work(0, 200)
    tell(1_400)
    assert.deepEqual(changed, [[sample]])
    assert.deepEqual([sharesOf(sample), 'unsure' in sample.cpu!], [[100, 72], false])
    assert.equal(sampler.latest(), sample)
    // The next one goes on from there: of its 600, 20 were before the answer.
    work(0, 400)
    assert.deepEqual(await read(1_400), [30, 29])
  })

  test('is one of several, and each has that part of what the kernel did in it', async () => {
    const { work, late, tell, sharesOf, changed } = await steady()
    const samples: LocalSample[] = []
    for (const kernel of [100, 900, 400]) {
      work(100, kernel)
      samples.push(await late())
    }
    assert.deepEqual(samples.map(sharesOf), [[20, 2.5], [100, 22.5], [50, 10]])
    work(0, 600)
    tell(1_300 + 1_000)
    assert.deepEqual(samples.map(sharesOf), [[20, 5], [100, 45], [50, 20]], 'half of it')
    assert.deepEqual(changed, [samples])
  })

  test('has them too when the answer comes while the next one waits for its own', async () => {
    const { work, late, read, sharesOf } = await steady()
    work(100, 400)
    const sample = await late()
    work(100, 400)
    assert.deepEqual(await read(1_300 + 400), [50, 20])
    assert.deepEqual(sharesOf(sample), [50, 20])
  })

  test('is left with its total alone when it turns out that nobody knows, or that one of them has ended', async () => {
    for (const answer of [null, 200]) {
      const { work, late, tell, read, sharesOf, changed } = await steady()
      work(100, 400)
      const sample = await late()
      tell(answer)
      assert.deepEqual([sharesOf(sample), changed], [[50, undefined], [[sample]]], String(answer))
      work(100, 400)
      assert.deepEqual(await read(1_000), [50, undefined])
      work(100, 400)
      assert.deepEqual(await read(1_300), [50, 10])
    }
  })

  test('goes by them no longer than one reading, and neither do those before it: nobody knows it any more', async () => {
    const { time, work, late, tell, read, sharesOf, changed } = await steady()
    work(100, 400)
    const first = await late()
    assert.deepEqual([sharesOf(first), first.cpu!.unsure], [[50, 10], true])
    time.advance(GUESTS_MAX_AGE_MS)
    work(100, 400)
    const second = await late()
    assert.deepEqual([first, second].map((sample) => [sharesOf(sample), sample.cpu!.unsure]), [[[50, undefined], undefined], [[50, undefined], undefined]])
    assert.deepEqual(changed, [[first]])
    // What comes at last is only where the next one begins.
    tell(1_600)
    assert.equal(changed.length, 1)
    work(100, 400)
    assert.deepEqual(await read(1_700), [50, undefined])
    work(100, 400)
    assert.deepEqual(await read(1_900), [50, 20])
  })

  test('says nothing of them while they have never been known', async () => {
    const { work, late, sharesOf } = windows()
    work(100, 400)
    assert.deepEqual(sharesOf(await late()), [50, undefined])
  })
})

function macSource(now: () => number): OsSource {
  return {
    cpus: () => [cpu(0, 0, 0)],
    totalmem: () => 16 * 2 ** 30,
    freemem: () => 2 ** 30,
    loadavg: () => [1, 1, 1],
    uptime: () => 1,
    hostname: () => 'h',
    platform: () => 'darwin',
    arch: () => 'arm64',
    release: () => 'r',
    now
  }
}

test('on a Mac, prepare() reads memory for the next sample; a reading too old is not attached', async () => {
  let clock = 0
  let reads = 0
  let answer: MacMemory | null = macMemory()
  const reader = {
    read: async () => {
      reads += 1
      return answer
    }
  }
  const source = macSource(() => clock)
  const sampler = new LocalSampler(source, reader, () => clock)
  assert.equal(sampler.sample().macMemory, undefined, 'nothing read yet')
  await sampler.prepare()
  assert.deepEqual(sampler.sample().macMemory, macMemory())
  assert.deepEqual(sampler.sample().memory, { total: 16 * 2 ** 30, free: 2 ** 30 }, 'os memory is still there for older readers')
  clock += 12_001
  assert.equal(sampler.sample().macMemory, undefined, 'a reading older than two intervals is dropped')
  answer = null
  await sampler.prepare()
  assert.equal(sampler.sample().macMemory, undefined, 'a failed read with nothing to carry leaves none')
  // Two prepares at once share one read.
  await Promise.all([sampler.prepare(), sampler.prepare()])
  assert.equal(reads, 3)
  const failing = new LocalSampler(source, { read: () => Promise.reject(new Error('boom')) }, () => clock)
  await failing.prepare()
  assert.equal(failing.sample().macMemory, undefined)
  await new LocalSampler(source).prepare() // no reader (not a Mac): resolves, reads nothing
})

test('a failed read carries the last reading, marked with its age, for up to 12 s: never dropped by one failure', async () => {
  let clock = 0
  let answer: MacMemory | null = macMemory({ pressure: 'warning', availablePercent: 20 })
  const sampler = new LocalSampler(macSource(() => clock), { read: async () => answer }, () => clock)
  await sampler.prepare()
  const fresh = sampler.sample().macMemory!
  assert.equal(fresh.ageMs, undefined, 'read with this sample')
  assert.equal(fresh.pressureAgeMs, undefined)
  answer = null // every read from now on fails
  for (const at of [5_000, 10_000, 12_000]) {
    clock = at
    await sampler.prepare()
    const carried = sampler.sample().macMemory
    assert.equal(carried?.pressure, 'warning', `kept at ${at} ms`)
    assert.equal(carried?.ageMs, at, 'marked with its age')
    assert.equal(carried?.pressureAgeMs, at)
  }
  clock = 12_001
  await sampler.prepare()
  assert.equal(sampler.sample().macMemory, undefined, 'and dropped once older than 12 s')
  // A reading the reader itself carried part of keeps its own age, plus the time since.
  clock = 20_000
  answer = macMemory({ pressureAgeMs: 4_000 })
  await sampler.prepare()
  assert.equal(sampler.sample().macMemory?.pressureAgeMs, 4_000)
  answer = null
  clock = 25_000
  await sampler.prepare()
  assert.equal(sampler.sample().macMemory?.pressureAgeMs, 9_000)
})

test('a read that never answers is given up on after 2.75 s, and the next sample starts a fresh one', async () => {
  const time = new FakeTime(0)
  let hang = true
  let reads = 0
  const reader = {
    read: () => {
      reads += 1
      return hang ? new Promise<MacMemory | null>(() => {}) : Promise.resolve(macMemory({ used: 13 * 2 ** 30 }))
    }
  }
  const sampler = new LocalSampler(macSource(time.now), reader, time.now, { setTimeout: time.setTimeout, clearTimeout: time.clearTimeout })
  let settled = false
  void sampler.prepare().then(() => {
    settled = true
  })
  time.advance(2_749)
  await flush()
  assert.equal(settled, false, 'still waiting at 2.749 s')
  time.advance(1)
  await flush()
  assert.equal(settled, true, 'given up on at 2.75 s')
  hang = false
  const next = sampler.prepare()
  await flush()
  await next
  assert.equal(reads, 2, 'a fresh read, not the hung one joined')
  assert.equal(sampler.sample().macMemory?.used, 13 * 2 ** 30)
})
