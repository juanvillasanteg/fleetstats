// What is kept of each GPU of a computer that has several (src/history.ts): each by its number, whichever is the
// first, and nothing of one is ever told of another.
import { assert, describe, test } from 'orca/testing'
import { frameOf, slotsOf, type Series } from '../dashboard/src/charts/slots.ts'
import { GPU_NUMBERS } from '../src/bounds.ts'
import { GPU_FIGURES, HistoryRing, LONG_WINDOW_MS, MINUTE_MS, toColumns } from '../src/history.ts'
import { estimateCloneBytes, gpusWithin } from '../src/bridge.ts'
import { systemPointOf } from '../src/merge.ts'
import type { GpuMinutes, MacSystem } from '../src/model.ts'

const START = 1_800_000_000_000
const EVERY = 5_000

/** One at this percentage, and with this much of the memory of its own in use: of the first, as much as that. */
type One = readonly [id: number, percent: number, memory?: number]
/** A computer whose GPUs are so, by their numbers, the first one first. */
const system = (first: One, ...others: One[]): MacSystem => ({
  net: null, disk: null, battery: null,
  gpu: { percent: first[1], ...(first[0] && { id: first[0] }), vram: { used: first[2] ?? first[1], total: 100 } },
  ...(others.length && { gpus: others.map(([id, percent, memory]) => ({ id, percent, ...(memory !== undefined && { vram: { used: memory * 2, total: 200 } }) })) }),
  temp: { cpuC: 50, gpuC: 30 + first[1] / 2 }, power: { cpuW: 10, gpuW: 2 * first[1] }
})
const add = (ring: HistoryRing, t: number, read: MacSystem): boolean => ring.add({ t, cpu: 5, mem: 6, ...systemPointOf(read) }, t)
/** What it is told that each GPU but the first was at, and how much of its memory was in use. */
const useOf = (ring: HistoryRing) => Object.fromEntries((ring.use()?.gpus ?? []).map(({ id, gpu }) => [id, gpu]))
const memoryOf = (ring: HistoryRing) => Object.fromEntries((ring.use()?.gpus ?? []).map(({ id, vram }) => [id, vram]))
const known = (values: readonly (number | null)[] | undefined): number[] => (values ?? []).filter((value) => value !== null)

