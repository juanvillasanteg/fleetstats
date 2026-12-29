// What there is in the status bar from end to end, on the fleet of test/fleet.ts: what is kept, how often each host is read,
// and what the item says when one does not answer, goes or comes back. Every host is invented.
import { readFileSync } from 'node:fs'
import { assert, describe, test } from 'orca/testing'
import type { FleetSnapshot } from '../src/model.ts'
import { BAR_KEYS, barHosts, BAR_HOSTS_MAX, barOf, barWrites, BUSIEST, saysNothing, STATUS_BAR_HOSTS, STATUS_BAR_OTHERS, type BarHost } from '../src/status-bar-shows.ts'
import { fleet, MIN, OVER_SSH, SEC, type Item } from './fleet.ts'
import { gaps, isDiag, isEnvList, isLogs } from './helpers.ts'

const busy: BarHost = { id: BUSIEST }
const here: BarHost = { id: 'local' }
const studio: BarHost = { id: 'env-a' }

describe('what is chosen for the status bar', () => {
  test('is understood as it was kept: this computer for who has chosen nothing, and nothing for who has chosen that', () => {
    for (const nothing of [undefined, null, 'local', 7, true, {}, { id: 'local' }]) assert.deepEqual(barHosts(nothing), [here], String(nothing))
    assert.deepEqual(barHosts([]), [])
    assert.deepEqual(barHosts([studio, here]), [studio, here], 'in its order')
    const all = [{ id: 'env-a', gpu: true, name: ' My\nbox\u202e ', was: 'studio', more: 1 }, { id: '--env' }, null, 'local', { id: 'env-a', name: 'again' }, { id: 'local', gpu: 'yes', name: 7 }, { id: 'env-b' }]
    assert.deepEqual(barHosts(all), [{ id: 'env-a', gpu: true, name: 'My box', was: 'studio' }, here])
    assert.equal(barHosts(all).length, BAR_HOSTS_MAX)
    assert.deepEqual(barHosts([{ id: BUSIEST, gpu: true, name: 'x', was: 'y' }, here, busy]), [busy, here], 'the busiest is now one and then another, so it has nothing of its own')
  })

  test('is all of it on, with the others that are over a limit too, unless the person says something else', () => {
    assert.deepEqual(barOf({}), { on: true, hosts: [here], others: true })
    for (const [statusBar, on] of [['off', false], ['local', true], ['all', true], ['everything', true], [7, true]] as const) assert.equal(barOf({ statusBar }).on, on, String(statusBar))
    assert.deepEqual(barOf({ statusBar: 'all', [STATUS_BAR_HOSTS]: [studio] }).hosts, [busy], 'all of them is a list with the busiest, whatever else is kept')
    assert.deepEqual([false, true, null, 'no'].map((others) => barOf({ [STATUS_BAR_OTHERS]: others }).others), [false, true, true, true])
    assert.deepEqual([barOf({ statusBar: 'off' }), barOf({ [STATUS_BAR_HOSTS]: [], [STATUS_BAR_OTHERS]: false }), barOf({ [STATUS_BAR_HOSTS]: [] }), barOf({ [STATUS_BAR_OTHERS]: false })].map(saysNothing), [true, true, false, false])
  })

  test('is written in such an order that the bar is never as nobody has chosen, and comes back as it was', () => {
    const all = { statusBar: 'all', [STATUS_BAR_HOSTS]: [studio] }
    const next = { on: true, hosts: [here, busy], others: true }
    const steps = (from: Record<string, unknown>, to: typeof next): unknown[] => {
      let kept = from
      return barWrites(from, to).map(([key, value]) => barOf((kept = { ...kept, [key]: value })))
    }
    const before = barOf(all)
    for (const to of [next, { ...before, others: false }, { ...before, hosts: [] }, { ...before, on: false }]) {
      const seen = steps(all, to)
      assert.deepEqual(seen.at(-1), to)
      assert.ok(seen.every((one) => [before, to].some((as) => JSON.stringify(as) === JSON.stringify(one))), JSON.stringify(seen))
    }
    const off = Object.fromEntries(barWrites(all, { ...before, on: false }))
    assert.deepEqual(off, { [STATUS_BAR_HOSTS]: [busy], statusBar: 'off' })
    assert.deepEqual(barWrites(off, { ...before, on: true }), [['statusBar', 'all']], 'so that it is the busiest again')
    assert.deepEqual(barWrites({ [STATUS_BAR_HOSTS]: [studio] }, { on: true, hosts: [studio], others: true }), [])
  })

  test('is kept as all the hosts when it is the busiest alone, which is what an earlier version has nearest to it', () => {
    const kept = (from: Record<string, unknown>, next: Partial<ReturnType<typeof barOf>>): Record<string, unknown> => ({ ...from, ...Object.fromEntries(barWrites(from, { ...barOf(from), ...next })) })
    const both = { [STATUS_BAR_HOSTS]: [here, busy] }
    const alone = kept(both, { hosts: [busy] })
    assert.deepEqual(alone, { statusBar: 'all', [STATUS_BAR_HOSTS]: [busy] })
    assert.equal(kept(alone, { others: false }).statusBar, 'all')
    const off = kept(alone, { on: false })
    assert.deepEqual([off.statusBar, kept(off, { on: true })], ['off', alone])
    for (const hosts of [[busy, here], [here], []]) assert.deepEqual(kept(alone, { hosts }), { statusBar: 'local', [STATUS_BAR_HOSTS]: hosts })
  })

  test('is kept so too when the other one is taken out of the hosts over SSH, and only while it is on', async () => {
    for (const [statusBar, after] of [['local', 'all'], ['off', 'off'], ['all', 'all']] as const) {
      const sim = await fleet({ storage: OVER_SSH, settings: { statusBar, [STATUS_BAR_HOSTS]: [busy, { id: 'ssh-1' }] } })
      await sim.pass(30 * SEC)
      assert.deepEqual(await sim.ask('fleet.removeSsh', { id: 'ssh-1' }), { ok: true })
      await sim.settle()
      assert.deepEqual([sim.kept().statusBar, sim.kept()[STATUS_BAR_HOSTS]], [after, [busy]])
      await sim.mounted.deactivate()
    }
  })

  test('is said at once, and as it was after starting again', async () => {
    const sim = await fleet()
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), '10% · 50%', 'this computer, with nothing kept')
    assert.equal(sim.kept()[STATUS_BAR_HOSTS], undefined)
    await sim.set(STATUS_BAR_HOSTS, [{ id: 'env-a', gpu: true }, { id: 'local', name: 'me' }])
    assert.equal(sim.says(), 'studio 20% · 50% · 77% | me 10% · 50%')
    const { settings, storage } = sim.host.data()
    await sim.mounted.deactivate()
    const again = await fleet({ settings, storage })
    await again.pass(30 * SEC)
    assert.equal(again.says(), 'studio 20% · 50% · 77% | me 10% · 50%')
    await again.mounted.deactivate()
  })

  test('can be nothing: there is no item then, not even after starting again, until a host is over a limit', async () => {
    const sim = await fleet()
    await sim.pass(30 * SEC)
    await sim.set(STATUS_BAR_HOSTS, [])
    assert.deepEqual(sim.item(), { id: 'fleet', visible: false })
    const { settings, storage } = sim.host.data()
    assert.deepEqual(settings[STATUS_BAR_HOSTS], [])
    await sim.mounted.deactivate()
    const again = await fleet({ settings, storage })
    assert.deepEqual(again.items(), [{ id: 'fleet', visible: false }], 'from the start, without waiting')
    await again.pass(2 * MIN, (item) => assert.equal(item.visible, false))
    again.cpu['env-a'] = 97
    await again.pass(70 * SEC)
    assert.deepEqual([again.says(), again.item().tone], ['studio CPU 97%', 'danger'])
    again.cpu['env-a'] = 20
    await again.pass(70 * SEC)
    assert.deepEqual(again.item(), { id: 'fleet', visible: false })
    // Which Off never does.
    await again.set('statusBar', 'off')
    again.cpu['env-a'] = 97
    await again.pass(2 * MIN, (item) => assert.equal(item.visible, false))
    await again.mounted.deactivate()
  })

  test('is not known to an earlier version, which goes on with this computer, and what somebody had is as it was', async () => {
    for (const [statusBar, text] of [['local', '10% · 50%'], ['all', 'render-box 30% · 50%'], [undefined, '10% · 50%']] as const) {
      const sim = await fleet({ settings: statusBar ? { statusBar } : {} })
      await sim.pass(2 * MIN)
      assert.equal(sim.says(), text, String(statusBar))
      await sim.mounted.deactivate()
    }
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
    assert.deepEqual(sim.host.data().settings, { [STATUS_BAR_HOSTS]: [studio] }, 'nothing else is written, and the setting that the other knows is as it was')
    await sim.mounted.deactivate()
  })

  test('goes from all the hosts to the list as the panel does it, and off and on again, with nothing else in between', async () => {
    const sim = await fleet({ settings: { statusBar: 'all', [STATUS_BAR_HOSTS]: [studio] } })
    await sim.pass(2 * MIN)
    const change = async (next: Partial<ReturnType<typeof barOf>>): Promise<(string | undefined)[]> => {
      const from = sim.items().length
      for (const [key, value] of barWrites(sim.kept(), { ...barOf(sim.kept()), ...next })) await sim.set(key, value)
      return [...new Set(sim.items().slice(from).map(({ text }) => text))]
    }
    assert.deepEqual(await change({ hosts: [busy, here] }), ['render-box 30% · 50% | 10% · 50%'])
    assert.equal(sim.kept().statusBar, 'local')
    assert.deepEqual([await change({ on: false }), sim.item().visible], [[undefined], false])
    assert.deepEqual(await change({ on: true }), ['render-box 30% · 50% | 10% · 50%'])
    await sim.mounted.deactivate()
  })

  test('can be of the others too or not: one over a limit that is not there takes its place, or is only in the tooltip', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [here, busy], [STATUS_BAR_OTHERS]: false } })
    await sim.pass(2 * MIN)
    assert.equal(sim.says(), '10% · 50% | render-box 30% · 50%')
    sim.memory['env-a'] = 97
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.says(), sim.item().tone], ['10% · 50% | render-box 30% · 50%', 'neutral'])
    assert.match(sim.item().tooltip!, /^FleetStats · 4 hosts \| studio: critical \(memory 97% ≥ 95%\)/)
    assert.equal(sim.host.callsOf('notifications.show').length, 1, 'and the alert is the same')
    sim.cpu['env-b'] = 97
    await sim.pass(30 * SEC)
    assert.deepEqual([sim.says(), sim.item().tone], ['render-box CPU 97%', 'danger'], 'the busiest is there, and nobody counts who is not')
    await sim.set(STATUS_BAR_OTHERS, true)
    assert.equal(sim.says(), 'render-box CPU 97% · 1 more')
    await sim.mounted.deactivate()
  })
})

