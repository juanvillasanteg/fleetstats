// How long each core of a Linux computer has worked (src/linux-cpus.ts), from invented /proc/stat files
// and, where there is one, this computer's own.
import { readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import { parseCpus } from '../src/linux-cpus.ts'
import { cpuDelta, realOs } from '../src/sampler.ts'

/** The columns of /proc/stat, in its order. */
const COLUMNS = ['user', 'nice', 'system', 'idle', 'iowait', 'irq', 'softirq', 'steal', 'guest', 'guest_nice'] as const
type Ticks = Partial<Record<(typeof COLUMNS)[number], number>>
const procStat = (cores: readonly Ticks[]): string =>
  [...cores.map((ticks, i) => `cpu${i} ${COLUMNS.map((column) => ticks[column] ?? 0).join(' ')}`), 'intr 12345 0 9', 'btime 1799990000', 'softirq 678 1 2'].join('\n')

/** What cores that have done this in `ms` come to. */
function load(cores: readonly Ticks[], ms: number) {
  const { total, system, perCore } = cpuDelta(parseCpus(procStat(cores.map(() => ({}))), 'x'), parseCpus(procStat(cores), 'x'), { platform: 'linux', elapsedMs: ms })!
  const round = (value: number): number => Math.round(value * 10) / 10
  return { total: round(total), system: round(system!), perCore: perCore.map(round) }
}

describe('the cores of a Linux computer', () => {
  test('work for as long as `top` says: with software interrupts, and without what waits for the disk or a hypervisor takes', () => {
    // Ten seconds of a computer that passes on the traffic of a network. In `top`, each core is 100 less
    // `id`, `wa` and `st`, and the system's part is `sy`, `hi` and `si`.
    const router = { user: 100, nice: 20, system: 80, idle: 500, iowait: 50, irq: 10, softirq: 200, steal: 40 }
    assert.deepEqual(load([router, { idle: 1_000 }], 10_000), { total: 20.5, system: 14.5, perCore: [41, 0] })
  })

  test('count nothing twice: what a virtual machine runs is in the time of the programs already', () => {
    assert.deepEqual(load([{ user: 300, nice: 100, softirq: 100, idle: 500, guest: 300, guest_nice: 100 }], 10_000), { total: 50, system: 10, perCore: [50] })
  })

  test('are never busier than all the time there was, and what a hypervisor takes is not their work', () => {
    assert.deepEqual(load([{ user: 400, softirq: 600 }], 10_000), { total: 100, system: 60, perCore: [100] })
    // A clock a little behind the counters.
    assert.deepEqual(load([{ user: 400, softirq: 600 }], 9_900), { total: 100, system: 60, perCore: [100] })
    assert.deepEqual(load([{ user: 300, softirq: 300, steal: 400 }], 10_000), { total: 60, system: 30, perCore: [60] })
  })

  if (process.platform === 'linux') test('are read so on this computer too', () => {
    const interrupts = (): number[] => [...readFileSync('/proc/stat', 'utf8').matchAll(/^cpu\d+ (?:\d+ ){5}(\d+) (\d+)/gm)].map(([, irq, softirq]) => (Number(irq) + Number(softirq)) * 10)
    const before = interrupts()
    const cores = realOs.cpus()
    const after = interrupts()
    assert.ok(after.some((ms) => ms > 0), 'there is no Linux without any')
    assert.equal(cores.length, after.length)
    cores.forEach(({ times }, i) => assert.ok(times.irq >= before[i]! && times.irq <= after[i]!, `core ${i}: ${times.irq} ms, from ${before[i]} to ${after[i]}`))
  })
})
