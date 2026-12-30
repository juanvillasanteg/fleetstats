// What tells a WSL from any other (src/wsl-id.ts): how it is told in a beacon, which earlier versions leave out, and whom it
// says to be the same (src/same-host.ts).
import { readFileSync } from 'node:fs'
import os from 'node:os'
import { assert, describe, test } from 'orca/testing'
import { decodeBeacon, encodeBeacon, readBeaconLog, withTold } from '../src/beacon.ts'
import { isWslRelease } from '../src/linux-system.ts'
import type { LocalSample } from '../src/model.ts'
import { LocalSampler, realOs } from '../src/sampler.ts'
import { isSameHost, isSameWsl, isSureHost, type Known } from '../src/same-host.ts'
import { isWslId, ownWslId, wslIdOf } from '../src/wsl-id.ts'
import { decoded, guestReading, linuxHost, reading, WSL } from './fake-hosts.ts'
import { BOOT } from './fake-wsl.ts'
import * as v100 from './fixtures/beacon-1.0.0.ts'
import * as v110 from './fixtures/beacon-1.1.0.ts'
import { localSample } from './helpers.ts'

const ID = wslIdOf(BOOT, 'pid:[4000000007]')!
const meta = { run: 'run-a', seq: 7, intervalMs: 5_000 }

describe('the mark of a WSL', () => {
  test('is another with each start of the computer, and in each WSL of it; and has neither of the two in it', () => {
    assert.ok(isWslId(ID))
    assert.equal(new Set([ID, wslIdOf(BOOT, 'pid:[4000000008]'), wslIdOf(BOOT.replace('b007', 'b008'), 'pid:[4000000007]')]).size, 3)
    assert.equal(wslIdOf(`${BOOT}\n`, 'pid:[4000000007]\n'), ID, 'as they are read')
    assert.ok(!ID.includes('0b0f') && !ID.includes('4000000007'))
  })

  test('is not there without both of them', () => {
    for (const [boot, space] of [[null, 'pid:[1]'], [BOOT, null], ['', ''], [BOOT, 'pid:[]'], [BOOT, 'net:[1]'], ['first', 'pid:[1]'], [undefined, undefined]]) assert.equal(wslIdOf(boot, space), null)
    for (const id of ['', ID.slice(1), `${ID}0`, ID.toUpperCase(), 7, null]) assert.equal(isWslId(id), false, String(id))
  })

  test('is told by a host over SSH that is one, and by a WSL of this Windows, and by no other', async () => {
    const { answers } = linuxHost({ up: 1_000, boot: BOOT, space: 4_000_000_007 })
    for (const { reader } of [reading(answers, WSL), guestReading(answers)]) {
      assert.equal(decoded(await reader.read(false)).beacon.wslId, ID)
      reader.close()
    }
    const { reader } = reading(linuxHost({ up: 1_000, boot: BOOT }).answers)
    assert.equal('wslId' in decoded(await reader.read(false)).beacon, false)
    reader.close()
  })

  test('and by this computer when it is one', () => {
    const isWsl = process.platform === 'linux' && isWslRelease(os.release())
    assert.equal(new LocalSampler(realOs).sample().wslId, isWsl ? ownWslId()! : undefined)
    assert.equal(isWslId(ownWslId()), process.platform === 'linux')
    if (process.platform === 'linux') assert.notEqual(ownWslId(), readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim())
  })
})

describe('in a beacon', () => {
  const lineOf = (over: Partial<LocalSample> = {}, more: object = {}): string => encodeBeacon(localSample(over), { ...meta, ...more })!

  test('it is one key more, of 25 characters, that an earlier version reads as if it were not there', () => {
    const [line, without] = [lineOf({ wslId: ID }), lineOf()]
    assert.equal(line.length - without.length, 24)
    assert.deepEqual([decodeBeacon(line)?.wslId, 'wslId' in decodeBeacon(without)!], [ID, false])
    for (const old of [v100, v110]) assert.deepEqual(old.decodeBeacon(line), old.decodeBeacon(without))
  })

  test('it is told once in a while, and known from the others of the same worker', () => {
    const sample = localSample({ wslId: ID })
    const next = encodeBeacon(sample, { ...meta, seq: 8, told: sample })!
    assert.ok(!next.includes('"wi"'))
    const { records, latest } = readBeaconLog([lineOf({ wslId: ID }), next].map((line, ts) => ({ ts, line })))
    assert.equal(withTold(latest, records, null)?.wslId, ID)
    assert.equal(withTold({ ...latest!, run: 'another' }, records, null)?.wslId, undefined)
  })

  test('and anything else in its place is left out', () => {
    for (const wi of ['', 'x', 7, null, {}, ID + ID, `${ID}\n`]) {
      const line = lineOf({ wslId: ID }).replace(`"${ID}"`, JSON.stringify(wi))
      assert.ok(decodeBeacon(line) && !('wslId' in decodeBeacon(line)!), JSON.stringify(wi))
    }
  })
})

describe('two hosts that say the same of all the rest', () => {
  const known = ({ wslId, startedAt = 1_000 }: { wslId?: string; startedAt?: number } = {}): Known =>
    ({ state: { name: 'desk', host: { hostname: 'desk', platform: 'linux', cores: 8, wsl: true }, memory: { total: 16e9 }, beacon: { remotePlugin: 'running' } }, startedAt, ...(wslId && { wslId }) }) as Known
  const other = wslIdOf(BOOT, 'pid:[1]')!

  test('are one with the same mark, and two with another', () => {
    assert.deepEqual([isSameWsl(known({ wslId: ID }), known({ wslId: ID })), isSameWsl(known({ wslId: ID }), known({ wslId: other }))], [true, false])
    // Whatever each calls itself: a WSL can have a name of its own.
    const renamed = known({ wslId: ID })
    renamed.state.host.hostname = 'other'
    assert.equal(isSameWsl(known({ wslId: ID }), renamed), true)
    assert.deepEqual([isSameHost(known({ wslId: ID }), known({ wslId: other })), isSameHost(known({ wslId: ID }), known({ wslId: ID }))], [false, true])
  })

  test('are not known to be one where one of them does not say it: they only look it, by the rest', () => {
    for (const [one, like] of [[known(), true], [known({ startedAt: 1e9 }), false]] as const) {
      assert.deepEqual([isSameWsl(known({ wslId: ID }), one), isSameWsl(one, known({ wslId: ID })), isSameWsl(one, one)], [null, null, null])
      assert.deepEqual([isSureHost(known({ wslId: ID }), one), isSameHost(known({ wslId: ID }), one)], [like, like])
    }
  })
})
