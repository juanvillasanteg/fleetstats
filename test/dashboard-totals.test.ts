// What the network has moved in a period, as the panel says it, beside what went through the counters of the
// adapter and what its days have: read by the reader of Linux from counters that are invented, with readings
// that fail, an adapter that goes away and another that takes its place.
import { assert, describe, test } from 'orca/testing'
import { DailyTraffic } from '../src/daily-traffic.ts'
import { HistoryRing, toColumns } from '../src/history.ts'
import { LinuxSystemReader } from '../src/linux-system.ts'
import { systemPointOf } from '../src/merge.ts'
import { MINUTES } from '../dashboard/src/data/prefs.ts'
import { chartOf } from '../dashboard/src/model/view.ts'
import { SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'

const SEC = 1_000
const MIN = 60 * SEC
const HOUR = 60 * MIN
const STEP = 5 * SEC
/** At noon, wherever this is: six hours before it is the same day. In the middle of a minute. */
const NOW = new Date(2027, 0, 12, 12, 0, 30).getTime()

/** How a computer is `ago` ms before now: what goes through its adapter each second, and which that is, or null
 *  with no network; and whether its counters can be read. */
type Is = { rate: number; adapter?: string | null; fails?: boolean }

/** What each period says was received, what was, and what its day has, in bytes, for `hours` like this. */
async function received(hours: number, isAt: (ago: number) => Is): Promise<{ minutes: number; said: number; moved: number }[] & { day: number; all: number }> {
  const start = NOW - hours * HOUR
  let t = start
  const counters: Record<string, number> = { eth0: 5e9, wlan0: 9e9 }
  const isNow = (): Is => isAt(NOW - t)
  const reader = new LinuxSystemReader({
    platform: 'linux', mono: () => t - start, statfs: () => null, readDir: async () => null,
    readFile: async (path) => {
      const { adapter = 'eth0', fails } = isNow()
      if (path === '/proc/net/route') return `Iface Destination Gateway Flags RefCnt Use Metric Mask\n${adapter ? `${adapter} 00000000 0100000A 0003 0 0 0 00000000\n` : ''}`
      return path === '/proc/net/dev' && adapter && !fails ? `${adapter}: ${counters[adapter]} 0 0 0 0 0 0 0 0 0\n` : null
    }
  })
  const traffic = new DailyTraffic({ storage: { get: async () => null, set: async () => undefined }, now: () => t, log: () => undefined })
  await traffic.load()
  const ring = new HistoryRing()
  const moves: { t: number; bytes: number }[] = []
  for (; t <= NOW; t += STEP) {
    const { rate, adapter = 'eth0' } = isNow()
    const bytes = adapter ? Math.round(rate * (STEP / SEC)) : 0
    if (adapter) counters[adapter]! += bytes
    if (t > start) moves.push({ t, bytes })
    await reader.refresh()
    traffic.see('local', { netCount: reader.netCount() ?? undefined, uptimeSec: 9_000 + (t - start) / SEC })
    ring.add({ t, cpu: 10, mem: 40, ...systemPointOf(reader.snapshot()) }, t)
  }
  const [machine] = SCENES.three(NOW)
  const sumSince = (from: number): number => moves.reduce((sum, move) => (move.t > from ? sum + move.bytes : sum), 0)
  const periods = MINUTES.map((minutes) => {
    const past = minutes > 30 ? { past: { kept: ring.minutes(NOW), awaited: false } } : {}
    const chart = chartOf({ machine: { ...machine!, history: toColumns(ring.all()), ...past }, fleet: { machines: [], now: NOW, period: minutes * MIN, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false } }, 'down', { title: '', now: 1, sum: String })!
    return { minutes, said: Number(chart.total), moved: sumSince(NOW - Math.min(minutes * MIN, chart.told)) }
  })
  return Object.assign(periods, { day: traffic.of('local')!.days[0]![1], all: sumSince(start) })
}
const MB = 1e6
const isWithin = ({ said, moved, minutes }: { said: number; moved: number; minutes: number }, least: number, most: number, what: string): void =>
  assert.ok(said >= moved * least && said <= moved * most, `${what}: in ${minutes} min it says ${said / MB} MB of ${moved / MB}`)

describe('what was received in a period', () => {
  test('is what went through the adapter, in all of them', async () => {
    const all = await received(6.2, (ago) => ({ rate: MB * (1 + ((ago / MIN) % 5)) }))
    for (const one of all) isWithin(one, 0.99, 1.01, 'read all the time')
    assert.ok(Math.abs(all.day / all.all - 1) < 0.001, `${all.day} of ${all.all}`)
  })

  test('is all of it too when some readings of its counters fail, for the next one says what there was meanwhile', async () => {
    // For half a minute of each five, and for a hundred seconds of each quarter of an hour.
    for (const [lasts, every] of [[30, 5 * 60], [100, 15 * 60]] as const) {
      const all = await received(6.2, (ago) => ({ rate: MB, fails: (ago / SEC) % every > 10 && (ago / SEC) % every <= 10 + lasts }))
      for (const one of all) isWithin(one, 0.97, 1.03, `${lasts} s of ${every}`)
    }
  })

  test('is never more than what was moved, nor than its day, when the network comes and goes', async () => {
    const cases: Record<string, (ago: number) => Is> = {
      'the network goes for a minute and a half, and a lot comes when it is back': (ago) => ((ago / SEC) % 1_200 > 60 && (ago / SEC) % 1_200 <= 150 ? { rate: 0, adapter: null } : { rate: (ago / SEC) % 1_200 <= 60 && (ago / SEC) % 1_200 > 40 ? 50 * MB : MB / 10 }),
      'another adapter takes its place': (ago) => ({ rate: 3 * MB, adapter: Math.floor(ago / (17 * MIN)) % 2 ? 'wlan0' : 'eth0' })
    }
    for (const [what, isAt] of Object.entries(cases)) {
      const all = await received(6.2, isAt)
      // What comes in the first seconds of an adapter nobody knows, and is missing from its day too.
      for (const one of all) isWithin(one, 0.75, 1.01, what)
      assert.ok(all.at(-1)!.said <= all.day * 1.01, `${what}: six hours say ${all.at(-1)!.said / MB} MB, and the day ${all.day / MB}`)
    }
  })
})
