// What the panel of the network says of each day (dashboard/src/model/days.ts): what is added up and what it is
// called, that a day nobody counted is no zero, and which day each bar is of, wherever this is read.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { SCENES, THRESHOLDS } from '../dashboard/dev/samples.ts'
import { datesOf, daysOf, drawnOf, movedOf, totalsOf, wordsOf, type Days } from '../dashboard/src/model/days.ts'
import { cardsOf, hostOf, panelOf } from '../dashboard/src/model/page.ts'
import { processesOf } from '../dashboard/src/model/processes.ts'
import type { Host } from '../dashboard/src/model/view.ts'
import { amount } from '../dashboard/src/text/figures.ts'
import { DAYS_TOLD } from '../src/days.ts'
import type { DayTotals } from '../src/model.ts'
import { inZone } from './helpers.ts'

const NOW = 1_800_000_000_000
const [MB, GB] = [1e6, 1e9]
/** Tuesday, the 12th of January of 2027. */
const TODAY = Date.UTC(2027, 0, 12) / 86_400_000
const plain = (text: string): string => text.replaceAll('\u00a0', ' ')

const machine = SCENES.three(NOW).find(({ id }) => id === 'linux-amd')!
const hostWith = (traffic: DayTotals | null, over = {}): Host =>
  hostOf({ ...machine, ...over }, { machines: [machine], now: NOW, period: 1_800_000, rate: 2_000, thresholds: THRESHOLDS, fahrenheit: false }, null, processesOf(machine, null, 'machine'), { traffic })
/** The block of the panel. */
function blockOf(traffic: DayTotals | null, over = {}): Days | undefined {
  const block = panelOf('network', hostWith(traffic, over)).blocks.find(({ kind }) => kind === 'days')
  return block?.kind === 'days' ? block.days : undefined
}
/** One that has been counted for `count` days, 1 GB received and 100 MB sent in each but those `without`. */
const counted = (count: number, without: readonly number[] = []): DayTotals => ({
  today: TODAY,
  since: TODAY - count + 1,
  days: Array.from({ length: Math.min(DAYS_TOLD, count) }, (_, back) => back).filter((back) => !without.includes(back)).reverse().map((back) => [TODAY - back, GB, 100 * MB])
})
const said = (days: Days, at: number | null = null): string[] => totalsOf(days, at).map(({ name, moved }) => plain(`${name} ${movedOf(moved, 0)} ${movedOf(moved, 1)}`))

describe('the totals', () => {
  test('are of today, yesterday, 7 and 30 days, and never said to be of more days than there are', () => {
    const [today, yesterday] = ['Today 1.0 GB 100 MB', 'Yesterday 1.0 GB 100 MB']
    const week = '7 days 7.0 GB 700 MB'
    for (const [count, expected] of [
      [1, [today]],
      [2, [today, yesterday]],
      [3, [today, yesterday, '3 days 3.0 GB 300 MB']],
      [7, [today, yesterday, week]],
      [8, [today, yesterday, week, '8 days 8.0 GB 800 MB']],
      [30, [today, yesterday, week, '30 days 30 GB 3.0 GB']],
      [40, [today, yesterday, week, '30 days 30 GB 3.0 GB']]
    ] as const) assert.deepEqual(said(blockOf(counted(count))!), expected, `${count} days`)
  })

  test('say since when there is anything, when that is less than what there is a place for', () => {
    assert.deepEqual([1, 12, 29, 30, 40].map((count) => blockOf(counted(count))!.note.text), ['since Jan 12', 'since Jan 1', 'since Dec 15', '', ''])
  })

  test('are of the days that were counted, and one that was not is no zero', () => {
    const days = blockOf(counted(40, [0, 1, 4]))!
    assert.deepEqual(said(days), ['Today – –', 'Yesterday – –', '4 of 7 days 4.0 GB 400 MB', '27 of 30 days 27 GB 2.7 GB'])
    assert.deepEqual(said(blockOf(counted(12, [3]))!).slice(2), ['6 of 7 days 6.0 GB 600 MB', '11 of 12 days 11 GB 1.1 GB'])
    // Two days, with a month between them.
    assert.deepEqual(said(blockOf(counted(29, Array.from({ length: 27 }, (_, i) => i + 1)))!), ['Today 1.0 GB 100 MB', 'Yesterday – –', '1 of 7 days 1.0 GB 100 MB', '2 of 29 days 2.0 GB 200 MB'])
    assert.deepEqual(said(blockOf(counted(40, [0, 1, 2, 3, 4, 5, 6]))!)[2], '0 of 7 days – –')
    const still = daysOf({ today: TODAY, since: TODAY - 1, days: [[TODAY - 1, 400, 0], [TODAY, 0, 0]] }, days.pair, false)
    assert.deepEqual(said(still), ['Today 0 KB 0 KB', 'Yesterday <1 KB 0 KB'])
  })

  test('are told as they are counted: by the host, or from here over SSH', () => {
    const why = (over: object): string => blockOf(counted(3), over)!.title.why
    assert.match(why({}), /^Counted by the host itself, by its own calendar\./)
    assert.match(why({ ssh: { problem: null, retryAt: null } }), /^Counted from this computer/)
  })
})

