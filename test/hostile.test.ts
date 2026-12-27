// Nothing a host answers, however strange, large or meant to do harm, can stop FleetStats or what it
// reads of the others. A text that a reader takes seconds over holds everything: the limits of time
// of a reading are on the same thread, and never get their turn. So everything that reads what a
// host says is given here what would take it longest, in a thread that can be ended
// (hostile-worker.ts), to see that its time grows as the text does and no faster. A new reader of
// an answer has to go on the list there.
import { readdirSync, readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'
import { assert, test } from 'orca/testing'

/** With nothing said for this long, in ms, it is not coming back: each thing takes a moment, and
 *  this is not for telling whether it is fast. */
const HUNG_MS = 20_000
/** The same until it says that it has started. That is not what is looked at here, and a busy computer has taken
 *  over 20 s to load it all: this is only for not waiting for ever. */
const START_MS = 5 * 60_000

/** What is wrong with something in `part`; after what never ends nothing else is tried. */
function faults(part: string): Promise<{ wrong: string[]; done: string[] }> {
  const wrong: string[] = []
  const done: string[] = []
  const worker = new Worker(new URL('./hostile-worker.ts', import.meta.url), { workerData: part })
  let on = 'the start'
  return new Promise<void>((resolve, reject) => {
    const hung = (): void => {
      wrong.push(`${on}: never ends`)
      resolve()
    }
    let timer = setTimeout(hung, START_MS)
    worker.on('error', reject)
    worker.on('message', (said: { what: string; wrong?: string; done?: true; over?: true }) => {
      clearTimeout(timer)
      if (said.over) return resolve()
      on = said.what
      timer = setTimeout(hung, HUNG_MS)
      if (said.done) done.push(on)
      if (said.wrong) wrong.push(`${on}: ${said.wrong}`)
    })
  }).finally(() => worker.terminate()).then(() => ({ wrong, done }))
}

// All at once: each is in a thread of its own.
const hosts = ['linux', 'wsl', 'mac', 'intel mac'].map(faults)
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
  assert.equal(found.done.length, 5)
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
  const readers = readdirSync(read).filter((file) => /^(ssh|mac|linux|processes|core-groups|about|addresses)[\w-]*\.ts$/.test(file))
  const names = readers.flatMap((file) => [...readFileSync(new URL(file, read), 'utf8').matchAll(/^export function (parse\w+|\w+(?:From|Name|Places|Temps|Bytes))\(/gm)].map((found) => found[1]!))
  // Not what a host over SSH says: read from this computer's own memory.
  assert.deepEqual(names.filter((name) => name !== 'parseAuxvPageSize' && !new RegExp(`\\b${name}\\b`).test(list)), [])
})
