// Nothing a host answers, however strange, large or meant to do harm, can stop FleetStats or what it
// reads of the others. A text that a reader takes seconds over holds everything: the limits of time
// of a reading are on the same thread, and never get their turn. So everything that reads what a
// host says is given here what would take it longest, in a thread that can be ended
// (hostile-worker.ts), to see that its time grows as the text does and no faster. A new reader of
// an answer has to go on the list there.
import { readdirSync, readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { assert, test } from 'orca/testing'
import { used } from '../tools/smoke.ts'

/** With this much of a processor used and nothing said, in ms, it is not coming back: each thing takes some tenths of
 *  a second of it at most, and this is not for telling whether it is fast. Not of time, of which a busy computer may
 *  give it hardly any. */
const HUNG_MS = 20_000
/** Nor is one that has said nothing for this long: it may be waiting, which uses no processor. It is far from
 *  what a slow computer takes: with eighty of these threads on one processor the longest silence was of 8 s. But Bun
 *  ends a test at 120 s, and would not say which reader it was. */
const SILENT_MS = 80_000

/** The threads that go on, each with what it has used since it last said something, when that was and how to give it up. */
const running = new Set<{ used: number; said: number; giveUp: () => void }>()
let before = used().cpu
/** One that is hung cannot say how much it has used: each has its part of what all of them have. */
const watch = setInterval(() => {
  const now = used().cpu
  for (const one of running) if ((one.used += (now - before) / running.size) > HUNG_MS || performance.now() - one.said > SILENT_MS) one.giveUp()
  before = now
}, 1_000)
watch.unref()

/** What is wrong with something in `part`; after what never ends nothing else is tried. */
function faults(part: string): Promise<{ wrong: string[]; done: string[] }> {
  const wrong: string[] = []
  const done: string[] = []
  const worker = new Worker(new URL('./hostile-worker.ts', import.meta.url), { workerData: part })
  let on = 'the start'
  // Until it has started there is nothing to wait for: that is not what is looked at here.
  const own = { used: 0, said: Infinity, giveUp: (): void => undefined }
  return new Promise<void>((resolve, reject) => {
    own.giveUp = () => {
      if (!running.delete(own)) return
      wrong.push(`${on}: never ends`)
      resolve()
    }
    running.add(own)
    worker.on('error', reject)
    // One that waits for what does not come has nothing left to do, and ends.
    worker.on('exit', own.giveUp)
    worker.on('message', (said: { what: string; wrong?: string; done?: true; over?: true }) => {
      Object.assign(own, { used: 0, said: performance.now() })
      if (said.over) {
        // Now: where this thread is busy, it is told in the same turn that the other has ended.
        running.delete(own)
        return resolve()
      }
      on = said.what
      if (said.done) done.push(on)
      if (said.wrong) wrong.push(`${on}: ${said.wrong}`)
    })
  }).finally(() => worker.terminate()).then(() => ({ wrong, done }))
}

// What each thread writes is handed on here, and there are more of them than Node takes for normal.
for (const out of [process.stdout, process.stderr]) out.setMaxListeners(20)
// All at once: each is in a thread of its own.
const hosts = ['linux', 'wsl', 'windows', 'guest', 'mac', 'intel mac'].map(faults)
const parsers = ['parsers', 'more parsers'].map(faults)
const connection = faults('connection')
const times = faults('times')

test('no answer takes long to understand, by any of its readers', async () => {
  const found = await Promise.all(parsers)
  assert.deepEqual(found.flatMap((one) => one.wrong), [])
  for (const { done } of found) assert.ok(done.length > 20, done.join())
})

test('nor the bytes of a connection, however they come', async () => {
  const found = await connection
  assert.deepEqual(found.wrong, [])
  assert.equal(found.done.length, 7)
})

test('nor a time that is none, wherever it is said, and the good readings stay', async () => {
  const found = await times
  assert.deepEqual(found.wrong, [])
  assert.ok(found.done.length > 80, String(found.done.length))
})

test('and with any answer to any question a reading ends, and one of another host does not wait', async () => {
  const found = await Promise.all(hosts)
  assert.deepEqual(found.flatMap((one) => one.wrong), [])
  for (const { done } of found) assert.ok(done.length > 10, done.join())
})

test('every reader of an answer is on the list', () => {
  const list = readFileSync(new URL('./hostile-worker.ts', import.meta.url), 'utf8')
  const read = new URL('../src/', import.meta.url)
  const readers = readdirSync(read).filter((file) => /^(ssh|mac|linux|win|processes|core-groups|about|addresses)[\w-]*\.ts$/.test(file))
  const names = readers.flatMap((file) => [...readFileSync(new URL(file, read), 'utf8').matchAll(/^export function (parse\w+|\w+(?:From|Name|Places|Temps|Bytes))\(/gm)].map((found) => found[1]!))
  // Not what a host over SSH says: read from this computer's own memory, or asked only of it.
  assert.deepEqual(names.filter((name) => !['parseAuxvPageSize', 'parseQprocess', 'ownerName'].includes(name) && !new RegExp(`\\b${name}\\b`).test(list)), [])
})