describe('each day', () => {
  test('takes the place of today while it is read, with its date and both figures', () => {
    const days = blockOf(counted(40, [4]))!
    assert.deepEqual(said(days, 28), ['Mon, Jan 11 1.0 GB 100 MB', ...said(days).slice(1)])
    assert.equal(said(days, 25)[0], 'Fri, Jan 8 – –')
    assert.deepEqual(said(days, 29), said(days), 'the last one is today')
    assert.deepEqual([28, 25, null].map((at) => plain(wordsOf(days, totalsOf(days, at)[0]!))), ['Mon, Jan 11: Received 1.0 GB, Sent 100 MB', 'Fri, Jan 8: not counted', 'Today: Received 1.0 GB, Sent 100 MB'])
  })

  test('has its bar in its place, none if it was not counted, and each of both its own scale', () => {
    const { specs, divided, marks } = drawnOf(daysOf({ today: TODAY, since: TODAY - 40, days: [[TODAY - 29, 5 * MB, MB], [TODAY - 3, 0, 0], [TODAY, 1_310 * GB, 24 * GB]] }, blockOf(counted(1))!.pair, false))
    assert.deepEqual(divided.map(({ slots }) => slots.map((slot) => slot?.mean ?? null).flatMap((mean, i) => (mean === null ? [] : [[i, mean]]))), [[[0, 5 * MB], [26, 0], [29, 1_310 * GB]], [[0, MB], [26, 0], [29, 24 * GB]]])
    assert.deepEqual([specs.map(({ top }) => top), marks.map(({ text }) => plain(text))], [[1_500 * GB, 30 * GB], ['1.5 TB', '0', '30 GB']])
    const none = drawnOf(blockOf({ today: TODAY, since: TODAY, days: [[TODAY, 0, 0]] })!)
    assert.deepEqual(none.marks.map(({ text }) => plain(text)), ['1.0 MB', '0', '1.0 MB'], 'also with nothing moved at all')
  })

  test('has under it the dates of the Mondays, as many as there is room for', () => {
    const days = blockOf(counted(40))!
    const texts = (width: number): string[] => datesOf(days, width).map(({ text }) => text)
    assert.deepEqual(texts(330), ['Dec 14', 'Dec 21', 'Dec 28', 'Jan 4'])
    assert.deepEqual(texts(150), ['Dec 14', 'Dec 28'])
    assert.deepEqual(texts(0), [])
    const [first] = datesOf(days, 330)
    // From the 14th of December, which is the first bar.
    assert.equal(first!.at, 0)
    for (let width = 100; width < 500; width += 7) {
      const at = datesOf(days, width).map(({ at }) => (at / 100) * width)
      assert.ok(at.every((x, i) => x + 42 <= (at[i + 1] ?? width)), `at ${width}: ${at}`)
    }
  })

  test('is the same one whatever the time zone it is read in', async () => {
    const all: string[][] = []
    for (const zone of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata']) {
      await inZone(zone, () => {
        const days = blockOf(counted(12))!
        all.push([days.note.text, ...said(days, 27), ...datesOf(days, 300).map(({ text }) => text)])
      })
    }
    assert.equal(all.length, 4)
    for (const one of all) assert.deepEqual(one, all[0])
    // What writes the dates keeps the zone there was when it was loaded: one loaded in each, to the west too.
    for (const zone of ['America/Los_Angeles', 'Pacific/Pago_Pago', 'Pacific/Kiritimati']) {
      await inZone(zone, async () => {
        const { date }: typeof import('../dashboard/src/text/figures.ts') = await import(`../dashboard/src/text/figures.ts?in=${zone}`)
        assert.deepEqual([date(TODAY), date(TODAY, true)], ['Jan 12', 'Tue, Jan 12'], zone)
      })
    }
  })
})

test('a host that does not say it has nothing in its place, and nothing of it is on the page', () => {
  assert.deepEqual(panelOf('network', hostWith(null)).blocks.map(({ kind }) => kind), ['pair'])
  assert.deepEqual(panelOf('network', hostWith(counted(3))).blocks.map(({ kind }) => kind), ['pair', 'days'])
  const card = (host: Host): string => JSON.stringify(cardsOf(host).find(({ part }) => part === 'network'))
  assert.deepEqual(card(hostWith(counted(3))), card(hostWith(null)))
  const unread = { system: { ...machine.system!, net: null }, history: { ...machine.history, rx: undefined, tx: undefined } }
  assert.deepEqual(panelOf('network', hostWith(counted(3), unread)).blocks, [])
})

test('an amount has a decimal under ten, and never four figures', () => {
  const of = (...bytes: number[]): string[] => bytes.map((one) => plain(amount(one)))
  assert.deepEqual(of(0, 1, 340, 998, 1_000, 29_400, 999_400), ['0 KB', '<1 KB', '<1 KB', '<1 KB', '1.0 KB', '29 KB', '999 KB'])
  assert.deepEqual(of(999_600, 9.94e6, 9.96e6, 812e6, 999.7e6, 3.24e9, 118e9, 999.6e9, 1.31e12, 46e12), ['1.0 MB', '9.9 MB', '10 MB', '812 MB', '1.0 GB', '3.2 GB', '118 GB', '1.0 TB', '1.3 TB', '46 TB'])
})