describe('a chosen host', () => {
  test('that Orca does not have any more is left out and goes on being chosen, for when it comes back', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [here, studio] } })
    await sim.pass(MIN)
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    sim.world.paired = ['env-b']
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.says(), sim.kept()[STATUS_BAR_HOSTS]], ['10% · 50%', [here, studio]])
    sim.world.paired = ['env-a', 'env-b']
    await sim.pass(2 * MIN)
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    await sim.mounted.deactivate()
  })

  test('that the person takes out of the hosts over SSH is not chosen any more, and one that is another from now on still is', async () => {
    const storage = OVER_SSH
    const chosen = [{ id: 'ssh-1', gpu: true, name: 'db' }, here]
    const sim = await fleet({ storage, settings: { [STATUS_BAR_HOSTS]: chosen } })
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), 'db 50% · 50% · 77% | 10% · 50%')
    assert.deepEqual(await sim.ask('fleet.removeSsh', { id: 'ssh-1' }), { ok: true })
    await sim.settle()
    assert.deepEqual([sim.kept()[STATUS_BAR_HOSTS], sim.says()], [[here], '10% · 50%'])
    await sim.mounted.deactivate()
    // One that Orca has too is still there, read in another way.
    const paired = await fleet({ storage: { sshHosts: { rev: 1, hosts: { 'env-a': { alias: 'db', only: false, name: null } } } }, settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await paired.pass(30 * SEC)
    assert.deepEqual(await paired.ask('fleet.removeSsh', { id: 'env-a' }), { ok: true })
    await paired.settle()
    assert.deepEqual(paired.kept()[STATUS_BAR_HOSTS], [studio])
    // Once it does not, it is taken out as any other.
    await paired.mounted.deactivate()
    const gone = await fleet({ storage: { sshHosts: { rev: 1, hosts: { 'env-z': { alias: 'db', only: false, name: null } } } }, settings: { [STATUS_BAR_HOSTS]: [{ id: 'env-z' }, here] } })
    await gone.pass(30 * SEC)
    assert.deepEqual(await gone.ask('fleet.removeSsh', { id: 'env-z' }), { ok: true })
    await gone.settle()
    assert.deepEqual(gone.kept()[STATUS_BAR_HOSTS], [here])
    await gone.mounted.deactivate()
    // The same computer is there twice, and the person says that it is.
    for (const [before, after] of [[[here, { id: 'ssh-1', gpu: true, name: 'db' }], [here, { id: 'env-a', gpu: true, name: 'db' }]], [[studio, { id: 'ssh-1' }], [studio]]]) {
      const twice = await fleet({ storage, overSshIs: 'env-a', settings: { [STATUS_BAR_HOSTS]: before } })
      await twice.pass(MIN)
      assert.deepEqual(await twice.ask('fleet.joinSsh', { id: 'ssh-1' }), { ok: true, id: 'env-a' })
      await twice.settle()
      assert.deepEqual(twice.kept()[STATUS_BAR_HOSTS], after)
      await twice.mounted.deactivate()
    }
  })

  test('that does not answer has no figure from before that for long, whether it refuses or hangs, and then says that it is off', async () => {
    for (const [id, name] of [['env-a', 'studio'], ['env-c', 'plain-box']] as const) {
      for (const hangs of [false, true]) {
        const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [{ id, gpu: true }] } })
        await sim.pass(3 * MIN)
        assert.match(sim.says()!, /%/)
        sim.world.hangs = hangs
        sim.cpu[id] = null
        const off = sim.time.now()
        const seen: string[] = []
        await sim.pass(4 * MIN, ({ text }) => {
          if (/%/.test(text!)) seen.push(`${(sim.time.now() - off) / SEC} s: ${text}`)
        })
        assert.ok(seen.length <= 80, `${name}, ${hangs}: ${seen.at(-1)}`)
        assert.deepEqual([sim.says(), sim.item().tone], [`${name} offline`, 'neutral'])
        sim.cpu[id] = 33
        await sim.pass(5 * MIN)
        assert.match(sim.says()!, /%/, 'and comes back by itself')
        await sim.mounted.deactivate()
      }
    }
  })

  test('is not taken for off sooner for being read more often: half a minute without an answer is nothing', async () => {
    for (const id of ['env-a', 'env-c', 'ssh-1'] as const) {
      for (const after of [0, 5, 10, 14]) {
        const sim = await fleet({ storage: OVER_SSH, settings: { [STATUS_BAR_HOSTS]: [{ id }] } })
        await sim.pass(3 * MIN + after * SEC)
        const was = sim.cpu[id]!
        sim.cpu[id] = null
        await sim.pass(30 * SEC, ({ text }) => assert.ok(!text!.includes('offline'), `${id}: ${text}`))
        sim.cpu[id] = was
        await sim.pass(90 * SEC, ({ text }) => assert.ok(!text!.includes('offline'), `${id}, back: ${text}`))
        assert.match(sim.says()!, /%/)
        await sim.mounted.deactivate()
      }
    }
  })

  test('is said to be off a minute or two after it stops answering, and never sooner than one that nobody has chosen', async () => {
    /** When it is known to be off, whether or not it is in the bar. */
    const takes = async (chosen: boolean, after: number, hangs: boolean): Promise<number> => {
      const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [chosen ? { id: 'env-c' } : here] } })
      sim.world.hangs = hangs
      await sim.pass(3 * MIN + after * SEC)
      sim.cpu['env-c'] = null
      const from = sim.time.now()
      while (sim.monitor().poller.stateOf('env-c')!.status !== 'offline' && sim.time.now() - from < 10 * MIN) await sim.pass(SEC)
      await sim.mounted.deactivate()
      return (sim.time.now() - from) / SEC
    }
    for (const hangs of [false, true]) {
      const [own, chosen] = [[], []] as [number[], number[]]
      for (const after of [0, 14, 29, 44, 59]) for (const [is, all] of [[false, own], [true, chosen]] as const) all.push(await takes(is, after, hangs))
      assert.ok(Math.min(...chosen) >= Math.min(...own) - 1, `${chosen.join()}, and ${own.join()}`)
      assert.ok(Math.max(...chosen) <= 2 * 60, chosen.join())
    }
  })

  test('that has failed once is tried again in 15 s, and comes back as soon as it answers', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [{ id: 'env-c' }] } })
    await sim.pass(5 * MIN)
    sim.cpu['env-c'] = null
    const from = sim.time.now()
    await sim.pass(50 * SEC)
    const tries = sim.reads(isDiag('env-c'), from)
    assert.ok(tries.length >= 3 && gaps(tries).every((gap) => gap <= 16 * SEC), gaps(tries).join())
    await sim.mounted.deactivate()
  })

  test('over SSH that does not let this computer in is off at once, as nobody tries it for minutes', async () => {
    for (const problem of ['key-changed', 'denied'] as const) {
      const sim = await fleet({ storage: OVER_SSH, settings: { [STATUS_BAR_HOSTS]: [{ id: 'ssh-1', name: 'db' }] } })
      await sim.pass(2 * MIN)
      assert.equal(sim.says(), 'db 50% · 50%')
      Object.assign(sim.world, { problem })
      sim.cpu['ssh-1'] = null
      await sim.pass(20 * SEC)
      assert.deepEqual([sim.says(), sim.item().tone], ['db offline', 'neutral'], problem)
      assert.match(sim.item().tooltip!, /^FleetStats · 4 of 5 hosts \| db: offline \|/)
      await sim.pass(5 * MIN, ({ text }) => assert.equal(text, 'db offline'))
      await sim.mounted.deactivate()
    }
  })

  test('is not said to be as it was before this computer slept', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await sim.pass(3 * MIN)
    const before = sim.items().length
    sim.cpu['env-a'] = 60
    sim.time.t += 60 * MIN
    await sim.pass(2 * MIN)
    const after = sim.items().slice(before).map(({ text }) => text)
    assert.ok(after.length > 0 && !after.some((text) => text!.includes(' 20%')), after.join('\n'))
    assert.equal(sim.says(), 'studio 60% · 50%')
    await sim.mounted.deactivate()
  })

  test('is only read while the panel is open for who does not want them read in the background, and says so', async () => {
    const sim = await fleet({ settings: { backgroundMonitoring: false, [STATUS_BAR_HOSTS]: [here, studio] } })
    await sim.pass(10 * MIN)
    assert.deepEqual([sim.cli.calls.length, sim.says()], [0, '10% · 50%'], 'nothing is read for it, not even to know which hosts there are')
    for (let i = 0; i < 12; i += 1) {
      await sim.ask('fleet.heartbeat')
      await sim.pass(5 * SEC)
    }
    assert.equal(sim.says(), '10% · 50% | studio 20% · 50%')
    await sim.pass(30 * SEC)
    assert.equal(sim.says(), '10% · 50% | studio paused')
    const calls = sim.cli.calls.length
    sim.cpu['env-a'] = 60
    await sim.pass(10 * MIN, ({ text }) => assert.equal(text, '10% · 50% | studio paused'))
    assert.equal(sim.cli.calls.length, calls)
    assert.match(sim.item().tooltip!, /studio: paused .*background monitoring is off/)
    await sim.mounted.deactivate()
  })

  test('has its name for the bar there and in nothing that leaves this computer', async () => {
    const NAME = /nickname|my own/i
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [{ id: 'env-a', name: 'Nickname', was: 'Nickname' }, { id: 'local', name: 'My own' }] } })
    await sim.pass(MIN)
    assert.equal(sim.says(), 'Nickname 20% · 50% | My own 10% · 50%')
    // It runs short of memory, which is an alert, and stops answering then.
    for (const id of ['local', 'env-a'] as const) sim.memory[id] = 97
    await sim.pass(2 * MIN)
    assert.match(sim.says()!, /^(Nickname|My own) memory 97% · 1 more$/)
    sim.cpu['env-a'] = null
    await sim.pass(10 * MIN)
    const snapshot = await sim.ask('fleet.snapshot')
    const [alerts, bar] = [sim.host.callsOf('notifications.show'), sim.host.callsOf('statusBar.update')]
    assert.ok(alerts.length >= 2 && sim.mounted.logs.length > 100)
    assert.equal(NAME.exec(JSON.stringify([sim.mounted.logs, alerts, sim.cli.calls, snapshot, sim.host.data().storage]))?.[0], undefined)
    assert.match(JSON.stringify(bar), NAME)
    assert.ok((bar as Item[]).filter(({ tooltip }) => tooltip).every(({ tooltip }) => !NAME.test(tooltip!)), 'the tooltip has the one of the panel')
    await sim.mounted.deactivate()
  })
})