describe('the history of each GPU', () => {
  test('of the first it is where it was; and of each of the others, how busy it was', () => {
    const ring = new HistoryRing()
    for (const [i, percent] of [10, 20, 30].entries()) add(ring, START + i * EVERY, system([0, percent], [1, 60 + i], [2, 0]))
    const columns = toColumns(ring.all())
    assert.deepEqual([columns.gpu, columns.vram, columns.gw], [[10, 20, 30], [10, 20, 30], [20, 40, 60]])
    assert.equal(JSON.stringify(columns).includes('gpus'), false)
    assert.deepEqual(ring.use(), { t: [0, 1, 2].map((i) => START + i * EVERY), gpus: [{ id: 1, gpu: [60, 61, 62] }, { id: 2, gpu: [0, 0, 0] }] }, 'and nothing of a memory that they do not say')
    assert.equal(new HistoryRing().use(), null)
  })

  test('one that does the same as the first is drawn as the first, whatever it does and however it was read', () => {
    const loads: Record<string, (seconds: number) => number | null> = {
      'at rest, and then not': (seconds) => (seconds < 55 ? 0 : 100),
      'always at the same': () => 40,
      'up and down': (seconds) => (seconds % 95 < 40 ? 10 : 80),
      'each time another': (seconds) => (seconds * 7) % 100,
      'not read at all for a while, nor alone at times': (seconds) => (seconds > 100 && seconds < 400 ? null : seconds % 60 === 30 ? null : seconds < 450 ? 20 : 90)
    }
    for (const [what, load] of Object.entries(loads)) {
      const ring = new HistoryRing()
      let now = START
      for (let seconds = 5; seconds <= 600; seconds += 5) {
        const percent = load(seconds)
        now = START + seconds * 1_000
        if (percent !== null) add(ring, now, system([0, percent, 100 - percent], [1, percent, 100 - percent]))
        // Between those there is one of the rest of the computer, but for a while when there is none of anything.
        else if (seconds > 380 || seconds < 100) add(ring, now, { ...system([0, 0]), gpu: null })
      }
      const [first, { t, gpus: [other] }] = [toColumns(ring.all()), ring.use()!]
      for (const step of [5_000, 30_000, 120_000]) {
        const bars = (series: Series) => slotsOf(series, frameOf(600_000, 600_000 / step, now)).map((slot) => slot && Math.round(slot.mean * 10) / 10)
        for (const figure of ['gpu', 'vram'] as const) assert.deepEqual(bars({ t, v: other![figure]! }), bars({ t: first.t, v: first[figure]! }), `${figure}: ${what}, in bars of ${step / 1_000} s`)
      }
    }
  })

  test('the memory of each is kept too, with a hole and no zero where it is not known', () => {
    const ring = new HistoryRing()
    const { gpus: _gpus, ...alone } = system([0, 50])
    for (const [i, read] of [
      system([0, 50], [1, 60, 40], [2, 5]),
      // It sleeps, which is how busy it is and nothing of its memory; and then it is not read.
      { ...alone, gpus: [{ id: 1, percent: 0, asleep: true as const }, { id: 2, percent: 5 }] },
      alone,
      { ...alone, gpus: [{ id: 1, percent: 61, vram: { used: 82, total: 200 } }, { id: 2, percent: 5, vram: { used: 1, total: 10, shared: true as const } }] }
    ].entries()) add(ring, START + i * EVERY, read)
    assert.deepEqual([useOf(ring)[1], memoryOf(ring)], [[60, 0, null, 61], { 1: [40, null, null, 41], 2: [null, null, null, 10] }])
    const minutes = ring.gpuMinutes(START + 10 * MINUTE_MS)!.gpus.map(({ mean, high, low }) => [mean, high, low].map(({ vram }) => vram))
    assert.deepEqual(minutes, [[[40, 41], [40, 41], [40, 41]], [[null, 10], [null, 10], [null, 10]]])
  })

  test('those at rest are kept once, though what is in use of their memory moves a little', () => {
    const ring = new HistoryRing()
    for (const [i, used] of [40, 40.004, 39.998, 41].entries()) add(ring, START + i * EVERY, system([0, 50], [1, 0, used]))
    const [first, ...others] = ring.all().map(({ gpus }) => gpus)
    assert.deepEqual(others.map((one) => one === first), [true, true, false])
  })

  test('with one there is nothing more, nor a number', () => {
    const ring = new HistoryRing()
    add(ring, START, system([0, 10]))
    assert.deepEqual([ring.use(), Object.keys(ring.all()[0]!).filter((key) => /gpu./i.test(key))], [null, []])
  })

  test('another that comes to be the first brings what it did, and takes the place of nothing', () => {
    const ring = new HistoryRing()
    for (let i = 0; i < 4; i += 1) add(ring, START + i * EVERY, system([0, 90 + i, 80 + i], [1, i, 10 + i]))
    // The first is taken out.
    add(ring, START + 4 * EVERY, system([1, 4, 14]))
    const columns = toColumns(ring.all())
    assert.deepEqual([columns.gpu, columns.vram], [[0, 1, 2, 3, 4], [10, 11, 12, 13, 14]])
    assert.deepEqual([useOf(ring)[0], memoryOf(ring)[0]], [[90, 91, 92, 93, null], [80, 81, 82, 83, null]])
    assert.deepEqual(columns.gt!.slice(0, 4), [null, null, null, null], 'of the one before there is none of its temperature')
    assert.deepEqual(columns.gw, [180, 182, 184, 186, 8], 'what the GPUs of the host drew is not of any one of them')
    assert.equal(ring.changedFrom, Number.NEGATIVE_INFINITY, 'all that was told of it has changed')
    assert.deepEqual(columns.cw, [10, 10, 10, 10, 10])
    // And another is plugged in, bigger.
    add(ring, START + 5 * EVERY, system([2, 77, 66], [1, 5, 15]))
    const { gpu, vram } = toColumns(ring.all())
    assert.deepEqual([gpu, vram], [[null, null, null, null, null, 77], [null, null, null, null, null, 66]])
    assert.deepEqual([useOf(ring)[1], memoryOf(ring)[1]], [[0, 1, 2, 3, 4, 5], [10, 11, 12, 13, 14, 15]])
  })

  test('a reading of before the change that comes later is told with what is of each', () => {
    const ring = new HistoryRing()
    add(ring, START, system([0, 90], [1, 1]))
    add(ring, START + 60_000, system([1, 5]))
    ring.insertMissing({ t: START + 30_000, cpu: 5, mem: 6, ...systemPointOf(system([0, 95], [1, 3])) }, START + 60_000, 2_000)
    assert.deepEqual(toColumns(ring.all()).gpu, [1, 3, 5])
    assert.deepEqual(useOf(ring)[0]?.slice(0, 2), [90, 95])
  })

  test('the same through six hours: each minute goes with its own GPU', () => {
    const ring = new HistoryRing()
    const half = LONG_WINDOW_MS / 2
    for (let t = 0; t < half; t += 20_000) add(ring, START + t, system([0, 80, 70], [1, 20, 10]))
    const before = ring.minutes(START + half)!
    const others = ring.gpuMinutes(START + half)!
    const told = ({ gpus }: GpuMinutes, at: number) => gpus.map(({ id, mean }) => [id, mean.gpu!.at(at), mean.vram!.at(at)])
    assert.deepEqual([before.mean.gpu!.at(-1), before.mean.vram!.at(-1), before.mean.watts!.at(-1), told(others, -1), others.t.length], [80, 70, 170, [[1, 20, 10]], before.t.length])
    add(ring, START + half, system([1, 40, 30]))
    const after = ring.minutes(START + half + MINUTE_MS, others.t.at(-1)!, before.rev)!
    assert.notEqual(after.rev, before.rev, 'they are all told again')
    assert.equal(after.mean.gpu!.find((value) => value === 80), undefined)
    assert.deepEqual([after.mean.gpu![10], after.mean.vram![10], after.mean.watts?.[10] ?? null, after.mean.cw![10]], [20, 10, 170, 10])
    assert.deepEqual(told(ring.gpuMinutes(START + half + MINUTE_MS)!, 10), [[0, 80, 70]])
  })

  test('numbers of another count: nothing is kept of the others, and of the first only if it is known to be the same', () => {
    for (const isSame of [true, false]) {
      const ring = new HistoryRing()
      for (let t = 0; t < 40 * MINUTE_MS; t += 20_000) add(ring, START + t, system([0, 80], [1, 20, 10]))
      const now = START + 40 * MINUTE_MS
      assert.equal(ring.forget(isSame ? ['gpus'] : ['gpus', ...GPU_FIGURES]), true)
      add(ring, now, system([1, 9], [0, 3, 2]))
      const { gpu, cpu } = toColumns(ring.all())
      assert.deepEqual([gpu![0], gpu!.at(-1), cpu[0], Object.keys(useOf(ring)), known(useOf(ring)[0]), known(memoryOf(ring)[0])], [isSame ? 80 : null, 9, 5, ['0'], [3], [2]], String(isSame))
      assert.deepEqual([ring.minutes(now)!.mean.gpu?.[1] ?? null, ring.gpuMinutes(now)!.gpus.map(({ id, mean }) => [id, mean])], [isSame ? 80 : null, [[0, { gpu: [3], vram: [2] }]]])
    }
  })

  test('watts that are not known to be of all of them go from the last hours too, and nothing else does', () => {
    const ring = new HistoryRing()
    for (let t = 0; t < 40 * MINUTE_MS; t += 20_000) add(ring, START + t, system([0, 80], [1, 20]))
    const now = START + 40 * MINUTE_MS
    ring.forget(['gw'])
    assert.deepEqual([ring.forget(['gw']), new HistoryRing().forget(['gpus', 'gw', ...GPU_FIGURES])], [false, false], 'there is no more of it')
    const [{ gw, cw, gpu }, { mean }] = [toColumns(ring.all()), ring.minutes(now)!]
    assert.deepEqual([gw, cw![0], gpu![0], mean.gw, mean.watts, mean.cw![0], mean.gpu![0], useOf(ring)[1]![0]], [undefined, 10, 80, undefined, undefined, 10, 80, 20])
  })

  test('what is told of them always fits in an answer, with every reading if it can be, and never more GPUs than a host has', () => {
    /** Half an hour, or six, at this pace, of so many others, which may be other ones each time. */
    const ringOf = (every: number, count: number, isMadeUp: boolean, ms: number): HistoryRing => {
      const ring = new HistoryRing()
      for (let i = 0; i * every < ms; i += 1) {
        const [t, first] = [START + i * every, isMadeUp && every > 1_000 ? i % GPU_NUMBERS : 0]
        const others = Array.from({ length: count }, (_, k): One => [(1 + (isMadeUp ? i * count : 0) + k) % GPU_NUMBERS, (i * 7 + k) % 100, (i + k) % 100]).filter(([id]) => id !== first)
        ring.add({ t, cpu: 5, mem: 6, ...systemPointOf(system([first, 1], ...others)) }, t, every)
      }
      return ring
    }
    const HALF = 30 * MINUTE_MS
    for (const [every, count, isMadeUp, all] of [[500, 7, false, true], [1_000, 15, false, true], [500, 15, false, false], [500, 15, true, true], [2_500, 15, true, true]] as const) {
      const ring = ringOf(every, count, isMadeUp, HALF)
      const { t, gpus } = gpusWithin(ring.use()!)
      const why = `${count} each ${every} ms${isMadeUp ? ', made up' : ''}`
      assert.ok(estimateCloneBytes({ machineId: 'x'.repeat(200), gpus: { t, gpus } }) < 1024 * 1024, why)
      assert.deepEqual([t.length === ring.size, t.at(-1), gpus.length <= 15], [all, ring.last()!.t, true], why)
      assert.ok(t.length >= 1_500 || all, `${why}: ${t.length}`)
    }
    const ring = ringOf(20_000, 15, true, LONG_WINDOW_MS)
    const minutes = ring.gpuMinutes(START + LONG_WINDOW_MS)!
    assert.ok(minutes.gpus.length <= 15 && estimateCloneBytes({ machineId: 'x'.repeat(200), minutes }) < 1024 * 1024)
  })

  test('one that is unplugged and comes back as another, day after day, takes nothing from the rest', () => {
    const ring = new HistoryRing()
    // Twenty times in ten hours, and never two in the same half hour.
    for (let i = 0; i < 20; i += 1) for (let m = 0; m < 31; m += 1) add(ring, START + (i * 31 + m) * MINUTE_MS, system([0, 1], [1, 30], [2 + i, 40]))
    assert.deepEqual(ring.use()!.gpus.map(({ id, gpu }) => [id, known(gpu).length]).sort(), [[1, 31], [21, 31]])
  })
})
