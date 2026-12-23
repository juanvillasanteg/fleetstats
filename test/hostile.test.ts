// Nothing a host answers, however strange, large or meant to do harm, can stop FleetStats or what it
// reads of the others. A text that a reader takes seconds over holds everything: the limits of time
// of a reading are on the same thread, and never get their turn. So everything that reads what a
// host says is given here what would take it longest, in a thread that can be ended
// (hostile-worker.ts). A new reader of an answer has to go on the list there.
import { readdirSync, readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { assert, test } from 'orca/testing'

/** The longest one text may take to understand, in ms. The slowest takes some forty; the rest is for
 *  a computer that is doing something else. */
const LIMIT_MS = 250
/** Then it is not coming back. */
const HUNG_MS = 10_000

/** What took longer than `limit`, or never ended: after one of those, the rest goes on in another
 *  thread. */
async function slow(part: string, limit: number): Promise<{ slow: string[]; done: string[] }> {
  const late: string[] = []
  const done: string[] = []
  const run = (after: string | null): Promise<string | null> => {
    const worker = new Worker(new URL('./hostile-worker.ts', import.meta.url), { workerData: { part, after } })
    let now = 'the start'
    return new Promise<string | null>((resolve, reject) => {
      const hung = (): void => resolve(now)
      let timer = setTimeout(hung, HUNG_MS)
      worker.on('error', reject)
      worker.on('message', ({ what, ms }: { what: string; ms?: number }) => {
        clearTimeout(timer)
        if (what === 'done') return resolve(null)
        now = what
        timer = setTimeout(hung, HUNG_MS)
        if (ms === undefined) return
        done.push(what)
        if (ms > limit) late.push(`${what}: ${Math.round(ms)} ms`)
      })
    }).finally(() => worker.terminate())
  }
  for (let hung = await run(null); hung !== null; hung = await run(hung)) late.push(`${hung}: never ends`)
  return { slow: late, done }
}

// All at once: each is in a thread of its own.
const hosts = (['linux', 'wsl', 'mac'] as const).map((part) => slow(part, 1_000))
const parsers = ['parsers', 'more parsers'].map((part) => slow(part, LIMIT_MS))
const connection = slow('connection', 1_000)

test('no answer takes long to understand, by any of its readers', async () => {
  const found = await Promise.all(parsers)
  assert.deepEqual(found.flatMap((one) => one.slow), [])
  for (const { done } of found) assert.ok(done.length > 20, done.join())
})

test('nor the bytes of a connection, however they come', async () => {
  const found = await connection
  assert.deepEqual(found.slow, [])
  assert.equal(found.done.length, 5)
})

test('and with any answer to any question a reading ends, and one of another host does not wait', async () => {
  const found = await Promise.all(hosts)
  assert.deepEqual(found.flatMap((one) => one.slow), [])
  for (const { done } of found) assert.ok(done.length > 10, done.join())
})

test('every reader of an answer is on the list', () => {
  const list = readFileSync(new URL('./hostile-worker.ts', import.meta.url), 'utf8')
  const read = new URL('../src/', import.meta.url)
  const readers = readdirSync(read).filter((file) => /^(ssh|mac|linux|processes|core-groups)[\w-]*\.ts$/.test(file))
  const names = readers.flatMap((file) => [...readFileSync(new URL(file, read), 'utf8').matchAll(/^export function (parse\w+|\w+(?:From|Name|Places|Temps|Bytes))\(/gm)].map((found) => found[1]!))
  // Not what a host over SSH says: read from this computer's own memory.
  assert.deepEqual(names.filter((name) => name !== 'parseAuxvPageSize' && !new RegExp(`\\b${name}\\b`).test(list)), [])
})