describe('how often a host in the status bar is read with no panel open', () => {
  /** What was read of a host in the last ten minutes, and how long passed between one and the next. */
  const between = (sim: Awaited<ReturnType<typeof fleet>>, what: (args: string[]) => boolean): number[] => [...new Set(gaps(sim.reads(what, sim.time.now() - 10 * MIN)))].map((ms) => ms / SEC)

  test('is every 15 s, and what only Orca tells of it every 45; the others and this computer are read as ever', async () => {
    for (const slow of [60, 3_600]) {
      const sim = await fleet({ settings: { slowIntervalSeconds: slow, [STATUS_BAR_HOSTS]: [studio, { id: 'env-c' }] } })
      await sim.pass(75 * MIN)
      for (const [what, every] of [[isLogs('env-a'), 15], [isDiag('env-a'), 45], [isDiag('env-c'), 15]] as const) assert.ok(between(sim, what).every((gap) => Math.abs(gap - every) <= 1), `${between(sim, what)}, and not ${every}`)
      for (const what of [isLogs('env-b'), isDiag('env-b'), isDiag('local')]) assert.ok(gaps(sim.reads(what, sim.time.now() - 65 * MIN)).every((gap) => gap >= (slow - 1) * SEC), 'no more than before')
      await sim.mounted.deactivate()
    }
  })

  test('is only that of its log for a Mac that says its own memory there', async () => {
    const sim = await fleet({ macs: ['env-a'], settings: { [STATUS_BAR_HOSTS]: [studio] } })
    await sim.pass(20 * MIN)
    assert.match(sim.says()!, /^studio 20% · \d+%$/)
    assert.ok(between(sim, isLogs('env-a')).every((gap) => gap <= 16) && between(sim, isDiag('env-a')).every((gap) => gap >= 59), between(sim, isDiag('env-a')).join())
    sim.cpu['env-a'] = null
    await sim.pass(2 * MIN)
    assert.equal(sim.says(), 'studio offline', 'and it is known as soon that it is off')
    await sim.mounted.deactivate()
  })

  test('is that too over SSH, and no more for who has it read more often', async () => {
    const storage = OVER_SSH
    for (const chosen of [true, false]) {
      const sim = await fleet({ storage, settings: { [STATUS_BAR_HOSTS]: chosen ? [{ id: 'ssh-1' }] : [here] } })
      await sim.pass(10 * MIN)
      const every = gaps(sim.overSsh.slice(5)).map((ms) => Math.round(ms / SEC))
      assert.ok(every.length >= 5 && every.every((gap) => Math.abs(gap - (chosen ? 15 : 60)) <= 1), every.join())
      await sim.mounted.deactivate()
    }
    const often = await fleet({ settings: { slowIntervalSeconds: 15, [STATUS_BAR_HOSTS]: [studio] } })
    await often.pass(10 * MIN)
    assert.ok(often.reads(isLogs('env-a')).length <= 42 && often.reads(isDiag('env-a')).length <= 42)
    await often.mounted.deactivate()
  })

  test('changes as soon as it is chosen, and goes back once it is not', async () => {
    const sim = await fleet({ settings: { slowIntervalSeconds: 3_600 } })
    await sim.pass(20 * MIN)
    sim.cpu['env-a'] = 60
    const at = sim.time.now()
    await sim.set(STATUS_BAR_HOSTS, [studio])
    assert.equal(sim.says(), 'studio connecting', 'what is known of it is from long ago')
    await sim.pass(2 * SEC)
    assert.deepEqual([sim.reads(isLogs('env-a'), at).length, sim.says()], [1, 'studio 20% · 50%'], 'it is asked at once, and says the last that it wrote')
    await sim.pass(20 * SEC)
    assert.equal(sim.says(), 'studio 60% · 50%')
    await sim.set(STATUS_BAR_HOSTS, [here])
    await sim.pass(MIN)
    const later = sim.time.now()
    await sim.pass(30 * MIN)
    assert.equal(sim.reads(isLogs('env-a'), later).length, 0)
    await sim.mounted.deactivate()
  })

  test('is that of what tells its figures: the log of one whose plugin writes nothing is read as ever', async () => {
    // Also with several copies of the plugin, which are looked at in turn.
    for (const copies of [1, 2]) {
      const sim = await fleet({ silent: 'env-a', copies, settings: { [STATUS_BAR_HOSTS]: [studio] } })
      await sim.pass(20 * MIN)
      assert.equal(sim.says(), 'studio ~25% · 50%')
      assert.ok(between(sim, isDiag('env-a')).every((gap) => gap <= 16) && between(sim, isLogs('env-a')).every((gap) => gap >= 59), `${copies}: ${between(sim, isLogs('env-a'))}`)
      await sim.mounted.deactivate()
    }
  })

  test('is not of anybody once there is no item', async () => {
    for (const statusBar of ['all', 'local'] as const) {
      const sim = await fleet({ settings: { statusBar, [STATUS_BAR_HOSTS]: [{ id: 'env-b' }] } })
      await sim.pass(5 * MIN)
      assert.match(sim.says()!, /render-box/)
      await sim.set('statusBar', 'off')
      await sim.pass(12 * MIN)
      assert.ok(between(sim, isLogs('env-b')).every((gap) => gap >= 59), `${statusBar}: ${between(sim, isLogs('env-b'))}`)
      await sim.mounted.deactivate()
    }
  })

  test('is that of the one over a limit that takes the place of the rest too, and a minute at most for those that are only counted there', async () => {
    const sim = await fleet({ settings: { slowIntervalSeconds: 600 } })
    await sim.pass(5 * MIN)
    Object.assign(sim.cpu, { 'env-a': 97, 'env-b': 99 })
    await sim.pass(22 * MIN)
    assert.equal(sim.says(), 'render-box CPU 99% · 1 more')
    assert.ok(between(sim, isLogs('env-b')).every((gap) => gap <= 16), between(sim, isLogs('env-b')).join())
    assert.ok(between(sim, isLogs('env-a')).every((gap) => gap >= 59 && gap <= 61), between(sim, isLogs('env-a')).join())
    sim.cpu['env-a'] = 20
    await sim.pass(66 * SEC)
    assert.equal(sim.says(), 'render-box CPU 99%', 'it does not go on being counted until the next one of the background')
    sim.cpu['env-b'] = 30
    await sim.pass(21 * SEC)
    assert.equal(sim.says(), '10% · 50%')
    await sim.mounted.deactivate()
    // It is nothing of the bar for who wants nothing of the others.
    const only = await fleet({ settings: { slowIntervalSeconds: 600, [STATUS_BAR_OTHERS]: false } })
    only.cpu['env-b'] = 99
    await only.pass(31 * MIN)
    assert.ok(between(only, isLogs('env-b')).every((gap) => gap >= 599))
    await only.mounted.deactivate()
  })

  test('costs nothing to who has chosen nothing while no host is over a limit, and one host when one or more are', async () => {
    /** How many times Orca's command is started in ten minutes with so many over their limit. */
    const calls = async (hot: string[], statusBar?: string): Promise<number> => {
      const sim = await fleet({ loads: Object.fromEntries(hot.map((id, i) => [id, 99 - i])), settings: statusBar ? { statusBar } : {} })
      await sim.pass(10 * MIN)
      const from = sim.time.now()
      await sim.pass(10 * MIN)
      await sim.mounted.deactivate()
      return sim.cli.calls.filter(({ at }) => at >= from).length
    }
    const [off, none, one, two] = [await calls([], 'off'), await calls([]), await calls(['env-a']), await calls(['env-a', 'env-b'])]
    assert.deepEqual([none, two], [off, one], `${off} ${none} ${one} ${two}`)
    assert.ok(one > none)
  })

  test('with the busiest there, is that of whichever it is, and of who may take its place', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [here, busy] } })
    await sim.pass(10 * MIN)
    assert.equal(sim.says(), '10% · 50% | render-box 30% · 50%', 'one with only an estimate does not count')
    assert.ok(between(sim, isLogs('env-b')).every((gap) => gap <= 16) && between(sim, isLogs('env-a')).every((gap) => gap >= 59))
    sim.cpu['env-a'] = 80
    const from = sim.time.now()
    let took = 0
    await sim.pass(4 * MIN, ({ text }) => {
      if (!took && text === '10% · 50% | studio 80% · 50%') took = sim.time.now() - from
    })
    assert.ok(took >= MIN && took <= 2.5 * MIN, `${took / SEC} s`)
    // It goes: the next one is said once that is known, and that it is off, on pointing.
    sim.cpu['env-a'] = null
    await sim.pass(2 * MIN)
    assert.deepEqual([sim.says(), sim.item().tone], ['10% · 50% | render-box 30% · 50%', 'neutral'])
    assert.match(sim.item().tooltip!, /^FleetStats · 3 of 4 hosts \| .* \| studio: offline \| /)
    await sim.mounted.deactivate()
  })

  test('is that of the busiest, and of who may take its place, and not of ten hosts to know which it is', async () => {
    const more = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`host-${i}`, 10 + i]))
    const sim = await fleet({ more, settings: { [STATUS_BAR_HOSTS]: [here, busy] } })
    await sim.pass(20 * MIN)
    const often = [...Object.keys(more), 'env-a', 'env-b'].filter((id) => between(sim, isLogs(id)).some((gap) => gap < 59))
    assert.deepEqual(often, ['env-b'])
    await sim.mounted.deactivate()
  })

  test('is a minute at most for the others that it is compared with, however seldom the person has them read, and as they say with no busiest', async () => {
    for (const slow of [600, 3_600]) {
      const sim = await fleet({ storage: OVER_SSH, loads: { 'ssh-1': 5 }, settings: { slowIntervalSeconds: slow, [STATUS_BAR_HOSTS]: [busy] } })
      await sim.pass(3 * MIN)
      const from = sim.time.now()
      await sim.pass(20 * MIN)
      for (const every of [between(sim, isLogs('env-a')), gaps(sim.overSsh.slice(-9)).map((ms) => ms / SEC)]) assert.ok(every.length > 0 && every.every((gap) => gap >= 59 && gap <= 61), every.join())
      for (const what of [isDiag('env-a'), isDiag('env-c'), isDiag('local'), isEnvList]) assert.ok(sim.reads(what, from).length <= 2 + (20 * 60) / slow, 'and only what says their CPU')
      sim.cpu['env-a'] = 80
      await sim.pass(2.5 * MIN)
      assert.match(sim.says()!, /^studio 80%/, 'so another is seen as soon as with any other interval')
      await sim.set(STATUS_BAR_HOSTS, [here])
      await sim.pass(2 * MIN)
      const later = sim.time.now()
      await sim.pass(9 * MIN)
      assert.ok(sim.reads(isLogs('env-a'), later).length <= 1)
      await sim.mounted.deactivate()
    }
  })

  test('keeps the busiest for a reading of its log that goes wrong, and one that is busier by less is not left out for ever', async () => {
    const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [busy] }, loads: { 'env-a': 28, 'env-b': 30 } })
    await sim.pass(5 * MIN)
    sim.world.noLog['env-b'] = 1
    await sim.pass(3 * MIN, ({ text }) => assert.match(text!, /^render-box /))
    sim.world.noLog['env-b'] = Infinity
    await sim.pass(3 * MIN)
    assert.match(sim.says()!, /^studio 28%/, 'and not for ones that do not end')
    sim.world.noLog['env-b'] = 0
    Object.assign(sim.cpu, { 'env-a': 12, 'env-b': 26 })
    await sim.pass(9 * MIN)
    assert.match(sim.says()!, /^render-box 26%/)
    await sim.mounted.deactivate()
  })
})

// Up to 1.4.286 Orca holds one for the texts of a setting too, which are others now.
test('the manifest has no setting for them, and what the one it has accepts is the same, so from 1.4.287 on Orca holds no update for them', () => {
  const { contributes } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8')) as { contributes: { settings: { key: string; type: string; enum?: string[]; default: unknown }[] } }
  const { type, enum: values, default: first } = contributes.settings.find(({ key }) => key === 'statusBar')!
  assert.deepEqual([type, values, first], ['string', ['off', 'local', 'all'], 'local'])
  assert.deepEqual(contributes.settings.map(({ key }) => key).filter((key) => (BAR_KEYS as readonly string[]).includes(key)), ['statusBar'])
})

test('the state of the panel does not say which hosts the status bar has', async () => {
  const sim = await fleet({ settings: { [STATUS_BAR_HOSTS]: [studio] } })
  const { machines } = (await sim.ask('fleet.snapshot')) as FleetSnapshot
  assert.ok(machines.length > 0 && !JSON.stringify(machines).includes(STATUS_BAR_HOSTS))
  await sim.mounted.deactivate()
})
